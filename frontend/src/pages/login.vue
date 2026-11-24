<script setup>
import AuthPage from "../components/AuthPage.vue";

definePageMeta({ layout: "guest", guestOnly: true, title: "Вход" });
</script>

<template>
    <AuthPage />
</template>
