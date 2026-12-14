export default defineNuxtConfig({
    compatibilityDate: "2026-11-01",
    srcDir: "src/",
    modules: ["@pinia/nuxt"],
    css: ["~/styles.css"],
    telemetry: false,
    devtools: { enabled: false },
    devServer: { port: 5173 },
    // Адрес Java API для сервера Nuxt. В контейнере задаётся переменной NUXT_API_BASE.
    runtimeConfig: {
        apiBase: process.env.DEV_API_TARGET || "http://127.0.0.1:8000",
        realtimeBase: process.env.NUXT_REALTIME_BASE || "http://127.0.0.1:8090",
        public: { realtimeEnabled: false }
    },
    app: {
        head: {
            htmlAttrs: { lang: "ru" },
            title: "Студенты общежития",
            meta: [
                { name: "viewport", content: "width=device-width, initial-scale=1" },
                { name: "theme-color", content: "#234acb" }
            ],
            link: [{ rel: "icon", href: "/favicon.ico" }]
        }
    },
    routeRules: {
        "/": { redirect: "/students" },
        // Swagger UI работает только в браузере, поэтому эта страница рендерится на клиенте.
        "/docs": { ssr: false },
        "/**": {
            headers: {
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "same-origin"
            }
        }
    }
});
