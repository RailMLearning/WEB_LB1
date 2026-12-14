import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanTelegramExport } from "../realtime/rag/cleaner.js";
import { chunkMessages } from "../realtime/rag/chunker.js";
import { createRagProviders } from "../realtime/rag/providers.js";
import { createQdrantClient } from "../realtime/rag/qdrant.js";
import { createRagService } from "../realtime/rag/service.js";

const exportPath = process.argv[2] || process.env.RAG_EXPORT_PATH || "./rag-data/vyazma_baraholka.json";
if (!existsSync(exportPath)) {
    console.error(`Файл выгрузки не найден: ${exportPath}`);
    process.exit(1);
}

const dataDir = join(tmpdir(), `lab7-eval-${Date.now()}`);
await mkdir(dataDir, { recursive: true });

try {
    const rawJson = JSON.parse(await readFile(exportPath, "utf8"));
    const cleaned = cleanTelegramExport(rawJson);
    const chunked = chunkMessages(cleaned.messages, { maxChars: 900, overlapChars: 150 });
    const chunkSizeComparison = [
        { label: "small (300/60)", maxChars: 300, overlapChars: 60 },
        { label: "production (900/150)", maxChars: 900, overlapChars: 150 },
        { label: "large (1800/300)", maxChars: 1800, overlapChars: 300 }
    ].map(cfg => {
        const res = cfg.maxChars === 900
            ? chunked
            : chunkMessages(cleaned.messages, { maxChars: cfg.maxChars, overlapChars: cfg.overlapChars });
        const totalChunks = res.stats.totalChunks || 1;
        return {
            label: cfg.label,
            maxChars: cfg.maxChars,
            overlapChars: cfg.overlapChars,
            totalChunks: res.stats.totalChunks,
            avgChunkChars: res.stats.avgChunkChars,
            maxChunkChars: res.stats.maxChunkChars,
            splitChunks: res.stats.splitChunks,
            multiMessageChunks: res.stats.multiMessageChunks,
            pctSplit: Number(((res.stats.splitChunks / totalChunks) * 100).toFixed(2))
        };
    });

    const qdrant = createQdrantClient();
    const providers = createRagProviders();

    console.log("=== ПРОВЕРКА ИНФРАСТРУКТУРЫ ===");
    console.log("Qdrant:", await qdrant.health());
    console.log("Providers:", await providers.health());

    console.log("\n=== СТАТИСТИКА ОЧИСТКИ И ЧАНКИНГА ===");
    console.log(JSON.stringify({
        chatName: cleaned.chatName,
        dateFrom: cleaned.dateFrom,
        dateTo: cleaned.dateTo,
        cleaning: cleaned.stats,
        chunking: chunked.stats,
        chunkSizeComparison
    }, null, 2));

    const multiExample = chunked.chunks.find(c => c.messageIds.length > 1);
    const nonMergedIds = new Set([11, 16, 229, 231]);
    const nonMergedAds = chunked.chunks.filter(c => nonMergedIds.has(c.primaryMessageId));
    console.log("\n=== ПРИМЕР ЧАНКА (СВЯЗАННЫЙ ТРЕД/УТОЧНЕНИЯ) ===");
    console.log(JSON.stringify(multiExample, null, 2));
    console.log("\n=== ПРИМЕР РАЗДЕЛЬНЫХ ОБЪЯВЛЕНИЙ МОДЕРАТОРА ===");
    console.log(JSON.stringify(nonMergedAds, null, 2));

    const events = [];
    const rag = await createRagService({
        dataDir,
        defaultExportPath: exportPath,
        qdrant,
        providers,
        publish: event => events.push(event)
    });

    console.log("\n=== ЗАПУСК ФОНОВОЙ ИНДЕКСАЦИИ ===");
    const job = rag.startIndex({ actor: "eval", sourceLabel: exportPath });
    console.log("Initial job:", job);

    let finalJob = job;
    while (finalJob.status === "queued" || finalJob.status === "running") {
        await new Promise(resolve => setTimeout(resolve, 1000));
        finalJob = rag.getJob(job.jobId);
        console.log(`Progress: [${finalJob.stage}] ${finalJob.processed}/${finalJob.total}`);
    }
    if (finalJob.status !== "done") {
        throw new Error(`Индексация завершилась ошибкой: ${finalJob.error}`);
    }

    const queries = [
        {
            name: "1. Точный поиск товара (холодильник)",
            question: "Какие холодильники продаются и за сколько?"
        },
        {
            name: "2. Перефразированный запрос (смартфон Apple)",
            question: "Нужен подержанный смартфон Apple с большой памятью — какие есть предложения и цены?"
        },
        {
            name: "3. Жильё (аренда квартиры в центре)",
            question: "Сдают ли однокомнатную квартиру в центре Вязьмы и какие условия аренды?"
        },
        {
            name: "4. Частичное подтверждение (Лада Приора без VIN)",
            question: "Продаётся ли Лада Приора 2011 года и указан ли в объявлении VIN-номер и количество владельцев по ПТС?"
        },
        {
            name: "5. Поиск по категории (выкуп/покупка авто)",
            question: "Есть ли объявления о покупке или выкупе автомобилей и до какой суммы?"
        },
        {
            name: "6. Связанный reply-тред (комната на Смоленской 21)",
            question: "Сдают ли комнату на улице Смоленская 21, что в ней есть из техники и какой телефон указан?"
        },
        {
            name: "7. Отсутствующий товар (отрицательный контроль)",
            question: "Продаёт ли кто-то в чате 3D-принтер Bambu Lab X1 Carbon?"
        }
    ];

    const results = [];
    for (const item of queries) {
        console.log(`\n=== ${item.name} ===`);
        console.log("Вопрос:", item.question);
        const answer = await rag.ask(item.question);
        console.log(JSON.stringify(answer, null, 2));
        results.push({ ...item, result: answer });
    }

    const output = {
        evaluatedAt: new Date().toISOString(),
        exportPath,
        indexStats: finalJob.stats,
        chunkSizeComparison,
        websocketEventsCount: events.length,
        examples: {
            replyThreadChunk: multiExample || null,
            separateModeratorAds: nonMergedAds
        },
        queries: results
    };
    await mkdir("rag-data", { recursive: true });
    await writeFile("rag-data/eval-results.json", JSON.stringify(output, null, 2), "utf8");
    console.log("\nСохранено в rag-data/eval-results.json");
} finally {
    await rm(dataDir, { recursive: true, force: true });
}
