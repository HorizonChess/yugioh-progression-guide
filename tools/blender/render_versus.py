"""Renders the versus plate's art (the play screen's "you VS your rival"): the
plate itself (a basalt bed in a gold moulding), the two medallion rims (gold and
lapis for you, gold and red for the rival) with a coin face for under an
initial, the "VS", and the sockets and gems that count a match's games.

Built with the rewards altar's kit (render_relics.py: its room, lights,
materials and shapes), so the two sets of art belong together.

    blender -b --factory-startup -P tools/blender/render_versus.py -- [--out DIR] [--only NAME] [--draft]

Writes PNGs to DIR (default tools/blender/out/versus, not committed).
web/scripts/images/versus-art.mjs then packs them into the WebP files the app
serves (web/public/ui/versus). Deterministic: no randomness.
"""

import math
import sys
from pathlib import Path

import bmesh
import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_relics as R  # noqa: E402

rad, lin, FACE = math.radians, R.lin, R.FACE


def front(sc, extent: float, aspect: float = 1.0) -> None:
    """A camera square on to the art with no perspective, showing `extent`
    units across: a ring stays a true circle (a photo sits in it) and a frame's
    edges stay straight (it is stretched as a border)."""
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = extent
    cam.location = (0, -10, 0)
    cam.rotation_euler = (rad(90), 0, 0)
    sc["_extent"], sc["_aspect"] = extent, aspect


def jewel(name: str, hex_: str) -> bpy.types.Material:
    """A cut stone: deep-coloured and satin rather than mirror-bright (a mirror facet turns white under the key light), with a little light of its own so it reads on dark stone."""
    m, nt, bsdf = R._mat(name)
    c = lin(hex_) + (1.0,)
    R._set(bsdf, Base_Color=c, Roughness=0.42, Emission_Color=c, Emission_Strength=0.45)
    return m


def basalt(name: str = "basalt") -> bpy.types.Material:
    """Dark, fine-grained stone: the bed the duelists are set in."""
    m, nt, bsdf = R._mat(name)
    co = R._coord(nt)
    tone = R._range(nt, R._noise(nt, 4.0, 5.0, 0.6, coord=co), 0.3, 0.7, 0, 1)
    grain = R._range(nt, R._noise(nt, 60.0, 4.0, 0.7, coord=co), 0.4, 0.75, 0, 0.5)
    col = R._mix(nt, tone, lin("#0d0a08"), lin("#261f19"))
    nt.links.new(R._mix(nt, grain, col, lin("#3b3229")), bsdf.inputs["Base Color"])
    R._set(bsdf, Roughness=0.9)
    R._bump(nt, bsdf, R._noise(nt, 60.0, 4.0, 0.7, coord=co), 0.5, 0.02)
    return m


LOZENGE = [(0, 0.5), (0.5, 0), (0, -0.5), (-0.5, 0)]


def scaled(pts, k):
    return [(x * k, z * k) for x, z in pts]


# ---------------------------------------------------------------- the pieces

RIM_OUT, RIM_IN = 1.0, 0.74   # the rim's outer edge and the hole a photo shows through


def medal(sc, red: bool, part: str) -> None:
    """A medallion's rim (a gold bezel with an enamel inlay, beaded inside,
    studded at the four points), or the coin face that sits in it under an
    initial. Both are shot from the same place, so they register."""
    gold = R.metal("gold", "#f0c25a", 0.26)
    if part == "face":
        face = R.metal("coin", "#8a1f1a" if red else "#d9aa48", 0.42)
        # slightly domed, so the light falls off across it
        prof = [(0, -0.03)] + [(RIM_IN * 1.02 * math.sin(rad(a)), -0.03 + 0.1 * math.cos(rad(a))) for a in range(0, 91, 6)] + [(RIM_IN * 1.02, -0.05), (0, -0.05)]
        R.lathe("face", prof, face, rot=FACE, seg=96)
    else:
        band = [(RIM_IN, 0), (RIM_IN, 0.07), (RIM_IN + 0.04, 0.115), (RIM_OUT - 0.04, 0.115), (RIM_OUT, 0.07), (RIM_OUT, 0), (RIM_IN, 0)]
        R.lathe("band", band, gold, rot=FACE, seg=128)
        inlay = R.enamel("inlay", "#b3261e" if red else "#1d3a6e")
        R.lathe("inlay", [(0.815, 0.11), (0.815, 0.128), (0.925, 0.128), (0.925, 0.11), (0.815, 0.11)], inlay, rot=FACE, seg=128)
        R.ring("rope", RIM_OUT - 0.035, 0.036, gold, loc=(0, -0.115, 0), rot=FACE, seg=128)
        R.ring("lip", RIM_IN + 0.03, 0.03, gold, loc=(0, -0.115, 0), rot=FACE, seg=128)
        for k in range(24):
            a = 2 * math.pi * k / 24
            r = 0.05 if k % 6 == 0 else 0.026   # a stud at each of the four points, beads between
            R.ball("bead", r, gold, (0.87 * math.cos(a), -0.132, 0.87 * math.sin(a)), (1, 0.6, 1))
    front(sc, 2.1)


