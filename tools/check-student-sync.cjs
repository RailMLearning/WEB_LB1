const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const env = {
    ...Object.fromEntries(
        fs
            .readFileSync(path.join(root, ".env"), "utf8")
            .split(/\r?\n/)
            .filter(line => line.includes("=") && !line.startsWith("#"))
            .map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])
    ),
    ...process.env
};
const base = process.env.LAB5_URL || "http://127.0.0.1:8080";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

async function main() {
    const browser = await chromium.launch({
        headless: true,
        executablePath: process.env.BROWSER_PATH || (fs.existsSync(edge) ? edge : undefined)
    });
    const contexts = [await browser.newContext(), await browser.newContext()];
    const isu = "0" + crypto.randomInt(100000, 999999);
    const marker = `sync-${crypto.randomUUID()}`;
    const errors = [];
    let accessToken;
    try {
        for (const context of contexts) {
            const response = await context.request.post(base + "/api/auth/login", {
                data: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }
            });
            assert.equal(response.status(), 200);
            const session = await response.json();
            accessToken ||= session.accessToken;
            const tokens = { accessToken: session.accessToken, refreshToken: session.refreshToken };
            await context.addCookies([
                { name: "studentAuth", value: encodeURIComponent(JSON.stringify(tokens)), url: base }
            ]);
            context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
        }
        const writer = await contexts[0].newPage();
        const neighbor = await contexts[0].newPage();
        const separate = await contexts[1].newPage();
        await neighbor.addInitScript(() => {
            const original = window.setInterval;
            window.setInterval = function (callback, delay, ...args) {
                if (delay === 5000) return 0;
                return original.call(this, callback, delay, ...args);
            };
        });
        for (const page of [neighbor, separate]) {
            await page.goto(base + "/students");
            await page.getByRole("searchbox", { name: "Поиск студентов" }).fill(marker);
            await page.getByRole("heading", { name: "Студенты не найдены" }).waitFor();
        }
        await writer.goto(base + "/students/new");
        const student = {
            isu,
            fio: "Оконный Студент",
            grid: "M3301",
            dnum: "8",
            rnum: "42",
            expdate: "2026-10-20",
            notes: marker
        };
        for (const [field, value] of Object.entries(student)) {
            await writer.locator(`[name=${field}]`).fill(value);
        }
        await writer.getByRole("button", { name: "Сохранить", exact: true }).click();
        await writer.waitForURL(base + "/students/" + isu);
        for (const page of [neighbor, separate]) {
            await page.locator(`tr[data-isu="${isu}"]`).waitFor({ timeout: 12000 });
        }
        console.log("OK create: neighboring window via storage, separate session via polling");

        await writer.goto(base + `/students/${isu}/edit`);
        await writer.locator("[name=fio]").fill("Изменённый Студент");
        await writer.getByRole("button", { name: "Сохранить", exact: true }).click();
        await writer.waitForURL(base + "/students/" + isu);
        for (const page of [neighbor, separate]) {
            await page
                .locator(`tr[data-isu="${isu}"]`)
                .getByText("Изменённый Студент")
                .waitFor({ timeout: 12000 });
            assert.equal(
                await page.getByRole("searchbox", { name: "Поиск студентов" }).inputValue(),
                marker
            );
        }
        console.log("OK edit: both lists update and preserve their filters");

        await writer.goto(base + "/students");
        await writer.getByRole("searchbox", { name: "Поиск студентов" }).fill(marker);
        const row = writer.locator(`tr[data-isu="${isu}"]`);
        await row.getByRole("button", { name: /Удалить/ }).click();
        await writer
            .getByRole("dialog")
            .getByRole("button", { name: /Удалить/ })
            .click();
        for (const page of [neighbor, separate]) {
            await page
                .locator(`tr[data-isu="${isu}"]`)
                .waitFor({ state: "detached", timeout: 12000 });
            await page.getByRole("heading", { name: "Студенты не найдены" }).waitFor();
        }
        console.log("OK delete: removed from both windows without reloading the document");

        await separate.goto(base + "/profile");
        await separate.getByRole("heading", { name: "Мой профиль", exact: true }).waitFor();
        let listRequests = 0;
        separate.on("request", request => {
            if (/\/api\/requests(?:\?|$)/.test(request.url())) listRequests += 1;
        });
        await separate.waitForTimeout(5500);
        assert.equal(listRequests, 0, "polling stops after leaving the list");
        assert.deepEqual(errors, []);
        console.log("OK leaving the list stops polling; no JavaScript exceptions");
    } finally {
        if (accessToken) {
            await contexts[0].request
                .delete(base + "/api/requests/" + isu, {
                    headers: { Authorization: `Bearer ${accessToken}` }
                })
                .catch(() => {});
        }
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
