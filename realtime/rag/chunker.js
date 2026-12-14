import { createHash } from "node:crypto";

const AD_VERB_RE = /(^|[\s.!?,])(прода[мюёе]|куплю|сда[мюёе]|сниму|отдам|ищу|требует|нужн|обмен|меняю|ваканс|ремонт|услуги)/i;
const CONTACT_OR_PRICE_RE = /(https?:\/\/|vk\.com|t\.me|@|\+?7[\s(-]?\d{3}|\b8[\s(-]?\d{3}|\d[\d\s.,]{1,8}\s*(₽|руб|р\.?\b|тыс|к\b))/i;
const SHORT_INTENT_RE = /^(куплю|продам|сдам|сниму|отдам|ищу)[!.:?]*$/i;

function formatShortDate(iso) {
    if (!iso) return "без даты";
    return iso.replace("T", " ").slice(0, 16);
}

function formatEntry(msg) {
    const replyNote = msg.replyToId ? ` | ответ на ID:${msg.replyToId}` : "";
    return `[${formatShortDate(msg.date)} | ${msg.author} | ID:${msg.id}${replyNote}]\n${msg.text}`;
}

function deterministicUuid(seed) {
    const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32);
    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        "4" + hex.slice(13, 16),
        "8" + hex.slice(17, 20),
        hex.slice(20, 32)
    ].join("-");
}

function alignWordForward(text, pos, limit) {
    if (pos <= 0) return 0;
    if (!/\S/.test(text[pos - 1]) || !/\S/.test(text[pos])) return pos;
    let cursor = pos;
    while (cursor < limit && /\S/.test(text[cursor])) cursor += 1;
    while (cursor < limit && /\s/.test(text[cursor])) cursor += 1;
    return cursor < limit ? cursor : pos;
}

function splitLongText(text, maxChars, overlapChars, continuationPrefix = "") {
    if (text.length <= maxChars) return [text];
    const parts = [];
    let start = 0;

    while (start < text.length) {
        const prefix = start > 0 ? continuationPrefix : "";
        const bodyBudget = Math.max(200, maxChars - prefix.length);
        let end = Math.min(text.length, start + bodyBudget);

        if (end < text.length) {
            const minCut = start + Math.floor(bodyBudget * 0.55);
            const slice = text.slice(start, end);
            const breakCandidates = [
                slice.lastIndexOf("\n\n"),
                slice.lastIndexOf("\n"),
                slice.lastIndexOf(". "),
                slice.lastIndexOf("! "),
                slice.lastIndexOf("? "),
                slice.lastIndexOf(" ")
            ];
            for (const offset of breakCandidates) {
                if (start + offset >= minCut) {
                    end = start + offset + 1;
                    break;
                }
            }
        }

        const chunkBody = text.slice(start, end).trim();
        if (chunkBody) parts.push(`${prefix}${chunkBody}`);
        if (end >= text.length) break;

        let nextStart = Math.max(start + 1, end - overlapChars);
        nextStart = alignWordForward(text, nextStart, end);
        if (nextStart <= start) nextStart = end;
        start = nextStart;
    }

    return parts;
}

