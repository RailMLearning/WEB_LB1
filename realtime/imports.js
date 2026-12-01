import { randomUUID } from "node:crypto";

export function createImports(java) {
    const jobs = new Map();
    let active = false;

    function start(rows, user, authorization) {
        if (active) return null;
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
        active = true;
        void run(job.result, rows, authorization).finally(() => {
            active = false;
        });
        return job.result;
    }

    async function run(result, rows, authorization) {
        const seen = new Set();
        for (const { row, student } of rows) {
            const isu = student.isu.trim();
            let issue;
            try {
                if (seen.has(isu)) {
                    issue = { kind: "conflict", message: "Этот ИСУ уже указан в файле." };
                } else {
                    seen.add(isu);
                    await java("/requests", { authorization, method: "POST", json: student });
                    result.created += 1;
                }
            } catch (error) {
                if (error.status === 409)
                    issue = { kind: "conflict", message: error.message };
                else if (error.status === 422 || error.status === 400)
                    issue = { kind: "validation", message: error.message };
                else {
                    result.status = "failed";
                    result.message = error.status === 401 || error.status === 403
                        ? "Доступ к импорту истёк. Войдите снова и загрузите файл повторно."
                        : "Связь с Java API прервалась. Эту строку можно проверить в списке студентов и повторить импорт.";
                    result.issues.push({ row, isu, kind: "interrupted", message: result.message });
                    return;
                }
            }
            if (issue) {
                if (issue.kind === "conflict") result.conflicts += 1;
                else result.rejected += 1;
                result.issues.push({ row, isu, ...issue });
            }
            result.processed += 1;
        }
        result.status = "done";
    }

    function get(id, user) {
        const job = jobs.get(id);
        return job?.owner === user.id ? job.result : null;
    }

    return { start, get };
}
