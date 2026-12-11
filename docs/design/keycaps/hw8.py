"""House light switch (user, 2026-12-06; structure after uiverse Pradeepsaranbishnoi/honest-penguin-58): a wall plate
with a big rocker paddle, the ordinary switch of a home. Second pass (user): a stronger rock, so on and off read at a
glance; no pilot lamp beside it and no dark frame around the paddle; the light is a line under the paddle, lit in the
LED green where the raised end throws its shadow. Plate and paddle in the keycap PBT (white / dark).
Same camera, lights and post as every keycap and knob (hw.py).
Usage: python hw8.py OUT_DIR [samples]
Writes parede-{w,d}-{0..4}.webp (frame 0: top end out, off; frame 4: top end pressed, on), parede-{w,d}-4l.webp
(frame 4 with the line lit) and parede-meta.json (the plate's box in the sprite, as fractions)."""
import sys, json, pathlib
import numpy as np
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hw as H
import retro as X
import hw5 as C
import hw7 as H7

R, T = H.R, H.T
HALF, PX, OUT_PX = .7, 320, 192
ANGLES = (16, 8, 0, -8, -16)             # paddle tilt about x: + lifts the top end; twice the first pass
PLATE_X, PLATE_Y, PLATE_H = .32, .45, .06   # a narrower plate round the paddle (user: menos acabamento)
KEY_X, KEY_Y, PIVOT_Z = .26, .38, .06
LINE_Y = -(KEY_Y - .02)                  # just under the paddle's lower edge, in its shadow
PBT = C.PBT
GROOVE = {'w': X.plastic('b4b6b8', .4), 'd': X.plastic('17181b', .4)}
BLACK_CORE = {'type': 'diffuse', 'reflectance': R.rgb_([0, 0, 0])}
CLEAR = {'type': 'thindielectric', 'int_ior': 1.1, 'specular_transmittance': R.rgb_([.95, .97, .95])}
EMIT = [.18, .36, .095]                  # the soft slit of hw7.py, calibrated on #9BE15D


def plate(c):
    return [X.part(X.slab(PLATE_X, PLATE_Y, PLATE_H, .1, .03, f'pp{c}'), PBT[c])]


def paddle(c, angle):
    tw = T().translate([0, 0, PIVOT_Z]) @ T().rotate([1, 0, 0], angle)
    return [X.part(X.slab(KEY_X, KEY_Y, .09, .05, .04, 'pk'), C.MOLD[c], to_world=tw)]


def line(c, lit):
    """A thin strip set into the plate under the paddle's lower edge: a groove when off, a line of light when on
    (a lamp seen through a clear sheet, since hide_emitters blanks a lamp seen directly)."""
    at = T().translate([0, LINE_Y, 0])
    k = X.part(X.slab(.22, .032, .012, .03, .004, 'plk', PLATE_H - .009), BLACK_CORE if lit else GROOVE[c], to_world=at)
    parts = [k]
    if lit:
        k['emitter'] = {'type': 'area', 'radiance': R.rgb_(EMIT)}
        parts.append(X.part(X.slab(.22, .032, .004, .03, .001, 'plg', PLATE_H + .004), CLEAR, to_world=at))
    return parts


if __name__ == '__main__':
    for c in ('w', 'd'):
        for i, a in enumerate(ANGLES):
            H.render(f'parede-{c}-{i}', plate(c) + paddle(c, a) + line(c, False), HALF, PX, False, OUT_PX)
        H.render(f'parede-{c}-4raw', plate(c) + paddle(c, ANGLES[-1]) + line(c, True), HALF, PX, False, OUT_PX)
        H7.soft_bloom(R.OUT / f'parede-{c}-4.png', R.OUT / f'parede-{c}-4raw.png', R.OUT / f'parede-{c}-4l')
        print(c, flush=True)
    a = Image.open(R.OUT / 'parede-w-0.png').getchannel('A').point(lambda v: 255 if v > 40 else 0)
    x0, y0, x1, y1 = a.getbbox()
    meta = {'box': [x0 / OUT_PX, y0 / OUT_PX, x1 / OUT_PX, y1 / OUT_PX]}
    (R.OUT / 'parede-meta.json').write_text(json.dumps(meta, indent=1))
    print(json.dumps(meta))
