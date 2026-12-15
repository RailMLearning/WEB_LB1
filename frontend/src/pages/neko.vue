<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from "vue";
import { useAuthStore } from "../stores/auth.js";
import { useNekoVoice } from "../composables/useNekoVoice.js";
import AppIcon from "../components/AppIcon.vue";
import AppNotice from "../components/AppNotice.vue";
import LoadingState from "../components/LoadingState.vue";
import NekoVtuber from "../components/NekoVtuber.vue";
import PageHeading from "../components/PageHeading.vue";

definePageMeta({ requiresAuth: true, realtimeOnly: true, title: "Нэко-поиск (VTuber Цундере RAG)" });

const auth = useAuthStore();
const voice = useNekoVoice();

const statusData = ref(null);
const statusLoading = ref(true);
const statusError = ref("");

const askForm = ref(null);
const question = ref("");
const topK = ref(5);
const asking = ref(false);
const askError = ref("");
const answerResult = ref(null);
const expandedSources = reactive({});
const history = ref([]);

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" });
const exampleIcons = ["fridge", "phone", "home", "car"];
const exampleQuestions = [
    "Какие холодильники продаются и за сколько?",
    "Нужен подержанный смартфон Apple с большой памятью — какие есть предложения и цены?",
    "Сдают ли однокомнатную квартиру в центре Вязьмы и какие условия аренды?",
    "Продаётся ли Лада Приора 2011 года и указан ли в объявлении VIN-номер и количество владельцев по ПТС?"
];

const statusLabels = {
    answered: "Н-нашлось! Не подумай ничего…",
    partial: "Хмф, данных маловато!",
    not_found: "Нет такого, бака!"
};

const controller = new AbortController();
let askController = null;

const manifest = computed(() => statusData.value?.manifest || null);
const indexReady = computed(() => Boolean(statusData.value?.ready && manifest.value));
const models = computed(() => manifest.value || statusData.value?.config || {});
const verification = computed(() => answerResult.value?.meta?.verification);
const vtuberMood = computed(() => {
    if (asking.value) return "thinking";
    if (answerResult.value?.status) return answerResult.value.status;
    return "idle";
});

function formatDate(iso) {
    if (!iso) return "—";
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? String(iso) : dateFormat.format(parsed);
}

