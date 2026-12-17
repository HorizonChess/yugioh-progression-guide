"""Cuts a generated relic out of its plain background and fits it in a square.

    <ComfyUI venv python> tools/comfy/cutout.py <in.png> <out.png> [--size 512] [--model isnet-anime]

Uses rembg (installed in local-image-gen's venv-comfy). The subject is trimmed
to its own outline, then centred in a transparent square with a small margin,
so it sits in the frame like the Blender relics do.
"""
import argparse

from PIL import Image
from rembg import new_session, remove

ap = argparse.ArgumentParser()
ap.add_argument("src")
ap.add_argument("out")
ap.add_argument("--size", type=int, default=512)
ap.add_argument("--model", default="isnet-anime")
a = ap.parse_args()

cut = remove(Image.open(a.src).convert("RGB"), session=new_session(a.model), post_process_mask=True)
# faint leftovers of the background would widen the trim box
alpha = cut.getchannel("A").point(lambda v: 0 if v < 24 else v)
cut.putalpha(alpha)
cut = cut.crop(alpha.getbbox())
room = round(a.size * 0.94)
k = room / max(cut.size)
cut = cut.resize((round(cut.width * k), round(cut.height * k)), Image.LANCZOS)
out = Image.new("RGBA", (a.size, a.size), (0, 0, 0, 0))
out.paste(cut, ((a.size - cut.width) // 2, (a.size - cut.height) // 2))
out.save(a.out)
print(a.out, cut.size)
