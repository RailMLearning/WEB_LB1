<script setup>
defineProps({ code: [Number, String], title: String, text: String });
defineEmits(["back"]);
</script>

<template>
    <section class="empty-state error-page">
        <h1>{{ title }}</h1>
        <p class="error-code">{{ code }}</p>
        <p>{{ text }}</p>
        <button
            class="button button-primary"
            @click="$emit('back')"
        >
            К списку студентов
        </button>
    </section>
</template>
