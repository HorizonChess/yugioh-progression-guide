import Link from "next/link";
import { CONTACT_EMAIL } from "@/lib/about";
import "./privacy.css";

export const metadata = { title: "Privacy · YGO Progression Road" };

/**
 * The privacy notice (route: /privacy). Google's sign-in setup asks for one; it's linked
 * quietly from the menu's footer, the sign-up letter and the account panel. Every line of it
 * says what the code does: change one with the other.
 */
export default function PrivacyPage() {
    const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
    return (
        <div className="privacy">
            <article className="privacy__sheet">
                <h1>Privacy</h1>
                <p className="privacy__lede">A fan-made game for playing through Yu-Gi-Oh! history with friends. It keeps only what it needs to run. Last updated 2 January 2027.</p>

                <h2>What&apos;s kept</h2>
                <ul>
                    <li><b>Your account:</b> your email address, your duelist name, your photo if you add one, and your password, stored only as an argon2 hash (it can&apos;t be read back). If you sign in with Google, your Google account&apos;s id is kept too. Google also tells us your email and name; the name is only used to suggest a duelist name and is kept for 15 minutes.</li>
                    <li><b>Your game:</b> your series, collection, decks, matches, duels and rewards.</li>
                    <li><b>Bug reports</b>, only if you send one: what you wrote, your picture if you add one, the screen you were on and its size, your device and browser, the game&apos;s version, and your duelist name (or &ldquo;Guest&rdquo;). Sent from a duel, also both decks and every move, without the players&apos; names. Only the people who run the game read them.</li>
                    <li><b>Push notifications</b>, only if you turn them on: your browser&apos;s push address and keys, and the browser&apos;s user-agent string. They&apos;re kept until you turn notifications off or delete your account, and are delivered through your browser maker&apos;s push service (Google, Apple, Mozilla or Microsoft).</li>
                    <li><b>Server logs:</b> the host logs each request with its IP address, for security and troubleshooting. The IP address is also used to limit how fast one visitor can send requests.</li>
                </ul>

                <h2>Playing as a guest</h2>
                <p>Your saves stay in your own browser. One thing does reach the server: a practice duel against a bot is played there, so it holds the deck you used and your moves, with no account or name attached. A finished duel is kept (see below); one you leave unfinished goes after 24 hours. Guest saves are uploaded only if you choose to bring them into an account when you sign up.</p>

                <h2>Cookies and browser storage</h2>
                <p>There is one cookie, <b>sid</b>, which keeps you signed in. It is strictly necessary, can&apos;t be read by scripts, and lasts 30 days, renewed while you keep playing. There is no advertising, analytics or tracking. Your preferences and guest saves are kept in your browser&apos;s local storage.</p>

                <h2>Email</h2>
                <p>Your email is used only to confirm your address and to reset your password. It&apos;s never shared or sold, and you won&apos;t get newsletters.</p>

                <h2>Who sees it</h2>
                <p>Players in a series with you can see your duelist name, your photo, your binder (your collection) and your rewards. Your photo is served at an address that anyone who knows your account id could open.</p>

                <h2>Who processes it</h2>
                <ul>
                    <li><b>Render</b> hosts the app, in Frankfurt (EU).</li>
                    <li><b>MongoDB Atlas</b> holds the database.</li>
                    <li><b>Cloudflare R2</b> serves card images and the duel engine&apos;s files. Cloudflare sees your IP address when your browser loads them.</li>
                    <li><b>Google</b>, if you sign in with Google; Gmail also sends the confirmation and password-reset emails.</li>
                    <li><b>YGOPRODeck</b> provides the card data. Your browser may ask it for card data directly.</li>
                </ul>

                <h2>How long</h2>
                <ul>
                    <li>Sign-in sessions: 30 days after you last played.</li>
                    <li>Notifications: 60 days.</li>
                    <li>Bug reports: 180 days, or until you delete your account.</li>
                    <li>Finished duels (the decks played and the moves made): kept, to train the computer opponents. A guest&apos;s duel carries no name or account, and the scrambled address it was started from is removed after a day.</li>
                    <li>Guest practice duels left unfinished: 24 hours.</li>
                    <li>Your account and game data: until you delete your account. Your finished duels stay after that, with your name and account removed from them: only the decks and the moves are kept.</li>
                </ul>

                <h2>Your choices</h2>
                <p>You can download your data and delete your account yourself: on any game screen, tap your medallion (your photo or initial, in the corner of the bar), then <b>Download my data</b> or <b>Delete my account</b>. Guests find <b>Erase guest data</b> in the same place. Or write to {mail} from the address you signed up with.</p>
                <p>Under the GDPR you have the right to see your data, have it corrected or deleted, and to complain to a data-protection authority. The legal basis for keeping it is providing the service you signed up for, and a legitimate interest in keeping that service secure.</p>

                <h2>Age</h2>
                <p>You must be 16 or older to make an account.</p>

                <p className="privacy__links"><Link href="/terms">Terms</Link></p>
                <Link href="/menu" className="privacy__back">Back to the menu</Link>
            </article>
        </div>
    );
}
