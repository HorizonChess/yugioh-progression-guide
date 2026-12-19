import { eraseGuestData, guestSaves } from '@/lib/guest-saves';

beforeEach(() => localStorage.clear());

describe('erasing guest data', () => {
    it('removes the saves and what is kept beside them, and leaves preferences', () => {
        localStorage.setItem('yugioh-progression-saves-v2', JSON.stringify({ activeSaveId: 's1', saves: [{ id: 's1', name: 'Run', collection: { '46986414_LOB-005_Ultra Rare': 1 } }] }));
        localStorage.setItem('yugioh-progression-save', JSON.stringify({ currentSetIndex: 3, collection: { 46986414: 1 } }));
        localStorage.setItem('deckDraft:s1', '{}');
        localStorage.setItem('ygo-bot-record', '{}');
        localStorage.setItem('guestDuelTokens', '{}');
        // An account's own draft on a shared computer, and a preference: neither is guest data.
        localStorage.setItem('deckDraft:64a000000000000000000001', '{}');
        localStorage.setItem('ygo-guide', 'off');
        expect(guestSaves()).toHaveLength(1);

        eraseGuestData();

        expect(guestSaves()).toEqual([]);
        for (const key of ['yugioh-progression-save', 'deckDraft:s1', 'ygo-bot-record', 'guestDuelTokens']) expect(localStorage.getItem(key)).toBeNull();
        expect(localStorage.getItem('deckDraft:64a000000000000000000001')).toBe('{}');
        expect(localStorage.getItem('ygo-guide')).toBe('off');
    });
});
