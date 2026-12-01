<script setup>
import { computed, onMounted, onUnmounted, watch } from "vue";
import { useAuthStore } from "../stores/auth.js";
import { useRealtimeStore } from "../stores/realtime.js";
import { useStudentsStore } from "../stores/students.js";
import { connectStudentEvents, studentActions } from "../services/realtime.js";
import { expireCachedStudent } from "../composables/useCachedData.js";
import AppIcon from "../components/AppIcon.vue";
import AppNotice from "../components/AppNotice.vue";

const auth = useAuthStore();
const realtime = useRealtimeStore();
const students = useStudentsStore();
const realtimeEnabled = useRuntimeConfig().public.realtimeEnabled;
const route = useRoute();
const initials = computed(() => auth.user?.username.slice(0, 2).toUpperCase() || "");
let stopWatching;

onMounted(() => {
    if (!realtimeEnabled) return;
    stopWatching = watch(
        () => auth.isAuthenticated && auth.isAdmin ? auth.user.id : null,
        (id, _previous, onCleanup) => {
            if (id === null) return;
            let timer;
            let connected = false;
            const connection = connectStudentEvents(auth.request, {
                status: status => (realtime.status = status),
                ready: () => {
                    realtime.generation += 1;
                    if (connected) students.reload(true);
                    else students.refreshList();
                    connected = true;
                },
                change: event => {
                    realtime.event = event;
                    if (event.type !== "student.created") expireCachedStudent(event.student.isu);
                    if (event.previousIsu) expireCachedStudent(event.previousIsu);
                    timer ??= setTimeout(() => {
                        timer = undefined;
                        students.refreshList();
                    }, 200);
                }
            });
            realtime.setConnection(connection);
            onCleanup(() => {
                connection.disconnect();
                realtime.setConnection(null);
                clearTimeout(timer);
                realtime.status = "idle";
                realtime.event = null;
            });
        },
        { immediate: true }
    );
});
onUnmounted(() => stopWatching?.());

async function signOut() {
    await auth.logout();
    await navigateTo("/login", { replace: true });
}
</script>

<template>
    <div class="app-layout">
        <aside class="sidebar">
            <NuxtLink
                to="/students"
                class="brand"
            >
                <span class="brand-mark"><AppIcon name="building" /></span>
                <span>Общежитие<span class="brand-subtitle">Учёт студентов</span></span>
            </NuxtLink>
            <nav
                aria-label="Главная навигация"
                class="navigation"
            >
                <NuxtLink
                    to="/students"
                    :class="{ active: route.path.startsWith('/students') }"
                >
                    <AppIcon name="users" /> Студенты
                </NuxtLink>
                <NuxtLink
                    v-if="auth.isAuthenticated"
                    to="/profile"
                >
                    <AppIcon name="user" /> Мой профиль
                </NuxtLink>
                <template v-if="auth.isAdmin && realtimeEnabled">
                    <NuxtLink to="/audit"><AppIcon name="book" /> Журнал действий</NuxtLink>
                    <NuxtLink to="/exchange"><AppIcon name="file" /> Импорт и экспорт CSV</NuxtLink>
                </template>
                <NuxtLink to="/docs"><AppIcon name="book" /> Документация API</NuxtLink>
            </nav>
            <div class="sidebar-bottom">
                <template v-if="auth.isAuthenticated">
                    <span class="avatar">{{ initials }}</span>
                    <div class="account-name">
                        <strong>{{ auth.user.username }}</strong>
                        <span>{{ auth.isAdmin ? "Администратор" : "Пользователь" }}</span>
                    </div>
                    <button
                        class="icon-button"
                        aria-label="Выйти"
                        @click="signOut"
                    >
                        <AppIcon name="logout" />
                    </button>
                </template>
                <NuxtLink
                    v-else
                    class="button button-primary"
                    to="/login"
                    >Войти</NuxtLink
                >
            </div>
        </aside>
        <div class="workspace">
            <header class="topbar">
                <span>Студенческое общежитие</span>
                <span
                    class="role-badge"
                    v-if="auth.isAuthenticated"
                >
                    {{ auth.isAdmin ? "Управление записями" : "Просмотр записей" }}
                </span>
            </header>
            <main
                id="main-content"
                class="main-content"
            >
                <div
                    v-if="auth.isAdmin && realtimeEnabled"
                    class="realtime-status"
                    aria-live="polite"
                >
                    <span v-if="realtime.status === 'online'">WebSocket подключён</span>
                    <span v-else-if="realtime.status === 'connecting'">Подключаем уведомления…</span>
                    <span v-else-if="realtime.status === 'offline'">Связь с уведомлениями прервана</span>
                    <span v-if="realtime.event">
                        {{ studentActions[realtime.event.type] }} · {{ realtime.event.student.fio }}
                        (ИСУ {{ realtime.event.student.isu }})
                    </span>
                </div>
                <AppNotice
                    v-if="auth.initializationError"
                    kind="error"
                >
                    {{ auth.initializationError }}
                </AppNotice>
                <slot />
            </main>
        </div>
    </div>
</template>
