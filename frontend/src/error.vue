<script setup>
import { computed } from "vue";
import StatusPage from "./components/StatusPage.vue";

// Страница ошибок Nuxt: сюда попадают несуществующие адреса (404) и ошибки рендера.
// При SSR ответ получает тот же HTTP-статус, что и ошибка.
const props = defineProps({ error: Object });
const texts = {
    403: ["Недостаточно прав", "Это действие доступно только администратору."],
    404: ["Страница не найдена", "Проверьте адрес или вернитесь к списку студентов."]
};
const view = computed(() => {
    const [title, text] = texts[props.error.statusCode] || [
        "Не удалось открыть страницу",
        "Попробуйте ещё раз немного позже."
    ];
    return { title, text: props.error.data?.text || text };
});
useHead({ title: () => `${view.value.title} — Общежитие` });
</script>

<template>
    <NuxtLayout>
        <StatusPage
            :code="error.statusCode"
            :title="view.title"
            :text="view.text"
            @back="clearError({ redirect: '/students' })"
        />
    </NuxtLayout>
</template>
