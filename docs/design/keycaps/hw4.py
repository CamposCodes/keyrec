"""New knob proposals (5 user references, Nov 2026) in the keycap family.
Asymmetric bodies (bar, blade, facet, tab, fin) so the whole rotating part is rendered per angle:
frames every STEP degrees across -150..150; the page shows the two nearest frames cross-faded.
Usage: python hw4.py OUT_DIR [samples]   (appends 'novo' entries to OUT_DIR/meta.json)"""
import sys, json, pathlib
import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hw as H
import retro as X

R, T = H.R, H.T
N = R.N
ANG = np.linspace(0, 2 * np.pi, N, endpoint=False)
WHITE = X.plastic('d9dbdd', .32)       # PBT keycap white
DARK = X.plastic('2a2b2f', .32)        # PBT keycap dark
WELL = X.plastic('0b0b0c', .6)
RED = X.plastic('e8231a', .3)          # lit REC cap red
INK = X.plastic('f2f2f0', .4)
HALF, PX, OUT_PX = 1.3, 288, 176
STEP = 10
ANGLES = list(range(-150, 151, STEP))


def ply(rings, name):
    return {'type': 'ply', 'filename': R.write_ply(R.OUT / f'{name}.ply', *R.grid(rings))}


def revolve(profile, cut=None):
    rings = []
    for r, z in profile:
        p = np.c_[r * np.cos(ANG), r * np.sin(ANG), np.full(N, float(z))]
        if cut:
            p[:, 2] = np.minimum(p[:, 2], cut(p[:, 0], p[:, 1]))
        rings.append(p)
    return rings


def extrude(shape, z0, z1, bevel, name, steps=6):
    """shape(inset) -> N x 2 outline (CCW). Straight wall, rounded top edge, flat top."""
    rings = [np.c_[shape(0), np.full(N, z0)], np.c_[shape(0), np.full(N, z1 - bevel)]]
    for a in np.linspace(0, np.pi / 2, steps)[1:]:
        rings.append(np.c_[shape(bevel * (1 - np.cos(a))), np.full(N, z1 - bevel + bevel * np.sin(a))])
    for s in (.7, .4):
        o = shape(bevel)
        c = o.mean(0)
        rings.append(np.c_[c + (o - c) * s, np.full(N, z1)])
    return ply(rings, name)


def rrect(hx, hy, r, cy=0.0):
    return lambda d: R.outline(max(hx - d, .01), max(hy - d, .01), max(r - d, .005), cy)


def fin(d):
    """Chicken-head fin in plan view: long axis +y (pointer), wide round tail at -y."""
    o = R.outline(.2 - d, .78 - d, .19 - d * .9)
    t = (o[:, 1] + .78) / 1.56                      # 0 tail .. 1 tip
    o[:, 0] *= 1.5 - .95 * t                         # taper towards the tip
    return o


def knob(style):
    """Returns (static parts, moving parts builder(angle))."""
    rot = lambda a: T().rotate([0, 0, 1], -a)
    if style == 'poco':        # white PBT collar, red well, dark bar across it
        collar = ply(revolve([(.98, 0), (.98, .32), (.95, .38), (.88, .40), (.80, .40), (.76, .36), (.76, .10), (.4, .10)]), 'q0')
        floor_ = ply(revolve([(.765, .08), (.765, .11), (.3, .11)]), 'q1')
        bar = extrude(rrect(.17, .72, .16), .1, .64, .08, 'q2')
        mark = extrude(rrect(.035, .2, .03, .42), .6, .645, .01, 'q3')
        return [X.part(collar, WHITE), X.part(floor_, RED)], lambda a: [X.part(bar, DARK, to_world=rot(a)), X.part(mark, INK, to_world=rot(a))]
    if style == 'lamina':      # dark PBT disc, slim aluminium blade, red dot at the pointer end
        disc = ply(revolve([(.92, 0), (.92, .22), (.88, .27), (.4, .28)]), 'l0')
        blade = extrude(lambda d: (lambda o: o * np.c_[np.ones(N), np.ones(N)])(rrect(.09, .86, .09)(d)), .27, .74, .05, 'l1')
        hub = ply(revolve([(.24, .27), (.24, .40), (.20, .44), (.1, .44)]), 'l2')
        dot = ply(revolve([(.05, .7), (.05, .755), (.02, .76)]), 'l3')
        return [X.part(disc, DARK)], lambda a: [X.part(blade, H.ALU, to_world=rot(a)),
                                               X.part(dot, RED, to_world=rot(a) @ T().translate([0, .7, 0]))]
    if style == 'faceta':      # low two-tier dark puck with a flat facet as the pointer
        cut = lambda x, y: .74 - .85 * np.clip(y - .02, 0, None)
        base = ply(revolve([(1.0, 0), (1.0, .18), (.97, .22), (.82, .22)]), 'f0')
        top = ply(revolve([(.80, .2), (.80, .66), (.76, .72), (.66, .74), (.3, .74)], cut), 'f1')
        return [X.part(base, DARK)], lambda a: [X.part(top, DARK, to_world=rot(a))]
    if style == 'aba':         # white PBT disc flush in a dark ring, raised rounded tab with a red dot
        ring = ply(revolve([(1.0, 0), (1.0, .2), (.96, .24), (.86, .24), (.84, .2), (.4, .2)]), 'a0b')
        disc = ply(revolve([(.82, .1), (.82, .25), (.79, .28), (.4, .28)]), 'a1b')
        tab = extrude(rrect(.13, .42, .12, .3), .26, .46, .07, 'a2b')
        dot = ply(revolve([(.045, .44), (.045, .465), (.02, .47)]), 'a3b')
        return [X.part(ring, DARK)], lambda a: [X.part(disc, WHITE, to_world=rot(a)), X.part(tab, WHITE, to_world=rot(a)),
                                              X.part(dot, RED, to_world=rot(a) @ T().translate([0, .56, 0]))]
    # 'crista': chicken-head fin in dark PBT on a round skirt, white pointer line on the ridge
    skirt = ply(revolve([(.82, 0), (.82, .16), (.76, .22), (.5, .24)]), 'c0b')
    finm = extrude(fin, .2, .78, .1, 'c1b')
    line = extrude(rrect(.03, .32, .025, .38), .74, .785, .01, 'c2b')
    return [], lambda a: [X.part(skirt, DARK, to_world=rot(a)), X.part(finm, DARK, to_world=rot(a)), X.part(line, INK, to_world=rot(a))]


if __name__ == '__main__':
    styles = sys.argv[3:] or ['poco', 'lamina', 'faceta', 'aba', 'crista']
    mp = R.OUT / 'meta.json'
    meta = json.loads(mp.read_text()) if mp.exists() else {}
    for st in styles:
        static, moving = knob(st)
        for i, a in enumerate(ANGLES):
            H.render(f'nk-{st}-{i}', static + moving(a), HALF, PX, False, OUT_PX)
        meta['nk-' + st] = {'a0': ANGLES[0], 'step': STEP, 'n': len(ANGLES), 'k': float(np.cos(H.TILT))}
        mp.write_text(json.dumps(meta))
        print(st, flush=True)
