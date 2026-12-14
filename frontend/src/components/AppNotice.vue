<script setup>
import AppIcon from "./AppIcon.vue";
defineProps({ kind: { type: String, default: "info" } });
</script>

<template>
    <div
        :class="['notice', `notice-${kind}`]"
        :role="kind === 'error' || kind === 'warning' ? 'alert' : 'status'"
    >
        <AppIcon :name="kind === 'success' ? 'verified' : kind === 'info' ? 'info' : 'warning'" />
        <div><slot /></div>
    </div>
</template>
