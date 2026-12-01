import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { createInterface } from "node:readline";

export async function openJournal(path) {
    const file = await open(path, "a+", 0o600);
    const offsets = [];
    const ids = new Set();
    let offset = 0;
    let recover = false;

    try {
        const { size } = await file.stat();
        const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
        for await (const line of lines) {
            const length = Buffer.byteLength(line) + 1;
            if (offset + length > size) break;
            const { id } = JSON.parse(line);
            offsets.push({ offset, length });
            ids.add(id);
            offset += length;
        }
        // Перезапуск после остановки посреди записи. Java повторно пришлёт неподтверждённое событие.
        if (offset !== size) {
            await file.truncate(offset);
            await file.sync();
        }
    } catch (error) {
        await file.close();
        throw error;
    }

    async function append(events) {
        const fresh = events.filter(event => !ids.has(event.id));
        if (!fresh.length) return fresh;
        const lines = fresh.map(event => JSON.stringify(event) + "\n");
        try {
            if (recover) await file.truncate(offset);
            await file.appendFile(lines.join(""), "utf8");
            await file.sync();
            recover = false;
        } catch (error) {
            recover = true;
            await file.truncate(offset);
            await file.sync();
            recover = false;
            throw error;
        }
        for (const [index, event] of fresh.entries()) {
            const length = Buffer.byteLength(lines[index]);
            offsets.push({ offset, length });
            offset += length;
            ids.add(event.id);
        }
        return fresh;
    }

    async function page(limit, before) {
        const end = Math.min(before, offsets.length);
        const start = Math.max(0, end - limit);
        if (start === end) return { items: [], next: null };
        const position = offsets[start].offset;
        const last = offsets[end - 1];
        const buffer = Buffer.alloc(last.offset + last.length - position);
        let filled = 0;
        while (filled < buffer.length) {
            const { bytesRead } = await file.read(buffer, filled, buffer.length - filled, position + filled);
            if (!bytesRead) throw new Error("Не удалось прочитать журнал событий.");
            filled += bytesRead;
        }
        const items = buffer.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
        return { items: items.reverse(), next: start || null };
    }

    return { append, page, close: () => file.close() };
}
