<script setup>
defineProps({ name: { type: String, required: true } });
const paths = {
    campus: "M2 22V6l9-4v20H8V7L5 8.3V22zm11 0V2l9 4v16h-3V8.3L16 7v15z",
    refresh: "M20.5 10A8.5 8.5 0 0 0 5 7l-2 3m0-6v6h6m-5.5 4A8.5 8.5 0 0 0 19 17l2-3m0 6v-6h-6",
    menu: "M3 5h18M3 12h18M3 19h18",
    close: "m5 5 14 14M19 5 5 19",
    history: "M4 5v5h5m-5 0a8.5 8.5 0 1 1 .5 5M12 7v5l3 2",
    exchange: "M3 7h17l-4-4m4 14H3l4 4M3 7h17l-4 4M20 17H3l4-4",
    upload: "M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5",
    download: "M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5",
    database: "M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0v12a9 3.5 0 1 0 18 0V6M3 12a9 3.5 0 1 0 18 0",
    info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v5m0-9v.2",
    warning: "M10.2 4.4a2 2 0 0 1 3.6 0l8 14A1.8 1.8 0 0 1 20 21H4a1.8 1.8 0 0 1-1.8-2.6zM12 9v4m0 3.5v.2",
    verified: "M12 2 3.5 5v6q.5 7 8.5 11 8-4 8.5-11V5zM8 12l2.5 2.5L16 9",
    lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2",
    mail: "M3 5h18v14H3zM3 6l9 7 9-7",
    eye: "M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    eyeOff: "M3 3l18 18M9 5q7-2 13 7l-3 4M6 7l-4 5q6 10 14 6M10 10a3 3 0 0 0 4 4",
    forward: "M3 12h17m-6-6 6 6-6 6",
    diagonal: "M5 19 19 5M6 5h13v13",
    camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
    cat: "M5 10V4l4 3h6l4-3v6a7 7 0 0 1-14 0m4.5 1.5h.01m5 0h.01M10 15q2 1.4 4 0",
    volume: "M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
    volumeOff: "M4 9h4l5-4v14l-5-4H4zM16 9l5 6m0-6-5 6",
    image: "M4 5h16v14H4zM8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M5 17l4.5-4.5 3.5 3.5 3-3 4 4",
    fridge: "M6 3h12v17H6zM6 10h12m-9-4v1m0 6v2M8 20v2m8-2v2",
    phone: "M7 2h10q1.5 0 1.5 1.5v17Q18.5 22 17 22H7q-1.5 0-1.5-1.5v-17Q5.5 2 7 2M11 19h2",
    home: "M2 11 12 3l10 8M5 9v12h5v-7h4v7h5V9",
    car: "M3 12l3-7h12l3 7v6H3zM3 12h18M6 15h2m8 0h2M5 18v2m14-2v2",
    building: "M4 21V3h12v18M16 9h4v12M2 21h20M8 7h4M8 11h4M8 15h4M9 21v-3h2v3",
    users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87",
    user: "M20 21v-2a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v2M16 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    book: "M4 3h6a3 3 0 0 1 3 3v15a4 4 0 0 0-4-2H4zM13 6a3 3 0 0 1 3-3h5v16h-4a4 4 0 0 0-4 2",
    file: "M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h8",
    logout: "M9 21H4V3h5M14 8l5 4-5 4M8 12h11",
    plus: "M12 5v14M5 12h14",
    search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    filter: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
    edit: "m16 3 5 5M4 20l1-6L17 2l5 5-12 12z",
    trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
    back: "m12 5-7 7 7 7M5 12h14",
    arrow: "m9 5 7 7-7 7",
    check: "m5 12 4 4L20 5"
};
</script>

<template>
    <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class="icon"
    >
        <path v-if="name === 'campus'" :d="paths.campus" fill="currentColor" stroke="none" />
        <path v-else :d="paths[name] || paths.user" />
        <circle
            v-if="name === 'users'"
            cx="9"
            cy="7"
            r="4"
        />
    </svg>
</template>
