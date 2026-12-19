"""Prototype stills for three small props, three alternatives each, to choose
from: the die a card rolls (a three-quarter view and the 5 face square-on),
the coin a card flips (heads and tails), and the chip a medallion shows when a
player has no photo (gold for you, red for the rival).

Built with the rewards altar's kit (render_relics.py: its room, lights,
materials and shapes) and the versus plate's camera (render_versus.py), so the
props belong with that art. The coins and chips are reliefs: a disc sculpted
point by point from a height function, as the kit's wax seal is.

    blender -b --factory-startup -P tools/blender/render_props.py -- [--out DIR] [--only NAME] [--draft]

Writes 512px PNGs on a transparent background to DIR (default
tools/blender/out/props, not committed). Deterministic: no randomness.
"""

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_relics as R  # noqa: E402
import render_versus as V  # noqa: E402

rad, lin, FACE = math.radians, R.lin, R.FACE
hyp, step = math.hypot, R._step
SIZE = 512


# ---------------------------------------------------------------- materials

def ivory(name: str = "ivory") -> bpy.types.Material:
    """Aged ivory or bone: cream, a long faint grain, brown where it is handled least."""
    m, nt, bsdf = R._mat(name)
    co = R._coord(nt)
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.0, 1.0, 9.0)
    nt.links.new(co, mp.inputs["Vector"])
    grain = R._range(nt, R._noise(nt, 5.0, 5.0, 0.6, coord=mp.outputs["Vector"]), 0.35, 0.7, 0, 1)
    col = R._mix(nt, grain, lin("#b9aa86"), lin("#e4dcc6"))
    col = R._mix(nt, R._range(nt, R._noise(nt, 2.0, 4.0, coord=co), 0.45, 0.75, 0, 0.35), col, lin("#a08a5a"))
    col = R._mix(nt, R._range(nt, R._crevice(nt, 0.1), 0.5, 0.95, 0, 1), lin("#5a3c18"), col)
    nt.links.new(col, bsdf.inputs["Base Color"])
    R._set(bsdf, Roughness=0.36, Subsurface_Weight=0.2, Subsurface_Scale=0.05, Coat_Weight=0.2, Coat_Roughness=0.25)
    R._bump(nt, bsdf, R._noise(nt, 14.0, 4.0, coord=mp.outputs["Vector"]), 0.15, 0.006)
    return m


def obsidian(name: str = "obsidian") -> bpy.types.Material:
    """Polished black basalt: the versus plate's stone, rubbed to a sheen."""
    m, nt, bsdf = R._mat(name)
    co = R._coord(nt)
    tone = R._range(nt, R._noise(nt, 4.0, 5.0, 0.6, coord=co), 0.3, 0.7, 0, 1)
    col = R._mix(nt, tone, lin("#0c0a09"), lin("#2a221c"))
    col = R._mix(nt, R._range(nt, R._noise(nt, 50.0, 4.0, 0.7, coord=co), 0.5, 0.8, 0, 0.5), col, lin("#473c31"))
    nt.links.new(col, bsdf.inputs["Base Color"])
    R._set(bsdf, Roughness=0.34, Coat_Weight=0.6, Coat_Roughness=0.16)
    R._bump(nt, bsdf, R._noise(nt, 50.0, 4.0, 0.7, coord=co), 0.2, 0.004)
    return m


def lapis(name: str = "lapis") -> bpy.types.Material:
    """Lapis lazuli: clouded deep blue under a polish, flecked with gold."""
    m, nt, bsdf = R._mat(name)
    co = R._coord(nt)
    cloud = R._range(nt, R._noise(nt, 3.0, 5.0, 0.65, coord=co), 0.3, 0.72, 0, 1)
    col = R._mix(nt, cloud, lin("#10286e"), lin("#2f5fd0"))
    v = nt.nodes.new("ShaderNodeTexVoronoi")
    v.inputs["Scale"].default_value = 26.0
    nt.links.new(co, v.inputs["Vector"])
    fleck = R._range(nt, v.outputs["Distance"], 0.03, 0.09, 1.0, 0.0)
    nt.links.new(R._mix(nt, fleck, col, lin("#f0c25a")), bsdf.inputs["Base Color"])
    nt.links.new(fleck, bsdf.inputs["Metallic"])
    R._set(bsdf, Roughness=0.2, Coat_Weight=0.9, Coat_Roughness=0.06)
    return m


