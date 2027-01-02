/*
 * The mist of a shadow match, on the run's wall (WebGL). A tide of shadow: waves of slow smoke roll
 * over the wall, each from a side of its own, so no part of it stays lit or dark. Where one lies the
 * torchlit stone gives way to the same wall lit by shadow magic, every carving glowing from inside,
 * with smoke in front; the carvings flare as it reaches them. (Chosen from scripts/prototypes/shadow-wall.)
 * That wall is a painting over our own (public/ui/walls/*-lit.webp, scripts/images/shadow-wall-art.mjs),
 * so the two line up, and the light comes and goes with the mist.
 */

const MIST_KEY = "ygo-mist";
const listeners = new Set<() => void>();

/** Whether the mist moves (Options); until chosen, it does unless the device asks for less motion. */
export function mistMoves(): boolean {
    try {
        const kept = localStorage.getItem(MIST_KEY);
        if (kept) return kept !== "off";
    } catch { /* private mode: as the device says */ }
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
export function setMistMoves(on: boolean) {
    try {
        localStorage.setItem(MIST_KEY, on ? "on" : "off");
    } catch { /* private mode: the choice just isn't remembered */ }
    listeners.forEach((l) => l());
}
export function onMistMoves(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
}

const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;
const FRAGMENT = `
precision highp float;
uniform vec2 size; uniform vec2 wall; uniform float t; uniform sampler2D lit;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float smoke(vec2 p) {
  float v = 0., a = .5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= .5; }
  return v;
}
float carved(vec3 c) { return smoothstep(.1, .5, c.b - .55 * (c.r + c.g)); } // (the glowing lines; the rest of the painting is dark stone)
// Two waves, half a crossing apart: how deep in one this place is, and (front) where it is just arriving.
float tide(float bend, out float front) {
  vec2 screen = size / min(size.x, size.y), from = (gl_FragCoord.xy - .5 * size) / min(size.x, size.y);
  float none = 1.; front = 0.;
  for (int i = 0; i < 2; i++) {
    float at = t / 17. + .5 * float(i), turn = mod(floor(at), 512.), u = fract(at);
    float angle = 6.283 * hash(vec2(turn * 3.7 + 1., float(i) * 9.1 + 4.));
    vec2 way = vec2(cos(angle), sin(angle));
    float far = .5 * dot(abs(way), screen), s = dot(from, way) + bend * .75;
    float head = mix(-far - .6, far + 1.6, u);             // (it starts and ends out of sight)
    none *= 1. - .95 * smoothstep(head + .05, head - .3, s) * smoothstep(head - 1.05, head - .45, s);
    front = max(front, exp(-pow((s - head + .12) * 6.5, 2.)));
  }
  return 1. - none;
}
void main() {
  float tall = step(size.x, size.y);
  vec2 p = gl_FragCoord.xy / min(size.x, size.y) * mix(2.1, 1.7, tall);
  // smoke that curls: the field is bent by itself, twice over, as it rises
  vec2 q = vec2(smoke(p + vec2(t * .045, -t * .03)), smoke(p + vec2(5.2, 1.3 - t * .05)));
  vec2 r = vec2(smoke(p + 2.2 * q + vec2(1.7, 9.2 - t * .06)), smoke(p + 2.2 * q + vec2(8.3 + t * .04, 2.8)));
  float f = smoke(p + 2. * r - vec2(0., t * .05));
  // where the tide is now, its edges bent by slow, broad billows so that no outline is left to see
  vec2 big = p * .9 + vec2(t * .02, -t * .03);
  vec2 bend = vec2(noise(big + 3.1), noise(big + 17.4)) - .5 + .7 * (r - .5);
  float front, gather = tide(bend.x, front);
  front *= smoothstep(0., .25, gather);
  float mist = smoothstep(.2, .95, gather * (.1 + 1.6 * f));
  float wisp = pow(smoothstep(.34, .72, f + .35 * (r.x - .5)), 1.5) * mist;
  // the wall lies as "cover", centred
  float k = max(size.x / wall.x, size.y / wall.y);
  vec2 w = (gl_FragCoord.xy - .5 * size) / (wall * k) + .5;
  vec3 c = texture2D(lit, vec2(w.x, 1. - w.y)).rgb;
  // how far the magic has come into the stone here: broad and soft, a little ahead of the smoke
  float in_ = smoothstep(.02, .8, gather * (.35 + 1.1 * r.x));
  // (the carvings wake after the stone has dimmed: a row of them lit at once would draw a straight line across the wall)
  float wake = smoothstep(.15, .9, in_);
  float glow = carved(c), spill = 0.;
  for (int i = 0; i < 12; i++) {                           // their light on the stone around them
    float a = float(i) * 2.4, far = 3. + float(i) * 1.5;
    spill += carved(texture2D(lit, vec2(w.x, 1. - w.y) + vec2(cos(a), sin(a)) * far / wall).rgb);
  }
  spill /= 12.;
  float breath = .7 + .75 * r.y;
  vec3 dim = vec3(.085) * vec3(.72, .5, 1.1);             // (what the stone under a carving would be, were it not lit)
  vec3 stone = mix(vec3(dot(c, vec3(.33))) * vec3(.62, .46, 1.), mix(dim, c, wake), glow);
  vec3 wallLit = stone * (.8 + glow * wake * breath * 1.15) + vec3(.38, .17, .78) * spill * wake * breath * .95;
  vec3 deep = vec3(.15, .06, .30), violet = vec3(.42, .22, .76);
  float veil = .8 * (wisp * .55 + mist * .12);                     // (smoke in front of the wall, which it hides a little)
  float cover = in_ * .9;
  vec3 light = mix(wallLit * cover, mix(deep, violet, wisp), veil);
  cover = mix(cover, 1., veil * .8);
  light += front * (glow * vec3(.56, .38, .9) + spill * vec3(.44, .2, .94)); // (the flare)
  light += (hash(gl_FragCoord.xy) - .5) / 255.;            // (no bands in the soft parts)
  gl_FragColor = vec4(clamp(light, 0., 1.), clamp(cover, 0., 1.));
}`;

/** The moment shown when the mist doesn't move: a wave well across the wall. */
const STILL = 43;

/** Puts a fragment shader to work on the whole canvas, and gives back where its uniforms are; null if it can't. (The pack's fire uses it too.) */
export function linkShader(gl: WebGLRenderingContext, fragment: string): ((name: string) => WebGLUniformLocation | null) | null {
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const known = new Map<string, WebGLUniformLocation | null>();
    return (name) => {
        if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name));
        return known.get(name)!;
    };
}

