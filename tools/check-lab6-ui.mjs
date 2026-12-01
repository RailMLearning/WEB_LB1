import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { parseCsv, writeCsv } from "../realtime/csv.js";

const base = process.env.LAB6_URL || "http://127.0.0.1:8080";
const username = process.env.ADMIN_USERNAME;
const password = process.env.ADMIN_PASSWORD;
const api = (path, { token, method = "GET", data } = {}) => fetch(base + "/api" + path, {
    method,
    headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(data && { "Content-Type": "application/json" })
    },
    body: data && JSON.stringify(data)
});

async function login(username, password) {
    const response = await api("/auth/login", { method: "POST", data: { username, password } });
    assert.equal(response.status, 200);
    return response.json();
}

async function pageWithSession(browser, session) {
    const context = await browser.newContext();
    await context.addCookies([{
        name: "studentAuth",
        value: encodeURIComponent(JSON.stringify({
            accessToken: session.accessToken, refreshToken: session.refreshToken
        })),
        url: base
    }]);
    return context.newPage();
}

const session = await login(username, password);
const token = session.accessToken;
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
const cleanup = new Set();
const notes = `Проверка ${randomUUID()}, "цитата"\nСледующая строка`;

async function availableIsu() {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const isu = "0" + randomInt(100000, 1000000);
        if ((await api(`/requests/${isu}`, { token })).status === 404) return isu;
    }
    assert.fail("Свободный тестовый ИСУ не найден.");
}

try {
    const { refreshToken, accessToken } = await login(username, password);
    const list = await pageWithSession(browser, session);
    const audit = await pageWithSession(browser, { refreshToken, accessToken });
    const events = [];
    audit.on("websocket", socket => {
        if (socket.url().endsWith("/api/realtime/socket")) {
            socket.on("framereceived", ({ payload }) => {
                if (typeof payload !== "string") return;
                const event = JSON.parse(payload);
                if (event.student) events.push(event);
            });
        }
    });
    await list.goto(base + "/students");
    await audit.goto(base + "/audit");
    await Promise.all([list, audit].map(page => page.getByText("WebSocket подключён", { exact: true }).waitFor()));
    assert.equal((await api("/internal/realtime/events", { token })).status, 404);
    assert.equal((await api("/realtime/ticket", { method: "POST" })).status, 401);

    const isu = await availableIsu();
    const fixture = {
        isu,
        fio: "Проверочный Студент",
        grid: "M3301",
        dnum: 8,
        rnum: 42,
        expdate: "2026-10-20",
        foreigner: false,
        notes
    };
    await list.getByRole("searchbox", { name: "Поиск студентов" }).fill(isu);
    const create = await api("/requests", { token, method: "POST", data: fixture });
    assert.equal(create.status, 201);
    cleanup.add(isu);
    await list.locator(`tr[data-isu="${isu}"]`).waitFor();
    const eventRow = (action, currentIsu) => audit.getByRole("row")
        .filter({ hasText: action }).filter({ hasText: currentIsu });
    await eventRow("Создание", isu).waitFor();
    assert.ok((await eventRow("Создание", isu).innerText()).includes(username));
    const nextIsu = await availableIsu();
    assert.equal((await api(`/requests/${isu}`, { token, method: "PATCH", data: { isu: nextIsu } })).status, 200);
    cleanup.delete(isu);
    cleanup.add(nextIsu);
    await eventRow("Изменение", nextIsu).waitFor();
    assert.ok((await eventRow("Изменение", nextIsu).innerText()).includes(isu));
    assert.equal((await api(`/requests/${nextIsu}`, { token, method: "DELETE" })).status, 204);
    cleanup.delete(nextIsu);
    await eventRow("Удаление", nextIsu).waitFor();
    assert.deepEqual(
        events.filter(item => [isu, nextIsu].includes(item.student.isu)).map(item => item.type),
        ["student.created", "student.updated", "student.deleted"]
    );
    console.log("OK WebSocket через Nginx, обновление списка и аудит CRUD");

    await list.getByRole("link", { name: "Импорт и экспорт CSV" }).click();
    const importedIsu = await availableIsu();
    const imported = { ...fixture, isu: importedIsu };
    const invalid = { ...fixture, isu: await availableIsu(), grid: "?" };
    const file = Buffer.from([...writeCsv([imported, imported, invalid])].join(""));
    await list.getByLabel("Файл CSV").setInputFiles({ name: "students.csv", mimeType: "text/csv", buffer: file });
    await list.getByRole("button", { name: "Импортировать", exact: true }).click();
    await list.getByText(/Обработано 3 из 3/).waitFor();
    cleanup.add(importedIsu);
    await list.getByText(/Добавлено 1, конфликтов 1, ошибок 1/).waitFor();
    const [download] = await Promise.all([
        list.waitForEvent("download"),
        list.getByRole("button", { name: "Скачать CSV" }).click()
    ]);
    assert.equal(download.suggestedFilename(), "students.csv");
    const parts = [];
    for await (const part of await download.createReadStream()) parts.push(part);
    const exported = parseCsv(Buffer.concat(parts)).find(item => item.student.isu === importedIsu);
    assert.equal(exported?.student.notes, notes);
    console.log("OK импорт CSV с конфликтом и ошибкой, экспорт с сохранением многострочного поля");
    await list.setViewportSize({ width: 390, height: 844 });
    assert.ok(await list.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    const user = `lab6_${randomUUID().slice(0, 8)}`;
    const userPassword = "ExampleLab6-valid-password";
    assert.equal((await api("/auth/register", {
        method: "POST", data: { username: user, email: `${user}@example.test`, password: userPassword }
    })).status, 201);
    const ordinary = await login(user, userPassword);
    assert.equal((await api("/realtime/ticket", { method: "POST", token: ordinary.accessToken })).status, 403);
    const reader = await pageWithSession(browser, ordinary);
    await reader.goto(base + "/audit");
    assert.equal(new URL(reader.url()).pathname, "/forbidden");
    console.log("OK USER получает 403 на API и отказ при открытии журнала");
} finally {
    await browser.close();
    for (const isu of cleanup) {
        const response = await api(`/requests/${isu}`, { token });
        if (response.ok && (await response.json()).notes === notes)
            await api(`/requests/${isu}`, { token, method: "DELETE" });
    }
}
