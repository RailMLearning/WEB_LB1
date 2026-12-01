import { TextDecoder } from "node:util";

export const columns = ["isu", "fio", "grid", "dnum", "rnum", "expdate", "foreigner", "notes"];
export const maxCsvBytes = 1024 * 1024;
const maxRows = 1000;

export class CsvError extends Error {}

export function parseCsv(bytes) {
    let text;
    try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        throw new CsvError("Файл должен быть в кодировке UTF-8.");
    }
    if (text.includes("\0")) throw new CsvError("CSV содержит нулевой байт.");

    const records = [];
    let fields = [];
    let field = "";
    let state = "start";
    let line = 1;
    let row = 1;

    function finishField() {
        fields.push(field);
        field = "";
        state = "start";
        if (fields.length > columns.length)
            throw new CsvError(`Строка ${row}: слишком много столбцов.`);
    }

    function finishRecord() {
        const blank = state === "start" && fields.length === 0;
        finishField();
        if (!blank) records.push({ row, fields });
        if (records.length > maxRows + 1)
            throw new CsvError(`Допустимо не более ${maxRows} записей в одном файле.`);
        fields = [];
    }

    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        const newline = char === "\n" || char === "\r";
        const crlf = char === "\r" && text[index + 1] === "\n";
        if (state === "quoted") {
            if (char === '"') state = "closed";
            else {
                field += crlf ? "\r\n" : char;
                if (newline) line += 1;
                if (crlf) index += 1;
            }
        } else if (char === '"') {
            if (state === "closed") field += '"';
            else if (state !== "start") throw new CsvError(`Строка ${row}: лишняя кавычка.`);
            state = "quoted";
        } else if (char === ",") {
            finishField();
        } else if (newline) {
            finishRecord();
            row = ++line;
            if (crlf) index += 1;
        } else {
            if (state === "closed") throw new CsvError(`Строка ${row}: ожидается разделитель.`);
            state = "plain";
            field += char;
        }
    }

    if (state === "quoted") throw new CsvError(`Строка ${row}: кавычка не закрыта.`);
    if (fields.length || state !== "start") finishRecord();

    const header = records.shift()?.fields;
    if (header?.length !== columns.length || !columns.every(name => header.includes(name)))
        throw new CsvError(`Ожидаются столбцы ${columns.join(", ")}.`);
    return records.map(({ row, fields }) => {
        if (fields.length !== header.length)
            throw new CsvError(`Строка ${row}: ожидается ${header.length} столбцов.`);
        return { row, student: Object.fromEntries(header.map((name, index) => [name, fields[index]])) };
    });
}

function escapeField(value) {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function* writeCsv(students) {
    yield `${columns.join(",")}\r\n`;
    for (const student of students) {
        yield `${columns.map(name => escapeField(student[name])).join(",")}\r\n`;
    }
}
