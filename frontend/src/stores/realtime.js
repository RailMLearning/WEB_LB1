import { ref, shallowRef } from "vue";
import { defineStore } from "pinia";
import { ApiError } from "../services/api.js";

export const useRealtimeStore = defineStore("realtime", () => {
    const status = ref("idle");
    const event = shallowRef(null);
    const events = ref([]);
    const ragJob = shallowRef(null);
    const csvJob = shallowRef(null);
    const generation = ref(0);
    let connection;
    function setConnection(value) {
        connection = value;
    }
    function pushEvent(value) {
        events.value = [value, ...events.value].slice(0, 5);
    }
    function clearEvents() {
        events.value = [];
        event.value = null;
    }
    async function request(...args) {
        if (!connection) throw new ApiError(0, "Сервис реального времени ещё подключается.");
        return connection.request(...args);
    }
    return {
        status,
        event,
        events,
        ragJob,
        csvJob,
        generation,
        setConnection,
        pushEvent,
        clearEvents,
        request
    };
});
