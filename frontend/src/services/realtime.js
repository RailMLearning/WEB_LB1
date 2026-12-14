import { ApiError } from "./api.js";

export const studentActions = {
    "student.created": "Создание",
    "student.updated": "Изменение",
    "student.deleted": "Удаление"
};

export function connectStudentEvents(requestTicket, { status, change, ready, ragProgress, csvProgress }) {
    let active = true;
    let socket;
    let retry;
    let attempts = 0;
    let sequence = 0;
    const controller = new AbortController();
    const pending = new Map();
    const broken = () => new ApiError(0, "Связь с сервисом реального времени прервана.");

    function rejectPending() {
        for (const command of pending.values()) command.reject(broken());
    }

    function reconnect() {
        if (!active) return;
        status("offline");
        const baseDelay = Math.min(15_000, 500 * 2 ** attempts);
        const delay = Math.round(baseDelay * (0.75 + Math.random() * 0.5));
        attempts += 1;
        retry = setTimeout(connect, delay);
    }

    async function connect() {
        status("connecting");
        try {
            const { data } = await requestTicket("/realtime/ticket", { method: "POST", signal: controller.signal });
            if (!active) return;
            const url = new URL("/api/realtime/socket", window.location.href);
            url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
            socket = new WebSocket(url, ["students.v1", data.ticket]);
            socket.addEventListener("open", () => {
                if (!active) return;
                attempts = 0;
                status("online");
                ready();
            });
            socket.addEventListener("message", ({ data }) => {
                if (!active) return;
                try {
                    const message = JSON.parse(data);
                    if (message.type === "rag.index.progress") {
                        ragProgress?.(message);
                        return;
                    }
                    if (message.type === "csv.import.progress") {
                        csvProgress?.(message);
                        return;
                    }
                    if (Object.hasOwn(studentActions, message.type) && message.student?.isu) {
                        change(message);
                        return;
                    }
                    const command = pending.get(message.id);
                    if (!command) return;
                    if (typeof message.chunk === "string") command.chunk(message.chunk);
                    else if (message.error) {
                        command.reject(new ApiError(message.error.status, message.error.message));
                        if (message.error.status === 401 || message.error.status === 403) socket.close(4401);
                    } else command.resolve(message.data);
                } catch {
                    socket.close();
                }
            });
            socket.addEventListener("close", () => {
                reconnect();
                rejectPending();
            });
        } catch (error) {
            if (error?.status === 403) {
                status("forbidden");
                return;
            }
            reconnect();
        }
    }

    async function request(type, params = {}, { signal, onChunk } = {}) {
        if (socket?.readyState !== WebSocket.OPEN) throw broken();
        signal?.throwIfAborted();
        const id = ++sequence;
        return new Promise((resolve, reject) => {
            let timer;
            const rejectCommand = error => finish(reject, error);
            const abort = () => rejectCommand(signal.reason);
            function finish(settle, value) {
                pending.delete(id);
                clearTimeout(timer);
                signal?.removeEventListener("abort", abort);
                settle(value);
            }
            function resetTimeout() {
                clearTimeout(timer);
                timer = setTimeout(() => rejectCommand(new ApiError(0, "Сервис долго не отвечает.")), 30_000);
            }
            pending.set(id, {
                resolve: value => finish(resolve, value),
                reject: rejectCommand,
                chunk: value => {
                    onChunk?.(value);
                    resetTimeout();
                }
            });
            signal?.addEventListener("abort", abort, { once: true });
            resetTimeout();
            try {
                socket.send(JSON.stringify({ id, type, params }));
            } catch {
                rejectCommand(broken());
            }
        });
    }

    function disconnect() {
        active = false;
        controller.abort();
        clearTimeout(retry);
        rejectPending();
        socket?.close();
    }
    void connect();
    return { request, disconnect };
}
