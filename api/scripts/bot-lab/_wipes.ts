import { DUELISTS, duelistDeck } from '@ygo/shared';
import { loadEngine } from '../../src/duel/engine';
const engine = await loadEngine();
const TYPE_SPELL = 2, TYPE_TRAP = 4, TYPE_MONSTER = 1;
const HARM = /CATEGORY_(DESTROY|REMOVE|TOHAND|TODECK|TOGRAVE|CONTROL)/;
function removal(code: number): 'mass' | 'single' | null {
    const s = engine.readScript(`c${code}.lua`) ?? '';
    if (!HARM.test(s)) return null;
    if (/GetMatchingGroup\([^)]*?(LOCATION_MZONE,LOCATION_MZONE|,0,LOCATION_MZONE|LOCATION_ONFIELD,LOCATION_ONFIELD|,0,LOCATION_ONFIELD)/.test(s)) return 'mass';
    if (/(SelectTarget|SelectMatchingCard|GetFirstTarget|GetAttacker|GetAttackTarget|eg:|EVENT_SUMMON_SUCCESS)/.test(s) && /(LOCATION_MZONE|GetAttacker|eg)/.test(s)) return 'single';
    return null;
}
const by: Record<string, { n: number; mass: number; single: number }> = {};
const names = { mass: new Map<string, number>(), single: new Map<string, number>() };
for (const d of DUELISTS) for (const e of d.eras) for (const era of [e.id, ...(e.competitive ? [`${e.id}+`] : [])]) {
    for (const c of duelistDeck(d, era).deck.main) {
        const t = engine.cardData(c)?.type ?? 0;
        const k = t & TYPE_TRAP ? 'trap' : t & TYPE_SPELL ? 'spell' : 'monster';
        const r = removal(c);
        by[k] ??= { n: 0, mass: 0, single: 0 };
        by[k].n++;
        if (r) { by[k][r]++; names[r].set(engine.name(c), (names[r].get(engine.name(c)) ?? 0) + 1); }
    }
}
void TYPE_MONSTER;
console.log(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { ...v, pMass: (v.mass / v.n).toFixed(3), pSingle: (v.single / v.n).toFixed(3) }])));
for (const k of ['mass', 'single'] as const) console.log(k, [...names[k]].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([n, x]) => `${x} ${n}`).join('; '));
