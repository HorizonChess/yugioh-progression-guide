import { Binary, ObjectId, type Db } from 'mongodb';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { toPublicUser, usersCollection } from '../auth/users';
import { requireAuth } from '../middleware/requireAuth';
import { readPicture, type PictureType } from '../pictures';

/** A duelist's photo: small (the browser shrinks it to a square first), kept apart from the account so reading a user never carries it. */
interface AvatarDoc {
    /** The user's id. */
    _id: ObjectId;
    type: PictureType;
    data: Binary;
}
export const avatarsCollection = (db: Db) => db.collection<AvatarDoc>('avatars');

/** The most a photo may weigh, decoded (a 256px square is about 20KB). */
const MAX_BYTES = 96 * 1024;
const BodySchema = z.strictObject({ image: z.string().max(Math.ceil(MAX_BYTES / 3) * 4 + 64) });

/**
 * `/api`:
 *   PUT    /profile/avatar     { image: a data: URL (webp, jpeg or png, up to 96KB) }: your photo
 *   DELETE /profile/avatar     back to your initial
 *   GET    /avatars/:userId    the photo itself (anyone with the id; it changes address when the photo does, so it caches for good)
 */
export async function profileRoutes(app: FastifyInstance): Promise<void> {
    const guard = { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

    app.put('/profile/avatar', guard, async (request, reply) => {
        const body = BodySchema.safeParse(request.body);
        const picture = body.success ? readPicture(body.data.image, MAX_BYTES) : null;
        if (!picture) return reply.code(400).send({ error: 'Send a WebP, JPEG or PNG picture of up to 96KB' });

        const userId = request.user!._id;
        await avatarsCollection(app.db).updateOne({ _id: userId }, { $set: { type: picture.type, data: new Binary(picture.data) } }, { upsert: true });
        const user = await usersCollection(app.db).findOneAndUpdate({ _id: userId }, { $set: { avatarAt: Date.now() } }, { returnDocument: 'after' });
        return { user: toPublicUser(user!) };
    });

    app.delete('/profile/avatar', guard, async (request) => {
        const userId = request.user!._id;
        await avatarsCollection(app.db).deleteOne({ _id: userId });
        const user = await usersCollection(app.db).findOneAndUpdate({ _id: userId }, { $unset: { avatarAt: '' } }, { returnDocument: 'after' });
        return { user: toPublicUser(user!) };
    });

    app.get('/avatars/:userId', async (request, reply) => {
        const { userId } = request.params as { userId: string };
        const avatar = /^[0-9a-f]{24}$/.test(userId) ? await avatarsCollection(app.db).findOne({ _id: new ObjectId(userId) }) : null;
        if (!avatar) return reply.code(404).send({ error: 'No photo' });
        return reply
            .header('content-type', avatar.type)
            .header('cache-control', 'public, max-age=31536000, immutable')
            // The web app may run on another origin in development; a picture is safe to show there.
            .header('cross-origin-resource-policy', 'cross-origin')
            .send(Buffer.from(avatar.data.buffer));
    });
}
