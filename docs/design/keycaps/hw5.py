"""Panel toggle after the user's references (Dec 2026): a molded bat lever in a framed slot on a PBT plate,
with a jewel pilot lamp above it. Same camera, lights and post as the pin (hw.py / hw2.py), so it sits
in the same family. Usage: python hw5.py OUT_DIR [samples] [variants...]
Writes chave-<variant>-<tone>-<frame>.webp (frames 0..4, lamp off) and chave-<variant>-<tone>-4l.webp (lamp lit)."""
import sys, pathlib
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hw as H
import retro as X

R, T, N = H.R, H.T, H.R.N
HALF, PX, OUT_PX = 1.38, 256, 144
ANGLES = (-24, -12, 0, 12, 24)          # frame 0 leans down (off), frame 4 leans up (on)

# materials: only what the system already has (keycap PBT white/dark, machined aluminium, the LED green)
PBT = {'w': X.plastic('d9dbdd', .32), 'd': X.plastic('2a2b2f', .32)}
MOLD = {'w': X.plastic('dcdedf', .14), 'd': X.plastic('2c2d31', .14)}   # same PBT, glossier: molded lever
WELL = X.plastic('0b0b0c', .6)
LENS_FLOOR = X.plastic('10160d', .5)    # what you see through the unlit glass: a dark bottle-green cup
LED = R.hexlin('9be15d')                # --keycap-led

SLOT_Y, PIVOT_Z, LAMP_Y = -.21, .17, .6


def smooth(pts, it=4):
    """Closed Chaikin subdivision, then resampled to N points by arc length."""
    p = np.asarray(pts, float)
    for _ in range(it):
        q = np.roll(p, -1, 0)
        p = np.stack([.75 * p + .25 * q, .25 * p + .75 * q], 1).reshape(-1, 2)
    seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.vstack([p, p[:1]]), axis=0), axis=1))]
    t = np.linspace(0, seg[-1], N, endpoint=False)
    closed = np.vstack([p, p[:1]])
    return np.c_[np.interp(t, seg, closed[:, 0]), np.interp(t, seg, closed[:, 1])]


def inset(prof, d):
    """Offsets a CCW closed curve inwards by d along its normals."""
    t = np.roll(prof, -1, 0) - np.roll(prof, 1, 0)
    t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-12
    return prof + d * np.c_[-t[:, 1], t[:, 0]]


def sweep(prof, w, rr, name, steps=7, flare=0.0, top=1.0):
    """Side profile (y, z), CCW, swept along x over [-w, w] with rounded side edges and closed caps.
    flare widens x towards the head (z = top) like the refs' bat levers."""
    rings = []
    for a in np.linspace(0, np.pi / 2, steps):
        rings.append((-(w - rr) - rr * np.cos(a), rr * (1 - np.sin(a))))
    rings += [(-x, d) for x, d in reversed(rings)]
    rings = [np.c_[np.full(N, x), inset(prof, d)] for x, d in rings]
    v = np.concatenate(rings)
    v[:, 0] *= 1 + flare * np.clip(v[:, 2] / top, 0, 1) ** 1.6
    f = []
    for j in range(len(rings) - 1):
        for i in range(N):
            a, b = j * N + i, j * N + (i + 1) % N
            f += [(a, b, b + N), (a, b + N, a + N)]
    c0, c1 = len(v), len(v) + 1
    v = np.vstack([v, rings[0].mean(0), rings[-1].mean(0)])
    last = (len(rings) - 1) * N
    f += [((i + 1) % N, i, c0) for i in range(N)]
    f += [(last + i, last + (i + 1) % N, c1) for i in range(N)]
    return {'type': 'ply', 'filename': R.write_ply(R.OUT / f'{name}.ply', v, np.array(f))}


# the bat: narrow where it leaves the slot, a full rounded head; symmetric so up and down read the same
BAT = smooth([(-.08, -.16), (.08, -.16), (.085, .14), (.12, .44), (.135, .56), (.115, .645), (0, .68),
              (-.115, .645), (-.135, .56), (-.12, .44), (-.085, .14)])


