import { beforeAll, describe, expect, it } from 'vitest';
import { seededRng } from '@ygo/shared';
import type { Engine } from '@ygo/duel/engine';
import { FEATURES, buildDeck, buildFrom, measure, poolOf, traitsOf, whenOf } from '@ygo/duel/deck/builder';
import { chooseDeck, learnFrom, newMind, pickBan, pickCard, pickUnban, rethink, type Mind } from '@ygo/duel/deck/mind';
import { helps, profileOf } from '@ygo/duel/deck/profile';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';

/** A first set's worth of plain cards: 45 playable ones, so anything silly in a deck was a choice. */
const PLAIN = ['Skull Red Bird', 'Uraby', 'Witty Phantom', 'Hitotsu-Me Giant', 'Beaver Warrior', 'Giant Soldier of Stone', 'Celtic Guardian', 'Mystical Elf', 'Silver Fang', 'Tyhone', 'Aqua Madoor', 'Trial of Nightmare', 'Masaki the Legendary Swordsman', 'Neo the Magic Swordsman', 'Gemini Elf'];

describe.skipIf(!engineDataAvailable())('the deck builder', () => {
    let engine: Engine;
    const id = (name: string) => { const c = engine.codeByName(name); if (!c) throw new Error(`no card ${name}`); return c; };
    const own = (...names: (string | [string, number])[]) => new Map([...PLAIN.map((n) => [id(n), 3] as const), ...names.map((n) => (typeof n === 'string' ? [id(n), 3] as const : [id(n[0]), n[1]] as const))]);
    const build = (owned: Map<number, number>, banned: number[] = []) => buildDeck(engine, owned, new Set(banned), { weights: WEIGHTS, rng: seededRng(1) })!;
    const thinking = () => ({ weights: WEIGHTS, rng: seededRng(1) });
    beforeAll(async () => void (engine = await loadEngine()));

    it('builds 40 cards, at most 3 of each and no more than it owns, and none that are banned', () => {
        const owned = own(['Raigeki', 1], ['Pot of Greed', 2], 'Dark Hole'), deck = build(owned, [id('Dark Hole')]);
        expect(deck.main).toHaveLength(40);
        for (const c of new Set(deck.main)) expect(deck.main.filter((x) => x === c).length).toBeLessThanOrEqual(Math.min(3, owned.get(c)!));
        expect(deck.main).not.toContain(id('Dark Hole'));
        expect(buildDeck(engine, new Map([[id('Uraby'), 3]]), new Set(), { weights: WEIGHTS, rng: seededRng(1) })).toBeNull();
    });

    it('plays by the year: its banlist, and what had grown old by then', () => {
        const owned = own('Pot of Greed', 'Raigeki', 'Dark Hole', 'Mechanicalchaser', 'Kycoo the Ghost Destroyer', 'Breaker the Magical Warrior', 'Cyber Dragon', 'D.D. Warrior Lady');
        const deck = buildFrom(poolOf(engine, owned, new Set(), whenOf('2005-08-17')), { weights: WEIGHTS, rng: seededRng(1) })!;
        const count = (n: string) => deck.main.concat(deck.side).filter((c) => c === id(n)).length;
        for (const n of ['Pot of Greed', 'Raigeki', 'Dark Hole', 'Breaker the Magical Warrior']) expect(count(n), n).toBeLessThanOrEqual(1);
        expect(count('Pot of Greed')).toBe(1);
        // Giant Soldier of Stone was everywhere in 2002, and nowhere three years on.
        const soldier = profileOf(engine, id('Giant Soldier of Stone'))!;
        expect(traitsOf(soldier, 2002).played).toBeGreaterThan(0.5);
        expect(traitsOf(soldier, 2005).played).toBeLessThan(0.05);
    });

    it("plays the staples it owns, and leaves out what can't work in the deck", () => {
        // Nothing here is a Thunder or Zombie to equip, there's no Toon World, and Gate Guardian's three pieces are missing.
        const deck = build(own(['Raigeki', 1], ['Pot of Greed', 1], 'Electro-Whip', 'Violet Crystal', ['Blue-Eyes Toon Dragon', 1], ['Gate Guardian', 1], ['Left Leg of the Forbidden One', 1]));
        for (const n of ['Raigeki', 'Pot of Greed']) expect(deck.main).toContain(id(n));
        for (const n of ['Electro-Whip', 'Violet Crystal', 'Blue-Eyes Toon Dragon', 'Gate Guardian', 'Left Leg of the Forbidden One']) expect(deck.main, n).not.toContain(id(n));
    });

    it('plays its biggest bodies in the first set, and no field Spell its monsters have no use for', () => {
        const fields = ['Yami', 'Umi', 'Forest', 'Mountain', 'Wasteland', 'Sogen'], weak = ['Kagemusha of the Blue Flame', 'Dark Gray', 'Monster Egg'];
        const main = buildFrom(poolOf(engine, own(...fields, ...weak), new Set(), whenOf('2002-03-08')), { weights: WEIGHTS, rng: seededRng(1) })!.main;
        for (const n of weak) expect(main, n).not.toContain(id(n));
        expect(main).toContain(id('Giant Soldier of Stone'));
        // One kind of field at most: each takes the other's place.
        expect(fields.filter((n) => main.includes(id(n))).length).toBeLessThanOrEqual(1);
    });

    it('takes a card that needs another once it has the other', () => {
        const without = build(own('Dark Magic Attack')), together = build(own('Dark Magic Attack', 'Dark Magician', 'Skilled Dark Magician'));
        expect(without.main).not.toContain(id('Dark Magic Attack'));
        expect(together.score).toBeGreaterThan(without.score);
    });

    it('leaves a monster that destroys itself without its partner, and knows which partner that is', () => {
        const needs = (name: string) => profileOf(engine, id(name))!.links.filter((l) => l.need).flatMap((l) => l.any);
        expect(needs('Giant Kozaky')).toContainEqual({ codes: [id('Kozaky')] });
        expect(build(own('Giant Kozaky')).main).not.toContain(id('Giant Kozaky'));
    });

    it('knows the company cards keep: partners in the deck count, and a package comes in together', () => {
        const pool = poolOf(engine, own('Gladiator Beast Darius', 'Gladiator Beast Laquari', 'Gladiator Beast Bestiari', 'Gladiator Beast Equeste'), new Set(), whenOf('2009-01-01'));
        const at = (name: string) => pool.cards.findIndex((p) => p.code === id(name)), out = new Float64Array(FEATURES.length), live = new Float64Array(pool.cards.length);
        const company = (...names: string[]) => { const n = new Uint8Array(pool.cards.length); for (const x of names) n[at(x)] = 2; measure(pool, names.map(at), n, out, live); return out[FEATURES.indexOf('company')]!; };
        expect(pool.packages.length).toBeGreaterThan(0);
        expect(company('Gladiator Beast Darius', 'Gladiator Beast Laquari', 'Gladiator Beast Bestiari')).toBeGreaterThan(company('Gladiator Beast Darius'));
    });

    it('plays a card that calls on the Extra Deck only with something there to call', () => {
        const without = build(own('Magical Scientist')), together = build(own('Magical Scientist', 'Thousand Dragon', 'Dark Flare Knight', 'Ryu Senshi'));
        expect(without.main).not.toContain(id('Magical Scientist'));
        if (together.main.includes(id('Magical Scientist'))) expect(together.extra).toContain(id('Ryu Senshi'));
        expect(profileOf(engine, id('Magical Scientist'))!.calls).toMatchObject({ all: true, any: [{ maxLevel: 6 }] });
    });

    it("doesn't drown in Tribute monsters, however strong they are", () => {
        const deck = build(own('Summoned Skull', 'Giga Gagagigo', 'Twin-Headed Fire Dragon', 'Flame Cerebrus', 'Blue-Eyes White Dragon', 'Dark Magician', 'Jinzo'));
        const tributes = deck.main.filter((c) => engine.cardData(c)!.level >= 5).length;
        expect(tributes).toBeGreaterThan(0);
        expect(tributes).toBeLessThanOrEqual(8);
    });

    it('puts a deck that keeps losing away for another, and answers what it keeps losing to', async () => {
        const two: Mind = { ...newMind(), decks: [1, 0.9].map((score, i) => ({ id: `d${i}`, main: [], extra: [], side: [], score, won: 0, lost: 0, trust: 0, losing: 0 })), playing: 'd0' };
        expect(chooseDeck(two)!.id).toBe('d0');
        const traps = [id('Mirror Force'), id('Trap Hole'), id('Sakuretsu Armor'), id('Torrential Tribute'), id('Call of the Haunted')];
        const beaten = learnFrom(learnFrom(two, 'd0', false, traps), 'd0', false, traps);
        expect(beaten.playing).toBe('d1');
        // Winning keeps it.
        expect(learnFrom(two, 'd0', true, []).playing).toBe('d0');
        // Against a wall of Set cards, the card that clears them is worth more than it was.
        const owned = own(['Raigeki', 1]), list = ['Mystical Space Typhoon', 'Trial of Nightmare'].map(id);
        const mind = await rethink(engine, { ...newMind(), seen: beaten.seen, duels: beaten.duels }, owned, new Set(), thinking());
        expect(await pickCard(engine, mind, owned, new Set(), list, thinking())).toBe(id('Mystical Space Typhoon'));
    });

    it('spends its prizes with judgement', async () => {
        const owned = own(['Raigeki', 1]);
        let mind = await rethink(engine, newMind(), owned, new Set(), thinking());
        // A wildcard: the staple, not the filler.
        expect(await pickCard(engine, mind, owned, new Set(), ['Hinotama', 'Snatch Steal', 'Sparks', 'Kumootoko'].map(id), thinking())).toBe(id('Snatch Steal'));
        // A ban: what the player beat it with, and never its own card.
        mind = learnFrom(mind, mind.playing!, false, [id('Raigeki'), id('Jinzo'), id('Kumootoko')]);
        expect(pickBan(engine, mind, () => true, [], WEIGHTS)).toBe(id('Jinzo'));
        // An unban: only a card it would play itself.
        expect(pickUnban(engine, mind, own(['Pot of Greed', 2]), [id('Pot of Greed'), id('Jinzo')], WEIGHTS)).toBe(id('Pot of Greed'));
        expect(pickUnban(engine, mind, owned, [id('Jinzo')], WEIGHTS)).toBeNull();
    });

    it('reads what a monster costs its own side, and which ones only stand there', () => {
        const read = (name: string) => profileOf(engine, id(name))!;
        for (const name of ['Goblin Attack Force', 'Jirai Gumo', 'Chainsaw Insect']) { expect(read(name).drawback, name).toBe(1); expect(helps(read(name)), name).toBe(false); }
        // The rival's card is no card drawn, and an attack it loses is no boost.
        expect(read('Chainsaw Insect').does.draw).toBe(0);
        expect(read('Zombyra the Dark').does.boost).toBe(false);
        expect(read('Breaker the Magical Warrior').drawback).toBe(0);
        expect(helps(read('Breaker the Magical Warrior'))).toBe(true);
        // The price of its own effect isn't a drawback; not being summonable is.
        expect(read('Black Luster Soldier - Envoy of the Beginning').drawback).toBe(0);
        expect(read('Rare Metal Dragon').special).toBe(true);
        expect(read('Scarm, Malebranche of the Burning Abyss').only).not.toBeNull();
    });
});
