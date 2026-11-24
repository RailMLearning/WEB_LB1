// Браузер обращается к Java API через тот же origin, что и страницы, поэтому CORS не нужен.
// Запрос уходит в Java без изменений: проверки, роли и данные остаются на backend.
export default defineEventHandler(async event => {
    const { apiBase } = useRuntimeConfig(event);
    const options = {
        // Java строит Location по своему внутреннему адресу; наружу отдаём путь на этом же origin.
        onResponse(event, response) {
            const location = response.headers.get("location");
            if (location?.startsWith(apiBase)) {
                setResponseHeader(event, "location", location.slice(apiBase.length));
            }
        }
    };
    if (event.method === "QUERY") {
        // shortcut: h3 1.x передаёт тело только у POST, PUT, PATCH и DELETE; убрать после перехода на h3 2
        const chunks = [];
        for await (const chunk of event.node.req) chunks.push(chunk);
        options.fetchOptions = { body: Buffer.concat(chunks) };
    }
    try {
        return await proxyRequest(event, apiBase + event.path, options);
    } catch {
        setResponseStatus(event, 502);
        return { detail: [{ field: null, message: "Сервер API недоступен." }] };
    }
});
