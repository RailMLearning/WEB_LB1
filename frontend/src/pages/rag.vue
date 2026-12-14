<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { useAuthStore } from "../stores/auth.js";
import { useRealtimeStore } from "../stores/realtime.js";
import AppIcon from "../components/AppIcon.vue";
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

const askForm = ref(null);
const question = ref("");
const topK = ref(5);
const asking = ref(false);
const askError = ref("");
const answerResult = ref(null);
const expandedSources = reactive({});
const history = ref([]);

const maxUploadBytes = 50 * 1024 * 1024;
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" });
const exampleIcons = ["fridge", "phone", "home", "car"];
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

const stages = [
    ["queued", "Очередь"],
    ["loading", "Загрузка JSON"],
    ["cleaning", "Очистка сообщений"],
    ["chunking", "Разбиение на фрагменты"],
    ["embedding", "Векторизация"],
    ["storing", "Сохранение в Qdrant"],
    ["done", "Готово"]
];
const stageRank = {
    ...Object.fromEntries(stages.map(([key], index) => [key, index])),
    failed: stages.length
};
const verification = computed(() => answerResult.value?.meta?.verification);
const manifest = computed(() => statusData.value?.manifest || null);
const models = computed(() => manifest.value || statusData.value?.config || {});
const cleanupRows = computed(() => Object.entries(manifest.value?.excludedByReason || {}));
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
    activeJob.value = null;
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
    activeJob.value = null;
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

function resetQuotes() {
    Object.keys(expandedSources).forEach(key => delete expandedSources[key]);
}

