"""Minimal panel toggle (user, 2026-12-06): just the bat lever, no plate, frame or bezel. It comes straight out of the
screen surface; the state light is a glass bar set across the lever's head. Same camera, lights and post as the pin
(hw.py). Usage: python hw6.py OUT_DIR [samples] [variants...]
Writes botao-<variant>-<tone>-<frame>.webp (frames 0..4, light off) and botao-<variant>-<tone>-4l.webp (light on)."""
import sys, pathlib
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hw as H
import retro as X
import hw5 as C   # bat profile, sweep, materials, bloom

R, T, N = H.R, H.T, H.R.N
HALF, PX, OUT_PX = .72, 256, 144
ANGLES = C.ANGLES
SHIFT = -.12                     # moves the lever so both ends of its travel sit centred in the frame
LIT_BAR = {'type': 'diffuse', 'reflectance': R.rgb_([0, 0, 0])}
BAR_OFF = X.plastic('10160d', .5)


def rot(angle):
    return T().translate([0, SHIFT, 0]) @ T().rotate([1, 0, 0], -angle)


def capsule(r, half, name):
    """Capsule along x (lathe along z, turned onto x)."""
    prof = [(0, -half)] + [(r * np.sin(a), -half + r - r * np.cos(a)) for a in np.linspace(.3, np.pi / 2, 5)] + \
           [(r * np.sin(a), half - r + r * np.cos(a)) for a in np.linspace(np.pi / 2, .3, 5)] + [(0, half)]
    return X.lathe(prof, name=name)


def lever(v, c, angle):
    """The bat, rotated here (not by to_world) so whatever would go below the screen surface is pressed flat onto it."""
    shape = C.sweep(C.BAT, .15, .07, 'bat6', flare=.12, top=.68)
    ply = pathlib.Path(shape['filename'])
    head, body = ply.read_text().split('end_header\n')
    lines = body.splitlines()
    nv = int(head.split('element vertex ')[1].split('\n')[0])
    v_ = np.array([[float(x) for x in l.split()[:3]] for l in lines[:nv]])
    f_ = np.array([[int(x) for x in l.split()[1:]] for l in lines[nv:]])
    a = np.radians(-angle)
    y, z = v_[:, 1], v_[:, 2]
    v_[:, 1], v_[:, 2] = y * np.cos(a) - z * np.sin(a) + SHIFT, y * np.sin(a) + z * np.cos(a)
    v_[:, 2] = np.maximum(v_[:, 2], 0)
    mat = H.STEEL if v == 'cromo' else C.MOLD[{'baquelite': c, 'duo': 'd' if c == 'w' else 'w'}[v]]
    return X.part({'type': 'ply', 'filename': R.write_ply(R.OUT / f'bat6-{angle}.ply', v_, f_)}, mat)


def light(angle, lit):
    """Glass bar across the head, in a dark liner so the lit green keeps its contrast on any lever."""
    tw = rot(angle) @ T().translate([0, 0, .655]) @ T().rotate([0, 1, 0], 90)
    liner = X.part(capsule(.056, .132, 'lb'), H.BLACK, to_world=tw @ T().translate([.03, 0, 0]))   # local +x is world -z here
    glass = X.part(capsule(.046, .12, 'lg'), C.GLASS, to_world=tw @ T().translate([-.006, 0, 0]))
    core = X.part(capsule(.026, .1, 'lc'), LIT_BAR if lit else BAR_OFF, to_world=tw @ T().translate([-.006, 0, 0]))
    if lit:
        core['emitter'] = {'type': 'area', 'radiance': R.rgb_([k * 2.6 for k in C.LED])}
    return [liner, glass, core]


def shadow(path):
    """Soft cast shadow and a tight contact shadow under the lever, so it sits on the surface instead of floating."""
    im = Image.open(path).convert('RGBA')
    a = im.getchannel('A')
    sh = Image.new('L', im.size, 0)
    for dx, dy, r, k in ((3, 5, 4, .30), (1, 2, 1.5, .35)):
        b = Image.new('L', im.size, 0)
        b.paste(a, (dx, dy))
        sh = Image.fromarray(np.maximum(np.asarray(sh, float),
                                        np.asarray(b.filter(ImageFilter.GaussianBlur(r)), float) * k).astype(np.uint8))
    base = Image.merge('RGBA', (*[Image.new('L', im.size, 0)] * 3, sh))
    base.alpha_composite(im)
    base.save(path)
    base.save(path.with_suffix('.webp'), quality=90, method=6)


if __name__ == '__main__':
    variants = sys.argv[3:] or ['baquelite', 'cromo', 'duo']
    for v in variants:
        for c in ('w', 'd'):
            for i, a in enumerate(ANGLES):
                H.render(f'botao-{v}-{c}-{i}', [lever(v, c, a)] + light(a, False), HALF, PX, False, OUT_PX)
                shadow(R.OUT / f'botao-{v}-{c}-{i}.png')
            H.render(f'botao-{v}-{c}-4raw', [lever(v, c, ANGLES[-1])] + light(ANGLES[-1], True), HALF, PX, False, OUT_PX)
            shadow(R.OUT / f'botao-{v}-{c}-4raw.png')
            C.bloom(R.OUT / f'botao-{v}-{c}-4.png', R.OUT / f'botao-{v}-{c}-4raw.png', R.OUT / f'botao-{v}-{c}-4l')
            print(v, c, flush=True)
