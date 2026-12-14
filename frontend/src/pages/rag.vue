<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { useAuthStore } from "../stores/auth.js";
import { useRealtimeStore } from "../stores/realtime.js";
import AppNotice from "../components/AppNotice.vue";
import LoadingState from "../components/LoadingState.vue";
import PageHeading from "../components/PageHeading.vue";

definePageMeta({ requiresAuth: true, realtimeOnly: true, title: "Поиск по барахолке (RAG)" });

const auth = useAuthStore();
const realtime = useRealtimeStore();

const statusData = ref(null);
const statusLoading = ref(true);
const statusError = ref("");

const activeJob = ref(null);
const selectedFile = ref(null);
const indexing = ref(false);
const indexError = ref("");

const question = ref("");
const asking = ref(false);
const askError = ref("");
const answerResult = ref(null);
const expandedSources = reactive({});
const history = ref([]);

const maxUploadBytes = 50 * 1024 * 1024;
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" });
const exampleQuestions = [
    "Какие холодильники продаются и за сколько?",
    "Нужен подержанный смартфон Apple с большой памятью — какие есть предложения и цены?",
    "Сдают ли однокомнатную квартиру в центре Вязьмы и какие условия аренды?",
    "Продаётся ли Лада Приора 2011 года и указан ли в объявлении VIN-номер и количество владельцев по ПТС?"
];

const statusLabels = {
    answered: "Подтверждено сообщениями",
    partial: "Частичное подтверждение",
    not_found: "Подтверждений не найдено"
};

const reasonLabels = {
    service: "Служебные события Telegram",
    empty_or_media_only: "Пустые / медиа без текста",
    bot_command: "Команды ботов",
    noise_short: "Короткий шум без связей",
    duplicate_spam: "Повторные объявления и спам",
    near_duplicate: "Почти дублирующие посты"
};

const stageRank = {
    queued: 0,
    loading: 1,
    cleaning: 2,
    chunking: 3,
    embedding: 4,
    storing: 5,
    done: 6,
    failed: 6
};

const manifest = computed(() => statusData.value?.manifest || null);
const indexReady = computed(() => Boolean(statusData.value?.ready && manifest.value));
const jobRunning = computed(() => activeJob.value?.status === "queued" || activeJob.value?.status === "running");

const controller = new AbortController();
let askController = null;
let pollTimer;
let stopRagWatch;
let stopStatusWatch;

function formatDate(iso) {
    if (!iso) return "—";
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? String(iso) : dateFormat.format(parsed);
}

function mergeJobMonotonic(incoming) {
    if (!incoming) return;
    const current = activeJob.value;
    if (current && current.jobId === incoming.jobId) {
        const currRank = stageRank[current.stage] ?? 0;
        const nextRank = stageRank[incoming.stage] ?? 0;
        if (nextRank < currRank) return;
        if (nextRank === currRank && incoming.processed < current.processed) return;
        if (current.status === "done" || current.status === "failed") return;
    }
    activeJob.value = incoming;
    indexing.value = incoming.status === "queued" || incoming.status === "running";
}

async function loadStatus() {
    statusLoading.value = true;
    statusError.value = "";
    try {
        const { data } = await auth.request("/realtime/rag/status", { signal: controller.signal });
        statusData.value = data;
        if (data.currentJob && (!activeJob.value || activeJob.value.jobId === data.currentJob.jobId)) {
            mergeJobMonotonic(data.currentJob);
        }
        if (activeJob.value?.status === "queued" || activeJob.value?.status === "running") {
            schedulePoll();
        }
    } catch (error) {
        if (!controller.signal.aborted) statusError.value = error.message;
    } finally {
        statusLoading.value = false;
    }
}

function schedulePoll() {
    clearTimeout(pollTimer);
    if (!activeJob.value?.jobId) return;
    if (realtime.status === "online" && auth.isAdmin) return;
    pollTimer = setTimeout(async () => {
        if (controller.signal.aborted || !activeJob.value?.jobId) return;
        try {
            const { data } = await auth.request(`/realtime/rag/jobs/${encodeURIComponent(activeJob.value.jobId)}`, {
                signal: controller.signal
            });
            mergeJobMonotonic(data);
            if (data.status === "queued" || data.status === "running") {
                schedulePoll();
            } else if (data.status === "done") {
                void loadStatus();
            }
        } catch {
            if (!controller.signal.aborted) schedulePoll();
        }
    }, 1000);
}

