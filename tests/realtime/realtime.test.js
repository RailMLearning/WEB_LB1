import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { parseCsv, writeCsv } from "../../realtime/csv.js";
import { openJournal } from "../../realtime/journal.js";
import { createRealtimeServer } from "../../realtime/server.js";

const student = {
    isu: "012345",
    fio: "Тестовый Студент",
    grid: "M3301",
    dnum: "8",
    rnum: "42",
    expdate: "2026-10-20",
    foreigner: "true",
    notes: 'Кавычки "да", и запятая\r\nВторая строка'
};

function event(type, entry = student) {
    return {
        id: randomUUID(),
        type: `student.${type}`,
        at: new Date().toISOString(),
        student: { isu: entry.isu, fio: entry.fio },
        actor: { id: "1", username: "admin" }
    };
}

async function eventually(check) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const result = await check();
        if (result) return result;
        await delay(25);
    }
    assert.fail("Ожидаемое состояние не достигнуто.");
}

test("CSV сохраняет UTF-8, ведущие нули, кавычки и многострочные поля", () => {
    const csv = [...writeCsv([student, student])].join("");
    const parsed = parseCsv(Buffer.from("\uFEFF" + csv));
    assert.deepEqual(parsed, [{ row: 2, student }, { row: 4, student }]);
    assert.throws(() => parseCsv(Buffer.from(csv + '123,"текст')), /кавычка не закрыта/);
    assert.throws(() => parseCsv(Buffer.from([0xff])), /UTF-8/);
    assert.throws(() => parseCsv(Buffer.from("fio,isu\r\n")), /столбцы/);
});

