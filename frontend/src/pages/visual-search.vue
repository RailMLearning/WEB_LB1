<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from "vue";
import { useAuthStore } from "../stores/auth.js";
import { useNekoVoice } from "../composables/useNekoVoice.js";
import AppIcon from "../components/AppIcon.vue";
import AppNotice from "../components/AppNotice.vue";
import LoadingState from "../components/LoadingState.vue";
import NekoVtuber from "../components/NekoVtuber.vue";
import PageHeading from "../components/PageHeading.vue";

definePageMeta({ requiresAuth: true, realtimeOnly: true, title: "Поиск товара по фото" });

const auth = useAuthStore();
const route = useRoute();
const voice = useNekoVoice();

const statusData = ref(null);
const statusLoading = ref(true);
const statusError = ref("");

const fileInput = ref(null);
const dragging = ref(false);
const preparing = ref(false);
const selectedImage = ref(null);
const hint = ref("");
const topK = ref(5);
const persona = ref(route.query.persona === "neko" ? "neko" : "standard");

const searching = ref(false);
const searchError = ref("");
const result = ref(null);
const editableQuery = ref("");
const expandedSources = reactive({});

const maxRawBytes = 12 * 1024 * 1024;
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" });
const statusLabels = {
    answered: "Подтверждено сообщениями",
    partial: "Частичное подтверждение",
    not_found: "Подтверждений не найдено"
};

const controller = new AbortController();
let searchController = null;

const manifest = computed(() => statusData.value?.manifest || null);
const indexReady = computed(() => Boolean(statusData.value?.ready && manifest.value));
const models = computed(() => manifest.value || statusData.value?.config || {});
const visionReady = computed(() => statusData.value?.infrastructure?.providers?.visionReady !== false);
const verification = computed(() => result.value?.meta?.verification);
const brandModelLabel = computed(() => {
    const v = result.value?.vision;
    return v ? [v.brand, v.model].filter(Boolean).join(" ") : "";
});

function formatDate(iso) {
    if (!iso) return "—";
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? String(iso) : dateFormat.format(parsed);
}

function formatKb(bytes) {
    return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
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

function fileToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const dataUrl = String(reader.result || "");
            const comma = dataUrl.indexOf(",");
            resolve({
                dataUrl,
                base64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
            });
        };
        reader.onerror = () => reject(new Error("Не удалось прочитать изображение."));
        reader.readAsDataURL(blob);
    });
}

function prepareImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = async () => {
            try {
                const maxSide = 1024;
                const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
                const width = Math.max(1, Math.round(img.naturalWidth * scale));
                const height = Math.max(1, Math.round(img.naturalHeight * scale));

                if (scale === 1 && file.size <= 1.5 * 1024 * 1024 && allowedTypes.has(file.type)) {
                    const { dataUrl, base64 } = await fileToBase64(file);
                    resolve({
                        name: file.name || "photo.jpg",
                        mimeType: file.type,
                        width,
                        height,
                        bytes: file.size,
                        previewUrl: dataUrl,
                        base64
                    });
                    return;
                }

                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);

                const outMime = "image/jpeg";
                const blob = await new Promise(res => canvas.toBlob(res, outMime, 0.86));
                if (!blob) throw new Error("Не удалось сжать изображение.");
                const { dataUrl, base64 } = await fileToBase64(blob);
                resolve({
                    name: file.name || "photo.jpg",
                    mimeType: outMime,
                    width,
                    height,
                    bytes: blob.size,
                    previewUrl: dataUrl,
                    base64
                });
            } catch (err) {
                reject(err);
            } finally {
                URL.revokeObjectURL(url);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("Файл повреждён или не является изображением."));
        };
        img.src = url;
    });
}

