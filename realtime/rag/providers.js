function extractJsonObject(raw) {
    if (typeof raw !== "string") throw new Error("Пустой ответ от LLM.");
    const trimmed = raw.trim();
    try {
        return JSON.parse(trimmed);
    } catch {
        const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fenced) {
            try {
                return JSON.parse(fenced[1].trim());
            } catch {}
        }
        const firstBrace = trimmed.indexOf("{");
        const lastBrace = trimmed.lastIndexOf("}");
        if (firstBrace >= 0 && lastBrace > firstBrace) {
            return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
        }
        throw new Error("LLM вернула ответ не в формате JSON.");
    }
}

function modelPresent(installedModels, targetModel) {
    const clean = String(targetModel || "").trim();
    if (!clean) return false;
    return installedModels.some(name => name === clean || name === `${clean}:latest` || name.split(":")[0] === clean);
}

export function createRagProviders({
    embedProvider = process.env.RAG_EMBED_PROVIDER || "ollama",
    llmProvider = process.env.RAG_LLM_PROVIDER || "ollama",
    visionProvider = process.env.RAG_VISION_PROVIDER || process.env.RAG_LLM_PROVIDER || "ollama",
    ollamaUrl = process.env.OLLAMA_URL || "http://127.0.0.1:11434",
    embedModel = process.env.RAG_EMBED_MODEL || "bge-m3",
    llmModel = process.env.RAG_LLM_MODEL || "qwen2.5:7b",
    visionModel = process.env.RAG_VISION_MODEL || "qwen2.5vl:3b",
    openaiBaseUrl = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
    openaiApiKey = process.env.OPENAI_API_KEY || ""
} = {}) {
    const cleanOllama = ollamaUrl.replace(/\/+$/, "");
    const cleanOpenAi = openaiBaseUrl.replace(/\/+$/, "");

    async function postJson(url, body, { headers = {}, timeoutMs = 120_000, signal } = {}) {
        const controller = new AbortController();
        const abort = () => controller.abort(signal?.reason);
        if (signal?.aborted) abort();
        signal?.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(() => controller.abort(new Error("Тайм-аут обращения к модели.")), timeoutMs);
        try {
            let response;
            try {
                response = await fetch(url, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...headers },
                    body: JSON.stringify(body),
                    signal: controller.signal
                });
            } catch (error) {
                if (signal?.aborted) throw error;
                const err = new Error(`Сервис моделей недоступен: ${error.message}`);
                err.status = 503;
                throw err;
            }
            const text = await response.text();
            let data = null;
            try {
                data = text ? JSON.parse(text) : null;
            } catch {
                const err = new Error(`Некорректный JSON от ${url}: ${text.slice(0, 200)}`);
                err.status = 503;
                throw err;
            }
            if (!response.ok) {
                const detail = data?.error?.message || data?.error || text.slice(0, 200);
                const err = new Error(`Ошибка провайдера (${response.status}): ${detail}`);
                err.status = response.status >= 500 || response.status === 404 ? 503 : response.status;
                throw err;
            }
            return data;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
        }
    }

    async function embed(texts, { signal } = {}) {
        if (!Array.isArray(texts) || texts.length === 0) return [];
        const inputs = texts.map(item => String(item ?? "").slice(0, 6000));
        if (embedProvider === "openai") {
            if (!openaiApiKey) {
                const err = new Error("Не задан OPENAI_API_KEY для эмбеддингов.");
                err.status = 503;
                throw err;
            }
            const data = await postJson(
                `${cleanOpenAi}/embeddings`,
                { model: embedModel, input: inputs },
                { headers: { Authorization: `Bearer ${openaiApiKey}` }, signal }
            );
            const sorted = [...(data.data || [])].sort((a, b) => a.index - b.index);
            return sorted.map(item => item.embedding);
        }

        const data = await postJson(
            `${cleanOllama}/api/embed`,
            { model: embedModel, input: inputs },
            { signal, timeoutMs: 120_000 }
        );
        if (!Array.isArray(data?.embeddings) || data.embeddings.length !== inputs.length) {
            const err = new Error("Ollama не вернула ожидаемое число векторов эмбеддингов.");
            err.status = 503;
            throw err;
        }
        return data.embeddings;
    }

    async function generateJson({ system, user }, { signal } = {}) {
        if (llmProvider === "openai") {
            if (!openaiApiKey) {
                const err = new Error("Не задан OPENAI_API_KEY для LLM.");
                err.status = 503;
                throw err;
            }
            const data = await postJson(
                `${cleanOpenAi}/chat/completions`,
                {
                    model: llmModel,
                    temperature: 0.1,
                    response_format: { type: "json_object" },
                    messages: [
                        { role: "system", content: system },
                        { role: "user", content: user }
                    ]
                },
                { headers: { Authorization: `Bearer ${openaiApiKey}` }, signal, timeoutMs: 120_000 }
            );
            const content = data?.choices?.[0]?.message?.content;
            return extractJsonObject(content);
        }

        const data = await postJson(
            `${cleanOllama}/api/chat`,
            {
                model: llmModel,
                stream: false,
                format: "json",
                options: { temperature: 0.1, num_ctx: 8192 },
                messages: [
                    { role: "system", content: system },
                    { role: "user", content: user }
                ]
            },
            { signal, timeoutMs: 150_000 }
        );
        return extractJsonObject(data?.message?.content);
    }

    async function describeImageJson({ system, user, imageBase64, mimeType = "image/jpeg" }, { signal } = {}) {
        if (visionProvider === "openai") {
            if (!openaiApiKey) {
                const err = new Error("Не задан OPENAI_API_KEY для распознавания изображений.");
                err.status = 503;
                throw err;
            }
            const data = await postJson(
                `${cleanOpenAi}/chat/completions`,
                {
                    model: visionModel,
                    temperature: 0.1,
                    response_format: { type: "json_object" },
                    messages: [
                        { role: "system", content: system },
                        {
                            role: "user",
                            content: [
                                { type: "text", text: user },
                                { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}` } }
                            ]
                        }
                    ]
                },
                { headers: { Authorization: `Bearer ${openaiApiKey}` }, signal, timeoutMs: 120_000 }
            );
            return extractJsonObject(data?.choices?.[0]?.message?.content);
        }

        const data = await postJson(
            `${cleanOllama}/api/chat`,
            {
                model: visionModel,
                stream: false,
                format: "json",
                keep_alive: "45s",
                options: { temperature: 0.1, num_ctx: 4096 },
                messages: [
                    { role: "system", content: system },
                    { role: "user", content: user, images: [imageBase64] }
                ]
            },
            { signal, timeoutMs: 120_000 }
        );
        return extractJsonObject(data?.message?.content);
    }

    async function health() {
        if (embedProvider !== "ollama" && llmProvider !== "ollama" && visionProvider !== "ollama") {
            return {
                ok: Boolean(openaiApiKey),
                provider: "openai",
                models: [embedModel, llmModel, visionModel],
                embedReady: Boolean(openaiApiKey),
                llmReady: Boolean(openaiApiKey),
                visionReady: Boolean(openaiApiKey),
                visionModel
            };
        }
        try {
            const response = await fetch(`${cleanOllama}/api/tags`, { signal: AbortSignal.timeout(4000) });
            if (!response.ok) return { ok: false, provider: "ollama", error: `HTTP ${response.status}`, embedReady: false, llmReady: false, visionReady: false, visionModel };
            const data = await response.json();
            const models = (data?.models || []).map(item => item.name);
            const embedReady = embedProvider !== "ollama" || modelPresent(models, embedModel);
            const llmReady = llmProvider !== "ollama" || modelPresent(models, llmModel);
            const visionReady = visionProvider !== "ollama" || modelPresent(models, visionModel);
            return {
                ok: embedReady && llmReady,
                provider: "ollama",
                models,
                embedReady,
                llmReady,
                visionReady,
                visionModel
            };
        } catch (error) {
            return { ok: false, provider: "ollama", error: error.message, embedReady: false, llmReady: false, visionReady: false, visionModel };
        }
    }

    return {
        embedProvider,
        llmProvider,
        visionProvider,
        embedModel,
        llmModel,
        visionModel,
        embed,
        generateJson,
        describeImageJson,
        health
    };
}
