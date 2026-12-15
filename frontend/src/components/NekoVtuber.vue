<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";

const props = defineProps({
    mood: { type: String, default: "idle" },
    mouthLevel: { type: Number, default: 0 },
    vowels: { type: Object, default: () => ({ a: 0, i: 0, u: 0, e: 0, o: 0 }) },
    speaking: { type: Boolean, default: false },
    loadingAudio: { type: Boolean, default: false },
    compact: { type: Boolean, default: false }
});

const hostEl = ref(null);
const canvasEl = ref(null);
const ready = ref(false);
const fallbackMode = ref(false);
const tapped = ref(false);

let pixiApp = null;
let live2dModel = null;
let resizeObserver = null;
let tapTimer = null;
let destroyed = false;
let baseWidth = 1000;
let baseHeight = 1000;

const smoothVowels = { a: 0, i: 0, u: 0, e: 0, o: 0 };

const moodToExpression = {
    idle: "exp_06",
    thinking: "exp_05",
    answered: "exp_04",
    partial: "exp_06",
    not_found: "exp_08"
};

let cubismCorePromise = null;
function loadCubismCore() {
    if (typeof window === "undefined") return Promise.reject(new Error("SSR"));
    if (window.Live2DCubismCore) return Promise.resolve();
    if (cubismCorePromise) return cubismCorePromise;

    cubismCorePromise = new Promise((resolve, reject) => {
        const existing = document.querySelector('script[data-live2d-core="true"]');
        if (existing) {
            existing.addEventListener("load", () => resolve(), { once: true });
            existing.addEventListener("error", () => {
                cubismCorePromise = null;
                reject(new Error("Не удалось загрузить Live2D Cubism Core."));
            }, { once: true });
            return;
        }
        const script = document.createElement("script");
        script.src = "/live2d/live2dcubismcore.min.js";
        script.async = true;
        script.dataset.live2dCore = "true";
        script.onload = () => resolve();
        script.onerror = () => {
            cubismCorePromise = null;
            reject(new Error("Не удалось загрузить Live2D Cubism Core."));
        };
        document.head.appendChild(script);
    });
    return cubismCorePromise;
}

function fitModel() {
    const host = hostEl.value;
    if (!host || !live2dModel || !pixiApp) return;
    const width = host.clientWidth || 300;
    const height = host.clientHeight || 340;
    if (pixiApp.renderer) {
        pixiApp.renderer.resize(width, height);
    }

    if (props.compact) {
        const scale = Math.max((width * 2.15) / baseWidth, (height * 2.15) / baseHeight);
        live2dModel.anchor.set(0.5, 0.24);
        live2dModel.scale.set(scale);
        live2dModel.position.set(width * 0.5, height * 0.5);
    } else {
        const scale = Math.max((width * 1.48) / baseWidth, (height * 1.56) / baseHeight);
        live2dModel.anchor.set(0.5, 0.23);
        live2dModel.scale.set(scale);
        live2dModel.position.set(width * 0.5, height * 0.42);
    }
}

function applyMood(moodName, triggerMotion = false) {
    if (!live2dModel || destroyed) return;
    const exp = moodToExpression[moodName] || "exp_06";
    try {
        void live2dModel.expression(exp);
        if (triggerMotion) {
            if (moodName === "answered") {
                void live2dModel.motion("TapBody", 3);
            } else if (moodName === "not_found") {
                void live2dModel.motion("TapBody", 0);
            } else if (moodName === "partial") {
                void live2dModel.motion("TapBody", 1);
            }
        }
    } catch {}
}

function handlePointerMove(event) {
    const host = hostEl.value;
    if (!host || !live2dModel) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const stageX = event.clientX - rect.left;
    const stageY = event.clientY - rect.top;
    live2dModel.focus(stageX, stageY, false);
}

function handlePointerLeave() {
    const host = hostEl.value;
    if (!host || !live2dModel) return;
    live2dModel.focus(host.clientWidth * 0.5, host.clientHeight * 0.42, false);
}

function handleStageTap() {
    if (!live2dModel || props.compact) return;
    tapped.value = true;
    clearTimeout(tapTimer);
    try {
        void live2dModel.expression("exp_07");
        const index = Math.floor(Math.random() * 6);
        void live2dModel.motion("TapBody", index);
    } catch {}
    tapTimer = setTimeout(() => {
        tapped.value = false;
        applyMood(props.mood, false);
    }, 1700);
}

