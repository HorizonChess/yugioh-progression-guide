import { Binary, ObjectId } from 'mongodb';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { usersCollection } from '../auth/users';
import { bugPictures, bugReports, duelForReport, REPORTS_A_DAY, reportsToday, type BugReportDoc } from '../game/bug-reports';
import { loadUser, requireAdmin } from '../middleware/requireAuth';
import { readPicture } from '../pictures';

/** The most a picture may weigh, decoded (the browser shrinks it first). */
const MAX_BYTES = 400 * 1024;
const OBJECT_ID = /^[0-9a-f]{24}$/;
const line = (max: number) => z.string().trim().max(max);
const BodySchema = z.strictObject({
    text: z.string().trim().min(3, 'Say what happened, in a few words').max(2000),
    context: z.strictObject({ screen: line(120), size: line(40), device: line(300), version: line(40) }),
    image: z.string().max(Math.ceil(MAX_BYTES / 3) * 4 + 64).optional(),
    duelId: z.string().regex(OBJECT_ID).optional(),
});
const PAGE = 50;

const shown = (r: Omit<BugReportDoc, 'duel'> & { duel: unknown }) => ({
    id: r._id.toHexString(), from: r.from, guest: !r.userId, text: r.text, context: r.context, hasPicture: r.hasPicture, hasDuel: Boolean(r.duel), done: r.done, createdAt: r.createdAt.toISOString(),
});

/**
 * `/api/bug-reports`:
 *   POST   /              anyone, guests too: what happened, and (if they like) a picture and the duel it was in
 *   GET    /?before=<id>  admins: the reports, newest first
 *   GET    /:id/picture   admins
 *   GET    /:id/duel      admins: the duel's setup and answers, to play it again
 *   PUT    /:id           admins: { done }
 *   DELETE /:id           admins
 */
export async function bugReportRoutes(app: FastifyInstance): Promise<void> {
    app.post('/', { preHandler: loadUser, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request, reply) => {
        const body = BodySchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: body.error.issues[0]!.path[0] === 'image' ? 'That picture is too big' : body.error.issues[0]!.message });
        const { text, context, image, duelId } = body.data;
        const picture = image === undefined ? null : readPicture(image, MAX_BYTES);
        if (image !== undefined && !picture) return reply.code(400).send({ error: "That picture couldn't be read. Try another one, or send it without." });
        if ((await reportsToday(app.db)) >= REPORTS_A_DAY) return reply.code(429).send({ error: 'Too many reports came in today. Please try again tomorrow.' });

        const user = request.user, _id = new ObjectId(), createdAt = new Date(), from = user?.duelistName ?? 'Guest';
        if (picture) await bugPictures(app.db).insertOne({ _id, type: picture.type, data: new Binary(picture.data), createdAt });
        await bugReports(app.db).insertOne({ _id, userId: user?._id ?? null, from, text, context, duel: duelId ? await duelForReport(app.db, duelId) : null, hasPicture: Boolean(picture), done: false, createdAt });
        const admins = await usersCollection(app.db).find({ role: 'admin' }, { projection: { _id: 1 } }).toArray();
        // (A notification belongs to a series; this one is the report's own.)
        for (const admin of admins) app.notify(admin._id, 'bug-report', _id, { from, text: text.length > 90 ? `${text.slice(0, 89)}…` : text });
        return reply.code(201).send({ ok: true });
    });

    const admin = { preHandler: requireAdmin };
    const idOf = (params: unknown) => {
        const { id } = params as { id: string };
        return OBJECT_ID.test(id) ? new ObjectId(id) : null;
    };
    const missing = { error: 'No such report' };

    app.get('/', admin, async (request) => {
        const { before } = request.query as { before?: unknown };
        const older = typeof before === 'string' && OBJECT_ID.test(before) ? { _id: { $lt: new ObjectId(before) } } : {};
        // (Of the duel only whether there is one: its moves can run long.)
        const found = await bugReports(app.db).find(older, { projection: { 'duel.setup': 0, 'duel.answers': 0 } }).sort({ _id: -1 }).limit(PAGE + 1).toArray();
        return { reports: found.slice(0, PAGE).map(shown), more: found.length > PAGE };
    });
    app.get('/:id/picture', admin, async (request, reply) => {
        const _id = idOf(request.params), picture = _id && (await bugPictures(app.db).findOne({ _id }));
        if (!picture) return reply.code(404).send(missing);
        return reply.header('content-type', picture.type).header('cache-control', 'private, max-age=86400').header('cross-origin-resource-policy', 'same-site').send(Buffer.from(picture.data.buffer));
    });
    app.get('/:id/duel', admin, async (request, reply) => {
        const _id = idOf(request.params), report = _id && (await bugReports(app.db).findOne({ _id }, { projection: { duel: 1 } }));
        return report?.duel ?? reply.code(404).send(missing);
    });
    app.put('/:id', admin, async (request, reply) => {
        const _id = idOf(request.params), body = z.strictObject({ done: z.boolean() }).safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Say whether it is done' });
        const report = _id && (await bugReports(app.db).findOneAndUpdate({ _id }, { $set: { done: body.data.done } }, { returnDocument: 'after' }));
        return report ? { report: shown(report) } : reply.code(404).send(missing);
    });
    app.delete('/:id', admin, async (request, reply) => {
        const _id = idOf(request.params);
        if (!_id || !(await bugReports(app.db).deleteOne({ _id })).deletedCount) return reply.code(404).send(missing);
        await bugPictures(app.db).deleteOne({ _id });
        return { ok: true };
    });
}
