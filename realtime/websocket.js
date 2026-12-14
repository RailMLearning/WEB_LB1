import { createHash, randomBytes } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { once } from "node:events";
import { maxCsvBytes } from "./csv.js";

const protocol = "students.v1";
const guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const endpoint = "/api/realtime/socket";
const ticketMs = 30_000;
const maxConnections = 256;
const maxBuffer = 1024 * 1024;
const maxFragments = 256;
const maxMessage = Math.ceil(maxCsvBytes / 3) * 4 + 4096;
const empty = Buffer.alloc(0);

function frame(opcode, payload = empty) {
    const header = Buffer.alloc(payload.length < 126 ? 2 : payload.length < 65536 ? 4 : 10);
    header[0] = 0x80 | opcode;
    header[1] = header.length === 2 ? payload.length : header.length === 4 ? 126 : 127;
    if (header.length === 4) header.writeUInt16BE(payload.length, 2);
    if (header.length === 10) header.writeBigUInt64BE(BigInt(payload.length), 2);
    return Buffer.concat([header, payload]);
}

function closeFrame(code) {
    const reason = Buffer.alloc(2);
    reason.writeUInt16BE(code);
    return frame(8, reason);
}

function validClose(payload) {
    if (payload.length === 0) return true;
    if (payload.length === 1) return false;
    const code = payload.readUInt16BE();
    return ([1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014].includes(code)
        || (code >= 3000 && code <= 4999)) && isUtf8(payload.subarray(2));
}

function originOf(request) {
    const scheme = request.headers["x-forwarded-proto"] === "https" ? "https" : "http";
    try {
        return new URL(`${scheme}://${request.headers.host}`).origin;
    } catch {
        return "";
    }
}