export function chunkMessages(
    messages,
    { maxChars = 900, overlapChars = 150, burstWindowSec = 45 } = {}
) {
    if (!Array.isArray(messages) || messages.length === 0) {
        return {
            chunks: [],
            stats: {
                totalChunks: 0,
                avgChunkChars: 0,
                maxChunkChars: 0,
                multiMessageChunks: 0,
                splitChunks: 0
            }
        };
    }

    const byId = new Map(messages.map(msg => [msg.id, msg]));
    const rootCache = new Map();

    // Выявляем аккаунты-модераторы/репостеры, публикующие десятки разных объявлений подряд.
    const adPostsByAuthorId = new Map();
    for (const msg of messages) {
        if (!msg.authorId) continue;
        if (CONTACT_OR_PRICE_RE.test(msg.text) || msg.text.length >= 120) {
            adPostsByAuthorId.set(msg.authorId, (adPostsByAuthorId.get(msg.authorId) ?? 0) + 1);
        }
    }
    const moderatorReposterIds = new Set(
        [...adPostsByAuthorId.entries()].filter(([, count]) => count >= 10).map(([id]) => id)
    );

    function resolveRootId(id) {
        if (rootCache.has(id)) return rootCache.get(id);
        const visited = new Set([id]);
        let current = byId.get(id);
        while (current?.replyToId !== null && current?.replyToId !== undefined) {
            const parent = byId.get(current.replyToId);
            if (!parent || visited.has(parent.id)) break;
            visited.add(parent.id);
            current = parent;
        }
        const rootId = current ? current.id : id;
        rootCache.set(id, rootId);
        return rootId;
    }

    // 1. Собираем треды по reply_to_message_id к корневому объявлению.
    const threads = new Map();
    for (const msg of messages) {
        const rootId = resolveRootId(msg.id);
        let group = threads.get(rootId);
        if (!group) {
            group = [];
            threads.set(rootId, group);
        }
        group.push(msg);
    }

    // 2. Склеиваем только короткие уточнения/интенты одного реального автора (authorId),
    // не смешивая отдельные объявления модераторов и сообщения с собственными контактами/ценой.
    const units = [];
    for (const group of threads.values()) {
        const previous = units.at(-1);
        const prevMsg = previous?.[0];
        const currMsg = group[0];

        const sameRealAuthor =
            previous &&
            group.length === 1 &&
            previous.length === 1 &&
            currMsg.replyToId === null &&
            prevMsg.replyToId === null &&
            Boolean(currMsg.authorId) &&
            currMsg.authorId === prevMsg.authorId &&
            !moderatorReposterIds.has(currMsg.authorId) &&
            Math.abs(currMsg.dateUnix - prevMsg.dateUnix) <= burstWindowSec;

        const isShortIntentLead = sameRealAuthor && SHORT_INTENT_RE.test(prevMsg.text);
        const isSafeFollowup =
            sameRealAuthor &&
            currMsg.text.length < 70 &&
            !AD_VERB_RE.test(currMsg.text) &&
            !CONTACT_OR_PRICE_RE.test(currMsg.text) &&
            !/(https?:\/\/|vk\.com)/i.test(prevMsg.text);

        if (isShortIntentLead || isSafeFollowup) {
            const candidate = [...previous, currMsg];
            const formatted = candidate.map(formatEntry).join("\n---\n");
            if (formatted.length <= maxChars) {
                previous.push(currMsg);
                continue;
            }
        }
        units.push([...group]);
    }

    const chunks = [];
    let multiMessageChunks = 0;
    let splitChunks = 0;
    let totalChars = 0;
    let maxChunkChars = 0;

    for (const unit of units) {
        const primary = unit[0];
        const formatted = unit.map(formatEntry).join("\n---\n");
        const firstLine = primary.text.split("\n")[0].slice(0, 72).trim();
        const continuationPrefix = `[${formatShortDate(primary.date)} | ${primary.author} | ID:${primary.id} | продолжение: ${firstLine}]\n`;
        const parts = splitLongText(formatted, maxChars, overlapChars, continuationPrefix);
        if (parts.length > 1) splitChunks += parts.length;
        if (unit.length > 1) multiMessageChunks += parts.length;

        const messageRefs = unit.map(msg => ({
            id: msg.id,
            author: msg.author,
            date: msg.date,
            text: msg.text.slice(0, 4000)
        }));
        const messageIds = unit.map(msg => msg.id);
        const plainText = unit.map(msg => msg.text).join("\n---\n");

        for (let idx = 0; idx < parts.length; idx += 1) {
            const text = parts[idx];
            totalChars += text.length;
            if (text.length > maxChunkChars) maxChunkChars = text.length;
            chunks.push({
                chunkId: deterministicUuid(`${primary.id}:${idx}`),
                text,
                plainText,
                primaryMessageId: primary.id,
                messageIds,
                messages: messageRefs,
                author: primary.author,
                date: primary.date,
                dateUnix: primary.dateUnix,
                chunkIndex: idx,
                totalChunks: parts.length
            });
        }
    }

    return {
        chunks,
        stats: {
            totalChunks: chunks.length,
            avgChunkChars: chunks.length ? Math.round(totalChars / chunks.length) : 0,
            maxChunkChars,
            multiMessageChunks,
            splitChunks
        }
    };
}