/** Draws the mist on `canvas` until the function it gives back is called; null where WebGL isn't there. */
export function startMist(canvas: HTMLCanvasElement, lit: string, ready: () => void): (() => void) | null {
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" });
    const at = gl && linkShader(gl, FRAGMENT);
    if (!gl || !at) return null;
    const size = at("size"), wall = at("wall"), time = at("t");

    let frame = 0, over = false, loaded = false, last = 0, clock = mistMoves() ? 40 + Math.random() * 600 : STILL;
    const draw = () => {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(size, canvas.width, canvas.height);
        gl.uniform1f(time, clock);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const tick = (now: number) => {
        frame = requestAnimationFrame(tick);
        if (now - last < 32) return; // thirty times a second is plenty for smoke
        clock += Math.min(0.1, (now - last) / 1000);
        last = now;
        draw();
    };
    const go = () => {
        cancelAnimationFrame(frame);
        if (over || !loaded) return;
        draw();
        if (mistMoves()) { last = performance.now(); frame = requestAnimationFrame(tick); }
    };
    const fit = () => {
        const sharp = Math.min(window.devicePixelRatio || 1, 1.25);
        canvas.width = Math.round(canvas.clientWidth * sharp);
        canvas.height = Math.round(canvas.clientHeight * sharp);
        if (loaded) draw();
    };
    const sized = new ResizeObserver(fit);
    sized.observe(canvas);
    fit();
    const stopListening = onMistMoves(go);

    const picture = new Image();
    picture.onload = () => {
        if (over) return;
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture);
        for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]] as const) gl.texParameteri(gl.TEXTURE_2D, key, value);
        gl.uniform2f(wall, picture.naturalWidth, picture.naturalHeight);
        loaded = true;
        go();
        ready();
    };
    picture.src = lit;

    return () => {
        over = true;
        cancelAnimationFrame(frame);
        sized.disconnect();
        stopListening();
        gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
}
