// Описание API одинаково для всех пользователей и меняется только с новой сборкой backend,
// поэтому сервер Nuxt хранит ответ час и отдаёт его без обращения к Java.
export default defineCachedEventHandler(
    event => $fetch(useRuntimeConfig(event).apiBase + "/api/openapi.json"),
    { name: "openapi", maxAge: 3600, swr: true, getKey: () => "spec" }
);
