export default defineEventHandler(async event => {
    const { realtimeBase } = useRuntimeConfig(event);
    try {
        return await proxyRequest(event, realtimeBase + event.path);
    } catch {
        setResponseStatus(event, 502);
        return { detail: [{ field: null, message: "Сервис реального времени недоступен." }] };
    }
});
