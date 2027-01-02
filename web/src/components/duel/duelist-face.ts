import type { BotLevel, Duelist } from "@ygo/shared";
import { asset } from "@/lib/utils";

/** A duelist's sprite (the whole figure). */
export const sprite = (d: Duelist) => asset(`/sprites/${d.sprite}.webp`);
/** Where a sprite's face is across (most are centred), and down (most near the top; little Yugi's hair stands tall). */
const FACE_X: Record<string, string> = { mai: "58%" };
const FACE_Y: Record<string, string> = { yugi: "6%" };
/** Their face in a round frame: the top of the sprite as a background (the frame sets its size, e.g. `.op-face`). */
export const faceStyle = (d: Duelist) => ({ backgroundImage: `url('${sprite(d)}')`, backgroundPositionX: FACE_X[d.id] ?? "50%", ...(FACE_Y[d.id] ? { backgroundPositionY: FACE_Y[d.id] } : {}) });

/** A bot's level, as the player reads it. */
export const LEVEL_NAMES: Record<BotLevel, string> = { easy: "Easy", normal: "Normal", hard: "Hard" };
