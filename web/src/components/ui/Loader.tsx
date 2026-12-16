import type { CSSProperties } from "react";
import "./loading-mark.css";

/** The cards of the little deck, bottom first. */
const CARDS = Array.from({ length: 8 }, (_, i) => i);

/**
 * The app's loading mark, wherever a screen is waiting on something: a deck being shuffled.
 * The deck is cut into two halves that swing apart, then the cards riffle back together one
 * by one, from the bottom up, and the deck squares itself with a little bounce. The card
 * backs are drawn in CSS (no image to wait for while waiting). `label` is what's being waited
 * for ("Shuffling the decks"), shown under it with dots that count up; `small` is for a panel
 * inside a screen. With reduced motion the deck stays whole and only its glow breathes.
 */
export default function Loader({ label = "Loading", small = false }: { label?: string; small?: boolean }) {
    return (
        <div className={`loader ${small ? "loader--small" : ""}`} role="status" aria-live="polite">
            <div className="loader__deck" aria-hidden="true">
                {CARDS.map((i) => (
                    <span key={i} className="loader__card" style={{ "--i": i, "--side": i % 2 ? 1 : -1 } as CSSProperties}><i /></span>
                ))}
            </div>
            <span className="loader__label">{label.replace(/[.…\s]+$/, "")}<span className="loader__dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></span>
        </div>
    );
}
