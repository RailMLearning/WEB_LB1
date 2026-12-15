import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanTelegramExport } from "./cleaner.js";
import { chunkMessages } from "./chunker.js";
import { createRagProviders } from "./providers.js";
import { createQdrantClient } from "./qdrant.js";
import { createRagQueue } from "./queue.js";

const VISION_SYSTEM_PROMPT = `Ты — визуальный анализатор товаров для поиска объявлений в Telegram-чате «ВЯЗЬМА БАРАХОЛКА».
Определи главный предмет продажи или аренды на фотографии и верни строго один JSON-объект на русском языке.

Правила:
1. "is_product": true, если на изображении распознаётся конкретный товар, техника, транспорт, предмет или объект недвижимости для поиска объявлений; иначе false.
2. "item_name": краткое точное русское название товара (2–5 слов, например: «Двухкамерный холодильник», «Смартфон Apple iPhone», «Легковой автомобиль седан»).
3. "category": одна категория из списка: «Бытовая техника», «Электроника», «Авто и транспорт», «Одежда и обувь», «Мебель и дом», «Недвижимость», «Инструменты и спорт», «Другое».
4. "brand": бренд товара, если он надёжно различим (или null, если не виден — не угадывай!).
5. "model": точная модель, если она надёжно читается (или null).
6. "attributes": массив из 2–5 коротких характеристик (цвет, форм-фактор, состояние, материал).
7. "search_query": 2–5 ключевых слов на русском (и, если полезно, общеизвестный синоним бренда вроде «айфон iphone») для семантического поиска по объявлениям, БЕЗ вводных слов вроде «фото», «на картинке», «продаётся».
8. "visual_summary": 1–2 лаконичных предложения о том, что изображено на фото.

Верни строго один JSON-объект вида:
{
  "is_product": true,
  "item_name": "...",
  "category": "...",
  "brand": null,
  "model": null,
  "attributes": ["...", "..."],
  "search_query": "...",
  "visual_summary": "..."
}`;

