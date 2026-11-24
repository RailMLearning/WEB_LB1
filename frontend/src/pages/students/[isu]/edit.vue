<script setup>
import PageHeading from "../../../components/PageHeading.vue";
import StudentEditor from "../../../components/StudentEditor.vue";

definePageMeta({ adminOnly: true, title: "Редактирование" });
const props = defineProps({ student: { type: Object, required: true } });

async function saved(next) {
    // Запись изменилась: данные карточки с этим ключом запрашиваются заново.
    if (next.isu === props.student.isu) await refreshNuxtData(`student:${next.isu}`);
    await navigateTo(`/students/${next.isu}`);
}
</script>

<template>
    <PageHeading
        title="Редактирование студента"
        description="Поля со звёздочкой обязательны для заполнения."
    />
    <StudentEditor
        :student="student"
        @saved="saved"
    />
</template>
