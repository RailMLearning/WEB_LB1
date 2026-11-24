<script setup>
import StatusPage from "../components/StatusPage.vue";

definePageMeta({ title: "Нет доступа" });
// При SSR страница отвечает статусом 403, а не 200.
const event = useRequestEvent();
if (event) setResponseStatus(event, 403);
</script>

<template>
    <StatusPage
        code="403"
        title="Недостаточно прав"
        text="Это действие доступно только администратору."
        @back="navigateTo('/students')"
    />
</template>
