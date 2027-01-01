import { welcomeLines } from "@/lib/guide/welcome";

const words = (section: Parameters<typeof welcomeLines>[0], rival?: string) => welcomeLines(section, { mode: "solo", packs: 24, rival }).map((l) => l.text).join(" ");

describe("Yugi's welcome in a run against a bot rival", () => {
    it("never asks for a result to be recorded: the match is played here", () => {
        expect(words("record-match", "Seto Kaiba")).toContain("Seto Kaiba is waiting!");
        expect(words("record-match", "Seto Kaiba")).not.toMatch(/tell me how/i);
        expect(words("tour", "Seto Kaiba")).toContain("race Seto Kaiba");
    });

    it("reads as before in a solo run against the sets", () => {
        expect(words("record-match")).toContain("Tell me how the duel went!");
        expect(words("tour")).toContain("This is your road");
    });
});
