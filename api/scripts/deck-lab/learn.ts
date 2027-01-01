// Deck lab: what makes one deck beat another, from play.ts's games: a logistic regression over the builder's own
// measures (each card's worth times how live it is, and the deck's shape and links), written to duel/src/deck/weights.ts.
//   npx tsx scripts/deck-lab/learn.ts <games.jsonl>...   (options: --dry, --cards=<prior spread of a card's own worth, 0.12>)
import { readFileSync, writeFileSync } from 'node:fs';
import { FEATURES, TRAITS, traitsOf, type DeckWeights } from '@ygo/duel/deck/builder';
import { profileOf } from '@ygo/duel/deck/profile';
import { HAND_WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';

const engine = await loadEngine();
const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const option = (name: string, or: number) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? or);
type Row = { f: number[]; c: [number, number][] };
const F = FEATURES.length, N = TRAITS.length;
const cardAt = new Map<number, number>(), codes: number[] = [];
const traits = new Map<number, Float64Array>();
type Side = { idx: Int32Array; val: Float64Array };
const games: { a: Side; b: Side; win: number; test: boolean }[] = [];
const appear: number[] = [];
let group = 0;
for (const file of files) for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line) continue;
    const g = JSON.parse(line) as { decks: Row[]; played: [number, number, number][] };
    const sides = g.decks.map((d): Side => {
        const t = new Float64Array(N), idx: number[] = [], val: number[] = [];
        for (const [code, x] of d.c) {
            let tr = traits.get(code);
            if (!tr) traits.set(code, (tr = Float64Array.from(Object.values(traitsOf(profileOf(engine, code)!)))));
            for (let k = 0; k < N; k++) t[k]! += tr[k]! * x;
            let at = cardAt.get(code);
            if (at === undefined) { cardAt.set(code, (at = codes.length)); codes.push(code); appear.push(0); }
            idx.push(F + N + at); val.push(x);
        }
        d.f.forEach((v, k) => { if (v) { idx.push(k); val.push(v); } });
        t.forEach((v, k) => { if (v) { idx.push(F + k); val.push(v); } });
        return { idx: Int32Array.from(idx), val: Float64Array.from(val) };
    });
    const test = group++ % 10 === 0;
    for (const [a, b, w] of g.played) {
        games.push({ a: sides[a]!, b: sides[b]!, win: w === 0 ? 1 : 0, test });
        for (const s of [sides[a]!, sides[b]!]) for (const i of s.idx) if (i >= F + N) appear[i - F - N]!++;
    }
}
const D = F + N + codes.length;
const prior = new Float64Array(D), w = new Float64Array(D), m = new Float64Array(D), v = new Float64Array(D);
FEATURES.forEach((f, i) => { prior[i] = HAND_WEIGHTS.deck[f] ?? 0; });
TRAITS.forEach((f, i) => { prior[F + i] = HAND_WEIGHTS.traits[f] ?? 0; });
w.set(prior);
const spread = option('cards', 0.12);
const lambda = Float64Array.from({ length: D }, (_, i) => (i < F ? 1 / 0.5 ** 2 : i < F + N ? 1 / 0.3 ** 2 : 1 / spread ** 2));
let first = 0, mf = 0, vf = 0;
const logit = (g: (typeof games)[number]) => {
    let s = first;
    for (let k = 0; k < g.a.idx.length; k++) s += w[g.a.idx[k]!]! * g.a.val[k]!;
    for (let k = 0; k < g.b.idx.length; k++) s -= w[g.b.idx[k]!]! * g.b.val[k]!;
    return s;
};
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const train = games.filter((g) => !g.test), tests = games.filter((g) => g.test);
const report = () => {
    let loss = 0, right = 0;
    for (const g of tests) { const p = sigmoid(logit(g)); loss -= Math.log(Math.max(1e-9, g.win ? p : 1 - p)); if (p > 0.5 === !!g.win) right++; }
    return `held-out loss ${(loss / tests.length).toFixed(4)} (0.6931 knows nothing), right ${((100 * right) / tests.length).toFixed(1)}%`;
};
console.log(`${games.length} games, ${codes.length} cards; start: ${report()}`);
const grad = new Float64Array(D);
let step = 0;
const EPOCHS = option('epochs', 12), BATCH = 1024;
for (let epoch = 0; epoch < EPOCHS; epoch++) {
    for (let i = train.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [train[i], train[j]] = [train[j]!, train[i]!]; }
    const rate = 0.01 * (1 - epoch / EPOCHS) + 0.0005;
    for (let at = 0; at < train.length; at += BATCH) {
        grad.fill(0);
        let gf = 0;
        const end = Math.min(train.length, at + BATCH);
        for (let i = at; i < end; i++) {
            const g = train[i]!, e = sigmoid(logit(g)) - g.win;
            gf += e;
            for (let k = 0; k < g.a.idx.length; k++) grad[g.a.idx[k]!]! += e * g.a.val[k]!;
            for (let k = 0; k < g.b.idx.length; k++) grad[g.b.idx[k]!]! -= e * g.b.val[k]!;
        }
        const size = end - at;
        step++;
        const c1 = 1 - 0.9 ** step, c2 = 1 - 0.999 ** step;
        for (let d = 0; d < D; d++) {
            const q = grad[d]! / size + (lambda[d]! * (w[d]! - prior[d]!)) / train.length;
            m[d] = 0.9 * m[d]! + 0.1 * q;
            v[d] = 0.999 * v[d]! + 0.001 * q * q;
            w[d]! -= (rate * (m[d]! / c1)) / (Math.sqrt(v[d]! / c2) + 1e-6);
        }
        gf /= size; mf = 0.9 * mf + 0.1 * gf; vf = 0.999 * vf + 0.001 * gf * gf;
        first -= (rate * (mf / c1)) / (Math.sqrt(vf / c2) + 1e-6);
    }
}
console.log(`learned: ${report()}; going first ${first.toFixed(2)}`);
const r = (x: number) => Math.round(x * 1000) / 1000;
const learned: DeckWeights = {
    deck: Object.fromEntries(FEATURES.map((f, i) => [f, r(w[i]!)])),
    traits: Object.fromEntries(TRAITS.map((f, i) => [f, r(w[F + i]!)])),
    cards: Object.fromEntries(codes.map((c, i) => [c, r(w[F + N + i]!)] as const).filter(([, x]) => Math.abs(x) >= 0.01)),
};
console.log(JSON.stringify(learned.deck), '\n', JSON.stringify(learned.traits));
const worth = codes.map((c, i) => ({ c, n: appear[i]!, x: w[F + N + i]! + TRAITS.reduce((s, _t, k) => s + traits.get(c)![k]! * w[F + k]!, 0) })).filter((x) => x.n > option('seen', 200)).sort((a, b) => b.x - a.x);
const show = (l: typeof worth) => l.map((x) => `${engine.name(x.c)} ${x.x.toFixed(2)}`).join(', ');
console.log('BEST', show(worth.slice(0, 50)), '\nWORST', show(worth.slice(-25)));
if (!process.argv.includes('--dry')) {
    const path = new URL('../../../duel/src/deck/weights.ts', import.meta.url);
    const text = readFileSync(path, 'utf-8').split('\n/** Learned')[0]!.trimEnd();
    writeFileSync(path, `${text}\n\n/** Learned from ${games.length} duels between built decks (api/scripts/deck-lab: play.ts, learn.ts). Don't edit by hand. */\nexport const WEIGHTS: DeckWeights = ${JSON.stringify(learned)};\n`);
}
process.exit(0);
