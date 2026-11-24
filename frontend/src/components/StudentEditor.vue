<script setup>
import { onUnmounted, ref } from "vue";
import { useStudentsStore } from "../stores/students.js";
import { fieldErrors } from "../services/validation.js";
import StudentForm from "./StudentForm.vue";
import AppNotice from "./AppNotice.vue";

// Без student форма создаёт запись, со student изменяет существующую.
const props = defineProps({ student: Object });
const emit = defineEmits(["saved"]);
const store = useStudentsStore();
const busy = ref(false);
const saveError = ref("");
const errors = ref({});
let active = true;
onUnmounted(() => {
    active = false;
});

async function save(data) {
    if (busy.value) return;
    busy.value = true;
    saveError.value = "";
    errors.value = {};
    try {
        const saved = await store.saveStudent(data, props.student ? props.student.isu : null);
        if (active) emit("saved", saved);
    } catch (error) {
        if (active) {
            saveError.value = error.message;
            errors.value = fieldErrors(error);
            if (error.status === 409 && !errors.value.isu) errors.value.isu = error.message;
        }
        // После успеха форма остаётся заблокированной до перехода на карточку.
        busy.value = false;
    }
}
</script>

<template>
    <section class="content-panel form-panel">
        <AppNotice
            v-if="saveError"
            kind="error"
            >{{ saveError }}</AppNotice
        >
        <StudentForm
            :initial="student"
            :busy="busy"
            :server-errors="errors"
            @submit="save"
            @clear-error="field => delete errors[field]"
        />
    </section>
</template>
