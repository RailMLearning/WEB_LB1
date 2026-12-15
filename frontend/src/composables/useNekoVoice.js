import { onUnmounted, ref } from "vue";
import { useAuthStore } from "../stores/auth.js";

const ZERO_VOWELS = { a: 0, i: 0, u: 0, e: 0, o: 0 };

function cleanBrowserText(raw) {
    return String(raw || "")
        .replace(/https?:\/\/\S+/gi, "ссылка")
        .replace(/\[ID:\s*([0-9]+)\]/gi, "объявление $1,")
        .replace(/[•*#`~_]/g, " ")
        .replace(/(\d[\d\s]*)\s*₽/g, "$1 рублей")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 650);
}

function bandEnergy(freqData, binHz, minHz, maxHz) {
    const start = Math.max(1, Math.floor(minHz / binHz));
    const end = Math.min(freqData.length - 1, Math.ceil(maxHz / binHz));
    if (end < start) return 0;
    let total = 0;
    for (let idx = start; idx <= end; idx += 1) {
        total += freqData[idx];
    }
    return total / ((end - start + 1) * 255);
}

export function useNekoVoice() {
    const auth = useAuthStore();
    const speaking = ref(false);
    const loadingAudio = ref(false);
    const mouthLevel = ref(0);
    const vowels = ref({ ...ZERO_VOWELS });
    const autoSpeak = ref(true);
    const voiceEngine = ref("silero-rvc-hutao");
    const voiceError = ref("");

    let audioCtx = null;
    let audioEl = null;
    let objectUrl = null;
    let rafId = 0;
    let speechTimer = null;
    let speechTicker = null;
    let requestController = null;
    let runToken = 0;

    function stopAnimation() {
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        clearTimeout(speechTimer);
        clearInterval(speechTicker);
        speechTimer = null;
        speechTicker = null;
        mouthLevel.value = 0;
        vowels.value = { ...ZERO_VOWELS };
    }

    function stop() {
        runToken += 1;
        requestController?.abort();
        requestController = null;
        stopAnimation();
        if (audioEl) {
            audioEl.pause();
            audioEl.src = "";
            audioEl = null;
        }
        if (objectUrl) {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
        }
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
            try {
                window.speechSynthesis.cancel();
            } catch {}
        }
        loadingAudio.value = false;
        speaking.value = false;
        mouthLevel.value = 0;
        vowels.value = { ...ZERO_VOWELS };
    }

    async function playNeuralBlob(base64, contentType, engineName, currentToken) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let idx = 0; idx < binary.length; idx += 1) bytes[idx] = binary.charCodeAt(idx);
        const blob = new Blob([bytes], { type: contentType || "audio/mpeg" });
        objectUrl = URL.createObjectURL(blob);

        const el = new Audio(objectUrl);
        audioEl = el;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        let analyser = null;
        let timeData = null;
        let freqData = null;

        if (AudioCtx) {
            try {
                if (!audioCtx || audioCtx.state === "closed") audioCtx = new AudioCtx();
                if (audioCtx.state === "suspended") await audioCtx.resume();
                const src = audioCtx.createMediaElementSource(el);
                analyser = audioCtx.createAnalyser();
                analyser.fftSize = 512;
                analyser.smoothingTimeConstant = 0.38;
                src.connect(analyser);
                analyser.connect(audioCtx.destination);
                timeData = new Uint8Array(analyser.fftSize);
                freqData = new Uint8Array(analyser.frequencyBinCount);
            } catch {
                analyser = null;
            }
        }

        const startTime = performance.now();
        const pump = () => {
            if (currentToken !== runToken || !speaking.value) {
                mouthLevel.value = 0;
                vowels.value = { ...ZERO_VOWELS };
                return;
            }
            if (analyser && timeData && freqData && audioCtx) {
                analyser.getByteTimeDomainData(timeData);
                analyser.getByteFrequencyData(freqData);
                let sum = 0;
                for (let idx = 0; idx < timeData.length; idx += 1) {
                    const centered = (timeData[idx] - 128) / 128;
                    sum += centered * centered;
                }
                const rms = Math.sqrt(sum / timeData.length);
                const level = Math.min(1, Math.max(0.05, rms * 5.6));
                mouthLevel.value = level;

                const binHz = audioCtx.sampleRate / analyser.fftSize;
                const low = bandEnergy(freqData, binHz, 260, 720);
                const mid = bandEnergy(freqData, binHz, 720, 1450);
                const highMid = bandEnergy(freqData, binHz, 1450, 2700);
                const air = bandEnergy(freqData, binHz, 2700, 4800);

                vowels.value = {
                    a: Math.min(1, level * (0.55 + mid * 0.9)),
                    o: Math.min(1, level * Math.min(1, low * 1.35) * 0.85),
                    u: Math.min(1, level * Math.max(0, low - mid * 0.35) * 0.8),
                    e: Math.min(1, level * Math.min(1, highMid * 1.45) * 0.85),
                    i: Math.min(1, level * Math.min(1, air * 1.7) * 0.8)
                };
            } else {
                const t = (performance.now() - startTime) / 1000;
                const level = 0.25 + 0.52 * Math.abs(Math.sin(t * 10.5) * Math.cos(t * 3.7));
                mouthLevel.value = level;
                vowels.value = {
                    a: level * 0.82,
                    i: level * Math.max(0, Math.sin(t * 6.2)) * 0.5,
                    u: level * Math.max(0, Math.cos(t * 5.1)) * 0.45,
                    e: level * Math.max(0, Math.sin(t * 7.4 + 1.1)) * 0.5,
                    o: level * Math.max(0, Math.cos(t * 4.4)) * 0.55
                };
            }
            rafId = requestAnimationFrame(pump);
        };

        await new Promise((resolve, reject) => {
            el.onended = () => resolve();
            el.onerror = () => reject(new Error("Ошибка воспроизведения голоса."));
            speaking.value = true;
            voiceEngine.value = engineName || "silero-rvc-hutao";
            rafId = requestAnimationFrame(pump);
            el.play().catch(reject);
        });
    }

    function speakWithWebSpeech(text, currentToken) {
        const spoken = cleanBrowserText(text);
        if (!spoken) return;
        const hasSpeech = typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
        const approxMs = Math.max(1800, Math.min(18_000, spoken.length * 62));

        speaking.value = true;
        voiceEngine.value = hasSpeech ? "browser" : "silent-lip";
        const started = performance.now();
        speechTicker = setInterval(() => {
            if (currentToken !== runToken) return;
            const elapsed = (performance.now() - started) / 1000;
            const level = Math.min(1, 0.22 + 0.65 * Math.abs(Math.sin(elapsed * 11.4) * Math.sin(elapsed * 4.3 + 0.7)));
            mouthLevel.value = level;
            vowels.value = {
                a: level * 0.85,
                i: level * 0.35,
                u: level * 0.3,
                e: level * 0.4,
                o: level * 0.45
            };
        }, 32);

        if (hasSpeech) {
            try {
                window.speechSynthesis.cancel();
                const utter = new SpeechSynthesisUtterance(spoken);
                const voices = window.speechSynthesis.getVoices() || [];
                const ruVoice = voices.find(v => /ru/i.test(v.lang) && /female|irina|svetlana|milena|alice|google/i.test(v.name))
                    || voices.find(v => /ru/i.test(v.lang));
                if (ruVoice) utter.voice = ruVoice;
                utter.lang = "ru-RU";
                utter.pitch = 1.48;
                utter.rate = 1.07;
                utter.onend = () => {
                    if (currentToken === runToken) stop();
                };
                utter.onerror = () => {
                    if (currentToken === runToken) stop();
                };
                window.speechSynthesis.speak(utter);
            } catch {}
        }

        speechTimer = setTimeout(() => {
            if (currentToken === runToken) stop();
        }, approxMs);
    }

    async function speak(text, { mood = "idle" } = {}) {
        const clean = String(text || "").trim();
        if (!clean || typeof window === "undefined") return;
        stop();
        const currentToken = runToken;
        voiceError.value = "";
        loadingAudio.value = true;
        requestController = new AbortController();

        try {
            const { data } = await auth.request("/realtime/rag/tts?format=json", {
                method: "POST",
                json: { text: clean, mood },
                timeoutMs: 90_000,
                signal: requestController.signal
            });
            if (currentToken !== runToken) return;
            loadingAudio.value = false;
            await playNeuralBlob(data.audioBase64, data.contentType, data.engine, currentToken);
            if (currentToken === runToken) stop();
        } catch (error) {
            if (currentToken !== runToken || error?.name === "AbortError") return;
            loadingAudio.value = false;
            voiceError.value = error?.message || "Аниме-озвучка переключена в резервный режим.";
            speakWithWebSpeech(clean, currentToken);
        }
    }

    onUnmounted(() => {
        stop();
        if (audioCtx && audioCtx.state !== "closed") {
            audioCtx.close().catch(() => {});
        }
    });

    return {
        speaking,
        loadingAudio,
        mouthLevel,
        vowels,
        autoSpeak,
        voiceEngine,
        voiceError,
        speak,
        stop
    };
}
