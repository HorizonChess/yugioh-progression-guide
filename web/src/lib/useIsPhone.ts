import { useSyncExternalStore } from "react";

/** Phones get their own layouts below Tailwind's `md` breakpoint (768px). */
const QUERY = "(max-width: 767px)";

// Some environments (tests, very old browsers) have no matchMedia: treat them as wide.
const hasMedia = () => typeof window !== "undefined" && typeof window.matchMedia === "function";

const subscribeTo = (query: string) => (onChange: () => void) => {
    if (!hasMedia()) return () => undefined;
    const mq = window.matchMedia(query);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
};

/** The same test outside React, for code that only runs in the browser. */
export const isPhoneNow = () => hasMedia() && window.matchMedia(QUERY).matches;

const media = (query: string) => {
    const subscribe = subscribeTo(query), matches = () => hasMedia() && window.matchMedia(query).matches;
    return () => useSyncExternalStore(subscribe, matches, () => false);
};

/** True on a phone-width screen; false during the static prerender. */
export const useIsPhone = media(QUERY);

/** True on a phone, and on a tablet held upright: there the wide layouts' side panels leave the middle too narrow. */
export const useIsUpright = media(`${QUERY}, (max-width: 1100px) and (orientation: portrait)`);

/** True where the Play screen's board is a single column (record-match.css: the board up to 760px wide, beside the 230px kept clear on its left). */
export const usePlayColumn = media("(max-width: 1014px)");
