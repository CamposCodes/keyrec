"""Knobs in the keycap family: same camera, lights and PBT as render.py. Usage: python knobs.py OUT_DIR [samples]

The body is rendered without a pointer, so the page can turn its own indicator while the studio light stays put."""
import sys, json, pathlib
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import render as R

mi, T, N = R.mi, R.T, R.N
ANG = np.linspace(0, 2 * np.pi, N, endpoint=False)
TILT = np.arctan2(1.55, 8 - .3)


def ring(r, z):
    return np.c_[r * np.cos(ANG), r * np.sin(ANG), np.full(N, z)]


def profile(style):
    """(radius, height) rings from the base to the centre of the top."""
    if style == 'cap':      # round keycap: short skirt, soft lip, dished top
        p = [(.97, 0), (1.0, .04), (.94, .16), (.82, .50), (.80, .55)]
        p += [(.70 + .08 * np.cos(a), .55 + .09 * np.sin(a)) for a in np.linspace(0, np.pi / 2, 10)]
        p += [(.70 * s, .64 - .07 * (1 - s ** 2.4)) for s in np.linspace(.96, .04, 20)]
    elif style == 'cone':   # taller tapered grip
        p = [(.94, 0), (.97, .04), (.90, .14), (.70, .86)]
        p += [(.60 + .09 * np.cos(a), .87 + .09 * np.sin(a)) for a in np.linspace(.15, np.pi / 2, 10)]
        p += [(.60 * s, .96 - .035 * (1 - s ** 2.4)) for s in np.linspace(.96, .04, 18)]
    else:                   # 'disc': low and quiet, thin rim around a wide face
        p = [(.97, 0), (1.0, .03), (.98, .20)]
        p += [(.90 + .08 * np.cos(a), .21 + .08 * np.sin(a)) for a in np.linspace(0, np.pi / 2, 8)]
        p += [(.86, .29), (.83, .25), (.80, .29)]
        p += [(.80 * s, .29 + .015 * (1 - s ** 2)) for s in np.linspace(.96, .04, 16)]
    return p


# radius of the flat face and its height, for placing the indicator
FACE = {'cap': (.70, .60), 'cone': (.60, .93), 'disc': (.80, .30)}


def render(style, colour, px=256):
    path = R.write_ply(R.OUT / f'k_{style}.ply', *R.grid([ring(r, z) for r, z in profile(style)]))
    glass = colour == 'blue'
    scene = {'type': 'scene', 'integrator': {'type': 'volpath' if glass else 'path', 'max_depth': 14 if glass else 6, 'hide_emitters': True},
             'sensor': {'type': 'orthographic', 'to_world': T().look_at(origin=[0, -1.55, 8], target=[0, 0, .3], up=[0, 1, 0]) @ T().scale([1.2, 1.2, 1]),
                        'sampler': {'type': 'independent', 'sample_count': R.SPP * (3 if glass else 1)},
                        'film': {'type': 'hdrfilm', 'width': 384, 'height': 384, 'pixel_format': 'rgba', 'rfilter': {'type': 'gaussian'}}},
             'key': R.light([-4.2, 2.8, 3.4], 1.8, [11, 11.1, 11.5]), 'rim': R.light([4.8, .8, 1.5], .5, [10, 10.6, 12]),
             'top': R.light([-1.6, 3.2, 4.6], 1.7, [2.6, 2.6, 2.7]), 'fill': R.light([1.2, -3.6, 4.2], 2.6, [.55, .55, .6])}
    if glass:               # blue resin: a closed volume tinted by absorption, lit from a coloured floor
        tint = R.hexlin('1030ff')
        scene['body'] = {'type': 'ply', 'filename': path, 'bsdf': {'type': 'roughdielectric', 'alpha': .07, 'int_ior': 1.46},
                         'interior': {'type': 'homogeneous', 'albedo': R.rgb_([0, 0, 0]), 'sigma_t': R.rgb_([(1 - c) * .96 + .03 for c in tint]), 'scale': 1.35}}
        scene['floor'] = {'type': 'disk', 'to_world': T().translate([0, 0, .01]) @ T().scale(.9),
                          'emitter': {'type': 'area', 'radiance': R.rgb_([c * .7 + .01 for c in tint])}}
    else:
        scene['body'] = {'type': 'ply', 'filename': path, 'bsdf': {'type': 'roughplastic', 'distribution': 'ggx', 'alpha': .32, 'int_ior': 1.54,
                                                                   'diffuse_reflectance': R.rgb_(R.hexlin(R.CAPS[colour][0]))}}
    img = np.array(mi.render(mi.load_dict(scene), seed=7))
    rgb, a = img[..., :3], img[..., 3:].clip(0, 1)
    rgb = (rgb / np.maximum(a, 1e-4)).clip(0) * (1.5 if glass else 1.45)
    rgb = (rgb * (2.51 * rgb + .03)) / (rgb * (2.43 * rgb + .59) + .14)
    rgb = rgb.clip(0, 1)
    rgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - .055)
    noise = np.random.default_rng(3).normal(128, 42, a.shape[:2]).clip(0, 255).astype(np.uint8)
    grain = (np.array(Image.fromarray(noise).filter(ImageFilter.GaussianBlur(.6)), float)[..., None] - 128) / 255
    rgb = (rgb + grain * (.018 if glass else .055)).clip(0, 1)
    out = Image.fromarray((np.dstack([rgb, a[..., 0]]) * 255).round().astype(np.uint8), 'RGBA')
    box = out.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox()
    side = max(box[2] - box[0], box[3] - box[1])
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    square = (int(cx - side / 2), int(cy - side / 2), int(cx - side / 2) + side, int(cy - side / 2) + side)
    out.crop(square).resize((px, px), Image.LANCZOS).save(R.OUT / f'knob-{style}-{colour}.webp', quality=90, method=6)
    # where the centre of the top face lands inside the cropped square (0..1)
    per_unit = 384 / 2.4
    fr, fz = FACE[style]
    face_y = 192 - (fz - .3) * np.sin(TILT) * per_unit
    meta = {'x': (192 - square[0]) / side, 'y': (face_y - square[1]) / side, 'r': fr * per_unit / side}
    print(style, colour, meta, flush=True)
    return meta


if __name__ == '__main__':
    meta = {}
    for style in ('cap', 'cone', 'disc'):
        for colour in ('white', 'dark', 'blue'):
            if colour == 'blue' and style == 'disc':
                continue
            meta[style] = render(style, colour)
    (R.OUT / 'meta.json').write_text(json.dumps(meta))
    names = sorted(R.OUT.glob('knob-*.webp'))
    sheet = Image.new('RGB', (276 * 4, 276 * 2), (30, 30, 33))
    for i, f in enumerate(names):
        im = Image.open(f).convert('RGBA')
        sheet.paste(im, (10 + (i % 4) * 276, 10 + (i // 4) * 276), im)
    sheet.save(R.OUT / 'sheet.png')
