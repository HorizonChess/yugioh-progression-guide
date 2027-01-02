// Goes through stored duels (a folder of records as replay-duel.ts takes them) once each, and lists the bot's silly moves: attacks into
// what it can see will hold, and Earthshakers played. Says for each whether its common sense (duel/src/net/sense.ts) would stop it now.
//   npx tsx scripts/scan-duels.ts <folder> [files starting from, as 2027-01-02]
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setNetCardRows } from '@ygo/duel/net/data';
import { EventLog } from '@ygo/duel/net/events';
import { DuelSession, type DuelSetup } from '@ygo/duel/session';
import { findDataDir, loadEngine } from '../src/duel/engine';
import { decode } from '../src/duel/hub';
import { tally, watch } from './deck-lab/watch';

const [dir, from = ''] = process.argv.slice(2);
if (!dir) throw new Error('Usage: tsx scripts/scan-duels.ts <folder> [from]');
const engine = await loadEngine();
setNetCardRows(JSON.parse(readFileSync(path.join(findDataDir(), 'cards.json'), 'utf-8')) as Parameters<typeof setNetCardRows>[0]);
const sum = { duels: 0, ...tally() };
for (const file of readdirSync(dir).filter((f) => f >= from && f.endsWith('.json')).sort()) {
    const rec = JSON.parse(readFileSync(path.join(dir, file), 'utf-8')) as { setup: DuelSetup; answers: string[] };
    const duel = new DuelSession(engine, rec.setup), lines: string[] = [];
    EventLog.attach(duel);
    watch(duel, rec.setup.bots, sum, (l) => lines.push(l));
    try {
        duel.start(rec.answers.map(decode));
        sum.duels++;
    } catch (e) {
        lines.push(`  ${String(e).slice(0, 120)}`);
    }
    duel.destroy();
    if (lines.length) console.log(`${file}\n${lines.join('\n')}`);
}
console.log(sum);
process.exit(0);
