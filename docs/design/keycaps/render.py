"""Path-traced KEYREC keycaps (Mitsuba 3). Usage: python render.py OUT_DIR [samples]"""
import sys, pathlib
import numpy as np
import mitsuba as mi
from PIL import Image, ImageFilter, ImageDraw, ImageFont

mi.set_variant('scalar_rgb')
OUT = pathlib.Path(sys.argv[1]).resolve()
OUT.mkdir(parents=True, exist_ok=True)
SPP = int(sys.argv[2]) if len(sys.argv) > 2 else 128
N = 240  # points per ring
T = mi.ScalarTransform4f


def outline(hx, hy, r, cy=0.0):
    """Rounded rectangle, N points, counter-clockwise."""
    q = N // 4
    pts = []
    for sx, sy, a0 in [(1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)]:
        for k in range(q):
            a = np.radians(a0 + 90 * k / (q - 1))
            pts.append((sx * (hx - r) + r * np.cos(a), sy * (hy - r) + r * np.sin(a) + cy))
    return np.array(pts)


def ring(hx, hy, r, cy, z):
    return np.c_[outline(hx, hy, max(r, 1e-3), cy), np.full(N, z)]


def shell(w=1.0, inset=0.0):
    """Rings from the base to the centre of the dished top."""
    H = 0.74 - inset
    bx, by, br = w - inset, 1.0 - inset, 0.27
    tx, ty, tr, tcy = w - 0.25 - inset, 0.73 - inset, 0.28, 0.10
    rings = [ring(bx - .03, by - .03, br, 0, 0.0), ring(bx, by, br, 0, 0.035)]
    for t in np.linspace(.12, .86, 10):  # slightly convex walls
        s = t ** 1.15
        rings.append(ring(bx + (tx + .035 - bx) * s, by + (ty + .035 - by) * s,
                          br + (tr - br) * s, tcy * s, .035 + (H - .09) * t))
    for a in np.linspace(0, np.pi / 2, 14):  # soft lip
        d = .11 * np.cos(a)
        rings.append(ring(tx - .07 + d, ty - .07 + d, tr, tcy, H - .085 + .085 * np.sin(a)))
    for s in np.linspace(.97, .04, 26):  # dish
        p = outline((tx - .07) * s, (ty - .07) * s, max(tr * s, .02), tcy)
        z = H - .095 * (1 - s ** 2.6) * (.55 + .45 * (1 - (p[:, 0] / tx) ** 2).clip(0))
        rings.append(np.c_[p, z])
    return rings


def grid(rings, flip=False, close=True):
    v = np.concatenate(rings)
    f = []
    for j in range(len(rings) - 1):
        for i in range(N):
            a, b = j * N + i, j * N + (i + 1) % N
            c, d = a + N, b + N
            f += [(a, b, d), (a, d, c)]
    if close:
        centre = len(v)
        v = np.vstack([v, rings[-1].mean(0)])
        base = (len(rings) - 1) * N
        f += [(base + i, base + (i + 1) % N, centre) for i in range(N)]
    f = np.array(f)
    return v, f[:, ::-1] if flip else f


def merge(parts):
    vs, fs, n = [], [], 0
    for v, f in parts:
        vs.append(v)
        fs.append(f + n)
        n += len(v)
    return np.concatenate(vs), np.concatenate(fs)


def write_ply(path, v, f):
    n = np.zeros_like(v)
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3):
        np.add.at(n, f[:, k], fn)
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    props = ''.join(f'property float {c}\n' for c in ('x', 'y', 'z', 'nx', 'ny', 'nz'))
    with open(path, 'w') as out:
        out.write(f'ply\nformat ascii 1.0\nelement vertex {len(v)}\n{props}'
                  f'element face {len(f)}\nproperty list uchar int vertex_indices\nend_header\n')
        for a, b in zip(v, n):
            out.write(' '.join(f'{x:.5f}' for x in (*a, *b)) + '\n')
        for t in f:
            out.write(f'3 {t[0]} {t[1]} {t[2]}\n')
    return str(path)


def meshes(w):
    solid = write_ply(OUT / f'solid_{w}.ply', *grid(shell(w)))
    outer, inner = shell(w), shell(w, .13)
    lip = grid([inner[0], outer[0]], close=False)
    glass = write_ply(OUT / f'glass_{w}.ply', *merge([grid(outer), grid(inner, flip=True), lip]))
    return solid, glass


def stem():
    """Switch mount seen through the glass: two rings plus a cross."""
    parts = [{'type': 'cylinder', 'p0': [0, .1, .10], 'p1': [0, .1, .50], 'radius': r} for r in (.25, .13)]
    for dx, dy in ((.42, .045), (.045, .40)):
        parts.append({'type': 'cube', 'to_world': T().translate([0, .1, .46]) @ T().scale([dx, dy, .05])})
    return parts


def hexlin(h):
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4).tolist()


CAPS = {'white': ('d9dbdd', False), 'green': ('9df53c', False), 'orange': ('ff6a00', False), 'red': ('e8231a', False),
        'amber': ('ffae1f', False), 'dark': ('2a2b2f', False), 'blue': ('1030ff', True), 'amberglass': ('ff7410', True),
        # the OK cap (2026-12-08): the glass of blue, tinted with the green of the meter and the LED (#9BE15D)
        'greenglass': ('80d400', True)}


def light(pos, size, radiance):
    return {'type': 'rectangle',
            'to_world': T().look_at(origin=pos, target=[0, 0, .3], up=[0, 1, 0]) @ T().scale([size, size, 1]),
            'emitter': {'type': 'area', 'radiance': {'type': 'rgb', 'value': radiance}}}


