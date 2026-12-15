#!/usr/bin/env python3
"""Persistent CPU neural anime TTS microservice: Silero v4 Russian -> Hu Tao RVC v2 -> MP3."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import subprocess
import tempfile
import threading
import time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from infer_rvc_python import BaseLoader
from num2words import num2words

logging.basicConfig(
    level=logging.INFO,
    format="[anime-tts] %(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("anime-tts")

PORT = int(os.environ.get("ANIME_TTS_PORT", "8095"))
HOST = os.environ.get("ANIME_TTS_HOST", "127.0.0.1")
MODEL_DIR = Path(
    os.environ.get("ANIME_TTS_MODEL_DIR", "/home/firdavs/.local/share/neko-anime-models")
)
SILERO_PATH = MODEL_DIR / "v4_ru.pt"
RVC_MODEL_PATH = MODEL_DIR / "Hutao-rvc2.pth"
RVC_INDEX_PATH = MODEL_DIR / "Hutao-rvc2.index"
RMVPE_PATH = MODEL_DIR / "rmvpe.pt"
HUBERT_PATH = MODEL_DIR / "hubert_base"

TORCH_THREADS = max(2, min(8, os.cpu_count() or 4))
torch.set_num_threads(TORCH_THREADS)

BRAND_REPLACEMENTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bbambu\s*lab\b", re.I), "бамбу лаб"),
    (re.compile(r"\bpro\s*max\b", re.I), "про макс"),
    (re.compile(r"\biphone\b", re.I), "айфон"),
    (re.compile(r"\bapple\b", re.I), "эппл"),
    (re.compile(r"\bbosch\b", re.I), "бош"),
    (re.compile(r"\bsamsung\b", re.I), "самсунг"),
    (re.compile(r"\bxiaomi\b", re.I), "сяоми"),
    (re.compile(r"\bredmi\b", re.I), "редми"),
    (re.compile(r"\brealme\b", re.I), "риалми"),
    (re.compile(r"\bhuawei\b", re.I), "хуавэй"),
    (re.compile(r"\bhonor\b", re.I), "хонор"),
    (re.compile(r"\bindesit\b", re.I), "индезит"),
    (re.compile(r"\bsony\b", re.I), "сони"),
    (re.compile(r"\blg\b", re.I), "эл джи"),
    (re.compile(r"\blada\b", re.I), "лада"),
    (re.compile(r"\bpriora\b", re.I), "приора"),
    (re.compile(r"\bqdrant\b", re.I), "кьюдрант"),
    (re.compile(r"\bvtuber\b", re.I), "витубер"),
    (re.compile(r"\brag\b", re.I), "раг"),
    (re.compile(r"\bvin\b", re.I), "вин"),
    (re.compile(r"\bid\b", re.I), "айди"),
    (re.compile(r"\bpro\b", re.I), "про"),
    (re.compile(r"\bmax\b", re.I), "макс"),
    (re.compile(r"\bmini\b", re.I), "мини"),
    (re.compile(r"\bplus\b", re.I), "плюс"),
    (re.compile(r"\bgb\b", re.I), "гигабайт"),
    (re.compile(r"\btb\b", re.I), "терабайт"),
    (re.compile(r"\busb\b", re.I), "ю эс би"),
    (re.compile(r"\bssd\b", re.I), "эс эс дэ"),
    (re.compile(r"\brgb\b", re.I), "эр гэ бэ"),
    (re.compile(r"\bул\.", re.I), "улица "),
    (re.compile(r"\bд\.", re.I), "дом "),
    (re.compile(r"\bкв\.", re.I), "квартира "),
    (re.compile(r"\bтел\.", re.I), "телефон "),
    (re.compile(r"\bтыс\.?", re.I), "тысяч "),
    (re.compile(r"\bруб\.?", re.I), "рублей "),
    (re.compile(r"\bгб\b", re.I), "гигабайт"),
    (re.compile(r"\bкм\b", re.I), "километров"),
    (re.compile(r"\bакб\b", re.I), "аккумулятор"),
    (re.compile(r"\bптс\b", re.I), "пэ тэ эс"),
]

LATIN_DIGRAPHS: list[tuple[str, str]] = [
    ("shch", "щ"),
    ("sch", "щ"),
    ("yo", "ё"),
    ("zh", "ж"),
    ("kh", "х"),
    ("ts", "ц"),
    ("ch", "ч"),
    ("sh", "ш"),
    ("yu", "ю"),
    ("ya", "я"),
    ("ph", "ф"),
    ("th", "с"),
    ("oo", "у"),
    ("ee", "и"),
    ("ea", "и"),
    ("qu", "кв"),
    ("ck", "к"),
]

LATIN_SINGLE = {
    "a": "а",
    "b": "б",
    "c": "к",
    "d": "д",
    "e": "е",
    "f": "ф",
    "g": "г",
    "h": "х",
    "i": "и",
    "j": "дж",
    "k": "к",
    "l": "л",
    "m": "м",
    "n": "н",
    "o": "о",
    "p": "п",
    "q": "к",
    "r": "р",
    "s": "с",
    "t": "т",
    "u": "у",
    "v": "в",
    "w": "в",
    "x": "кс",
    "y": "и",
    "z": "з",
}


def safe_num_to_ru(val: int) -> str:
    try:
        return num2words(val, lang="ru")
    except Exception:
        return " ".join(num2words(int(ch), lang="ru") for ch in str(abs(val)))


def transliterate_latin(word: str) -> str:
    s = word.lower()
    for src, dst in LATIN_DIGRAPHS:
        s = s.replace(src, dst)
    out = []
    for ch in s:
        out.append(LATIN_SINGLE.get(ch, ch))
    return "".join(out)


def speak_phone_like(match: re.Match[str]) -> str:
    digits = re.sub(r"\D", "", match.group(0))
    if len(digits) < 7:
        return match.group(0)
    if len(digits) == 11 and digits[0] in {"7", "8"}:
        groups = [digits[0], digits[1:4], digits[4:7], digits[7:9], digits[9:11]]
    else:
        groups = [digits[i : i + 3] for i in range(0, len(digits), 3)]
    return ", ".join(safe_num_to_ru(int(g)) for g in groups if g)


def prepare_russian_for_silero(text: str) -> str:
    s = str(text or "").strip()
    s = re.sub(r"https?://\S+", " ссылка ", s, flags=re.I)
    s = s.replace("…", "...").replace("—", ", ").replace("–", ", ")
    s = re.sub(r"\[(?:ID|id)\s*:?\s*(\d+)\]", lambda m: f"объявление номер {safe_num_to_ru(int(m.group(1)))},", s)
    s = re.sub(r"\bобъявление\s+номер\s+(\d+)", lambda m: f"объявление номер {safe_num_to_ru(int(m.group(1)))}", s, flags=re.I)

    # Prices like 30.000р / 25 000 ₽ / 18к
    s = re.sub(
        r"(\d{1,3}(?:[.\s]\d{3})+|\d+)\s*(?:₽|рублей|руб\.?|р\.?)(?![а-яё])",
        lambda m: f"{safe_num_to_ru(int(re.sub(r'[.\\s]', '', m.group(1))))} рублей",
        s,
        flags=re.I,
    )
    s = re.sub(r"(\d+)\s*к(?![а-яёa-z])", lambda m: f"{safe_num_to_ru(int(m.group(1)))} тысяч", s, flags=re.I)
    s = re.sub(r"(\d+)\s*%", lambda m: f"{safe_num_to_ru(int(m.group(1)))} процентов", s)

    # Dates DD.MM.YYYY or DD.MM.YY
    s = re.sub(
        r"\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b",
        lambda m: f"{safe_num_to_ru(int(m.group(1)))} {safe_num_to_ru(int(m.group(2)))} {safe_num_to_ru(int(m.group(3)))}",
        s,
    )

    # Phone numbers (10-11 digits, optionally spaced/dashed)
    s = re.sub(r"\+?\d[\d\s\-()]{8,}\d", speak_phone_like, s)

    # Grouped numbers like 299 000 or 175.000
    s = re.sub(
        r"\b\d{1,3}(?:[.\s]\d{3})+\b",
        lambda m: safe_num_to_ru(int(re.sub(r"[.\s]", "", m.group(0)))),
        s,
    )

    # Brand and domain tokens
    for pattern, repl in BRAND_REPLACEMENTS:
        s = pattern.sub(repl, s)

    # Remaining digits
    s = re.sub(r"\d+", lambda m: safe_num_to_ru(int(m.group(0))) if len(m.group(0)) <= 6 else speak_phone_like(m), s)

    # Remaining Latin words -> phonetic Russian
    s = re.sub(r"[A-Za-z]+", lambda m: transliterate_latin(m.group(0)), s)

    # Expressive pauses for anime cues
    s = s.replace("~", "!").replace("...", ", ")
    s = re.sub(r"[^а-яА-ЯёЁ\s.,!?:;\-+]", " ", s)
    s = re.sub(r"([!?.,])\1+", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def split_silero_chunks(text: str, max_chars: int = 210) -> list[str]:
    if not text:
        return []
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+", text) if p.strip()]
    chunks: list[str] = []
    for part in parts:
        if len(part) <= max_chars:
            chunks.append(part)
            continue
        words = part.split(" ")
        cur = ""
        for w in words:
            if not cur:
                cur = w
            elif len(cur) + 1 + len(w) <= max_chars:
                cur += " " + w
            else:
                chunks.append(cur)
                cur = w
        if cur:
            chunks.append(cur)
    valid = [c for c in chunks if re.search(r"[а-яА-ЯёЁ]", c)]
    return valid


class AnimeTtsEngine:
    def __init__(self) -> None:
        log.info("Loading Silero v4 Russian model from %s ...", SILERO_PATH)
        importer = torch.package.PackageImporter(str(SILERO_PATH))
        self.silero = importer.load_pickle("tts_models", "model")
        self.silero.to(torch.device("cpu"))

        log.info("Loading Hu Tao RVC v2 + HuBERT + RMVPE on CPU (threads=%d) ...", TORCH_THREADS)
        self.rvc = BaseLoader(
            only_cpu=True,
            hubert_path=str(HUBERT_PATH),
            rmvpe_path=str(RMVPE_PATH),
            preload_models=True,
        )
        self.apply_rvc_mood("idle")
        self.lock = threading.Lock()
        self.cache: OrderedDict[str, bytes] = OrderedDict()
        self.max_cache = 32
        log.info("Anime TTS Engine ready!")

    def apply_rvc_mood(self, mood: str) -> None:
        # Silero 'baya' (~210 Hz female) + slight upward pitch_lvl (+4..+5) maps cleanly to anime soprano timbre.
        pitch_by_mood = {
            "answered": 5,
            "not_found": 3,
            "partial": 4,
            "thinking": 4,
            "idle": 4,
        }
        pitch_lvl = pitch_by_mood.get(mood, 4)
        self.rvc.apply_conf(
            tag="hutao",
            file_model=str(RVC_MODEL_PATH),
            pitch_algo="rmvpe+",
            pitch_lvl=pitch_lvl,
            file_index=str(RVC_INDEX_PATH),
            index_influence=0.72,
            respiration_median_filtering=3,
            envelope_ratio=0.25,
            consonant_breath_protection=0.33,
        )

    def synthesize_mp3(self, raw_text: str, mood: str = "idle") -> tuple[bytes, str]:
        normalized = prepare_russian_for_silero(raw_text)
        if not normalized:
            raise ValueError("Empty Russian text after normalization")
        clean_mood = mood if mood in {"idle", "thinking", "answered", "partial", "not_found"} else "idle"
        cache_key = hashlib.sha256(f"{clean_mood}:{normalized}".encode("utf-8")).hexdigest()

        with self.lock:
            if cache_key in self.cache:
                self.cache.move_to_end(cache_key)
                return self.cache[cache_key], normalized

        chunks = split_silero_chunks(normalized, max_chars=210)
        if not chunks:
            raise ValueError("No speakable Russian phrases")

        t0 = time.monotonic()
        with self.lock:
            self.apply_rvc_mood(clean_mood)
            sr = 48000
            gap = torch.zeros(int(sr * 0.09), dtype=torch.float32)
            audio_parts: list[torch.Tensor] = []
            for idx, chunk in enumerate(chunks):
                wav = self.silero.apply_tts(
                    text=chunk,
                    speaker="baya",
                    sample_rate=sr,
                    put_accent=True,
                    put_yo=True,
                )
                audio_parts.append(wav.float().cpu())
                if idx + 1 < len(chunks):
                    audio_parts.append(gap)
            combined = torch.cat(audio_parts).numpy().astype(np.float32)

            with tempfile.TemporaryDirectory(prefix="neko-rvc-") as tmp_dir:
                in_wav = os.path.join(tmp_dir, "silero.wav")
                sf.write(in_wav, combined, sr)
                rvc_out = self.rvc(in_wav, "hutao", overwrite=True)
                out_wav = rvc_out[0] if isinstance(rvc_out, (list, tuple)) else rvc_out
                if not out_wav or not os.path.exists(out_wav):
                    raise RuntimeError(f"RVC failed to produce output WAV: {rvc_out}")

                out_mp3 = os.path.join(tmp_dir, "hutao.mp3")
                proc = subprocess.run(
                    [
                        "ffmpeg",
                        "-y",
                        "-loglevel",
                        "error",
                        "-i",
                        out_wav,
                        "-af",
                        "highpass=f=90,treble=g=2.5:f=5500,loudnorm=I=-16:TP=-1.5:LRA=9",
                        "-codec:a",
                        "libmp3lame",
                        "-b:a",
                        "128k",
                        out_mp3,
                    ],
                    capture_output=True,
                    check=False,
                    timeout=30,
                )
                if proc.returncode != 0 or not os.path.exists(out_mp3):
                    raise RuntimeError(f"ffmpeg failed: {proc.stderr.decode('utf-8', 'ignore')}")
                mp3_bytes = Path(out_mp3).read_bytes()

            self.cache[cache_key] = mp3_bytes
            if len(self.cache) > self.max_cache:
                self.cache.popitem(last=False)

        dt = time.monotonic() - t0
        log.info("Synthesized %d chars (%s) in %.2fs -> %d bytes MP3", len(normalized), clean_mood, dt, len(mp3_bytes))
        return mp3_bytes, normalized


ENGINE: AnimeTtsEngine | None = None


class AnimeTtsHandler(BaseHTTPRequestHandler):
    server_version = "NekoAnimeTTS/1.0"

    def log_message(self, format: str, *args: object) -> None:
        log.info("%s - %s", self.address_string(), format % args)

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path.split("?", 1)[0] == "/health":
            self._send_json(
                200,
                {
                    "status": "ok",
                    "engine": "silero-rvc-hutao",
                    "ready": ENGINE is not None,
                    "threads": TORCH_THREADS,
                },
            )
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if self.path.split("?", 1)[0] != "/synthesize":
            self._send_json(404, {"error": "Not found"})
            return
        if ENGINE is None:
            self._send_json(503, {"error": "Engine warming up"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length"})
            return
        if length <= 0 or length > 65536:
            self._send_json(422, {"error": "Payload must be 1..65536 bytes"})
            return

        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid JSON"})
            return

        text = body.get("text") if isinstance(body, dict) else None
        mood = body.get("mood") if isinstance(body, dict) else "idle"
        if not isinstance(text, str) or not text.strip():
            self._send_json(422, {"error": "Missing text"})
            return

        try:
            mp3_bytes, normalized = ENGINE.synthesize_mp3(text, mood=mood if isinstance(mood, str) else "idle")
        except ValueError as exc:
            self._send_json(422, {"error": str(exc)})
            return
        except Exception as exc:
            log.exception("Synthesis error")
            self._send_json(500, {"error": str(exc)})
            return

        self.send_response(200)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Content-Length", str(len(mp3_bytes)))
        self.send_header("X-TTS-Engine", "silero-rvc-hutao")
        self.send_header("X-TTS-Normalized-Length", str(len(normalized)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(mp3_bytes)


def main() -> None:
    global ENGINE
    ENGINE = AnimeTtsEngine()
    # Pre-warm greeting + Hu Tao RVC pipeline before opening port / traffic
    try:
        ENGINE.synthesize_mp3(
            "Х-хмф! Не думай, что я рада тебя видеть, бака! Я просто проверяю объявления в Вязьме, ня! Ну, спрашивай уже быстрее!",
            mood="idle",
        )
    except Exception:
        log.exception("Warmup failed (non-fatal)")

    server = ThreadingHTTPServer((HOST, PORT), AnimeTtsHandler)
    log.info("Listening on http://%s:%d", HOST, PORT)
    server.serve_forever()


if __name__ == "__main__":
    main()
