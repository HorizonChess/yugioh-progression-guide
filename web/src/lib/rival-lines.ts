import type { MatchResult } from "@/lib/storage";

/**
 * What a bot rival has to say, each in their own voice: before a match (on the versus plate: it looks back on the run so far) and as
 * a game or a match ends (on the result). Our own words, never lines from the show. Nothing here gives a shadow match's cheats away.
 */
type Moment =
    /** Before a match: the run's first, after they won or lost the last one, or three in a row either way. */
    | "first" | "afterWin" | "afterLoss" | "winning" | "losing"
    /** As it ends: a game of a match still going, or the match itself. */
    | "tookGame" | "lostGame" | "wonMatch" | "lostMatch";

const LINES: Readonly<Record<string, Readonly<Record<Moment, readonly string[]>>>> = {
    kaiba: {
        first: ["So you're the one they sent. Try to make this worth my time.", "I've opened the same packs as you. The difference is what I do with them."],
        afterWin: ["Back again? I expected you to have quit by now.", "Last time was a formality. So is this."],
        afterLoss: ["I've been over that last match, move by move. It won't happen again.", "Enjoy that win. I've already built the deck that answers it."],
        winning: ["{n} in a row. At this point I'm only testing my deck on you.", "{n} straight. Is there anyone else I can duel?"],
        losing: ["{n} losses. I don't accept that number, and I don't intend to see {m}.", "You've made me rebuild everything. You'll regret that."],
        tookGame: ["One down. Don't waste my time with the next.", "Exactly as I calculated."],
        lostGame: ["Hmph. One game decides nothing.", "So you do have teeth. Good. I was getting bored."],
        wonMatch: ["Power decides duels. Today you had none.", "Go home and rethink your deck. All of it."],
        lostMatch: ["This isn't over. Nobody beats me and walks away.", "Savor it. My next deck is being built to break yours."],
    },
    joey: {
        first: ["Hey, same packs, same road, may the best duelist win! That's me, by the way.", "All right, pal, no holdin' back! I didn't rip open all those packs for nothin'!"],
        afterWin: ["Ready for round two? I'm still warm from the last one!", "Hey, no hard feelin's about last time. I'm gonna do it again, though!"],
        afterLoss: ["Last time ya got me. I stayed up all night fixin' my deck!", "Okay, okay, you won one. Ya ain't gettin' two!"],
        winning: ["{n} in a row! Somebody pinch me! Actually, don't, I'm on a roll!", "{n} straight wins, and they said I was all luck!"],
        losing: ["{n} losses, and I'm still standin' here. I don't know how to quit!", "So I'm down {n}. That just makes a better comeback story!"],
        tookGame: ["Ha! Didja see that? One more like that and it's mine!", "That's one for me! Keep 'em comin'!"],
        lostGame: ["Aw, man! Okay, shake it off. Plenty of duel left!", "Lucky shot! Next one's mine, just watch!"],
        wonMatch: ["I did it! Man, that felt good. You were tough, pal!", "Winner! Come back any time ya want another!"],
        lostMatch: ["Aaargh, so close! All right, good duel. Next time, I swear!", "Ya got me fair and square. I'm gonna go hug my deck now."],
    },
    pegasus: {
        first: ["Welcome, welcome! Shall we turn the first page together?", "What a charming little collection you have. Do show me how it plays."],
        afterWin: ["Back for an encore? How delightfully stubborn of you.", "Our last duel was marvelous. For me, at any rate."],
        afterLoss: ["You surprised me last time. I so rarely get to say that.", "A plot twist! Very well, I have written us a new chapter."],
        winning: ["{n} in a row, darling. It's becoming a rather predictable cartoon.", "{n} times now! Do try to spoil the ending for me."],
        losing: ["{n} defeats? My, my. Someone has been rewriting my script.", "{n} times you've had the last laugh. I do hate to miss a punchline."],
        tookGame: ["Oh, don't pout. There's another reel to go.", "And the curtain falls on act one. Wonderful!"],
        lostGame: ["Oh, bravo! Now it's getting interesting.", "How unexpected! I do love a little suspense."],
        wonMatch: ["And that's all, I'm afraid! You were a lovely audience.", "A happy ending. Not yours, but still."],
        lostMatch: ["Well played. I shall need a glass of something after that.", "Fabulous! Infuriating, but fabulous."],
    },
    yami_yugi: {
        first: ["Our roads begin with the same cards. Let's see where yours leads.", "I've built my deck with trust in every card. Have you?"],
        afterWin: ["You've come back. That takes courage, and courage wins duels.", "A loss is only a lesson. Show me what you learned."],
        afterLoss: ["You dueled well last time. I won't underestimate you again.", "You've earned my respect. Now you'll face my best."],
        winning: ["{n} wins, and still you stand before me. Your spirit is strong.", "{n} times I've won. Yet each time, your deck answers a little louder."],
        losing: ["{n} losses. You have pushed me further than most. Don't stop now.", "{n} times you've bested me. My deck and I have much to prove."],
        tookGame: ["The first step is mine. Don't lose faith in your cards.", "A fine game. But the match is not decided yet."],
        lostGame: ["Well done. But my deck hasn't said its last word.", "Impressive. Now I must answer in kind."],
        wonMatch: ["It's over. You dueled with honor.", "The match is mine. Look to your deck, the answer is in there."],
        lostMatch: ["You've won, and you deserved it. I look forward to our next duel.", "A true duelist's victory. Until we meet again."],
    },
};

function say(duelist: string, moment: Moment, seed: number, n = 0): string | null {
    const lines = LINES[duelist]?.[moment];
    return lines ? lines[seed % lines.length]!.replaceAll("{n}", String(n)).replaceAll("{m}", String(n + 1)) : null;
}

/** What they say as the next match is about to start. The same until the next one is played. */
export function beforeMatch(duelist: string, history: readonly Pick<MatchResult, "winner">[]): string | null {
    const last = history.at(-1)?.winner;
    if (!last) return say(duelist, "first", 0);
    let n = 0;
    while (n < history.length && history[history.length - 1 - n]!.winner === last) n++;
    const theirs = last === "opponent";
    // (Alternating by the streak itself: a long one never repeats a line twice running.)
    return n >= 3 ? say(duelist, theirs ? "winning" : "losing", n, n) : say(duelist, theirs ? "afterWin" : "afterLoss", history.length);
}

/** What they say as a game ends, or the match with it. Nothing on a draw. */
export function afterGame(duelist: string, o: { over: boolean; winner: "me" | "opp" | null; seed: number }): string | null {
    if (!o.winner) return null;
    const won = o.winner === "opp";
    return say(duelist, o.over ? (won ? "wonMatch" : "lostMatch") : won ? "tookGame" : "lostGame", o.seed);
}

/** Every rival with lines. */
export const SPEAKERS: readonly string[] = Object.keys(LINES);
