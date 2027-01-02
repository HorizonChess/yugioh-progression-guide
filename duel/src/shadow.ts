import { OcgLocation as L, OcgMessageType as M, OcgQueryFlags as Q, type OcgMessage } from 'ocgcore-wasm';
import type { DuelView } from '@ygo/shared';
import type { DuelSession, Team } from './session';
import { evaluate, isWipe } from './bot-eval';

/*
 * A shadow match: the bot rival cheats, each in their own way, and the player is never told (their rivals in the anime weren't either).
 * (But for a joke: in the duel's log, a draw Yugi bent has a small "i" that plays a video about Pot of Greed. It explains nothing.)
 *
 *   Yami Yugi   the Heart of the Cards, only in a tough spot (`inTrouble`): twice a duel the card he needs is on top of his Deck as he
 *               draws, and twice a duel he draws one card more. (v 1: as soon as he's behind at all.)
 *   Pegasus     the Millennium Eye: he sees the player's hand and Set cards (`sees`: bot-belief.ts asks it, for the copies his look-ahead plays on in).
 *   Joey        luck: coins and dice lean his way (and his packs and prizes, api/src/game/rival.ts).
 *   Kaiba       money: he buys cards between matches (api/src/game/rival.ts). In a duel he plays fair.
 *
 * A duel is rebuilt by playing its answers again (a reload, Back, the server), so everything here follows from the duel alone: no
 * clock, no random numbers but the engine's own. Changing what it decides breaks the shadow matches under way, so that needs a
 * new `v` in the setup, with the old way kept for the old ones.
 */

export type ShadowPower = 'heart' | 'eye' | 'luck';
/** In a duel's setup: who cheats, and how. */
export interface Shadow { team: Team; power: ShadowPower; v: 1 | 2 }
/** What a duel that starts now goes by. */
export const SHADOW_VERSION = 2;

/** Each rival's way, in a duel (Kaiba's is between them). */
export const SHADOW_POWER: Readonly<Record<string, ShadowPower>> = { yami_yugi: 'heart', pegasus: 'eye', joey: 'luck' };

/** What Yugi has used so far (part of the session's state, so a copy of the duel has it too). */
export interface HeartUsed { free: boolean; low: boolean; draws: number; turn: number }
export const unusedHeart = (): HeartUsed => ({ free: false, low: false, draws: 0, turn: 0 });

const MOST_DRAWS = 2, LOW = 4000, HEAVY = 2000;
/** Of 100 coins, how many fall well for the lucky one, and for the other. */
const LUCKY = 75, UNLUCKY = 40;
/** A hint of our own (to `show`, never to a player): what the next toss came to. Its high bits, then 1 for dice, then the results. */
const MARK = 0x5ad, AT = 40n, DICE = 36n;
const HINT_NUMBER = 7;

const TYPE_MONSTER = 0x1;

/** Whether `team` sees the other player's hand and Set cards. */
export const sees = (duel: DuelSession, team: Team): boolean => duel.setup.shadow?.power === 'eye' && duel.setup.shadow.team === team;

