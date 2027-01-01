"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { asset } from '@/lib/utils';
import { useProgression } from "@/context/ProgressionContext";
import { Sfx } from "@/components/packs/stage/fx";
import { usePathname, useRouter } from "next/navigation";
import { guide, serverState, waitsForTap, type Spoken } from "@/lib/guide/store";
import type { Link, Mood } from "@/lib/guide/lines";
import { skipTour } from "@/lib/guide/welcome";
import { cardTarget, findTarget, useSpotlight } from "@/components/layout/GuideSpotlight";

/* Each mood is cropped to the same 338x700 frame with his feet on the bottom edge, so he
   stands in the same spot whatever his mood (the old sprites were 640 px squares with him
   in a narrow strip, each mood off-centre by a different amount). */
const SPRITE: Record<Mood, string> = {
    neutral: asset("/sprites/yugi_neutral_guide.webp"),
    happy: asset("/sprites/yugi_happy_guide.webp"),
    sad: asset("/sprites/yugi_sad_guide.webp"),
};

const STONE = asset("/ui/stone_texture.webp");

const TYPE_MS = 22;
/** How long he stays once the words are out: time to read them, then a beat. */
const readMs = (text: string) => 2600 + text.length * 30;
/** A line with a button stays longer: time to decide. */
const GO_MS = 8000;

/**
 * Yugi, the guide. Like characters in old games, he slides in from the left edge when
 * the game has something to say (a screen hands him lines through `guide.say`), his
 * words typed into a stone tablet. When there's more to say (▼) he waits: tap the tablet
 * to finish the line, tap again for the next. After the last line he leaves by himself.
 * Tapping Yugi sends him off. He overlays the page and nothing moves for him. On phones
 * he and the tablet sit along the bottom, above the tab bar; on his last line a tap anywhere
 * on the page moves him along as a tap on the tablet would.
 *
 * `at` (a viewport length, e.g. "17vw") stands him further in from the left edge on
 * desktop, clear of a page's own controls there. `bare` shows only the tablet, for a
 * screen that already shows him (the main menu's painting).
 *
 * A line with a `target` lights up what it's about (GuideSpotlight), and he stands where
 * he won't cover it. A line about a card rings that card softly wherever a list on the page
 * shows it, without dimming or moving anything. A word on a card never waits for a tap.
 *
 * He follows the player: lines that pointed at a screen are dropped on leaving it, and a
 * welcome line whose target goes away (the player did what it said) goes with it.
 *
 * A line can carry a button (`go`): the tour's way to the next screen. Tour lines also show
 * which step they are, and a way to skip the rest.
 */
/**
 * The characters `from`..`to` of a line, with the sets he names (`links`) underlined. A link is a
 * span the tablet's own click reads (`data-href`), since the tablet is a button and can't hold one.
 */
function withLinks(text: string, from: number, to: number, links: Link[] = []): React.ReactNode[] {
    const parts: React.ReactNode[] = [];
    let at = from;
    for (const link of links) {
        const start = Math.max(link.at, from), end = Math.min(link.at + link.length, to);
        if (start >= end) continue;
        if (start > at) parts.push(text.slice(at, start));
        parts.push(<span key={link.at} className="guide__link" role="link" data-href={link.href}>{text.slice(start, end)}</span>);
        at = end;
    }
    if (at < to) parts.push(text.slice(at, to));
    return parts;
}

