import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { PUSH_DEVICES_PER_USER, isPushEndpoint, pushSubscriptions } from '../game/push';
import { requireAuth } from '../middleware/requireAuth';

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it: an address at a push service (see isPushEndpoint). */
const SubscriptionSchema = z.object({
    endpoint: z.url().max(2000).startsWith('https://').refine(isPushEndpoint),
    keys: z.strictObject({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
const UnsubscribeSchema = z.strictObject({ endpoint: z.string().max(2000) });

/**
 * `/api/push`: push notifications on this device.
 *   GET    /key            the server's public key, to subscribe with
 *   POST   /subscriptions  this device wants them (a browser push subscription)
 *   DELETE /subscriptions  it doesn't anymore ({ endpoint })
 */
export async function pushRoutes(app: FastifyInstance): Promise<void> {
    app.get('/key', async () => ({ key: app.pusher.publicKey }));

    app.post('/subscriptions', { preHandler: requireAuth }, async (request, reply) => {
        const body = SubscriptionSchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Invalid subscription' });
        const { endpoint, keys } = body.data, userAgent = String(request.headers['user-agent'] ?? '').slice(0, 300), site = request.headers.origin;
        // A device belongs to whoever subscribed it last (a shared phone, a new sign-in).
        await pushSubscriptions(app.db).updateOne(
            { endpoint },
            {
                $set: { userId: request.user!._id, keys, userAgent, ...(site ? { site } : {}) },
                $setOnInsert: { _id: new ObjectId(), endpoint, createdAt: new Date() },
            },
            { upsert: true },
        );
        // The game installed twice, from its old address and its new one, is one device that would hear everything twice: the copy
        // opened last keeps them. (Browsers alike on two devices: the other one is back on its next visit, from the same address.)
        if (site && userAgent) await pushSubscriptions(app.db).deleteMany({ userId: request.user!._id, userAgent, endpoint: { $ne: endpoint }, site: { $ne: site } });
        // A player has only so many devices: the ones subscribed longest ago make way.
        const extra = await pushSubscriptions(app.db).find({ userId: request.user!._id }, { projection: { _id: 1 } }).sort({ createdAt: -1, _id: -1 }).skip(PUSH_DEVICES_PER_USER).toArray();
        if (extra.length) await pushSubscriptions(app.db).deleteMany({ _id: { $in: extra.map((d) => d._id) } });
        return reply.code(204).send();
    });

    app.delete('/subscriptions', { preHandler: requireAuth }, async (request, reply) => {
        const body = UnsubscribeSchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Invalid input' });
        await pushSubscriptions(app.db).deleteOne({ endpoint: body.data.endpoint, userId: request.user!._id });
        return reply.code(204).send();
    });
}
