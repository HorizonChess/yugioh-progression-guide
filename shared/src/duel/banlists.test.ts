import { describe, expect, it } from 'vitest';
import { deckProblem } from '../decks';
import type { Card } from '../types';
import { banlistAt, copiesAllowed, copyLimitsAt } from './banlists';

const POT = 55144522, SANGAN = 26202165, MARSHMALLON = 31305911, DARK_MAGICIAN = 46986414;

describe('the banlist of the time', () => {
    it('is the one in force at a date, and none before the first', () => {
        expect(banlistAt('2002-03-08')).toBeNull();
        expect(banlistAt('2005-04-01')).toBe('2005-04-01');
        expect(banlistAt('2005-08-17')).toBe('2005-04-01');
        expect(banlistAt('2017-07-31')).toBe('2017-06-01');
        expect(banlistAt(undefined)).toBeNull();
    });

    it('lets a forbidden card be played once, and everything off the list three times', () => {
        // Pot of Greed: limited, then forbidden from October 2005 on.
        for (const date of ['2003-09-01', '2006-01-01', '2017-07-01']) expect(copiesAllowed(copyLimitsAt(date), POT)).toBe(1);
        expect(copiesAllowed(copyLimitsAt('2002-03-08'), POT)).toBe(3);
        expect(copiesAllowed(copyLimitsAt('2006-01-01'), DARK_MAGICIAN)).toBe(3);
        expect(Math.min(...copyLimitsAt('2006-01-01').values())).toBe(1);
    });

    it('changes with the years, and knows cards that were never in a booster', () => {
        expect(copiesAllowed(copyLimitsAt('2010-04-01'), MARSHMALLON)).toBe(1);
        expect(copiesAllowed(copyLimitsAt('2013-10-01'), MARSHMALLON)).toBe(3);
        expect(new Set(['2003-09-01', '2010-04-01', '2017-07-01'].map((d) => copyLimitsAt(d).size)).size).toBe(3);
    });

    it('keeps a deck from being saved with too many copies, side deck included', () => {
        const cards = new Map([POT, SANGAN].map((id) => [id, { id, name: id === POT ? 'Pot of Greed' : 'Sangan', type: 'Spell Card' } as Card]));
        const owned = new Map([[POT, 3], [SANGAN, 3]]), limits = copyLimitsAt('2005-05-01');
        expect(deckProblem({ mainDeck: [POT], extraDeck: [], sideDeck: [POT] }, cards, owned, new Set(), limits)).toBe('The banlist allows one copy of Pot of Greed');
        expect(deckProblem({ mainDeck: [POT], extraDeck: [], sideDeck: [] }, cards, owned, new Set(), limits)).toBeNull();
        // A ban won as a prize takes the card out for good.
        expect(deckProblem({ mainDeck: [POT], extraDeck: [], sideDeck: [] }, cards, owned, new Set([POT]), limits)).toBe('Pot of Greed is banned');
    });
});