# ---------------------------------------------------------------- the die

# (normal, the face's own right, its up, pips): opposite faces sum to 7, and
# 1, 2, 3 run anticlockwise round their corner, as on a western die.
DIE_FACES = [
    ((0, 0, 1), (1, 0, 0), (0, 1, 0), 5), ((0, 0, -1), (1, 0, 0), (0, 1, 0), 2),
    ((0, -1, 0), (1, 0, 0), (0, 0, 1), 6), ((0, 1, 0), (1, 0, 0), (0, 0, 1), 1),
    ((1, 0, 0), (0, 1, 0), (0, 0, 1), 4), ((-1, 0, 0), (0, 1, 0), (0, 0, 1), 3),
]
_D = 0.25
PIPS = {
    1: [(0, 0)],
    2: [(-_D, -_D), (_D, _D)],
    3: [(-_D, -_D), (0, 0), (_D, _D)],
    4: [(-_D, -_D), (_D, -_D), (-_D, _D), (_D, _D)],
    5: [(-_D, -_D), (_D, -_D), (0, 0), (-_D, _D), (_D, _D)],
    6: [(-_D, -_D), (-_D, 0), (-_D, _D), (_D, -_D), (_D, 0), (_D, _D)],
}


def rounded(name, size, mat, bevel, parent=None, loc=(0, 0, 0), seg=6) -> bpy.types.Object:
    """A box whose edges are rolled over (more segments than the kit's box, for a die's big round corners)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts[:])
    R._bevel(bm, bevel, seg)
    return R._finish(bm, name, mat, loc, parent=parent)


def dome(name, r, h, mat, loc, normal, parent, flat: float = 0.0) -> bpy.types.Object:
    """A round stud standing `h` off a face: domed, or flat-topped out to `flat` of its radius."""
    prof = [(0, h)]
    if flat:
        prof += [(r * flat, h)]
        prof += [(r * (flat + (1 - flat) * math.sin(rad(a))), h * math.cos(rad(a))) for a in range(15, 91, 15)]
    else:
        prof += [(r * math.sin(rad(a)), h * math.cos(rad(a))) for a in range(10, 91, 10)]
    prof += [(0, 0)]
    rot = Vector((0, 0, 1)).rotation_difference(Vector(normal)).to_euler()
    return R.lathe(name, prof, mat, loc=loc, rot=rot, seg=40, parent=parent, sharp=50)


def die(sc, variant: str, view: str) -> None:
    """A die, in one of three makes: `ivory` (aged bone, gold pips let in flush
    with a dark seam round each), `basalt` (black stone panels set in a gold
    cage that shows along every edge, gold studs), `lapis` (flecked blue
    stone, each pip a gold stud in a gold collar). `view` is "three" (5 up, 6
    and 4 toward the camera) or "face1" to "face6" (that face square-on, as it lands in the app)."""
    root = R.empty("root")
    gold = R.metal("gold", "#f2c35a", 0.24)
    dark = R.plain("seam", "#1a0f06", 0.8)
    out = 0.5   # how far a face's surface is from the centre
    if variant == "ivory":
        rounded("body", (1, 1, 1), ivory(), 0.15, root)
    elif variant == "lapis":
        rounded("body", (1, 1, 1), lapis(), 0.12, root)
    else:
        rounded("cage", (1, 1, 1), gold, 0.07, root, seg=4)
        stone = obsidian()
        for n, u, v, _ in DIE_FACES:
            size = tuple(0.05 if n[k] else 0.84 for k in range(3))
            rounded("panel", size, stone, 0.02, root, tuple(c * 0.49 for c in n), seg=3)
        out = 0.515
    for n, u, v, count in DIE_FACES:
        if view != "three" and view != f"face{count}":
            continue   # square-on, the other faces' studs would only notch the outline
        for a, b in PIPS[count]:
            at = tuple(n[k] * out + u[k] * a + v[k] * b for k in range(3))
            if variant == "ivory":
                dome("seam", 0.105, 0.004, dark, at, n, root, flat=0.9)
                dome("pip", 0.086, 0.012, gold, at, n, root, flat=0.8)
            elif variant == "lapis":
                dome("collar", 0.105, 0.012, gold, at, n, root, flat=0.85)
                dome("pip", 0.07, 0.04, gold, at, n, root)
            else:
                dome("pip", 0.095, 0.045, gold, at, n, root)
    if view == "three":
        root.rotation_euler = (0, 0, rad(-38))
        R.camera(sc, 1.95, (0, 0, -0.02), elev=33.0)
    else:
        up = next(n for n, _, _, count in DIE_FACES if view == f"face{count}")
        root.rotation_euler = Vector(up).rotation_difference(Vector((0, -1, 0))).to_euler()
        V.front(sc, 1.2)


# ---------------------------------------------------------------- reliefs

def relief(name, r, height, mats, n: int = 340) -> bpy.types.Object:
    """A disc of radius r facing the camera, sculpted point by point.
    `height(x, y)` takes a point of the unit disc (x right, y up) and gives
    (how far it stands toward the camera, in radii; which of `mats` it wears).
    `n` is how many points across: more for a piece shown large."""
    verts, wear = [], []
    for j in range(n + 1):
        v = -1 + 2 * j / n
        for i in range(n + 1):
            u = -1 + 2 * i / n
            # a square grid squeezed onto the disc: even spacing, a true round edge
            x, y = u * math.sqrt(1 - v * v / 2), v * math.sqrt(1 - u * u / 2)
            h, w = height(x, y)
            verts.append((x * r, -h * r, y * r))
            wear.append(w)
    faces, face_mat = [], []
    for j in range(n):
        for i in range(n):
            a = j * (n + 1) + i
            faces.append((a, a + 1, a + n + 2, a + n + 1))
            face_mat.append(max(wear[a], wear[a + 1], wear[a + n + 2], wear[a + n + 1]))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set("material_index", face_mat)
    me.polygons.foreach_set("use_smooth", [True] * len(faces))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


# Distances to shapes (negative inside), and how a shape stands up from the field.

def d_seg(x, y, ax, ay, bx, by, w):
    """A stroke from a to b, half-width w."""
    ex, ey, wx, wy = bx - ax, by - ay, x - ax, y - ay
    t = max(0.0, min(1.0, (wx * ex + wy * ey) / (ex * ex + ey * ey)))
    return hyp(wx - ex * t, wy - ey * t) - w


def d_ellipse(x, y, cx, cy, a, b):
    return (hyp((x - cx) / a, (y - cy) / b) - 1) * min(a, b)


def d_card(x, y, cx, cy, hw, hh, turn, corner=0.05):
    """A rounded rectangle, turned `turn` degrees."""
    c, s = math.cos(rad(turn)), math.sin(rad(turn))
    px, py = (x - cx) * c + (y - cy) * s, -(x - cx) * s + (y - cy) * c
    qx, qy = abs(px) - hw + corner, abs(py) - hh + corner
    return hyp(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - corner


def d_star(x, y, cx, cy, outer, inner, points, turn=0.0):
    pts = []
    for k in range(points * 2):
        a = math.pi * k / points + rad(turn)
        q = outer if k % 2 == 0 else inner
        pts.append((cx + q * math.sin(a), cy + q * math.cos(a)))
    return R._poly_sdf(x, y, pts)


def stand(sd, wall=0.045, crown=0.03, over=0.09, edge=0.012, soft=False):
    """A shape `sd` raised from the field: a wall `wall` high at its outline,
    then a crown rising `crown` more over the next `over` inward (in a
    straight slope, which leaves a cut ridge, or `soft`, rounded over)."""
    t = min(1.0, max(0.0, -sd) / over)
    return wall * step(edge, -edge, sd) + crown * (math.sqrt(1 - (1 - t) ** 2) if soft else t)


# ---------------------------------------------------------------- the coin's emblems (x, y) -> (height, 0)

def e_eye(x, y):
    """An eye in the Egyptian manner: almond lids, a ringed pupil, a brow, a tear line and a curl below."""
    y -= 0.1
    c, q = 0.37, 0.62
    almond = max(hyp(x, y + c) - q, hyp(x, y - c) - q)
    lids = abs(almond) - 0.032
    iris = max(hyp(x, y) - 0.2, almond)
    brow = max(abs(hyp(x, y + c - 0.2) - q) - 0.036, abs(x) - 0.52, -y)
    tear = d_seg(x, y, 0.03, -0.27, 0.03, -0.55, 0.036)
    curl = min(d_seg(x, y, -0.1, -0.27, -0.4, -0.47, 0.032), hyp(x + 0.43, y + 0.43) - 0.06)
    h = stand(min(lids, brow, tear, curl), 0.045, 0.02, 0.03)
    h += stand(iris, 0.045, 0.035, 0.2) - 0.05 * step(0.085, 0.06, hyp(x, y))
    return h


def e_ankh(x, y):
    """An ankh: a loop over a crossbar and a stem, each flaring a little to its end."""
    loop = abs(d_ellipse(x, y, 0, 0.31, 0.19, 0.26)) - 0.068
    bar = d_seg(x, y, -0.32, -0.02, 0.32, -0.02, 0.06 + 0.08 * abs(x))
    stem = d_seg(x, y, 0, 0.0, 0, -0.54, 0.065 + 0.07 * max(0.0, -y))
    return stand(min(loop, bar, stem), 0.05, 0.04, 0.07, soft=True)


def e_star(x, y):
    """A five-point star cut like a gem (a ridge down each point), in a fine ring."""
    h = stand(d_star(x, y, 0, -0.01, 0.6, 0.25, 5), 0.035, 0.09, 0.2)
    return h + stand(abs(hyp(x, y) - 0.66) - 0.012, 0.02, 0.0)


def e_pyramid(x, y):
    """A pyramid seen on its corner, the left face lit and the right in shade, coursed in blocks, under a sun."""
    apex, base, hb, ridge = 0.42, -0.38, 0.56, 0.16
    left = R._poly_sdf(x, y, [(-hb, base), (ridge, base), (0, apex)])
    right = R._poly_sdf(x, y, [(ridge, base), (hb, base), (0, apex)])
    course = ((y - base) / 0.16) % 1.0
    groove = 0.022 * step(0.2, 0.06, course)
    h = 0.0
    if left < 0.02:
        h = max(h, 0.085 * step(0.012, -0.012, left) - groove * step(0.0, -0.02, left))
    if right < 0.02:
        h = max(h, 0.042 * step(0.012, -0.012, right) - groove * 0.6 * step(0.0, -0.02, right))
    h += stand(hyp(x + 0.4, y - 0.33) - 0.13, 0.03, 0.05, 0.13, soft=True)
    return h


def e_sun(x, y):
    """The sun: a domed disc in a ring, twelve rays, long and short by turns."""
    rho, a = hyp(x, y), math.atan2(y, x)
    k = 12
    sector = math.floor((a + math.pi / k) / (2 * math.pi / k))
    am = a - sector * 2 * math.pi / k
    lx, ly = rho * math.cos(am), rho * math.sin(am)
    tip = 0.66 if sector % 2 == 0 else 0.52
    ray = R._poly_sdf(lx, ly, [(0.35, -0.07), (tip, 0.0), (0.35, 0.07)])
    h = stand(ray, 0.03, 0.045, 0.07)
    h += stand(rho - 0.27, 0.04, 0.07, 0.27, soft=True) + stand(abs(rho - 0.31) - 0.014, 0.025, 0.0)
    return h


def e_moon(x, y):
    """A crescent moon, three small stars in its arms."""
    moon = max(hyp(x + 0.08, y) - 0.57, -(hyp(x - 0.17, y - 0.07) - 0.46))
    h = stand(moon, 0.05, 0.04, 0.12, soft=True)
    for cx, cy, s, t in ((0.27, 0.06, 0.17, 0), (0.47, -0.25, 0.09, 45), (0.44, 0.33, 0.08, 45)):
        h += stand(d_star(x, y, cx, cy, s, s * 0.3, 4, t), 0.03, 0.04, s * 0.3)
    return h


def coin(sc, emblem, hex_: str) -> None:
    """One side of a coin, struck in relief: the emblem on a flat field,
    inside a ring of beads and a raised rim that rolls over at the edge."""
    beads = 36

    def height(x, y):
        rho = hyp(x, y)
        h = 0.0
        if rho > 0.84:
            h = 0.075 * step(0.84, 0.875, rho)
            if rho > 0.93:
                t = min(1.0, (rho - 0.93) / 0.07)
                h -= 0.125 * (1 - math.sqrt(1 - t * t))
        elif rho > 0.7:
            ba = (math.atan2(y, x) / (2 * math.pi) * beads) % 1.0 - 0.5
            d = hyp(rho - 0.77, ba * 2 * math.pi / beads * rho)
            h = 0.05 * math.sqrt(max(0.0, 1 - (d / 0.036) ** 2))
        else:
            h = emblem(x, y)
        return h, 0

    ob = relief("coin", 1.0, height, [R.metal("coin", hex_, 0.3)])
    ob.rotation_euler = (0, 0, 0)
    V.front(sc, 2.1)


# ---------------------------------------------------------------- the chip's emblems (x, y) -> (height, is it the emblem)

def c_duelist(x, y):
    """Head and shoulders, rounded like a playing piece: nobody in particular."""
    rho = hyp(x, y)
    head = hyp(x, y - 0.3) - 0.26
    # shoulders: a broad arch whose foot follows the ring round the field, a little inside it
    body = max(d_ellipse(x, y, 0, -0.78, 0.6, 0.64), rho - 0.8)
    # low, even relief with rolled edges, as struck on a coin (a full dome mirrors the room in one hard band)
    h = stand(head, 0.045, 0.05, 0.16, edge=0.02, soft=True) + stand(body, 0.045, 0.05, 0.2, edge=0.02, soft=True)
    return h, 1 if min(head, body) < 0.0 else 0


def c_nemes(x, y):
    """A pharaoh's striped headcloth (a nemes) round a plain face, its two lappets falling to a broad collar."""
    rho, ax = hyp(x, y), abs(x)
    cloth = R._poly_sdf(ax, y, [(0, 0.74), (0.15, 0.72), (0.28, 0.63), (0.37, 0.5), (0.44, 0.3), (0.6, -0.08), (0.66, -0.4),
                               (0.64, -0.7), (-0.01, -0.7)])
    cloth = max(cloth, rho - 0.82)
    if cloth > 0.02:
        return 0.0, 0
    face = d_ellipse(x, y, 0, 0.14, 0.235, 0.31)
    chest = max(ax - 0.3 - 0.12 * max(0.0, -0.1 - y), y + 0.12)    # between the lappets, below the chin
    h = 0.06 * step(0.012, -0.012, cloth)
    if face < 0:
        h += 0.05 * min(1.0, -face / 0.2) - 0.012 * step(0.0, -0.02, face)
    elif chest < 0:
        # the collar: rows of beads as shallow rings round the throat
        ring = (hyp(x, y + 0.1) / 0.09) % 1.0
        h -= 0.03 * step(0.0, -0.02, chest) + 0.012 * step(0.3, 0.1, ring) * step(0.0, -0.02, chest)
    else:
        # the stripes fall away from the brow on each side
        stripe = ((y - 0.55 * ax) / 0.105) % 1.0
        h += 0.03 - 0.03 * step(0.34, 0.14, stripe) * step(0.0, -0.03, min(-face, -chest))
    h += stand(d_seg(x, y, 0, 0.47, 0, 0.62, 0.035), 0.03, 0.02, 0.035)   # the brow ornament
    return h, 1 if cloth < 0.0 else 0


