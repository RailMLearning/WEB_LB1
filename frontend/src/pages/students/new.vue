<script setup>
import AppIcon from "../../components/AppIcon.vue";
import PageHeading from "../../components/PageHeading.vue";
import StudentEditor from "../../components/StudentEditor.vue";

definePageMeta({ requiresAuth: true, adminOnly: true, title: "Новый студент" });
</script>

<template>
    <NuxtLink
        to="/students"
        class="back-link"
        ><AppIcon name="back" /> К списку студентов</NuxtLink
    >
    <PageHeading
        title="Новый студент"
        description="Поля со звёздочкой обязательны для заполнения."
    />
    <StudentEditor @saved="student => navigateTo(`/students/${student.isu}`)" />
</template>
