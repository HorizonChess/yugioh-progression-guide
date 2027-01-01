import type { Engine } from '../engine';

/*
 * What a card is for, and which other cards it works with, read from its rules script: the builder
 * (builder.ts) puts cards together by these, not by how good each one is alone.
 *
 * A script says exactly what an effect looks for ("a Level 4 or lower Warrior in your Deck":
 * `c:IsLevelBelow(4) and c:IsRace(RACE_WARRIOR)` over LOCATION_DECK), so every such search is read as
 * a link: where it looks, what it takes, and whether the card does nothing without one.
 */

export const T = {
    MONSTER: 0x1, SPELL: 0x2, TRAP: 0x4, NORMAL: 0x10, EFFECT: 0x20, FUSION: 0x40, RITUAL: 0x80, SPIRIT: 0x200, UNION: 0x400, GEMINI: 0x800,
    TUNER: 0x1000, SYNCHRO: 0x2000, QUICKPLAY: 0x10000, CONTINUOUS: 0x20000, EQUIP: 0x40000, FIELD: 0x80000, COUNTER: 0x100000, FLIP: 0x200000,
    TOON: 0x400000, XYZ: 0x800000, PENDULUM: 0x1000000, LINK: 0x4000000,
} as const;
export const EXTRA_TYPES = T.FUSION | T.SYNCHRO | T.XYZ | T.LINK;
export const ZONE = { DECK: 0x1, HAND: 0x2, MZONE: 0x4, SZONE: 0x8, GRAVE: 0x10, REMOVED: 0x20, EXTRA: 0x40 } as const;
const FIELD_ZONES = ZONE.MZONE | ZONE.SZONE;

/** One way a card can fit: everything named must hold. */
export interface Clause {
    /** Each mask: the card has one of these types. */
    types?: number[];
    notTypes?: number;
    race?: number;
    attribute?: number;
    sets?: number[];
    codes?: number[];
    minLevel?: number;
    maxLevel?: number;
    minAtk?: number;
    maxAtk?: number;
}

export interface Link {
    /** What the card does with what it finds. */
    role: 'search' | 'summon' | 'mill' | 'cost' | 'use' | 'boost' | 'equip' | 'material' | 'ritual';
    /** Where it looks, on its owner's side (ZONE). */
    zones: number;
    /** It fits any one of these. None: any card. */
    any: Clause[];
    /** How many it takes. */
    count: number;
    /** The card (or the effect) does nothing without one. */
    need: boolean;
}

/** The fusion, Synchro or Xyz recipe of an Extra Deck monster. */
export type Recipe =
    | { kind: 'fusion'; parts: Clause[][] }
    | { kind: 'synchro'; level: number; tuner: Clause[]; others: Clause[]; minOthers: number }
    | { kind: 'xyz'; rank: number; of: Clause[]; count: number }
    | { kind: 'other' };

export interface Profile {
    code: number;
    /** The card's first passcode: another artwork of it has the same. */
    canon: number;
    type: number;
    level: number;
    atk: number;
    def: number;
    race: number;
    attribute: number;
    sets: number[];
    /** In the Extra Deck. */
    extra: boolean;
    /** Can't be Normal Summoned or Set: it waits for its own condition, or for a card that brings it out. */
    special: boolean;
    /** It can Special Summon itself (from the hand, or back from the Graveyard). */
    selfSummon: boolean;
    links: Link[];
    /** It destroys itself next to any monster but these (the Burning Abyss). */
    only: Clause[] | null;
    /** What it brings out of (or uses in) its own Extra Deck by its effect, and whether that's all it does (Magical Scientist). */
    calls: { any: Clause[]; all: boolean } | null;
    recipe: Recipe | null;
    /** What it does, as far as its script shows. */
    does: {
        /** Removes the rival's monsters, one at a time; or many at once. */
        removal: boolean;
        wipe: boolean;
        backrow: boolean;
        /** Cards drawn. */
        draw: number;
        search: boolean;
        revive: boolean;
        negate: boolean;
        /** Takes the rival's monster. */
        steal: boolean;
        discards: boolean;
        burn: boolean;
        heal: boolean;
        boost: boolean;
        protects: boolean;
        stall: boolean;
        /** Keeps monsters of this Level or more from attacking on both sides, its owner's too (Gravity Bind: 4); 0 if it doesn't. */
        stopsAll: number;
        /** Works as a Fusion Spell. */
        fuses: boolean;
        /** Answers the rival's play (Traps and Quick Effects). */
        answers: boolean;
        /** Costs cards from the hand. */
        handCost: boolean;
        /** Puts its owner's cards in the Graveyard: from the hand or the Deck. */
        loads: boolean;
        /** Banishes its owner's Graveyard, or everything on its way there. */
        banishes: boolean;
        usesBanished: boolean;
    };
    /** What it costs its own side to have it fight, in the script's own terms: 1 is every other attack (it turns to Defense), or half its player's life on a coin. */
    drawback: number;
    /** It tosses a coin or rolls a die. */
    gamble: boolean;
}

// --- The scripts' constants ------------------------------------------------------------------------

type Constants = Map<string, number>;
const constantsOf = new WeakMap<Engine, Constants>();
const CONSTANT_FILES = ['constant.lua', 'archetype_setcode_constants.lua', 'card_counter_constants.lua'];