test("журнал восстанавливается после обрыва записи и не повторяет событие", async t => {
    const folder = await mkdtemp(join(tmpdir(), "lab6-journal-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const path = join(folder, "audit.ndjson");
    const first = event("created");
    const last = event("updated");
    const journal = await openJournal(path);
    assert.deepEqual(await journal.append([first]), [first]);
    await journal.close();
    await appendFile(path, '{"unfinished":');
    const reopened = await openJournal(path);
    try {
        assert.deepEqual(await reopened.append([first, last]), [last]);
        const page = await reopened.page(1, Infinity);
        assert.deepEqual(page.items, [last]);
        assert.deepEqual(await reopened.page(1, page.next), { items: [first], next: null });
    } finally {
        await reopened.close();
    }
});

test("Node делегирует роли и CRUD, сообщает о конфликтах и дочитывает события после перезапуска", async t => {
    const dataDir = await mkdtemp(join(tmpdir(), "lab6-realtime-"));
    const secret = "test-service-secret-with-32-characters";
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url");
    const admin = `header.${payload}.admin`;
    const user = `header.${payload}.user`;
    const queue = [event("deleted", { ...student, isu: "111111" })];
    const students = new Map();
    const mock = createServer(async (request, response) => {
        const url = new URL(request.url, "http://localhost");
        const role = request.headers.authorization === `Bearer ${admin}` ? "ADMIN" : "USER";
        const authenticated = request.headers.authorization === `Bearer ${admin}`
            || request.headers.authorization === `Bearer ${user}`;
        const reply = (status, data) => {
            response.writeHead(status, { "content-type": "application/json" });
            response.end(JSON.stringify(data));
        };
        const body = async () => {
            const parts = [];
            for await (const part of request) parts.push(part);
            return JSON.parse(Buffer.concat(parts));
        };
        if (url.pathname === "/api/auth/me") {
            return authenticated
                ? reply(200, { id: role === "ADMIN" ? 1 : 2, role })
                : reply(401, { detail: [{ message: "Требуется авторизация." }] });
        }
        if (url.pathname === "/api/internal/realtime/events") {
            assert.equal(request.headers["x-realtime-service"], secret);
            if (request.method === "GET") return reply(200, queue);
            const ids = await body();
            for (const id of ids) {
                const index = queue.findIndex(entry => entry.id === id);
                if (index >= 0) queue.splice(index, 1);
            }
            response.writeHead(204).end();
            return;
        }
        assert.equal(url.pathname, "/api/requests");
        assert.equal(role, "ADMIN");
        if (request.method === "GET") return reply(200, [...students.values()]);
        const candidate = await body();
        if (students.has(candidate.isu)) return reply(409, { detail: [{ message: "ИСУ уже существует." }] });
        if (!candidate.fio) return reply(422, { detail: [{ message: "Пустое имя." }] });
        students.set(candidate.isu, candidate);
        queue.push(event("created", candidate));
        reply(201, candidate);
    }).listen(0, "127.0.0.1");
    await once(mock, "listening");
    let app;
    t.after(async () => {
        await app?.close();
        await new Promise(resolve => mock.close(resolve));
        await rm(dataDir, { recursive: true, force: true });
    });

    let base;
    let socket;
    let sequence = 0;
    const pending = new Map();
    async function start() {
        app = await createRealtimeServer({
            apiBase: `http://127.0.0.1:${mock.address().port}`, secret, dataDir, pollMs: 20
        });
        app.server.listen(0, "127.0.0.1");
        await once(app.server, "listening");
        base = `http://127.0.0.1:${app.server.address().port}`;
    }
    function request(path, { token = admin, ...options } = {}) {
        return fetch(base + "/api/realtime" + path, {
            ...options,
            headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers }
        });
    }
    async function connect(ticket) {
        socket = new WebSocket(base.replace("http:", "ws:") + "/api/realtime/socket", {
            protocols: ["students.v1", ticket], headers: { Origin: base }
        });
        await new Promise((resolve, reject) => {
            socket.addEventListener("open", resolve, { once: true });
            socket.addEventListener("error", event => reject(event.error ?? new Error(event.message)), { once: true });
        });
        socket.addEventListener("message", ({ data }) => {
            const message = JSON.parse(data);
            const command = pending.get(message.id);
            if (!command) return;
            if (message.chunk !== undefined) command.chunks.push(message.chunk);
            else {
                pending.delete(message.id);
                if (message.error) {
                    command.reject(Object.assign(new Error(message.error.message), { status: message.error.status }));
                } else command.resolve({ ...message.data, chunks: command.chunks });
            }
        });
    }
    function command(type, params = {}) {
        const id = ++sequence;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(new Error(`Нет ответа на ${type}.`));
            }, 3000);
            pending.set(id, {
                resolve: result => { clearTimeout(timer); resolve(result); },
                reject: error => { clearTimeout(timer); reject(error); },
                chunks: []
            });
            socket.send(JSON.stringify({ id, type, params }));
        });
    }
    const issueTicket = async () => (await (await request("/ticket", { method: "POST" })).json()).ticket;
    await start();
    assert.equal((await request("/ticket", { token: null, method: "POST" })).status, 401);
    assert.equal((await request("/ticket", { token: user, method: "POST" })).status, 403);
    assert.equal((await request("/ticket", { method: "POST", headers: { Origin: "https://example.org" } })).status, 403);
    const ticket = await issueTicket();
    assert.ok(ticket);
    await connect(ticket);
    const sendCsv = csv => command("csv.import", { csv: Buffer.from(csv).toString("base64") });
    await assert.rejects(sendCsv("bad,header"), { status: 422 });
    await assert.rejects(sendCsv("x".repeat(1024 * 1024 + 1)), { status: 413 });
    const importRows = entries => sendCsv([...writeCsv(entries)].join(""));
    const initial = await importRows([student, student, { ...student, isu: "111112", fio: "" }]);
    async function complete({ id }) {
        return eventually(async () => {
            const job = await command("csv.status", { jobId: id });
            return job.status === "done" && job;
        });
    }
    const imported = await complete(initial);
    assert.deepEqual([imported.created, imported.conflicts, imported.rejected], [1, 1, 1]);
    assert.equal(imported.issues[0].row, 4);
    const repeated = await complete(await importRows([student]));
    assert.deepEqual([repeated.created, repeated.conflicts], [0, 1]);
    const exported = await command("csv.export");
    assert.equal(exported.filename, "students.csv");
    assert.deepEqual(parseCsv(Buffer.from(exported.chunks.join(""))), [{ row: 2, student }]);

    await eventually(() => queue.length === 0);
    const before = await command("journal.list");
    assert.equal(before.items.length, 2);
    await app.close();
    app = null;
    queue.push(before.items[0], event("updated"));
    await start();
    await connect(await issueTicket());
    await eventually(() => queue.length === 0);
    const after = await command("journal.list");
    assert.deepEqual(after.items.slice(1), before.items);
    assert.equal(after.items[0].type, "student.updated");
});
