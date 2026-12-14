import { randomUUID } from "node:crypto";

export function createRagQueue({ runJob, onUpdate, historyLimit = 20, maxPending = 2 }) {
    const jobs = new Map();
    const pendingQueue = [];
    let latestJobId = null;
    let running = false;

    function snapshot(job) {
        return {
            jobId: job.jobId,
            status: job.status,
            stage: job.stage,
            stageLabel: job.stageLabel,
            processed: job.processed,
            total: job.total,
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
            startedAt: job.startedAt,
            finishedAt: job.finishedAt,
            actor: job.actor,
            sourceLabel: job.sourceLabel,
            stats: job.stats,
            error: job.error
        };
    }

    function emit(job) {
        const copy = snapshot(job);
        onUpdate?.(copy);
        return copy;
    }

    function enqueue(input, { actor = "admin", sourceLabel = "export.json" } = {}) {
        if (pendingQueue.length >= maxPending) {
            const error = new Error("Очередь индексации переполнена. Дождитесь завершения текущей задачи.");
            error.status = 409;
            throw error;
        }

        const now = new Date().toISOString();
        const job = {
            jobId: randomUUID(),
            status: "queued",
            stage: "queued",
            stageLabel: "Задача поставлена в очередь",
            processed: 0,
            total: 0,
            createdAt: now,
            updatedAt: now,
            startedAt: null,
            finishedAt: null,
            actor,
            sourceLabel,
            stats: null,
            error: null
        };
        if (jobs.size >= historyLimit) {
            const oldestKey = jobs.keys().next().value;
            if (oldestKey) jobs.delete(oldestKey);
        }
        jobs.set(job.jobId, job);
        latestJobId = job.jobId;
        pendingQueue.push({ job, input });
        const snap = emit(job);
        void processLoop();
        return snap;
    }

    async function processLoop() {
        if (running) return;
        running = true;
        try {
            while (pendingQueue.length > 0) {
                const { job, input } = pendingQueue.shift();
                job.status = "running";
                job.startedAt = new Date().toISOString();
                job.updatedAt = job.startedAt;
                emit(job);

                const updateProgress = patch => {
                    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
                    emit(job);
                };

                try {
                    const stats = await runJob(input, updateProgress);
                    job.status = "done";
                    job.stage = "done";
                    job.stageLabel = "Индексация завершена";
                    job.stats = stats ?? job.stats;
                    job.finishedAt = new Date().toISOString();
                    job.updatedAt = job.finishedAt;
                    emit(job);
                } catch (error) {
                    job.status = "failed";
                    job.stage = "failed";
                    job.stageLabel = "Ошибка индексации";
                    job.error = error?.message || "Неизвестная ошибка индексации.";
                    job.finishedAt = new Date().toISOString();
                    job.updatedAt = job.finishedAt;
                    emit(job);
                }
            }
        } finally {
            running = false;
        }
    }

    function get(jobId) {
        const job = jobs.get(jobId);
        return job ? snapshot(job) : null;
    }

    function latest() {
        return latestJobId ? get(latestJobId) : null;
    }

    return { enqueue, get, latest };
}
