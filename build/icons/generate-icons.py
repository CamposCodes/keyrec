#!/usr/bin/env python3
"""Builds every application icon file in this folder (ARCH-15).

  python build/icons/generate-icons.py                 draw the placeholder icon, then write all formats
  python build/icons/generate-icons.py --from-png X    write all formats from a designed 1024x1024 PNG

Outputs, next to this script:
  icon.png            1024x1024 master (the only file that is a design source)
  icon.ico            Windows: 16, 24, 32, 48, 64, 128, 256 (PNG-compressed 256 entry)
  icon.icns           macOS: PNG chunks icp4..ic14, the same layout `iconutil` writes
  linux/<N>x<N>.png   Linux hicolor set, the naming electron-builder expects for `linux.icon`

The placeholder is a red keycap with a REC dot on a dark plate, drawn from the colours in
docs/design/tokens.json (keycap.red-rec, primitive.grey). It exists so that packaged builds do not
ship Electron's default icon. Replace it with the designed icon (DES-01) by saving that artwork as a
1024x1024 PNG and running the script with --from-png.

Needs Pillow and numpy. Not run by npm scripts or CI: the generated files are committed.
"""

import argparse
import io
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
MASTER = 1024
SS = 2  # supersampling factor while drawing

ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
LINUX_SIZES = [16, 24, 32, 48, 64, 96, 128, 256, 512]
# (chunk type, pixel size). The @2x types reuse the PNG of the next size up.
ICNS_CHUNKS = [
    ("icp4", 16),
    ("icp5", 32),
    ("icp6", 64),
    ("ic07", 128),
    ("ic08", 256),
    ("ic09", 512),
    ("ic10", 1024),
    ("ic11", 32),
    ("ic12", 64),
    ("ic13", 256),
    ("ic14", 512),
]


def hex_rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def vgradient(size, top, bottom):
    """RGBA image with a vertical gradient from `top` to `bottom` (hex colours)."""
    w, h = size
    t = np.linspace(0.0, 1.0, h)[:, None, None]
    a, b = np.array(hex_rgb(top), dtype=float), np.array(hex_rgb(bottom), dtype=float)
    rgb = a + (b - a) * t
    rgb = np.broadcast_to(rgb, (h, w, 3))
    alpha = np.full((h, w, 1), 255.0)
    return Image.fromarray(np.concatenate([rgb, alpha], axis=2).astype(np.uint8), "RGBA")


def rounded_mask(size, box, radius):
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    return mask


def squircle_mask(size, box, n=5.0):
    """Anti-aliased superellipse, close to the macOS icon shape."""
    w, h = size
    x0, y0, x1, y1 = box
    cx, cy, a, b = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2
    ys, xs = np.mgrid[0:h, 0:w]
    u, v = np.abs((xs + 0.5 - cx) / a), np.abs((ys + 0.5 - cy) / b)
    r = (u**n + v**n) ** (1.0 / n)
    alpha = np.clip((1.0 - r) * a + 0.5, 0.0, 1.0)
    return Image.fromarray((alpha * 255).astype(np.uint8), "L")


def radial_alpha(size, center, radius, peak):
    """L mask: `peak` (0..255) at the centre, fading to 0 at `radius`."""
    w, h = size
    ys, xs = np.mgrid[0:h, 0:w]
    d = np.hypot(xs - center[0], ys - center[1]) / radius
    falloff = np.clip(1.0 - d, 0.0, 1.0) ** 1.6
    return Image.fromarray((falloff * peak).astype(np.uint8), "L")


def shadow(size, mask, offset, blur, opacity):
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    dark = Image.new("RGBA", size, (0, 0, 0, 255))
    moved = ImageChops.offset(mask, offset[0], offset[1])
    moved = moved.filter(ImageFilter.GaussianBlur(blur)).point(lambda v: int(v * opacity))
    layer.paste(dark, (0, 0), moved)
    return layer


