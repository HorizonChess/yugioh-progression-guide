// The board's places and names, as the engine's numbers map onto them.
import { OcgLocation as L, OcgPhase, OcgPosition as P } from 'ocgcore-wasm';
import type { Phase, Zone } from '@ygo/shared';
import { Team } from './session';

export const zoneOf = (location: number, sequence: number): Zone => {
    switch (location) {
        case L.HAND: return 'hand';
        case L.MZONE: return 'monster';
        case L.SZONE: return sequence === 5 ? 'field' : sequence >= 6 ? 'pendulum' : 'spell';
        case L.GRAVE: return 'grave';
        case L.REMOVED: return 'banished';
        case L.EXTRA: return 'extra';
        default: return 'deck';
    }
};

export const phaseOf = (p: number): Phase =>
    p === OcgPhase.DRAW ? 'DP' : p === OcgPhase.STANDBY ? 'SP' : p === OcgPhase.MAIN1 ? 'M1' : p === OcgPhase.MAIN2 ? 'M2' : p === OcgPhase.END ? 'EP' : 'BP';

export const faceUp = (position: number) => (position & P.FACEUP) !== 0;

/** Where a card lies on the field (its position says whether it is Set). */
export const FIELD_LOCATIONS: ReadonlySet<number> = new Set([L.MZONE, L.SZONE]);

export const POSITION_LABEL: Record<number, string> = {
    [P.FACEUP_ATTACK]: 'Attack Position',
    [P.FACEDOWN_ATTACK]: 'Face-down Attack Position',
    [P.FACEUP_DEFENSE]: 'Defense Position',
    [P.FACEDOWN_DEFENSE]: 'Set (face-down Defense Position)',
};

export const RACES = ['Warrior', 'Spellcaster', 'Fairy', 'Fiend', 'Zombie', 'Machine', 'Aqua', 'Pyro', 'Rock', 'Winged Beast', 'Plant', 'Insect', 'Thunder', 'Dragon', 'Beast', 'Beast-Warrior', 'Dinosaur', 'Fish', 'Sea Serpent', 'Reptile', 'Psychic', 'Divine-Beast', 'Creator God', 'Wyrm', 'Cyberse'];

export const ATTRIBUTES = ['EARTH', 'WATER', 'FIRE', 'WIND', 'LIGHT', 'DARK', 'DIVINE'];

/** The names of the bits set in a Type or Attribute mask. */
export const bitNames = (mask: bigint | number, names: readonly string[]) => names.filter((_, i) => (BigInt(mask) >> BigInt(i)) & 1n);

// The counters' names, by kind (the engine's ids, without the flag bits). The common ones; others are just "Counter".
export const COUNTER_NAMES: Record<number, string> = {
    0x1: 'Spell Counter', 0x3: 'Bushido Counter', 0x9: 'Venom Counter', 0xe: 'A-Counter', 0x10: 'Feather Counter',
    0x19: 'Fog Counter', 0x37: 'Kaiju Counter', 0x41: 'Predator Counter', 0x148: 'Signal Counter', 0x211: 'Resonance Counter',
    0x217: 'E-Counter',
};

export const counterName = (kind: number) => COUNTER_NAMES[kind & 0xfff] ?? 'Counter';

/** The zones a placement mask leaves open (a set bit is a blocked zone), as bit numbers. */
export function openZones(mask: number): number[] {
    const out = [];
    for (const base of [0, 8, 16, 24]) for (let seq = 0; seq < 8; seq++) if (!(mask & (1 << (base + seq)))) out.push(base + seq);
    return out;
}

/** The first open zone, nearest the middle, as players usually place cards. A set bit is a blocked zone. */
export function freePlace(mask: number, player: number) {
    const order = [2, 1, 3, 0, 4, 5, 6, 7];
    for (const base of [0, 8, 16, 24]) {
        for (const seq of order) {
            const bit = base + seq;
            if (!(mask & (1 << bit))) {
                return { bit, place: { player: base >= 16 ? 1 - player : player, location: base % 16 === 0 ? L.MZONE : L.SZONE, sequence: seq } };
            }
        }
    }
    throw new Error('No open zone to place a card');
}

/** The zones of player `t` that a card has locked, for the board (left out when none are). */
export function lockedOf(mask: number, t: Team): { locked?: { monsters: boolean[]; spells: boolean[] } } {
    const bit = (b: number) => (mask & (1 << (t * 16 + b))) !== 0;
    const monsters = [0, 1, 2, 3, 4].map(bit), spells = [8, 9, 10, 11, 12].map(bit);
    return monsters.some(Boolean) || spells.some(Boolean) ? { locked: { monsters, spells } } : {};
}
