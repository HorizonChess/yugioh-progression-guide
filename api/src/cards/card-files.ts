import { createHash } from 'node:crypto';
import { setDateMap, timelineSets, tournamentSets, type Card, type CardFilesIndex, type CardSet } from '@ygo/shared';

/** Cards per file: a young run reads one or two of them, a whole collection some thirty, once. */
const PER_FILE = 250;

/**
 * The card data as files for the site to serve, and a version made from what they say. Cards are grouped
 * by when they first came out, so a run in 2003 never loads the cards of 2015. Pictures keep only
 * their ids: the site has its own addresses for them.
 */
export function cardFiles(sets: readonly CardSet[], all: readonly Card[]): { version: string; files: Record<string, string> } {
    if (!sets.length || !all.length) throw new Error('There is no card data to write: run sync-cards first');
    const dates = setDateMap([...sets]);
    const born = (card: Card) => (card.card_sets ?? []).reduce((min, s) => { const d = dates.get(s.set_name); return d && d < min ? d : min; }, '9999');
    const slim = (card: Card) => ({ ...card, card_images: card.card_images.map(({ id }) => ({ id })) });
    const cards = all.map((card) => ({ card, at: born(card) })).sort((a, b) => a.at.localeCompare(b.at) || a.card.id - b.card.id).map((c) => c.card);

    const files: Record<string, string> = { 'sets.json': JSON.stringify(sets) };
    const index: CardFilesIndex = { chunks: [], sets: {} };
    for (let i = 0; i < cards.length; i += PER_FILE) {
        const chunk = cards.slice(i, i + PER_FILE);
        files[`cards-${index.chunks.length}.json`] = JSON.stringify(chunk.map(slim));
        index.chunks.push(chunk.map((c) => c.id));
    }
    // The sets whose cards the game lists: those packs are opened from.
    const opened = new Set([...timelineSets([...sets]), ...tournamentSets([...sets])].map((s) => s.set_name));
    const bySet = new Map<string, Card[]>();
    for (const card of cards) for (const name of new Set((card.card_sets ?? []).map((s) => s.set_name))) if (opened.has(name)) bySet.set(name, [...(bySet.get(name) ?? []), card]);
    let n = 0;
    for (const [name, list] of bySet) {
        index.sets[name] = n;
        files[`set-${n++}.json`] = JSON.stringify(list.sort((a, b) => a.id - b.id).map(slim));
    }
    files['index.json'] = JSON.stringify(index);
    const hash = createHash('sha256');
    for (const name of Object.keys(files).sort()) hash.update(name).update(files[name]!);
    return { version: hash.digest('hex').slice(0, 12), files };
}
