/**
 * A soft ceiling for a set of sounds. However many land at once, they leave it no louder than 0.8 of what a speaker can take, which keeps
 * room for the music: the page's outputs add up in the device, and past 1 it crackles. What stays under 0.6 passes through untouched.
 */
export function ceiling(ctx: AudioContext): { input: AudioNode; output: AudioNode } {
    const KNEE = 0.6, TOP = 0.8, REACH = 4, STEPS = 4097;
    // (A shaper hears only -1 to 1, so a pile of sounds is scaled into that first.)
    const input = ctx.createGain(), shape = ctx.createWaveShaper(), curve = new Float32Array(STEPS);
    input.gain.value = 1 / REACH;
    for (let i = 0; i < STEPS; i++) {
        const x = ((i / (STEPS - 1)) * 2 - 1) * REACH, loud = Math.abs(x);
        curve[i] = loud <= KNEE ? x : Math.sign(x) * (KNEE + (TOP - KNEE) * Math.tanh((loud - KNEE) / (TOP - KNEE)));
    }
    shape.curve = curve;
    input.connect(shape);
    return { input, output: shape };
}
