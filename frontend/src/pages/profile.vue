<script setup>
import { useAuthStore } from "../stores/auth.js";
import AppIcon from "../components/AppIcon.vue";
import PageHeading from "../components/PageHeading.vue";
import AppNotice from "../components/AppNotice.vue";
import LoadingState from "../components/LoadingState.vue";

definePageMeta({ requiresAuth: true, title: "Мой профиль" });

const auth = useAuthStore();
// При SSR и гидратации профиль уже загружен в middleware, второй запрос не нужен.
// При переходе внутри приложения профиль запрашивается заново, чтобы показать текущую роль.
const { status, error, refresh } = useLazyAsyncData("profile", () => auth.loadProfile(), {
    server: false,
    immediate: !useNuxtApp().isHydrating
});
</script>

<template>
    <PageHeading
        title="Мой профиль"
        description="Данные аккаунта и доступные действия."
    />
    <LoadingState
        v-if="status === 'pending'"
        label="Загружаем профиль…"
    />
    <section
        v-else
        class="content-panel profile-panel"
    >
        <AppNotice
            v-if="error"
            kind="error"
            >{{ error.message }}</AppNotice
        >
        <template v-if="auth.user">
            <div class="profile-title">
                <span class="avatar avatar-large">{{
                    auth.user.username.slice(0, 2).toUpperCase()
                }}</span>
                <div>
                    <h2>{{ auth.user.username }}</h2>
                    <p class="muted">{{ auth.isAdmin ? "Администратор" : "Пользователь" }}</p>
                </div>
            </div>
            <dl class="details-grid">
                <div>
                    <dt>Идентификатор</dt>
                    <dd>{{ auth.user.id }}</dd>
                </div>
                <div>
                    <dt>Логин</dt>
                    <dd>{{ auth.user.username }}</dd>
                </div>
                <div>
                    <dt>Электронная почта</dt>
                    <dd>{{ auth.user.email }}</dd>
                </div>
                <div>
                    <dt>Роль</dt>
                    <dd>{{ auth.user.role }}</dd>
                </div>
            </dl>
            <AppNotice>{{
                auth.isAdmin
                    ? "Вы можете просматривать, добавлять, изменять и удалять записи студентов."
                    : "Вы можете просматривать список и карточки студентов. Изменение записей недоступно."
            }}</AppNotice>
        </template>
        <button
            class="button button-secondary"
            @click="refresh()"
        >
            <AppIcon name="refresh" /> Обновить данные
        </button>
    </section>
</template>
