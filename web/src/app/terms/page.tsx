import Link from "next/link";
import { CONTACT_EMAIL, FAN_NOTICE, SOURCE_URL } from "@/lib/about";
import "../privacy/privacy.css";

export const metadata = { title: "Terms · YGO Progression Road" };

const out = { target: "_blank", rel: "noopener noreferrer" };

/**
 * The terms (route: /terms), on the same sheet as the privacy notice: what the game is and
 * isn't, how to behave in it, and where its code comes from. Linked from the menu's footer and
 * the sign-up letter.
 */
export default function TermsPage() {
    const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
    return (
        <div className="privacy">
            <article className="privacy__sheet">
                <h1>Terms</h1>
                <p className="privacy__lede">A free, non-commercial fan project. By playing, you agree to what&apos;s on this page. Last updated 19 December 2026.</p>

                <h2>A fan project</h2>
                <p>{FAN_NOTICE} Card names, text and artwork belong to their owners. Nothing here is sold.</p>

                <h2>As it is</h2>
                <p>The game is provided as it is, with no warranty of any kind. It may change or shut down at any time, and your data may be lost. Please don&apos;t rely on it for anything that matters.</p>

                <h2>Who can play</h2>
                <p>You must be 16 or older to make an account.</p>

                <h2>Fair play</h2>
                <ul>
                    <li>Play fair. No cheating, and no exploiting bugs or the server.</li>
                    <li>Be decent to other players. No harassment.</li>
                    <li>No offensive duelist names, series names or photos.</li>
                    <li>A photo you add must be yours to share.</li>
                </ul>
                <p>Content or accounts that break these rules may be removed.</p>

                <h2>Reports and removal</h2>
                <p>To report a problem, or to ask for content to be removed, write to {mail}. That includes rights holders who want something taken down.</p>

                <h2>Donations</h2>
                <p>If donations are ever offered, they are voluntary and buy nothing in the game.</p>

                <h2>Open source</h2>
                <p>This project&apos;s own code is open source under the GNU AGPL, version 3 or later: <a href={SOURCE_URL} {...out}>get the source</a>. Duels run on the <a href="https://github.com/ProjectIgnis/CardScripts" {...out}>ProjectIgnis card scripts</a> (AGPL 3.0) and the <a href="https://github.com/edo9300/ygopro-core" {...out}>EDOPro core</a>, through the ocgcore-wasm package. Card data comes from the <a href="https://ygoprodeck.com/api-guide/" {...out}>YGOPRODeck API</a>. Yu-Gi-Oh! card names, text and artwork are not covered by that licence.</p>

                <p className="privacy__links"><Link href="/privacy">Privacy</Link></p>
                <Link href="/menu" className="privacy__back">Back to the menu</Link>
            </article>
        </div>
    );
}
