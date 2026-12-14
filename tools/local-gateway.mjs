import { createServer, request as httpRequest } from "node:http";
import { connect as netConnect } from "node:net";
import { posix as posixPath } from "node:path";

const port = Number(process.env.GATEWAY_PORT || process.env.FRONTEND_PORT || 8080);
const frontendTarget = new URL(process.env.GATEWAY_FRONTEND_URL || "http://127.0.0.1:3000");
const apiTarget = new URL(process.env.GATEWAY_API_URL || "http://127.0.0.1:8000");
const realtimeTarget = new URL(process.env.GATEWAY_REALTIME_URL || "http://127.0.0.1:8090");

function normalizePathname(rawPathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(rawPathname);
    } catch {
        return null;
    }
    return posixPath.normalize(decoded.replace(/\/{2,}/g, "/"));
}

function resolveTarget(pathname) {
    if (pathname === "/api/internal" || pathname.startsWith("/api/internal/")) return null;
    if (pathname === "/api/openapi.json") return frontendTarget;
    if (pathname.startsWith("/api/realtime/")) return realtimeTarget;
    if (pathname.startsWith("/api/")) return apiTarget;
    return frontendTarget;
}

const server = createServer((req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = normalizePathname(url.pathname);
    if (!pathname) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ detail: [{ field: null, message: "Некорректный URL." }] }));
        return;
    }
    const target = resolveTarget(pathname);
    if (!target) {
        res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ detail: [{ field: null, message: "Не найдено." }] }));
        return;
    }

    const headers = {
        ...req.headers,
        host: req.headers.host || `${target.hostname}:${target.port}`,
        "x-forwarded-proto": "http",
        "x-forwarded-for": req.socket.remoteAddress || "127.0.0.1"
    };

    const proxyReq = httpRequest(
        {
            hostname: target.hostname,
            port: Number(target.port),
            path: req.url,
            method: req.method,
            headers
        },
        proxyRes => {
            const responseHeaders = { ...proxyRes.headers };
            if (typeof responseHeaders.location === "string" && responseHeaders.location.startsWith(target.origin)) {
                responseHeaders.location = responseHeaders.location.slice(target.origin.length) || "/";
            }
            res.writeHead(proxyRes.statusCode || 502, responseHeaders);
            proxyRes.pipe(res);
        }
    );

    proxyReq.on("error", () => {
        if (!res.headersSent) {
            res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ detail: [{ field: null, message: "Upstream недоступен." }] }));
        } else {
            res.destroy();
        }
    });

    req.pipe(proxyReq);
});

server.on("upgrade", (req, clientSocket, head) => {
    const rawPath = new URL(req.url || "/", "http://localhost").pathname;
    const pathname = normalizePathname(rawPath);
    if (pathname !== "/api/realtime/socket") {
        clientSocket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        return;
    }

    const upstream = netConnect(Number(realtimeTarget.port), realtimeTarget.hostname, () => {
        const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const name = req.rawHeaders[i];
            if (/^x-forwarded-(proto|for)$/i.test(name)) continue;
            lines.push(`${name}: ${req.rawHeaders[i + 1]}`);
        }
        lines.push("X-Forwarded-Proto: http");
        lines.push(`X-Forwarded-For: ${req.socket.remoteAddress || "127.0.0.1"}`);
        upstream.write(lines.join("\r\n") + "\r\n\r\n");
        if (head?.length) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
    });

    const closeBoth = () => {
        upstream.destroy();
        clientSocket.destroy();
    };
    upstream.on("error", closeBoth);
    clientSocket.on("error", closeBoth);
});

server.listen(port, "127.0.0.1", () => {
    console.log(`Local gateway listening on http://127.0.0.1:${port}`);
});
