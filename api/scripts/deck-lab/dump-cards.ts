// Deck lab: the card pool (sets, and every card printed in a timeline set), read from the database into data/cards.json.
//   npx tsx --env-file-if-exists=.env scripts/deck-lab/dump-cards.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';
import { timelineSets, tournamentSets, type Card, type CardSet } from '@ygo/shared';

const mongo = await new MongoClient(process.env.MONGODB_URI!).connect();
const db = mongo.db(process.env.MONGODB_DB ?? 'ygo-progression');
const sets = (await db.collection('cardSets').find({}, { projection: { _id: 0 } }).toArray()) as unknown as CardSet[];
const names = [...timelineSets(sets), ...tournamentSets(sets)].map((s) => s.set_name);
const cards = (await db.collection('cards').find({ 'card_sets.set_name': { $in: names } }, { projection: { _id: 0, card_images: 0 } }).toArray()) as unknown as Card[];
mkdirSync(new URL('./data/', import.meta.url), { recursive: true });
writeFileSync(new URL('./data/cards.json', import.meta.url), JSON.stringify({ sets, cards }));
console.log(`${timelineSets(sets).length} timeline sets, ${cards.length} cards`);
await mongo.close();