onMounted(() => {
    void loadStatus();
    stopRagWatch = watch(
        () => realtime.ragJob,
        job => {
            if (!job) return;
            mergeJobMonotonic(job);
            if (job.status === "done") {
                clearTimeout(pollTimer);
                void loadStatus();
            } else if (job.status === "failed") {
                clearTimeout(pollTimer);
            }
        }
    );
    stopStatusWatch = watch(
        () => realtime.status,
        wsStatus => {
            if (wsStatus !== "online" && jobRunning.value) {
                schedulePoll();
            }
        }
    );
});

onUnmounted(() => {
    controller.abort();
    askController?.abort();
    clearTimeout(pollTimer);
    stopRagWatch?.();
    stopStatusWatch?.();
});

async function startServerIndex() {
    if (!auth.isAdmin || indexing.value || jobRunning.value) return;
    indexError.value = "";
    indexing.value = true;
    try {
        const { data } = await auth.request("/realtime/rag/index", {
            method: "POST",
            json: { source: "default" },
            signal: controller.signal
        });
        mergeJobMonotonic(data);
        schedulePoll();
    } catch (error) {
        if (!controller.signal.aborted) indexError.value = error.message;
        indexing.value = false;
    }
}

async function startUploadedIndex() {
    if (!auth.isAdmin || !selectedFile.value || indexing.value || jobRunning.value) return;
    indexError.value = "";
    if (selectedFile.value.size > maxUploadBytes) {
        indexError.value = "Размер файла экспорта превышает 50 МиБ.";
        return;
    }
    indexing.value = true;
    try {
        const text = await selectedFile.value.text();
        const exportData = JSON.parse(text);
        const { data } = await auth.request("/realtime/rag/index", {
            method: "POST",
            json: { exportData, filename: selectedFile.value.name },
            timeoutMs: 120_000,
            signal: controller.signal
        });
        mergeJobMonotonic(data);
        schedulePoll();
    } catch (error) {
        if (!controller.signal.aborted) {
            indexError.value = error instanceof SyntaxError
                ? "Выбранный файл не является корректным JSON."
                : error.message;
        }
        indexing.value = false;
    }
}

function toggleSource(key) {
    expandedSources[key] = !expandedSources[key];
}

function cancelAsk() {
    askController?.abort();
}

function handleTextareaKeydown(event) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        void askQuestion();
    }
}

async function askQuestion(preset) {
    const query = (typeof preset === "string" ? preset : question.value).trim();
    if (typeof preset === "string") question.value = preset;
    if (!query || asking.value) return;
    asking.value = true;
    askError.value = "";
    askController = new AbortController();
    const signal = AbortSignal.any ? AbortSignal.any([controller.signal, askController.signal]) : askController.signal;
    try {
        const { data } = await auth.request("/realtime/rag/ask", {
            method: "POST",
            json: { question: query },
            timeoutMs: 120_000,
            signal
        });
        answerResult.value = data;
        history.value = [{ question: query, result: data }, ...history.value.filter(h => h.question !== query)].slice(0, 5);
    } catch (error) {
        if (error?.name === "AbortError" && !controller.signal.aborted) {
            askError.value = "Запрос отменён пользователем.";
        } else if (!controller.signal.aborted) {
            askError.value = error.message;
        }
    } finally {
        asking.value = false;
        askController = null;
    }
}
</script>