function constants(engine: Engine): Constants {
    const known = constantsOf.get(engine);
    if (known) return known;
    const out: Constants = new Map();
    constantsOf.set(engine, out);
    for (const file of CONSTANT_FILES) {
        for (const line of (engine.readScript(file) ?? '').split('\n')) {
            const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*([^-\n]+)/.exec(line);
            if (!m) continue;
            const value = number(m[2]!, out);
            if (value !== null) out.set(m[1]!, value);
        }
    }
    return out;
}

/** A constant expression (`RACE_DRAGON|RACE_WARRIOR`, `TYPE_SPELL+TYPE_TRAP`, `0x4`), or null. */
function number(text: string, known: Constants): number | null {
    let total = 0;
    for (const raw of text.replace(/[()]/g, '').split(/[|+]/)) {
        const t = raw.trim();
        const v = /^(0x[0-9a-f]+|\d+)$/i.test(t) ? Number(t) : known.get(t);
        if (v === undefined || v > 0xffffffff) return null;
        total = (total | v) >>> 0;
    }
    return total;
}

// --- Reading a filter --------------------------------------------------------------------------------

/** The arguments of a call, from just after its opening bracket: split at the commas outside any bracket or function. */
function callArgs(text: string, from: number): string[] {
    const args: string[] = [];
    let depth = 0, start = from;
    for (let i = from; i < text.length; i++) {
        const ch = text[i]!;
        if (ch === '(' || ch === '{') depth++;
        else if (ch === ')' || ch === '}') {
            if (depth === 0) {
                args.push(text.slice(start, i).trim());
                return args;
            }
            depth--;
        } else if (ch === ',' && depth === 0) {
            args.push(text.slice(start, i).trim());
            start = i + 1;
        }
    }
    return args;
}

type Expr = { op: 'and'; of: Expr[] } | { op: 'or'; of: Expr[] } | { op: 'not'; of: Expr } | { op: 'is'; text: string };

/** A Lua condition as a tree of and/or/not over its tests. */
function parseCondition(text: string): Expr {
    let i = 0;
    /** At a whole word. */
    const word = (w: string) => text.startsWith(w, i) && !/\w/.test(text[i - 1] ?? ' ') && !/\w/.test(text[i + w.length] ?? ' ');
    const space = () => { while (i < text.length && /\s/.test(text[i]!)) i++; };
    const or = (): Expr => {
        const of = [and()];
        for (space(); i < text.length && word('or'); space()) { i += 2; of.push(and()); }
        return of.length > 1 ? { op: 'or', of } : of[0]!;
    };
    const and = (): Expr => {
        const of = [not()];
        for (space(); i < text.length && word('and'); space()) { i += 3; of.push(not()); }
        return of.length > 1 ? { op: 'and', of } : of[0]!;
    };
    const not = (): Expr => {
        space();
        if (word('not')) { i += 3; return { op: 'not', of: not() }; }
        if (text[i] === '(') {
            const open = i;
            i++;
            const inner = or();
            space();
            if (text[i] === ')') i++;
            space();
            // `(a and b)>0` is a test of its own.
            if (i >= text.length || word('and') || word('or') || text[i] === ')') return inner;
            i = open;
        }
        const start = i;
        for (let depth = 0; i < text.length; i++) {
            const ch = text[i]!;
            if (ch === '(' || ch === '{' || ch === '[') depth++;
            else if (ch === ')' || ch === '}' || ch === ']') { if (depth-- === 0) break; }
            else if (depth === 0 && (word('and') || word('or'))) break;
        }
        if (i === start) i++;
        return { op: 'is', text: text.slice(start, i).trim() };
    };
    return or();
}

const MAX_CLAUSES = 12;

function merge(a: Clause, b: Clause): Clause {
    const out: Clause = { ...a };
    if (b.types) out.types = [...(a.types ?? []), ...b.types];
    if (b.notTypes) out.notTypes = (a.notTypes ?? 0) | b.notTypes;
    if (b.race) out.race = b.race;
    if (b.attribute) out.attribute = b.attribute;
    if (b.sets) out.sets = b.sets;
    if (b.codes) out.codes = b.codes;
    if (b.minLevel !== undefined) out.minLevel = b.minLevel;
    if (b.maxLevel !== undefined) out.maxLevel = b.maxLevel;
    if (b.minAtk !== undefined) out.minAtk = b.minAtk;
    if (b.maxAtk !== undefined) out.maxAtk = b.maxAtk;
    return out;
}

interface Script { text: string; functions: Map<string, string>; known: Constants; code: number }

