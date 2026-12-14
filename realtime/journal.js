import { open } from "node:fs/promises";

export async function openJournal(path) {
    const file = await open(path, "a+", 0o600);
    const offsets = [];
    const ids = new Set();
    let offset = 0;
    let recover = false;

    try {
        const { size } = await file.stat();
        const chunk = Buffer.allocUnsafe(64 * 1024);
        let pos = 0;
        let carry = Buffer.alloc(0);
        let corrupt = false;

        while (pos < size && !corrupt) {
            const { bytesRead } = await file.read(chunk, 0, chunk.length, pos);
            if (!bytesRead) break;
            pos += bytesRead;
            const buf = carry.length ? Buffer.concat([carry, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead);
            let start = 0;
            while (start < buf.length) {
                const nl = buf.indexOf(0x0a, start);
                if (nl === -1) break;
                const lineEnd = nl > start && buf[nl - 1] === 0x0d ? nl - 1 : nl;
                const rawLength = nl - start + 1;
                try {
                    const parsed = JSON.parse(buf.subarray(start, lineEnd).toString("utf8"));
                    if (!parsed || typeof parsed.id !== "string") {
                        corrupt = true;
                        break;
                    }
                    offsets.push({ offset, length: rawLength });
                    ids.add(parsed.id);
                    offset += rawLength;
                    start = nl + 1;
                } catch {
                    corrupt = true;
                    break;
                }
            }
            carry = corrupt || start >= buf.length ? Buffer.alloc(0) : Buffer.from(buf.subarray(start));
        }

        // Перезапуск после обрыва записи или битой строки в конце файла.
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