<template>
    <PageHeading
        title="Поиск по барахолке (RAG)"
        description="Семантический поиск и ответы по истории Telegram-чата «ВЯЗЬМА БАРАХОЛКА» с подтверждением исходными сообщениями."
    />

    <AppNotice v-if="statusError" kind="error">{{ statusError }}</AppNotice>

    <section class="content-panel rag-summary" aria-label="Состояние векторного индекса">
        <LoadingState v-if="statusLoading && !statusData" label="Проверяем состояние RAG-индекса…" />
        <template v-else-if="manifest">
            <div class="rag-summary-head">
                <div>
                    <h2>{{ manifest.chatName }}</h2>
                    <p class="muted">
                        Период: {{ formatDate(manifest.dateFrom) }} — {{ formatDate(manifest.dateTo) }}
                    </p>
                </div>
                <span :class="['rag-badge', indexReady ? 'rag-badge-answered' : 'rag-badge-partial']">
                    {{ indexReady ? "Индекс готов" : "Требуется переиндексация" }}
                </span>
            </div>
            <dl class="rag-stats-grid">
                <div>
                    <dt>Сообщений в выгрузке</dt>
                    <dd>{{ manifest.rawMessages }} (оставлено {{ manifest.keptMessages }})</dd>
                </div>
                <div>
                    <dt>Фрагментов (чанков)</dt>
                    <dd>{{ manifest.totalChunks }} (в Qdrant: {{ statusData?.infrastructure?.qdrant?.pointsCount ?? "—" }})</dd>
                </div>
                <div>
                    <dt>Хранилище и эмбеддинги</dt>
                    <dd>
                        {{ manifest.vectorStore }} ({{ statusData?.infrastructure?.qdrant?.ok ? "OK" : "оффлайн" }}) ·
                        {{ manifest.embedModel }}
                    </dd>
                </div>
                <div>
                    <dt>Языковая модель</dt>
                    <dd>
                        {{ manifest.llmModel }}
                        ({{ statusData?.infrastructure?.providers?.ok ? "готова" : "проверьте Ollama" }})
                    </dd>
                </div>
            </dl>
            <details v-if="manifest.excludedByReason" class="rag-cleanup-details">
                <summary>Детализация очистки ({{ manifest.excludedMessages }} исключено)</summary>
                <ul>
                    <li v-for="(count, reason) in manifest.excludedByReason" :key="reason">
                        {{ reasonLabels[reason] || reason }}: {{ count }}
                    </li>
                </ul>
            </details>
        </template>
        <div v-else class="rag-summary-head">
            <div>
                <h2>Индекс ещё не построен</h2>
                <p class="muted">
                    Хранилище: {{ statusData?.config?.vectorStore || "Qdrant" }}
                    ({{ statusData?.infrastructure?.qdrant?.ok ? "OK" : "недоступно" }}) · Эмбеддинги:
                    {{ statusData?.config?.embedModel || "bge-m3" }} · LLM: {{ statusData?.config?.llmModel || "qwen2.5:7b" }}
                </p>
            </div>
            <span class="rag-badge rag-badge-partial">Требуется индексация</span>
        </div>
    </section>

    <div class="rag-layout">
        <section class="content-panel" aria-label="Вопрос по объявлениям">
            <h2>Задать вопрос об объявлениях</h2>
            <form class="rag-ask-form" @submit.prevent="askQuestion()">
                <label class="field">
                    <span>Ваш вопрос (Ctrl+Enter для отправки)</span>
                    <textarea
                        v-model="question"
                        rows="3"
                        placeholder="Например: Какие холодильники продают и по какой цене?"
                        :disabled="asking"
                        @keydown="handleTextareaKeydown"
                    />
                </label>
                <div class="rag-examples">
                    <button
                        v-for="sample in exampleQuestions"
                        :key="sample"
                        type="button"
                        class="button button-secondary rag-example-button"
                        :disabled="asking || !indexReady"
                        @click="askQuestion(sample)"
                    >
                        {{ sample }}
                    </button>
                </div>
                <div class="rag-actions">
                    <button
                        type="submit"
                        class="button button-primary"
                        :disabled="asking || !question.trim() || !indexReady"
                    >
                        {{ asking ? "Ищем и формируем ответ…" : "Найти и ответить" }}
                    </button>
                    <button
                        v-if="asking"
                        type="button"
                        class="button button-secondary"
                        @click="cancelAsk"
                    >
                        Отменить
                    </button>
                </div>
            </form>

            <LoadingState v-if="asking" label="Ищем похожие фрагменты в Qdrant и анализируем их в LLM…" />
            <AppNotice v-if="askError" kind="error">{{ askError }}</AppNotice>

            <div v-if="answerResult && !asking" class="rag-answer">
                <div class="rag-answer-head">
                    <h3>Ответ</h3>
                    <span :class="['rag-badge', `rag-badge-${answerResult.status}`]">
                        {{ statusLabels[answerResult.status] || answerResult.status }}
                    </span>
                </div>
                <p class="rag-answer-text">{{ answerResult.answer }}</p>

                <AppNotice v-if="answerResult.missingInfo" kind="info">
                    <strong>Недостающие данные:</strong> {{ answerResult.missingInfo }}
                </AppNotice>

                <div class="rag-meta muted">
                    Фрагментов просмотрено: {{ answerResult.meta?.retrievedChunks ?? 0 }},
                    использовано: {{ answerResult.meta?.selectedChunks ?? 0 }},
                    лучшая схожесть: {{ answerResult.meta?.topScore ?? 0 }},
                    время: {{ answerResult.meta?.latencyMs ?? 0 }} мс
                </div>

                <div v-if="answerResult.sources?.length" class="rag-sources">
                    <h4>Подтверждающие сообщения ({{ answerResult.sources.length }})</h4>
                    <article
                        v-for="source in answerResult.sources"
                        :key="`${source.messageId}-${source.chunkId}`"
                        class="rag-source-card"
                    >
                        <header class="rag-source-meta">
                            <strong>{{ source.author }}</strong>
                            <span>{{ formatDate(source.date) }}</span>
                            <span class="rag-source-id">ID {{ source.messageId }}</span>
                            <span class="muted">score {{ source.score }}</span>
                        </header>
                        <blockquote class="rag-source-quote">
                            {{ expandedSources[source.messageId] && source.fullText ? source.fullText : source.quote }}
                        </blockquote>
                        <button
                            v-if="source.fullText && source.fullText.length > source.quote.length"
                            type="button"
                            class="link-button rag-expand-button"
                            @click="toggleSource(source.messageId)"
                        >
                            {{ expandedSources[source.messageId] ? "Свернуть текст" : "Показать полностью" }}
                        </button>
                    </article>
                </div>

                <details v-if="answerResult.candidates?.length" class="rag-diagnostics">
                    <summary>Диагностика поиска (top-{{ answerResult.candidates.length }} кандидатов)</summary>
                    <ul class="rag-candidates-list">
                        <li v-for="cand in answerResult.candidates" :key="cand.messageId">
                            <span class="rag-source-id">ID {{ cand.messageId }}</span>
                            · dense {{ cand.denseScore }} · lex {{ cand.lexicalOverlap }} ·
                            <strong>{{ cand.cited ? "процитирован" : cand.selected ? "передан в LLM" : "отсеян" }}</strong>
                            — {{ cand.preview }}
                        </li>
                    </ul>
                </details>
            </div>

            <details v-if="history.length > 1" class="rag-history">
                <summary>История запросов в сеансе ({{ history.length }})</summary>
                <ul>
                    <li v-for="entry in history" :key="entry.question">
                        <button type="button" class="link-button" @click="question = entry.question; answerResult = entry.result">
                            {{ entry.question }} ({{ statusLabels[entry.result.status] || entry.result.status }})
                        </button>
                    </li>
                </ul>
            </details>
        </section>

        <section class="content-panel" aria-label="Фоновая индексация">
            <h2>Фоновая индексация переписки</h2>
            <p class="muted">
                Очистка сообщений, чанкинг и построение эмбеддингов выполняются в фоновой очереди с передачей этапа и счётчика по WebSocket.
            </p>

            <div v-if="auth.isAdmin" class="rag-index-controls">
                <div class="rag-actions">
                    <button
                        type="button"
                        class="button button-primary"
                        :disabled="indexing || jobRunning || !statusData?.config?.defaultExportAvailable"
                        @click="startServerIndex"
                    >
                        {{ jobRunning ? "Индексация выполняется…" : "Индексировать выгрузку на сервере" }}
                    </button>
                </div>

                <form class="exchange-form" @submit.prevent="startUploadedIndex">
                    <label class="field">
                        <span>Или загрузить JSON-экспорт Telegram (result.json)</span>
                        <input
                            type="file"
                            accept=".json,application/json"
                            :disabled="indexing || jobRunning"
                            @change="selectedFile = $event.target.files?.[0] || null"
                        />
                    </label>
                    <button
                        type="submit"
                        class="button button-secondary"
                        :disabled="!selectedFile || indexing || jobRunning"
                    >
                        Загрузить и индексировать
                    </button>
                </form>
            </div>
            <AppNotice v-else>
                Запуск переиндексации доступен администратору. Поиск и вопросы по уже построенному индексу доступны всем пользователям.
            </AppNotice>

            <AppNotice v-if="indexError" kind="error">{{ indexError }}</AppNotice>

            <div v-if="activeJob" class="rag-job-box" aria-live="polite">
                <div class="rag-job-row">
                    <strong>Задача:</strong>
                    <code class="rag-job-id">{{ activeJob.jobId }}</code>
                </div>
                <div class="rag-job-row">
                    <strong>Этап:</strong>
                    <span>{{ activeJob.stageLabel }} ({{ activeJob.stage }})</span>
                </div>
                <div class="rag-job-row">
                    <strong>Прогресс:</strong>
                    <span role="status">
                        Обработано фрагментов: {{ activeJob.processed }} из {{ activeJob.total }}
                    </span>
                </div>
                <progress
                    v-if="activeJob.total > 0"
                    :value="activeJob.processed"
                    :max="activeJob.total"
                    aria-label="Прогресс индексации фрагментов"
                />
                <AppNotice v-if="activeJob.status === 'failed' && activeJob.error" kind="error">
                    {{ activeJob.error }}
                </AppNotice>
                <p v-if="activeJob.status === 'done' && activeJob.stats" class="muted">
                    Завершено за {{ (activeJob.stats.durationMs / 1000).toFixed(1) }} с:
                    очищено {{ activeJob.stats.excludedMessages }} шумовых/дублирующих записей,
                    сохранено {{ activeJob.stats.totalChunks }} фрагментов.
                </p>
            </div>
        </section>
    </div>
</template>
