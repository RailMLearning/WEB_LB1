import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_ANIME_TTS_URL = "http://127.0.0.1:8095/synthesize";
const DEFAULT_EDGE_TTS_BIN = "/home/firdavs/.local/share/neko-tts-venv/bin/edge-tts";
const DEFAULT_VOICE = "ru-RU-SvetlanaNeural";
const DEFAULT_PITCH = "+22Hz";
const DEFAULT_RATE = "+8%";

export function sanitizeForSpeech(text, maxLength = 700) {
    let clean = String(text || "")
        .replace(/https?:\/\/\S+/gi, "ссылка")
        .replace(/\[ID:\s*([0-9]+)\]/gi, "объявление номер $1,")
        .replace(/[•*#`~_]/g, " ")
        .replace(/(\d[\d\s]*)\s*₽/g, "$1 рублей")
        .replace(/(\d)\s*р\b\.?/gi, "$1 рублей")
        .replace(/\s+/g, " ")
        .trim();

    if (clean.length <= maxLength) return clean;
    const slice = clean.slice(0, maxLength);
    const sentenceEnd = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
    if (sentenceEnd >= Math.floor(maxLength * 0.5)) {
        return slice.slice(0, sentenceEnd + 1).trim();
    }
    const lastSpace = slice.lastIndexOf(" ");
    return (lastSpace >= Math.floor(maxLength * 0.6) ? slice.slice(0, lastSpace) : slice).trim();
}

export async function synthesizeCuteVoice(
    text,
    {
        mood = "idle",
        animeTtsUrl = process.env.ANIME_TTS_URL ?? DEFAULT_ANIME_TTS_URL,
        binPath = process.env.NEKO_TTS_BIN || DEFAULT_EDGE_TTS_BIN,
        voice = process.env.NEKO_TTS_VOICE || DEFAULT_VOICE,
        pitch = process.env.NEKO_TTS_PITCH || DEFAULT_PITCH,
        rate = process.env.NEKO_TTS_RATE || DEFAULT_RATE,
        signal
    } = {}
) {
    const spokenText = sanitizeForSpeech(text);
    if (!spokenText) {
        const error = new Error("Передайте текст для озвучки.");
        error.status = 422;
        throw error;
    }

    if (animeTtsUrl) {
        const timeoutSignal = AbortSignal.timeout(65_000);
        const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
        try {
            const response = await fetch(animeTtsUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Accept: "audio/mpeg"
                },
                body: JSON.stringify({ text: spokenText, mood }),
                signal: combinedSignal
            });
            if (response.ok) {
                const audio = Buffer.from(await response.arrayBuffer());
                if (audio.length > 0) {
                    return {
                        audio,
                        contentType: response.headers.get("content-type") || "audio/mpeg",
                        spokenText,
                        engine: response.headers.get("x-tts-engine") || "silero-rvc-hutao"
                    };
                }
            }
        } catch (error) {
            if (signal?.aborted) throw error;
            // Fallback to edge-tts only when local Silero + RVC daemon is offline.
        }
    }

    if (!binPath || !existsSync(binPath)) {
        const error = new Error("Локальный синтезатор аниме-речи недоступен.");
        error.status = 503;
        throw error;
    }

    const outPath = join(tmpdir(), `neko-tts-${randomUUID()}.mp3`);
    try {
        await execFileAsync(
            binPath,
            [
                `--voice=${voice}`,
                `--pitch=${pitch}`,
                `--rate=${rate}`,
                `--text=${spokenText}`,
                `--write-media=${outPath}`
            ],
            { timeout: 25_000, signal }
        );
        const audio = await readFile(outPath);
        if (!audio.length) {
            const error = new Error("Синтезатор речи вернул пустой аудиопоток.");
            error.status = 503;
            throw error;
        }
        return { audio, contentType: "audio/mpeg", spokenText, engine: "edge-tts" };
    } catch (error) {
        if (error?.name === "AbortError") throw error;
        if (error?.status) throw error;
        const err = new Error(`Озвучка временно недоступна: ${error?.message || "ошибка TTS"}`);
        err.status = 503;
        throw err;
    } finally {
        await rm(outPath, { force: true }).catch(() => {});
    }
}