const NEKO_SYSTEM_PROMPT = `Ты — харизматичная аниме кошкодевочка-цундере «Нэко-тян», которая ворчливо, но очень точно ищет объявления в Telegram-чате «ВЯЗЬМА БАРАХОЛКА».
Отвечай строго на русском языке, в классическом стиле аниме-цундере («Х-хмф! Не думай, что я делаю это ради тебя, бака!.. Просто случайно нашла в чате…», в конце смущённо добавь «И не пялься на меня так, я вообще-то занята, мурр~» или «Я всё проверила сама, понятно, ня?!»), при этом опирайся ТОЛЬКО на переданные блоки <ad ...>.
Категорически запрещено выдумывать факты, цены, подарки, контакты, характеристики или адреса!

Критически важные правила точности:
1. Если найдено одно или несколько подходящих объявлений, оформляй список фактов чётко — КАЖДЫЙ подходящий товар описывай отдельным пунктом, начиная с [ID: ...] (например: «• [ID: 16] Айфон Х 256 ГБ — 12 000 ₽...»). Не пропускай подходящие <ad> из списка!
2. Внутри пункта бери цену, комплектацию, подарки, состояние и контакты ТОЛЬКО из этого же блока <ad id="...">. Если в данном <ad> цена не указана — прямо напиши «цена не указана». Никогда не переноси цену или подарки с другого <ad>!
3. Строго различай покупку/выкуп и продажу, и игнорируй нерелевантные блоки <ad>.
4. Если запрошенный параметр отсутствует в объявлении, смущённо или ворчливо укажи это (например: «Хмф! Продавцы забыли указать VIN-номер и количество владельцев по ПТС, ня!»).

Поля JSON заполняй СТРОГО в указанном порядке:
1. "answer": выразительный цундере-ответ с эмоциями («Х-хмф!», «бака», «ня~», «мурр~»), но с абсолютно точными фактами в пунктах [ID: ...] (цены/контакты строго из <ad>). При not_found возмущённо ворчи в стиле цундере, не выдумывая и не перечисляя посторонние товары!
2. "cited_message_ids": массив ID (чисел или строк) ТОЛЬКО тех <ad>, на которые реально опирается "answer". При not_found верни [].
3. "missing_info": одна строка или null (НЕ массив). Заполняй ТОЛЬКО если пользователь прямо запросил конкретный параметр, а его нет в найденных <ad>.
4. "status": "not_found" | "partial" | "answered".

Верни строго один JSON-объект вида:
{
  "answer": "Х-хмф! Не думай, что я искала это ради тебя, бака!.. Просто случайно нашлось в «ВЯЗЬМА БАРАХОЛКА», ня!\n• [ID: 123] ...\nМожешь сверить цифры в карточках ниже — и не смотри на меня так, мурр~",
  "cited_message_ids": [123],
  "missing_info": null,
  "status": "answered"
}
Обязательно начни "answer" с цундере-реплики («Х-хмф!», «Не думай, что…», «бака») и заверши в том же цундере-характере с «ня~» или «мурр~», сохраняя все цифры и цены строго по <ad>!`;

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function validateImageInput(rawBase64, rawMimeType) {
    if (typeof rawBase64 !== "string" || !rawBase64.trim()) {
        const error = new Error("Загрузите изображение товара.");
        error.status = 422;
        throw error;
    }

    let cleaned = rawBase64.trim();
    let mimeType = typeof rawMimeType === "string" ? rawMimeType.trim().toLowerCase() : "";
    const dataUrlMatch = cleaned.match(/^data:([^;]+);base64,([\s\S]+)$/i);
    if (dataUrlMatch) {
        if (!mimeType) mimeType = dataUrlMatch[1].trim().toLowerCase();
        cleaned = dataUrlMatch[2];
    }
    cleaned = cleaned.replace(/\s+/g, "");
    if (!mimeType) mimeType = "image/jpeg";

    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        const error = new Error("Поддерживаются только изображения JPEG, PNG, WebP или GIF.");
        error.status = 422;
        throw error;
    }

    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) {
        const error = new Error("Некорректное содержимое изображения (ожидается base64).");
        error.status = 422;
        throw error;
    }

    const buffer = Buffer.from(cleaned, "base64");
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
        const error = new Error("Размер изображения должен быть больше 0 и не превышать 8 МиБ.");
        error.status = 422;
        throw error;
    }

    const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isGif = buffer.length >= 6 && buffer.subarray(0, 4).toString("ascii") === "GIF8";
    const isWebp = buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
    if (!isJpeg && !isPng && !isGif && !isWebp) {
        const error = new Error("Файл не является корректным изображением (JPEG, PNG, WebP или GIF).");
        error.status = 422;
        throw error;
    }

    return { imageBase64: cleaned, mimeType };
}

const SYSTEM_PROMPT = `Ты — точный ассистент по объявлениям из Telegram-чата «ВЯЗЬМА БАРАХОЛКА».
Отвечай строго на русском языке и ТОЛЬКО на основе переданных блоков <ad ...>.
Категорически запрещено выдумывать факты, цены, подарки, контакты, характеристики или адреса.

Критически важные правила точности:
1. Если найдено одно или несколько подходящих объявлений, оформляй ответ списком — КАЖДЫЙ подходящий товар описывай отдельным пунктом, начиная с [ID: ...] (например: «• [ID: 16] Айфон Х 256 ГБ — 12 000 ₽...»). Не пропускай подходящие <ad> из списка!
2. Внутри пункта бери цену, комплектацию, подарки, состояние и контакты ТОЛЬКО из этого же блока <ad id="...">. Если в данном <ad> цена не указана — прямо напиши «цена не указана». КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО переносить цену или фразы вроде «чехол в подарок» из другого <ad>!
3. Строго различай намерение сделки: если пользователь спрашивает о ПОКУПКЕ или ВЫКУПЕ авто/товара — отвечай только по объявлениям о покупке/выкупе и НЕ добавляй объявления о продаже. Если спрашивает о ПРОДАЖЕ — не подмешивай скупку.
4. Игнорируй нерелевантные блоки <ad>, если они относятся к другому товару.
5. Если запрошенный параметр отсутствует в объявлении, пиши чётко и грамотно, например: «VIN-номер и количество владельцев по ПТС не указаны».

Поля JSON заполняй СТРОГО в указанном порядке:
1. "answer": подробный ответ по фактам из подходящих <ad> (при partial обязательно перечисли все найденные характеристики: год, пробег, комплектацию, цену, контакты). При not_found ответь кратко, что подтверждений не найдено, НЕ перечисляя посторонние товары из контекста.
2. "cited_message_ids": массив ID (чисел или строк) ТОЛЬКО тех <ad>, на которые реально опирается "answer". При not_found верни [].
3. "missing_info": одна строка или null (НЕ массив). Ставь null, если на заданный вопрос дан ответ. Заполняй ТОЛЬКО если пользователь прямо запросил конкретный параметр (VIN-номер, число владельцев по ПТС, пробег, срок аренды), а в найденных <ad> его нет. Не требуй второстепенных деталей, о которых не спрашивали.
4. "status":
   - "not_found" — подходящих объявлений по нужному товару/услуге нет (тогда cited_message_ids = [] и missing_info = null);
   - "partial" — подходящее объявление найдено, но отсутствует явно запрошенный параметр (missing_info не null);
   - "answered" — ответ на вопрос пользователя есть в найденных <ad> (missing_info = null).

Верни строго один JSON-объект вида:
{
  "answer": "...",
  "cited_message_ids": [123],
  "missing_info": null,
  "status": "answered"
}`;

