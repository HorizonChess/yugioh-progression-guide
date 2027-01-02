import { useId } from "react";

/**
 * The game's back/forward arrow: a thin gold chevron with nothing round it, so it stays out of the way of what it
 * moves through. `bold`: a solid gold arrowhead, cut in facets, where it has room of its own (the rewards altar).
 */
export default function NavArrow({
    dir,
    label,
    onClick,
    disabled,
    className = "",
    bold,
}: {
    dir: "prev" | "next";
    label: string;
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
    disabled?: boolean;
    className?: string;
    bold?: boolean;
}) {
    const id = useId();
    return (
        <button type="button" className={`nav-arrow ${bold ? "nav-arrow--bold" : ""} ${className}`} onClick={onClick} disabled={disabled} aria-label={label}>
            {bold ? (
                <svg viewBox="0 0 46 76" aria-hidden="true" style={dir === "prev" ? { transform: "scaleX(-1)" } : undefined}>
                    <defs>
                        <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff3c0" /><stop offset=".5" stopColor="#eec35a" /><stop offset="1" stopColor="#b98324" /></linearGradient>
                        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b27c22" /><stop offset=".6" stopColor="#7b4f10" /><stop offset="1" stopColor="#4d2f07" /></linearGradient>
                        <linearGradient id={`${id}c`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe9a8" /><stop offset="1" stopColor="#8a5a14" /></linearGradient>
                    </defs>
                    <path d="M5 3 43 38 5 73 15 38Z" fill="#2a1804" stroke="#1a0e02" strokeWidth="5" strokeLinejoin="round" />
                    <path d="M5 3 43 38 15 38Z" fill={`url(#${id}a)`} />
                    <path d="M5 73 43 38 15 38Z" fill={`url(#${id}b)`} />
                    <path d="M5 3 43 38 5 73 15 38Z" fill="none" stroke={`url(#${id}c)`} strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
            ) : (
                <svg viewBox="0 0 16 40" aria-hidden="true">
                    <path d={dir === "prev" ? "M13 3 3 20l10 17" : "M3 3l10 17L3 37"} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            )}
        </button>
    );
}
