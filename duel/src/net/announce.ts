import { OcgMessageType as M, OcgResponseType as R, type OcgMessage, type OcgResponse } from 'ocgcore-wasm';
import type { DuelSession, Team } from '../session';
import type { CardRow } from '../engine';
import { cardRows, poolOrder as pool } from './data';

/*
 * "Declare a card name" (ANNOUNCE_CARD), answered within the engine's filter. The app's plain
 * heuristic names the card the rival shows most, whatever the filter says, and the engine refuses
 * that when the filter rules it out (Prohibition-like cards that ask for "a monster card name", or
 * one not on the field). Here the filter (a little stack program of OPCODE_* values, as ocgcore's
 * is_declarable runs it) is checked first: the rival's most-shown card that passes, else any pool card.
 */

const OP = 0x4000000000000000n;
const TYPE_TOKEN = 0x4000;

function setcodes(row: CardRow): number[] {
    const s = BigInt(row.setcode);
    return [0n, 16n, 32n, 48n].map((k) => Number((s >> k) & 0xffffn)).filter(Boolean);
}
const isSet = (row: CardRow, v: number) => setcodes(row).some((s) => (s & 0xfff) === (v & 0xfff) && (s & v) === v);

/** Whether `code` may be declared under the filter `opcodes`. */
export function declarable(code: number, opcodes: readonly bigint[], rows = cardRows()): boolean {
    const row = rows[String(code)];
    if (!row) return false;
    const stack: bigint[] = [];
    let aliases = false, tokens = false;
    const pop = () => stack.pop() ?? 0n;
    for (const raw of opcodes) {
        const op = BigInt(raw);
        if ((op & 0xc000000000000000n) !== OP) {
            stack.push(op);
            continue;
        }
        switch (op) {
            case 0x4000000000000000n: { const b = pop(), a = pop(); stack.push(a + b); break; }
            case 0x4000000100000000n: { const b = pop(), a = pop(); stack.push(a - b); break; }
            case 0x4000000200000000n: { const b = pop(), a = pop(); stack.push(a * b); break; }
            case 0x4000000300000000n: { const b = pop(), a = pop(); stack.push(b ? a / b : 0n); break; }
            case 0x4000000400000000n: { const b = pop(), a = pop(); stack.push(a && b ? 1n : 0n); break; }
            case 0x4000000500000000n: { const b = pop(), a = pop(); stack.push(a || b ? 1n : 0n); break; }
            case 0x4000000600000000n: stack.push(-pop()); break;
            case 0x4000000700000000n: stack.push(pop() ? 0n : 1n); break;
            case 0x4000000800000000n: { const b = pop(), a = pop(); stack.push(a & b); break; }
            case 0x4000000900000000n: { const b = pop(), a = pop(); stack.push(a | b); break; }
            case 0x4000001000000000n: stack.push(~pop()); break;
            case 0x4000001100000000n: { const b = pop(), a = pop(); stack.push(a ^ b); break; }
            case 0x4000001200000000n: { const b = pop(), a = pop(); stack.push(a << b); break; }
            case 0x4000001300000000n: { const b = pop(), a = pop(); stack.push(a >> b); break; }
            case 0x4000001400000000n: aliases = true; break;
            case 0x4000001500000000n: tokens = true; break;
            case 0x4000010000000000n: { const v = pop(); stack.push(BigInt(code) === v || BigInt(row.alias) === v ? 1n : 0n); break; }
            case 0x4000010100000000n: stack.push(isSet(row, Number(pop())) ? 1n : 0n); break;
            case 0x4000010200000000n: stack.push(BigInt(row.type) & pop() ? 1n : 0n); break;
            case 0x4000010300000000n: stack.push(BigInt(row.race) & pop() ? 1n : 0n); break;
            case 0x4000010400000000n: stack.push(BigInt(row.attribute) & pop() ? 1n : 0n); break;
            case 0x4000010500000000n: stack.push(BigInt(code)); break;
            case 0x4000010600000000n: stack.push(BigInt(setcodes(row)[0] ?? 0)); break;
            case 0x4000010700000000n: stack.push(BigInt(row.type)); break;
            case 0x4000010800000000n: stack.push(BigInt(row.race)); break;
            case 0x4000010900000000n: stack.push(BigInt(row.attribute)); break;
            default: stack.push(op);
        }
    }
    if (stack.length !== 1 || stack[0] === 0n) return false;
    if (!aliases && row.alias) return false;
    if (!tokens && row.type & TYPE_TOKEN) return false;
    return true;
}

/** The answer to ANNOUNCE_CARD, within its filter. */
export function announceCard(m: Extract<OcgMessage, { type: M.ANNOUNCE_CARD }>, duel: DuelSession, team: Team, rand: () => number): OcgResponse {
    const opcodes = m.opcodes.map((o) => BigInt(o));
    const opp = duel.view(team).opp;
    const seen = new Map<number, number>();
    for (const c of [...opp.grave, ...opp.banished, ...opp.monsters, ...opp.spells]) if (c?.code) seen.set(c.code, (seen.get(c.code) ?? 0) + 1);
    const shown = [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    for (const c of shown) if (declarable(c, opcodes)) return { type: R.ANNOUNCE_CARD, card: c };
    const poolOrder = pool();
    const start = Math.floor(rand() * poolOrder.length);
    for (let i = 0; i < poolOrder.length; i++) {
        const c = poolOrder[(start + i) % poolOrder.length]!;
        if (declarable(c, opcodes)) return { type: R.ANNOUNCE_CARD, card: c };
    }
    // Nothing in the pool fits: any card the engine knows.
    for (const code of Object.keys(cardRows())) if (declarable(Number(code), opcodes)) return { type: R.ANNOUNCE_CARD, card: Number(code) };
    return { type: R.ANNOUNCE_CARD, card: shown[0] ?? 12580477 };
}
