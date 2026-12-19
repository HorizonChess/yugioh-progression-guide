import type { FastifyInstance } from 'fastify';
import type { Mailer } from '../mail/mailer';
import { passwordResetEmail, verificationEmail } from '../mail/messages';
import { AUTH_PAGE_PATH } from './landing';
import { mayMail, type MailLimits } from './throttles';
import { issueToken, type TokenKind } from './tokens';
import { findUserByEmail, type UserDoc } from './users';

export interface EmailFlows {
    /** Emails a "confirm your address" link to `user`, in the background. */
    queueVerification(user: UserDoc): void;
    /**
     * The same, asked for again by the signed-in user. False if nothing is sent because one went
     * to that address a moment ago (or too many today): the link they already have still works.
     */
    resendVerification(user: UserDoc): Promise<boolean>;
    /** Emails a reset link if `email` belongs to an account; does nothing, silently, if not. */
    queueReset(email: string): void;
}

/**
 * The emails behind verification and password reset. Everything runs in the
 * background so a request takes the same time whether or not an account exists.
 * The link lands on the web app's auth page with the token in the query string,
 * since the static export has no per-token pages; the page posts it back.
 *
 * One address is only sent so much (`limits`, see `mayMail`), whichever of these asks: the forms
 * behind them are open to anyone, and would otherwise fill a stranger's inbox. That's asked
 * before a new link is made, since making one cancels the last: a message held back leaves the
 * link already sent working.
 */
export function createEmailFlows(app: FastifyInstance, mailer: Mailer, webBase: string, limits: MailLimits): EmailFlows {
    const linkTo = (param: TokenKind, token: string) => {
        const url = new URL(AUTH_PAGE_PATH, webBase);
        url.searchParams.set(param, token);
        return url.toString();
    };

    const sendVerification = async (user: UserDoc) => {
        const token = await issueToken(app.db, user._id, 'verify', user.email);
        await mailer.send(verificationEmail(user.email, user.duelistName, linkTo('verify', token)));
    };

    return {
        queueVerification(user) {
            app.runInBackground(async () => {
                if (await mayMail(app.db, user.email, limits)) await sendVerification(user);
            });
        },

        async resendVerification(user) {
            if (!(await mayMail(app.db, user.email, limits))) return false;
            app.runInBackground(() => sendVerification(user));
            return true;
        },

        queueReset(email) {
            app.runInBackground(async () => {
                const user = await findUserByEmail(app.db, email);
                // (Only an account's own address is counted: nothing is kept for addresses made up to ask.)
                if (!user || !(await mayMail(app.db, user.email, limits))) return;
                const token = await issueToken(app.db, user._id, 'reset', user.email);
                await mailer.send(passwordResetEmail(user.email, user.duelistName, linkTo('reset', token)));
            });
        },
    };
}
