<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import PageHeading from "../components/PageHeading.vue";
import AppNotice from "../components/AppNotice.vue";
import LoadingState from "../components/LoadingState.vue";
import "swagger-ui-dist/swagger-ui.css";

definePageMeta({ title: "API" });

const container = ref(null);
const loading = ref(true);
const error = ref("");
let active = true;
onUnmounted(() => {
    active = false;
});
onMounted(async () => {
    try {
        // Код Swagger UI и описание API загружаются одновременно, а не друг за другом.
        const [{ default: SwaggerUI }, spec] = await Promise.all([
            import("swagger-ui-dist/swagger-ui-es-bundle.js"),
            $fetch("/api/openapi.json")
        ]);
        if (!active) return;
        SwaggerUI({ spec, domNode: container.value, deepLinking: true });
    } catch {
        if (active) error.value = "Не удалось открыть документацию API.";
    } finally {
        if (active) loading.value = false;
    }
});
</script>

<template>
    <PageHeading
        title="Документация API"
        description="Запросы к серверу и форматы ответов."
    />
    <LoadingState v-if="loading" />
    <AppNotice
        v-if="error"
        kind="error"
        >{{ error }}</AppNotice
    >
    <div
        ref="container"
        class="swagger-container"
    ></div>
</template>
