"""Makes public/sounds from the original downloads (listed in public/sounds/CREDITS.md).

Run with Blender, which brings an audio encoder:
  blender -b --factory-startup --python-exit-code 1 -P web/scripts/sounds/build.py -- <downloads> <music out> <flips out>
<downloads> holds the boss fights' arena.wav and duel.mp3, the songs in picks/ under the
names they have here, and Kenney's pack unzipped in cards/. A last argument, a word, builds only the songs.
"""
import glob
import os
import sys
import wave

import aud
import numpy as np

src, music_out, flips_out = sys.argv[sys.argv.index("--") + 1:][:3]
RATE = 44100
# A boss track loops: it carries this much of its own end before its start, and of its start after its end, so
# the seam is the same music on both sides however much silence an MP3 decoder leaves at the front.
# Loop it from LEAD to LEAD + the length printed.
LEAD = 0.25
LEVEL = 0.18  # every track's average level


def read(path):
    s = aud.Sound(path)
    if s.specs[0] != RATE:
        s = s.resample(RATE, 2)
    return s.data().astype(np.float32)


def track(name, path, length=None):
    d = read(path)
    if length:
        # The last chord rings on over the beginning.
        n = round(length * RATE)
        d, tail = d[:n].copy(), d[n:]
        d[: len(tail)] += tail
    d = d * (LEVEL / np.sqrt((d ** 2).mean()))
    d = np.clip(d, -0.98, 0.98)
    pad = round(LEAD * RATE)
    out = np.concatenate([d[-pad:], d, d[:pad]]).astype(np.float32)
    aud.Sound.buffer(out, RATE).write(f"{music_out}/{name}.mp3", RATE, 2, aud.FORMAT_S16, aud.CONTAINER_MP3, aud.CODEC_MP3, 128000, 4096)
    print(name, "loop length", len(d) / RATE)


def song(name):
    """One of several that play in turn: whole, the silence at its ends cut, fading out if it stops dead."""
    d = read(glob.glob(f"{src}/picks/{os.path.basename(name)}.*")[0])
    if d.shape[1] == 1:
        d = np.repeat(d, 2, 1)
    heard = np.nonzero(np.abs(d).max(1) > 0.004)[0]
    d = d[heard[0]:heard[-1] + 1].copy()
    level = np.sqrt((d ** 2).mean())
    if np.sqrt((d[-RATE // 2:] ** 2).mean()) > level * 0.25:
        n = round(2.5 * RATE)
        d[-n:] *= np.linspace(1, 0, n)[:, None] ** 1.5
    d = np.clip(d * (LEVEL / level), -0.98, 0.98).astype(np.float32)
    aud.Sound.buffer(d, RATE).write(f"{music_out}/{name}.mp3", RATE, 2, aud.FORMAT_S16, aud.CONTAINER_MP3, aud.CODEC_MP3, 128000, 4096)
    print("SONG", name, round(len(d) / RATE, 1), flush=True)


def clip(name, start, end, gain=1.0):
    """A stretch of one of Kenney's recordings, in mono, its edges softened."""
    d = read(f"{src}/cards/{name}.ogg").mean(1)[round(start * RATE):round(end * RATE)].copy()
    d /= np.abs(d).max()
    fade = round(0.004 * RATE)
    d[:fade] *= np.linspace(0, 1, fade)
    d[-fade * 4:] *= np.linspace(1, 0, fade * 4)
    return d * gain


def write(name, *parts):
    """Lays (seconds, clip) parts over each other in a WAV."""
    n = max(round(at * RATE) + len(c) for at, c in parts)
    out = np.zeros(n)
    for at, c in parts:
        i = round(at * RATE)
        out[i:i + len(c)] += c
    out *= 0.9 / np.abs(out).max()
    with wave.open(f"{flips_out}/{name}.wav", "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((out * 32767).astype("<i2").tobytes())
    print(name, "%.2fs" % (n / RATE))


for d in ("menu", "arena", "duel", "shop", "bossfight"):
    os.makedirs(f"{music_out}/{d}", exist_ok=True)
os.makedirs(flips_out, exist_ok=True)
for name in ("menu/eastern-synth", "menu/eastern-arctic-dubstep", "menu/funked-up", "menu/midnight-cruiser",
             "arena/let-the-games-begin", "arena/action-track", "arena/the-rush", "shop/medieval-battle",
             "duel/tribal", "duel/desert-chase", "duel/simple-action-beat", "duel/the-groove", "duel/the-9th-circle",
             "duel/final-hour", "duel/chase", "duel/the-last-stand"):
    # (Those already made are left as they are.)
    if not os.path.exists(f"{music_out}/{name}.mp3"):
        song(name)
if len(sys.argv[sys.argv.index("--") + 1:]) > 3:
    sys.exit()
track("bossfight/boss-battle", f"{src}/arena.wav")
# 146 beats a minute: the last hit falls on the first beat of the 29th pair of bars.
track("bossfight/battle-theme-a", f"{src}/duel.mp3", 28 * 8 * 60 / 146)

# A card turning over: up is brighter, down duller.
write("turn-up", (0, clip("card-shove-1", 0.04, 0.2, 0.55)), (0.13, clip("card-place-2", 0.15, 0.26)))
write("turn-down", (0, clip("card-slide-5", 0.05, 0.2, 0.5)), (0.13, clip("card-place-1", 0.09, 0.26)))
