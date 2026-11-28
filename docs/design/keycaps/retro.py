"""Path-traced retro hardware controls in the KEYREC studio. Usage: python retro.py OUT_DIR [samples]"""
import sys, pathlib
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import render as R

mi, T, N = R.mi, R.T, R.N
ONLY = sys.argv[3:]
ANG = np.linspace(0, 2 * np.pi, N, endpoint=False)


def lathe(profile, ribs=0, depth=0.0, rib_range=(0, 99), name='part'):
    """Solid of revolution from (radius, height) pairs, base first. Optional vertical ribs."""
    rings = []
    for r, z in profile:
        rr = np.full(N, float(r))
        if ribs and rib_range[0] <= z <= rib_range[1]:
            rr = rr * (1 - depth * (0.5 + 0.5 * np.tanh(4 * np.cos(ribs * ANG))))
        rings.append(np.c_[rr * np.cos(ANG), rr * np.sin(ANG), np.full(N, float(z))])
    return {'type': 'ply', 'filename': R.write_ply(R.OUT / f'{name}.ply', *R.grid(rings))}


def slab(hx, hy, h, corner, bevel, name, z0=0.0):
    """Rounded plate with a soft top edge."""
    rings = [R.ring(hx, hy, corner, 0, z0), R.ring(hx, hy, corner, 0, z0 + h - bevel)]
    for a in np.linspace(0, np.pi / 2, 8)[1:]:
        d = bevel * (1 - np.cos(a))
        rings.append(R.ring(hx - d, hy - d, max(corner - d, .01), 0, z0 + h - bevel + bevel * np.sin(a)))
    for s in (.9, .6, .3):
        rings.append(R.ring((hx - bevel) * s, (hy - bevel) * s, max(corner * s, .01), 0, z0 + h))
    return {'type': 'ply', 'filename': R.write_ply(R.OUT / f'{name}.ply', *R.grid(rings))}


def plastic(hexcolor, alpha=.28):
    return {'type': 'roughplastic', 'distribution': 'ggx', 'alpha': alpha, 'int_ior': 1.5,
            'diffuse_reflectance': R.rgb_(R.hexlin(hexcolor))}


def metal(alpha=.18, tint=(.75, .76, .78)):
    return {'type': 'roughconductor', 'material': 'none', 'alpha': alpha, 'specular_reflectance': R.rgb_(list(tint))}


def part(shape, bsdf, **extra):
    return {**shape, 'bsdf': bsdf, **extra}


def render(name, parts, half_w=1.15, half_h=1.15, px=320):
    scene = {'type': 'scene', 'integrator': {'type': 'path', 'max_depth': 6, 'hide_emitters': True},
             'sensor': {'type': 'orthographic',
                        'to_world': T().look_at(origin=[0, -3.4, 8], target=[0, 0, .35], up=[0, 1, 0]) @ T().scale([half_w, half_w, 1]),
                        'sampler': {'type': 'independent', 'sample_count': SPP},
                        'film': {'type': 'hdrfilm', 'width': int(px * half_w / half_h), 'height': px, 'pixel_format': 'rgba',
                                 'rfilter': {'type': 'gaussian'}}},
             'key': R.light([-4.2, 2.8, 3.4], 1.8, [11, 11.1, 11.5]), 'rim': R.light([4.8, .8, 1.5], .5, [10, 10.6, 12]),
             'top': R.light([-1.6, 3.2, 4.6], 1.7, [2.6, 2.6, 2.7]), 'fill': R.light([1.2, -7.5, 3.0], 3.2, [.9, .9, 1.0])}
    scene.update({f'p{i}': p for i, p in enumerate(parts)})
    img = np.array(mi.render(mi.load_dict(scene), seed=11))
    rgb, a = img[..., :3], img[..., 3:].clip(0, 1)
    rgb = (rgb / np.maximum(a, 1e-4)).clip(0) * 1.4
    rgb = (rgb * (2.51 * rgb + .03)) / (rgb * (2.43 * rgb + .59) + .14)
    rgb = rgb.clip(0, 1)
    rgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - .055)
    noise = np.random.default_rng(3).normal(128, 40, a.shape[:2]).clip(0, 255).astype(np.uint8)
    grain = (np.array(Image.fromarray(noise).filter(ImageFilter.GaussianBlur(.6)), float)[..., None] - 128) / 255
    rgb = (rgb + grain * .04).clip(0, 1)
    out = Image.fromarray((np.dstack([rgb, a[..., 0]]) * 255).round().astype(np.uint8), 'RGBA')
    out = out.crop(out.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox())
    out.save(R.OUT / f'{name}.webp', quality=90, method=6)
    out.save(R.OUT / f'{name}.png')
    print(name, out.size, flush=True)
    return out


SPP = R.SPP
WHITE, DARK, GREY, ORANGE, RED = 'dcdde0', '232427', '7c7e84', 'ff6a00', 'e8231a'


def knob_cone(color, mark, name):
    """Tapered knob with an indicator dot (rotary gain)."""
    body = lathe([(.86, 0), (.84, .12), (.64, .92), (.60, 1.0), (.50, 1.03), (.2, 1.035)], name=name)
    dot = {'type': 'sphere', 'center': [-.24, .24, 1.03], 'radius': .075}
    return [part(body, plastic(color, .35)), part(dot, plastic(mark, .2))]


