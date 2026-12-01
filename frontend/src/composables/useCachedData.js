// Время получения ответов. Хранится только в браузере: общий для всех запросов серверный кеш
// показал бы одному пользователю данные, загруженные для другого.
const fetchedAt = new Map();

// useLazyAsyncData с временем жизни ответа. Пока ответ свежий, повторное открытие страницы
// берёт его из кеша Nuxt по ключу (cache hit) и не обращается к API. Устаревший или
// сброшенный ответ запрашивается заново (cache miss).
export function useCachedData(key, handler, ttl = 30_000) {
    return useLazyAsyncData(
        key,
        async (nuxtApp, context) => {
            const data = await handler(nuxtApp, context);
            fetchedAt.set(key, Date.now());
            return data;
        },
        {
            getCachedData(key, nuxtApp, context) {
                if (import.meta.server) return;
                const data = nuxtApp.payload.data[key];
                if (data === undefined) return;
                // Ответ, полученный при SSR, приходит вместе со страницей.
                if (nuxtApp.isHydrating) {
                    fetchedAt.set(key, Date.now());
                    return data;
                }
                // Явное обновление всегда идёт к API.
                if (context.cause !== "initial") return;
                if (Date.now() - (fetchedAt.get(key) ?? 0) < ttl) return data;
            }
        }
    );
}

// Инвалидация по событию: ответы с таким началом ключа будут запрошены заново.
export function expireCachedData(prefix) {
    for (const key of fetchedAt.keys()) {
        if (key.startsWith(prefix)) fetchedAt.delete(key);
    }
}

export function expireCachedStudent(isu) {
    fetchedAt.delete(`student:${isu}`);
}
