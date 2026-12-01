const storageKey = "studentsChanged";

export function notifyStudentUpdates() {
    try {
        localStorage.setItem(storageKey, crypto.randomUUID());
    } catch {}
}

// reload(true) вызывается, когда запись изменили в соседнем окне; reload(false) при плановой сверке.
export function watchStudentUpdates(reload, canReload, hasRealtime) {
    function refresh(changed) {
        if (!hasRealtime() && !document.hidden && canReload()) reload(changed === true);
    }

    function onStorage(event) {
        if (event.key === storageKey) refresh(true);
    }

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = setInterval(refresh, 5000);

    return () => {
        clearInterval(timer);
        window.removeEventListener("storage", onStorage);
        window.removeEventListener("focus", refresh);
        document.removeEventListener("visibilitychange", refresh);
    };
}
