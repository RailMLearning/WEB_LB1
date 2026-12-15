<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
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
const menuOpen = ref(false);
const menuToggle = ref(null);
watch(() => route.fullPath, () => { menuOpen.value = false; });
let stopWatching;

function closeMenu() {
    if (!menuOpen.value) return;
    menuOpen.value = false;
    menuToggle.value?.focus();
}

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
                    connected = true;
                },
                change: event => {
                    realtime.event = event;
                    realtime.pushEvent(event);
                    if (event.type !== "student.created") expireCachedStudent(event.student.isu);
                    if (event.previousIsu) expireCachedStudent(event.previousIsu);
                    timer ??= setTimeout(() => {
                        timer = undefined;
                        students.refreshList();
                    }, 200);
                },
                ragProgress: job => {
                    realtime.ragJob = job;
                },
                csvProgress: job => {
                    realtime.csvJob = job;
                }
            });
            realtime.setConnection(connection);
            onCleanup(() => {
                connection.disconnect();
                realtime.setConnection(null);
                clearTimeout(timer);
                realtime.status = "idle";
                realtime.clearEvents();
                realtime.ragJob = null;
                realtime.csvJob = null;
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
        <aside class="sidebar" :class="{ expanded: menuOpen }" @keydown.esc="closeMenu">
            <NuxtLink
                to="/students"
                class="brand"
            >
                <AppIcon name="campus" />
                <span>Общежитие<span class="brand-subtitle">Университет ИТМО</span></span>
            </NuxtLink>
            <button
                ref="menuToggle"
                class="icon-button menu-toggle"
                aria-controls="main-navigation"
                :aria-expanded="menuOpen"
                :aria-label="menuOpen ? 'Закрыть меню' : 'Открыть меню'"
                @click="menuOpen = !menuOpen"
            >
                <AppIcon :name="menuOpen ? 'close' : 'menu'" />
            </button>
            <nav
                id="main-navigation"
                @click="menuOpen = false"
                aria-label="Главная навигация"
                class="navigation"
            >
                <NuxtLink
                    to="/students"
                    :class="{ active: route.path.startsWith('/students') }"
                >
                    <AppIcon name="users" /> Студенты
                </NuxtLink>
                <template v-if="auth.isAuthenticated && realtimeEnabled">
                    <NuxtLink to="/rag"><AppIcon name="search" /> Поиск по барахолке</NuxtLink>
                    <NuxtLink to="/visual-search"><AppIcon name="camera" /> Поиск по фото</NuxtLink>
                    <NuxtLink to="/neko"><AppIcon name="cat" /> Нэко-поиск</NuxtLink>
                </template>
                <template v-if="auth.isAdmin && realtimeEnabled">
                    <NuxtLink to="/audit"><AppIcon name="history" /> Журнал действий</NuxtLink>
                    <NuxtLink to="/exchange"><AppIcon name="exchange" /> Импорт и экспорт CSV</NuxtLink>
                </template>
                <hr />
                <NuxtLink
                    v-if="auth.isAuthenticated"
                    to="/profile"
                >
                    <AppIcon name="user" /> Мой профиль
                </NuxtLink>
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
                <span class="topbar-title"><AppIcon name="building" /> Студенческое общежитие</span>
                <div
                    v-if="auth.isAdmin && realtimeEnabled"
                    class="realtime-status"
                    :data-status="realtime.status"
                    aria-live="polite"
                >
                    <span v-if="realtime.status === 'online'">WebSocket подключён</span>
                    <span v-else-if="realtime.status === 'connecting'">Подключаем уведомления…</span>
                    <span v-else-if="realtime.status === 'forbidden'">Доступ к WebSocket запрещён</span>
                    <span v-else-if="realtime.status === 'offline'">Связь с уведомлениями прервана</span>
                </div>
                <span
                    class="role-badge"
                    v-if="auth.isAuthenticated"
                >
                    <AppIcon :name="auth.isAdmin ? 'verified' : 'eye'" />
                    {{ auth.isAdmin ? "Управление записями" : "Просмотр записей" }}
                </span>
            </header>
            <main
                id="main-content"
                class="main-content"
            >
                <div
                    v-if="auth.isAdmin && realtimeEnabled && realtime.event"
                    class="event-strip"
                    aria-live="polite"
                >
                    <span>
                        {{ studentActions[realtime.event.type] }} · {{ realtime.event.student.fio }}
                        (ИСУ {{ realtime.event.student.isu }})
                    </span>
                    <details v-if="realtime.events.length > 1" class="realtime-feed">
                        <summary>Лента ({{ realtime.events.length }})</summary>
                        <ul>
                            <li v-for="item in realtime.events" :key="item.id">
                                {{ studentActions[item.type] }} · {{ item.student.fio }} (ИСУ {{ item.student.isu }})
                            </li>
                        </ul>
                        <button type="button" class="link-button" @click="realtime.clearEvents()">Очистить</button>
                    </details>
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