def draw_placeholder():
    s = MASTER * SS
    size = (s, s)

    def k(v):  # master pixels -> supersampled pixels
        return int(round(v * SS))

    canvas = Image.new("RGBA", size, (0, 0, 0, 0))

    # Plate: 824 px squircle inside the 1024 px canvas (Apple's icon grid), with a soft shadow.
    plate_box = (k(100), k(100), k(924), k(924))
    plate = squircle_mask(size, plate_box)
    canvas.alpha_composite(shadow(size, plate, (0, k(14)), k(20), 0.45))
    plate_fill = vgradient(size, "#2C2C2F", "#121214")
    sheen = radial_alpha(size, (k(512), k(150)), k(520), 40)
    plate_fill.paste(Image.new("RGBA", size, (255, 255, 255, 255)), (0, 0), sheen)
    canvas.paste(plate_fill, (0, 0), plate)

    # Key: base wall, edge, top face.
    skirt_box = (k(252), k(300), k(772), k(760))
    face_box = (k(292), k(318), k(732), k(680))
    skirt = rounded_mask(size, skirt_box, k(120))
    canvas.alpha_composite(shadow(size, skirt, (0, k(30)), k(26), 0.6))
    canvas.paste(vgradient(size, "#E2382D", "#A81E15"), (0, 0), skirt)

    edge_box = (face_box[0] - k(5), face_box[1] - k(3), face_box[2] + k(5), face_box[3] + k(9))
    canvas.paste(
        Image.new("RGBA", size, hex_rgb("#8E170F") + (255,)), (0, 0), rounded_mask(size, edge_box, k(100))
    )
    face = rounded_mask(size, face_box, k(94))
    face_fill = vgradient(size, "#FF6A5C", "#EE4236")
    # Shallow dish: lighter towards the top centre, a little darker at the bottom edge.
    face_fill.paste(Image.new("RGBA", size, (255, 255, 255, 255)), (0, 0), radial_alpha(size, (k(512), k(430)), k(300), 70))
    face_fill.paste(Image.new("RGBA", size, (120, 10, 5, 255)), (0, 0), radial_alpha(size, (k(512), k(700)), k(260), 46))
    canvas.paste(face_fill, (0, 0), face)

    # REC dot with a glow.
    cx, cy = k(512), k(500)
    glow = radial_alpha(size, (cx, cy), k(210), 215)
    canvas.paste(Image.new("RGBA", size, (255, 226, 220, 255)), (0, 0), ImageChops.multiply(glow, face))
    dot = Image.new("L", size, 0)
    ImageDraw.Draw(dot).ellipse((cx - k(62), cy - k(62), cx + k(62), cy + k(62)), fill=255)
    dot_fill = vgradient(size, "#FFFFFF", "#FFE0DA")
    canvas.paste(dot_fill, (0, 0), dot)

    return canvas.resize((MASTER, MASTER), Image.LANCZOS)


def png_bytes(image, size):
    out = io.BytesIO()
    image.resize((size, size), Image.LANCZOS).save(out, "PNG", optimize=True)
    return out.getvalue()


def write_icns(master, path):
    cache = {}
    chunks = []
    for chunk_type, pixels in ICNS_CHUNKS:
        data = cache.setdefault(pixels, png_bytes(master, pixels))
        chunks.append(chunk_type.encode("ascii") + struct.pack(">I", 8 + len(data)) + data)
    body = b"".join(chunks)
    path.write_bytes(b"icns" + struct.pack(">I", 8 + len(body)) + body)


def write_all(master):
    master.save(HERE / "icon.png", "PNG", optimize=True)
    master.save(HERE / "icon.ico", format="ICO", sizes=[(n, n) for n in ICO_SIZES])
    write_icns(master, HERE / "icon.icns")
    linux = HERE / "linux"
    linux.mkdir(exist_ok=True)
    for n in LINUX_SIZES:
        (linux / f"{n}x{n}.png").write_bytes(png_bytes(master, n))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--from-png", type=Path, help="designed 1024x1024 PNG to convert instead of drawing")
    args = parser.parse_args()

    if args.from_png:
        master = Image.open(args.from_png).convert("RGBA")
        if master.size != (MASTER, MASTER):
            parser.error(f"{args.from_png} is {master.size[0]}x{master.size[1]}, expected {MASTER}x{MASTER}")
    else:
        master = draw_placeholder()
    write_all(master)
    for f in sorted(HERE.rglob("*")):
        if f.is_file() and f.suffix in {".png", ".ico", ".icns"}:
            print(f"{f.relative_to(HERE)}  {f.stat().st_size} bytes")


if __name__ == "__main__":
    main()
