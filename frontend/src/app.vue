<script setup>
import { watch } from "vue";
import { useAuthStore } from "./stores/auth.js";
import { useStudentsStore } from "./stores/students.js";

const auth = useAuthStore();
const students = useStudentsStore();
const route = useRoute();

useHead({
    title: () => route.meta.title,
    titleTemplate: title => `${title || "Студенты"} — Общежитие`
});

watch(
    () => auth.isAuthenticated,
    signedIn => {
        if (!signedIn) {
            students.reset();
            if (route.meta.requiresAuth) {
                // После истечения сеанса пользователь вернётся на эту же страницу, после выхода нет.
                const query = auth.notice ? { redirect: route.fullPath } : {};
                navigateTo({ path: "/login", query }, { replace: true });
            }
        }
    }
);
</script>

<template>
    <a
        class="skip-link"
        href="#main-content"
        >К содержимому</a
    >
    <NuxtLoadingIndicator color="#234acb" />
    <NuxtLayout>
        <NuxtPage />
    </NuxtLayout>
</template>
