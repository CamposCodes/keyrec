"""Machined hardware (aluminium and black knobs, toggle levers) after the user's references. Usage: python hw.py OUT_DIR [samples]"""
import sys, json, pathlib
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import render as R
import retro as X

mi, T = R.mi, R.T
EYE, TARGET = [0, -3.4, 8], [0, 0, .35]
TILT = np.arctan2(3.4, 8 - .35)
ALU = {'type': 'roughconductor', 'material': 'Al', 'alpha': .16}
ALU_SOFT = {'type': 'roughconductor', 'material': 'Al', 'alpha': .28}
STEEL = {'type': 'roughconductor', 'material': 'Cr', 'alpha': .18}
BLACK = X.plastic('141416', .14)
BLACK_SATIN = X.plastic('202125', .3)


def render(name, parts, half, px, crop=True, out_px=None):
    scene = {'type': 'scene', 'integrator': {'type': 'path', 'max_depth': 6, 'hide_emitters': True},
             'sensor': {'type': 'orthographic', 'to_world': T().look_at(origin=EYE, target=TARGET, up=[0, 1, 0]) @ T().scale([half, half, 1]),
                        'sampler': {'type': 'independent', 'sample_count': R.SPP},
                        'film': {'type': 'hdrfilm', 'width': px, 'height': px, 'pixel_format': 'rgba', 'rfilter': {'type': 'gaussian'}}},
             'env': {'type': 'constant', 'radiance': R.rgb_([.12, .125, .14])},   # metal needs something to reflect
             'key': R.light([-4.2, 2.8, 3.4], 1.8, [8, 8, 8.2]), 'rim': R.light([4.8, .8, 1.5], .7, [6, 6.3, 7]),
             'top': R.light([-1.6, 3.2, 4.6], 1.7, [2, 2, 2.1]), 'front': R.light([1.5, -6.5, 2.5], 2.4, [.9, .9, .95]),
             'strip': R.light([5.0, -2.2, 3.0], .45, [9, 9, 9.5]), 'strip2': R.light([-5.5, -1.0, 1.6], .35, [7, 7, 7.4])}
    scene.update({f'p{i}': p for i, p in enumerate(parts)})
    img = np.array(mi.render(mi.load_dict(scene), seed=5))
    rgb, a = img[..., :3], img[..., 3:].clip(0, 1)
    rgb = (rgb / np.maximum(a, 1e-4)).clip(0) * .98
    rgb = (rgb * (2.51 * rgb + .03)) / (rgb * (2.43 * rgb + .59) + .14)
    rgb = rgb.clip(0, 1)
    rgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - .055)
    noise = np.random.default_rng(3).normal(128, 34, a.shape[:2]).clip(0, 255).astype(np.uint8)
    grain = (np.array(Image.fromarray(noise).filter(ImageFilter.GaussianBlur(.5)), float)[..., None] - 128) / 255
    rgb = (rgb + grain * .035).clip(0, 1)
    out = Image.fromarray((np.dstack([rgb, a[..., 0]]) * 255).round().astype(np.uint8), 'RGBA')
    box = (0, 0, px, px)
    if crop:
        b = out.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox()
        side = max(b[2] - b[0], b[3] - b[1])
        cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        box = (int(cx - side / 2), int(cy - side / 2), int(cx - side / 2) + side, int(cy - side / 2) + side)
        out = out.crop(box)
    out = out.resize((out_px, out_px), Image.LANCZOS)
    out.save(R.OUT / f'{name}.webp', quality=90, method=6)
    out.save(R.OUT / f'{name}.png')
    return box


def knob(style):
    """Returns parts plus (face radius, face height) for the pointer drawn by the page."""
    if style == 'alu':          # knurled aluminium cylinder with a machined face
        skirt = X.lathe([(1.02, 0), (1.02, .10), (.9, .14), (.5, .14)], name='a0')
        body = X.lathe([(.84, .12), (.84, 1.02), (.80, 1.08), (.4, 1.08)], ribs=44, depth=.07, rib_range=(.10, 1.03), name='a1')
        face = X.lathe([(.74, 1.07), (.74, 1.10), (.72, 1.12), (.3, 1.12)], name='a2')
        return [X.part(skirt, STEEL), X.part(body, ALU), X.part(face, ALU_SOFT)], (.74, 1.12)
    if style == 'topo':         # fluted black body, silver cap
        base = X.lathe([(1.0, 0), (1.0, .14), (.84, .2), (.4, .2)], name='b0')
        body = X.lathe([(.82, .18), (.76, .94), (.70, 1.0), (.4, 1.0)], ribs=18, depth=.13, rib_range=(.17, .95), name='b1')
        face = X.lathe([(.56, .99), (.56, 1.05), (.53, 1.08), (.2, 1.08)], name='b2')
        return [X.part(base, BLACK), X.part(body, BLACK), X.part(face, ALU_SOFT)], (.56, 1.08)
    # 'saia': just the black knob now, no metal skirt (user, 2026-11-28)
    body = X.lathe([(.72, 0), (.72, .05), (.70, .10), (.66, .90), (.60, .97), (.3, .98)], ribs=28, depth=.09, rib_range=(.04, .91), name='c1')
    return [X.part(body, BLACK_SATIN)], (.58, .98)