function reject(socket, status) {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function attachWebSocket(server, command) {
    const tickets = new Map();
    const clients = new Set();
    function issue(request, expiresAt, bearer) {
        const origin = originOf(request);
        if (!origin || (request.headers.origin && request.headers.origin !== origin)) return null;
        const now = Date.now();
        const ticket = randomBytes(24).toString("base64url");
        if (tickets.size >= maxConnections * 4) tickets.delete(tickets.keys().next().value);
        tickets.set(ticket, { origin, until: Math.min(now + ticketMs, expiresAt), expiresAt, bearer });
        return ticket;
    }

    server.on("upgrade", (request, socket, head) => {
        socket.on("error", () => socket.destroy());
        if (request.url !== endpoint) return reject(socket, "404 Not Found");
        const connectionTokens = (request.headers.connection || "")
            .toLowerCase()
            .split(",")
            .map(value => value.trim());
        if (
            request.method !== "GET" ||
            request.headers.upgrade?.toLowerCase() !== "websocket" ||
            !connectionTokens.includes("upgrade")
        )
            return reject(socket, "400 Bad Request");
        if (request.headers["sec-websocket-version"] !== "13") {
            return socket.end("HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\n"
                + "Connection: close\r\nContent-Length: 0\r\n\r\n");
        }
        const key = request.headers["sec-websocket-key"];
        if (!key || !/^[A-Za-z0-9+/]{22}==$/.test(key))
            return reject(socket, "400 Bad Request");
        const [requested, ticket, extra] = request.headers["sec-websocket-protocol"]?.split(",").map(value => value.trim()) ?? [];
        const authorization = tickets.get(ticket);
        if (requested !== protocol || extra !== undefined || !authorization || authorization.until <= Date.now())
            return reject(socket, "401 Unauthorized");
        if (request.headers.origin !== authorization.origin || originOf(request) !== authorization.origin)
            return reject(socket, "403 Forbidden");
        if (clients.size >= maxConnections) return reject(socket, "503 Service Unavailable");
        tickets.delete(ticket);

        const accept = createHash("sha1").update(key + guid).digest("base64");
        socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            + `Sec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${protocol}\r\n\r\n`);
        socket.setNoDelay(true);

        const client = { socket, expiresAt: authorization.expiresAt, pong: true };
        clients.add(client);
        let pendingChunks = [];
        let pendingBytes = 0;
        let fragments = [];
        let messageSize = 0;
        const running = new Set();
        const disconnected = new AbortController();
        let closing = false;
        function close(code) {
            if (closing) return;
            closing = true;
            socket.end(closeFrame(code));
            const timeout = setTimeout(() => socket.destroy(), 1000).unref();
            socket.once("close", () => clearTimeout(timeout));
        }
        client.close = close;
        const expiration = setTimeout(() => close(4401), Math.max(0, client.expiresAt - Date.now()));
        socket.on("close", () => {
            clearTimeout(expiration);
            clients.delete(client);
            disconnected.abort();
        });

        async function send(value) {
            if (closing || socket.destroyed || socket.writableEnded) throw new Error("Сокет закрыт.");
            const buffer = frame(1, Buffer.from(JSON.stringify(value)));
            if (!socket.write(buffer)) await once(socket, "drain", { signal: disconnected.signal });
        }

        function dispatch(payload) {
            if (!isUtf8(payload)) return close(1007);
            let request;
            try {
                request = JSON.parse(payload.toString("utf8"));
            } catch {
                return close(1007);
            }
            const id = request?.id;
            if (!Number.isSafeInteger(id) || id < 1 || typeof request.type !== "string" ||
                running.has(id) || running.size >= 4) return close(1008);
            running.add(id);
            void command(request, authorization.bearer, send)
                .catch(() => close(1011))
                .finally(() => running.delete(id));
        }

        function peekFrameNeed() {
            if (pendingBytes < 2) return Infinity;
            const headBytes = Buffer.allocUnsafe(Math.min(10, pendingBytes));
            let copied = 0;
            for (const part of pendingChunks) {
                const take = Math.min(part.length, headBytes.length - copied);
                part.copy(headBytes, copied, 0, take);
                copied += take;
                if (copied >= headBytes.length) break;
            }
            const lengthByte = headBytes[1] & 127;
            if (lengthByte < 126) return 2 + 4 + lengthByte;
            if (lengthByte === 126) {
                if (headBytes.length < 4) return Infinity;
                const ext = headBytes.readUInt16BE(2);
                return ext < 126 ? 4 : 4 + 4 + ext;
            }
            if (headBytes.length < 10) return Infinity;
            const size = headBytes.readBigUInt64BE(2);
            if (size < 65536n || size >= 2n ** 63n || size > BigInt(maxMessage)) return 10;
            return 10 + 4 + Number(size);
        }

        function receive(chunk) {
            if (closing || !chunk?.length) return;
            pendingChunks.push(chunk);
            pendingBytes += chunk.length;
            if (pendingBytes < peekFrameNeed()) {
                if (pendingBytes > maxMessage + 14) return close(1009);
                return;
            }
            let bytes = pendingChunks.length === 1 ? pendingChunks[0] : Buffer.concat(pendingChunks, pendingBytes);
            while (!closing && bytes.length >= 2) {
                const opcode = bytes[0] & 15;
                const final = Boolean(bytes[0] & 128);
                let length = bytes[1] & 127;
                let start = 2;
                if (!(bytes[1] & 128) || (bytes[0] & 112)) return close(1002);
                if (![0, 1, 2, 8, 9, 10].includes(opcode)) return close(1002);
                if (opcode >= 8 && (!final || length > 125)) return close(1002);
                if (opcode === 2) return close(1003);
                if (length === 126) {
                    if (bytes.length < 4) break;
                    length = bytes.readUInt16BE(2);
                    if (length < 126) return close(1002);
                    start = 4;
                } else if (length === 127) {
                    if (bytes.length < 10) break;
                    const size = bytes.readBigUInt64BE(2);
                    if (size < 65536n || size >= 2n ** 63n) return close(1002);
                    if (size > BigInt(maxMessage)) return close(1009);
                    length = Number(size);
                    start = 10;
                }
                if (opcode < 8 && messageSize + length > maxMessage) return close(1009);
                const end = start + 4 + length;
                if (bytes.length < end) break;
                const mask = bytes.subarray(start, start + 4);
                const payload = bytes.subarray(start + 4, end);
                for (let index = 0; index < length; index += 1) payload[index] ^= mask[index % 4];
                bytes = bytes.subarray(end);
                if (opcode === 8) {
                    if (!validClose(payload)) return close(1002);
                    closing = true;
                    return socket.end(frame(8, payload));
                }
                if (opcode === 9) {
                    if (socket.writableLength > maxBuffer) return socket.destroy();
                    socket.write(frame(10, payload));
                }
                if (opcode === 10) client.pong = true;
                if (opcode < 8) {
                    if ((opcode === 0) !== Boolean(fragments.length)) return close(1002);
                    if (final && !fragments.length) dispatch(payload);
                    else {
                        if (fragments.length >= maxFragments) return close(1009);
                        if (length || !fragments.length) fragments.push(Buffer.from(payload));
                        messageSize += length;
                        if (final) {
                            const message = Buffer.concat(fragments, messageSize);
                            fragments = [];
                            messageSize = 0;
                            dispatch(message);
                        }
                    }
                }
            }
            if (bytes.length) {
                pendingChunks = [Buffer.from(bytes)];
                pendingBytes = bytes.length;
            } else {
                pendingChunks = [];
                pendingBytes = 0;
            }
        }
        socket.on("data", receive);
        if (head.length) receive(head);
    });

    const heartbeat = setInterval(() => {
        const now = Date.now();
        for (const [ticket, record] of tickets) if (record.until <= now) tickets.delete(ticket);
        for (const client of clients) {
            if (!client.socket.writable || client.socket.writableEnded) continue;
            if (!client.pong) {
                client.socket.destroy();
                continue;
            }
            client.pong = false;
            client.socket.write(frame(9));
        }
    }, 20_000).unref();

    function publish(event) {
        const message = frame(1, Buffer.from(JSON.stringify(event)));
        for (const { socket, expiresAt } of clients) {
            if (!socket.writable || socket.writableEnded || expiresAt <= Date.now()) continue;
            if (socket.writableLength > maxBuffer) socket.destroy();
            else socket.write(message);
        }
    }

    function close() {
        clearInterval(heartbeat);
        for (const client of clients) client.close(1001);
    }

    return { issue, publish, close };
}
