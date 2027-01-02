import type { MatchResult } from "@/lib/storage";

/**
 * What a bot rival has to say, each in their own voice: before a match (looking back on the run, or at the set it's played on) and as
 * a game or a match ends (how it went: close, one-sided, given up, decided in the third game). Our own words, never lines from the
 * show. Nothing here gives a shadow match's cheats away.
 */
type Moment =
    /** Before a match: the run's first; after they won or lost the last one, and whether that was close or one-sided; three or more in a row; or a streak just broken (by them, or by you). */
    | "first" | "afterWin" | "afterLoss" | "afterCloseWin" | "afterCloseLoss" | "afterEasyWin" | "afterEasyLoss" | "winning" | "losing" | "brokeYours" | "brokeTheirs"
    /** As it ends: a game of a match still going, or the match itself. */
    | "tookGame" | "lostGame" | "wonMatch" | "lostMatch"
    /** How it ended, for a game or a match alike. */
    | "closeWin" | "closeLoss" | "easyWin" | "easyLoss" | "youQuit" | "deckedYou" | "deckedThem" | "trickLoss"
    /** The match went to its third game. */
    | "deciderWin" | "deciderLoss";

type Voice = Readonly<Record<Moment, readonly string[]>> & {
    /** A word on the set a match is played on, for the sets that mean something to them (by name, as on the timeline). */
    readonly sets: Readonly<Record<string, string>>;
};