export default function GuideSprite({ at: standAt, bare = false }: { at?: string; bare?: boolean }) {
    const { isGuideVisible } = useProgression();
    const router = useRouter();
    const pathname = usePathname().replace(/(.)\/$/, "$1");
    // The store learns which screen this is before the screen's own welcome speaks, and how to
    // tell whether what a line points at is here (a line with a button stands by itself).
    useEffect(() => {
        guide.presentBy((l) => !l.target || !!l.go || !!findTarget(l.target));
        guide.at(pathname);
    }, [pathname]);
    const { line: current, more: waiting } = useSyncExternalStore(guide.subscribe, guide.state, serverState);
    // Only a conversation holds for a tap; words on cards move along by themselves.
    const more = current && waitsForTap(current) ? waiting : 0;
    // The last line stays on the tablet while he slides away.
    const [shown, setShown] = useState<Spoken | null>(current);
    if (current && current !== shown) setShown(current);
    const onStage = !!current && isGuideVisible;

    // Typing: from the start for each new line; one that was up on the screen before carries on
    // where it was, and one he comes back to for its button is already written.
    const [typed, setTyped] = useState(() => guide.written(current));
    const [typing, setTyping] = useState<Spoken | null>(current);
    if (current !== typing) {
        setTyping(current);
        setTyped(guide.written(current));
    }
    const text = current?.text ?? "";
    const typedOut = typed >= text.length;
    const at = current?.at;
    const next = useCallback(() => guide.done(at), [at]);
    useEffect(() => {
        if (at !== undefined) guide.wrote(at, typed);
    }, [at, typed]);

    useEffect(() => {
        if (!onStage) return;
        // Words out: with more to say he waits for a tap; after the last line, time to read, then away.
        if (typedOut) {
            if (more) return;
            const t = setTimeout(next, readMs(text) + (current?.go ? GO_MS : 0));
            return () => clearTimeout(t);
        }
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const t = setTimeout(() => {
            if (reduced) return setTyped(text.length);
            // A key sounds about every third letter (a typist's pace, not a buzz), never on a space.
            if (typed % 3 === 0 && text[typed] !== " ") Sfx.key();
            setTyped((n) => n + 1);
        }, typed === 0 ? 550 : TYPE_MS);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `current` changes with `text` and `next`
    }, [onStage, typed, typedOut, more, text, next]);

    // A tap finishes the line, then moves on. A tap on a set he named goes to that set's card list instead.
    const tap = useCallback((e?: React.MouseEvent) => {
        const href = e && (e.target as HTMLElement).closest<HTMLElement>("[data-href]")?.dataset.href;
        if (href) {
            router.push(href);
            return next();
        }
        return typedOut ? next() : setTyped(text.length);
    }, [typedOut, next, text.length, router]);

    // Phones: his strip covers the bottom of the screen, so once he's on his last line a tap
    // anywhere else on the page sends him off too (and still does what it does there).
    // While he has more to say (▼) he stays until his tablet is tapped, so a stray tap
    // doesn't cut a conversation short.
    const root = useRef<HTMLDivElement>(null);
    const aboutCard = !current?.target && current?.card !== undefined;
    const { spot, rise } = useSpotlight(root, current?.target ?? (aboutCard ? cardTarget(current.card!) : undefined), onStage, current?.at, { soft: aboutCard, onLost: next });
    const go = current?.go;
    useEffect(() => {
        if (!onStage || !window.matchMedia("(max-width: 767px)").matches) return;
        const away = (e: PointerEvent) => {
            // Not while he's offering a button: a stray tap would take it away.
            if (!more && !go && !root.current?.contains(e.target as Node)) tap();
        };
        document.addEventListener("pointerdown", away, true);
        return () => document.removeEventListener("pointerdown", away, true);
    }, [onStage, tap, more, go]);

    const take = () => {
        go?.run?.();
        if (go?.href) router.push(go.href);
        next();
    };

    return (
        <>
        {spot && onStage && <div className={`guide-spot ${aboutCard ? "guide-spot--card" : ""}`} style={spot} aria-hidden="true" />}
        <div
            ref={root}
            aria-hidden={!onStage}
            className={`guide ${onStage ? "guide--on" : ""} ${bare ? "guide--bare" : ""}`}
            style={{ "--guide-stone": `url('${STONE}')`, "--guide-rise": `${rise}px`, ...(standAt && { "--guide-at": standAt }) } as React.CSSProperties}
        >
            {!bare && (
                <button type="button" className="guide__yugi" onClick={() => guide.silence()} tabIndex={onStage ? 0 : -1} aria-label="Send Yugi off">
                    <img src={SPRITE[shown?.mood ?? "neutral"]} alt="" />
                </button>
            )}
            <div className="guide__col">
                {onStage && (go || current?.tour) && (
                    <div className="guide__acts">
                        {current?.tour && <span className="guide__step"><i>Tour · </i>{current.tour.step} of {current.tour.of}</span>}
                        {current?.tour && <button type="button" className="guide__skip" onClick={() => skipTour()}>Skip tour</button>}
                        {go && <button type="button" className="guide__go" onClick={take}>{go.label} ›</button>}
                    </div>
                )}
                <button type="button" className="guide__tablet" onClick={(e) => tap(e)} tabIndex={onStage ? 0 : -1} aria-label={more ? "Next" : undefined}>
                    <span className="guide__plate">Yugi</span>
                    {onStage && current ? (
                        <>
                            <span className="sr-only" role="status">{current.text}</span>
                            {/* The whole line is laid out from the start (the untyped part invisible), so the tablet doesn't grow as he speaks. */}
                            <span className={`guide__text ${typedOut && more ? "guide__text--more" : ""}`} aria-hidden="true">
                                {withLinks(text, 0, typed, current.links)}
                                <span className="guide__rest">{withLinks(text, typed, text.length, current.links)}</span>
                                <span className="guide__caret">▼</span>
                            </span>
                        </>
                    ) : (
                        shown && <span className="guide__text">{withLinks(shown.text, 0, shown.text.length, shown.links)}</span>
                    )}
                </button>
            </div>
        </div>
        </>
    );
}
