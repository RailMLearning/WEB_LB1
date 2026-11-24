<script setup>
import { computed } from "vue";
import { useAuthStore } from "../stores/auth.js";
import AppIcon from "../components/AppIcon.vue";
import AppNotice from "../components/AppNotice.vue";

const auth = useAuthStore();
const route = useRoute();
const initials = computed(() => auth.user?.username.slice(0, 2).toUpperCase() || "");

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
