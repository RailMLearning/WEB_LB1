import { notifyStudentUpdates } from "./studentUpdates.js";

// request передаётся снаружи: при SSR у каждого HTTP-запроса свой сеанс пользователя.
export function createStudentsApi(request) {
    async function listStudents(query, signal) {
        const fields = Object.entries(query).filter(([, value]) => value !== "");
        const filters = fields.filter(([key]) => !["page", "size", "sort", "order"].includes(key));
        const options =
            filters.length > 3
                ? { method: "QUERY", json: Object.fromEntries(fields), signal }
                : { signal };
        const path = filters.length > 3 ? "/requests" : `/requests?${new URLSearchParams(fields)}`;
        const { data, headers } = await request(path, options);
        if (!Array.isArray(data)) throw new Error("Сервер вернул список в неверном формате.");
        return { items: data, total: Number(headers.get("X-Total-Count") || data.length) };
    }

    async function getStudent(isu, signal) {
        const { data } = await request(`/requests/${encodeURIComponent(isu)}`, { signal });
        return data;
    }

    async function saveStudent(student, originalIsu = null) {
        const path =
            originalIsu === null ? "/requests" : `/requests/${encodeURIComponent(originalIsu)}`;
        const { data } = await request(path, {
            method: originalIsu === null ? "POST" : "PATCH",
            json: student
        });
        notifyStudentUpdates();
        return data;
    }

    async function deleteStudent(isu) {
        const result = await request(`/requests/${encodeURIComponent(isu)}`, {
            method: "DELETE"
        });
        notifyStudentUpdates();
        return result;
    }

    return { listStudents, getStudent, saveStudent, deleteStudent };
}
