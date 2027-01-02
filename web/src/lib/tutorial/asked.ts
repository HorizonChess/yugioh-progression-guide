/** Whether this device's player has been asked if they know the game (before their first run), or has been through the tutorial. */
const KEY = "ygo-rules-asked";

export function rulesAsked(): boolean {
    try {
        return !!localStorage.getItem(KEY);
    } catch {
        return true; // (Storage is blocked: better never than every time.)
    }
}
export function setRulesAsked() {
    try {
        localStorage.setItem(KEY, "1");
    } catch {
        /* asked again next time */
    }
}
