import { linkShader, mistMoves, onMistMoves } from "./shadow-mist";

/*
 * The violet fire around the current pack of a shadow match (WebGL): tongues of it lick up the frame's
 * sides and off its top, from behind the pack, so its art and its gold stay clear. It moves, or not, with the mist.
 */
const FRAGMENT = `
precision highp float;
uniform vec2 size; uniform vec2 middle; uniform vec2 half_; uniform float unit; uniform float t;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float smoke(vec2 p) {
  float v = 0., a = .5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= .5; }
  return v;
}
void main() {
  vec2 p = (gl_FragCoord.xy - middle) / unit, box = half_ / unit; // (in pack heights, from the pack's middle)
  // the fire rises: what bends it goes up past the pack, faster than the shapes it bends
  vec2 bend = vec2(smoke(p * 5. + vec2(3.1, -t * .9)), smoke(p * 5. + vec2(17.4, -t * 1.1))) - .47;
  vec2 q = p + bend * vec2(.11, .09) * smoothstep(-box.y - .1, box.y, p.y);
  vec2 e = abs(q) - box + .03;
  float far = length(max(e, 0.)) + min(max(e.x, e.y), 0.) - .03;   // (from the frame's edge)
  float high = smoothstep(-box.y, box.y * 1.05, q.y);              // (low at the foot, tall at the top)
  // tongues: thin, drawn out upwards, each of its own height, with dark between them
  float tongue = smoke(vec2(q.x * 15., q.y * 3.4 - t * 1.3) + bend * 2.2);
  float lick = smoothstep(.3, .72, tongue);
  float above = smoothstep(box.y - .04, box.y + .06, q.y) * (1. - .6 * smoothstep(.0, box.x * 1.15, abs(q.x)));
  float reach = (mix(.03, .1, high) + above * .2) * (lick * 1.55 + .1);
  float heat = 1. - smoothstep(0., 1., max(far, 0.) / max(reach, .004));
  heat *= .25 + .95 * lick;
  float halo = exp(-max(far, 0.) * 13.) * mix(.2, .5, high);       // (its light on the wall)
  vec3 deep = vec3(.13, .03, .36), violet = vec3(.44, .15, .86), bright = vec3(.78, .56, 1.);
  vec3 c = mix(deep, violet, smoothstep(.1, .62, heat));
  c = mix(c, bright, smoothstep(.7, 1.15, heat) * .7);
  float body = smoothstep(.03, .8, heat) * .85;
  vec3 light = c * body + violet * halo * (1. - body) * .42;
  // nothing is left at the canvas's own edge, so it's never seen
  vec2 edge = min(gl_FragCoord.xy, size - gl_FragCoord.xy) / unit;
  float fade = smoothstep(0., .07, edge.x) * smoothstep(0., .07, edge.y);
  light += (hash(gl_FragCoord.xy) - .5) / 255. * body;
  gl_FragColor = vec4(clamp(light, 0., 1.), clamp(body * .72 + halo * .2, 0., 1.)) * fade;
}`;

/** Draws the fire on `canvas`, around `frame`, until the function it gives back is called; null where WebGL isn't there. */
export function startFlame(canvas: HTMLCanvasElement, frame: HTMLElement): (() => void) | null {
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" });
    const at = gl && linkShader(gl, FRAGMENT);
    if (!gl || !at) return null;
    let asked = 0, last = 0, seen = true, clock = mistMoves() ? 20 + Math.random() * 300 : 20;
    const draw = () => {
        gl.uniform1f(at("t"), clock);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const tick = (now: number) => {
        asked = requestAnimationFrame(tick);
        if (now - last < 32) return; // as the mist: thirty times a second
        clock += Math.min(0.1, (now - last) / 1000);
        last = now;
        draw();
    };
    const go = () => {
        cancelAnimationFrame(asked);
        draw();
        if (seen && mistMoves()) { last = performance.now(); asked = requestAnimationFrame(tick); }
    };
    const fit = () => {
        const c = canvas.getBoundingClientRect(), f = frame.getBoundingClientRect();
        if (!c.width || !f.width) return;
        const sharp = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(c.width * sharp);
        canvas.height = Math.round(c.height * sharp);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(at("size"), canvas.width, canvas.height);
        gl.uniform2f(at("middle"), (f.left + f.width / 2 - c.left) * sharp, (c.bottom - f.top - f.height / 2) * sharp);
        gl.uniform2f(at("half_"), (f.width / 2) * sharp, (f.height / 2) * sharp);
        gl.uniform1f(at("unit"), f.height * sharp);
        draw();
    };
    const sized = new ResizeObserver(fit);
    sized.observe(canvas);
    sized.observe(frame);
    // (Scrolled away, it isn't drawn.)
    const watched = new IntersectionObserver(([entry]) => { seen = entry!.isIntersecting; go(); });
    watched.observe(canvas);
    const stopListening = onMistMoves(go);
    fit();
    go();
    return () => {
        cancelAnimationFrame(asked);
        sized.disconnect();
        watched.disconnect();
        stopListening();
        gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
}