def c_card(x, y):
    """Two cards face down, one fanned behind the other: a framed back with a lozenge in an oval."""
    back = d_card(x, y, -0.13, 0.03, 0.31, 0.45, 15)
    front = d_card(x, y, 0.09, -0.01, 0.33, 0.47, -9)
    h = 0.035 * step(0.012, -0.012, back) - 0.012 * step(0.012, 0.0, abs(back + 0.06) - 0.012)
    if front < 0.03:
        c, s = math.cos(rad(-9)), math.sin(rad(-9))
        px, py = (x - 0.09) * c + (y + 0.01) * s, -(x - 0.09) * s + (y + 0.01) * c
        f = 0.085 * step(0.012, -0.012, front) - 0.02 * step(0.014, 0.002, abs(front + 0.065) - 0.012)
        f += stand(abs(d_ellipse(px, py, 0, 0, 0.15, 0.22)) - 0.018, 0.02, 0.0)
        f += stand(abs(px) / 0.09 + abs(py) / 0.14 - 1, 0.0, 0.04, 0.6, 0.01) * step(0.0, -0.02, front)
        h = max(h, f) if front < 0 else max(h, f * step(0.03, 0.0, front))
    return h, 1 if min(back, front) < 0.0 else 0


CHIP_R = V.RIM_IN * 1.02   # the medallion's coin face: this fills the rim's hole and tucks under its lip


