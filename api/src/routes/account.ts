import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { duelistNameKey } from '@ygo/shared';
import { clearSessionCookie } from '../auth/cookie';
import { verifyPassword } from '../auth/passwords';
import { deleteAccount, exportAccount } from '../game/account';
import { requireAuth } from '../middleware/requireAuth';

/** The proof it's really them: the password, or (an account that only signs in with Google has none) their duelist name typed out. */
const DeleteBodySchema = z.strictObject({ password: z.string().max(200).optional(), duelistName: z.string().max(100).optional() });

/**
 * `/api/account`: a player's say over what's kept about them.
 *   GET  /export   everything held about the signed-in player, as a JSON file to keep
 *   POST /delete   { password } (or { duelistName } for a Google-only account): the account and all of it, for good
 */
export async function accountRoutes(app: FastifyInstance, options: { secureCookies: boolean }): Promise<void> {
    app.get('/export', { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (request, reply) => {
        const data = await exportAccount(app.db, request.user!);
        return reply
            .header('content-disposition', 'attachment; filename="yugioh-progression-my-data.json"')
            .header('cache-control', 'no-store')
            .send(data);
    });

    // Few tries an hour: each is a guess at the password.
    app.post('/delete', { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (request, reply) => {
        const body = DeleteBodySchema.safeParse(request.body ?? {});
        if (!body.success) return reply.code(400).send({ error: 'Invalid input' });
        const user = request.user!;
        if (user.passwordHash) {
            if (!body.data.password || !(await verifyPassword(user.passwordHash, body.data.password))) return reply.code(403).send({ error: 'Wrong password' });
        } else if (!body.data.duelistName || duelistNameKey(body.data.duelistName) !== user.duelistNameKey) {
            return reply.code(403).send({ error: "That isn't your duelist name" });
        }

        const { left, closed } = await deleteAccount(app.mongo, app.db, user);
        await app.duels.closed(closed);
        // The rival is told their series paused, without the name of the account that's gone.
        for (const series of left) {
            for (const id of series.memberIds.filter((m) => !m.equals(user._id))) {
                app.notify(id, 'rival-left', series._id, { seriesName: series.name, from: 'Your rival' });
            }
        }
        clearSessionCookie(reply, options.secureCookies);
        return reply.code(204).send();
    });
}
