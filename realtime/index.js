import { createRealtimeServer } from "./server.js";

const service = await createRealtimeServer({
    apiBase: process.env.JAVA_API_BASE || "http://127.0.0.1:8000",
    secret: process.env.REALTIME_SERVICE_SECRET,
    dataDir: process.env.REALTIME_DATA_DIR || "./realtime-data",
    rag: {
        defaultExportPath: process.env.RAG_EXPORT_PATH || "./rag-data/vyazma_baraholka.json"
    }
});
const port = Number(process.env.REALTIME_PORT || 8090);
const host = process.env.REALTIME_HOST || "127.0.0.1";
service.server.listen(port, host, () => console.log(`Realtime service listening on ${host}:${port}`));

async function shutdown() {
    await service.close();
    process.exit(0);
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