/** Lua run as the duel is made, before its cards: null when nothing needs it. */
export function shadowSetup(shadow: Shadow | undefined): string | null {
    if (shadow?.power === 'heart') {
        return `SHADOW_DRAW=0
local e=Effect.GlobalEffect()
e:SetType(EFFECT_TYPE_FIELD) e:SetProperty(EFFECT_FLAG_PLAYER_TARGET) e:SetCode(EFFECT_DRAW_COUNT) e:SetTargetRange(1,0)
e:SetCondition(function() return SHADOW_DRAW==Duel.GetTurnCount() end) e:SetValue(2)
Duel.RegisterEffect(e,${shadow.team})`;
    }
    // The result is settled first and told to the board (the hint), then the engine's own toss is made for show. A re-toss (Second
    // Coin Toss) comes in the middle of a toss, and is the one that counts.
    if (shadow?.power === 'luck') {
        return `do
local coin,dice,call=Duel.TossCoin,Duel.TossDice,Duel.AnnounceCoin
local called,deep,last=nil,0,nil
local function tell(p,kind,bits) Duel.Hint(${HINT_NUMBER},p,(${MARK}<<${AT})|(kind<<${DICE})|bits) end
local function toss(f) deep=deep+1 f() deep=deep-1 end
Duel.AnnounceCoin=function(p,...) local r=call(p,...) called={p,r} return r end
Duel.TossCoin=function(p,n,...)
 if n<1 or n>30 then return coin(p,n,...) end
 local who,want=p,COIN_HEADS
 if called then who,want=called[1],called[2] end
 local out,bits={},0
 for i=1,n do
  local well=Duel.GetRandomNumber(1,100)<=(who==${shadow.team} and ${LUCKY} or ${UNLUCKY})
  local heads=(want==COIN_HEADS)==well
  out[i]=heads and COIN_HEADS or COIN_TAILS
  if heads then bits=bits|(1<<(i-1)) end
 end
 tell(p,0,bits) last=out
 toss(function() coin(p,n) end)
 local r=last
 if deep==0 then called=nil last=nil end
 return table.unpack(r)
end
Duel.TossDice=function(p,n,m,...)
 m=m or 0
 if n<0 or m<0 or n+m<1 or n>12 or m>12 then return dice(p,n,m,...) end
 local out={}
 local function roll(who,k)
  if k<1 then return end
  local bits=0
  for i=1,k do
   local a,b=Duel.GetRandomNumber(1,6),Duel.GetRandomNumber(1,6)
   local d=who==${shadow.team} and math.max(a,b) or (Duel.GetRandomNumber(1,2)==1 and math.min(a,b) or a)
   out[#out+1]=d bits=bits|(d<<((i-1)*3))
  end
  tell(who,1,bits)
 end
 roll(p,n) roll(1-p,m) last=out
 toss(function() if m>0 then dice(p,n,m) else dice(p,n) end end)
 local r=last
 if deep==0 then last=nil end
 return table.unpack(r)
end
end`;
    }
    return null;
}

/** What the lucky one's tosses came to, in place of the engine's own (and our hints taken out). `told`: results not shown yet, by kind and player. */
export function bendTosses(messages: OcgMessage[], told: Map<string, bigint>): OcgMessage[] {
    return messages.flatMap((m): OcgMessage[] => {
        if (m.type === M.HINT && BigInt(m.hint) >> AT === BigInt(MARK)) {
            const bits = BigInt(m.hint);
            told.set(`${(bits >> DICE) & 1n}:${m.player}`, bits & ((1n << DICE) - 1n));
            return [];
        }
        if (m.type === M.TOSS_COIN) {
            const bits = take(told, `0:${m.player}`);
            return [bits === null ? m : { ...m, results: m.results.map((_, i) => ((bits >> BigInt(i)) & 1n) === 1n) }];
        }
        if (m.type === M.TOSS_DICE) {
            const bits = take(told, `1:${m.player}`);
            return [bits === null ? m : { ...m, results: m.results.map((_, i) => Number((bits >> BigInt(i * 3)) & 7n)) }];
        }
        return [m];
    });
}
function take(told: Map<string, bigint>, key: string): bigint | null {
    const v = told.get(key);
    told.delete(key);
    return v ?? null;
}

/**
 * A tough spot: below half his Life Points and behind on them, or a board he can't stand up to (their strongest attacker is beyond
 * anything of his, and together they have 2000 ATK more than he does, or half of what he has left).
 */
export function inTrouble(view: Pick<DuelView, 'me' | 'opp'>): boolean {
    const { me, opp } = view, attack = (side: typeof me) => side.monsters.flatMap((c) => (c?.faceUp && !c.defense ? [Math.max(c.atk ?? 0, 0)] : []));
    const theirs = attack(opp), mine = attack(me), sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
    const walls = me.monsters.flatMap((c) => (c?.faceUp && c.defense ? [Math.max(c.def ?? 0, 0)] : []));
    if (me.lp < LOW && me.lp < opp.lp) return true;
    return Math.max(0, ...theirs) > Math.max(0, ...mine, ...walls) && sum(theirs) - sum(mine) >= Math.min(HEAVY, me.lp / 2);
}

