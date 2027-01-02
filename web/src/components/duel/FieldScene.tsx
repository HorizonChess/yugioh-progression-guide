"use client";

import { AnimatePresence, motion } from "framer-motion";
import type { DuelCardView } from "@ygo/shared";
import { fieldKind } from "@/lib/field-scenes";
import "./field-scene.css";

const IMG = process.env.NEXT_PUBLIC_IMAGE_HOST ?? "";
/** A Field Spell at work: face-up, and known. */
export const fieldCode = (card: DuelCardView | null | undefined) => (card?.faceUp && card.code > 0 ? card.code : 0);
/** (An `onUpdate` keeps framer from handing the fade to the browser, which blinks at its end: see DuelScreen.) */
const STEADY = { onUpdate: () => {} };

/** The scan a scene is cut from. */
export const sceneImage = (code: number) => `${IMG}/cards/${code}.jpg`;

/** The picture on a card's face, cut out of the scan of the whole card (813 x 1185) and filling its box. */
const Picture = ({ code }: { code: number }) => (
    <svg viewBox="101 219 611 611" preserveAspectRatio="xMidYMid slice">
        <image href={sceneImage(code)} width="813" height="1185" />
    </svg>
);

/**
 * The battlefield a Field Spell sets: its picture spread under the whole table, opening out from the
 * Field Zone it was played in. When both duelists have one (later rules), each has their own half.
 */
export default function FieldScene({ mine, theirs }: { mine: number; theirs: number }) {
    const scenes = [
        { side: "opp", code: theirs, half: !!mine },
        { side: "me", code: mine, half: !!theirs },
    ].filter((s) => s.code);
    return (
        <div className="fs" aria-hidden>
            <AnimatePresence>
                {scenes.map((s) => (
                    <motion.div key={`${s.side}:${s.code}`} {...STEADY} className={`fs-scene fs-scene--${s.side} ${s.half ? "is-half" : ""}`} data-kind={fieldKind(s.code) ?? "other"} data-code={s.code} exit={{ opacity: 0 }} transition={{ duration: 0.7 }}>
                        {/* Far off and out of focus, to the edges of the screen; and sharp, under the table. */}
                        <div className="fs-far"><Picture code={s.code} /></div>
                        <div className="fs-near"><Picture code={s.code} /></div>
                        <div className="fs-air" />
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}
