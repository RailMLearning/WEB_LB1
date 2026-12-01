import { useAuthStore } from "../stores/auth.js";

// Выполняется перед каждым маршрутом: на сервере при SSR (ответ 302) и в браузере при переходах.
export default defineNuxtRouteMiddleware(async to => {
    const auth = useAuthStore();
    await auth.initialize();
    if (to.meta.requiresAuth && !auth.isAuthenticated) {
        // При серверном редиректе состояние хранилища не переходит в следующий запрос,
        // поэтому причина передаётся в адресе.
        const query = { redirect: to.fullPath, ...(auth.notice && { expired: "1" }) };
        return navigateTo({ path: "/login", query });
    }
    if (to.meta.adminOnly && !auth.isAdmin) return navigateTo("/forbidden");
    if (to.meta.realtimeOnly && !useRuntimeConfig().public.realtimeEnabled)
        throw createError({ statusCode: 404, fatal: true });
    if (to.meta.guestOnly && auth.isAuthenticated) return navigateTo(safeRedirect(to.query.redirect));
});
