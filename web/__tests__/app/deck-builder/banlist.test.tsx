import { act, fireEvent, render, screen } from '@testing-library/react';
import DeckBuilderPage from '@/app/deck-builder/page';
import { fetchCardsByIds } from '@/lib/api';

/* The deck builder holds a deck to the banlist of the set the run is at: forbidden and limited cards are one copy. */

const POT = 55144522, PLAIN = 7;
const card = (id: number) => ({
    id, name: id === POT ? 'Pot of Greed' : 'Plain Card', type: 'Spell Card', desc: '', race: 'Normal',
    card_images: [{ id, image_url: '', image_url_small: '', image_url_cropped: '' }],
});
const mockProgression = {
    activeSeriesId: 's1',
    series: { currentSetName: 'Later Set', rules: { packsPerSet: 24 }, members: [], mode: 'solo', matchHistory: [] },
    matchHistory: [],
    rewards: [],
    currentSetIndex: 1,
    collection: { [`${POT}_LOB_Common`]: 3, [`${PLAIN}_LOB_Common`]: 3 },
    saveDeck: jest.fn().mockResolvedValue(undefined),
    savedDecks: [],
    deleteDeck: jest.fn(),
    bannedCardIds: [],
    marks: new Set(),
};
jest.mock('@/context/ProgressionContext', () => ({ useProgression: () => mockProgression, alertRepoError: jest.fn() }));
jest.mock('@/lib/api', () => ({
    fetchCardsByIds: jest.fn(),
    fetchAllSets: jest.fn().mockResolvedValue([{ set_name: 'First Set', tcg_date: '2002-03-08' }, { set_name: 'Later Set', tcg_date: '2006-01-01' }]),
}));
jest.mock('@/components/layout/GuideSprite', () => function MockGuideSprite() { return null; });

beforeEach(() => {
    localStorage.clear();
    jest.mocked(fetchCardsByIds).mockImplementation((ids: number[]) => Promise.resolve(ids.map(card) as never));
});
const draft = () => JSON.parse(localStorage.getItem('deckDraft:s1')!) as { mainDeck: number[] };

it('takes one copy of a card on the list, and three of any other', async () => {
    const alert = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
    render(<DeckBuilderPage />);
    const pot = await screen.findByAltText('Pot of Greed'), plain = screen.getByAltText('Plain Card');
    expect(await screen.findByTitle('Banlist: one copy per deck')).toBeInTheDocument();
    await act(async () => {});
    fireEvent.doubleClick(pot);
    fireEvent.doubleClick(pot);
    expect(alert).toHaveBeenLastCalledWith('The banlist of this set allows one copy of this card.');
    for (let i = 0; i < 3; i++) fireEvent.doubleClick(plain);
    expect(draft().mainDeck).toEqual([POT, PLAIN, PLAIN, PLAIN]);
    alert.mockRestore();
});

it("won't save a deck from before the list changed until it fits", async () => {
    localStorage.setItem('deckDraft:s1', JSON.stringify({ name: 'Old Deck', mainDeck: [POT, POT], extraDeck: [], sideDeck: [] }));
    const alert = jest.spyOn(window, 'alert').mockImplementation(() => undefined);
    render(<DeckBuilderPage />);
    await screen.findByDisplayValue('Old Deck');
    await screen.findByTitle('Banlist: one copy per deck');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^save/i })));
    expect(alert).toHaveBeenLastCalledWith("Too many copies for this set's banlist: Pot of Greed (1 allowed).");
    expect(mockProgression.saveDeck).not.toHaveBeenCalled();
    alert.mockRestore();
});
