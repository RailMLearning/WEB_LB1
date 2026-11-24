<script setup>
import { watch } from "vue";
import { useStudentsStore } from "../../stores/students.js";
import AppIcon from "../../components/AppIcon.vue";
import AppNotice from "../../components/AppNotice.vue";
import LoadingState from "../../components/LoadingState.vue";
import PageHeading from "../../components/PageHeading.vue";

// Родительская страница для /students/:isu и /students/:isu/edit: один раз загружает
// студента и отдаёт его вложенной странице. Адрес с неверным ИСУ сразу получает 404.
definePageMeta({
    requiresAuth: true,
    title: "Карточка студента",
    validate: route => /^[0-9]{5,7}$/.test(route.params.isu)
});

const { isu } = useRoute().params;
const store = useStudentsStore();
const {
    data: student,
    status,
    error,
    refresh
} = await useCachedData(`student:${isu}`, (_nuxtApp, { signal }) => store.getStudent(isu, signal));

function missing() {
    return createError({
        statusCode: 404,
        fatal: true,
        data: { text: "Студент с таким ИСУ не найден." }
    });
}
// На сервере ошибка уже известна, и ответ уходит со статусом 404. В браузере запрос
// завершается после перехода, поэтому за ошибкой следит watch.
if (error.value?.statusCode === 404) throw missing();
watch(error, value => {
    if (value?.statusCode === 404) showError(missing());
});
</script>

<template>
    <NuxtLink
        to="/students"
        class="back-link"
        ><AppIcon name="back" /> К списку студентов</NuxtLink
    >
    <NuxtPage
        v-if="student"
        :student="student"
    />
    <template v-else>
        <PageHeading
            title="Карточка студента"
            :description="`ИСУ ${isu}`"
        />
        <section
            v-if="error"
            class="content-panel"
        >
            <AppNotice kind="error">{{ error.message }}</AppNotice>
            <button
                class="button button-secondary"
                @click="refresh()"
            >
                Повторить запрос
            </button>
        </section>
        <LoadingState
            v-else-if="status !== 'success'"
            label="Загружаем карточку…"
        />
    </template>
</template>