/** One test (`IsRace` with its arguments) as a clause; an empty one if it says nothing about which card it is. */
function testClause(name: string, args: string[], s: Script): Clause {
    const values = () => args.map((a) => (a === 'id' ? s.code : number(a, s.known))).filter((v): v is number => v !== null && v > 0);
    const first = () => number(args[0] ?? '', s.known);
    switch (name) {
        case 'IsRace': case 'IsOriginalRace': { const v = first(); return v ? { race: v } : {}; }
        case 'IsAttribute': case 'IsOriginalAttribute': { const v = first(); return v ? { attribute: v } : {}; }
        case 'IsSetCard': { const v = values(); return v.length ? { sets: v } : {}; }
        case 'IsCode': case 'IsOriginalCode': case 'IsOriginalCodeRule': { const v = values(); return v.length ? { codes: v } : {}; }
        case 'IsType': { const v = first(); return v ? { types: [v] } : {}; }
        case 'IsMonster': return { types: [T.MONSTER] };
        case 'IsSpell': return { types: [T.SPELL] };
        case 'IsTrap': return { types: [T.TRAP] };
        case 'IsSpellTrap': return { types: [T.SPELL | T.TRAP] };
        case 'IsRitualMonster': return { types: [T.MONSTER, T.RITUAL] };
        case 'IsRitualSpell': return { types: [T.SPELL, T.RITUAL] };
        case 'IsEquipSpell': return { types: [T.SPELL, T.EQUIP] };
        case 'IsFieldSpell': return { types: [T.SPELL, T.FIELD] };
        case 'IsContinuousSpell': return { types: [T.SPELL, T.CONTINUOUS] };
        case 'IsContinuousTrap': return { types: [T.TRAP, T.CONTINUOUS] };
        case 'IsLevelBelow': { const v = first(); return v ? { maxLevel: v, minLevel: 1, types: [T.MONSTER] } : {}; }
        case 'IsLevelAbove': { const v = first(); return v ? { minLevel: v, types: [T.MONSTER] } : {}; }
        case 'IsLevel': { const v = values(); return v.length ? { minLevel: Math.min(...v), maxLevel: Math.max(...v), types: [T.MONSTER] } : {}; }
        case 'IsAttackBelow': { const v = number(args[0] ?? '', s.known); return v ? { maxAtk: v, types: [T.MONSTER] } : {}; }
        case 'IsAttackAbove': { const v = number(args[0] ?? '', s.known); return v ? { minAtk: v, types: [T.MONSTER] } : {}; }
        default: return {};
    }
}