def vs(sc) -> None:
    """The word, in thick beaten gold."""
    cu = bpy.data.curves.new("vs", "FONT")
    cu.body = "VS"
    cu.align_x, cu.align_y = "CENTER", "CENTER"
    cu.extrude, cu.bevel_depth, cu.bevel_resolution = 0.09, 0.03, 4
    # A roman serif from the machine's fonts if there is one (the app's own display font ships as woff2, which Blender can't read).
    for font in ("C:/Windows/Fonts/palab.ttf", "C:/Windows/Fonts/georgiab.ttf", "/System/Library/Fonts/Supplemental/Palatino.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"):
        if Path(font).exists():
            cu.font = bpy.data.fonts.load(font)
            break
    ob = bpy.data.objects.new("vs", cu)
    ob.rotation_euler = FACE
    sc.collection.objects.link(ob)
    cu.materials.append(R.metal("gold", "#f2c35a", 0.2))
    front(sc, 1.75, 0.62)


def socket(sc, stone) -> None:
    """One game of the match: a gold lozenge setting, empty (a dark hollow) or holding a stone (hex colour)."""
    gold = R.metal("gold", "#e9bd55", 0.28)
    R.prism("setting", scaled(LOZENGE, 1.3), 0.12, gold, bevel=0.03)
    R.prism("hollow", scaled(LOZENGE, 0.98), 0.04, R.plain("dark", "#030202", 1.0), loc=(0, -0.05, 0), bevel=0.01)
    if stone:
        R.gem("stone", scaled(LOZENGE, 0.94), 0.16, jewel("stone", stone), loc=(0, -0.07, 0))
        # a bright backing under it, as a jeweller's foil
        R.prism("foil", scaled(LOZENGE, 0.9), 0.01, R.metal("foil", stone, 0.15), loc=(0, -0.072, 0), bevel=0.0)
    front(sc, 1.5)


PLATE_W, PLATE_H = 4.8, 2.0   # 2.4 to 1; versus-art.mjs and the CSS slice it as a border


def plate(sc) -> None:
    """The bed the versus is set in: basalt, in a stepped gold moulding with a boss and a lapis stone at each corner."""
    gold = R.metal("gold", "#e9bd55", 0.28)
    hx, hz, w = PLATE_W / 2, PLATE_H / 2, 0.2
    R.box("bed", (PLATE_W - 0.1, 0.08, PLATE_H - 0.1), basalt(), (0, 0.06, 0), bevel=0.0)
    # (out from the inner edge, toward the camera): a cove, a flat, a bead, a flat
    profile = [(0.0, 0.03), (0.0, -0.01), (0.03, -0.05), (0.075, -0.05), (0.09, -0.02), (0.105, -0.02), (0.12, -0.07), (0.17, -0.07), (w, -0.035), (w, 0.03)]
    bm = bmesh.new()
    rings = [[bm.verts.new((sx * (hx - w + o), y, sz * (hz - w + o))) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for o, y in profile]
    for a, b in zip(rings, rings[1:]):
        for j in range(4):
            bm.faces.new((a[j], a[(j + 1) % 4], b[(j + 1) % 4], b[j]))
    R._finish(bm, "moulding", gold, sharp=40)
    lapis = jewel("lapis", "#2a59c9")
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * (hx - 0.125), sz * (hz - 0.125)
            R.box("boss", (0.24, 0.1, 0.24), gold, (x, -0.04, z), bevel=0.03)
            R.gem("stone", scaled(LOZENGE, 0.18), 0.04, lapis, loc=(x, -0.09, z))
    front(sc, PLATE_W, PLATE_H / PLATE_W)


PIECES = {
    "plate": (plate, 1200),
    "rim-gold": (lambda sc: medal(sc, False, "rim"), 384),
    "rim-red": (lambda sc: medal(sc, True, "rim"), 384),
    "face-gold": (lambda sc: medal(sc, False, "face"), 384),
    "face-red": (lambda sc: medal(sc, True, "face"), 384),
    "vs": (vs, 512),
    "gem-empty": (lambda sc: socket(sc, None), 160),
    "gem-gold": (lambda sc: socket(sc, "#ffb21e"), 160),
    "gem-red": (lambda sc: socket(sc, "#e0261c"), 160),
}


def main() -> None:
    a = R.args()
    out = a["out"] if "--out" in sys.argv else R.REPO / "tools/blender/out/versus"
    out.mkdir(parents=True, exist_ok=True)
    for name, (build, px) in PIECES.items():
        if a["only"] and not name.startswith(a["only"]):
            continue
        sc = R.reset_scene(48 if a["draft"] else R.SAMPLES)
        build(sc)
        sc.frame_set(1)
        R.shoot(sc, out / f"{name}.png", px)


if __name__ == "__main__":
    main()