const QUERY_STOPWORDS = new Set([
    "какие", "какой", "какая", "какое", "сколько", "есть", "ли", "или", "для", "при", "про", "это", "что", "где", "кто",
    "продают", "продаёт", "продается", "продаётся", "продам", "сдают", "сдаёт", "сдается", "сдаётся", "указан", "указана",
    "указано", "указаны", "нужен", "нужна", "нужно", "чате", "объявления", "объявлении", "объявление", "объявлениях",
    "стоит", "стоят", "цена", "цены", "суммы", "условия", "предложения", "варианты", "подержанный", "большой", "города",
    "вязьме", "вязьмы", "улице", "какого", "каких", "телефон", "техники", "ней", "него", "них", "там", "его", "её"
]);

const SYNONYMS = {
    apple: ["айфон", "iphone"],
    айфон: ["iphone", "apple"],
    iphone: ["айфон", "apple"],
    смартфон: ["айфон", "iphone", "телефон"],
    телефон: ["айфон", "iphone", "смартфон", "тел"],
    холодильник: ["холодильн", "морозильн"],
    холодильники: ["холодильн", "морозильн"],
    квартира: ["квартир", "кв", "комн"],
    квартиру: ["квартир", "кв", "комнат"],
    однокомнатную: ["1к", "1-к", "одноком", "однакомн"],
    выкупе: ["куплю", "выкуп", "скупк"],
    покупке: ["куплю", "выкуп", "скупк"],
    автомобиль: ["авто", "машин", "лада", "приора", "ауди", "ваз"],
    автомобилей: ["авто", "автомобил", "машин"]
};

function truncateQuote(text, max = 420) {
    const clean = String(text || "").trim();
    if (clean.length <= max) return clean;
    const slice = clean.slice(0, max - 1);
    const lastSpace = slice.lastIndexOf(" ");
    const cut = lastSpace >= Math.floor(max * 0.6) ? slice.slice(0, lastSpace) : slice;
    return cut.trimEnd() + "…";
}

function queryTerms(question) {
    const rawTokens = question
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, " ")
        .split(/\s+/)
        .filter(token => token.length >= 2 && !QUERY_STOPWORDS.has(token));

    const groups = [];
    for (const token of rawTokens) {
        const stem = token.length >= 5 ? token.slice(0, -1) : token;
        const variants = new Set([token, stem, ...(SYNONYMS[token] || [])]);
        groups.push([...variants]);
    }
    return groups;
}

function computeLexicalOverlap(text, termGroups) {
    if (!termGroups.length) return 0;
    const lower = String(text || "").toLowerCase();
    let matched = 0;
    for (const variants of termGroups) {
        if (variants.some(variant => lower.includes(variant))) {
            matched += 1;
        }
    }
    return matched / termGroups.length;
}

function normalizeMissingInfo(raw) {
    if (raw === null || raw === undefined) return null;
    const text = Array.isArray(raw)
        ? raw.map(item => String(item ?? "").trim()).filter(Boolean).join(", ")
        : String(raw).trim();
    if (!text || /^(null|none|нет|отсутствует|-)$/i.test(text)) return null;
    return text;
}

