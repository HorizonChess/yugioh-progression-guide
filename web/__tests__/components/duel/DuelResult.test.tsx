import { act, fireEvent, render, screen } from "@testing-library/react";
import DuelResult from "@/components/duel/DuelResult";

const tea = { name: "Téa Gardner", bot: true };
const won = { winner: "me" as const, reason: "Téa Gardner's Life Points reached 0." };
const match = (over: boolean, winner: "me" | "opp" | null, score: [number, number]) => ({ games: 3 as const, game: 2, score, over, ...(over ? { winner } : { next: "next-duel" }) }) as never;

describe("DuelResult", () => {
    beforeEach(() => localStorage.clear());

    it("tells of the deck a win over a duelist lends, and leads back", () => {
        const onLeave = jest.fn();
        render(<DuelResult result={won} match={undefined} rival={tea} prize="tea:bc" onLeave={onLeave} />);
        expect(screen.getByRole("heading")).toHaveTextContent("You win!");
        expect(screen.getByRole("status")).toHaveTextContent("Deck unlocked");
        expect(screen.getByRole("status")).toHaveTextContent("Téa Gardner · Battle City");
        fireEvent.click(screen.getByRole("button", { name: "Back to the board" }));
        expect(onLeave).toHaveBeenCalledWith("win");
    });

    it("says nothing of a deck already won, a starter, a loss, or a game that doesn't decide the match", () => {
        localStorage.setItem("ygo-arena-decks-seen", JSON.stringify(["tea:bc"]));
        const { rerender } = render(<DuelResult result={won} match={undefined} rival={tea} prize="tea:bc" onLeave={() => {}} />);
        expect(screen.queryByRole("status")).toBeNull();
        localStorage.clear();
        rerender(<DuelResult result={won} match={undefined} rival={tea} prize="kaiba:dk" onLeave={() => {}} />);
        expect(screen.queryByRole("status")).toBeNull();
        rerender(<DuelResult result={{ winner: "opp", reason: "Your Life Points reached 0." }} match={undefined} rival={tea} prize="tea:bc" onLeave={() => {}} />);
        expect(screen.queryByRole("status")).toBeNull();
        expect(screen.getByRole("heading")).toHaveTextContent("Téa Gardner wins");
        rerender(<DuelResult result={won} match={match(false, null, [1, 0])} rival={tea} prize="tea:bc" onLeave={() => {}} />);
        expect(screen.queryByRole("status")).toBeNull();
        expect(screen.getByRole("button")).toHaveTextContent("On to game 3");
    });

    it("shows the deck with the match's score once the match is won", () => {
        render(<DuelResult result={won} match={match(true, "me", [2, 0])} rival={tea} prize="tea:bc" onLeave={() => {}} />);
        expect(screen.getByRole("heading")).toHaveTextContent("You win the match!");
        expect(screen.getByLabelText("You 2, Téa Gardner 0")).toBeInTheDocument();
        expect(screen.getByRole("status")).toHaveTextContent("Téa Gardner · Battle City");
    });

    it("a run's bot rival has a word to say about each game, and the match; a practice bot doesn't", () => {
        const kaiba = { name: "Seto Kaiba", bot: false, speaks: { duelist: "kaiba", run: "r1", set: "Metal Raiders" } }, words = () => { act(() => void jest.advanceTimersByTime(2500)); return screen.queryByRole("note")?.textContent; };
        jest.useFakeTimers();
        const { rerender } = render(<DuelResult result={won} match={match(false, null, [1, 0])} rival={kaiba} onLeave={() => {}} />);
        const game = words();
        expect(game).toBeTruthy();
        rerender(<DuelResult result={won} match={match(true, "me", [2, 0])} rival={kaiba} onLeave={() => {}} />);
        expect(words()).toBeTruthy();
        expect(words()).not.toBe(game);
        rerender(<DuelResult result={{ ...won, calledOff: true }} match={match(true, null, [1, 0])} rival={kaiba} onLeave={() => {}} />);
        expect(words()).toBeUndefined();
        rerender(<DuelResult result={won} match={match(true, "me", [2, 0])} rival={tea} onLeave={() => {}} />);
        expect(words()).toBeUndefined();
        jest.useRealTimers();
    });

    it("doesn't call the match won before the server has booked the game", () => {
        const late = (game: number, score: [number, number]) => ({ games: 3, game, score, over: false }) as never, lost = { winner: "opp" as const, reason: "You surrendered." };
        const kaiba = { name: "Seto Kaiba", bot: false };
        const { rerender } = render(<DuelResult result={lost} match={late(1, [0, 0])} rival={kaiba} onLeave={() => {}} />);
        expect(screen.getByRole("heading")).toHaveTextContent("Seto Kaiba wins game 1");
        expect(screen.getByLabelText("You 0, Seto Kaiba 1")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "On to game 2" })).toBeDisabled();
        rerender(<DuelResult result={lost} match={late(2, [0, 1])} rival={kaiba} onLeave={() => {}} />);
        expect(screen.getByRole("heading")).toHaveTextContent("Seto Kaiba wins the match");
        expect(screen.getByLabelText("You 0, Seto Kaiba 2")).toBeInTheDocument();
    });
});
