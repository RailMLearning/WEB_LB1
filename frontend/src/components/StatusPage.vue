<script setup>
defineProps({ code: [Number, String], title: String, text: String });
defineEmits(["back"]);
</script>

<template>
    <section class="empty-state error-page">
        <p class="error-code">{{ code }}</p>
        <h1>{{ title }}</h1>
        <p>{{ text }}</p>
        <button
            class="button button-primary"
            @click="$emit('back')"
        >
            К списку студентов
        </button>
    </section>
</template>
