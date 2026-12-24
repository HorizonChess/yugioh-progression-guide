"use client";

import { createContext, useContext, type ReactNode } from "react";

/** The way back from the menu's screen on show: where it leads, and going there. */
export const MenuBack = createContext<{ label: string; go: () => void } | null>(null);

/** The top of each of the menu's screens: the way back beside its title, in reach however far down it's scrolled. `action`: a button at its end. */
export default function MenuHead({ children, action }: { children: ReactNode; action?: ReactNode }) {
    const back = useContext(MenuBack);
    return (
        <div className="menu-head">
            {back && (
                <button type="button" onClick={back.go} className="menu-back" aria-label={back.label} title={back.label}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4.5 7.5 12l7.5 7.5" /></svg>
                </button>
            )}
            <h2>{children}</h2>
            {action}
        </div>
    );
}