const LINES: Readonly<Record<string, Voice>> = {
    kaiba: {
        first: ["So you're the one they sent. Try to make this worth my time.", "I've opened the same packs as you. The difference is what I do with them.", "Let's get this over with. I have a company to run."],
        afterWin: ["Back again? I expected you to have quit by now.", "Last time was a formality. So is this.", "You lost, and you changed what, exactly? Show me.", "I hope you spent those pity packs well. You needed them."],
        afterLoss: ["I've been over that last match, move by move. It won't happen again.", "Enjoy that win. I've already built the deck that answers it.", "You won once. I run on results, and one isn't a trend.", "My deck had a flaw. Had. Past tense."],
        afterCloseWin: ["You nearly had me last time. Nearly is the word losers use.", "Last match was closer than I allow. I've corrected that."],
        afterCloseLoss: ["You survived last time by a hair. Don't mistake that for skill.", "A few life points. That's all you won by. I counted."],
        afterEasyWin: ["Last time barely counted as a duel. Did you bring a real deck today?", "You lasted how many turns? Try to beat your record."],
        afterEasyLoss: ["What happened last time was a bad hand. I don't get two.", "You flattened me once. Now you have my full attention."],
        winning: ["{n} in a row. At this point I'm only testing my deck on you.", "{n} straight. Is there anyone else I can duel?", "{n} wins. My accountants would call you a reliable asset."],
        losing: ["{n} losses. I don't accept that number, and I don't intend to see {m}.", "You've made me rebuild everything, {n} times over. You'll regret that.", "{n} in a row. Nobody does that to me. Nobody."],
        brokeYours: ["Your little streak is over. Order has been restored.", "That's the end of your winning run. Get used to this view instead."],
        brokeTheirs: ["So you finally took one. It only took you how many tries?", "You broke my streak. I'll start a longer one today."],
        tookGame: ["One down. Don't waste my time with the next.", "Exactly as I calculated.", "That's one. Shall I send you the rest by mail?", "Game one goes to the better deck. So will the match."],
        lostGame: ["Hmph. One game decides nothing.", "So you do have teeth. Good. I was getting bored.", "Fine. Now I know what's in your deck.", "Take it. It's the only one you're getting."],
        wonMatch: ["Power decides duels. Today you had none.", "Go home and rethink your deck. All of it.", "The result was never in question. Only the time it took.", "Next time, bring something that can hurt me."],
        lostMatch: ["This isn't over. Nobody beats me and walks away.", "Savor it. My next deck is being built to break yours.", "Tch. The next set will settle this.", "You won the match. You haven't won the war."],
        closeWin: ["One more attack and you'd have had me. But you didn't have one.", "That was too close. I'll see to it that it isn't again."],
        closeLoss: ["A sliver of life points! You got away with that.", "One more turn. That's all I needed. One."],
        easyWin: ["Was that it? I've had harder duels against my own software.", "I've seen elevators put up more of a fight."],
        easyLoss: ["That wasn't a duel, that was an ambush. Again!", "What was that hand? I'm firing whoever shuffled."],
        youQuit: ["Giving up? At least you know when you're beaten.", "Surrender. The smartest move you've made all duel."],
        deckedYou: ["You ran out of cards. I never even had to finish you.", "No cards left. That's what poor planning looks like."],
        deckedThem: ["My deck ran dry? You stalled your way to that. Coward's win.", "Out of cards. I won't be outlasted twice."],
        trickLoss: ["A win without touching my life points. I'll be ready for that trick next time.", "So that's what you were hiding. Clever. Once."],
        deciderWin: ["Three games. You made me work for it, and that's all the praise you'll get.", "It went to the last game, and the last game was mine. As it should be."],
        deciderLoss: ["Two games to one. You were one duel from nothing, remember that.", "You needed all three games. I'll remember that, and so should you."],
        sets: {
            "Legend of Blue Eyes White Dragon": "They named this set after my dragon. Do you really think you can win here?",
            "Metal Raiders": "Metal Raiders. Traps like Mirror Force are for those who fear a real attack.",
            "Spell Ruler": "Blue-Eyes as a cartoon? Whoever printed Blue-Eyes Toon Dragon will hear from my lawyers.",
            "Pharaoh's Servant": "Jinzo shuts down every trap on the field. Finally, a card with my attitude.",
            "Magician's Force": "X, Y and Z: three machines, one cannon. Now this is engineering.",
            "Invasion of Chaos": "A dragon that wipes out the whole field. Invasion of Chaos understands me.",
            "Soul of the Duelist": "Monsters that level up. I skipped that part. I started at the top.",
            "Cybernetic Revolution": "Cyber Dragon walks onto an empty field for free. Efficient. I approve.",
            "The Duelist Genesis": "Synchro Summoning. New rules, same winner.",
            "Generation Force": "Xyz Monsters. They can change the game as often as they like. I adapt faster.",
            "Duelist Alliance": "Pendulum Scales. I give it a week before I've mastered it.",
            "Shining Victories": "Blue-Eyes, reborn in a new set. You should have stayed home today.",
        },
    },
    joey: {
        first: ["Hey, same packs, same road, may the best duelist win! That's me, by the way.", "All right, pal, no holdin' back! I didn't rip open all those packs for nothin'!", "First match of a long road! Let's make it a good one!"],
        afterWin: ["Ready for round two? I'm still warm from the last one!", "Hey, no hard feelin's about last time. I'm gonna do it again, though!", "Chin up, pal! Everybody loses to me sometimes!", "I told everybody about last time. Everybody!"],
        afterLoss: ["Last time ya got me. I stayed up all night fixin' my deck!", "Okay, okay, you won one. Ya ain't gettin' two!", "I figured out what went wrong last time. Mostly you!", "New packs, new deck, new me! Let's go!"],
        afterCloseWin: ["Man, last time was close! My heart's still goin'!", "One more hit and you'd have had me last time. What a duel!"],
        afterCloseLoss: ["I was THIS close last time! Ya saw it, right?", "A couple more life points and last time was mine. Just sayin'!"],
        afterEasyWin: ["Last time was over so fast my snacks were still warm!", "You okay after last time? That one got kinda ugly."],
        afterEasyLoss: ["We don't talk about last time. Last time never happened.", "Ya ran me over last time. I got the license plate, though!"],
        winning: ["{n} in a row! Somebody pinch me! Actually, don't, I'm on a roll!", "{n} straight wins, and they said I was all luck!", "{n} in a row! I'm gonna need a bigger trophy shelf!"],
        losing: ["{n} losses, and I'm still standin' here. I don't know how to quit!", "So I'm down {n}. That just makes a better comeback story!", "{n} in a row, huh? I'm due. I am SO due."],
        brokeYours: ["Ha! Your streak's over, and who ended it? This guy!", "They said you couldn't be stopped. They forgot to ask me!"],
        brokeTheirs: ["Aw, ya broke my streak! It was a beautiful streak!", "Okay, so I ain't unbeatable. Was nice while it lasted!"],
        tookGame: ["Ha! Didja see that? One more like that and it's mine!", "That's one for me! Keep 'em comin'!", "One down! I can almost taste it!", "Woo! Don't go anywhere, I'm just warmin' up!"],
        lostGame: ["Aw, man! Okay, shake it off. Plenty of duel left!", "Lucky shot! Next one's mine, just watch!", "Okay, ya got my attention now!", "That one's on me. Next one's on you!"],
        wonMatch: ["I did it! Man, that felt good. You were tough, pal!", "Winner! Come back any time ya want another!", "That's how we do it where I come from!", "Good duel! Burgers are on you!"],
        lostMatch: ["Aaargh! All right, good duel. Next time, I swear!", "Ya got me fair and square. I'm gonna go hug my deck now.", "Okay, that hurt. Same time next set?", "You're good, pal. Don't let it go to your head!"],
        closeWin: ["Phew! I had nothin' left! Don't scare me like that!", "By the skin of my teeth! That's the best way to win!"],
        closeLoss: ["No way! Ya had like, nothin' left! So close!", "Aw, c'mon! One more attack! One!"],
        easyWin: ["Wait, that's it? I had a whole speech ready!", "Whoa, I didn't know I could do that!"],
        easyLoss: ["What just hit me? Did anybody see what hit me?", "Okay, ouch. Can we pretend I was warmin' up?"],
        youQuit: ["Hey, don't give up! Ya never know what the next card is!", "You're foldin'? I never folded in my life! Okay, once."],
        deckedYou: ["You're outta cards? I didn't even know I was winnin'!", "No cards left, pal! Maybe pack a few more next time!"],
        deckedThem: ["Where'd my deck go? I had cards a minute ago!", "Outta cards! That's gotta be the longest way to lose!"],
        trickLoss: ["Hold on, ya can win like THAT? Since when?", "I had life points left! Lots of 'em! Aw, man!"],
        deciderWin: ["All three games! That's what I call a match!", "Down to the last duel, and I pulled it off! Did ya see that?"],
        deciderLoss: ["Two to one! You had to sweat for that, admit it!", "So close I could smell it! What a match, though."],
        sets: {
            "Legend of Blue Eyes White Dragon": "Blue-Eyes this, Blue-Eyes that. There's a Red-Eyes in this set too, y'know!",
            "Metal Raiders": "Metal Raiders! Time Wizard's in this one. Heads or tails, pal?",
            "Pharaoh's Servant": "Gearfried's in this set! A guy made of iron, and he's on MY side!",
            "Labyrinth of Nightmare": "Fairy Box flips a coin every time ya attack. My kinda card!",
            "Spell Ruler": "I don't get half these Ritual cards. Good thing I hit things instead!",
            "Ancient Sanctuary": "A set full of fairies and temples. I feel like I should whisper.",
            "Cybernetic Revolution": "Cyber Dragon for everybody? Man, my old beaters are sweatin'!",
            "The Duelist Genesis": "Synchro what now? Gimme a minute, I'm still readin' the rules!",
            "Generation Force": "So ya stack two monsters and get a better one? I can count to two! I'm in!",
            "Duelist Alliance": "Pendulums? I read that card three times. Let's just duel!",
            "Legendary Collection 4: Joey's World Mega Pack": "Look at the name on that pack! Joey's World! You're just livin' in it!",
        },
    },
    pegasus: {
        first: ["Welcome, welcome! Shall we turn the first page together?", "What a charming little collection you have. Do show me how it plays.", "A new story begins! I do so love the opening scene."],
        afterWin: ["Back for an encore? How delightfully stubborn of you.", "Our last duel was marvelous. For me, at any rate.", "No tears, I hope? I had such a lovely time last time.", "Do sit down. Same villain, new episode."],
        afterLoss: ["You surprised me last time. I so rarely get to say that.", "A plot twist! Very well, I have written us a new chapter.", "I've drawn up something special since you beat me.", "Losing to you gave me the most dreadful headache. Shall we?"],
        afterCloseWin: ["Last time had me on the edge of my seat! Do it again, won't you?", "You very nearly spoiled my ending last time. Naughty!"],
        afterCloseLoss: ["You escaped by a whisker last time. The cat is back, dear.", "Such a thin little margin last time. One might call it a smudge."],
        afterEasyWin: ["Last time was more of a short cartoon, wasn't it?", "Do last a little longer today, I've barely opened the juice."],
        afterEasyLoss: ["We shan't speak of last time. I've had that page torn out.", "You were positively beastly to me last time. I approve."],
        winning: ["{n} in a row, darling. It's becoming a rather predictable cartoon.", "{n} times now! Do try to spoil the ending for me.", "{n} wins. I may have to start dueling with my eyes shut."],
        losing: ["{n} defeats? My, my. Someone has been rewriting my script.", "{n} times you've had the last laugh. I do hate to miss a punchline.", "{n} in a row! I'm beginning to think I'm the comic relief."],
        brokeYours: ["Your winning streak has been cancelled. Poor ratings, I'm told.", "And so the hero's run comes to an end. I did write it that way."],
        brokeTheirs: ["You ended my lovely streak! I was going to have it framed.", "So the hero wins at last! The audience was getting restless."],
        tookGame: ["Oh, don't pout. There's another reel to go.", "And the curtain falls on act one. Wonderful!", "One for me! Shall we have an intermission?", "Delicious. I'll take another, thank you."],
        lostGame: ["Oh, bravo! Now it's getting interesting.", "How unexpected! I do love a little suspense.", "You have some nerve. I like it.", "Every good story needs a setback. This is mine."],
        wonMatch: ["And that's all, I'm afraid! You were a lovely audience.", "A happy ending. Not yours, but still.", "Fabulous! Do come again, you lose so gracefully.", "Roll the credits! My name goes first, of course."],
        lostMatch: ["Well played. I shall need a glass of something after that.", "Fabulous! Infuriating, but fabulous.", "I demand a sequel. With a better ending.", "You've beaten me. How very rude, and how very well done."],
        closeWin: ["Goodness, a cliffhanger! I nearly fell off it.", "So close! I shall tell everyone it was effortless."],
        closeLoss: ["By a brushstroke! You beat me by a single brushstroke!", "One more panel and the joke would have been on you."],
        easyWin: ["Over already? I hadn't even finished my opening monologue.", "That was less a duel and more a doodle."],
        easyLoss: ["Gracious! I've been erased!", "That was hardly sporting. I'd only just sat down."],
        youQuit: ["Leaving before the end? But that's the best part!", "You're closing the book early. I'll just imagine you lost, then. Oh, you did."],
        deckedYou: ["No cards left? The artist has run out of paper, how tragic.", "You've reached your last page, I'm afraid."],
        deckedThem: ["Out of cards! I do go on too long, everyone says so.", "My book ran out of pages. How embarrassing."],
        trickLoss: ["A secret ending! And I didn't see it coming. Marvelous.", "You won without laying a finger on me. How terribly elegant."],
        deciderWin: ["A three-act drama, with a perfect finale. Mine.", "All three games! I haven't been this entertained in ages."],
        deciderLoss: ["Beaten in the third act. That's where heroes usually do it.", "Two to one. I was so very nearly the star."],
        sets: {
            "Legend of Blue Eyes White Dragon": "The very first set. One never forgets one's first masterpiece.",
            "Spell Ruler": "Toon World is in this set! Oh, I could hug every single pack!",
            "Metal Raiders": "Metal Raiders. So much iron, so little whimsy.",
            "Magician's Force": "Magicians everywhere! All very serious. Not a single cartoon among them.",
            "Dark Crisis": "Dark Crisis. Gloomy title, isn't it? Let's cheer the place up.",
            "Cybernetic Revolution": "Machines again. Nobody draws by hand any more.",
            "The Duelist Genesis": "White cards! Synchros! Someone has been at my paint box.",
            "Generation Force": "Black cards now? How chic. Xyz Monsters do match my wine cellar.",
            "Duelist Alliance": "Cards in two colors at once. Pendulums! Why didn't I think of it?",
            "Dragons of Legend 2": "Toon Kingdom, at last! Promise me you won't win today. I'd be crushed.",
        },
    },
    yami_yugi: {
        first: ["Our roads begin with the same cards. Let's see where yours leads.", "I've built my deck with trust in every card. Have you?", "A long road lies ahead of us. Let's take the first step together."],
        afterWin: ["You've come back. That takes courage, and courage wins duels.", "A loss is only a lesson. Show me what you learned.", "You have new cards, and new resolve. I can see it.", "The last match is behind us. Duel me as if it never happened."],
        afterLoss: ["You dueled well last time. I won't underestimate you again.", "You've earned my respect. Now you'll face my best.", "I have thought long about our last duel. I'm ready.", "Defeat showed me what my deck was missing. Let me show you."],
        afterCloseWin: ["Last time a single card could have changed everything. Today it might.", "You were one attack from victory last time. I haven't forgotten it."],
        afterCloseLoss: ["We were both at the edge last time, and you held on. Well done.", "Our last match could have gone either way. Let's see about this one."],
        afterEasyWin: ["Last time your deck didn't answer you. Don't lose faith in it.", "I know you're stronger than our last duel showed."],
        afterEasyLoss: ["You gave me no time to answer last time. I'm prepared for that now.", "You overwhelmed me last time. I've learned from every move."],
        winning: ["{n} wins, and still you stand before me. Your spirit is strong.", "{n} times I've won. Yet each time, your deck answers a little louder.", "{n} in a row. But no streak lasts forever. Will you end it?"],
        losing: ["{n} losses. You have pushed me further than most. Don't stop now.", "{n} times you've bested me. My deck and I have much to prove.", "{n} defeats, and I'm grateful for each one. They've made me sharper."],
        brokeYours: ["Your winning streak has ended, but what you learned from it has not.", "You were on quite a run. It took everything I had to stop it."],
        brokeTheirs: ["You didn't give up, and you broke through. That is a duelist's heart.", "My streak is over, and it was you who ended it. I'm glad."],
        tookGame: ["The first step is mine. Don't lose faith in your cards.", "A fine game. But the match is not decided yet.", "This game is mine. Show me your answer.", "One duel is won. Stay sharp, and so will I."],
        lostGame: ["Well done. But my deck hasn't said its last word.", "Impressive. Now I must answer in kind.", "You saw further than I did. Let's see who does next.", "This game is yours. The match is still open."],
        wonMatch: ["It's over. You dueled with honor.", "The match is mine. Look to your deck, the answer is in there.", "A good match. We both leave it stronger.", "I won today. Tomorrow is yours to write."],
        lostMatch: ["You've won, and you deserved it. I look forward to our next duel.", "A true duelist's victory. Until we meet again.", "I have no excuses. You were the better duelist today.", "You beat me. Carry that with pride."],
        closeWin: ["One more blow would have finished me. You were magnificent.", "We both stood at the edge, and I was the last one standing."],
        closeLoss: ["So close! One more turn might have changed it all.", "You held on by a thread, and a thread was enough. Well fought."],
        easyWin: ["The cards weren't with you today. They will be again.", "It ended quickly. Don't judge your deck by this one duel."],
        easyLoss: ["You left me no opening at all. Remarkable.", "I could do nothing against that. A perfect attack."],
        youQuit: ["Never lay down your cards early. The next draw could save you.", "You stopped before the end. I'd have liked to see your last card."],
        deckedYou: ["Your deck is spent. Every card you draw has a price.", "No cards remain. Patience won this duel, not force."],
        deckedThem: ["My last card is drawn. You outlasted me.", "You won with patience. Few duelists have it."],
        trickLoss: ["You had another path to victory all along. Brilliant.", "I watched your monsters, and missed your true plan. Well played."],
        deciderWin: ["It took all three games. I'm honored by a rival like you.", "The last duel decided everything. What a match."],
        deciderLoss: ["Three games, and the last one yours. I'll remember this match.", "It came down to the final duel, and you didn't falter."],
        sets: {
            "Legend of Blue Eyes White Dragon": "The Dark Magician is in this set. So are the five pieces of Exodia. Be on guard.",
            "Metal Raiders": "A little Kuriboh is in this set. Never laugh at a small monster.",
            "Pharaoh's Servant": "Pharaoh's Servant. That name stirs something in me.",
            "Labyrinth of Nightmare": "Magic Cylinder sends your own strength back at you. Attack with care.",
            "Pharaonic Guardian": "Tombs, guardians, forgotten names. This set feels like home.",
            "Magician's Force": "Dark Magician Girl has joined the road. My deck has waited for this day.",
            "Invasion of Chaos": "Light and darkness in one soldier. Chaos rewards those who keep the balance.",
            "The Duelist Genesis": "Synchro Summoning joins monsters into something greater. I like its spirit.",
            "Generation Force": "Two monsters, overlaid as one. Even now, the game has secrets left.",
            "Duelist Alliance": "Pendulum Summoning. I wear a pendulum of my own, you know.",
            "Legendary Collection 3: Yugi's World Mega Pack": "My partner's name is on this pack. I can't very well lose today.",
            "The Dark Illusion": "The Dark Magician answers the call once more. So will I.",
        },
    },
};

