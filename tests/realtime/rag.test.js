import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { createImports } from "../../realtime/imports.js";
import { openJournal } from "../../realtime/journal.js";
import { cleanTelegramExport, extractMessageText } from "../../realtime/rag/cleaner.js";
import { chunkMessages } from "../../realtime/rag/chunker.js";
import { createRagService } from "../../realtime/rag/service.js";
import { sanitizeForSpeech } from "../../realtime/rag/tts.js";
import { createRealtimeServer } from "../../realtime/server.js";

async function eventually(check) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const result = await check();
        if (result) return result;
        await delay(25);
    }
    assert.fail("Ожидаемое состояние не достигнуто.");
}

test("extractMessageText и cleanTelegramExport очищают шум, учитывают from_id, почти-дубли и короткие интенты", () => {
    assert.equal(
        extractMessageText(["Продам ", { type: "bold", text: "велосипед" }, "\r\n\r\n\r\n   цена 5000 "]),
        "Продам велосипед\n\nцена 5000"
    );

    const sample = {
        name: "ВЯЗЬМА БАРАХОЛКА",
        messages: [
            { id: 1, type: "service", date: "2026-10-01T10:00:00", actor: "Admin", text: "" },
            { id: 2, type: "message", date: "2026-10-01T10:01:00", from: "Иван", from_id: "user1", text: "🔥🔥🔥" },
            { id: 3, type: "message", date: "2026-10-01T10:02:00", from: "Иван", from_id: "user1", text: "/start" },
            { id: 4, type: "message", date: "2026-10-01T10:03:00", from: "Гость", from_id: "user2", text: "ок" },
            { id: 5, type: "message", date: "2026-10-01T10:04:00", from: "Анна", from_id: "user3", text: "Продам диван, 5000 рублей" },
            { id: 6, type: "message", date: "2026-10-01T10:05:00", from: "Анна", from_id: "user3", text: "Продам диван,   5000 рублей" },
            { id: 7, type: "message", date: "2026-10-01T10:06:00", from: "Анна", from_id: "user3", reply_to_message_id: 5, text: "продано" },
            { id: 8, type: "message", date: "2026-10-01T10:07:00", date_unixtime: "1790849220", from: null, from_id: "user99", text: "Куплю" },
            { id: 9, type: "message", date: "2026-10-01T10:07:12", date_unixtime: "1790849232", from: null, from_id: "user99", text: "Капот на приору цвет серебро" },
            {
                id: 10,
                type: "message",
                date: "2026-10-01T10:08:00",
                from: "Борис",
                from_id: "user4",
                text: "Продаётся автомобиль Лада Приора 2011 года, пробег 175 000 км, серебристый цвет, кондиционер, электроруль, полный комплект документов, цена 299 000 рублей."
            },
            {
                id: 11,
                type: "message",
                date: "2026-10-02T10:08:00",
                from: "Борис",
                from_id: "user4",
                text: "Продаётся автомобиль Лада Приора 2011 года, пробег 175 000 км, серебристый цвет, кондиционер, электроруль, полный комплект документов, цена 299 000 рублей, срочно!"
            }
        ]
    };

    const cleaned = cleanTelegramExport(sample);
    assert.equal(cleaned.chatName, "ВЯЗЬМА БАРАХОЛКА");
    assert.equal(cleaned.stats.rawMessages, 11);
    assert.equal(cleaned.stats.keptMessages, 5);
    assert.deepEqual(cleaned.messages.map(m => m.id), [6, 7, 8, 9, 11]);
    // Ответ на удалённый дубль ID 5 перепривязан к свежему ID 6
    assert.equal(cleaned.messages.find(m => m.id === 7)?.replyToId, 6);
    assert.equal(cleaned.messages.find(m => m.id === 8)?.author, "Удалённый аккаунт (user99)");
    assert.deepEqual(cleaned.stats.excludedByReason, {
        service: 1,
        empty_or_media_only: 1,
        bot_command: 1,
        noise_short: 1,
        duplicate_spam: 1,
        near_duplicate: 1
    });
});

