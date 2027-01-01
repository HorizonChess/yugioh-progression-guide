import type { FastifyInstance } from 'fastify';
import { resolveSetIndex } from '@ygo/shared';
import type { SeriesDoc } from './series';

/** The release date of the set a run is at (the last one's, once it's through them all): which banlist it plays by. */
export async function dateOf(app: Pick<FastifyInstance, 'catalog'>, series: SeriesDoc): Promise<string | undefined> {
    const timeline = await app.catalog.timeline();
    return (timeline[resolveSetIndex(timeline, series.currentSetName, series.currentSetIndex)] ?? timeline.at(-1))?.tcg_date;
}
