import type { DuelCardView, DuelEvent, DuelPrompt, DuelView, Side } from "@ygo/shared";

export const codesOf = (view: DuelView | null, prompt: DuelPrompt | null) => {
    if (!view) return [];
    const all = (["me", "opp"] as const).flatMap((s) => {
        const v = view[s];
        return [...v.hand, ...v.monsters, ...v.spells, v.field, ...v.pendulum, ...v.grave, ...v.banished, ...(v.extraCards ?? [])];
    });
    const fromPrompt = prompt && "cards" in prompt ? prompt.cards.map((c) => c.code) : prompt?.kind === "chain" ? prompt.options.map((o) => o.code) : [];
    return [...all.flatMap((c) => (c?.code ? [c.code] : [])), ...view.chain.map((c) => c.code), ...fromPrompt];
};

/** Every card on the view by uid, to name the cards an event is about. */
export const byUid = (view: DuelView) => {
    const map = new Map<string, DuelCardView>();
    for (const s of ["me", "opp"] as const) {
        const v = view[s];
        for (const c of [...v.hand, ...v.monsters, ...v.spells, v.field, ...v.pendulum, ...v.grave, ...v.banished]) if (c) map.set(c.uid, c);
    }
    return map;
};

/** Whose a card on the board is, by its uid. */
export const sideOf = (view: DuelView, uid: string): Side | null => {
    for (const s of ["me", "opp"] as const) {
        const v = view[s];
        if ([...v.hand, ...v.monsters, ...v.spells, v.field, ...v.pendulum, ...v.grave, ...v.banished].some((c) => c?.uid === uid)) return s;
    }
    return view.extraMonsters.find((z) => z?.card.uid === uid)?.side ?? null;
};

/** "your Dark Magician and Rival's Set card": the cards a chain link targets, in words. */
export const targetsInWords = (view: DuelView, uids: readonly string[], name: (code: number) => string, rival: string) => {
    const cards = byUid(view);
    view.extraMonsters.forEach((z) => z && cards.set(z.card.uid, z.card));
    const words = uids.flatMap((uid) => {
        const c = cards.get(uid);
        if (!c) return [];
        const what = c.faceUp && c.code > 0 ? name(c.code) : "Set card";
        return [`${sideOf(view, uid) === "me" ? "your" : `${rival}'s`} ${what}`];
    });
    return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] ?? "";
};

/** One line of the duel log, from the player's side of the table. */
export function describe(e: DuelEvent, view: DuelView, name: (code: number) => string): string | null {
    const who = (s: Side | null) => (s === "me" ? "You" : view.opp.name);
    const cards = byUid(view);
    switch (e.k) {
        case "turn": return `Turn ${e.turn}: ${e.side === "me" ? "your" : `${view.opp.name}'s`} turn`;
        case "draw": return `${who(e.side)} drew ${e.count === 1 ? "a card" : `${e.count} cards`}`;
        case "hand-shuffle": return `${e.side === "me" ? "Your" : `${view.opp.name}'s`} hand was shuffled`;
        case "summon": return `${who(e.side)} ${e.how === "normal" ? "Normal" : e.how === "flip" ? "Flip" : "Special"} Summoned ${name(e.code)}`;
        case "set": return `${who(e.side)} Set a card`;
        case "activate": return `${who(e.side)} activated ${name(e.code)} (chain link ${e.link})`;
        case "negated": return `Chain link ${e.link} was negated`;
        case "attack": {
            const a = e.attacker ? cards.get(e.attacker) : undefined, t = e.target ? cards.get(e.target) : undefined;
            return `${a?.code ? name(a.code) : "A monster"} attacked ${t ? (t.code ? name(t.code) : "a Set monster") : "directly"}`;
        }
        case "declare": {
            const what = e.code ? name(e.code) : e.text;
            return `${e.side === "me" ? "You declared" : `${view.opp.name} declared`} ${e.what === "number" ? `the number ${what}` : what}`;
        }
        case "reveal": {
            const list = e.codes.length ? `: ${e.codes.map(name).join(", ")}` : "";
            return `${revealWords(e, view.opp.name)}${list}`;
        }
        case "random": {
            const picked = e.uids.map((u) => cards.get(u)).filter((c): c is NonNullable<typeof c> => !!c);
            return `Picked at random: ${picked.length ? picked.map((c) => (c.code ? name(c.code) : "a card")).join(", ") : `${e.uids.length} card${e.uids.length === 1 ? "" : "s"}`}`;
        }
        case "attack-negated": {
            const a = e.attacker ? cards.get(e.attacker) : undefined;
            return `${a?.code ? `${name(a.code)}'s` : "The"} attack was negated`;
        }
        case "destroyed": return `${name(e.code)} was ${e.how === "tribute" ? "Tributed" : e.how === "material" ? "used as material" : e.how === "sent" ? "sent to the Graveyard" : "destroyed"}`;
        case "move":
            if (e.to === "hand" && e.from !== "deck") return `${e.code ? name(e.code) : "A card"} went back to ${e.side === "me" ? "your" : "their"} hand`;
            if (e.to === "hand") return e.code ? `${name(e.code)} was added to ${e.side === "me" ? "your" : "their"} hand` : null;
            if (e.to === "banished") return `${e.code ? name(e.code) : "A card"} was banished`;
            if (e.to === "grave" && (e.from === "hand" || e.from === "deck")) return `${name(e.code)} was sent to the Graveyard`;
            return null;
        case "damage": return `${who(e.side)} took ${e.amount} damage`;
        case "pay": return `${who(e.side)} paid ${e.amount} LP`;
        case "recover": return `${who(e.side)} gained ${e.amount} LP`;
        case "lp": return `${e.side === "me" ? "Your" : `${view.opp.name}'s`} Life Points became ${e.lp} (from ${e.was})`;
        case "win": return e.side ? `${who(e.side)} won: ${e.reason}` : `A draw: ${e.reason}`;
        default: return null;
    }
}

/** What a reveal is, in words: who shows what to whom ("Practice Bot reveals from the top of the Deck"). */
export function revealWords(r: { side: Side; by: Side | null; from: string; count: number }, rival: string): string {
    const n = `${r.count} card${r.count === 1 ? "" : "s"}`;
    const deck = r.from === "deck" ? " from the top of the Deck" : r.from === "hand" ? " from the hand" : "";
    if (r.by === null) return `${r.side === "me" ? "You reveal" : `${rival} reveals`} ${n}${deck}`;
    if (r.by === r.side) return r.side === "me" ? `You look at ${n}${deck}` : `${rival} looks at ${n} of their own`;
    return r.by === "me" ? `${rival} shows you ${n}${deck}` : `You show ${rival} ${n}${deck}`;
}
