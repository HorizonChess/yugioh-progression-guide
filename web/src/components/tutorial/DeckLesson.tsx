"use client";

import { useEffect, useState } from "react";
import CartoucheButton from "@/components/ui/CartoucheButton";
import { CARD, EXAMPLE_DECKS, countOf, type Counted } from "@/lib/tutorial/decks";
import { asset } from "@/lib/utils";

const IMG = process.env.NEXT_PUBLIC_IMAGE_HOST ?? "";
const STONE = `url('${asset("/ui/stone_texture.webp")}')`;
const art = (id: number, size: "" | "_md" = "_md") => `${IMG}/cards/${id}${size}.jpg`;

const KINDS = [
    { id: CARD.laJinn, name: "Monsters", note: "Summon them on your own turn. Then they can attack, or stay and defend you." },
    { id: CARD.fissure, name: "Spells", note: "Used on your own turn, straight from your hand. They work right away." },
    { id: CARD.trapHole, name: "Traps", note: "Set face-down first. Ready from the next turn on, even on your opponent's." },
];
/** The two sorts of monster, told apart by their colour. */
const SORTS = [
    { id: CARD.laJinn, name: "Normal Monster", note: "Yellow. No effect: the text is just its story." },
    { id: CARD.bug, name: "Effect Monster", note: "Orange. The text says what it does, and when." },
];
/** What's on a monster card, and where on its picture (percent of its width and height). */
const PARTS = [
    { name: "Stars", note: "how mighty it is", x: 98, y: 15.5 },
    { name: "Text", note: "its story, or what it can do", x: 2, y: 82 },
    { name: "ATK / DEF", note: "its strength attacking, and defending", x: 44, y: 91.5 },
];
const MIX = [
    { name: "Monsters", n: 18, tone: "monster" }, { name: "Spells", n: 14, tone: "spell" }, { name: "Traps", n: 8, tone: "trap" },
];

function Pile({ name, cards, tone }: { name: string; cards: Counted; tone: string }) {
    return (
        <section className={`lesson-pile lesson-pile--${tone}`}>
            <h3>{name} <span>{countOf(cards)}</span></h3>
            <div>{cards.map(([id, n]) => <span key={id} className="lesson-card"><img src={art(id)} alt="" loading="lazy" /><b>×{n}</b></span>)}</div>
        </section>
    );
}

interface Page { text: string; happy?: boolean; show: (deck: number, setDeck: (n: number) => void) => React.ReactNode }

/** Before the duel: only what it takes to sit down and play. Everything else is taught as it comes up. */
const BEFORE: Page[] = [
    {
        text: "So you want to be a duelist! You and your opponent each start with 8000 Life Points. Bring theirs down to 0 and you win.", happy: true,
        show: () => (
            <div className="lesson-goal">
                <p><b>You</b><span>8000</span></p><i>vs</i><p className="is-rival"><b>Your opponent</b><span>8000<em>0</em></span></p>
            </div>
        ),
    },
    {
        text: "You duel with three kinds of card. This is when you can normally use each of them.",
        show: () => <div className="lesson-kinds">{KINDS.map((k) => <figure key={k.name}><img src={art(k.id)} alt="" /><figcaption><b>{k.name}</b>{k.note}</figcaption></figure>)}</div>,
    },
    {
        text: "This is a monster. ATK is its strength when it attacks, DEF when it defends. The more stars, the mightier it is, and the harder to bring out.",
        show: () => (
            <div className="lesson-read">
                <div className="lesson-read__card"><img src={art(CARD.bug, "")} alt="" />{PARTS.map((p, i) => <i key={p.name} style={{ left: `${p.x}%`, top: `${p.y}%` }}>{i + 1}</i>)}</div>
                <ol>{PARTS.map((p) => <li key={p.name}><b>{p.name}</b>{p.note}</li>)}</ol>
            </div>
        ),
    },
    {
        text: "Always read a card's text: it has the last word. When it says something different from the rules, the card is right!",
        show: () => <div className="lesson-kinds lesson-kinds--two">{SORTS.map((k) => <figure key={k.name}><img src={art(k.id)} alt="" /><figcaption><b>{k.name}</b>{k.note}</figcaption></figure>)}</div>,
    },
    {
        text: "Your cards make up your deck. You draw from it every turn, so you never know what comes next. That's why what you put in it matters!",
        show: () => (
            <div className="lesson-draw">
                <figure><span className="lesson-draw__deck">{[0, 1, 2].map((i) => <img key={i} src={`${IMG}/cards/back_high.jpg`} alt="" />)}</span><figcaption><b>Your deck</b>shuffled, face-down</figcaption></figure>
                <svg viewBox="0 0 60 24" aria-hidden="true"><path d="M2 12h50M42 3l11 9-11 9" /></svg>
                <figure><span className="lesson-draw__hand">{[CARD.laJinn, CARD.trapHole, CARD.elf].map((id) => <img key={id} src={art(id)} alt="" />)}</span><figcaption><b>Your hand</b>the cards you can play</figcaption></figure>
            </div>
        ),
    },
    {
        text: "The rest is best learned by playing. Joey wants a duel, and I'll be right beside you. You can use my deck!", happy: true,
        show: () => <div className="lesson-versus"><img src={asset("/sprites/joey_neutral_transparent.webp")} alt="Joey Wheeler" /><p><b>Joey Wheeler</b>&ldquo;Don&rsquo;t think I&rsquo;ll go easy on ya!&rdquo;</p></div>,
    },
];

