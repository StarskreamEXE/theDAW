"""Slice the uploaded VOID UI pack (scratch-ui-pack/pack_28.png, 1536x1024) into
individual part textures under data/textures/voidpack-*.png (served at /textures/...).

Masks: 'circle' = circular alpha, 'rrect' = rounded-rect alpha (radius = fraction
of min side), None = plain rect crop.
"""

import os
from PIL import Image, ImageDraw

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = Image.open(os.path.join(root, "scratch-ui-pack", "pack_28.png")).convert("RGBA")
out_dir = os.path.join(root, "data", "textures")

# name -> (x, y, w, h, mask, radius_frac)
PARTS = {
    "voidpack-crt-bezel-a": (22, 5, 375, 355, "rrect", 0.08),
    "voidpack-crt-bezel-b": (418, 5, 375, 355, "rrect", 0.08),
    "voidpack-knob-xl": (808, 40, 180, 180, "circle", 0),
    "voidpack-knob-shield": (985, 25, 175, 205, None, 0),
    "voidpack-knob-ribbed": (1150, 72, 155, 155, "circle", 0),
    "voidpack-knob-m": (1322, 82, 128, 128, "circle", 0),
    "voidpack-toggle-off-a": (818, 228, 82, 112, None, 0),
    "voidpack-toggle-off-b": (912, 228, 82, 112, None, 0),
    "voidpack-toggle-on-a": (1006, 222, 88, 118, None, 0),
    "voidpack-toggle-on-b": (1098, 228, 84, 112, None, 0),
    "voidpack-button-steel-a": (1198, 246, 84, 84, "circle", 0),
    "voidpack-button-steel-b": (1306, 238, 94, 94, "circle", 0),
    "voidpack-lamp-on-a": (28, 380, 112, 64, "rrect", 0.30),
    "voidpack-lamp-off-a": (153, 383, 112, 60, "rrect", 0.30),
    "voidpack-lamp-on-b": (281, 380, 116, 64, "rrect", 0.30),
    "voidpack-lamp-off-b": (418, 383, 108, 60, "rrect", 0.30),
    "voidpack-lamp-on-c": (541, 380, 114, 64, "rrect", 0.30),
    "voidpack-lamp-off-c": (673, 383, 110, 60, "rrect", 0.30),
    "voidpack-pad-lit": (26, 478, 124, 120, "rrect", 0.18),
    "voidpack-pad-dark": (622, 478, 128, 122, "rrect", 0.18),
    "voidpack-plate-power-on": (816, 388, 138, 62, "rrect", 0.25),
    "voidpack-plate-lfo": (966, 388, 138, 62, "rrect", 0.25),
    "voidpack-plate-filter": (1120, 388, 142, 62, "rrect", 0.25),
    "voidpack-plate-mod": (1280, 388, 138, 62, "rrect", 0.25),
    "voidpack-plate-seq18": (816, 476, 138, 62, "rrect", 0.25),
    "voidpack-plate-inout": (966, 476, 138, 62, "rrect", 0.25),
    "voidpack-plate-dataport": (1120, 476, 162, 62, "rrect", 0.25),
    "voidpack-nameplate": (816, 556, 242, 112, "rrect", 0.12),
    "voidpack-jack-empty": (33, 760, 98, 94, "circle", 0),
    "voidpack-jack-active": (33, 876, 98, 94, "circle", 0),
    "voidpack-plugcap-brass": (698, 760, 92, 97, "circle", 0),
    "voidpack-plugcap-steel": (822, 758, 102, 102, "circle", 0),
    "voidpack-plugcap-glow": (956, 755, 108, 108, "circle", 0),
    "voidpack-cable-plug-end": (585, 866, 195, 118, None, 0),
}

for name, (x, y, w, h, mask, rf) in PARTS.items():
    part = src.crop((x, y, x + w, y + h))
    if mask:
        m = Image.new("L", (w, h), 0)
        d = ImageDraw.Draw(m)
        if mask == "circle":
            d.ellipse((0, 0, w - 1, h - 1), fill=255)
        else:
            r = int(min(w, h) * rf)
            d.rounded_rectangle((0, 0, w - 1, h - 1), radius=r, fill=255)
        part.putalpha(m)
    part.save(os.path.join(out_dir, name + ".png"))
    print(f"{name}.png  {w}x{h}  mask={mask or 'rect'}")

print(
    f"\n{len(PARTS)} parts written to data/textures/ (served as /textures/<name>.png)"
)
