<script setup>
import { formatDate } from "../services/validation.js";
import AppIcon from "./AppIcon.vue";
defineProps({ students: Array, isAdmin: Boolean, loading: Boolean });
defineEmits(["delete"]);
</script>

<template>
    <div class="table-scroll">
        <table
            class="student-table registry-table"
            :aria-busy="loading"
        >
            <caption class="sr-only">
                Студенты общежития
            </caption>
            <thead>
                <tr>
                    <th scope="col">Студент</th>
                    <th scope="col">Группа</th>
                    <th scope="col">Общежитие / комната</th>
                    <th scope="col">Дата заселения</th>
                    <th scope="col">Иностранец</th>
                    <th scope="col"><span class="sr-only">Действия</span></th>
                </tr>
            </thead>
            <tbody>
                <tr
                    v-for="student in students"
                    :key="student.isu"
                    :data-isu="student.isu"
                >
                    <td>
                        <NuxtLink
                            :to="`/students/${student.isu}`"
                            class="student-name"
                        >
                            {{ student.fio }} </NuxtLink
                        ><span class="student-id">ИСУ {{ student.isu }}</span>
                    </td>
                    <td data-label="Группа">{{ student.grid }}</td>
                    <td data-label="Общежитие / комната">
                        <span class="room-number">{{ student.dnum }} / {{ student.rnum }}</span>
                    </td>
                    <td data-label="Дата заселения">{{ formatDate(student.expdate) }}</td>
                    <td data-label="Иностранец">
                        <span :class="['foreign-label', { foreign: student.foreigner }]">
                            {{ student.foreigner ? "Да" : "Нет" }}
                        </span>
                    </td>
                    <td>
                        <div
                            v-if="isAdmin"
                            class="row-actions"
                        >
                            <NuxtLink
                                :to="`/students/${student.isu}/edit`"
                                class="icon-button"
                                :aria-label="`Изменить: ${student.fio}`"
                                ><AppIcon name="edit"
                            /></NuxtLink>
                            <button
                                class="icon-button danger-text"
                                :disabled="loading"
                                :aria-label="`Удалить: ${student.fio}`"
                                @click="$emit('delete', student)"
                            >
                                <AppIcon name="trash" />
                            </button>
                        </div>
                        <NuxtLink
                            v-else
                            :to="`/students/${student.isu}`"
                            class="icon-button"
                            :aria-label="`Подробнее: ${student.fio}`"
                        >
                            <AppIcon name="arrow" />
                        </NuxtLink>
                    </td>
                </tr>
            </tbody>
        </table>
    </div>
</template>