async function handleFile(file) {
    if (!file) return;
    searchError.value = "";
    if (file.type && !allowedTypes.has(file.type)) {
        searchError.value = "Поддерживаются изображения JPEG, PNG, WebP или GIF.";
        return;
    }
    if (file.size > maxRawBytes) {
        searchError.value = "Размер файла превышает 12 МиБ.";
        return;
    }
    preparing.value = true;
    try {
        selectedImage.value = await prepareImage(file);
        result.value = null;
        editableQuery.value = "";
        Object.keys(expandedSources).forEach(k => delete expandedSources[k]);
    } catch (error) {
        searchError.value = error.message;
    } finally {
        preparing.value = false;
    }
}

function onFileChange(event) {
    const file = event.target.files?.[0];
    if (file) void handleFile(file);
    event.target.value = "";
}

function onDrop(event) {
    dragging.value = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) void handleFile(file);
}

function onPaste(event) {
    const items = event.clipboardData?.items || [];
    for (const item of items) {
        if (item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) {
                event.preventDefault();
                void handleFile(file);
                break;
            }
        }
    }
}

function clearImage() {
    selectedImage.value = null;
    result.value = null;
    editableQuery.value = "";
    searchError.value = "";
    Object.keys(expandedSources).forEach(k => delete expandedSources[k]);
}

function toggleSource(key) {
    expandedSources[key] = !expandedSources[key];
}

function cancelSearch() {
    searchController?.abort();
}

async function runVisualSearch() {
    if (!selectedImage.value || searching.value || !indexReady.value) return;
    searching.value = true;
    searchError.value = "";
    result.value = null;
    Object.keys(expandedSources).forEach(k => delete expandedSources[k]);
    searchController = new AbortController();
    const signal = AbortSignal.any ? AbortSignal.any([controller.signal, searchController.signal]) : searchController.signal;
    try {
        const { data } = await auth.request("/realtime/rag/search-by-image", {
            method: "POST",
            json: {
                imageBase64: selectedImage.value.base64,
                mimeType: selectedImage.value.mimeType,
                hint: hint.value.trim(),
                topK: topK.value,
                persona: persona.value
            },
            timeoutMs: 150_000,
            signal
        });
        result.value = data;
        editableQuery.value = data.retrievalQuery || data.vision?.searchQuery || "";
        if (data?.meta?.persona === "neko" && data?.answer) {
            void voice.speak(data.answer, { mood: data.status || "answered" });
        }
    } catch (error) {
        if (error?.name === "AbortError" && !controller.signal.aborted) {
            searchError.value = "Поиск по фото отменён.";
        } else if (!controller.signal.aborted) {
            searchError.value = error.message;
        }
    } finally {
        searching.value = false;
        searchController = null;
    }
}

async function refineByText() {
    const q = editableQuery.value.trim();
    if (!q || searching.value || !indexReady.value) return;
    const prevVision = result.value?.vision || null;
    const prevVisionMs = result.value?.meta?.visionLatencyMs || 0;
    searching.value = true;
    searchError.value = "";
    Object.keys(expandedSources).forEach(k => delete expandedSources[k]);
    searchController = new AbortController();
    const signal = AbortSignal.any ? AbortSignal.any([controller.signal, searchController.signal]) : searchController.signal;
    try {
        const { data } = await auth.request("/realtime/rag/ask", {
            method: "POST",
            json: { question: q, topK: topK.value, persona: persona.value },
            timeoutMs: 120_000,
            signal
        });
        result.value = {
            ...data,
            vision: prevVision,
            retrievalQuery: q,
            meta: {
                ...data.meta,
                visionLatencyMs: prevVisionMs
            }
        };
        if (data?.meta?.persona === "neko" && data?.answer) {
            void voice.speak(data.answer, { mood: data.status || "answered" });
        }
    } catch (error) {
        if (error?.name === "AbortError" && !controller.signal.aborted) {
            searchError.value = "Поиск отменён.";
        } else if (!controller.signal.aborted) {
            searchError.value = error.message;
        }
    } finally {
        searching.value = false;
        searchController = null;
    }
}

