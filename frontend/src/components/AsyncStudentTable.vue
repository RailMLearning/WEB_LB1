<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import { useAuthStore } from "../stores/auth.js";
import { useStudentsStore } from "../stores/students.js";
import StudentTable from "./StudentTable.vue";
import AppNotice from "./AppNotice.vue";
import LoadingState from "./LoadingState.vue";
import AppIcon from "./AppIcon.vue";

const emit = defineEmits(["delete"]);

const auth = useAuthStore();
const store = useStudentsStore();

const selected = ref(null);

if (import.meta.server) await store.load();

let disconnect;
onMounted(() => {
    disconnect = store.connect();
});
onUnmounted(() => disconnect?.());
</script>

<template>
    <LoadingState
        v-if="store.loading"
        label="Загружаем студентов…"
    />
    <div
        v-else-if="store.error"
        class="panel-message"
    >
        <AppNotice kind="error">{{ store.error.message }}</AppNotice>
        <button
            class="button button-secondary"
            @click="store.reload()"
        >
            Повторить запрос
        </button>
    </div>
    <StudentTable
        v-else-if="store.items.length"
        :students="store.items"
        :is-admin="auth.isAdmin"
        :loading="store.loading"
        @delete="student => emit('delete', student)"
    />
    <div
        v-else
        class="empty-state"
    >
        <AppIcon name="users" />
        <h2>Студенты не найдены</h2>
        <p>Измените условия поиска или сбросьте фильтры.</p>
        <button
            class="button button-secondary"
            @click="store.reset()"
        >
            Сбросить фильтры
        </button>
    </div>
</template>