function clausesOf(e: Expr, s: Script, depth: number): Clause[] {
    if (e.op === 'or') return e.of.flatMap((x) => clausesOf(x, s, depth)).slice(0, MAX_CLAUSES);
    if (e.op === 'and') {
        let out: Clause[] = [{}];
        for (const part of e.of) {
            const next = clausesOf(part, s, depth);
            out = out.flatMap((a) => next.map((b) => merge(a, b))).slice(0, MAX_CLAUSES);
        }
        return out;
    }
    if (e.op === 'not') {
        const inner = e.of.op === 'is' ? clausesOf(e.of, s, depth) : [];
        const t = inner.length === 1 ? inner[0]! : {};
        return t.types?.length === 1 && Object.keys(t).length === 1 ? [{ notTypes: t.types[0]! }] : [{}];
    }
    const method = /^[a-z]+:(Is\w+)\(/.exec(e.text);
    if (method) return [testClause(method[1]!, callArgs(e.text, method[0].length), s)];
    const own = /^s\.(\w+)\(/.exec(e.text);
    if (own && depth < 3) return filterClauses(`s.${own[1]}`, s, depth + 1);
    return [{}];
}

/** What a filter takes: `s.filter`, `Card.IsSpell`, `aux.FilterBoolFunction(Card.IsRace,RACE_DRAGON)`, a function written in place. */
function filterClauses(filter: string, s: Script, depth = 0): Clause[] {
    const f = filter.trim();
    if (!f || f === 'nil') return [{}];
    let m = /^s\.(\w+)$/.exec(f) ?? /^s\.(\w+)\(/.exec(f);
    let body: string | undefined;
    if (m) body = s.functions.get(m[1]!);
    else if (f.startsWith('function')) body = f;
    if (body !== undefined) {
        const returns = [...body.matchAll(/\breturn\b([\s\S]*?)(?=\breturn\b|\bend\b|$)/g)].map((r) => r[1]!.trim()).filter((r) => r && r !== 'false' && r !== 'true');
        if (!returns.length || returns.length > 3) return [{}];
        return returns.flatMap((r) => clausesOf(parseCondition(r), s, depth)).slice(0, MAX_CLAUSES);
    }
    m = /^Card\.(Is\w+)$/.exec(f);
    if (m) return [testClause(m[1]!, [], s)];
    m = /^(?:aux|Auxiliary|Fusion|Synchro|Xyz)\.(\w+)\(/.exec(f);
    if (m) {
        const args = callArgs(f, m[0].length);
        const test = /^Card\.(Is\w+)$/.exec(args[0] ?? '');
        if (test) return [testClause(test[1]!, args.slice(1), s)];
        if (m[1] === 'NonTuner' || m[1] === 'NonTunerEx') return filterClauses(args[0] ?? '', s, depth + 1).map((c) => ({ ...c, notTypes: T.TUNER }));
        if (args[0] && depth < 3) return filterClauses(args[0], s, depth + 1);
    }
    return [{}];
}

// --- The profile ------------------------------------------------------------------------------------

/** Calls that look for cards: which argument is the filter, and which are the owner's and the rival's zones. */
const LOOKS: Record<string, { filter: number; own: number; count: number | null }> = {
    IsExistingMatchingCard: { filter: 0, own: 2, count: 4 },
    IsExistingTarget: { filter: 0, own: 2, count: 4 },
    GetMatchingGroup: { filter: 0, own: 2, count: null },
    GetMatchingGroupCount: { filter: 0, own: 2, count: null },
    SelectMatchingCard: { filter: 1, own: 3, count: 5 },
    SelectTarget: { filter: 1, own: 3, count: 5 },
};

/** What the effects that use a function do, by the categories set on them. */
function roleOf(zones: number, near: string): Link['role'] {
    if (/AsCost/.test(near)) return 'cost';
    if (zones & ZONE.DECK) {
        if (/SpecialSummon|SPECIAL_SUMMON/.test(near)) return 'summon';
        if (/SendtoGrave/.test(near) && !/SendtoHand/.test(near)) return 'mill';
        return 'search';
    }
    if (/SpecialSummon|SPECIAL_SUMMON/.test(near)) return 'summon';
    return 'use';
}

/** The head, both arms and both legs. */
const EXODIA = [33396948, 7902349, 70903634, 44519536, 8124921];

export const canonOf = (engine: Engine, code: number) => engine.codeByName(engine.name(code)) ?? code;
const profiles = new WeakMap<Engine, Map<number, Profile>>();

/** What a card is for and what it works with, or null for one the engine doesn't know. */
export function profileOf(engine: Engine, code: number): Profile | null {
    let known = profiles.get(engine);
    if (!known) profiles.set(engine, (known = new Map<number, Profile>()));
    const have = known.get(code);
    if (have) return have;
    const data = engine.cardData(code);
    if (!data) return null;
    const profile = read(engine, code);
    known.set(code, profile);
    return profile;
}

function read(engine: Engine, code: number): Profile {
    const data = engine.cardData(code)!;
    const text = (engine.readScript(`c${data.alias && Math.abs(data.alias - code) < 20 ? data.alias : code}.lua`) ?? engine.readScript(`c${code}.lua`) ?? '').replace(/\r/g, '').replace(/--\[\[[\s\S]*?\]\]/g, '').replace(/--.*$/gm, '')
        // Older scripts compare a Level or ATK where newer ones ask for it.
        .replace(/:Get(Level|Attack)\(\)\s*([<>]=?)\s*(\d+)/g, (_m, what: string, sign: string, n: string) => `:Is${what}${sign[0] === '<' ? 'Below' : 'Above'}(${Number(n) + (sign === '<' ? -1 : sign === '>' ? 1 : 0)})`);
    const functions = new Map<string, string>();
    for (const m of text.matchAll(/^function s\.(\w+)\([^)]*\)([\s\S]*?)^end/gm)) functions.set(m[1]!, m[2]!);
    for (const m of text.matchAll(/^function s\.(\w+)\([^)]*\)([^\n]*)\bend\s*$/gm)) if (!functions.has(m[1]!)) functions.set(m[1]!, m[2]!);
    const s: Script = { text, functions, known: constants(engine), code };

    const isMonster = (data.type & T.MONSTER) !== 0, extra = (data.type & EXTRA_TYPES) !== 0;
    const effects = text.split(/Effect\.CreateEffect\(/).length - 1;
    const links: Link[] = [];
    const add = (link: Link) => {
        const same = links.find((l) => l.role === link.role && l.zones === link.zones && JSON.stringify(l.any) === JSON.stringify(link.any));
        if (same) {
            same.need ||= link.need;
            same.count = Math.max(same.count, link.count);
        } else links.push(link);
    };

    // A Spell or Trap's own activation: what it can't be played without.
    const playing = new Set<string>();
    if (!isMonster) for (const chunk of text.split(/Effect\.CreateEffect\(/).slice(1)) {
        if (!/EFFECT_TYPE_ACTIVATE/.test(chunk)) continue;
        for (const m of chunk.split(/\bRegisterEffect\(/)[0]!.matchAll(/Set(?:Condition|Cost|Target)\(s\.(\w+)\)/g)) playing.add(m[1]!);
    }
    const sure = new Set<Link>(), called: Clause[] = [];
    /** Whether all it does on the rival's side is to cards of one kind or name (Dragon Piper). */
    let narrow: boolean | null = null;

    // Every search of its owner's own zones, in the function it's in.
    for (const [name, body] of functions) {
        for (const m of body.matchAll(/Duel\.(\w+)\(/g)) {
            const call = m[1]!;
            const args = callArgs(body, m.index + m[0].length);
            const look = LOOKS[call];
            if (look) {
                if (!/^(tp|\w+:GetControler\(\)|e:GetHandlerPlayer\(\))$/.test(args[look.own - 1] ?? 'tp')) continue;
                const own = number(args[look.own] ?? '', s.known) ?? 0;
                const rival = number(args[look.own + 1] ?? '', s.known) ?? 0;
                // `Card.IsSetCard` with what it tests for at the end of the call.
                const plain = /^Card\.(Is\w+)$/.exec(args[look.filter] ?? ''), after = args.slice(look.own + (look.count === null ? 3 : 5));
                const any = plain && after.length ? [testClause(plain[1]!, after, s)] : filterClauses(args[look.filter] ?? '', s);
                if (rival & (FIELD_ZONES | ZONE.GRAVE)) narrow = (narrow ?? true) && any.every((c) => c.codes || c.race);
                if (own === ZONE.EXTRA && !extra && call.startsWith('IsExisting')) called.push(...any);
                if (!own || (own & ZONE.EXTRA && !(own & ~ZONE.EXTRA))) continue;
                // The chk line of a target or cost: without one, the effect can't be used (one on the rival's side will do).
                const need = call.startsWith('IsExisting') && !(rival & (FIELD_ZONES | ZONE.GRAVE)) && !/\bor\b/.test(body.slice(0, m.index).split('\n').pop() ?? '');
                const near = `${body}\n${args[look.filter]?.startsWith('s.') ? functions.get(args[look.filter]!.slice(2)) ?? '' : ''}`;
                add({ role: roleOf(own, near), zones: own, any, count: look.count === null ? 1 : Number(args[look.count]) || 1, need });
                if (need && playing.has(name)) sure.add(links.at(-1)!);
            } else if (/^(Check|Select)ReleaseGroup/.test(call)) {
                const at = args.findIndex((a) => /^(s\.|aux\.|Card\.|function)/.test(a));
                if (at >= 0) add({ role: 'cost', zones: ZONE.MZONE, any: filterClauses(args[at]!, s), count: Number(args[at + 1]) || 1, need: true });
            }
        }
    }

    // What a monster that only comes out by its own way asks of the Graveyard: a LIGHT and a DARK (the Chaos monsters), or so many of a kind.
    if (isMonster && /EFFECT_SPSUMMON_PROC\b/.test(text) && /IsAbleToRemoveAsCost/.test(text) && /LOCATION_GRAVE/.test(text)) {
        const both = /ATTRIBUTE_LIGHT/.test(text) && /ATTRIBUTE_DARK/.test(text);
        if (both) for (const attribute of [16, 32]) add({ role: 'cost', zones: ZONE.GRAVE, any: [{ attribute, types: [T.MONSTER] }], count: 1, need: true });
        else for (const l of links) if (l.role === 'cost' && l.zones & ZONE.GRAVE && isParticular(l)) l.need = true;
    }

    // A monster that destroys itself unless something is there (a field Spell, a card by name, one of a kind): it's only as good as that is likely.
    if (isMonster) for (const any of staysWith(s)) add({ role: 'use', zones: ZONE.HAND | ZONE.MZONE, any, count: 1, need: true });

    // One piece of Exodia is worth nothing without the other four.
    if (EXODIA.includes(code)) for (const other of EXODIA) if (other !== code) add({ role: 'use', zones: ZONE.HAND, any: [{ codes: [other] }], count: 1, need: true });

    // A monster that comes out by giving up cards named one by one (Gate Guardian): it needs each of them.
    for (const m of (functions.get('spcon') ?? '').matchAll(/:Filter\(Card\.IsCode,\s*nil,\s*(\w+)\)/g)) {
        const named = number(m[1]!, s.known);
        if (named) add({ role: 'cost', zones: ZONE.MZONE, any: [{ codes: [named] }], count: 1, need: true });
    }

    // A Spell or Trap that waits for something to happen to one of its owner's cards of a kind (D - Counter: an attack on a Destiny HERO).
    if (!isMonster) for (const m of text.matchAll(/SetCondition\(s\.(\w+)\)/g)) {
        const own = functions.get(m[1]!) ?? '', said = own + [...own.matchAll(/s\.(\w+)/g)].map((x) => functions.get(x[1]!) ?? '').join('\n');
        if (!/:Is(Previous)?Controler\(tp\)/.test(said) || /IsControler\(1-tp\)/.test(said)) continue;
        for (const t of said.matchAll(/(?<!not \w*):(Is(?:Previous)?(?:SetCard|Race|Code|Attribute)(?:OnField)?)\(([^)]*)\)/g)) {
            const c = testClause(t[1]!.replace(/Previous|OnField/g, ""), t[2]!.split(','), s);
            if (!Object.keys(c).length) continue;
            add({ role: 'use', zones: ZONE.MZONE, any: [{ ...c, types: [T.MONSTER] }], count: 1, need: true });
            sure.add(links.at(-1)!);
        }
    }

    // What it makes stronger: a field-wide boost for some of its owner's monsters, or an equip.
    for (const chunk of text.split(/Effect\.CreateEffect\(/).slice(1)) {
        const effect = chunk.split(/\bRegisterEffect\(/)[0]!;
        if (!/EFFECT_TYPE_FIELD/.test(effect) || !/SetTargetRange\(\s*LOCATION_(MZONE|HAND|ONFIELD)/.test(effect) || !/EFFECT_(UPDATE_ATTACK|UPDATE_DEFENSE|DECREASE_TRIBUTE|INDESTRUCTABLE\w*|PIERCE|EXTRA_ATTACK|CANNOT_BE_EFFECT_TARGET|CANNOT_BE_BATTLE_TARGET|EXTRA_SUMMON_COUNT|DIRECT_ATTACK)/.test(effect)) continue;
        const at = effect.indexOf('SetTarget(');
        const target = at >= 0 ? callArgs(effect, at + 10)[0] ?? '' : '';
        let any = target ? filterClauses(target.replace('TargetBoolFunction', 'FilterBoolFunction'), s) : [{}];
        // Umi: the boost works out from the monster's Type.
        const value = /SetValue\(s\.(\w+)\)/.exec(effect);
        const plus = value && /\w+&\(?([A-Z_|]+)\)?\s*(?:>|~=)\s*0\s*then\s*return\s*(\d+)/.exec((functions.get(value[1]!) ?? '').replace(/\n/g, ' '));
        if (plus) {
            const v = number(plus[1]!, s.known);
            if (v) any = [plus[1]!.startsWith('ATTRIBUTE') ? { attribute: v } : { race: v }];
        }
        add({ role: 'boost', zones: ZONE.MZONE, any, count: 1, need: false });
    }
    const equip = text.indexOf('AddEquipProcedure(');
    if (equip >= 0) {
        const args = callArgs(text, equip + 18);
        if (args[1] !== '1') add({ role: 'equip', zones: ZONE.MZONE, any: filterClauses(args[2] ?? '', s), count: 1, need: true });
    }

    // Ritual Spells: the monsters they bring out.
    for (const m of text.matchAll(/Ritual\.(\w+)\(/g)) {
        const args = callArgs(text, m.index + m[0].length);
        if (!/^(Add|Create)/.test(m[1]!)) continue;
        const named = /\{([^}]*)\}/.exec(args[0] ?? '');
        let any: Clause[];
        if (/Code$/.test(m[1]!)) {
            const codes = args.slice(3).map((a) => number(a, s.known)).filter((v): v is number => (v ?? 0) > 1000);
            any = codes.length ? [{ codes }] : [{}];
        } else if (named) {
            const filter = /filter\s*=\s*([\s\S]+?)(?=,\s*\w+\s*=|$)/.exec(named[1]!);
            any = filterClauses(filter?.[1] ?? '', s);
        } else any = filterClauses(args.find((a) => /^(s\.|aux\.)/.test(a)) ?? '', s);
        add({ role: 'ritual', zones: ZONE.HAND, any: any.map((c) => ({ ...c, types: [...(c.types ?? []), T.RITUAL] })), count: 1, need: true });
    }

    const fuses = /Fusion\.(CreateSummonEff|RegisterSummonEff)/.test(text);
    const special = !extra && isMonster && /EnableReviveLimit|EnableUnsummonable|EFFECT_CANNOT_SUMMON\b|EFFECT_SPSUMMON_CONDITION/.test(text) && !/EFFECT_LIMIT_SUMMON_PROC/.test(text);
    const selfSummon = /EFFECT_SPSUMMON_PROC\b/.test(text) || /SpecialSummon\((c|e:GetHandler\(\))\s*,/.test(text);

    const harms = (c: string) => text.includes(`CATEGORY_${c}`);
    const rivalField = /(?:\b0|LOCATION_MZONE|LOCATION_ONFIELD),\s*(?:LOCATION_MZONE|LOCATION_ONFIELD)\b|IsControler\(1-tp\)|EVENT_ATTACK_ANNOUNCE|EVENT_BE_BATTLE_TARGET|EVENT_(SPSUMMON|FLIP_SUMMON|SUMMON)_SUCCESS|GetAttacker\(\)|GetAttackTarget\(\)|GetBattleTarget\(\)/.test(text);
    const removes = /CATEGORY_(DESTROY|REMOVE|TOHAND|TODECK|TOGRAVE)\b/.test(text) && /Duel\.(Destroy|Remove|SendtoHand|SendtoDeck|SendtoGrave)\((?!c,)/.test(text) && rivalField;
    const spellTraps = /IsSpellTrap|TYPE_SPELL\s*[+|]\s*TYPE_TRAP|TYPE_TRAP\s*[+|]\s*TYPE_SPELL/.test(text);
    const onlyBackrow = spellTraps && !/LOCATION_MZONE|IsMonster|TYPE_MONSTER|EVENT_ATTACK_ANNOUNCE|EVENT_BE_BATTLE_TARGET/.test(text);
    const groups = /GetMatchingGroup\([^)]*(?:0|LOCATION_MZONE|LOCATION_ONFIELD),\s*(?:LOCATION_MZONE|LOCATION_ONFIELD)/.test(text) || /GetFieldGroup\(tp,\s*(?:0|LOCATION_\w+),\s*LOCATION_(?:MZONE|ONFIELD)/.test(text);
    const draws = [...text.matchAll(/CATEGORY_DRAW,\s*nil,\s*0,\s*(tp|PLAYER_ALL),\s*(\d+)/g)].map((m) => (m[1] === 'tp' ? Number(m[2]) : 0));
    // (A card for the rival is no card drawn.)
    const theirs = /CATEGORY_DRAW,\s*nil,\s*0,\s*1-tp/.test(text);

    const does: Profile['does'] = {
        // (Not what only ever takes the smallest monsters, or one kind of card.)
        removal: (removes && !onlyBackrow) && narrow !== true && !/Is(Attack|Defense)Below\(500\)|Get(Attack|Defense)\(\)\s*<=\s*500\b/.test(text),
        wipe: (removes && groups && !onlyBackrow && !/Select(MatchingCard|Target)\(/.test(text)) && narrow !== true,
        backrow: removes && /LOCATION_(ONFIELD|SZONE)/.test(text) && (spellTraps || /LOCATION_ONFIELD/.test(text)) || (/TYPE_TRAP/.test(text) && /EFFECT_(DISABLE|CANNOT_TRIGGER|CANNOT_ACTIVATE)\b/.test(text) && !/CATEGORY_/.test(text)),
        draw: draws.length ? Math.max(...draws) : harms('DRAW') && !theirs ? 1 : 0,
        search: links.some((l) => l.zones & ZONE.DECK && l.role !== 'mill'),
        revive: links.some((l) => l.zones & ZONE.GRAVE && l.role === 'summon'),
        negate: /CATEGORY_(NEGATE|DISABLE_SUMMON)|Duel\.NegateAttack/.test(text),
        steal: harms('CONTROL') || /EFFECT_SET_CONTROL/.test(text),
        discards: /CATEGORY_HANDES/.test(text) && /1-tp/.test(text),
        burn: harms('DAMAGE') || /Duel\.Damage\(1-tp/.test(text),
        heal: harms('RECOVER'),
        boost: links.some((l) => l.role === 'boost' || l.role === 'equip') || /CATEGORY_ATKCHANGE|EFFECT_UPDATE_ATTACK/.test(text) && !losesAttack(text),
        protects: /EFFECT_INDESTRUCTABLE|EFFECT_CANNOT_BE_EFFECT_TARGET|EFFECT_IMMUNE_EFFECT|EFFECT_DESTROY_REPLACE/.test(text),
        stopsAll: !isMonster && /EFFECT_CANNOT_ATTACK\)[\s\S]{0,160}SetTargetRange\(LOCATION_MZONE,\s*LOCATION_MZONE\)/.test(text) ? Number(/(?:GetLevel\(\)\s*>=\s*|IsLevelAbove\()(\d+)/.exec(text)?.[1] ?? 1) : 0,
        stall: (/EFFECT_SET_POSITION\)/.test(text) && /SetTargetRange\(LOCATION_MZONE,\s*LOCATION_MZONE\)/.test(text)) || /EFFECT_(CANNOT_ATTACK\w*|AVOID_BATTLE_DAMAGE|CANNOT_SELECT_BATTLE_TARGET)/.test(text) && /SetTargetRange\(\s*(0|LOCATION_MZONE|1)\s*,/.test(text),
        fuses,
        answers: !isMonster ? (data.type & T.TRAP) !== 0 || (data.type & T.QUICKPLAY) !== 0 : /EFFECT_TYPE_QUICK_O/.test(text),
        handCost: /DiscardHand|IsDiscardable|Cost\.Discard/.test(text),
        loads: links.some((l) => l.role === 'mill') || /DiscardHand\(tp|IsDiscardable|Cost\.Discard|DiscardDeck(AsCost)?\(tp/.test(text),
        banishes: /IsAbleToRemoveAsCost/.test(text) && /LOCATION_GRAVE/.test(text) || (/EFFECT_TO_GRAVE_REDIRECT/.test(text) && /SetTargetRange\(/.test(text) && /LOCATION_REMOVED/.test(text)),
        usesBanished: /(tp|\b0),\s*LOCATION_REMOVED|LOCATION_REMOVED\s*,\s*(0|LOCATION_REMOVED)|EVENT_REMOVE\b/.test(text),
    };

    // A Spell or Trap with several effects isn't dead without what one of them looks for.
    if (!isMonster && effects > 2) for (const l of links) if (!sure.has(l) && l.role !== 'equip' && l.role !== 'ritual') l.need = false;

    return {
        code, canon: canonOf(engine, code), type: data.type, level: data.level, atk: Math.max(0, data.attack), def: Math.max(0, data.defense), race: Number(data.race), attribute: data.attribute,
        gamble: /^s\.toss_(coin|dice)\s*=\s*true/m.test(text), sets: data.setcodes, extra, special, selfSummon, links, only: onlyWith(s), calls: called.length && !does.fuses ? { any: called, all: (/^function s\.initial_effect\(c\)([\s\S]*?)^end/m.exec(text)?.[1] ?? '').split('Effect.CreateEffect(').length === 2 } : null, does, drawback: isMonster ? drawbackOf(text) : 0, recipe: extra ? recipeOf(s, data.type, data.level) : null,
    };
}

/** All its script ever does to an attack is take from its own. */
const losesAttack = (text: string): boolean => {
    const values = [...text.matchAll(/EFFECT_UPDATE_ATTACK\)[\s\S]*?SetValue\(([^)]*)\)/g)].map((m) => m[1]!);
    return values.length > 0 && values.every((v) => /^-\d/.test(v)) && !/1-tp|SetTargetRange/.test(text);
};

function drawbackOf(text: string): number {
    // What it's under from the start, on itself alone. (Not attacking in the turn it uses its effect is that effect's price.)
    const always = /^function s\.initial_effect\(c\)([\s\S]*?)^end/m.exec(text)?.[1] ?? '';
    const own = (code: string) => new RegExp(`SetType\\(EFFECT_TYPE_SINGLE\\)(?:(?!CreateEffect)[\\s\\S])*?SetCode\\(${code}\\)`).test(always);
    let d = 0;
    if (/GetAttackedCount\(\)\s*>\s*0/.test(text) && /ChangePosition\((c|e:GetHandler\(\)),\s*POS_FACEUP_DEFENSE/.test(text)) d += 1;
    if (/SetLP\(tp,[^\n]*GetLP\(tp\)\s*\/\s*2/.test(text)) d += 1;
    if (/CATEGORY_DRAW,\s*nil,\s*0,\s*1-tp/.test(text)) d += 1;
    if (own('EFFECT_ATTACK_COST')) d += 0.5;
    if (own('EFFECT_CANNOT_DIRECT_ATTACK')) d += 0.5;
    if (own('EFFECT_CANNOT_ATTACK(_ANNOUNCE)?')) d += 0.5;
    if (own('EFFECT_MUST_ATTACK')) d += 0.4;
    if (/EFFECT_SELF_DESTROY\)/.test(text)) d += 0.4;
    if (/PHASE_(STANDBY|END)\)/.test(text) && /Duel\.PayLPCost\(tp/.test(text)) d += 0.5;
    if (/Duel\.Damage\(tp,/.test(text)) d += 0.4;
    if (losesAttack(text)) d += 0.3;
    return Math.min(1.5, d);
}

/** Whether a monster gives its player anything but its attack and defense. */
export const helps = (p: Profile): boolean => {
    const d = p.does;
    return p.selfSummon || (p.type & (T.TUNER | T.PENDULUM)) !== 0 || d.removal || d.wipe || d.backrow || d.draw > 0 || d.search || d.revive || d.negate || d.steal || d.discards || d.burn || d.heal || d.boost || d.protects || d.stall || d.fuses || d.answers || d.loads || d.usesBanished;
};

/** What a self-destroying monster stays for: its condition is that there's none of it. (Each of the list is asked for; any clause of one will do.) */
function staysWith(s: Script): Clause[][] {
    const out: Clause[][] = [];
    for (const m of s.text.matchAll(/EFFECT_SELF_DESTROY\)(?:(?!CreateEffect)[\s\S])*?SetCondition\(s\.(\w+)\)/g)) {
        const body = s.functions.get(m[1]!) ?? '', any: Clause[] = [];
        for (const x of body.matchAll(/not\s*\(?\s*Duel\.(IsExistingMatchingCard|IsEnvironment)\(/g)) {
            const args = callArgs(body, x.index + x[0].length);
            if (x[1] === 'IsEnvironment') { const code = number(args[0] ?? '', s.known); if (code) any.push({ codes: [code] }); continue; }
            if (/LOCATION_FZONE/.test(body)) { any.push({ types: [T.FIELD] }); continue; }
            const plain = /^Card\.(Is\w+)$/.exec(args[0] ?? '');
            any.push(...(plain && args.length > 6 ? [testClause(plain[1]!, args.slice(6), s)] : filterClauses(args[0] ?? '', s)));
        }
        if (any.length && any.every((c) => Object.keys(c).length)) out.push(any);
    }
    return out;
}

/** The monsters a self-destroying one bears beside it: its condition looks for any that is "not" of them. */
function onlyWith(s: Script): Clause[] | null {
    const when = /EFFECT_SELF_DESTROY\)[\s\S]*?SetCondition\(s\.(\w+)\)/.exec(s.text)?.[1];
    const looks = when && /IsExistingMatchingCard\(s\.(\w+),[^,]+,LOCATION_MZONE,0,1,nil\)/.exec(s.functions.get(when) ?? '')?.[1];
    const set = looks && /not c:IsSetCard\((\w+)\)/.exec(s.functions.get(looks) ?? '')?.[1], code = set ? number(set, s.known) : null;
    return code ? [{ sets: [code] }] : null;
}

function recipeOf(s: Script, type: number, level: number): Recipe {
    const { text } = s;
    const at = (name: string) => {
        const i = text.indexOf(name);
        return i < 0 ? null : callArgs(text, i + name.length);
    };
    const part = (a: string): Clause[] => {
        const v = number(a, s.known);
        return v !== null ? [{ codes: [v] }] : filterClauses(a, s).map((c) => ({ ...c, types: [...(c.types ?? []), T.MONSTER] }));
    };
    if (type & T.FUSION) {
        let args = at('Fusion.AddProcMix(');
        if (args) return { kind: 'fusion', parts: args.slice(3).filter((a) => a).map((a) => (a.startsWith('{') ? a.slice(1, -1).split(',').flatMap((x) => part(x.trim())) : part(a))) };
        args = at('Fusion.AddProcMixN(');
        if (args) {
            const parts: Clause[][] = [];
            for (let i = 3; i + 1 < args.length; i += 2) for (let n = 0; n < (Number(args[i + 1]) || 1); n++) parts.push(part(args[i]!));
            return { kind: 'fusion', parts };
        }
        args = at('Fusion.AddProcMixRep(');
        if (args) return { kind: 'fusion', parts: [...Array.from({ length: Math.max(1, Number(args[5]) || 1) }, () => part(args![3]!)), ...args.slice(6).map(part)] };
        return { kind: 'other' };
    }
    if (type & T.SYNCHRO) {
        const args = at('Synchro.AddProcedure(');
        if (!args) return { kind: 'other' };
        return { kind: 'synchro', level, tuner: filterClauses(args[1] ?? '', s), others: filterClauses(args[4] ?? '', s), minOthers: Number(args[5]) || 1 };
    }
    if (type & T.XYZ) {
        const args = at('Xyz.AddProcedure(');
        if (!args) return { kind: 'other' };
        return { kind: 'xyz', rank: Number(args[2]) || level, of: filterClauses(args[1] ?? '', s), count: Number(args[3]) || 2 };
    }
    return { kind: 'other' };
}

// --- Fitting ------------------------------------------------------------------------------------------

const inSet = (sets: readonly number[], want: number) => sets.some((x) => (x & 0xfff) === (want & 0xfff) && ((x & want) & 0xf000) === (want & 0xf000));

export function fits(c: Clause, p: Profile): boolean {
    if (c.codes && !c.codes.includes(p.code) && !c.codes.includes(p.canon)) return false;
    if (c.types && !c.types.every((t) => p.type & t)) return false;
    if (c.notTypes && p.type & c.notTypes) return false;
    if (c.race && !(p.race & c.race)) return false;
    if (c.attribute && !(p.attribute & c.attribute)) return false;
    if (c.sets && !c.sets.some((x) => inSet(p.sets, x))) return false;
    if (c.minLevel !== undefined && p.level < c.minLevel) return false;
    if (c.maxLevel !== undefined && p.level > c.maxLevel) return false;
    if (c.minAtk !== undefined && p.atk < c.minAtk) return false;
    if (c.maxAtk !== undefined && p.atk > c.maxAtk) return false;
    return true;
}
export const fitsAny = (any: readonly Clause[], p: Profile): boolean => any.some((c) => fits(c, p));

/** Whether a link asks for particular cards (a Type, an archetype, a name), not just any monster or Spell. */
export const isParticular = (l: Link): boolean => l.any.every((c) => c.codes || c.sets || c.race || c.attribute || (c.types ?? []).some((t) => !(t & (T.MONSTER | T.SPELL | T.TRAP))));