onMounted(() => {
    void loadStatus();
    window.addEventListener("paste", onPaste);
});

onUnmounted(() => {
    window.removeEventListener("paste", onPaste);
    voice.stop();
    controller.abort();
    searchController?.abort();
});
</script>

<template>
    <PageHeading
        title="Поиск товара по фото"
        description="Загрузите, перетащите или вставьте (Ctrl+V) снимок товара — визуальная модель определит объект и найдёт похожие объявления в «ВЯЗЬМА БАРАХОЛКА»."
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
        <section aria-label="Загрузка фотографии и результаты поиска">
            <form class="rag-ask-form vision-form" @submit.prevent="runVisualSearch">
                <div class="rag-prompt-head">
                    <label for="photo-upload">Фотография товара</label>
                    <kbd>Ctrl + V</kbd>
                </div>

                <input
                    id="photo-upload"
                    ref="fileInput"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    class="sr-only"
                    :disabled="searching"
                    @change="onFileChange"
                />

                <div
                    v-if="!selectedImage"
                    :class="['vision-dropzone', { dragging }]"
                    role="button"
                    tabindex="0"
                    aria-label="Выбрать или перетащить фотографию товара"
                    @click="fileInput?.click()"
                    @keydown.enter.prevent="fileInput?.click()"
                    @keydown.space.prevent="fileInput?.click()"
                    @dragover.prevent="dragging = true"
                    @dragleave.prevent="dragging = false"
                    @drop.prevent="onDrop"
                >
                    <AppIcon name="camera" />
                    <strong>{{ preparing ? "Обрабатываем изображение…" : "Нажмите, перетащите файл или вставьте снимок" }}</strong>
                    <span>JPEG, PNG, WebP или GIF — фото сжимается на клиенте перед отправкой</span>
                </div>

                <div
                    v-else
                    class="vision-preview"
                    @dragover.prevent="dragging = true"
                    @dragleave.prevent="dragging = false"
                    @drop.prevent="onDrop"
                >
                    <img :src="selectedImage.previewUrl" :alt="selectedImage.name" />
                    <div class="vision-preview-meta">
                        <strong>{{ selectedImage.name }}</strong>
                        <span>{{ selectedImage.width }} × {{ selectedImage.height }} px · {{ formatKb(selectedImage.bytes) }}</span>
                        <div class="vision-preview-actions">
                            <button type="button" class="button button-secondary" :disabled="searching" @click="fileInput?.click()">
                                <AppIcon name="image" /> Заменить фото
                            </button>
                            <button type="button" class="button button-quiet" :disabled="searching" @click="clearImage">
                                Очистить
                            </button>
                        </div>
                    </div>
                </div>

                <label class="field vision-hint-field">
                    <span>Уточнение к поиску <span class="optional">необязательно</span></span>
                    <input
                        v-model="hint"
                        type="text"
                        maxlength="400"
                        placeholder="Например: до 25 000 ₽, в рабочем состоянии, Вязьма"
                        :disabled="searching"
                    />
                </label>

                <div class="rag-actions">
                    <fieldset class="rag-breadth" :disabled="searching">
                        <legend class="sr-only">Количество фрагментов</legend>
                        <span aria-hidden="true">Фрагментов</span>
                        <label v-for="amount in [3, 5, 8]" :key="amount">
                            <input v-model="topK" type="radio" name="topK" :value="amount" class="sr-only" />
                            <span>{{ amount }}</span>
                        </label>
                    </fieldset>
                    <fieldset class="neko-persona-switch" :disabled="searching">
                        <legend class="sr-only">Стиль ответа</legend>
                        <label>
                            <input v-model="persona" type="radio" name="persona" value="standard" class="sr-only" />
                            <span>Обычный</span>
                        </label>
                        <label>
                            <input v-model="persona" type="radio" name="persona" value="neko" class="sr-only" />
                            <span><AppIcon name="cat" /> Нэко-тян</span>
                        </label>
                    </fieldset>
                    <button v-if="searching" type="button" class="button button-secondary" @click="cancelSearch">
                        Отменить
                    </button>
                    <button
                        v-else
                        type="submit"
                        class="button button-primary"
                        :disabled="!selectedImage || preparing || !indexReady || !visionReady"
                    >
                        <AppIcon name="search" /> Найти товар по фото
                    </button>
                </div>
            </form>

            <AppNotice v-if="statusData && !visionReady" kind="warning">
                Визуальная модель {{ statusData.config?.visionModel || "qwen2.5vl:3b" }} не найдена в Ollama.
                Выполните <code>ollama pull {{ statusData.config?.visionModel || "qwen2.5vl:3b" }}</code>.
            </AppNotice>
            <AppNotice v-if="statusData && !indexReady" kind="warning">
                Сначала постройте индекс чата на странице
                <NuxtLink to="/rag" class="link-button">Поиск по барахолке</NuxtLink>.
            </AppNotice>

            <LoadingState v-if="searching" label="Распознаём товар на фото и ищем похожие объявления в Qdrant…" />
            <AppNotice v-if="searchError" kind="error">{{ searchError }}</AppNotice>

            <section v-if="result?.vision && !searching" class="content-panel vision-card" aria-label="Распознанный объект">
                <div class="vision-card-head">
                    <div>
                        <h2>{{ result.vision.itemName || "Объект на изображении" }}</h2>
                        <p v-if="brandModelLabel" class="vision-brand">{{ brandModelLabel }}</p>
                    </div>
                    <span class="role-badge">{{ result.vision.category }}</span>
                </div>
                <p v-if="result.vision.visualSummary" class="vision-summary">{{ result.vision.visualSummary }}</p>
                <ul v-if="result.vision.attributes?.length" class="vision-tags">
                    <li v-for="attr in result.vision.attributes" :key="attr">{{ attr }}</li>
                </ul>
                <form class="vision-refine" @submit.prevent="refineByText">
                    <label class="field">
                        <span>Поисковый запрос для Qdrant</span>
                        <div class="vision-refine-row">
                            <input
                                v-model="editableQuery"
                                type="text"
                                maxlength="500"
                                placeholder="Ключевые слова для уточнения"
                                :disabled="searching"
                            />
                            <button type="submit" class="button button-secondary" :disabled="!editableQuery.trim() || searching">
                                Уточнить по тексту
                            </button>
                        </div>
                    </label>
                </form>
            </section>

            <div v-if="result && !searching" :class="{ 'neko-reply': result.meta?.persona === 'neko' }">
                <NekoVtuber
                    v-if="result.meta?.persona === 'neko'"
                    :mood="result.status"
                    :mouth-level="voice.mouthLevel.value"
                    :vowels="voice.vowels.value"
                    :speaking="voice.speaking.value"
                    :loading-audio="voice.loadingAudio.value"
                    compact
                />
                <div class="rag-answer">
                <div class="rag-answer-head">
                    <h2>{{ result.meta?.persona === 'neko' ? 'Ответ Нэко-тян' : 'Найденные объявления' }}</h2>
                    <div class="neko-answer-actions">
                        <button
                            v-if="result.meta?.persona === 'neko'"
                            type="button"
                            class="button button-secondary neko-speak-btn"
                            :disabled="voice.loadingAudio.value"
                            @click="voice.speaking.value ? voice.stop() : voice.speak(result.answer, { mood: result.status || 'answered' })"
                        >
                            <AppIcon :name="voice.speaking.value ? 'volumeOff' : 'volume'" />
                            {{ voice.loadingAudio.value ? "Генерирую…" : voice.speaking.value ? "Стоп" : "Озвучить" }}
                        </button>
                        <span role="status" :class="['rag-badge', 'rag-badge-' + result.status]">
                            {{ statusLabels[result.status] || result.status }}
                        </span>
                    </div>
                </div>
                <p class="rag-answer-text">{{ result.answer }}</p>

                <template v-if="verification && result.status !== 'not_found'">
                    <p v-if="verification.ok === true" class="rag-verified">
                        <AppIcon name="verified" /> Числа и цены сверены с источниками
                    </p>
                    <AppNotice v-else-if="verification.ok === false" kind="warning">
                        В источниках не найдены числа из ответа: {{ verification.ungroundedNumbers.join(', ') }}.
                        Проверьте их в объявлениях.
                    </AppNotice>
                </template>

                <AppNotice v-if="result.missingInfo">
                    <strong>Недостающие данные:</strong> {{ result.missingInfo }}
                </AppNotice>

                <div class="rag-meta">
                    <span v-if="result.meta?.visionLatencyMs">VLM: {{ result.meta.visionLatencyMs }} мс</span>
                    <span>Поиск + LLM: {{ result.meta?.latencyMs ?? 0 }} мс</span>
                    <span>Просмотрено: {{ result.meta?.retrievedChunks ?? 0 }}</span>
                    <span>Использовано: {{ result.meta?.selectedChunks ?? 0 }}</span>
                    <span>Лучшая схожесть: {{ result.meta?.topScore ?? 0 }}</span>
                </div>

                <section v-if="result.sources?.length" class="rag-sources">
                    <h3>Подтверждающие сообщения ({{ result.sources.length }})</h3>
                    <article v-for="source in result.sources" :key="source.messageId" class="rag-source-card">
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

                <details v-if="result.candidates?.length" class="rag-diagnostics">
                    <summary>Диагностика поиска ({{ result.candidates.length }})</summary>
                    <ul class="rag-candidates-list">
                        <li v-for="(cand, index) in result.candidates" :key="`${cand.messageId}-${index}`">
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
            </div>
        </section>

        <aside class="rag-index" aria-label="Мультимодальный конвейер">
            <section class="rag-summary">
                <h2><AppIcon name="camera" /> Конвейер по фото</h2>
                <LoadingState v-if="statusLoading && !statusData" label="Проверяем модели и индекс…" />
                <template v-else-if="statusData">
                    <dl class="rag-stats">
                        <div>
                            <dt>Визуальная модель</dt>
                            <dd :class="visionReady ? 'online' : 'offline'">
                                {{ models.visionModel || "qwen2.5vl:3b" }}
                            </dd>
                        </div>
                        <div><dt>Эмбеддинги</dt><dd>{{ models.embedModel }}</dd></div>
                        <div><dt>Языковая модель</dt><dd>{{ models.llmModel }}</dd></div>
                        <div>
                            <dt>Qdrant</dt>
                            <dd :class="statusData.infrastructure?.qdrant?.ok ? 'online' : 'offline'">
                                {{ statusData.infrastructure?.qdrant?.pointsCount ?? "—" }} точек
                            </dd>
                        </div>
                    </dl>
                </template>
            </section>

            <section class="rag-indexing" aria-label="Этапы поиска по изображению">
                <h2>Как работает поиск</h2>
                <ol class="rag-steps vision-pipeline">
                    <li class="complete"><span><AppIcon name="check" /></span>Сжатие снимка на клиенте</li>
                    <li class="complete"><span><AppIcon name="check" /></span>Выделение товара и бренда в VLM</li>
                    <li class="complete"><span><AppIcon name="check" /></span>Семантический поиск в Qdrant</li>
                    <li class="complete"><span><AppIcon name="check" /></span>Подбор объявлений и сверка цен в LLM</li>
                </ol>
                <NuxtLink to="/rag" class="button button-secondary vision-nav-link">
                    <AppIcon name="search" /> Обычный текстовый RAG
                </NuxtLink>
            </section>
        </aside>
    </div>
</template>
