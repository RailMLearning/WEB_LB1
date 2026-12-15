import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const target = fileURLToPath(new URL("../.env", import.meta.url));
const secret = () => randomBytes(32).toString("base64");
if (existsSync(target)) {
    const config = readFileSync(target, "utf8");
    const values = [...config.matchAll(/^[ \t]*REALTIME_SERVICE_SECRET=([^\r\n]*)/gm)];
    const value = values.at(-1)?.[1]?.trim();
    if (value) {
        console.log(".env already exists; unchanged.");
    } else {
        appendFileSync(target, `\nREALTIME_SERVICE_SECRET=${secret()}\n`);
        console.log("REALTIME_SERVICE_SECRET added to .env.");
    }
} else {
    const lines = [
        "DB_NAME=students",
        "DB_USER=students",
        `DB_PASSWORD=${secret()}`,
        `JWT_SECRET=${secret()}`,
        `REALTIME_SERVICE_SECRET=${secret()}`,
        "JWT_ISSUER=students-lab",
        "ACCESS_TOKEN_SECONDS=900",
        "REFRESH_TOKEN_SECONDS=604800",
        "ADMIN_USERNAME=admin",
        "ADMIN_EMAIL=admin@students.local",
        `ADMIN_PASSWORD=${secret()}`,
        "API_PORT=8000",
        "FRONTEND_PORT=8080",
        "DEV_API_TARGET=http://127.0.0.1:8000",
        "QDRANT_URL=http://127.0.0.1:6333",
        "QDRANT_COLLECTION=vyazma_baraholka",
        "OLLAMA_URL=http://127.0.0.1:11434",
        "RAG_EMBED_PROVIDER=ollama",
        "RAG_LLM_PROVIDER=ollama",
        "RAG_EMBED_MODEL=bge-m3",
        "RAG_LLM_MODEL=qwen2.5:7b",
        "RAG_VISION_MODEL=qwen2.5vl:3b",
        "RAG_EXPORT_PATH=./rag-data/vyazma_baraholka.json"
    ];
    writeFileSync(target, lines.join("\n") + "\n", { flag: "wx", mode: 0o600 });
    console.log(
        ".env created. Administrator credentials are in ADMIN_USERNAME and ADMIN_PASSWORD."
    );
}