def plate(v, c):
    """Plate, raised frame around the slot, the dark slot itself and the lamp's black bezel. v: 'baquelite' | 'cromo' | 'duo'."""
    body = PBT[c]
    at = lambda y: T().translate([0, y, 0])
    parts = [X.part(X.slab(.52, .94, .2, .3, .11, f'cp{v}{c}'), body),
             X.part(X.slab(.24, .35, .035, .09, .025, f'cf{v}{c}', .17), body, to_world=at(SLOT_Y)),
             X.part(X.slab(.16, .265, .02, .055, .006, 'cw', .195), WELL, to_world=at(SLOT_Y))]
    bezel = X.lathe([(.125, .17), (.125, .225), (.115, .245), (.095, .25), (.082, .24), (.08, .2)], name='cb')
    parts.append(X.part(bezel, H.BLACK, to_world=at(LAMP_Y)))   # black bakelite bezel: the lit lens keeps 3:1 on the light plate
    return parts


GLASS = {'type': 'dielectric', 'int_ior': 1.52, 'specular_transmittance': R.rgb_([k ** .45 for k in LED])}


def lens(lit):
    """A green glass dome over a cup: dark when off, a glowing filament disc when on (seen through the glass,
    so the camera's hide_emitters does not blank it)."""
    at = T().translate([0, LAMP_Y, 0])
    dome = X.lathe([(.083, .2), (.083, .245), (.074, .27), (.055, .286), (.03, .294), (.0, .297)], name='cl')
    cup = X.lathe([(.08, .2), (.08, .215), (.0, .215)], name='cc')
    floor = X.part(cup, {'type': 'diffuse', 'reflectance': R.rgb_([0, 0, 0])} if lit else LENS_FLOOR, to_world=at)
    if lit:
        floor['emitter'] = {'type': 'area', 'radiance': R.rgb_([k * 1.5 for k in LED])}
    return [X.part(dome, GLASS, to_world=at), floor]


def lever(v, c, angle):
    mat = H.STEEL if v == 'cromo' else MOLD[{'baquelite': c, 'duo': 'd' if c == 'w' else 'w'}[v]]
    tw = T().translate([0, SLOT_Y, PIVOT_Z]) @ T().rotate([1, 0, 0], -angle)
    return X.part(sweep(BAT, .15, .06, 'cbat', flare=.3, top=.68), mat, to_world=tw)


def bloom(base, lit, out):
    """Adds the lamp's halo: the lit-minus-unlit difference, blurred, laid over the lit frame (alpha grows with it)."""
    a = np.asarray(Image.open(base).convert('RGBA'), float) / 255
    b = np.asarray(Image.open(lit).convert('RGBA'), float) / 255
    diff = np.clip(b[..., :3] - a[..., :3], 0, 1)
    halo = sum(np.asarray(Image.fromarray((diff * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), float) / 255 * k
               for r, k in ((1.5, .55), (4, .5), (9, .35)))
    halo = halo * (np.array(LED) ** (1 / 2.2) / max(np.array(LED) ** (1 / 2.2)))  # tint towards the LED green
    al = b[..., 3:]
    rgb = b[..., :3] * al + halo                      # premultiplied: halo adds light over plate and over transparency
    alpha = np.clip(al[..., 0] + halo.max(-1), 0, 1)
    rgb = np.clip(rgb / np.maximum(alpha[..., None], 1e-4), 0, 1)
    im = Image.fromarray((np.dstack([rgb, alpha]) * 255).round().astype(np.uint8), 'RGBA')
    im.save(out.with_suffix('.webp'), quality=90, method=6)
    im.save(out.with_suffix('.png'))


if __name__ == '__main__':
    variants = sys.argv[3:] or ['baquelite', 'cromo', 'duo']
    for v in variants:
        for c in ('w', 'd'):
            for i, a in enumerate(ANGLES):
                H.render(f'chave-{v}-{c}-{i}', plate(v, c) + lens(False) + [lever(v, c, a)], HALF, PX, False, OUT_PX)
            H.render(f'chave-{v}-{c}-4raw', plate(v, c) + lens(True) + [lever(v, c, ANGLES[-1])], HALF, PX, False, OUT_PX)
            bloom(R.OUT / f'chave-{v}-{c}-4.png', R.OUT / f'chave-{v}-{c}-4raw.png', R.OUT / f'chave-{v}-{c}-4l')
            print(v, c, flush=True)
