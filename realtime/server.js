import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { CsvError, maxCsvBytes, parseCsv, writeCsv } from "./csv.js";
import { createImports } from "./imports.js";
import { openJournal } from "./journal.js";
import { attachWebSocket } from "./websocket.js";

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function json(response, status, data) {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(data));
}

function readCsv(encoded) {
    if (typeof encoded !== "string") throw new HttpError(400, "Ожидается CSV в Base64.");
    if (encoded.length > Math.ceil(maxCsvBytes / 3) * 4)
        throw new HttpError(413, "Размер CSV превышает 1 МиБ.");
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > maxCsvBytes) throw new HttpError(413, "Размер CSV превышает 1 МиБ.");
    if (bytes.toString("base64") !== encoded) throw new HttpError(400, "Ожидается CSV в Base64.");
    return parseCsv(bytes);
}

export async function createRealtimeServer({
    apiBase,
    secret,
    dataDir,
    pollMs = 750
}) {
    if (!secret || secret.length < 32)
        throw new Error("REALTIME_SERVICE_SECRET должен содержать минимум 32 символа.");
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const journal = await openJournal(join(dataDir, "student-audit.ndjson"));
    const imports = createImports(java);

    async function java(path, { authorization, method = "GET", json: body } = {}) {
        const headers = { Accept: "application/json" };
        if (authorization) headers.Authorization = authorization;
        else headers["X-Realtime-Service"] = secret;
        if (body !== undefined) headers["Content-Type"] = "application/json";
        try {
            const response = await fetch(`${apiBase}/api${path}`, {
                method,
                headers,
                body: body === undefined ? undefined : JSON.stringify(body),
                redirect: "error",
                signal: AbortSignal.timeout(15_000)
            });
            const data = response.status === 204 ? null : await response.json();
            if (!response.ok) {
                const message = Array.isArray(data?.detail)
                    ? data.detail.map(item => item.message).filter(Boolean).join(" ")
                    : "";
                throw new HttpError(response.status, message || "Java API отклонил запрос.");
            }
            return { data, headers: response.headers };
        } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(502, "Java API недоступен.");
        }
    }

    async function administrator(authorization) {
        if (!authorization?.startsWith("Bearer "))
            throw new HttpError(401, "Требуется авторизация.");
        const { data: user } = await java("/auth/me", { authorization });
        if (user?.role !== "ADMIN") throw new HttpError(403, "Недостаточно прав.");
        return user;
    }

    function failure(error) {
        const status = error instanceof CsvError ? 422 : error instanceof HttpError ? error.status : 500;
        if (status === 500) console.error(error);
        const message = status === 500 ? "Ошибка сервиса реального времени." : error.message;
        return { status, message };
    }

    async function exportCsv(id, authorization, send) {
        const { data, headers } = await java("/requests?sort=isu&order=asc&page=0&size=100000", { authorization });
        if (!Array.isArray(data) || Number(headers.get("x-total-count")) > data.length)
            throw new HttpError(409, "Список изменился или превышает предел выгрузки. Повторите запрос.");
        let chunk = "";
        for (const row of writeCsv(data)) {
            chunk += row;
            if (chunk.length >= 12_000) {
                await send({ id, chunk });
                chunk = "";
            }
        }
        if (chunk) await send({ id, chunk });
        return { filename: "students.csv" };
    }

    async function command(request, authorization, send) {
        const { id, type, params } = request;
        let data;
        try {
            const user = await administrator(authorization);
            switch (type) {
                case "journal.list": {
                    const limit = params?.limit ?? 25;
                    const before = params?.before ?? Infinity;
                    if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
                        (before !== Infinity && (!Number.isSafeInteger(before) || before < 1)))
                        throw new HttpError(400, "Недопустимый размер или указатель страницы журнала.");
                    data = await journal.page(limit, before);
                    break;
                }
                case "csv.import": {
                    const rows = readCsv(params?.csv);
                    data = imports.start(rows, user, authorization);
                    if (!data) throw new HttpError(409, "Импорт уже выполняется. Дождитесь его завершения.");
                    break;
                }
                case "csv.status":
                    data = imports.get(params?.jobId, user);
                    if (!data) throw new HttpError(404, "Задача импорта не найдена.");
                    break;
                case "csv.export":
                    data = await exportCsv(id, authorization, send);
                    break;
                default:
                    throw new HttpError(400, "Команда не поддерживается.");
            }
        } catch (error) {
            await send({ id, error: failure(error) });
            return;
        }
        await send({ id, data });
    }

    async function handle(request, response) {
        response.setHeader("Cache-Control", "no-store");
        if (request.url === "/health" && request.method === "GET")
            return json(response, 200, { status: "ok" });
        if (request.url !== "/api/realtime/ticket" || request.method !== "POST")
            throw new HttpError(404, "Ресурс не найден.");

        const authorization = request.headers.authorization;
        await administrator(authorization);
        // Java уже проверила подпись и срок. Node читает exp для таймера закрытия сокета.
        const payload = JSON.parse(Buffer.from(authorization.split(".")[1], "base64url").toString("utf8"));
        const expiresAt = Math.min(payload.exp * 1000, Date.now() + 5 * 60_000);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now())
            throw new HttpError(401, "Сеанс истёк.");
        const ticket = socket.issue(request, expiresAt, authorization);
        if (!ticket) throw new HttpError(403, "Запрос получен с другого сайта.");
        return json(response, 200, { ticket });
    }

    const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, (request, response) => {
        handle(request, response).catch(error => {
            if (response.headersSent || response.destroyed) return response.destroy();
            const { status, message } = failure(error);
            json(response, status, { detail: [{ field: null, message }] });
        });
    });
    const socket = attachWebSocket(server, command);
    const eventsPath = "/internal/realtime/events";
    let timer;
    let draining;
    let stopping = false;
    let failed = false;

    async function collect() {
        let next = pollMs;
        try {
            const { data: events } = await java(eventsPath);
            if (events.length) {
                const fresh = await journal.append(events);
                for (const event of fresh) socket.publish(event);
                await java(eventsPath, { method: "POST", json: events.map(event => event.id) });
                if (events.length === 100) next = 0;
            }
            failed = false;
        } catch {
            if (!failed) console.error("Очередь событий недоступна. Сервис повторит запрос.");
            failed = true;
            next = Math.max(pollMs, 2000);
        }
        if (!stopping) timer = setTimeout(drain, next);
    }

    function drain() {
        draining = collect();
    }

    server.once("listening", drain);
    async function close() {
        stopping = true;
        clearTimeout(timer);
        socket.close();
        await new Promise(resolve => server.close(resolve));
        await draining;
        await journal.close();
    }
    return { server, close };
}
