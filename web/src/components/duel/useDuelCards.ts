"use client";

import { useEffect, useRef, useState } from "react";
import { fetchCardsByIds, type Card } from "@/lib/api";

/** Card data (names, text) for the codes on screen, fetched as new ones appear. */
export function useDuelCards(codes: number[]) {
    const [cards, setCards] = useState<Map<number, Card>>(new Map());
    const asked = useRef(new Set<number>());
    const key = [...new Set(codes.filter((c) => c > 0))].sort((a, b) => a - b).join(",");
    useEffect(() => {
        const ids = key ? key.split(",").map(Number).filter((id) => !asked.current.has(id)) : [];
        if (!ids.length) return;
        ids.forEach((id) => asked.current.add(id));
        fetchCardsByIds(ids).then((list) => {
            // Ids that didn't come back may be asked again, the next time the cards on screen change.
            const got = new Set(list.map((c) => c.id));
            ids.forEach((id) => !got.has(id) && asked.current.delete(id));
            setCards((m) => new Map([...m, ...list.map((c) => [c.id, c] as const)]));
        });
    }, [key]);
    return cards;
}
