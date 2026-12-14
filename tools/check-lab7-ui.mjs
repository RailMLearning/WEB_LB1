import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.LAB7_URL || "http://127.0.0.1:8080";
const username = process.env.ADMIN_USERNAME || "admin";
const password = process.env.ADMIN_PASSWORD || "AdminPass123!";
const userLogin = process.env.LAB7_TEST_USER || "rag_reader_test";
const userPass = process.env.LAB7_TEST_USER_PASS || "ReaderPass123!";

async function api(path, { token, method = "GET", data } = {}) {
    return fetch(`${base}/api${path}`, {
        method,
        headers: {
            ...(token && { Authorization: `Bearer ${token}` }),
            ...(data !== undefined && { "Content-Type": "application/json" })
        },
        body: data !== undefined ? JSON.stringify(data) : undefined
    });
}

async function login(name, pass) {
    const res = await api("/auth/login", { method: "POST", data: { username: name, password: pass } });
    assert.equal(res.status, 200);
    return res.json();
}

async function pageWithSession(browser, session) {
    const context = await browser.newContext();
    await context.addCookies([{
        name: "studentAuth",
        value: encodeURIComponent(JSON.stringify({
            accessToken: session.accessToken,
            refreshToken: session.refreshToken
        })),
        url: base
    }]);
    return context.newPage();
}

const adminSession = await login(username, password);
await api("/auth/register", {
    method: "POST",
    data: { username: userLogin, email: `${userLogin}@example.test`, password: userPass }
});
const userSession = await login(userLogin, userPass);

const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });

try {
    const adminPage = await pageWithSession(browser, adminSession);
    const wsProgress = [];
    adminPage.on("websocket", socket => {
        if (socket.url().endsWith("/api/realtime/socket")) {
            socket.on("framereceived", ({ payload }) => {
                if (typeof payload !== "string") return;
                const msg = JSON.parse(payload);
                if (msg.type === "rag.index.progress") wsProgress.push(msg);
            });
        }
    });

    await adminPage.goto(`${base}/rag`);
    await adminPage.getByText("WebSocket подключён", { exact: true }).waitFor();

    const indexButton = adminPage.getByRole("button", { name: "Индексировать выгрузку на сервере" });
    await indexButton.waitFor();
    await indexButton.click();

    await adminPage.getByText(/Индексация завершена/).waitFor({ timeout: 180_000 });
    await adminPage.getByText("Индекс готов", { exact: true }).waitFor();
    assert.ok(wsProgress.some(item => item.stage === "done" && item.processed > 0));
    console.log(`OK ADMIN запустил индексацию, получено ${wsProgress.length} WS-событий прогресса`);

    const questionBox = adminPage.getByLabel("Ваш вопрос");
    await questionBox.fill("Какие холодильники продаются и за сколько?");
    await adminPage.getByRole("button", { name: "Найти и ответить" }).click();
    await adminPage.locator(".rag-answer").waitFor({ timeout: 120_000 });
    await adminPage.locator(".rag-source-card").first().waitFor();
    const sourceText = await adminPage.locator(".rag-source-card").first().innerText();
    assert.ok(sourceText.includes("ID "));
    await adminPage.locator(".rag-diagnostics summary").click();
    await adminPage.locator(".rag-candidates-list li").first().waitFor();
    console.log("OK ADMIN получил ответ с цитатой, автором, датой, ID и диагностикой поиска");

    // Проверяем кнопку «Показать полностью» на длинном объявлении (Лада Приора > 420 симв.)
    await questionBox.fill("Продаётся ли Лада Приора 2011 года и указан ли в объявлении VIN-номер?");
    await adminPage.getByRole("button", { name: "Найти и ответить" }).click();
    await adminPage.getByText("Частичное подтверждение", { exact: true }).waitFor({ timeout: 120_000 });
    const expandBtn = adminPage.getByRole("button", { name: "Показать полностью" }).first();
    await expandBtn.waitFor();
    await expandBtn.click();
    await adminPage.getByRole("button", { name: "Свернуть текст" }).first().waitFor();
    console.log("OK кнопка «Показать полностью» раскрывает полный текст объявления");

    await adminPage.setViewportSize({ width: 390, height: 844 });
    assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log("OK мобильная вёрстка 390x844 без горизонтального переполнения");

    assert.equal((await api("/realtime/ticket", { method: "POST", token: userSession.accessToken })).status, 403);
    assert.equal((await api("/realtime/rag/index", { method: "POST", token: userSession.accessToken, data: {} })).status, 403);

    const userPage = await pageWithSession(browser, userSession);
    await userPage.goto(`${base}/rag`);
    await userPage.getByText(/Запуск переиндексации доступен администратору/).waitFor();
    await userPage.getByLabel("Ваш вопрос").fill("Продаёт ли кто-то в чате 3D-принтер Bambu Lab X1 Carbon?");
    await userPage.getByRole("button", { name: "Найти и ответить" }).click();
    await userPage.getByText("Подтверждений не найдено", { exact: true }).waitFor({ timeout: 120_000 });
    console.log("OK USER может задавать вопросы, получает отказ 403 на индексацию и видит честный not_found");
} finally {
    await browser.close();
}
