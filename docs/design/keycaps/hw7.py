"""Side-view lever (user, 2026-12-06; structure after uiverse njesenberger/brave-firefox-90): a stadium base whose
front slit lights softly in the LED green when on, and the knurled aluminium pin of the PinSwitch (hw2.py) as the
lever (user, 2026-12-06: "o pino igual o de hoje", and a quieter light without the frame around it). Rendered as separate layers so
the page can turn the rod with a spring (CSS rotate around the pivot) and keep the ball's highlight still.

Same camera, lights and post as every keycap and knob (hw.py): the parts are turned -56 deg about x instead, so the
camera that looks down on the keycaps sees this piece from the front, 10 deg above, under the same light.
Usage: python hw7.py OUT_DIR [samples]
Writes alav-base-{w,d}.webp, alav-base-{w,d}-on.webp, alav-pino.webp and alav-meta.json."""
import sys, json, pathlib
import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hw as H
import retro as X
import hw5 as C
from PIL import Image, ImageFilter

R, T, N = H.R, H.T, H.R.N
HALF, PX, OUT_PX = 1.1, 320, 192
TURN, DZ = -56, -.691                 # front view 10 deg above; DZ centres the piece in the frame
OBJ = T().rotate([1, 0, 0], TURN) @ T().translate([0, 0, DZ])

BASE_L, BASE_H, BASE_D = 2.0, .5, .3     # stadium length, height, half depth
WIN_L, WIN_H = 1.36, .075                # the light: a slim slit flush with the front face, no frame
PIVOT_Z, PIN_L = .40, 1.3               # the PinSwitch grip, same profile and size as hw2.py

PBT = {'w': X.plastic('d9dbdd', .32), 'd': X.plastic('2a2b2f', .32)}   # keycap white / dark
FRAME = X.plastic('141416', .3)            # the black satin of the knobs, as a hairline
GROOVE = {'w': X.plastic('b4b6b8', .4), 'd': X.plastic('17181b', .4)}   # the unlit slit: the same PBT, a shade deeper
BLACK_CORE = {'type': 'diffuse', 'reflectance': R.rgb_([0, 0, 0])}
THIN_GLASS = {'type': 'thindielectric', 'int_ior': 1.1, 'specular_transmittance': R.rgb_([.95, .97, .95])}   # nearly clear, few reflections
# the lamp: scene radiance that lands on #9BE15D (--meter-low) after the glass, the ACES curve and the bloom of hw.py/hw5.py
# (a plain LED-tinted emitter came out lime, 187/232/61: the tinted glass ate the blue and the bloom pushed red)
EMIT = [.18, .36, .095]   # softer than the first window (user: mais discreta), calibrated on #9BE15D through the clear sheet


def stadium(length, height, cz):
    """CCW stadium outline in (u, z), N points by arc length, centred on u = 0, z = cz."""
    r = height / 2
    a = length / 2 - r
    pts = []
    for t in np.linspace(-np.pi / 2, np.pi / 2, 60, endpoint=False):
        pts.append((a + r * np.cos(t), cz + r * np.sin(t)))
    for t in np.linspace(np.pi / 2, 3 * np.pi / 2, 60, endpoint=False):
        pts.append((-a + r * np.cos(t), cz + r * np.sin(t)))
    p = np.array(pts)
    seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.vstack([p, p[:1]]), axis=0), axis=1))]
    t = np.linspace(0, seg[-1], N, endpoint=False)
    closed = np.vstack([p, p[:1]])
    return np.c_[np.interp(t, seg, closed[:, 0]), np.interp(t, seg, closed[:, 1])]


def disc(outline, y, name):
    """Flat stadium facing the camera (-y): a fan from the centre, CCW in (x, z) so the normal points to -y."""
    v = np.c_[outline[:, 0], np.full(len(outline), y), outline[:, 1]]
    v = np.vstack([v, [outline[:, 0].mean(), y, outline[:, 1].mean()]])
    c = len(outline)
    f = np.array([(c, i, (i + 1) % c) for i in range(c)])
    return {'type': 'ply', 'filename': R.write_ply(R.OUT / f'{name}.ply', v, f)}


def slab_y(prof, y0, y1, rr, name):
    """Extrudes a (u, z) outline through depth y0..y1 (u becomes x) with rounded front and back edges."""
    w = (y1 - y0) / 2
    shape = C.sweep(prof, w, rr, name)          # swept along local x = depth
    turn = T().translate([0, (y0 + y1) / 2, 0]) @ T().rotate([0, 0, 1], 90)   # depth onto y, length onto x
    return shape, turn


