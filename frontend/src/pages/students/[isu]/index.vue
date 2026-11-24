<script setup>
import { computed } from "vue";
import { formatDate } from "../../../services/validation.js";
import { useAuthStore } from "../../../stores/auth.js";
import PageHeading from "../../../components/PageHeading.vue";
import AppIcon from "../../../components/AppIcon.vue";

const props = defineProps({ student: { type: Object, required: true } });
const auth = useAuthStore();
useHead({ title: () => props.student.fio });
const fields = computed(() => [
    ["Номер ИСУ", props.student.isu],
    ["ФИО", props.student.fio],
    ["Группа", props.student.grid],
    ["Общежитие", props.student.dnum],
    ["Комната", props.student.rnum],
    ["Дата заселения", formatDate(props.student.expdate)],
    ["Иностранец", props.student.foreigner ? "Да" : "Нет"]
]);
</script>

<template>
    <PageHeading
        :title="student.fio"
        :description="`ИСУ ${student.isu}`"
    >
        <NuxtLink
            v-if="auth.isAdmin"
            :to="`/students/${student.isu}/edit`"
            class="button button-primary"
            ><AppIcon name="edit" /> Изменить</NuxtLink
        >
    </PageHeading>
    <section class="content-panel details-panel">
        <h2>Информация о студенте</h2>
        <dl class="details-grid">
            <div
                v-for="[label, value] in fields"
                :key="label"
            >
                <dt>{{ label }}</dt>
                <dd>{{ value }}</dd>
            </div>
        </dl>
        <div class="notes-block">
            <h3>Заметки</h3>
            <p>{{ student.notes || "Нет заметок." }}</p>
        </div>
    </section>
</template>
