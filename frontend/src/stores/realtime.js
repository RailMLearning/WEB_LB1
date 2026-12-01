import { ref, shallowRef } from "vue";
import { defineStore } from "pinia";
import { ApiError } from "../services/api.js";

export const useRealtimeStore = defineStore("realtime", () => {
    const status = ref("idle");
    const event = shallowRef(null);
    const generation = ref(0);
    let connection;
    function setConnection(value) {
        connection = value;
    }
    async function request(...args) {
        if (!connection) throw new ApiError(0, "Сервис реального времени ещё подключается.");
        return connection.request(...args);
    }
    return { status, event, generation, setConnection, request };
});
