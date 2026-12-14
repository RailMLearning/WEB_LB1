<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import { useRealtimeStore } from "../stores/realtime.js";
import AppNotice from "../components/AppNotice.vue";
import AppIcon from "../components/AppIcon.vue";
import PageHeading from "../components/PageHeading.vue";

definePageMeta({ requiresAuth: true, adminOnly: true, realtimeOnly: true, title: "Импорт и экспорт CSV" });

const realtime = useRealtimeStore();
const file = ref(null);
const job = ref(null);
const importing = ref(false);
const exporting = ref(false);
const importError = ref("");
const exportError = ref("");
const controller = new AbortController();
let pollTimer;
let stopCsvWatch;
let stopStatusWatch;

function applyJob(data) {
    if (!data) return;
    if (job.value && job.value.id === data.id && data.processed < job.value.processed && data.status === "running") {
        return;
    }
    job.value = data;
    importing.value = data.status === "running";
    if (data.status !== "running") clearTimeout(pollTimer);
}

onMounted(() => {
    stopCsvWatch = watch(
        () => realtime.csvJob,
        data => {
            if (!data || (job.value && job.value.id !== data.id && importing.value)) return;
            applyJob(data);
        }
    );
    stopStatusWatch = watch(
        () => realtime.status,
        async status => {
            if (status === "online" && !job.value) {
                try {
                    const active = await realtime.request("csv.active", {}, { signal: controller.signal });
                    if (active) applyJob(active);
                } catch {}
            } else if (status === "forbidden") {
                clearTimeout(pollTimer);
                importing.value = false;
            }
        },
        { immediate: true }
    );
});

onUnmounted(() => {
    controller.abort();
    clearTimeout(pollTimer);
    stopCsvWatch?.();
    stopStatusWatch?.();
});

async function poll() {
    if (realtime.status === "forbidden") {
        importing.value = false;
        return;
    }
    if (realtime.status !== "online") {
        pollTimer = setTimeout(poll, 1000);
        return;
    }
    if (!job.value?.id) return;
    try {
        const data = await realtime.request("csv.status", { jobId: job.value.id }, { signal: controller.signal });
        applyJob(data);
        if (data.status === "running") pollTimer = setTimeout(poll, 1500);
    } catch (error) {
        if (controller.signal.aborted) return;
        if (realtime.status !== "online" || error.status === 401) {
            pollTimer = setTimeout(poll, 1000);
            return;
        }
        importError.value = error.message;
        importing.value = false;
    }
}

function base64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener("load", () => resolve(String(reader.result || "").split(",", 2)[1] ?? ""));
        reader.addEventListener("error", () => reject(new Error("Не удалось прочитать файл.")));
        reader.readAsDataURL(file);
    });
}

async function upload() {
    if (!file.value || importing.value) return;
    importError.value = "";
    job.value = null;
    if (file.value.size === 0) {
        importError.value = "Файл CSV пуст.";
        return;
    }
    if (file.value.size > 1024 * 1024) {
        importError.value = "Размер CSV превышает 1 МиБ.";
        return;
    }
    importing.value = true;
    try {
        const csv = await base64(file.value);
        const data = await realtime.request("csv.import", { csv }, { signal: controller.signal });
        if (controller.signal.aborted) return;
        applyJob(data);
        if (data.status === "running") pollTimer = setTimeout(poll, 1500);
    } catch (error) {
        if (controller.signal.aborted) return;
        importError.value = error.message;
        importing.value = false;
    }
}

async function download() {
    if (exporting.value) return;
    exporting.value = true;
    exportError.value = "";
    try {
        const chunks = [];
        const { filename } = await realtime.request("csv.export", {}, {
            signal: controller.signal,
            onChunk: chunk => chunks.push(chunk)
        });
        const url = URL.createObjectURL(new Blob(chunks, { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        if (!controller.signal.aborted) exportError.value = error.message;
    } finally {
        exporting.value = false;
    }
}
</script>

<template>
    <PageHeading title="Импорт и экспорт CSV" />
    <div class="exchange-panels">
        <section class="content-panel">
            <h2>Импорт студентов</h2>
            <p>Загрузите CSV в UTF-8 с заголовками столбцов, до 1 000 записей и 1 МиБ. Повторяющиеся ИСУ пропускаются.</p>
            <form class="exchange-form" @submit.prevent="upload">
                <label class="field">
                    <span>Файл CSV</span>
                    <input type="file" accept=".csv,text/csv" :disabled="importing" @change="file = $event.target.files[0]" />
                </label>
                <button type="submit" class="button button-primary" :disabled="!file || importing || realtime.status !== 'online'">
                    <AppIcon name="upload" /> {{ importing ? "Импортируем…" : "Импортировать" }}
                </button>
            </form>
            <AppNotice v-if="importError || job?.message" kind="error">{{ importError || job.message }}</AppNotice>
            <div v-if="job" class="import-result">
                <p role="status">
                    Обработано {{ job.processed }} из {{ job.total }}.
                    Добавлено {{ job.created }}, конфликтов {{ job.conflicts }}, ошибок {{ job.rejected }}.
                </p>
                <progress v-if="importing && job.total" :value="job.processed" :max="job.total" aria-label="Прогресс импорта" />
                <ul v-if="job.issues.length && !importing" class="import-issues">
                    <li v-for="issue in job.issues" :key="issue.row">
                        Строка {{ issue.row }}<template v-if="issue.isu">, ИСУ {{ issue.isu }}</template> · {{ issue.message }}
                    </li>
                </ul>
            </div>
        </section>
        <section class="export-section">
            <h2>Экспорт студентов</h2>
            <p>Выгрузите список целиком. Его заголовки подходят и для импорта.</p>
            <button type="button" class="button button-secondary" :disabled="exporting || realtime.status !== 'online'" @click="download">
                <AppIcon name="download" /> {{ exporting ? "Готовим файл…" : "Скачать CSV" }}
            </button>
            <AppNotice v-if="exportError" kind="error">{{ exportError }}</AppNotice>
        </section>
    </div>
</template>