/** How a game ended, for the loser's and the winner's words: null when there was nothing special about it. */
export type How = "close" | "easy" | "quit" | "deckout" | "trick" | null;

/** From the board as the game ended: the winner's life points, how many turns it took (both players'), and why it was over. */
export function howItEnded(o: { winnerLp: number; turn: number; reason: string }): How {
    if (/surrendered$/i.test(o.reason)) return "quit";
    if (/can't be drawn/i.test(o.reason)) return "deckout";
    if (/^Victory by/i.test(o.reason)) return "trick";
    if (o.winnerLp <= 1000) return "close";
    return o.winnerLp >= 8000 || o.turn <= 5 ? "easy" : null;
}

// What they said lately, on this device: a line isn't said again while there are others for the same moment.
const HEARD_KEY = "ygo-rival-heard", HEARD_MAX = 60;
const heard = (): string[] => {
    try {
        const list: unknown = JSON.parse(localStorage.getItem(HEARD_KEY) ?? "[]");
        return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
    } catch {
        return [];
    }
};
/** Call it as they begin to say a line. */
export function markHeard(line: string) {
    try {
        localStorage.setItem(HEARD_KEY, JSON.stringify([...heard().filter((l) => l !== line), line].slice(-HEARD_MAX)));
    } catch {
        // (Storage is blocked: lines may come round sooner.)
    }
}

/** A number from a run's or a duel's id, so two of them don't begin on the same line. */
const hash = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

/** One of these lines, starting from `seed`: the first not heard lately, else the one heard longest ago. */
function pick(lines: readonly string[], seed: number, n = 0): string {
    const said = heard();
    const filled = lines.map((_, i) => lines[(seed + i) % lines.length]!.replaceAll("{n}", String(n)).replaceAll("{m}", String(n + 1)));
    return filled.reduce((best, line) => (said.lastIndexOf(line) < said.lastIndexOf(best) ? line : best));
}

/** What they say as the next match is about to start, on `set`. `last`: how the last match ended, if it was seen on this device. */
export function beforeMatch(duelist: string, history: readonly Pick<MatchResult, "winner">[], o: { run?: string; set?: string; last?: How } = {}): string | null {
    const voice = LINES[duelist];
    if (!voice) return null;
    const seed = hash(o.run ?? "") + history.length, onSet = o.set ? voice.sets[o.set] : undefined;
    const last = history.at(-1)?.winner;
    if (!last) return pick(onSet ? [...voice.first, onSet] : voice.first, seed);
    const streak = (upTo: number) => {
        let n = 0;
        while (n < upTo && history[upTo - 1 - n]!.winner === history[upTo - 1]!.winner) n++;
        return n;
    };
    const n = streak(history.length), theirs = last === "opponent";
    if (n === 1 && streak(history.length - 1) >= 3) return pick(theirs ? voice.brokeYours : voice.brokeTheirs, seed);
    // (A streak is counted out loud at 3, 5, 7…, so a long one leaves room for the rest.)
    const counted = () => pick(theirs ? voice.winning : voice.losing, seed, n);
    if (n >= 3 && n % 2) return counted();
    if (onSet) return onSet;
    if (o.last === "close") return pick(theirs ? voice.afterCloseWin : voice.afterCloseLoss, seed);
    if (o.last === "easy") return pick(theirs ? voice.afterEasyWin : voice.afterEasyLoss, seed);
    return n >= 3 ? counted() : pick(theirs ? voice.afterWin : voice.afterLoss, seed);
}

/** What they say as a game ends, or the match with it. Nothing on a draw. `decider`: the match went to its last game. */
export function afterGame(duelist: string, o: { over: boolean; winner: "me" | "opp" | null; id: string; how?: How; decider?: boolean }): string | null {
    const voice = LINES[duelist];
    if (!voice || !o.winner) return null;
    const won = o.winner === "opp";
    const moment: Moment = o.how === "quit" && won ? "youQuit"
        : o.how === "deckout" ? (won ? "deckedYou" : "deckedThem")
        : o.how === "trick" && !won ? "trickLoss"
        : o.over && o.decider ? (won ? "deciderWin" : "deciderLoss")
        : o.how === "close" ? (won ? "closeWin" : "closeLoss")
        : o.how === "easy" ? (won ? "easyWin" : "easyLoss")
        : o.over ? (won ? "wonMatch" : "lostMatch") : won ? "tookGame" : "lostGame";
    return pick(voice[moment], hash(o.id));
}

// How the last match of a run ended, kept for what they say before the next one.
const LAST_KEY = "ygo-rival-last";
type Last = { run: string; set: string; won: boolean; how: How };
export function rememberMatch(last: Last) {
    try {
        localStorage.setItem(LAST_KEY, JSON.stringify(last));
    } catch {
        // (Storage is blocked: they won't remember how close it was.)
    }
}
/** How this match of the run ended, if this device saw it. */
export function recallMatch(run: string, match?: Pick<MatchResult, "winner" | "packName">): How {
    try {
        const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as Last | null;
        return last && match && last.run === run && last.set === match.packName && last.won === (match.winner === "player") ? last.how : null;
    } catch {
        return null;
    }
}

/** Every rival with lines. */
export const SPEAKERS: readonly string[] = Object.keys(LINES);
/** For the tests: everything a rival can say. */
export const voiceOf = (duelist: string) => LINES[duelist];
