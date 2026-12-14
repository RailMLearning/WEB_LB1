import { randomUUID } from "node:crypto";

export function createImports(java, { onProgress } = {}) {
    const jobs = new Map();
    let activeJobId = null;

    function emit(result) {
        onProgress?.({ type: "csv.import.progress", ...result });
    }

    function start(rows, user, authorization) {
        if (activeJobId) return null;
        const id = randomUUID();
        const job = {
            owner: user.id,
            result: {
                id,
                status: "running",
                total: rows.length,
                processed: 0,
                created: 0,
                conflicts: 0,
                rejected: 0,
                issues: []
            }
        };
        if (jobs.size >= 20) jobs.delete(jobs.keys().next().value);
        jobs.set(id, job);
        activeJobId = id;
        emit(job.result);
        void run(job.result, rows, authorization).finally(() => {
            if (activeJobId === id) activeJobId = null;
        });
        return job.result;
    }

    async function run(result, rows, authorization) {
        const seen = new Set();
        for (let idx = 0; idx < rows.length; idx += 1) {
            const { row, student } = rows[idx];
            const isu = String(student.isu ?? "").trim();
            let issue;
            try {
                if (isu && seen.has(isu)) {
                    issue = { kind: "conflict", message: "Этот ИСУ уже указан в файле." };
                } else {
                    await java("/requests", { authorization, method: "POST", json: student });
                    if (isu) seen.add(isu);
                    result.created += 1;
                }
            } catch (error) {
                if (error.status === 409) {
                    if (isu) seen.add(isu);
                    issue = { kind: "conflict", message: error.message };
                } else if (error.status === 422 || error.status === 400) {
                    issue = { kind: "validation", message: error.message };
                } else {
                    result.status = "failed";
                    result.message = error.status === 401 || error.status === 403
                        ? "Доступ к импорту истёк. Войдите снова и загрузите файл повторно."
                        : "Связь с Java API прервалась. Эту строку можно проверить в списке студентов и повторить импорт.";
                    result.issues.push({ row, isu, kind: "interrupted", message: result.message });
                    emit(result);
                    return;
                }
            }
            if (issue) {
                if (issue.kind === "conflict") result.conflicts += 1;
                else result.rejected += 1;
                result.issues.push({ row, isu, ...issue });
            }
            result.processed += 1;
            if ((idx + 1) % 5 === 0 || idx + 1 === rows.length) {
                emit(result);
            }
        }
        result.status = "done";
        emit(result);
    }

    function get(id, user) {
        const job = jobs.get(id);
        return job?.owner === user.id ? job.result : null;
    }

    function activeFor(user) {
        if (!activeJobId) return null;
        return get(activeJobId, user);
    }

    return { start, get, activeFor };
}
