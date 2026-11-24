export function safeRedirect(value) {
    return typeof value === "string" &&
        value.startsWith("/") &&
        !value.startsWith("//") &&
        !value.includes("\\") &&
        !/^\/(login|register)(?:[/?#]|$)/.test(value)
        ? value
        : "/students";
}