def rgb_(v):
    return {'type': 'rgb', 'value': v}


def render(name, w=1.0, px=384):
    colour, translucent = CAPS[name]
    solid, glass = meshes(w)
    margin = 1.08
    scene = {
        'type': 'scene',
        'integrator': {'type': 'volpath' if translucent else 'path', 'max_depth': 16 if translucent else 6,
                       'hide_emitters': True},
        'sensor': {'type': 'orthographic',
                   'to_world': T().look_at(origin=[0, -1.55, 8], target=[0, 0, .3], up=[0, 1, 0])
                   @ T().scale([w * margin, margin, 1]),
                   'sampler': {'type': 'independent', 'sample_count': SPP * (3 if translucent else 1)},
                   'film': {'type': 'hdrfilm', 'width': int(px * w), 'height': px, 'pixel_format': 'rgba',
                            'rfilter': {'type': 'gaussian'}}},
        'key': light([-4.2, 2.8, 3.4], 1.8, [11, 11.1, 11.5]),
        'rim': light([4.8, .8, 1.5], .5, [10, 10.6, 12]),
        'top': light([-1.6, 3.2, 4.6], 1.7, [2.6, 2.6, 2.7]),
        'fill': light([1.2, -3.6, 4.2], 2.6, [.55, .55, .6]),
    }
    if not translucent:
        scene['cap'] = {'type': 'ply', 'filename': solid,
                        'bsdf': {'type': 'roughplastic', 'distribution': 'ggx', 'alpha': .32, 'int_ior': 1.54,
                                 'diffuse_reflectance': rgb_(hexlin(colour))}}
    else:
        tint = hexlin(colour)
        scene['cap'] = {
            'type': 'ply', 'filename': glass,
            'bsdf': {'type': 'roughdielectric', 'alpha': .07, 'int_ior': 1.46},
            'interior': {'type': 'homogeneous', 'albedo': rgb_([0, 0, 0]),
                         'sigma_t': rgb_([(1 - c) * .96 + .03 for c in tint]), 'scale': 1.35}}
        for i, s in enumerate(stem()):
            scene[f'stem{i}'] = {**s, 'bsdf': {'type': 'roughplastic', 'alpha': .12,
                                               'diffuse_reflectance': rgb_([c * .35 for c in tint])}}
        # what the glass refracts: a coloured reflector and a glow below the switch
        scene['plate'] = {'type': 'rectangle', 'to_world': T().translate([0, 0, -.06]) @ T().scale([w * .84, .84, 1]),
                          'bsdf': {'type': 'diffuse', 'reflectance': rgb_([c * .8 for c in tint])}}
        scene['led'] = {'type': 'rectangle', 'to_world': T().translate([0, 0, -.04]) @ T().scale([w * .8, .8, 1]),
                        'emitter': {'type': 'area', 'radiance': rgb_([c * .55 + .01 for c in tint])}}
    img = np.array(mi.render(mi.load_dict(scene), seed=7))
    rgb, a = img[..., :3], img[..., 3:].clip(0, 1)
    rgb = (rgb / np.maximum(a, 1e-4)).clip(0) * (1.5 if translucent else 1.45)
    rgb = (rgb * (2.51 * rgb + .03)) / (rgb * (2.43 * rgb + .59) + .14)  # filmic tone map
    rgb = rgb.clip(0, 1)
    if translucent:  # remove fireflies
        med = Image.fromarray((rgb * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(3))
        rgb = np.array(med, float) / 255
    rgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - .055)
    # moulded PBT grain
    rng = np.random.default_rng(3)
    noise = Image.fromarray(rng.normal(128, 42, a.shape[:2]).clip(0, 255).astype(np.uint8))
    grain = (np.array(noise.filter(ImageFilter.GaussianBlur(.6)), float)[..., None] - 128) / 255
    rgb = (rgb + grain * (.018 if translucent else .055)).clip(0, 1)
    out = Image.fromarray((np.dstack([rgb, a[..., 0]]) * 255).round().astype(np.uint8), 'RGBA')
    out.save(OUT / f'cap-{name}{"" if w == 1 else "-wide"}.png')
    return out


def sheet(names, caps, legends, path):
    """Contact sheet on black, with coloured light spilling onto the neighbours."""
    size, gap = caps[0].width, 6
    W, H = size + 300, len(caps) * (size + gap) + 60
    base = np.zeros((H, W, 3), float)
    for i, c in enumerate(caps):
        if names[i] in ('green', 'blue', 'orange', 'amberglass', 'greenglass', 'red'):
            layer = Image.new('RGB', (W, H))
            layer.paste(c, (150, 30 + i * (size + gap)), c)
            base += np.array(layer.filter(ImageFilter.GaussianBlur(size * .13)), float) * .45
    canvas = Image.fromarray(base.clip(0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.truetype('C:/Windows/Fonts/segoeuisl.ttf', size // 10)
    for i, c in enumerate(caps):
        y = 30 + i * (size + gap)
        canvas.paste(c, (150, y), c)
        ink = (30, 30, 32) if names[i] in ('white', 'green') else (245, 245, 248)
        draw.text((150 + size / 2, y + size * .45), legends[i], font=font, fill=ink, anchor='mm')
    canvas.save(path)


if __name__ == '__main__':
    names = ['white', 'blue', 'white', 'green']
    done = {n: render(n) for n in dict.fromkeys(names)}
    sheet(names, [done[n] for n in names], ['k e y', 'r', 'r e c', 'c o p y'], OUT / 'sheet.png')