async function loadStatus() {
    statusLoading.value = true;
    statusError.value = "";
    try {
        const { data } = await auth.request("/realtime/rag/status", { signal: controller.signal });
        statusData.value = data;
    } catch (error) {
        if (!controller.signal.aborted) statusError.value = error.message;
    } finally {
        statusLoading.value = false;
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

function greetVoice() {
    if (voice.speaking.value) {
        voice.stop();
        return;
    }
    void voice.speak("Х-хмф! Не думай, что я рада тебя видеть, бака! Я просто проверяю объявления в Вязьме, ня~ Ну, спрашивай уже быстрее!", { mood: "idle" });
}

function toggleAnswerVoice() {
    if (voice.speaking.value) {
        voice.stop();
        return;
    }
    if (answerResult.value?.answer) {
        void voice.speak(answerResult.value.answer, { mood: vtuberMood.value });
    }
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
    voice.stop();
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
            json: { question: query, topK: topK.value, persona: "neko" },
            timeoutMs: 120_000,
            signal
        });
        answerResult.value = data;
        history.value = [
            { question: query, result: data, topK: topK.value },
            ...history.value.filter(h => h.question !== query)
        ].slice(0, 5);
        if (voice.autoSpeak.value && data?.answer) {
            void voice.speak(data.answer, { mood: data.status || "answered" });
        }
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

onMounted(() => void loadStatus());
onUnmounted(() => {
    voice.stop();
    controller.abort();
    askController?.abort();
});
</script>

<template>
    <PageHeading
        title="Нэко-поиск по барахолке"
        description="Анимированная VTuber кошкодевочка-цундере с милой озвучкой и поиском объявлений по «ВЯЗЬМА БАРАХОЛКА»."
    >
        <span v-if="statusData" :class="['rag-badge', indexReady ? 'rag-badge-answered' : 'rag-badge-partial']">
            <AppIcon :name="indexReady ? 'check' : 'warning'" />
            {{ indexReady ? "Индекс готов" : "Требуется индексация" }}
        </span>
    </PageHeading>

    <AppNotice v-if="statusError" kind="error">
        {{ statusError }}
        <button class="link-button" :disabled="statusLoading" @click="loadStatus">Повторить запрос</button>
    </AppNotice>

    <div class="rag-layout">
        <section aria-label="Диалог с Нэко-тян">
            <div class="neko-hero neko-vtuber-hero">
                <NekoVtuber
                    :mood="vtuberMood"
                    :mouth-level="voice.mouthLevel.value"
                    :vowels="voice.vowels.value"
                    :speaking="voice.speaking.value"
                    :loading-audio="voice.loadingAudio.value"
                />
                <div class="neko-hero-copy">
                    <h2>Х-хмф! Не думай, что я помогаю ради тебя, бака!</h2>
                    <p>
                        Я просто случайно умею искать объявления в Qdrant и честно сверять цены с ID, понятно, ня?!
                        Веди курсором по экрану и кликай по модели — я реагирую в реальном времени и озвучиваю ответы аниме-голосом!
                    </p>
                    <div class="vtuber-controls">
                        <button type="button" class="button button-secondary" :disabled="voice.loadingAudio.value" @click="greetVoice">
                            <AppIcon :name="voice.speaking.value ? 'volumeOff' : 'volume'" />
                            {{ voice.loadingAudio.value ? "Генерирую голос…" : voice.speaking.value ? "Замолчать" : "Поздороваться" }}
                        </button>
                        <label class="checkbox-field vtuber-autospeak">
                            <input v-model="voice.autoSpeak.value" type="checkbox" />
                            <span>Автоозвучка ответов</span>
                        </label>
                    </div>
                </div>
            </div>

            <form ref="askForm" class="rag-ask-form" @submit.prevent="askQuestion()">
                <div class="rag-prompt-head">
                    <label for="neko-question">Спроси у Нэко-тян</label>
                    <kbd>Ctrl + Enter</kbd>
                </div>
                <textarea
                    id="neko-question"
                    v-model="question"
                    rows="4"
                    maxlength="1000"
                    placeholder="Ну и что тебе опять понадобилось в «ВЯЗЬМА БАРАХОЛКА», бака?.."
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
                        <AppIcon name="cat" /> Спросить у Нэко-тян
                    </button>
                </div>
            </form>

            <AppNotice v-if="statusData && !indexReady" kind="warning">
                Сначала постройте индекс чата на странице
                <NuxtLink to="/rag" class="link-button">Поиск по барахолке</NuxtLink>.
            </AppNotice>

            <LoadingState v-if="asking" label="Хмф! Сейчас пороюсь в Qdrant, подожди секунду, ня…" />
            <AppNotice v-if="askError" kind="error">{{ askError }}</AppNotice>

            <div v-if="answerResult && !asking" class="rag-answer neko-answer-box">
                <div class="rag-answer-head">
                    <h2>Ответ Нэко-тян</h2>
                    <div class="neko-answer-actions">
                        <button
                            type="button"
                            class="button button-secondary neko-speak-btn"
                            :disabled="voice.loadingAudio.value"
                            @click="toggleAnswerVoice"
                        >
                            <AppIcon :name="voice.speaking.value ? 'volumeOff' : 'volume'" />
                            {{ voice.loadingAudio.value ? "Генерирую голос…" : voice.speaking.value ? "Стоп" : "Озвучить" }}
                        </button>
                        <span role="status" :class="['rag-badge', 'rag-badge-' + answerResult.status]">
                            {{ statusLabels[answerResult.status] || answerResult.status }}
                        </span>
                    </div>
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
                <summary>История вопросов ({{ history.length }})</summary>
                <ul>
                    <li v-for="entry in history" :key="entry.question">
                        <button type="button" class="link-button" :disabled="asking" @click="restoreAnswer(entry)">
                            {{ entry.question }} ({{ statusLabels[entry.result.status] || entry.result.status }})
                        </button>
                    </li>
                </ul>
            </details>

            <div class="rag-examples">
                <h2>Что спросить у Нэко-тян</h2>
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

        <aside class="rag-index" aria-label="Профиль Нэко-тян и модели">
            <section class="rag-summary">
                <div class="neko-card-side">
                    <img src="/neko-avatar.jpg" alt="Аватар Нэко-тян" class="neko-side-thumb" width="56" height="56" />
                    <div>
                        <strong>Нэко-тян</strong>
                        <span>Live2D Cubism · Hu Tao RVC</span>
                    </div>
                </div>
                <LoadingState v-if="statusLoading && !statusData" label="Проверяем состояние RAG-индекса…" />
                <dl v-else-if="statusData" class="rag-stats">
                    <div>
                        <dt>Qdrant</dt>
                        <dd :class="statusData.infrastructure?.qdrant?.ok ? 'online' : 'offline'">
                            {{ statusData.infrastructure?.qdrant?.pointsCount ?? "—" }} точек
                        </dd>
                    </div>
                    <div><dt>Эмбеддинги</dt><dd>{{ models.embedModel }}</dd></div>
                    <div><dt>Языковая модель</dt><dd>{{ models.llmModel }}</dd></div>
                    <div><dt>Озвучка</dt><dd>{{ voice.voiceEngine.value === "browser" ? "Web Speech" : "Silero + Hu Tao RVC" }}</dd></div>
                </dl>
            </section>

            <section class="rag-indexing" aria-label="Другие режимы поиска">
                <h2>Другие режимы</h2>
                <div class="rag-index-controls">
                    <NuxtLink to="/visual-search?persona=neko" class="button button-secondary vision-nav-link">
                        <AppIcon name="camera" /> Поиск по фото с Нэко-тян
                    </NuxtLink>
                    <NuxtLink to="/rag" class="button button-quiet vision-nav-link">
                        <AppIcon name="search" /> Строгий классический RAG
                    </NuxtLink>
                </div>
            </section>
        </aside>
    </div>
</template>
