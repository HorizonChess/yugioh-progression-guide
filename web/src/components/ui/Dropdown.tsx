"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./dropdown.css";

/**
 * `hint`: a quieter word beside the label (a deck's size, how to unlock it). `group`: the heading it
 * sits under (options of one group follow each other). `disabled`: shown, with its hint, but not to
 * be picked (a deck still locked). `icon`: something before the label.
 */
export type DropdownOption<T extends string | number> = { value: T; label: string; hint?: string; group?: string; disabled?: boolean; icon?: ReactNode };

/**
 * The app's dropdown, in place of the browser's own `<select>` (whose list can't be styled): a
 * field that opens a list in the app's look, with headings, hints and locked rows. The list is
 * drawn over the page (so no panel clips it), under the field or above it where there's more
 * room, and scrolls when long. Keys as a listbox: arrows, Home/End, typing a name, Enter or Space
 * to pick, Escape to shut. `className` dresses the field for where it stands (parchment in the
 * deck builder, lacquer in the arena); the list looks the same everywhere.
 */
export default function Dropdown<T extends string | number>({ value, onChange, options, label, className = "", disabled = false, placeholder = "Choose…" }: {
    value: T;
    onChange: (value: T) => void;
    options: DropdownOption<T>[];
    /** What is being chosen, for screen readers (the field shows only the choice). */
    label: string;
    className?: string;
    disabled?: boolean;
    placeholder?: string;
}) {
    const id = useId();
    const field = useRef<HTMLButtonElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    /** The row the keys are on (an index in `options`). */
    const [at, setAt] = useState(-1);
    const [place, setPlace] = useState<CSSProperties | null>(null);
    const typed = useRef({ text: "", time: 0 });
    const chosen = options.findIndex((o) => o.value === value);
    const current = options[chosen];

    const show = () => {
        if (disabled) return;
        setAt(chosen >= 0 ? chosen : options.findIndex((o) => !o.disabled));
        setOpen(true);
    };
    const shut = useCallback((focus = true) => {
        setOpen(false);
        setPlace(null);
        if (focus) field.current?.focus();
    }, []);
    const pick = (i: number) => {
        const o = options[i];
        if (!o || o.disabled) return;
        shut();
        if (o.value !== value) onChange(o.value);
    };
    /** The next row that can be picked from `from`, going `step` (it stays put at either end). */
    const move = (from: number, step: 1 | -1) => {
        for (let i = from + step; i >= 0 && i < options.length; i += step) if (!options[i]!.disabled) return i;
        return from;
    };

    // Where the list goes: under the field, or above it when there's more room there.
    useLayoutEffect(() => {
        if (!open) return;
        const lay = () => {
            const r = field.current?.getBoundingClientRect();
            if (!r) return;
            const below = innerHeight - r.bottom - 12, above = r.top - 12;
            const up = below < 220 && above > below;
            // As wide as the field, or as its longest row asks (it's measured before it's shown).
            const width = Math.min(Math.max(r.width, list.current?.offsetWidth ?? 0, 200), innerWidth - 16);
            setPlace({
                left: Math.max(8, Math.min(r.left, innerWidth - width - 8)),
                width,
                maxHeight: Math.max(140, Math.min(380, up ? above : below)),
                ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
            });
        };
        lay();
        // It follows the field when the page is resized; a scroll of the page behind shuts it.
        const away = (e: Event) => { if (!list.current?.contains(e.target as Node)) shut(false); };
        const out = (e: PointerEvent) => { if (!list.current?.contains(e.target as Node) && !field.current?.contains(e.target as Node)) shut(false); };
        addEventListener("resize", lay);
        addEventListener("scroll", away, true);
        document.addEventListener("pointerdown", out, true);
        return () => {
            removeEventListener("resize", lay);
            removeEventListener("scroll", away, true);
            document.removeEventListener("pointerdown", out, true);
        };
    }, [open, shut]);
    // The row the keys are on stays in sight.
    useEffect(() => {
        if (open && place) list.current?.querySelector<HTMLElement>(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
    }, [open, at, place]);

    const onKey = (e: KeyboardEvent) => {
        if (!open) {
            if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(); }
            return;
        }
        if (e.key === "Escape" || e.key === "Tab") { if (e.key === "Escape") e.preventDefault(); return shut(); }
        if (e.key === "ArrowDown") { e.preventDefault(); return setAt((i) => move(i, 1)); }
        if (e.key === "ArrowUp") { e.preventDefault(); return setAt((i) => move(i, -1)); }
        if (e.key === "Home") { e.preventDefault(); return setAt(move(-1, 1)); }
        if (e.key === "End") { e.preventDefault(); return setAt(move(options.length, -1)); }
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return pick(at); }
        if (e.key.length === 1) {
            // Typing a name goes to it (letters typed close together add up).
            const t = typed.current, now = Date.now();
            t.text = (now - t.time < 600 ? t.text : "") + e.key.toLowerCase();
            t.time = now;
            const found = options.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(t.text));
            if (found >= 0) setAt(found);
        }
    };

    return (
        <>
            <button
                ref={field} type="button" className={`dd ${open ? "is-open" : ""} ${className}`} disabled={disabled}
                role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`} aria-label={label}
                aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined}
                onClick={() => (open ? shut() : show())} onKeyDown={onKey}
            >
                <span className="dd__value">{current ? current.label : placeholder}{current?.hint && <small> {current.hint}</small>}</span>
                <i className="dd__chev" aria-hidden="true" />
            </button>
            {open && createPortal(
                <div ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="dd-list" style={place ?? { visibility: "hidden" }}>
                    {options.map((o, i) => (
                        <div key={String(o.value)}>
                            {o.group && o.group !== options[i - 1]?.group && <div className="dd-list__group" role="presentation">{o.group}</div>}
                            <div
                                id={`${id}-${i}`} data-i={i} role="option" aria-selected={i === chosen} aria-disabled={o.disabled || undefined}
                                className={`dd-opt ${i === at ? "is-at" : ""} ${i === chosen ? "is-on" : ""} ${o.disabled ? "is-off" : ""}`}
                                onPointerMove={() => !o.disabled && setAt(i)} onClick={() => pick(i)}
                            >
                                <i className="dd-opt__mark" aria-hidden="true" />
                                {o.icon}
                                <span className="dd-opt__label">{o.label}</span>
                                {o.hint && <small className="dd-opt__hint">{o.hint}</small>}
                            </div>
                        </div>
                    ))}
                </div>,
                document.body,
            )}
        </>
    );
}