def chip(sc, emblem, red: bool) -> None:
    """The face a medallion wears when a player has no photo: a gently domed
    disc (gold, or the rival's deep red) with a gold emblem standing on it.
    Shot from where the rim and the old coin face are (render_versus.py), so
    it drops in under the same rim."""
    field = R.metal("field", "#7d1814" if red else "#8a5f1c", 0.55)
    mark = R.metal("mark", "#f2c35a" if red else "#f8d98a", 0.52)

    def height(x, y):
        rho = hyp(x, y)
        h = 0.1 * (1 - rho * rho) - 0.02
        h -= 0.012 * step(0.014, 0.004, abs(rho - 0.9))   # a fine line round the field
        e, w = emblem(x, y)
        return h + e, w

    relief("chip", CHIP_R, height, [field, mark], n=560)
    V.front(sc, 2.1)


# ---------------------------------------------------------------- what to render

GOLD, ELECTRUM = "#f0c25a", "#d8d6c4"

PIECES = {}
for _v in ("ivory", "basalt", "lapis"):
    PIECES[f"die-{_v}"] = lambda sc, v=_v: die(sc, v, "three")
    for _n in range(1, 7):
        PIECES[f"die-{_v}-face{_n}"] = lambda sc, v=_v, n=_n: die(sc, v, f"face{n}")