def base(c, lit):
    housing, tw = slab_y(stadium(BASE_L, BASE_H, BASE_H / 2), -BASE_D, BASE_D, .07, f'ab{c}')
    parts = [X.part(housing, PBT[c], to_world=OBJ @ tw)]
    # the slit: one flat stadium on the front face, the housing's PBT a shade deeper when off; lit, a lamp strip seen
    # through a nearly clear sheet (hide_emitters would blank a lamp seen directly). No dark frame, no tinted glass.
    f, cz = -BASE_D, BASE_H / 2
    # a fine dark frame round the slit (user: a thinner finish than the first window), just .022 wide
    parts.append(X.part(disc(stadium(WIN_L + .044, WIN_H + .044, cz), f - .001, 'awf'), FRAME, to_world=OBJ))
    k = X.part(disc(stadium(WIN_L, WIN_H, cz), f - .003, 'awk'), BLACK_CORE if lit else GROOVE[c], to_world=OBJ)
    if lit:
        k['emitter'] = {'type': 'area', 'radiance': R.rgb_(EMIT)}
        parts.append(X.part(disc(stadium(WIN_L, WIN_H, cz), f - .005, 'awg'), THIN_GLASS, to_world=OBJ))
    parts.append(k)
    return parts


def pin():
    """The PinSwitch grip of hw2.py: thin neck, knurled aluminium body, rounded top."""
    grip = X.lathe([(.09, 0), (.09, .5), (.19, .56), (.19, 1.22), (.16, 1.28), (.06, 1.3)],
                   ribs=40, depth=.07, rib_range=(.57, 1.21), name='apg')
    return [X.part(grip, H.ALU, to_world=OBJ @ T().translate([0, 0, PIVOT_Z]))]


def soft_bloom(base_png, lit_png, out):
    """A quieter halo than hw5.bloom: one tight blur, low weight."""
    a = np.asarray(Image.open(base_png).convert('RGBA'), float) / 255
    b = np.asarray(Image.open(lit_png).convert('RGBA'), float) / 255
    diff = np.clip(b[..., :3] - a[..., :3], 0, 1)
    halo = sum(np.asarray(Image.fromarray((diff * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), float) / 255 * k
               for r, k in ((1.2, .3), (3, .18)))
    al = b[..., 3:]
    rgb = b[..., :3] * al + halo
    alpha = np.clip(al[..., 0] + halo.max(-1), 0, 1)
    rgb = np.clip(rgb / np.maximum(alpha[..., None], 1e-4), 0, 1)
    im = Image.fromarray((np.dstack([rgb, alpha]) * 255).round().astype(np.uint8), 'RGBA')
    im.save(out.with_suffix('.webp'), quality=90, method=6)
    im.save(out.with_suffix('.png'))


def screen(z):
    """Where an object-space point (0, 0, z) lands in the sprite, as fractions of its width and height."""
    p = np.array(OBJ @ mi_point(0, 0, z))
    eye, target = np.array(H.EYE, float), np.array(H.TARGET, float)
    d = (target - eye) / np.linalg.norm(target - eye)
    u = np.array([0, 1, 0]) - d[1] * d
    u /= np.linalg.norm(u)
    v = float(np.dot(p - target, u))
    return .5, .5 - v / (2 * HALF)


def mi_point(x, y, z):
    return R.mi.ScalarPoint3f(x, y, z)


if __name__ == '__main__':
    for c in ('w', 'd'):
        H.render(f'alav-base-{c}', base(c, False), HALF, PX, False, OUT_PX)
        H.render(f'alav-base-{c}-raw', base(c, True), HALF, PX, False, OUT_PX)
        soft_bloom(R.OUT / f'alav-base-{c}.png', R.OUT / f'alav-base-{c}-raw.png', R.OUT / f'alav-base-{c}-on')
        print(c, flush=True)
    H.render('alav-pino', pin(), HALF, PX, False, OUT_PX)
    # 'grip': where the finger takes the pin (the middle of the knurl), used for the 1:1 drag
    meta = {'pivot': screen(PIVOT_Z), 'grip': screen(PIVOT_Z + .9), 'half': HALF,
            'base_top': screen(BASE_H), 'base_bottom': screen(0), 'base_w': BASE_L / (2 * HALF),
            'top': screen(PIVOT_Z + PIN_L)}
    (R.OUT / 'alav-meta.json').write_text(json.dumps(meta, indent=1))
    print(json.dumps(meta))
