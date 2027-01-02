/**
 * Yugi on the rival of a shadow match (data/guide/shadow.json): a hunch as the player picks them, and another now and then
 * along the run. He doesn't know what they do, so he only wonders. Every function is pure.
 */
import shadowJson from "@/data/guide/shadow.json";
import { PRIORITY, type Line } from "@/lib/guide/lines";

const PICK = shadowJson.pick as Record<string, string>;
const ROAD = shadowJson.road as Record<string, string[]>;
/** After how many matches each of the road's lines is said. */
const AFTER = [2, 5];

/** The player picks `who` for a shadow match. */
export function shadowPickLine(who: string): Line | null {
    const text = PICK[who];
    return text ? { key: `shadow:pick:${who}`, text, mood: "neutral", priority: PRIORITY.details, here: true } : null;
}

/** Back on the road of a shadow run with `played` matches behind it: what he has noticed by now, once a run. */
export function shadowRoadLine(who: string, played: number, run: string): Line | null {
    const at = AFTER.findLastIndex((n) => played >= n), text = ROAD[who]?.[at];
    return text ? { key: `shadow:road:${who}:${at}`, text, mood: "neutral", priority: PRIORITY.details, here: true, once: `${run}:shadow:${at}` } : null;
}
