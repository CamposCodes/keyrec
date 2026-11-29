"""Packs the frames of the crista knob into one sprite sheet for the app (DESIGN_SPEC 3.10).

Reads hw/nk-crista-0..30.webp (rendered by hw4.py, described in hw/meta.json under "nk-crista") and
writes hw/nk-crista-sheet.webp: the frames side by side, left to right, in the order of their angles
(-150 to +150 degrees, every 10). The packing and the WebP settings (quality 86, method 6) are those
of design-system/gerador-hardware/hwkit.py, sprites(), so the file is byte-identical to the sheet
that the design system embeds as --knob-crista. tests/unit/design-tokens.test.ts holds its SHA-256.

Usage: python hwsheet.py
"""
import json
import pathlib

from PIL import Image

HW = pathlib.Path(__file__).resolve().parent / 'hw'
META = json.loads((HW / 'meta.json').read_text())['nk-crista']   # a0 -150, step 10, n 31

frames = [Image.open(HW / f'nk-crista-{i}.webp').convert('RGBA') for i in range(META['n'])]
width, height = frames[0].size
sheet = Image.new('RGBA', (width * len(frames), height))
for index, frame in enumerate(frames):
    sheet.paste(frame, (index * width, 0))
out = HW / 'nk-crista-sheet.webp'
sheet.save(out, 'WEBP', quality=86, method=6)
print(f'{out.name}: {len(frames)} frames of {width}x{height}, {out.stat().st_size} bytes')
