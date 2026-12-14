const MIN_TEXT_LENGTH = 10;
const SHORT_INTENT_RE = /^(куплю|продам|сдам|сниму|отдам|ищу)[!.:?]*$/i;

export function extractMessageText(rawText) {
    let text = "";
    if (typeof rawText === "string") {
        text = rawText;
    } else if (Array.isArray(rawText)) {
        text = rawText
            .map(part => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
            .join("");
    }
    return text
        .replace(/\r\n?/g, "\n")
        .replace(/[\u200B-\u200D\uFEFF]/g, "")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\n[ \t]+/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function hasMeaningfulContent(text) {
    return /[\p{L}\p{N}]/u.test(text);
}

function parseDateUnix(msg) {
    const raw = Number(msg.date_unixtime);
    if (Number.isFinite(raw) && raw > 0) return raw;
    const parsed = Date.parse(msg.date);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

function normalizeForKey(text) {
    return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function tokenSet(text) {
    const tokens = text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter(token => token.length >= 3);
    return new Set(tokens);
}

function jaccardSimilarity(setA, setB) {
    if (!setA.size || !setB.size) return 0;
    let intersection = 0;
    for (const token of setA) {
        if (setB.has(token)) intersection += 1;
    }
    return intersection / (setA.size + setB.size - intersection);
}

export function cleanTelegramExport(exportJson) {
    if (!exportJson || typeof exportJson !== "object" || !Array.isArray(exportJson.messages)) {
        throw new Error("Некорректный JSON-экспорт Telegram: ожидается массив messages.");
    }

    const chatName = String(exportJson.name || "ВЯЗЬМА БАРАХОЛКА").trim() || "ВЯЗЬМА БАРАХОЛКА";
    const excludedByReason = {
        service: 0,
        empty_or_media_only: 0,
        bot_command: 0,
        noise_short: 0,
        duplicate_spam: 0,
        near_duplicate: 0
    };

    const candidates = [];
    for (const msg of exportJson.messages) {
        if (!msg || typeof msg !== "object") continue;
        if (msg.type !== "message") {
            excludedByReason.service += 1;
            continue;
        }
        const text = extractMessageText(msg.text);
        if (!text || !hasMeaningfulContent(text)) {
            excludedByReason.empty_or_media_only += 1;
            continue;
        }
        if (text.startsWith("/") && text.length < 40) {
            excludedByReason.bot_command += 1;
            continue;
        }
        const id = msg.id;
        if (id === undefined || id === null) continue;

        const authorId = msg.from_id ? String(msg.from_id) : null;
        const rawAuthor = typeof msg.from === "string" ? msg.from.trim() : "";
        const fallbackAuthor = String(msg.actor || msg.forwarded_from || "").trim();
        const author = rawAuthor || fallbackAuthor || (authorId ? `Удалённый аккаунт (${authorId})` : "Неизвестный автор");
        const authorKey = authorId || `name:${author.toLowerCase()}`;

        candidates.push({
            id,
            author,
            authorId,
            authorKey,
            date: String(msg.date || ""),
            dateUnix: parseDateUnix(msg),
            text,
            replyToId: msg.reply_to_message_id ?? null,
            hasMedia: Boolean(msg.photo || msg.file || msg.media_type)
        });
    }

    // 1. Точная дедупликация по автору и (для длинных рассылок >= 80 симв.) кросс-аккаунтно.
    const latestByAuthorText = new Map();
    const latestGlobalSpam = new Map();
    for (let index = 0; index < candidates.length; index += 1) {
        const item = candidates[index];
        const norm = normalizeForKey(item.text);
        latestByAuthorText.set(`${item.authorKey}::${norm}`, index);
        if (norm.length >= 80) {
            latestGlobalSpam.set(norm, index);
        }
    }

    const exactReplyRedirect = new Map();
    const afterExact = [];
    for (let index = 0; index < candidates.length; index += 1) {
        const item = candidates[index];
        const norm = normalizeForKey(item.text);
        const authorWinnerIdx = latestByAuthorText.get(`${item.authorKey}::${norm}`);
        const globalWinnerIdx = norm.length >= 80 ? latestGlobalSpam.get(norm) : authorWinnerIdx;
        const winnerIdx = globalWinnerIdx !== index ? globalWinnerIdx : authorWinnerIdx;

        if (winnerIdx !== index) {
            excludedByReason.duplicate_spam += 1;
            exactReplyRedirect.set(item.id, candidates[winnerIdx].id);
            continue;
        }
        afterExact.push(item);
    }

    // 2. Почти-дубли одного автора (Jaccard >= 0.85 для объявлений >= 120 симв.) — оставляем самое свежее.
    const seenLongByAuthor = new Map();
    const nearReplyRedirect = new Map();
    const keepAfterNear = new Array(afterExact.length).fill(true);

    for (let index = afterExact.length - 1; index >= 0; index -= 1) {
        const item = afterExact[index];
        if (item.text.length < 120) continue;
        const tokens = tokenSet(item.text);
        if (tokens.size < 8) continue;

        let list = seenLongByAuthor.get(item.authorKey);
        if (!list) {
            list = [];
            seenLongByAuthor.set(item.authorKey, list);
        }

        const matchedWinner = list.find(entry => jaccardSimilarity(tokens, entry.tokens) >= 0.85);
        if (matchedWinner) {
            keepAfterNear[index] = false;
            excludedByReason.near_duplicate += 1;
            nearReplyRedirect.set(item.id, matchedWinner.id);
        } else {
            list.push({ id: item.id, tokens });
        }
    }

    const deduped = [];
    for (let index = 0; index < afterExact.length; index += 1) {
        if (!keepAfterNear[index]) continue;
        const item = afterExact[index];
        let parentId = item.replyToId;
        const visited = new Set();
        while (parentId !== null && !visited.has(parentId)) {
            visited.add(parentId);
            const next = nearReplyRedirect.get(parentId) ?? exactReplyRedirect.get(parentId);
            if (next === undefined || next === parentId) break;
            parentId = next;
        }
        deduped.push({ ...item, replyToId: parentId });
    }

    // 3. Сохраняем содержательные посты (>= 10 симв.) и короткие интенты перед следующим постом того же автора.
    const survivingSubstantiveIds = new Set();
    for (let index = 0; index < deduped.length; index += 1) {
        const item = deduped[index];
        if (item.text.length >= MIN_TEXT_LENGTH) {
            survivingSubstantiveIds.add(item.id);
            continue;
        }
        const next = deduped[index + 1];
        if (
            SHORT_INTENT_RE.test(item.text) &&
            next &&
            item.authorId &&
            next.authorId === item.authorId &&
            Math.abs(next.dateUnix - item.dateUnix) <= 30 &&
            next.text.length >= MIN_TEXT_LENGTH
        ) {
            survivingSubstantiveIds.add(item.id);
        }
    }

    // 4. Короткие реплики («продано», «3000р», «край цена?») сохраняем, если они отвечают на живое объявление.
    const keptIds = new Set(survivingSubstantiveIds);
    let changed = true;
    while (changed) {
        changed = false;
        for (const item of deduped) {
            if (!keptIds.has(item.id) && item.replyToId !== null && keptIds.has(item.replyToId)) {
                keptIds.add(item.id);
                changed = true;
            }
        }
    }

    const messages = [];
    for (const item of deduped) {
        if (!keptIds.has(item.id)) {
            excludedByReason.noise_short += 1;
            continue;
        }
        messages.push(item);
    }

    messages.sort((a, b) => a.dateUnix - b.dateUnix || Number(a.id) - Number(b.id));

    const dateFrom = messages.length ? messages[0].date : null;
    const dateTo = messages.length ? messages[messages.length - 1].date : null;
    const rawMessages = exportJson.messages.length;
    const keptMessages = messages.length;
    const excludedMessages = rawMessages - keptMessages;

    return {
        chatName,
        dateFrom,
        dateTo,
        messages,
        stats: {
            rawMessages,
            keptMessages,
            excludedMessages,
            excludedByReason
        }
    };
}