onMounted(async () => {
    if (typeof window === "undefined") return;
    try {
        await loadCubismCore();
        if (destroyed || !canvasEl.value || !hostEl.value) return;

        const PIXI = await import("pixi.js");
        window.PIXI = PIXI;
        const { Live2DModel } = await import("pixi-live2d-display-lipsyncpatch/cubism4");
        if (destroyed || !canvasEl.value || !hostEl.value) return;

        Live2DModel.registerTicker?.(PIXI.Ticker);

        pixiApp = new PIXI.Application({
            view: canvasEl.value,
            backgroundAlpha: 0,
            antialias: true,
            autoDensity: true,
            resolution: Math.min(window.devicePixelRatio || 1, 2),
            width: hostEl.value.clientWidth || (props.compact ? 64 : 290),
            height: hostEl.value.clientHeight || (props.compact ? 64 : 340)
        });

        live2dModel = await Live2DModel.from("/live2d/Mao/Mao.model3.json", {
            autoHitTest: false,
            autoFocus: false
        });
        if (destroyed) {
            live2dModel.destroy();
            return;
        }

        baseWidth = Math.max(1, live2dModel.width);
        baseHeight = Math.max(1, live2dModel.height);
        fitModel();
        pixiApp.stage.addChild(live2dModel);

        live2dModel.internalModel.on("beforeModelUpdate", () => {
            if (!live2dModel?.internalModel?.coreModel) return;
            const core = live2dModel.internalModel.coreModel;
            const v = props.vowels || {};
            const level = props.speaking ? Math.max(0.06, Math.min(1, props.mouthLevel)) : 0;

            const targets = {
                a: props.speaking ? Math.max(level * 0.72, Number(v.a || 0)) : 0,
                i: props.speaking ? Number(v.i || 0) * 0.75 : 0,
                u: props.speaking ? Number(v.u || 0) * 0.7 : 0,
                e: props.speaking ? Number(v.e || 0) * 0.75 : 0,
                o: props.speaking ? Number(v.o || 0) * 0.78 : 0
            };

            const lerp = props.speaking ? 0.52 : 0.34;
            smoothVowels.a += (targets.a - smoothVowels.a) * lerp;
            smoothVowels.i += (targets.i - smoothVowels.i) * lerp;
            smoothVowels.u += (targets.u - smoothVowels.u) * lerp;
            smoothVowels.e += (targets.e - smoothVowels.e) * lerp;
            smoothVowels.o += (targets.o - smoothVowels.o) * lerp;

            core.setParameterValueById("ParamA", Math.min(1, smoothVowels.a));
            core.setParameterValueById("ParamI", Math.min(1, smoothVowels.i));
            core.setParameterValueById("ParamU", Math.min(1, smoothVowels.u));
            core.setParameterValueById("ParamE", Math.min(1, smoothVowels.e));
            core.setParameterValueById("ParamO", Math.min(1, smoothVowels.o));
        });

        applyMood(props.mood, false);
        ready.value = true;

        if (typeof ResizeObserver !== "undefined") {
            resizeObserver = new ResizeObserver(() => fitModel());
            resizeObserver.observe(hostEl.value);
        }
        window.addEventListener("pointermove", handlePointerMove, { passive: true });
    } catch {
        fallbackMode.value = true;
    }
});

watch(() => props.mood, next => {
    if (!tapped.value) {
        applyMood(next, true);
    }
});

onUnmounted(() => {
    destroyed = true;
    clearTimeout(tapTimer);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (typeof window !== "undefined") {
        window.removeEventListener("pointermove", handlePointerMove);
    }
    if (live2dModel) {
        try {
            live2dModel.destroy();
        } catch {}
        live2dModel = null;
    }
    if (pixiApp) {
        try {
            pixiApp.destroy(false, { children: true, texture: true, baseTexture: true });
        } catch {}
        pixiApp = null;
    }
});

const moodCaption = computed(() => {
    if (tapped.value) return "Эй! Руки убери, бака!";
    if (props.loadingAudio) return "Генерирую голос…";
    if (props.speaking) return "Говорит, ня~";
    if (props.mood === "thinking") return "Ищу… хмф!";
    if (props.mood === "answered") return "Нашла, мурр~";
    if (props.mood === "partial") return "Данных мало!";
    if (props.mood === "not_found") return "Нет, бака!";
    return "Live2D · Цундере";
});
</script>

<template>
    <div
        :class="['vtuber-stage', { compact, speaking, tsundere: mood === 'not_found' || mood === 'partial' || tapped }]"
        @pointerleave="handlePointerLeave"
    >
        <div
            ref="hostEl"
            class="vtuber-canvas"
            role="img"
            aria-label="Интерактивный Live2D VTuber аватар Нэко-тян"
            @click="handleStageTap"
        >
            <canvas ref="canvasEl" class="vtuber-webgl" />
            <img
                v-if="fallbackMode"
                src="/neko-avatar.jpg"
                alt="Нэко-тян"
                class="vtuber-fallback-img"
            />
            <span v-else-if="!ready && !compact" class="vtuber-loading-label">Загрузка Live2D…</span>
        </div>

        <div v-if="!compact" class="vtuber-hud">
            <span :class="['vtuber-mood', { active: speaking || loadingAudio }]">{{ moodCaption }}</span>
            <div class="vtuber-bars" aria-hidden="true">
                <span
                    v-for="bar in 5"
                    :key="bar"
                    :style="{
                        transform: `scaleY(${speaking ? (0.32 + Math.max(0.1, mouthLevel) * (0.46 + ((bar * 37) % 5) * 0.18)) : 0.22})`
                    }"
                />
            </div>
        </div>
    </div>
</template>