/** After it: building a deck, now that a summon a turn and a Tribute mean something. */
const AFTER: Page[] = [
    {
        text: "Now, a deck of your own. It has 40 to 60 cards, with up to 3 copies of each. Stay close to 40, and you'll draw your best cards sooner.",
        show: () => (
            <div className="lesson-mix">
                <div className="lesson-mix__bar">{MIX.map((m) => <span key={m.name} className={`is-${m.tone}`} style={{ flexGrow: m.n }}><b>{m.n}</b>{m.name}</span>)}</div>
                <p>A good mix to start from</p>
            </div>
        ),
    },
    {
        text: "Remember, you get one Normal Summon a turn, and big monsters cost a Tribute. So most of yours should have 4 stars or fewer.",
        show: () => (
            <div className="lesson-levels">
                <div><div>{[CARD.laJinn, CARD.fish, CARD.ox, CARD.soldier].map((id) => <img key={id} src={art(id)} alt="" />)}</div><p><b>4 stars or fewer</b>about 15</p></div>
                <div><div>{[CARD.skull, CARD.redEyes].map((id) => <img key={id} src={art(id)} alt="" />)}</div><p><b>5 or more</b>2 to 4</p></div>
            </div>
        ),
    },
    {
        text: "Most of all, a deck needs a plan, with cards that help each other. Here are three, all from the game's earliest days.",
        show: (at, setAt) => {
            const d = EXAMPLE_DECKS[at]!;
            return (
                <div className="lesson-decks">
                    <div className="lesson-tabs" role="tablist">{EXAMPLE_DECKS.map((x, i) => <button key={x.name} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)}>{x.name}</button>)}</div>
                    <p>{d.plan}</p>
                    <div className="lesson-decks__cards">
                        <Pile name="Monsters" cards={d.monsters} tone="monster" />
                        <Pile name="Spells" cards={d.spells} tone="spell" />
                        <Pile name="Traps" cards={d.traps} tone="trap" />
                    </div>
                </div>
            );
        },
    },
    {
        text: "You'll build yours from the packs you open. A few cards were too strong for their time, so you may only play one copy. Ready for your first pack?", happy: true,
        show: () => <div className="lesson-pack"><img src={asset("/packs/LOB.webp")} alt="" /></div>,
    },
];

/** Yugi's pages on either side of the tutorial's duel. `onDone`: on to the duel, or to a first run. */
export default function DeckLesson({ part, onDone, onLeave }: { part: "before" | "after"; onDone: () => void; onLeave: () => void }) {
    const PAGES = part === "before" ? BEFORE : AFTER;
    const [at, setAt] = useState(0);
    const [deck, setDeck] = useState(0);
    const page = PAGES[at]!, last = at === PAGES.length - 1;
    const next = () => (last ? onDone() : setAt(at + 1));
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (e.key === "ArrowRight" && !last) setAt((n) => Math.min(n + 1, PAGES.length - 1));
            if (e.key === "ArrowLeft") setAt((n) => Math.max(n - 1, 0));
        };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    }, [last, PAGES.length]);
    return (
        <main className="lesson" style={{ "--guide-stone": STONE } as React.CSSProperties}>
            <header className="lesson__top">
                <span>{part === "before" ? "The game" : "Your deck"} · {at + 1} of {PAGES.length}</span>
                <button type="button" onClick={onLeave}>Leave</button>
            </header>
            <div key={at} className="lesson__show">{page.show(deck, setDeck)}</div>
            <div className="lesson__say">
                <span className="lesson__yugi"><img src={asset(page.happy ? "/sprites/yugi_happy_guide.webp" : "/sprites/yugi_neutral_guide.webp")} alt="" /></span>
                <p className="lesson__tablet" role="status"><span className="guide__plate">Yugi</span>{page.text}</p>
            </div>
            <footer className="lesson__go">
                <button type="button" className="lesson__back" onClick={() => setAt(at - 1)} disabled={at === 0}>Back</button>
                <CartoucheButton next={last} onClick={next}>{!last ? "Next" : part === "before" ? "To the arena" : "I'm ready"}</CartoucheButton>
                <button type="button" className="lesson__back" onClick={onDone} disabled={last || part === "after"}>Skip to the duel</button>
            </footer>
        </main>
    );
}
