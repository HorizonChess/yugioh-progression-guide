// The engine's questions, as the prompts a player answers.
import { OcgLocation as L, OcgMessageType as M, OcgPosition as P, OcgResponseType as R, SelectBattleCMDAction as B, SelectIdleCMDAction as I, type OcgCardLoc, type OcgMessage } from 'ocgcore-wasm';
import type { ActionVerb, DuelAnswer, PlaceZone, DuelPrompt, Side } from '@ygo/shared';
import { ATTRIBUTES, FIELD_LOCATIONS, POSITION_LABEL, RACES, faceUp, openZones, zoneOf } from './session-board';
import { positionOf, ref } from './session-views';
import { DuelSession, HINT_ATTACK_TARGET, OPCODE_ISTYPE, OPTION_HINTS, Question, Team, counterSplits } from './session';

export function ask(s: DuelSession, m: OcgMessage): Question | null {
    if (!('player' in m)) return null;
    const team = m.player as Team;
    const describe = (d: bigint) => s.engine.describe(d) || undefined;
    const q = (prompt: DuelPrompt, toResponse: Question['toResponse']): Question => ({ team, prompt, toResponse });
    const choice = (a: DuelAnswer) => (a.kind === 'choice' ? a.id : null);
    const many = (a: DuelAnswer) => (a.kind === 'many' ? a.ids : null);
    const inRange = (ids: number[] | null, n: number, min: number, max: number) =>
        ids && ids.length >= min && ids.length <= max && new Set(ids).size === ids.length && ids.every((i) => i >= 0 && i < n) ? ids : null;

    switch (m.type) {
        case M.SELECT_IDLECMD: {
            const groups: [I, ActionVerb, OcgCardLoc[]][] = [
                [I.SELECT_SUMMON, 'summon', m.summons], [I.SELECT_SPECIAL_SUMMON, 'special', m.special_summons],
                [I.SELECT_POS_CHANGE, 'reposition', m.pos_changes], [I.SELECT_MONSTER_SET, 'set', m.monster_sets],
                [I.SELECT_SPELL_SET, 'set-spell', m.spell_sets], [I.SELECT_ACTIVATE, 'activate', m.activates],
            ];
            const actions = groups.flatMap(([action, verb, list]) => list.map((c, index) => {
                const r = ref(s, c, action * 1000 + index, team);
                const text = 'description' in c ? describe((c as { description: bigint }).description) : undefined;
                return { id: r.id, uid: r.uid, code: s.show(c.code), where: r.where, verb, ...(text ? { text } : {}) };
            }));
            const next = [...(m.to_bp ? [{ id: I.TO_BP * 1000, to: 'BP' as const }] : []), ...(m.to_ep ? [{ id: I.TO_EP * 1000, to: 'EP' as const }] : [])];
            const ids = new Set([...actions.map((a) => a.id), ...next.map((n) => n.id)]);
            return q({ kind: 'actions', phase: 'main', actions, next }, (a) => {
                const id = choice(a);
                if (id === null || !ids.has(id)) return null;
                const action = Math.floor(id / 1000) as I;
                return { type: R.SELECT_IDLECMD, action, index: action === I.TO_BP || action === I.TO_EP ? null : id % 1000 };
            });
        }
        case M.SELECT_BATTLECMD: {
            const actions = [
                ...m.chains.map((c, index) => {
                    const r = ref(s, c, B.SELECT_CHAIN * 1000 + index, team);
                    const text = describe(c.description);
                    return { id: r.id, uid: r.uid, code: s.show(c.code), where: r.where, verb: 'activate' as const, ...(text ? { text } : {}) };
                }),
                ...m.attacks.map((c, index) => {
                    const r = ref(s, c, B.SELECT_BATTLE * 1000 + index, team);
                    return { id: r.id, uid: r.uid, code: s.show(c.code), where: r.where, verb: c.can_direct ? ('attack-direct' as const) : ('attack' as const) };
                }),
            ];
            const next = [...(m.to_m2 ? [{ id: B.TO_M2 * 1000, to: 'M2' as const }] : []), ...(m.to_ep ? [{ id: B.TO_EP * 1000, to: 'EP' as const }] : [])];
            const ids = new Set([...actions.map((a) => a.id), ...next.map((n) => n.id)]);
            return q({ kind: 'actions', phase: 'battle', actions, next }, (a) => {
                const id = choice(a);
                if (id === null || !ids.has(id)) return null;
                const action = Math.floor(id / 1000) as B;
                return { type: R.SELECT_BATTLECMD, action, index: action === B.TO_M2 || action === B.TO_EP ? null : id % 1000 };
            });
        }
        case M.SELECT_CHAIN: {
            // A forced list at a phase mixes what must happen (an upkeep, a mandatory trigger) with
            // what could be activated then: a Set or hand card is always the latter, and so is a
            // face-up card whose script has only optional effects for a phase. If that leaves
            // nothing, the list is taken as the engine gave it: all of it must happen.
            const optional = m.selects.map((c) => c.location === L.HAND || (FIELD_LOCATIONS.has(c.location) && !faceUp(positionOf(s, c))) || !s.engine.mandatoryInPhase(c.code));
            const mixed = m.forced && optional.some(Boolean) && !optional.every(Boolean);
            const options = m.selects.map((c, i) => {
                const r = ref(s, c, i, team);
                const text = describe(c.description);
                return { id: i, uid: r.uid, code: s.show(c.code), where: r.where, ...(text ? { text } : {}), ...(m.forced && !(mixed && optional[i]) ? { must: true } : {}) };
            });
            const pass = m.forced ? null : 1 << 20;
            // One question per moment, listing every card you can legally use then; none if there's
            // nothing (the engine offers only what's legal, and gives priority: after a play, the other
            // player answers first). Beyond that, a window is worth asking about:
            // - with a chain: always, if you can add to it. Its newest link is the rival's (respond to
            //   it), or yours and the rival passed (chain a second card of yours on top);
            // - without one: never on your own turn (cards you can use then are offered as actions,
            //   like an attack), and on theirs only after their play, when the engine flags a card of
            //   yours as made for the moment (spe_count: Trap Hole on a summon);
            // - in a battle's damage step, once per card per attack, where it counts: not at its start
            //   (anything usable then still is right before damage calculation), and Lily, usable only
            //   during the calculation, then.
            // Optional triggers ("you can...") are asked separately, so none is lost by passing here.
            const top = s.chain[s.chain.length - 1];
            const fresh = s.damageStep && Number(m.hint_timing) !== 0 ? options.map((o) => `${o.uid}:${o.text ?? ''}`).filter((k) => !s.damageOffered[team].has(k)) : [];
            fresh.forEach((k) => s.damageOffered[team].add(k));
            // A card that answers what just happened (Michizure, when your monster went to the
            // Graveyard) has only s moment, whoever's turn it is and whoever played last.
            const answering = m.spe_count > 0 && m.selects.some((c) => s.engine.answersEvents(c.code));
            // An optional trigger that came with others at the same moment (Black Luster Soldier's
            // second attack, as the Magician of Faith it attacked flips) is offered here, not as a
            // yes/no of its own: s is its only chance, so it's asked.
            const trigger = s.optionalTriggerIn(m);
            const quiet = !m.forced && (!options.length || (!top && !fresh.length && !answering && !trigger && (s.turnPlayer === team || m.spe_count === 0 || s.lastActor === team)));
            const ask = !top && !m.forced ? s.askFor(team, Number(m.hint_timing) | Number(m.hint_timing_other), answering) : null;
            const triggered = trigger ? options.find((o) => s.engine.optionalTrigger(o.code)) : undefined;
            return q({ kind: 'chain', forced: m.forced, options, pass, ...(quiet ? { quiet } : {}), ...(ask ? { ask } : {}), ...(triggered && !m.forced ? { trigger: triggered.id } : {}) }, (a) => {
                const id = choice(a);
                if (id === null) return null;
                if (id === pass) return { type: R.SELECT_CHAIN, index: null };
                return id >= 0 && id < options.length ? { type: R.SELECT_CHAIN, index: id } : null;
            });
        }
        case M.SELECT_CARD:
        case M.SELECT_TRIBUTE: {
            const tribute = m.type === M.SELECT_TRIBUTE;
            const attack = !tribute && s.selectHintCode[team] === HINT_ATTACK_TARGET;
            s.selectHintCode[team] = 0;
            const cards = m.selects.map((c, i) => ref(s, c, i, team));
            const title = tribute ? `Choose ${m.min === m.max ? m.min : `${m.min} to ${m.max}`} monster${m.max > 1 ? 's' : ''} to Tribute` : hintTitle(s, m.min, m.max, team);
            return q({ kind: 'cards', title, min: m.min, max: m.max, cancel: m.can_cancel, cards, ...(tribute ? { tribute } : {}), ...(attack ? { attack } : {}) }, (a) => {
                if (a.kind === 'cancel') return m.can_cancel ? (tribute ? { type: R.SELECT_TRIBUTE, indicies: null } : { type: R.SELECT_CARD, indicies: null }) : null;
                // Tribute counts in "release" units; the engine checks the total and asks again if it's wrong.
                const ids = inRange(many(a), cards.length, tribute ? 1 : m.min, m.max);
                if (!ids) return null;
                return tribute ? { type: R.SELECT_TRIBUTE, indicies: ids } : { type: R.SELECT_CARD, indicies: ids };
            });
        }
        case M.SELECT_UNSELECT_CARD: {
            const cards = m.select_cards.map((c, i) => ref(s, c, i, team));
            const chosen = m.unselect_cards.map((c, i) => ref(s, c, m.select_cards.length + i, team));
            return q({ kind: 'cards', title: hintTitle(s, m.min, m.max, team), min: m.min, max: m.max, cancel: m.can_cancel, cards, step: { chosen, canFinish: m.can_finish } }, (a) => {
                if (a.kind === 'done') return m.can_finish ? { type: R.SELECT_UNSELECT_CARD, index: null } : null;
                if (a.kind === 'cancel') return m.can_cancel ? { type: R.SELECT_UNSELECT_CARD, index: null } : null;
                const id = choice(a);
                return id !== null && id >= 0 && id < cards.length + chosen.length ? { type: R.SELECT_UNSELECT_CARD, index: id } : null;
            });
        }
        case M.SELECT_SUM: {
            const all = [...m.selects_must, ...m.selects];
            const cards = all.map((c, i) => ref(s, c, i, team));
            return q({ kind: 'cards', title: `Choose cards that add up to ${m.amount}`, min: m.min || 1, max: m.max || all.length, cancel: false, cards, sum: m.amount }, (a) => {
                const ids = inRange(many(a), cards.length, 1, cards.length);
                return ids ? { type: R.SELECT_SUM, indicies: ids } : null;
            });
        }
        case M.SELECT_EFFECTYN:
        case M.SELECT_YESNO: {
            const code = m.type === M.SELECT_EFFECTYN ? m.code : undefined;
            // The engine's own question templates ("Activate the Trigger Effect of "%ls" from [%ls]?")
            // read better in plain words; a card's own question text is kept as written.
            const own = describe(m.description);
            const text = own && !own.includes('%ls') ? own : code ? `Activate the effect of ${s.engine.name(code)}?` : own ? own.replace(/\[?%ls\]?/g, '') : 'Yes or no?';
            return q({ kind: 'yesno', title: text, ...(code ? { code: s.show(code) } : {}) }, (a) => {
                const id = choice(a);
                if (id !== 0 && id !== 1) return null;
                return m.type === M.SELECT_EFFECTYN ? { type: R.SELECT_EFFECTYN, yes: id === 1 } : { type: R.SELECT_YESNO, yes: id === 1 };
            });
        }
        case M.SELECT_OPTION: {
            const options = m.options.map((d, i) => ({ id: i, text: describe(d) ?? `Option ${i + 1}` }));
            // Heads or Tails: a coin is about to be tossed and s player calls it.
            const heads = options.findIndex((o) => o.text === 'Heads');
            const coin = heads >= 0 && options.some((o) => o.text === 'Tails');
            s.calling = coin ? { team: m.player as Team, heads } : null;
            // What the choice is for, when the card said ("Declare 1 card type": Reversal Quiz).
            const hinted = OPTION_HINTS.has(s.selectHintCode[team]) ? s.selectHint[team].replace(/^Select /, 'Choose ') : '';
            s.selectHint[team] = '';
            s.selectHintCode[team] = 0;
            return q({ kind: 'option', title: coin ? 'Call the coin toss' : hinted || 'Choose one', options }, (a) => {
                const id = choice(a);
                return id !== null && id >= 0 && id < options.length ? { type: R.SELECT_OPTION, index: id } : null;
            });
        }
        case M.SELECT_POSITION: {
            const options = [P.FACEUP_ATTACK, P.FACEDOWN_ATTACK, P.FACEUP_DEFENSE, P.FACEDOWN_DEFENSE].filter((p) => m.positions & p).map((p) => ({ id: p, label: POSITION_LABEL[p]! }));
            return q({ kind: 'position', code: s.show(m.code), options }, (a) => {
                const id = choice(a);
                return id !== null && options.some((o) => o.id === id) ? { type: R.SELECT_POSITION, position: id as P } : null;
            });
        }
        case M.SORT_CARD: {
            const cards = m.cards.map((c, i) => ref(s, c, i, team));
            const n = cards.length;
            return q({ kind: 'cards', title: 'Put them in order: the first you choose goes on top', min: n, max: n, cancel: false, cards, ordered: true }, (a) => {
                const ids = many(a);
                if (!ids || ids.length !== n || new Set(ids).size !== n || ids.some((i) => i < 0 || i >= n)) return null;
                // The engine wants each card's place in the new order.
                const order = Array<number>(n);
                ids.forEach((card, place) => (order[card] = place));
                return { type: R.SORT_CARD, order };
            });
        }
        case M.SELECT_COUNTER: {
            const have = m.cards.map((c) => (c as unknown as { count: number }).count ?? 0);
            const splits = counterSplits(m.count, have);
            const label = (split: number[]) => split.flatMap((k, i) => (k ? [`${k} from ${s.engine.name(m.cards[i]!.code)}${m.cards.filter((c) => c.code === m.cards[i]!.code).length > 1 ? ` (${zoneOf(m.cards[i]!.location, m.cards[i]!.sequence)})` : ''}`] : [])).join(', ');
            const options = splits.map((split, id) => ({ id, text: label(split) }));
            return q({ kind: 'option', title: `Remove ${m.count} counter${m.count > 1 ? 's' : ''}`, options }, (a) => {
                const id = choice(a);
                return id !== null && splits[id] ? { type: R.SELECT_COUNTER, counters: splits[id]! } : null;
            });
        }
        case M.ANNOUNCE_NUMBER: {
            const options = m.options.map((v, i) => ({ id: i, label: String(v) }));
            return q({ kind: 'number', title: 'Declare a number', options }, (a) => {
                const id = choice(a);
                return id !== null && id >= 0 && id < options.length ? { type: R.ANNOUNCE_NUMBER, value: id } : null;
            });
        }
        case M.ANNOUNCE_RACE:
        case M.ANNOUNCE_ATTRIB: {
            const race = m.type === M.ANNOUNCE_RACE;
            const names = race ? RACES : ATTRIBUTES;
            const available = BigInt(m.available);
            const options = names.map((label, i) => ({ id: i, label })).filter((o) => available & (1n << BigInt(o.id)));
            return q({ kind: 'declare', title: `Declare ${m.count > 1 ? m.count : 'a'} ${race ? 'Type' : 'Attribute'}${m.count > 1 ? 's' : ''}`, what: race ? 'type' : 'attribute', count: m.count, options }, (a) => {
                const ids = many(a);
                if (!ids || ids.length !== m.count || ids.some((i) => !options.some((o) => o.id === i))) return null;
                return race ? { type: R.ANNOUNCE_RACE, races: ids.map((i) => 1n << BigInt(i)) as never } : { type: R.ANNOUNCE_ATTRIB, attributes: ids.map((i) => 1 << i) as never };
            });
        }
        case M.SELECT_PLACE:
        case M.SELECT_DISFIELD: {
            const disable = m.type === M.SELECT_DISFIELD;
            const zones = openZones(m.field_mask).map((bit) => {
                const mine = bit < 16, seq = bit % 8, spell = bit % 16 >= 8;
                const zone: PlaceZone['zone'] = !spell ? (seq >= 5 ? 'extra-monster' : 'monster') : seq === 5 ? 'field' : seq >= 6 ? 'pendulum' : 'spell';
                // Extra Monster Zones are one shared row: as the asker sees it, the rival's are mirrored.
                const index = zone === 'extra-monster' ? (mine ? seq - 5 : 6 - seq) : zone === 'pendulum' ? seq - 6 : zone === 'field' ? 0 : seq;
                return { id: bit, side: (mine ? 'me' : 'opp') as Side, zone, index };
            });
            const title = disable ? `Choose ${m.count > 1 ? `${m.count} zones` : 'a zone'} to block` : `Choose ${m.count > 1 ? `${m.count} zones` : 'a zone'} for the card`;
            return q({ kind: 'place', title, count: m.count, disable, zones }, (a) => {
                const ids = a.kind === 'many' ? a.ids : a.kind === 'choice' ? [a.id] : null;
                if (!ids || ids.length !== m.count || new Set(ids).size !== ids.length || ids.some((id) => !zones.some((z) => z.id === id))) return null;
                const places = ids.map((bit) => ({ player: bit < 16 ? m.player : 1 - m.player, location: bit % 16 >= 8 ? L.SZONE : L.MZONE, sequence: bit % 8 }));
                return disable ? { type: R.SELECT_DISFIELD, places } : { type: R.SELECT_PLACE, places };
            });
        }
        case M.ANNOUNCE_CARD: {
            // The usual filter is one type of card (Question: a monster): the page can say so.
            const [type, op] = m.opcodes.map((o) => BigInt(o));
            const only = m.opcodes.length === 2 && op === OPCODE_ISTYPE ? (type === 1n ? 'monster' : type === 2n ? 'spell' : type === 4n ? 'trap' : undefined) : undefined;
            return q({ kind: 'card-name', title: only ? `Declare a ${only === 'monster' ? 'monster' : only === 'spell' ? 'Spell' : 'Trap'}'s name` : 'Declare a card name', ...(only ? { only } : {}) }, (a) => {
                if (a.kind !== 'name') return null;
                // By passcode when the page picked the card from a list (one the engine knows), else by its exact name.
                const code = (a.code && s.engine.cardData(a.code) ? a.code : null) ?? s.engine.codeByName(a.name);
                return code ? { type: R.ANNOUNCE_CARD, card: code } : null;
            });
        }
        default:
            return null;
    }
}

/**
 * A pick's title: what the engine said it's for ("Choose the card to Special Summon"), else
 * how many to choose. The engine's hint is used once, by the pick it came before.
 */
export function hintTitle(s: DuelSession, min: number, max: number, team: Team) {
    const hint = s.selectHint[team];
    s.selectHint[team] = '';
    const count = min === max ? `${min}` : `${min} to ${max}`;
    if (!hint || hint.includes('%')) return `Choose ${count} card${max > 1 ? 's' : ''}`;
    const plural = max > 1;
    const text = hint.replace(/^Select /, 'Choose ').replace(/\((s)\)/g, plural ? '$1' : '').replace(/\bits\b/g, plural ? 'their' : 'its');
    return plural ? `${text} (${count})` : text;
}