function restoreAnswer(entry) {
    question.value = entry.question;
    topK.value = entry.topK;
    askError.value = "";
    answerResult.value = entry.result;
    resetQuotes();
    askForm.value?.scrollIntoView({ block: "start" });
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
    if (!query || asking.value || !indexReady.value) return;
    question.value = query;
    answerResult.value = null;
    resetQuotes();
    if (typeof preset === "string") askForm.value?.scrollIntoView({ block: "nearest" });
    asking.value = true;
    askError.value = "";
    askController = new AbortController();
    const signal = AbortSignal.any ? AbortSignal.any([controller.signal, askController.signal]) : askController.signal;
    try {
        const { data } = await auth.request("/realtime/rag/ask", {
            method: "POST",
            json: { question: query, topK: topK.value },
            timeoutMs: 120_000,
            signal
        });
        answerResult.value = data;
        history.value = [
            { question: query, result: data, topK: topK.value },
            ...history.value.filter(h => h.question !== query)
        ].slice(0, 5);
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
        title="Поиск по барахолке"
        description="Семантический поиск по Telegram-чату «ВЯЗЬМА БАРАХОЛКА» с цитатами из объявлений."
    >
        <span v-if="statusData" :class="['rag-badge', indexReady ? 'rag-badge-answered' : 'rag-badge-partial']">
            <AppIcon :name="indexReady ? 'check' : 'warning'" />
            {{ indexReady ? "Индекс готов" : manifest ? "Требуется переиндексация" : "Требуется индексация" }}
        </span>
    </PageHeading>

    <AppNotice v-if="statusError" kind="error">
        {{ statusError }}
        <button class="link-button" :disabled="statusLoading" @click="loadStatus">Повторить запрос</button>
    </AppNotice>

    <div class="rag-layout">
        <section aria-label="Вопрос по объявлениям">
            <form ref="askForm" class="rag-ask-form" @submit.prevent="askQuestion()">
                <div class="rag-prompt-head">
                    <label for="question">Ваш вопрос</label>
                    <kbd>Ctrl + Enter</kbd>
                </div>
                <textarea
                    id="question"
                    v-model="question"
                    rows="4"
                    maxlength="1000"
                    placeholder="Что ищете? Укажите товар, бюджет или условия…"
                    :disabled="asking"
                    @keydown="handleTextareaKeydown"
                />
                <div class="rag-actions">
                    <fieldset class="rag-breadth" :disabled="asking">
                        <legend class="sr-only">Количество фрагментов</legend>
                        <span aria-hidden="true">Фрагментов</span>
                        <label v-for="amount in [3, 5, 8]" :key="amount">
                            <input v-model="topK" type="radio" name="topK" :value="amount" class="sr-only" />
                            <span>{{ amount }}</span>
                        </label>
                    </fieldset>
                    <button v-if="asking" type="button" class="button button-secondary" @click="cancelAsk">
                        Отменить
                    </button>
                    <button v-else type="submit" class="button button-primary" :disabled="!question.trim() || !indexReady">
                        <AppIcon name="search" /> Найти и ответить
                    </button>
                </div>
            </form>

            <LoadingState v-if="asking" label="Ищем похожие фрагменты в Qdrant и анализируем их в LLM…" />
            <AppNotice v-if="askError" kind="error">{{ askError }}</AppNotice>

            <div v-if="answerResult && !asking" class="rag-answer">
                <div class="rag-answer-head">
                    <h2>Ответ</h2>
                    <span role="status" :class="['rag-badge', 'rag-badge-' + answerResult.status]">
                        {{ statusLabels[answerResult.status] || answerResult.status }}
                    </span>
                </div>
                <p class="rag-answer-text">{{ answerResult.answer }}</p>
                <template v-if="verification && answerResult.status !== 'not_found'">
                    <p v-if="verification.ok === true" class="rag-verified">
                        <AppIcon name="verified" /> Числа и цены сверены с источниками
                    </p>
                    <AppNotice v-else-if="verification.ok === false" kind="warning">
                        В источниках не найдены числа из ответа: {{ verification.ungroundedNumbers.join(', ') }}.
                        Проверьте их в объявлениях.
                    </AppNotice>
                </template>
                <AppNotice v-if="answerResult.missingInfo">
                    <strong>Недостающие данные:</strong> {{ answerResult.missingInfo }}
                </AppNotice>
                <div class="rag-meta">
                    <span>Просмотрено: {{ answerResult.meta?.retrievedChunks ?? 0 }}</span>
                    <span>Использовано: {{ answerResult.meta?.selectedChunks ?? 0 }}</span>
                    <span>Лучшая схожесть: {{ answerResult.meta?.topScore ?? 0 }}</span>
                    <span>{{ answerResult.meta?.latencyMs ?? 0 }} мс</span>
                </div>

                <section v-if="answerResult.sources?.length" class="rag-sources">
                    <h3>Подтверждающие сообщения ({{ answerResult.sources.length }})</h3>
                    <article
                        v-for="source in answerResult.sources"
                        :key="source.messageId"
                        class="rag-source-card"
                    >
                        <header class="rag-source-meta">
                            <strong>{{ source.author }}</strong>
                            <span>{{ formatDate(source.date) }}</span>
                            <span class="rag-source-id">ID {{ source.messageId }}</span>
                            <span class="rag-similarity">
                                <meter min="0" max="1" :value="source.score" aria-label="Схожесть" />
                                score {{ source.score }}
                            </span>
                        </header>
                        <blockquote class="rag-source-quote">
                            {{ expandedSources[source.messageId] && source.fullText ? source.fullText : source.quote }}
                        </blockquote>
                        <button
                            v-if="source.fullText && source.fullText.length > source.quote.length"
                            type="button"
                            class="link-button rag-expand-button"
                            :aria-expanded="!!expandedSources[source.messageId]"
                            @click="toggleSource(source.messageId)"
                        >
                            {{ expandedSources[source.messageId] ? "Свернуть текст" : "Показать полностью" }}
                        </button>
                    </article>
                </section>

                <details v-if="answerResult.candidates?.length" class="rag-diagnostics">
                    <summary>Диагностика поиска ({{ answerResult.candidates.length }})</summary>
                    <ul class="rag-candidates-list">
                        <li v-for="(cand, index) in answerResult.candidates" :key="`${cand.messageId}-${index}`">
                            <div class="rag-candidate-data">
                                <span class="rag-source-id">ID {{ cand.messageId }}</span>
                                <span>dense {{ cand.denseScore }}</span>
                                <span>lex {{ cand.lexicalOverlap }}</span>
                                <strong :class="{ cited: cand.cited }">
                                    {{ cand.cited ? "процитирован" : cand.selected ? "передан в LLM" : "отсеян" }}
                                </strong>
                            </div>
                            <p>{{ cand.preview }}</p>
                        </li>
                    </ul>
                </details>
            </div>

            <details v-if="history.length > 1" class="rag-history">
                <summary>История запросов в сеансе ({{ history.length }})</summary>
                <ul>
                    <li v-for="entry in history" :key="entry.question">
                        <button type="button" class="link-button" :disabled="asking" @click="restoreAnswer(entry)">
                            {{ entry.question }} ({{ statusLabels[entry.result.status] || entry.result.status }})
                        </button>
                    </li>
                </ul>
            </details>

            <div class="rag-examples">
                <h2>Примеры вопросов</h2>
                <button
                    v-for="(sample, index) in exampleQuestions"
                    :key="sample"
                    type="button"
                    class="rag-example-button"
                    :disabled="asking || !indexReady"
                    @click="askQuestion(sample)"
                >
                    <AppIcon :name="exampleIcons[index]" />
                    <span>{{ sample }}</span>
                    <AppIcon name="diagonal" />
                </button>
            </div>
        </section>

        <aside class="rag-index" aria-label="Состояние векторного индекса">
            <section class="rag-summary">
                <h2><AppIcon name="database" /> Векторный индекс</h2>
                <LoadingState v-if="statusLoading && !statusData" label="Проверяем состояние RAG-индекса…" />
                <template v-else-if="manifest">
                    <p class="rag-period">
                        {{ manifest.chatName }}<br />
                        {{ formatDate(manifest.dateFrom) }} — {{ formatDate(manifest.dateTo) }}
                    </p>
                    <dl class="rag-stats">
                        <div><dt>Сообщений в выгрузке</dt><dd>{{ manifest.rawMessages }}</dd></div>
                        <div><dt>После очистки</dt><dd>{{ manifest.keptMessages }}</dd></div>
                        <div><dt>Фрагментов</dt><dd>{{ manifest.totalChunks }}</dd></div>
                        <div><dt>Средняя длина</dt><dd>{{ manifest.avgChunkChars }} зн.</dd></div>
                        <div><dt>Размерность вектора</dt><dd>{{ manifest.vectorSize }}</dd></div>
                    </dl>
                    <details v-if="manifest.excludedByReason" class="rag-cleanup-details">
                        <summary>
                            Очистка · исключено {{ manifest.excludedMessages }}
                            <span class="cleanup-bar" aria-hidden="true">
                                <span
                                    v-for="[reason, count] in cleanupRows"
                                    :key="reason"
                                    :style="{ flexGrow: count }"
                                ></span>
                            </span>
                        </summary>
                        <ul>
                            <li v-for="[reason, count] in cleanupRows" :key="reason">
                                {{ reasonLabels[reason] || reason }}
                                <strong>{{ count }}</strong>
                            </li>
                        </ul>
                    </details>
                </template>
                <p v-else-if="statusData" class="muted">Индекс ещё не построен.</p>
                <dl v-if="statusData" class="rag-stats rag-models">
                    <div>
                        <dt>{{ models.vectorStore }}</dt>
                        <dd :class="statusData.infrastructure?.qdrant?.ok ? 'online' : 'offline'">
                            {{ statusData.infrastructure?.qdrant?.ok ? "В сети" : "Офлайн" }}
                        </dd>
                    </div>
                    <div><dt>Точек в Qdrant</dt><dd>{{ statusData.infrastructure?.qdrant?.pointsCount ?? "—" }}</dd></div>
                    <div><dt>Эмбеддинги</dt><dd>{{ models.embedModel }}</dd></div>
                    <div><dt>Языковая модель</dt><dd>{{ models.llmModel }}</dd></div>
                </dl>
                <AppNotice v-if="statusData?.infrastructure?.providers?.ok === false" kind="warning">
                    Модели недоступны. Проверьте подключение к Ollama.
                </AppNotice>
            </section>

            <section class="rag-indexing" aria-label="Фоновая индексация">
                <h2>Фоновая индексация</h2>
                <div v-if="auth.isAdmin" class="rag-index-controls">
                    <button
                        type="button"
                        class="button button-secondary"
                        :disabled="indexing || jobRunning || !statusData?.config?.defaultExportAvailable"
                        @click="startServerIndex"
                    >
                        <AppIcon name="refresh" />
                        {{ jobRunning ? "Индексация выполняется…" : "Индексировать выгрузку на сервере" }}
                    </button>
                    <details>
                        <summary>Загрузить JSON из Telegram</summary>
                        <form class="exchange-form" @submit.prevent="startUploadedIndex">
                            <label class="field">
                                <span>Экспорт Telegram (result.json, до 50 МиБ)</span>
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
                                <AppIcon name="upload" /> Загрузить и индексировать
                            </button>
                        </form>
                    </details>
                </div>
                <AppNotice v-else>
                    Запуск переиндексации доступен администратору. Поиск по готовому индексу доступен всем пользователям.
                </AppNotice>
                <AppNotice v-if="indexError" kind="error">{{ indexError }}</AppNotice>

                <div v-if="activeJob" class="rag-job-box">
                    <div class="rag-job-row">Задача <code>{{ activeJob.jobId }}</code></div>
                    <p aria-live="polite">
                        {{ activeJob.status === "done" ? "Индексация завершена" : activeJob.stageLabel }}
                        ({{ activeJob.stage }})
                    </p>
                    <AppNotice v-if="activeJob.status === 'failed'" kind="error">
                        {{ activeJob.error || "Индексация прервана. Повторите запуск." }}
                    </AppNotice>
                    <ol v-else class="rag-steps" aria-label="Этапы индексации">
                        <li
                            v-for="([stage, label], index) in stages"
                            :key="stage"
                            :aria-current="activeJob.stage === stage ? 'step' : undefined"
                            :class="{ complete: index < stageRank[activeJob.stage] || activeJob.status === 'done' }"
                        >
                            <span><AppIcon name="check" /></span>
                            {{ label }}
                        </li>
                    </ol>
                    <span role="status">Обработано фрагментов: {{ activeJob.processed }} из {{ activeJob.total }}</span>
                    <progress
                        v-if="activeJob.total > 0"
                        :value="activeJob.processed"
                        :max="activeJob.total"
                        aria-label="Прогресс индексации фрагментов"
                    />
                    <p v-if="activeJob.status === 'done' && activeJob.stats" class="muted">
                        За {{ (activeJob.stats.durationMs / 1000).toFixed(1) }} с исключено
                        {{ activeJob.stats.excludedMessages }} сообщений, сохранено {{ activeJob.stats.totalChunks }} фрагментов.
                    </p>
                </div>
            </section>
        </aside>
    </div>
</template>