test("chunkMessages не склеивает разные аккаунты с from: null, объявления модератора и не режет слова", () => {
    const moderatorAds = Array.from({ length: 12 }, (_, idx) => ({
        id: 200 + idx,
        author: "Модератор",
        authorId: "mod1",
        date: "2026-10-01T00:36:00",
        dateUnix: 1000 + idx * 10,
        text: idx === 11 ? "Айфон Х 256гб 11000р https://vk.com/id1" : `Товар №${idx} телефон 8900111223${idx % 10}`,
        replyToId: null
    }));

    const messages = [
        ...moderatorAds,
        {
            id: 301,
            author: "Удалённый аккаунт (userA)",
            authorId: "userA",
            date: "2026-10-01T01:00:00",
            dateUnix: 2000,
            text: "Отдам стол письменный",
            replyToId: null
        },
        {
            id: 302,
            author: "Удалённый аккаунт (userB)",
            authorId: "userB",
            date: "2026-10-01T01:00:10",
            dateUnix: 2010,
            text: "Куплю велосипед",
            replyToId: null
        },
        {
            id: 303,
            author: "Удалённый аккаунт (userC)",
            authorId: "userC",
            date: "2026-10-01T01:05:00",
            dateUnix: 2300,
            text: "Куплю",
            replyToId: null
        },
        {
            id: 304,
            author: "Удалённый аккаунт (userC)",
            authorId: "userC",
            date: "2026-10-01T01:05:10",
            dateUnix: 2310,
            text: "Капот приора серебро",
            replyToId: null
        },
        {
            id: 305,
            author: "Продавец",
            authorId: "userD",
            date: "2026-10-01T02:00:00",
            dateUnix: 6000,
            text: "Уникальное длинное объявление о продаже техники. ".repeat(35),
            replyToId: null
        }
    ];

    const { chunks, stats } = chunkMessages(messages, { maxChars: 450, overlapChars: 80, burstWindowSec: 45 });
    // Короткие посты модератора не склеились даже при паузе 10 секунд
    assert.deepEqual(chunks.find(c => c.primaryMessageId === 211)?.messageIds, [211]);
    // Разные удалённые аккаунты не склеились
    assert.deepEqual(chunks.find(c => c.primaryMessageId === 301)?.messageIds, [301]);
    assert.deepEqual(chunks.find(c => c.primaryMessageId === 302)?.messageIds, [302]);
    // Короткий интент "Куплю" склеился со следующим постом того же authorId
    assert.deepEqual(chunks.find(c => c.primaryMessageId === 303)?.messageIds, [303, 304]);

    const longParts = chunks.filter(c => c.primaryMessageId === 305);
    assert.ok(longParts.length >= 2);
    assert.ok(stats.splitChunks >= 2);
    assert.ok(longParts[1].text.includes("продолжение:"));
    // Проверяем отсутствие обрезки посреди слова (после префикса начинается целое слово)
    const afterPrefix = longParts[1].text.split("\n").slice(1).join(" ");
    assert.ok(/^[\p{Lu}\p{Ll}]/u.test(afterPrefix));
});

