<script setup>
import AuthPage from "../components/AuthPage.vue";

definePageMeta({ layout: "guest", guestOnly: true, title: "Регистрация" });
</script>

<template>
    <AuthPage registering />
</template>