/** As Yugi's turn starts, before he draws: whether he calls on the Heart of the Cards, and for what. Returns Lua to run, or null. */
export function heartOfTheCards(duel: DuelSession, used: HeartUsed): string | null {
    const shadow = duel.setup.shadow;
    // (His first turn is played with what he was dealt. With the Decks turned over, everyone sees their tops.)
    if (shadow?.power !== 'heart' || duel.turnPlayer !== shadow.team || duel.turn < 3 || used.turn === duel.turn || duel.reversed) return null;
    const team = shadow.team, view = duel.view(team), low = view.me.lp < LOW, behind = evaluate(view, duel.engine) < 0;
    const old = shadow.v === 1;
    if (!old && !inTrouble(view)) return null;
    const deck = duel.core.duelQueryLocation(duel.handle!, { flags: Q.CODE, controller: team, location: L.DECK }).map((c) => c?.code ?? 0);
    if (deck.length < 2) return null;
    const may = !old || low ? !used.low || !used.free : !used.free && behind;
    if (may) {
        const worth = deck.map((code) => need(duel, team, code)), top = Math.max(...worth), usual = worth.reduce((a, b) => a + b, 0) / worth.length;
        // A card that changes things, not just a better one; and not the one already there.
        if (top >= usual + 1 && worth[worth.length - 1]! < top) {
            // (Two slots: in v 1 one of them waits for when he's low.)
            if (low && !used.low || used.free) used.low = true;
            else used.free = true;
            used.turn = duel.turn;
            return `local g=Duel.GetFieldGroup(${team},LOCATION_DECK,0) local a,b
for c in aux.Next(g) do if c:GetSequence()==${worth.indexOf(top)} then a=c elseif c:GetSequence()==${deck.length - 1} then b=c end end
local x,y=a:GetOriginalCode(),b:GetOriginalCode()
if x~=y then a:Recreate(y,nil,nil,nil,nil,nil,nil,nil,nil,nil,nil,nil,true) b:Recreate(x,nil,nil,nil,nil,nil,nil,nil,nil,nil,nil,nil,true) end`;
        }
    }
    if (used.draws < MOST_DRAWS && view.me.hand.length <= 2 && (!old || behind || low)) {
        used.draws++;
        used.turn = duel.turn;
        return `SHADOW_DRAW=Duel.GetTurnCount()`;
    }
    return null;
}

/** How much a card would help right now: the win, an answer to their strongest monster, a monster that can be played this turn. */
function need(duel: DuelSession, team: Team, code: number): number {
    const view = duel.view(team), card = duel.engine.cardData(code);
    if (!card) return 0;
    const strength = (c: { atk?: number; def?: number; faceUp: boolean; attack?: boolean }) => (c.faceUp ? Math.max(c.atk ?? 0, 0) : 1400);
    const theirs = view.opp.monsters.flatMap((c) => (c ? [strength(c)] : [])), mine = view.me.monsters.flatMap((c) => (c ? [strength(c)] : []));
    const wall = Math.max(0, ...theirs), best = Math.max(0, ...mine);
    if (card.type & TYPE_MONSTER) {
        const tributes = card.level >= 7 ? 2 : card.level >= 5 ? 1 : 0;
        if (tributes > mine.length) return 0;
        const atk = Math.max(0, card.attack);
        if (!theirs.length) return mine.reduce((a, b) => a + b, 0) + atk >= view.opp.lp ? 8 : atk / 1000;
        return atk > wall && best <= wall ? 2 + atk / 1000 : atk / 1500;
    }
    const script = duel.engine.readScript(`c${code}.lua`) ?? '';
    const removes = /CATEGORY_(DESTROY|REMOVE|CONTROL)\b/.test(script), draws = /CATEGORY_DRAW\b/.test(script);
    if (removes && theirs.length && wall >= best) return isWipe(duel.engine, code) ? 2 + theirs.length : 3;
    if (draws && view.me.hand.length <= 2) return 2.2;
    return removes ? 1 : 0.5;
}