def knob_flat(color, name):
    """Two-step mixer knob with a nub."""
    base = lathe([(.98, 0), (.98, .22), (.93, .28), (.5, .29)], name=name + 'a')
    cap = lathe([(.52, .28), (.52, .66), (.47, .72), (.2, .72)], name=name + 'b')
    return [part(base, plastic(color)), part(cap, plastic(color)),
            part(slab(.055, .17, .14, .04, .03, name + 'n', .70), plastic(color), to_world=T().translate([0, .30, 0]))]


def knob_ribbed(name):
    """Knurled selector with a metal top and pointer."""
    body = lathe([(.9, 0), (.9, .12), (.78, .16), (.78, .72), (.72, .8), (.3, .81)], ribs=28, depth=.07, rib_range=(.14, .74), name=name + 'a')
    top = lathe([(.55, .78), (.55, .84), (.51, .87), (.2, .87)], name=name + 'b')
    mark = slab(.045, .2, .05, .03, .015, name + 'm', .86)
    return [part(body, plastic(DARK, .22)), part(top, metal(.32)), part(mark, plastic(ORANGE), to_world=T().translate([0, .28, 0]))]


def slide_switch(on, name):
    plate = slab(1.5, .72, .24, .62, .09, name + 'p')
    well = slab(1.12, .40, .07, .39, .02, name + 'w', .22)
    x = .56 if on else -.56
    knob = lathe([(.46, .27), (.46, .56), (.40, .64), (.2, .66)], name=name + 'k')
    return [part(plate, plastic(WHITE)), part(well, plastic(ORANGE if on else '55575d', .35)),
            part(knob, plastic(ORANGE if on else WHITE, .2), to_world=T().translate([x, 0, 0]))]


def lever(on, name):
    base = lathe([(.78, 0), (.78, .12), (.72, .17), (.3, .17)], name=name + 'b')
    nut = lathe([(.46, .15), (.46, .34), (.40, .37), (.2, .37)], ribs=6, depth=.09, name=name + 'n')
    d = 1 if on else -1
    tip = [0, .72 * d, 1.15]
    return [part(base, plastic(DARK, .3)), part(nut, metal(.2)),
            part({'type': 'cylinder', 'p0': [0, 0, .3], 'p1': tip, 'radius': .13}, metal(.14)),
            part({'type': 'sphere', 'center': tip, 'radius': .22}, plastic(ORANGE, .12) if on else metal(.14))]


def fader(pos, name):
    plate = slab(2.6, .72, .2, .2, .06, name + 'p')
    slot = slab(2.2, .075, .02, .07, .006, name + 's', .2)
    ticks = [part(slab(.014, .13 if i % 5 == 0 else .08, .012, .008, .003, f'{name}t{i}', .2), plastic(GREY),
                  to_world=T().translate([-2.1 + i * .21, .42, 0])) for i in range(21)]
    cap = slab(.30, .50, .52, .16, .12, name + 'c', .2)
    line = slab(.04, .40, .012, .02, .004, name + 'l', .72)
    x = -2.0 + 4.0 * pos
    return [part(plate, plastic(GREY, .4)), part(slot, plastic('0d0d0f', .6)), *ticks,
            part(cap, plastic(WHITE, .25), to_world=T().translate([x, 0, 0])),
            part(line, plastic(ORANGE), to_world=T().translate([x, 0, 0]))]


def push(color, name):
    ring_ = lathe([(1.0, 0), (1.0, .14), (.92, .2), (.8, .2), (.78, .14), (.3, .14)], name=name + 'r')
    cap = lathe([(.74, .1), (.74, .56), (.70, .66), (.58, .73), (.35, .76), (.1, .765)], name=name + 'c')
    return [part(ring_, metal(.3)), part(cap, plastic(color, .1))]


JOBS = {
    'knob-cone-white': (lambda: knob_cone(WHITE, ORANGE, 'kcw'), {}),
    'knob-cone-grey': (lambda: knob_cone(GREY, ORANGE, 'kcg'), {}),
    'knob-flat-white': (lambda: knob_flat(WHITE, 'kfw'), {}),
    'knob-flat-orange': (lambda: knob_flat(ORANGE, 'kfo'), {}),
    'knob-flat-dark': (lambda: knob_flat(DARK, 'kfd'), {}),
    'knob-ribbed': (lambda: knob_ribbed('kr'), {}),
    'switch-on': (lambda: slide_switch(True, 'son'), {'half_w': 1.75, 'half_h': 1.0, 'px': 220}),
    'switch-off': (lambda: slide_switch(False, 'sof'), {'half_w': 1.75, 'half_h': 1.0, 'px': 220}),
    'lever-on': (lambda: lever(True, 'lon'), {'half_w': 1.25, 'half_h': 1.45}),
    'lever-off': (lambda: lever(False, 'lof'), {'half_w': 1.25, 'half_h': 1.45}),
    'fader': (lambda: fader(.62, 'fd'), {'half_w': 2.85, 'half_h': 1.0, 'px': 220}),
    'push-orange': (lambda: push(ORANGE, 'po'), {}),
    'push-red': (lambda: push(RED, 'pr'), {}),
}

if __name__ == '__main__':
    for key, (build, kw) in JOBS.items():
        if not ONLY or key in ONLY:
            render(key, build(), **kw)
    names = [k for k in JOBS if (R.OUT / f'{k}.png').exists()]
    sheet = Image.new('RGB', (1500, 260 * ((len(names) + 3) // 4)), (30, 30, 33))
    for i, k in enumerate(names):
        im = Image.open(R.OUT / f'{k}.png')
        im.thumbnail((350, 230))
        sheet.paste(im, (20 + (i % 4) * 370, 15 + (i // 4) * 260), im)
    sheet.save(R.OUT / 'sheet.png')
