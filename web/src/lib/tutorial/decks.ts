/** The tutorial's example decks, made for it from the game's earliest cards: three ways to build, each with one plan. Cards by passcode: how many. */
const c = {
    laJinn: 97590747, fish: 23771716, ox: 5053103, bug: 54652250, faith: 31560081, skull: 70781052, soldier: 13039848, elf: 15025844, sangan: 26202165, witch: 78010363,
    wall: 13945283, hane: 7089711, redEyes: 74677422, raigeki: 12580477, darkHole: 53129443, heart: 4031928, pot: 55144522, reborn: 83764718, storm: 19613556,
    swords: 72302403, fissure: 66788016, pendant: 65169794, doomed: 79759861, poly: 24094653, trapHole: 4206964, mirror: 44095762, waboku: 12607053, jammer: 77414722, tools: 3819470,
};
export type Counted = [id: number, copies: number][];
export interface ExampleDeck { name: string; plan: string; monsters: Counted; spells: Counted; traps: Counted }

export const EXAMPLE_DECKS: readonly ExampleDeck[] = [
    {
        name: "Attackers",
        plan: "Strong 4-star monsters from the very first turn, and Spells to clear the way for them.",
        monsters: [[c.laJinn, 3], [c.fish, 3], [c.ox, 2], [c.skull, 2], [c.soldier, 2], [c.bug, 2], [c.elf, 1], [c.faith, 1], [c.sangan, 1], [c.witch, 1]],
        spells: [[c.fissure, 3], [c.pendant, 2], [c.doomed, 2], [c.pot, 1], [c.raigeki, 1], [c.darkHole, 1], [c.heart, 1], [c.reborn, 1], [c.storm, 1], [c.swords, 1]],
        traps: [[c.trapHole, 3], [c.waboku, 2], [c.mirror, 1], [c.jammer, 1], [c.tools, 1]],
    },
    {
        name: "Defenders",
        plan: "High DEF and flip effects hold the line while Traps wear the opponent down.",
        monsters: [[c.soldier, 3], [c.elf, 3], [c.bug, 3], [c.wall, 2], [c.hane, 2], [c.laJinn, 1], [c.skull, 1], [c.faith, 1]],
        spells: [[c.fissure, 3], [c.doomed, 3], [c.pot, 1], [c.raigeki, 1], [c.darkHole, 1], [c.heart, 1], [c.reborn, 1], [c.storm, 1], [c.swords, 1]],
        traps: [[c.trapHole, 3], [c.waboku, 3], [c.jammer, 2], [c.tools, 2], [c.mirror, 1]],
    },
    {
        name: "Fusion",
        plan: "Everything leads to one giant: Summoned Skull and Red-Eyes, joined by Polymerization.",
        monsters: [[c.redEyes, 3], [c.skull, 3], [c.laJinn, 3], [c.fish, 3], [c.soldier, 3], [c.bug, 2], [c.sangan, 1], [c.witch, 1]],
        spells: [[c.poly, 3], [c.fissure, 3], [c.pendant, 3], [c.pot, 1], [c.raigeki, 1], [c.darkHole, 1], [c.heart, 1], [c.reborn, 1], [c.storm, 1], [c.swords, 1]],
        traps: [[c.trapHole, 3], [c.mirror, 1], [c.waboku, 1]],
    },
];
export const countOf = (cards: Counted) => cards.reduce((n, [, copies]) => n + copies, 0);
export const CARD = c;
