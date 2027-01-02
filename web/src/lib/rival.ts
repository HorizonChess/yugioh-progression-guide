import { duelistById, type Duelist } from "@ygo/shared";
import type { Member, SeriesSummary } from "@/lib/repo/types";

/** Who a run is played against: the other player of a duo one, or a solo run's bot rival (a duelist from the anime). */
export interface Rival {
    name: string;
    /** The same, short enough for the top bars. */
    short: string;
    /** The other player, for their photo. */
    member?: Member;
    /** The bot, for its face. */
    duelist?: Duelist;
}

/** The run's rival from this player's side; nobody yet in a duo run waiting for one, or in a solo run against the sets. */
export function rivalOf(series: Pick<SeriesSummary, "members" | "rival"> | null | undefined, userId: string | null | undefined): Rival | undefined {
    const duelist = series?.rival && duelistById(series.rival.duelist);
    if (duelist) return { name: duelist.name, short: duelist.name.length > 14 ? duelist.name.split(" ").at(-1)! : duelist.name, duelist };
    const member = series?.members?.find((m) => m.id !== userId);
    return member && { name: member.duelistName, short: member.duelistName, member };
}