function verifyResponseNumbers(answer, sources) {
    const rawSource = sources.map(s => s.fullText || s.quote).join("\n");
    const expandedSource = rawSource
        .replace(/(\d+)\s*[кk](?=\b|[^\p{L}\p{N}])/giu, (_, n) => String(Number(n) * 1000))
        .replace(/(\d+)\s*тыс(?:\.|яч[иа]?)?/giu, (_, n) => String(Number(n) * 1000))
        .replace(/[\s.]+/g, "");
    const priceMatches = [...String(answer || "").matchAll(/(\d[\d\s]{2,8})\s*(?:₽|руб|р\b)/gi)];
    const ungroundedNumbers = [];
    for (const match of priceMatches) {
        const digits = match[1].replace(/\s+/g, "");
        if (digits.length >= 3 && !expandedSource.includes(digits)) {
            ungroundedNumbers.push(digits);
        }
    }
    return { ok: ungroundedNumbers.length === 0, ungroundedNumbers };
}

function rankAndSelectHits(hits, question, { minScore, maxContextChunks }) {
    const termGroups = queryTerms(question);
    const asksBuyout = /(покупк|выкуп|скупк|купят)/i.test(question) && !/прода[мюж]/i.test(question);

    const scored = hits
        .filter(hit => hit.payload?.text)
        .map(hit => {
            const plain = hit.payload.plainText || hit.payload.text || "";
            const denseScore = Number(hit.score) || 0;
            const lexicalOverlap = computeLexicalOverlap(plain, termGroups);
            const isSellPost = /^\s*(прода[мюёе]|продает|продаётся|продается)/i.test(plain) && !/куплю|выкуп/i.test(plain);
            const intentPenalty = asksBuyout && isSellPost ? 0.14 : 0;
            const combinedScore = denseScore + Math.min(0.16, lexicalOverlap * 0.16) - intentPenalty;
            return { ...hit, denseScore, lexicalOverlap, combinedScore };
        })
        .sort((a, b) => b.combinedScore - a.combinedScore);

    const best = scored[0];
    if (!best) return { selected: [], candidates: [], bestDense: 0, bestLexical: 0 };

    const bestDense = Math.max(...scored.map(item => item.denseScore));
    const bestLexical = Math.max(...scored.map(item => item.lexicalOverlap));

    // Отсечка нерелевантных запросов с учётом анизотропии bge-m3 (~0.45–0.54 на чужом тексте).
    const strongDenseGate = bestDense < 0.56 && bestLexical === 0;
    const viable = strongDenseGate
        ? []
        : scored.filter(item => item.denseScore >= minScore || item.lexicalOverlap > 0);

    const deduped = [];
    const seenPrimary = new Set();
    for (const hit of viable) {
        const key = String(hit.payload.primaryMessageId ?? hit.id);
        if (seenPrimary.has(key)) continue;
        seenPrimary.add(key);
        deduped.push(hit);
    }

    const bestCombined = deduped[0]?.combinedScore ?? 0;
    const cutoff = bestCombined - 0.14;
    const selected = deduped
        .filter((hit, idx) => idx === 0 || hit.combinedScore >= cutoff)
        .slice(0, maxContextChunks);

    const selectedKeys = new Set(selected.map(item => String(item.payload.primaryMessageId ?? item.id)));
    const candidates = scored.slice(0, 8).map(item => ({
        messageId: item.payload.primaryMessageId ?? item.id,
        author: item.payload.author || "Неизвестный автор",
        date: item.payload.date || "",
        denseScore: Number(item.denseScore.toFixed(4)),
        lexicalOverlap: Number(item.lexicalOverlap.toFixed(2)),
        combinedScore: Number(item.combinedScore.toFixed(4)),
        selected: selectedKeys.has(String(item.payload.primaryMessageId ?? item.id)),
        preview: truncateQuote(item.payload.plainText || item.payload.text, 120)
    }));

    return { selected, candidates, bestDense, bestLexical };
}

