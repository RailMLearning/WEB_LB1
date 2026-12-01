import { onScopeDispose, reactive, ref, watch } from "vue";
import { defineStore } from "pinia";
import { createStudentsApi } from "../services/students.js";
import { createStudentSearch } from "../services/studentSearch.js";
import { watchStudentUpdates } from "../services/studentUpdates.js";
import { useAuthStore } from "./auth.js";
import { useRealtimeStore } from "./realtime.js";

const cacheTtl = 30_000;
const cacheSize = 20;

export function defaultQuery() {
    return {
        q: "",
        isu: "",
        fio: "",
        grid: "",
        dnum: "",
        rnum: "",
        expdate: "",
        foreigner: "",
        notes: "",
        sort: "isu",
        order: "asc",
        page: 0,
        size: 20
    };
}

export const useStudentsStore = defineStore("students", () => {
    const api = createStudentsApi(useAuthStore().request);
    const realtime = useRealtimeStore();
    const query = reactive(defaultQuery());
    const items = ref([]);
    const total = ref(0);
    const loading = ref(true);
    const error = ref(null);
    // Страницы списка по условиям запроса. Кеш входит в состояние Pinia, поэтому список,
    // загруженный при SSR, приходит в браузер вместе со страницей и заново не запрашивается.
    const cache = ref({});
    let revision = 0;
    const search = createStudentSearch(cachedList, { ...query });

    watch(query, value => {
        loading.value = true;
        search.setQuery(value);
    });
    onScopeDispose(() => search.destroy());

    function cached(value) {
        const entry = cache.value[JSON.stringify(value)];
        return entry && Date.now() - entry.at < cacheTtl ? entry : null;
    }

    async function cachedList(value, signal) {
        const hit = cached(value);
        if (hit) return hit;
        const startedAt = revision;
        const result = await api.listStudents(value, signal);
        if (startedAt === revision && !signal?.aborted) {
            const keys = Object.keys(cache.value);
            if (keys.length >= cacheSize) delete cache.value[keys[0]];
            cache.value[JSON.stringify(value)] = { ...result, at: Date.now() };
        }
        return result;
    }

    // Ошибка хранится простым объектом: состояние Pinia сериализуется в HTML страницы.
    function plain(reason) {
        return reason && { status: reason.status, message: reason.message };
    }

    // Загрузка текущей страницы списка на сервере при SSR.
    async function load() {
        try {
            const result = await cachedList({ ...query });
            items.value = result.items;
            total.value = result.total;
            error.value = null;
        } catch (reason) {
            error.value = plain(reason);
        }
        loading.value = false;
    }

    function connect() {
        if (!cached(query)) loading.value = true;
        const subscription = search.results$.subscribe(state => {
            if (JSON.stringify(state.query) !== JSON.stringify(query)) return;
            loading.value = state.loading;
            error.value = plain(state.error);
            if (state.items) {
                items.value = state.items;
                total.value = state.total;
                const lastPage = Math.max(0, Math.ceil(state.total / query.size) - 1);
                if (query.page > lastPage) query.page = lastPage;
            }
        });
        const stopUpdates = watchStudentUpdates(
            reload,
            () => !loading.value && !error.value,
            () => realtime.status === "online"
        );
        return () => {
            stopUpdates();
            subscription.unsubscribe();
        };
    }

    function clearListCache() {
        revision += 1;
        cache.value = {};
    }

    // Запись изменилась: сохранённые страницы списка и карточки больше не верны.
    function invalidate() {
        clearListCache();
        expireCachedData("student:");
    }

    function refreshList() {
        clearListCache();
        search.reload();
    }

    // changed = true после изменения записи. Иначе это сверка с сервером, и заново
    // запрашивается только текущая страница списка.
    function reload(changed = false) {
        if (changed === true) invalidate();
        else delete cache.value[JSON.stringify(query)];
        search.reload();
    }

    async function saveStudent(student, originalIsu) {
        const saved = await api.saveStudent(student, originalIsu);
        invalidate();
        return saved;
    }

    async function deleteStudent(isu) {
        await api.deleteStudent(isu);
        invalidate();
    }

    function setFilters(patch) {
        Object.assign(query, patch, { page: 0 });
    }

    function reset() {
        const unchanged = JSON.stringify(query) === JSON.stringify(defaultQuery());
        Object.assign(query, defaultQuery());
        items.value = [];
        total.value = 0;
        error.value = null;
        invalidate();
        if (unchanged) search.reload();
    }

    return {
        query,
        items,
        total,
        loading,
        error,
        cache,
        load,
        connect,
        setFilters,
        reset,
        reload,
        refreshList,
        getStudent: api.getStudent,
        saveStudent,
        deleteStudent
    };
});