def lever(style, angle):
    """Toggle switch seen from above; angle in degrees, + leans up (on)."""
    s, c = np.sin(np.radians(angle)), np.cos(np.radians(angle))
    pivot = np.array([0, 0, .22])

    def at(length):
        return (pivot + np.array([0, s * length, c * length])).tolist()

    parts = []
    if style == 'cilindro':     # thick brushed pin in an oval slot (wall-plate switch)
        slot = X.slab(.46, .80, .16, .45, .05, 'v0')
        well = X.slab(.30, .62, .02, .29, .006, 'v1', .155)
        parts += [X.part(slot, STEEL), X.part(well, X.plastic('0b0b0c', .5))]
        tip = at(1.35)
        parts += [X.part({'type': 'cylinder', 'p0': pivot.tolist(), 'p1': tip, 'radius': .22}, ALU),
                  X.part({'type': 'disk', 'to_world': T().translate(tip) @ T().rotate([1, 0, 0], -angle) @ T().scale(.22)}, ALU_SOFT)]
        return parts
    nut = X.lathe([(.62, 0), (.62, .20), (.55, .25), (.3, .25)], ribs=6 if style == 'bola' else 24, depth=.11 if style == 'bola' else .05, name='n0')
    ring = X.lathe([(.40, .22), (.40, .34), (.34, .37), (.24, .30), (.1, .28)], name='n1')
    parts += [X.part(nut, STEEL), X.part(ring, ALU)]
    if style == 'bola':         # slim chrome bat with a rounded tip
        tip = at(1.15)
        parts += [X.part({'type': 'cylinder', 'p0': pivot.tolist(), 'p1': tip, 'radius': .12}, STEEL),
                  X.part({'type': 'sphere', 'center': tip, 'radius': .17}, STEEL)]
    else:                       # 'preto': black lever with a knurled silver collar
        washer = X.lathe([(.86, 0), (.86, .07), (.72, .1), (.5, .1)], ribs=26, depth=.06, name='n2')
        tip = at(1.2)
        parts += [X.part(washer, BLACK),
                  X.part({'type': 'cylinder', 'p0': pivot.tolist(), 'p1': tip, 'radius': .20}, BLACK_SATIN),
                  X.part({'type': 'sphere', 'center': tip, 'radius': .24}, BLACK_SATIN)]
    return parts


if __name__ == '__main__':
    meta = {}
    for style in ('alu', 'topo', 'saia'):
        parts, (fr, fz) = knob(style)
        box = render(f'knob-{style}', parts, 1.5, 384, True, 256)
        per = 384 / 3.0
        side = box[2] - box[0]
        meta[style] = {'x': (192 - box[0]) / side, 'y': (192 - (fz - TARGET[2]) * np.sin(TILT) * per - box[1]) / side,
                       'r': fr * per / side, 'k': float(np.cos(TILT))}
        print(style, flush=True)
    for style in ('cilindro', 'bola', 'preto'):
        for i, angle in enumerate((-40, -20, 0, 20, 40)):   # frame 0 = off, 4 = on
            render(f'lever-{style}-{i}', lever(style, angle), 1.38, 256, False, 144)
        print(style, flush=True)
    (R.OUT / 'meta.json').write_text(json.dumps(meta))
    sheet = Image.new('RGB', (1560, 560), (200, 199, 196))
    for i, n in enumerate(['knob-alu', 'knob-topo', 'knob-saia']):
        im = Image.open(R.OUT / f'{n}.png'); sheet.paste(im, (10 + i * 270, 10), im)
    for j, s in enumerate(['cilindro', 'bola', 'preto']):
        for k, f in enumerate((0, 4)):
            im = Image.open(R.OUT / f'lever-{s}-{f}.png').resize((240, 240), Image.LANCZOS); sheet.paste(im, (10 + j * 520 + k * 250, 290), im)
    sheet.save(R.OUT / 'sheet.png')