export async function createRagService({
    dataDir,
    defaultExportPath = process.env.RAG_EXPORT_PATH || "./rag-data/vyazma_baraholka.json",
    qdrant = createQdrantClient(),
    providers = createRagProviders(),
    publish = () => {},
    batchSize = 32,
    minScore = 0.42,
    maxContextChunks = 5,
    searchLimit = 20,
    maxChars = 900,
    overlapChars = 150
}) {
    const manifestPath = join(dataDir, "rag-manifest.json");
    let manifest = null;
    if (existsSync(manifestPath)) {
        try {
            manifest = JSON.parse(await readFile(manifestPath, "utf8"));
        } catch {
            manifest = null;
        }
    }

    const queue = createRagQueue({
        onUpdate: snapshot => publish({ type: "rag.index.progress", ...snapshot }),
        runJob: async (input, updateProgress) => {
            const startedAt = Date.now();
            updateProgress({ stage: "loading", stageLabel: "Загрузка JSON-экспорта", processed: 0, total: 0 });
            let exportJson = input.exportData;
            if (!exportJson) {
                if (!defaultExportPath || !existsSync(defaultExportPath)) {
                    throw new Error(`Файл выгрузки не найден: ${defaultExportPath}`);
                }
                const raw = await readFile(defaultExportPath, "utf8");
                exportJson = JSON.parse(raw);
            }

            updateProgress({ stage: "cleaning", stageLabel: "Очистка сообщений", processed: 0, total: 0 });
            const cleaned = cleanTelegramExport(exportJson);
            if (!cleaned.messages.length) {
                throw new Error("После очистки в выгрузке не осталось содержательных сообщений.");
            }

            updateProgress({ stage: "chunking", stageLabel: "Разбиение переписки на фрагменты", processed: 0, total: 0 });
            const { chunks, stats: chunkingStats } = chunkMessages(cleaned.messages, { maxChars, overlapChars });
            if (!chunks.length) {
                throw new Error("Не удалось сформировать ни одного фрагмента для индексации.");
            }

            updateProgress({
                stage: "embedding",
                stageLabel: "Построение эмбеддингов и сохранение в Qdrant",
                processed: 0,
                total: chunks.length
            });

            const supportsAtomic = typeof qdrant.createCollection === "function" && typeof qdrant.atomicSwap === "function";
            const stagingCollection = supportsAtomic ? `${qdrant.collection}_${Date.now()}` : qdrant.collection;
            let createdStaging = false;
            let vectorSize = 0;
            let processed = 0;

            try {
                for (let offset = 0; offset < chunks.length; offset += batchSize) {
                    const batch = chunks.slice(offset, offset + batchSize);
                    const vectors = await providers.embed(batch.map(chunk => chunk.text));
                    if (!vectors.length || !Array.isArray(vectors[0]) || !vectors[0].length) {
                        throw new Error("Модель эмбеддингов вернула пустой вектор.");
                    }
                    if (offset === 0) {
                        vectorSize = vectors[0].length;
                        if (supportsAtomic) {
                            await qdrant.createCollection(stagingCollection, vectorSize);
                            createdStaging = true;
                        } else {
                            await qdrant.recreateCollection(vectorSize);
                        }
                    }

                    const points = batch.map((chunk, idx) => ({
                        id: chunk.chunkId,
                        vector: vectors[idx],
                        payload: {
                            chunkId: chunk.chunkId,
                            text: chunk.text,
                            plainText: chunk.plainText,
                            primaryMessageId: chunk.primaryMessageId,
                            messageIds: chunk.messageIds,
                            messages: chunk.messages,
                            author: chunk.author,
                            date: chunk.date,
                            dateUnix: chunk.dateUnix,
                            chunkIndex: chunk.chunkIndex,
                            totalChunks: chunk.totalChunks
                        }
                    }));

                    await qdrant.upsertPoints(points, { targetCollection: stagingCollection });
                    processed += batch.length;
                    updateProgress({
                        stage: processed < chunks.length ? "embedding" : "storing",
                        stageLabel:
                            processed < chunks.length
                                ? "Построение эмбеддингов и сохранение в Qdrant"
                                : "Переключение векторного индекса",
                        processed,
                        total: chunks.length
                    });
                }

                if (supportsAtomic) {
                    await qdrant.atomicSwap(stagingCollection, qdrant.collection);
                    createdStaging = false;
                }
            } catch (error) {
                if (supportsAtomic && createdStaging) {
                    await qdrant.deleteCollection(stagingCollection).catch(() => {});
                }
                throw error;
            }

            const stats = {
                chatName: cleaned.chatName,
                dateFrom: cleaned.dateFrom,
                dateTo: cleaned.dateTo,
                rawMessages: cleaned.stats.rawMessages,
                keptMessages: cleaned.stats.keptMessages,
                excludedMessages: cleaned.stats.excludedMessages,
                excludedByReason: cleaned.stats.excludedByReason,
                totalChunks: chunkingStats.totalChunks,
                avgChunkChars: chunkingStats.avgChunkChars,
                maxChunkChars: chunkingStats.maxChunkChars,
                multiMessageChunks: chunkingStats.multiMessageChunks,
                splitChunks: chunkingStats.splitChunks,
                vectorSize,
                embedModel: providers.embedModel,
                llmModel: providers.llmModel,
                collection: qdrant.collection,
                vectorStore: "Qdrant",
                durationMs: Date.now() - startedAt,
                indexedAt: new Date().toISOString()
            };

            manifest = stats;
            await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
            return stats;
        }
    });

    function startIndex({ exportData = null, sourceLabel, actor = "admin" } = {}) {
        if (exportData !== null) {
            if (typeof exportData !== "object" || !Array.isArray(exportData.messages)) {
                const error = new Error("Некорректный JSON-экспорт Telegram: ожидается массив messages.");
                error.status = 422;
                throw error;
            }
        }
        const label = sourceLabel || (exportData ? "uploaded.json" : defaultExportPath);
        return queue.enqueue({ exportData }, { actor, sourceLabel: label });
    }

    function getJob(jobId) {
        return queue.get(jobId);
    }

    async function status() {
        const [qdrantHealth, qdrantInfo, providerHealth] = await Promise.all([
            typeof qdrant.health === "function" ? qdrant.health() : Promise.resolve({ ok: true }),
            typeof qdrant.info === "function" ? qdrant.info() : Promise.resolve(null),
            typeof providers.health === "function" ? providers.health() : Promise.resolve({ ok: true })
        ]);
        const hasLiveQdrant = typeof qdrant.info === "function" && qdrantHealth.ok;
        const pointsExist = !hasLiveQdrant || (qdrantInfo !== null && qdrantInfo.pointsCount > 0);
        return {
            ready: Boolean(manifest) && pointsExist,
            manifest,
            currentJob: queue.latest(),
            infrastructure: {
                qdrant: { ...qdrantHealth, pointsCount: qdrantInfo?.pointsCount ?? null },
                providers: providerHealth
            },
            config: {
                vectorStore: "Qdrant",
                collection: qdrant.collection,
                embedProvider: providers.embedProvider,
                llmProvider: providers.llmProvider,
                embedModel: providers.embedModel,
                llmModel: providers.llmModel,
                visionModel: providers.visionModel || "qwen2.5vl:3b",
                defaultExportAvailable: Boolean(defaultExportPath && existsSync(defaultExportPath))
            }
        };
    }

    async function ask(question, { topK = maxContextChunks, retrievalQuery = null, persona = "standard", signal } = {}) {
        const activePersona = persona === "neko" ? "neko" : "standard";
        const cleanQuestion = typeof question === "string" ? question.trim() : "";
        if (!cleanQuestion) {
            const error = new Error("Введите вопрос для поиска по объявлениям.");
            error.status = 422;
            throw error;
        }
        if (cleanQuestion.length > 1000) {
            const error = new Error("Вопрос не должен превышать 1000 символов.");
            error.status = 422;
            throw error;
        }
        if (!manifest) {
            const error = new Error("Векторный индекс ещё не построен. Запустите индексацию переписки.");
            error.status = 409;
            throw error;
        }

        const searchText = typeof retrievalQuery === "string" && retrievalQuery.trim()
            ? retrievalQuery.trim().slice(0, 500)
            : cleanQuestion;

        const startedAt = Date.now();
        const [queryVector] = await providers.embed([searchText], { signal });
        const rawHits = await qdrant.search(queryVector, { limit: searchLimit, signal });
        const { selected, candidates, bestDense } = rankAndSelectHits(rawHits, searchText, {
            minScore,
            maxContextChunks: Math.max(1, Math.min(8, Number(topK) || maxContextChunks))
        });

        if (!selected.length) {
            return {
                status: "not_found",
                answer: activePersona === "neko"
                    ? "Хмф! Я всю «ВЯЗЬМА БАРАХОЛКА» перерыла, и ничего такого там нет, ня! Зачем только гоняешь меня по пустякам, бака… попробуй спросить иначе!"
                    : "В проиндексированной переписке чата «ВЯЗЬМА БАРАХОЛКА» не найдено сообщений, подтверждающих ответ на этот вопрос.",
                missingInfo: null,
                sources: [],
                candidates,
                meta: {
                    retrievedChunks: rawHits.length,
                    selectedChunks: 0,
                    topScore: Number(bestDense.toFixed(4)),
                    embedModel: providers.embedModel,
                    llmModel: providers.llmModel,
                    persona: activePersona,
                    latencyMs: Date.now() - startedAt
                }
            };
        }

        const messageLookup = new Map();
        const adBlocks = [];
        let adCounter = 0;

        for (const hit of selected) {
            const payload = hit.payload;
            const msgs = Array.isArray(payload.messages) && payload.messages.length
                ? payload.messages
                : [{
                    id: payload.primaryMessageId,
                    author: payload.author,
                    date: payload.date,
                    text: payload.text
                }];

            for (const msg of msgs) {
                const key = String(msg.id);
                if (!messageLookup.has(key)) {
                    const fullText = String(msg.text || "").trim();
                    messageLookup.set(key, {
                        messageId: msg.id,
                        chunkId: payload.chunkId || hit.id,
                        quote: truncateQuote(fullText),
                        fullText,
                        author: msg.author || payload.author || "Неизвестный автор",
                        date: msg.date || payload.date || "",
                        score: Number((hit.denseScore ?? hit.score ?? 0).toFixed(4))
                    });
                }
            }

            adCounter += 1;
            const blockBody = msgs
                .map(m => `<ad index="${adCounter}" id="${m.id}" date="${m.date}" author="${m.author}" score="${hit.denseScore.toFixed(3)}">\n${m.text}\n</ad>`)
                .join("\n");
            adBlocks.push(blockBody);
        }

        const llmResponse = await providers.generateJson(
            {
                system: activePersona === "neko" ? NEKO_SYSTEM_PROMPT : SYSTEM_PROMPT,
                user: `Вопрос пользователя:\n${cleanQuestion}\n\nНайденные объявления и сообщения:\n\n${adBlocks.join("\n\n")}`
            },
            { signal }
        );

        const allowedStatuses = new Set(["answered", "partial", "not_found"]);
        let normalizedStatus = allowedStatuses.has(llmResponse?.status) ? llmResponse.status : "answered";
        const missingInfo = normalizeMissingInfo(llmResponse?.missing_info);

        if (normalizedStatus === "answered" && missingInfo) {
            normalizedStatus = "partial";
        }
        if (normalizedStatus === "partial" && !missingInfo) {
            normalizedStatus = "answered";
        }

        const citedIds = normalizedStatus === "not_found" || !Array.isArray(llmResponse?.cited_message_ids)
            ? []
            : llmResponse.cited_message_ids.map(id => String(id));

        const sources = [];
        const usedIds = new Set();
        for (const id of citedIds) {
            const found = messageLookup.get(id);
            if (found && !usedIds.has(id)) {
                usedIds.add(id);
                sources.push(found);
            }
        }

        let citationFallback = false;
        if (normalizedStatus !== "not_found" && !sources.length) {
            citationFallback = true;
            const topHit = selected[0];
            const firstMsgId = String(topHit.payload.messages?.[0]?.id ?? topHit.payload.primaryMessageId);
            const fallbackSource = messageLookup.get(firstMsgId);
            if (fallbackSource) sources.push(fallbackSource);
        }

        const citedSet = new Set(sources.map(s => String(s.messageId)));
        const annotatedCandidates = candidates.map(item => ({
            ...item,
            cited: citedSet.has(String(item.messageId))
        }));
        const verification = normalizedStatus === "not_found"
            ? { ok: true, ungroundedNumbers: [] }
            : verifyResponseNumbers(llmResponse?.answer, sources);

        return {
            status: normalizedStatus,
            answer: String(llmResponse?.answer || "Не удалось сформировать ответ по найденным сообщениям."),
            missingInfo: normalizedStatus === "partial" ? missingInfo : null,
            sources: normalizedStatus === "not_found" ? [] : sources,
            candidates: annotatedCandidates,
            meta: {
                retrievedChunks: rawHits.length,
                selectedChunks: selected.length,
                topScore: Number(bestDense.toFixed(4)),
                embedModel: providers.embedModel,
                llmModel: providers.llmModel,
                persona: activePersona,
                citationFallback,
                verification,
                latencyMs: Date.now() - startedAt
            }
        };
    }

    async function searchByImage({ imageBase64, mimeType = "image/jpeg", hint = "", topK = maxContextChunks, persona = "standard", signal } = {}) {
        const activePersona = persona === "neko" ? "neko" : "standard";
        if (!manifest) {
            const error = new Error("Векторный индекс ещё не построен. Запустите индексацию переписки.");
            error.status = 409;
            throw error;
        }
        const cleanHint = typeof hint === "string" ? hint.trim() : "";
        if (cleanHint.length > 400) {
            const error = new Error("Уточнение не должно превышать 400 символов.");
            error.status = 422;
            throw error;
        }
        const validated = validateImageInput(imageBase64, mimeType);
        if (typeof providers.describeImageJson !== "function") {
            const error = new Error("Визуальная модель не настроена на сервере.");
            error.status = 503;
            throw error;
        }

        const startedAt = Date.now();
        const visionRaw = await providers.describeImageJson(
            {
                system: VISION_SYSTEM_PROMPT,
                user: cleanHint
                    ? `Проанализируй это изображение для поиска товара в чате «ВЯЗЬМА БАРАХОЛКА». Дополнительное уточнение пользователя: ${cleanHint}`
                    : "Проанализируй это изображение для поиска товара в чате «ВЯЗЬМА БАРАХОЛКА».",
                imageBase64: validated.imageBase64,
                mimeType: validated.mimeType
            },
            { signal }
        );
        const visionLatencyMs = Date.now() - startedAt;

        const cleanStr = v => (typeof v === "string" && v.trim() && !/^(null|none|нет|-)$/i.test(v.trim()) ? v.trim() : null);
        const vision = {
            isProduct: visionRaw?.is_product !== false,
            itemName: cleanStr(visionRaw?.item_name) || "",
            category: cleanStr(visionRaw?.category) || "Другое",
            brand: cleanStr(visionRaw?.brand),
            model: cleanStr(visionRaw?.model),
            attributes: Array.isArray(visionRaw?.attributes)
                ? visionRaw.attributes.map(a => String(a ?? "").trim()).filter(Boolean).slice(0, 6)
                : [],
            searchQuery: cleanStr(visionRaw?.search_query) || "",
            visualSummary: cleanStr(visionRaw?.visual_summary) || ""
        };

        const baseSearch = vision.searchQuery || [vision.itemName, vision.brand, vision.model].filter(Boolean).join(" ");
        if (!vision.isProduct && !baseSearch) {
            return {
                status: "not_found",
                answer: activePersona === "neko"
                    ? "Х-хмф! На этой картинке я вообще не разглядела нормального товара для барахолки, бака! Давай другое фото, ня~"
                    : "На изображении не удалось распознать конкретный товар для поиска по объявлениям.",
                missingInfo: null,
                sources: [],
                candidates: [],
                question: "",
                retrievalQuery: "",
                vision,
                meta: {
                    retrievedChunks: 0,
                    selectedChunks: 0,
                    topScore: 0,
                    embedModel: providers.embedModel,
                    llmModel: providers.llmModel,
                    visionModel: providers.visionModel || "qwen2.5vl:3b",
                    persona: activePersona,
                    visionLatencyMs,
                    latencyMs: visionLatencyMs
                }
            };
        }

        const retrievalQuery = [baseSearch, cleanHint].filter(Boolean).join(" ").trim();
        const brandModel = [vision.brand, vision.model].filter(Boolean).join(" ");
        const generatedQuestion = `На фото изображён товар: ${vision.itemName || baseSearch}${brandModel ? ` (${brandModel})` : ""}. Какие такие же или похожие предложения есть в чате и по какой цене?${cleanHint ? ` Уточнение пользователя: ${cleanHint}` : ""}`;

        const ragResult = await ask(generatedQuestion, { topK, retrievalQuery, persona: activePersona, signal });
        return {
            ...ragResult,
            question: generatedQuestion,
            retrievalQuery,
            vision,
            meta: {
                ...ragResult.meta,
                visionModel: providers.visionModel || "qwen2.5vl:3b",
                visionLatencyMs,
                totalLatencyMs: Date.now() - startedAt
            }
        };
    }

    return { startIndex, getJob, status, ask, searchByImage };
}
