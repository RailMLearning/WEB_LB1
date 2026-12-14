<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { studentActions } from "../services/realtime.js";
import { useRealtimeStore } from "../stores/realtime.js";
import AppNotice from "../components/AppNotice.vue";
import LoadingState from "../components/LoadingState.vue";
import AppIcon from "../components/AppIcon.vue";
import PageHeading from "../components/PageHeading.vue";

definePageMeta({ requiresAuth: true, adminOnly: true, realtimeOnly: true, title: "Журнал действий" });

const realtime = useRealtimeStore();
const cursors = ref([null]);
const before = computed(() => cursors.value.at(-1));
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "medium" });
const {
    data: page,
    status,
    error,
    refresh
} = useLazyAsyncData("student-audit", async (_nuxtApp, { signal }) => {
    return realtime.request("journal.list", { before: before.value }, { signal });
}, { server: false, immediate: false, watch: [before] });

let timer;
let stopWatching;
onMounted(() => {
    stopWatching = watch([() => realtime.event, () => realtime.generation], () => {
        if (realtime.status !== "online" || (before.value !== null && page.value && !error.value) || timer) return;
        timer = setTimeout(() => {
            timer = undefined;
            if (realtime.status === "online" && (before.value === null || !page.value || error.value)) void refresh();
        }, 300);
    }, { immediate: true });
});
onUnmounted(() => {
    stopWatching?.();
    clearTimeout(timer);
});
</script>

<template>
    <PageHeading title="Журнал действий">
        <button class="button button-secondary" :disabled="status === 'pending' || realtime.status !== 'online'" @click="refresh()">
            <AppIcon name="refresh" /> Обновить журнал
        </button>
    </PageHeading>
    <section class="records-panel" aria-label="События журнала">
        <div v-if="error" class="panel-message">
            <AppNotice kind="error">{{ error.message }}</AppNotice>
        </div>
        <LoadingState v-else-if="!page" :label="realtime.status === 'online' ? 'Загружаем журнал…' : 'Ждём подключения…'" />
        <div v-else-if="page.items.length" class="table-scroll">
            <table class="student-table audit-table" :aria-busy="status === 'pending'">
                <thead>
                    <tr>
                        <th scope="col">Время</th>
                        <th scope="col">Действие</th>
                        <th scope="col">Студент</th>
                        <th scope="col">Администратор</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="event in page.items" :key="event.id">
                        <td><time :datetime="event.at">{{ dateFormat.format(new Date(event.at)) }}</time></td>
                        <td><span class="audit-action" :data-action="event.type">{{ studentActions[event.type] }}</span></td>
                        <td>
                            <strong>{{ event.student.fio }}</strong>
                            <span class="student-id">
                                ИСУ {{ event.previousIsu ? `${event.previousIsu} → ` : "" }}{{ event.student.isu }}
                            </span>
                        </td>
                        <td data-label="Администратор">{{ event.actor.username }}</td>
                    </tr>
                </tbody>
            </table>
        </div>
        <div v-else class="panel-message">
            <p>Журнал пока пуст.</p>
        </div>
        <footer v-if="page?.next || cursors.length > 1" class="pagination">
            <div class="page-buttons">
                <button
                    class="button button-secondary"
                    :disabled="cursors.length === 1 || status === 'pending' || realtime.status !== 'online'"
                    @click="cursors.pop()"
                >
                    Новее
                </button>
                <button
                    class="button button-secondary"
                    :disabled="!page?.next || status === 'pending' || realtime.status !== 'online'"
                    @click="cursors.push(page.next)"
                >
                    Старее
                </button>
            </div>
        </footer>
    </section>
</template>
