/**
 * A short name for a version of the engine data (version.json's pinned commits): the folder the
 * data is kept under in storage, for a browser to fetch the same scripts the server plays. On its
 * own (no engine) so the upload script can share it: web/scripts/engine/upload-engine.mjs.
 */
export function engineDataId(version: string): string {
    const v = JSON.parse(version) as { format?: number; scripts?: string; cards?: string; strings?: string };
    return [v.format ?? 1, v.scripts, v.cards, v.strings].map((p) => String(p ?? '').slice(0, 10)).join('-');
}

/** The engine data's id as it stands (api/scripts/fetch-engine.ts pins it): for a duel no server sets up, the tutorial's. Checked by api/test/duel-tutorial.test.ts. */
export const ENGINE_DATA_ID = '2-4dc7e9d06e-86104104d6-54a6e2395c';
