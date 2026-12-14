<script setup>
import { ref } from "vue";
import { useAuthStore } from "../stores/auth.js";
import { fieldErrors } from "../services/validation.js";
import AppIcon from "../components/AppIcon.vue";
import AppNotice from "../components/AppNotice.vue";
import AuthForm from "../components/AuthForm.vue";

const props = defineProps({ registering: Boolean });
const auth = useAuthStore();
const route = useRoute();
const busy = ref(false);
const message = ref("");
const errors = ref({});

async function submit(data) {
    if (busy.value) return;
    busy.value = true;
    message.value = "";
    errors.value = {};
    try {
        if (props.registering) await auth.register(data);
        else await auth.login(data);
        await navigateTo(safeRedirect(route.query.redirect), { replace: true });
    } catch (error) {
        message.value = error.message;
        errors.value = fieldErrors(error);
    } finally {
        busy.value = false;
    }
}
</script>

<template>
    <main
        id="main-content"
        class="auth-page"
    >
        <section class="auth-intro">
            <NuxtLink to="/" class="brand">
                <AppIcon name="campus" />
                <span>Общежитие<span class="brand-subtitle">Университет ИТМО</span></span>
            </NuxtLink>
            <div class="auth-intro-copy">
                <h2>У каждого студента<br /><em>своё место.</em></h2>
                <p>Списки, комнаты и сроки заселения — в одном месте.</p>
            </div>

            <svg class="campus-elevation" viewBox="0 0 720 420" fill="none" aria-hidden="true">
                <defs>
                    <pattern id="windows" width="48" height="48" patternUnits="userSpaceOnUse">
                        <path fill="#88bc9c" d="M0 0h48v48H0z" />
                        <path fill="#164e40" d="M6 6h21v31H6zM29 6h12v31H29z" />
                        <path fill="#d3efd1" d="M0 42h48v3H0zM2 45h2v3H2z" />
                        <path fill="#42846a" d="M0 45h48v3H0zM0 0h3v42H0z" />
                    </pattern>
                    <pattern id="stairs" width="14" height="24" patternUnits="userSpaceOnUse">
                        <path fill="#286553" d="M0 0h14v24H0z" />
                        <path fill="#144838" d="M3 2h8v20H3z" />
                    </pattern>
                    <g id="lit-room" fill="#e2ff8b">
                        <path d="M6 6h21v31H6zM29 6h12v31H29z" />
                    </g>
                </defs>
                <circle cx="163" cy="192" r="111" fill="#dcfa85" />
                <g stroke="#92c9a6" stroke-width="1.5">
                    <path d="M383 88V32m-14 12h28m-25 8h22m-16 50V70M634 98V19m-9 14h18m-18 7h18M51 284v-60" />
                </g>
                <path fill="#377a61" d="M0 240h192v-40h96v220H0zM288 96h72V77h54v19h162V60h86v36h58v324H288z" />
                <path fill="url(#windows)" d="M288 96h288v324H288zM672 96h48v324h-48zM0 240h192v180H0z" />
                <path fill="url(#stairs)" d="M588 72h70v348h-70zM203 208h70v212h-70z" />
                <path fill="#bde4c5" d="M284 89h294v7H284zM668 89h52v7h-52zM572 57h104v7H572zM0 233h192v7H0zM189 193h99v7h-99z" />
                <g class="room-lights">
                    <use href="#lit-room" x="48" y="288" />
                    <use href="#lit-room" x="144" y="240" />
                    <use href="#lit-room" x="336" y="144" />
                    <use href="#lit-room" x="384" y="288" />
                    <use href="#lit-room" x="432" y="288" />
                    <use href="#lit-room" x="480" y="192" />
                    <use href="#lit-room" x="528" y="96" />
                    <use href="#lit-room" x="528" y="384" />
                    <use href="#lit-room" x="672" y="240" />
                </g>
                <path fill="#103e35" d="M0 370h146v50H0zM100 342h235v78H100z" />
                <path fill="#87bf9b" d="M88 340h259v8H88zM115 360h4v60h-4zm31 0h4v60h-4zm31 0h4v60h-4zm31 0h4v60h-4zm31 0h4v60h-4zm31 0h4v60h-4zm31 0h4v60h-4z" />
            </svg>
        </section>
        <section class="auth-card">
            <h1>{{ registering ? "Регистрация" : "С возвращением" }}</h1>
            <p class="muted">
                {{
                    registering
                        ? "Заполните данные для создания аккаунта."
                        : "Войдите, чтобы открыть список студентов."
                }}
            </p>
            <AppNotice v-if="auth.notice || route.query.expired">{{
                auth.notice || "Сеанс истёк. Войдите снова."
            }}</AppNotice>
            <AppNotice
                v-if="message"
                kind="error"
                >{{ message }}</AppNotice
            >
            <AuthForm
                :registering="registering"
                :busy="busy"
                :server-errors="errors"
                @submit="submit"
                @clear-error="field => delete errors[field]"
            />
            <p class="auth-switch">
                {{ registering ? "Уже есть аккаунт?" : "Нет аккаунта?" }}
                <NuxtLink
                    :to="{
                        path: registering ? '/login' : '/register',
                        query: route.query
                    }"
                    >{{ registering ? "Войти" : "Зарегистрироваться" }}</NuxtLink
                >
            </p>
        </section>
    </main>
</template>
