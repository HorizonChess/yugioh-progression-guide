// Deck lab: the company cards keep (duel/src/deck/lore.ts, which the builder builds by), for the self-play project's net to learn with.
//   npx tsx scripts/deck-lab/company.ts <out.json>
import { writeFileSync } from 'node:fs';
import { COMPANY } from '@ygo/duel/deck/lore';
writeFileSync(process.argv[2]!, JSON.stringify(Object.fromEntries([...COMPANY].map(([c, l]) => [c, l.map((x) => [x.card, x.more])]))));
console.log(COMPANY.size, 'cards');
