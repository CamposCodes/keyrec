"""On/off switches in the keycap family: PBT bodies (keycap white or dark) with machined aluminium grips.
Usage: python hw2.py OUT_DIR [samples]   (writes next to hw.py's knobs)"""
import sys, json, pathlib
import numpy as np
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hw as H
import retro as X

R, T = H.R, H.T
PBT = {'w': X.plastic('d9dbdd', .32), 'd': X.plastic('2a2b2f', .32)}
WELL = X.plastic('0b0b0c', .6)
HALF, PX, OUT_PX = 1.38, 256, 144


def pin(angle, c):
    """Knurled aluminium pin in a rounded PBT slot (lever tilts along the slot)."""
    base = X.slab(.46, .86, .2, .44, .07, f'pb{c}')
    well = X.slab(.13, .6, .02, .12, .006, 'pw', .19)
    grip = X.lathe([(.09, 0), (.09, .5), (.19, .56), (.19, 1.22), (.16, 1.28), (.06, 1.3)],
                   ribs=40, depth=.07, rib_range=(.57, 1.21), name='pg')
    tw = T().translate([0, 0, .2]) @ T().rotate([1, 0, 0], -angle)
    return [X.part(base, PBT[c]), X.part(well, WELL), X.part(grip, H.ALU, to_world=tw)]


def track(c):
    base = X.slab(.42, 1.12, .2, .40, .07, f'tb{c}')
    well = X.slab(.11, .82, .02, .1, .006, 'tw', .19)
    return [X.part(base, PBT[c]), X.part(well, WELL)]


def thumb():
    """Short knurled aluminium grip standing in the slot, same camera so it can slide over the track."""
    stem = {'type': 'cylinder', 'p0': [0, 0, .1], 'p1': [0, 0, .3], 'radius': .08}
    body = X.lathe([(.30, .28), (.30, .7), (.27, .75), (.1, .76)], ribs=36, depth=.06, rib_range=(.29, .71), name='th')
    face = X.lathe([(.24, .745), (.24, .77), (.22, .785), (.05, .785)], name='tf')
    return [X.part(stem, H.STEEL), X.part(body, H.ALU), X.part(face, H.ALU_SOFT)]


if __name__ == '__main__':
    for c in ('w', 'd'):
        for i, a in enumerate((-58, -36, -14, 10, 32)):
            H.render(f'pin-{c}-{i}', pin(a, c), HALF, PX, False, OUT_PX)
        H.render(f'track-{c}', track(c), HALF, PX, False, OUT_PX)
        print(c, flush=True)
    H.render('thumb', thumb(), HALF, PX, False, OUT_PX)
    meta = json.loads((R.OUT / 'meta.json').read_text())
    meta['slide'] = {'travel': .5 * np.cos(H.TILT) / (2 * HALF)}   # fraction of image height per half travel
    (R.OUT / 'meta.json').write_text(json.dumps(meta))
    sheet = Image.new('RGB', (900, 330), (200, 199, 196))
    for j, n in enumerate(['pin-w-0', 'pin-w-4', 'pin-d-0', 'pin-d-4', 'track-w', 'track-d']):
        im = Image.open(R.OUT / f'{n}.png'); sheet.paste(im, (10 + j * 148, 10), im)
    th = Image.open(R.OUT / 'thumb.png')
    for j, n in enumerate(['track-w', 'track-d']):
        im = Image.open(R.OUT / f'{n}.png'); x = 10 + j * 160
        sheet.paste(im, (x, 170), im); sheet.paste(th, (x, 170 - 25), th)
    sheet.save(R.OUT / 'sheet2.png')