for _v, _heads, _tails, _pale in (("eye", e_eye, e_ankh, GOLD), ("star", e_star, e_pyramid, GOLD), ("sun", e_sun, e_moon, ELECTRUM)):
    PIECES[f"coin-{_v}-heads"] = lambda sc, e=_heads: coin(sc, e, GOLD)
    PIECES[f"coin-{_v}-tails"] = lambda sc, e=_tails, c=_pale: coin(sc, e, c)
for _v, _e in (("duelist", c_duelist), ("nemes", c_nemes), ("card", c_card)):
    PIECES[f"chip-{_v}-gold"] = lambda sc, e=_e: chip(sc, e, False)
    PIECES[f"chip-{_v}-red"] = lambda sc, e=_e: chip(sc, e, True)


def main() -> None:
    a = R.args()
    out = a["out"] if "--out" in sys.argv else R.REPO / "tools/blender/out/props"
    out.mkdir(parents=True, exist_ok=True)
    for name, build in PIECES.items():
        if a["only"] and not name.startswith(a["only"]):
            continue
        sc = R.reset_scene(48 if a["draft"] else R.SAMPLES)
        build(sc)
        sc.frame_set(1)
        R.shoot(sc, out / f"{name}.png", 768 if name.startswith("chip") else SIZE)


if __name__ == "__main__":
    main()
