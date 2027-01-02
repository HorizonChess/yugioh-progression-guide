"use client";

import { useRouter } from "next/navigation";
import MenuHead from "@/components/menu/MenuHead";

/** Before a player's first run: whether they know the game, or want Yugi to teach them. */
export default function KnowTheRules({ onKnow }: { onKnow: () => void }) {
    const router = useRouter();
    return (
        <div className="setup">
            <MenuHead>Before we begin</MenuHead>
            <p className="setup__hint setup__hint--ask">Do you know how to play?</p>
            <div className="know">
                <button type="button" className="know__way know__way--main" onClick={() => router.push("/tutorial")}>
                    <b>Teach me</b>
                    <small>Yugi guides you through your first duel, then shows you how to build a deck. About ten minutes.</small>
                </button>
                <button type="button" className="know__way" onClick={onKnow}>
                    <b>I know the rules</b>
                    <small>Straight to your first run. The lesson stays in Options.</small>
                </button>
            </div>
        </div>
    );
}