test("journal.js восстанавливается после битой строки с \\n и CRLF, а imports.js не портит seen на пустых ИСУ", async t => {
    const folder = await mkdtemp(join(tmpdir(), "lab6-hardening-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const path = join(folder, "audit.ndjson");

    const ev1 = { id: "id-1", type: "student.created", at: "2026-12-01T00:00:00Z", student: { isu: "12345", fio: "А" }, actor: { id: "1", username: "admin" } };
    await writeFile(path, JSON.stringify(ev1) + "\r\n{corrupt-json\n", "utf8");
    const journal = await openJournal(path);
    try {
        const page = await journal.page(10, Infinity);
        assert.deepEqual(page.items, [ev1]);
    } finally {
        await journal.close();
    }

    const progress = [];
    const imports = createImports(async (_path, { json }) => {
        if (!json.isu) throw Object.assign(new Error("Пустой ИСУ"), { status: 422 });
        return { data: json };
    }, { onProgress: ev => progress.push(ev) });

    const job = imports.start(
        [
            { row: 2, student: { isu: "", fio: "А" } },
            { row: 3, student: { isu: "", fio: "Б" } },
            { row: 4, student: { isu: "123456", fio: "В" } }
        ],
        { id: 1 },
        "Bearer x"
    );
    assert.ok(imports.activeFor({ id: 1 }));
    await eventually(() => imports.get(job.id, { id: 1 })?.status === "done");
    const result = imports.get(job.id, { id: 1 });
    assert.deepEqual([result.created, result.conflicts, result.rejected], [1, 0, 2]);
    assert.ok(progress.some(p => p.type === "csv.import.progress" && p.status === "done"));
});

test("RAG endpoints, очередь с WebSocket-прогрессом, права USER/ADMIN и защита от переворота статуса", async t => {
    const dataDir = await mkdtemp(join(tmpdir(), "lab7-rag-"));
    const exportPath = join(dataDir, "export.json");
    const secret = "test-service-secret-with-32-characters";
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 120 })).toString("base64url");
    const admin = `header.${payload}.admin`;
    const user = `header.${payload}.user`;

    await writeFile(exportPath, JSON.stringify({
        name: "ВЯЗЬМА БАРАХОЛКА",
        messages: [
            {
                id: 101,
                type: "message",
                date: "2026-11-10T12:00:00",
                from: "Алексей",
                from_id: "user101",
                text: "Продам холодильник Indesit двухкамерный, высота 185 см, цена 15000 руб."
            },
            {
                id: 102,
                type: "message",
                date: "2026-11-11T14:30:00",
                from: "Елена",
                from_id: "user102",
                text: "Сдаётся однокомнатная квартира в центре Вязьмы на ул. Заслонова, 18000 руб/мес."
            }
        ]
    }));

    const mockJava = createServer((request, response) => {
        const url = new URL(request.url, "http://localhost");
        const reply = (status, data) => {
            response.writeHead(status, { "content-type": "application/json" });
            response.end(JSON.stringify(data));
        };
        if (url.pathname === "/api/auth/me") {
            if (request.headers.authorization === `Bearer ${admin}`) return reply(200, { id: 1, username: "admin", role: "ADMIN" });
            if (request.headers.authorization === `Bearer ${user}`) return reply(200, { id: 2, username: "user", role: "USER" });
            return reply(401, { detail: [{ message: "Требуется авторизация." }] });
        }
        if (url.pathname === "/api/internal/realtime/events") return reply(200, []);
        return reply(404, {});
    }).listen(0, "127.0.0.1");
    await once(mockJava, "listening");

    const collections = new Map();
    const aliases = new Map();
    let failEmbed = false;
    const fakeQdrant = {
        collection: "test_col",
        async health() {
            return { ok: true };
        },
        async info() {
            const target = aliases.get("test_col") || "test_col";
            const pts = collections.get(target);
            return pts ? { status: "green", pointsCount: pts.length } : null;
        },
        async createCollection(name) {
            collections.set(name, []);
        },
        async deleteCollection(name) {
            collections.delete(name);
        },
        async atomicSwap(staging, alias) {
            const old = aliases.get(alias);
            aliases.set(alias, staging);
            if (old && old !== staging) collections.delete(old);
        },
        async upsertPoints(points, { targetCollection } = {}) {
            const arr = collections.get(targetCollection) || [];
            arr.push(...points);
            collections.set(targetCollection, arr);
        },
        async search(vector) {
            const target = aliases.get("test_col") || "test_col";
            const pts = collections.get(target) || [];
            return pts
                .map(point => ({
                    id: point.id,
                    score: point.vector.reduce((sum, val, idx) => sum + val * vector[idx], 0),
                    payload: point.payload
                }))
                .sort((a, b) => b.score - a.score);
        }
    };

    const fakeProviders = {
        embedProvider: "mock",
        llmProvider: "mock",
        embedModel: "mock-embed",
        llmModel: "mock-llm",
        async health() {
            return { ok: true, provider: "mock", models: ["mock-embed", "mock-llm"], embedReady: true, llmReady: true };
        },
        async embed(texts) {
            if (failEmbed) {
                const err = new Error("Ollama недоступна для тест-сбоя");
                err.status = 503;
                throw err;
            }
            return texts.map(t => {
                const lower = t.toLowerCase();
                if (lower.includes("холодильник") || lower.includes("indesit")) return [1, 0, 0];
                if (lower.includes("квартир") || lower.includes("заслонова")) return [0, 1, 0];
                return [0, 0, 1];
            });
        },
        async describeImageJson({ imageBase64 }) {
            assert.ok(imageBase64.length > 0);
            return {
                is_product: true,
                item_name: "Двухкамерный холодильник",
                category: "Бытовая техника",
                brand: "Indesit",
                model: null,
                attributes: ["белый", "двухкамерный"],
                search_query: "холодильник Indesit",
                visual_summary: "Белый двухкамерный холодильник в хорошем состоянии."
            };
        },
        async generateJson({ system, user: prompt }) {
            if (prompt.includes("ложный отказ")) {
                return {
                    status: "not_found",
                    answer: "Подтверждений не найдено.",
                    missing_info: null,
                    cited_message_ids: [101]
                };
            }
            if (system.includes("Нэко-тян")) {
                return {
                    status: "answered",
                    answer: "Мурр~ Вот что я нашла, ня: [ID: 101] Холодильник Indesit за 15000 руб.!",
                    missing_info: null,
                    cited_message_ids: [101]
                };
            }
            assert.ok(!system.includes("Мурр") && !system.includes("кошкодевочк"), "Standard SYSTEM_PROMPT must stay neutral");
            if (prompt.includes("гарантия") || prompt.includes("год выпуска")) {
                return {
                    status: "partial",
                    answer: "В объявлении ID 101 продаётся двухкамерный холодильник Indesit за 15000 руб.",
                    missing_info: ["год выпуска", "гарантия"],
                    cited_message_ids: [101]
                };
            }
            return {
                status: "answered",
                answer: "Продаётся двухкамерный холодильник Indesit [ID: 101] за 15000 руб.",
                missing_info: null,
                cited_message_ids: [101, 999999]
            };
        }
    };

    const app = await createRealtimeServer({
        apiBase: `http://127.0.0.1:${mockJava.address().port}`,
        secret,
        dataDir,
        pollMs: 500,
        rag: {
            defaultExportPath: exportPath,
            qdrant: fakeQdrant,
            providers: fakeProviders,
            batchSize: 1
        }
    });
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    const base = `http://127.0.0.1:${app.server.address().port}`;

    t.after(async () => {
        await app.close();
        await new Promise(resolve => mockJava.close(resolve));
        await rm(dataDir, { recursive: true, force: true });
    });

    const req = (path, { token = admin, method = "GET", json } = {}) =>
        fetch(base + "/api/realtime" + path, {
            method,
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(json !== undefined ? { "Content-Type": "application/json" } : {})
            },
            body: json !== undefined ? JSON.stringify(json) : undefined
        });

    assert.equal((await req("/rag/status", { token: null })).status, 401);
    assert.equal((await req("/rag/index", { token: user, method: "POST", json: {} })).status, 403);
    assert.equal((await req("/ticket", { token: user, method: "POST" })).status, 403);
    assert.equal((await req("/rag/status", { token: user })).status, 200);
    assert.equal((await req("/rag/index", { method: "POST", json: { exportData: { bad: true } } })).status, 422);

    const { ticket } = await (await req("/ticket", { method: "POST" })).json();
    const ws = new WebSocket(base.replace("http:", "ws:") + "/api/realtime/socket", {
        protocols: ["students.v1", ticket],
        headers: { Origin: base }
    });
    await new Promise((resolve, reject) => {
        ws.addEventListener("open", resolve, { once: true });
        ws.addEventListener("error", reject, { once: true });
    });
    const ragEvents = [];
    ws.addEventListener("message", ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.type === "rag.index.progress") ragEvents.push(msg);
    });

    const indexRes = await req("/rag/index", { method: "POST", json: { source: "default" } });
    assert.equal(indexRes.status, 202);
    const initialJob = await indexRes.json();
    assert.ok(initialJob.jobId);

    const finished = await eventually(async () => {
        const job = await (await req(`/rag/jobs/${initialJob.jobId}`, { token: user })).json();
        return job.status === "done" ? job : null;
    });
    assert.equal(finished.processed, 2);
    assert.equal(finished.total, 2);
    assert.ok(ragEvents.some(e => e.jobId === initialJob.jobId && e.stage === "done" && e.processed === 2));

    const askAnswered = await (await req("/rag/ask", {
        token: user,
        method: "POST",
        json: { question: "Какие холодильники продают?" }
    })).json();
    assert.equal(askAnswered.status, "answered");
    assert.equal(askAnswered.meta.persona, "standard");
    assert.equal(askAnswered.sources.length, 1);
    assert.equal(askAnswered.sources[0].messageId, 101);
    assert.ok(askAnswered.sources[0].fullText.includes("Indesit"));

    const askNeko = await (await req("/rag/ask", {
        token: user,
        method: "POST",
        json: { question: "Какие холодильники продают?", persona: "neko" }
    })).json();
    assert.equal(askNeko.meta.persona, "neko");
    assert.ok(askNeko.answer.includes("Мурр"));
    assert.equal(askNeko.sources[0].messageId, 101);

    const askPartial = await (await req("/rag/ask", {
        token: user,
        method: "POST",
        json: { question: "Какой год выпуска и есть ли гарантия у холодильника?" }
    })).json();
    assert.equal(askPartial.status, "partial");
    assert.equal(askPartial.missingInfo, "год выпуска, гарантия");

    // Проверяем, что статус not_found не переворачивается в answered даже если LLM вернула ID
    const askRefusal = await (await req("/rag/ask", {
        token: user,
        method: "POST",
        json: { question: "холодильник ложный отказ" }
    })).json();
    assert.equal(askRefusal.status, "not_found");
    assert.equal(askRefusal.sources.length, 0);

    const askNotFound = await (await req("/rag/ask", {
        token: user,
        method: "POST",
        json: { question: "Продаёт ли кто-то космический корабль?" }
    })).json();
    assert.equal(askNotFound.status, "not_found");
    assert.equal(askNotFound.sources.length, 0);

    // Поиск по фото (JPEG magic bytes): 401 гостю, 422 на битый файл, 200 USER/ADMIN с vision + sources
    const tinyJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString("base64");
    assert.equal((await req("/rag/search-by-image", { token: null, method: "POST", json: { imageBase64: tinyJpeg, mimeType: "image/jpeg" } })).status, 401);
    assert.equal((await req("/rag/search-by-image", { token: user, method: "POST", json: { imageBase64: Buffer.from("not-an-image").toString("base64"), mimeType: "image/jpeg" } })).status, 422);

    const byImageRes = await req("/rag/search-by-image", {
        token: user,
        method: "POST",
        json: { imageBase64: `data:image/jpeg;base64,${tinyJpeg}`, hint: "до 20000" }
    });
    assert.equal(byImageRes.status, 200);
    const byImage = await byImageRes.json();
    assert.equal(byImage.status, "answered");
    assert.equal(byImage.vision.itemName, "Двухкамерный холодильник");
    assert.equal(byImage.vision.brand, "Indesit");
    assert.ok(byImage.retrievalQuery.includes("холодильник Indesit"));
    assert.equal(byImage.sources.length, 1);
    assert.equal(byImage.sources[0].messageId, 101);
    assert.equal(typeof byImage.meta.visionLatencyMs, "number");

    // TTS endpoint и очистка текста для милой озвучки Нэко-тян
    const speech = sanitizeForSpeech("• [ID: 101] Холодильник за 15 000 ₽ — https://t.me/abc ~ ня!");
    assert.ok(speech.includes("объявление номер 101"));
    assert.ok(speech.includes("15 000 рублей"));
    assert.ok(!speech.includes("https://"));
    assert.equal((await req("/rag/tts", { token: null, method: "POST", json: { text: "Ня" } })).status, 401);
    assert.equal((await req("/rag/tts", { token: user, method: "POST", json: { text: "   " } })).status, 422);

    // Сбой при переиндексации не удаляет живой alias test_col и возвращает 503 на /ask
    failEmbed = true;
    const ask503 = await req("/rag/ask", { token: user, method: "POST", json: { question: "холодильник" } });
    assert.equal(ask503.status, 503);

    const failRes = await req("/rag/index", { method: "POST", json: { source: "default" } });
    const failJob = await failRes.json();
    const failed = await eventually(async () => {
        const job = await (await req(`/rag/jobs/${failJob.jobId}`)).json();
        return job.status === "failed" ? job : null;
    });
    assert.ok(failed.error.includes("Ollama недоступна"));
    assert.ok(ragEvents.some(e => e.jobId === failJob.jobId && e.status === "failed"));

    // После сбоя прежняя коллекция по-прежнему жива
    failEmbed = false;
    const stillAlive = await req("/rag/ask", { token: user, method: "POST", json: { question: "холодильник" } });
    assert.equal(stillAlive.status, 200);
    ws.close();
});
