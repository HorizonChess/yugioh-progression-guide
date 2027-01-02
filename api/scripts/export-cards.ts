// Writes the synced card data as files the site can serve itself (web/scripts/cloudflare-build.mjs puts
// them in the build), so browsers don't ask the server for it. Only reads the database.
// Run from api/: `npm run export-cards -- <folder>`; the last line it prints is the data's version.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MongoClient } from 'mongodb';
import { loadConfig } from '../src/config';
import { cardFiles } from '../src/cards/card-files';
import { createCardCatalog } from '../src/cards/catalog';
import { cardsCollection } from '../src/cards/sync';
import type { Card } from '@ygo/shared';

const folder = process.argv[2];
if (!folder) throw new Error('Say which folder to write to');
const config = loadConfig();
const client = new MongoClient(config.MONGODB_URI, { appName: 'ygo-progression-export' });
try {
    await client.connect();
    const db = client.db(config.MONGODB_DB);
    const cards = (await cardsCollection(db).find({}, { projection: { _id: 0 } }).sort({ _id: 1 }).toArray()) as Card[];
    const { version, files } = cardFiles(await createCardCatalog(db).sets(), cards);
    mkdirSync(folder, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    console.log(`${cards.length} cards in ${Object.keys(files).length} files`);
    console.log(version);
} finally {
    await client.close();
}
