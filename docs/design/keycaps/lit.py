"""Lit variants of the red REC cap. Usage: python lit.py OUT_DIR KEYCAPS_DIR [samples]"""
import sys, pathlib

OUT = sys.argv[1]
KC = sys.argv[2]
SPP = int(sys.argv[3]) if len(sys.argv) > 3 else 96
sys.path.insert(0, KC)
sys.argv = ['render', OUT, str(SPP)]
import numpy as np
from PIL import Image, ImageFilter
import render as R
mi, T = R.mi, R.T

solid, glass = R.meshes(1.0)
RED = R.hexlin('f0100a')


def scene(kind):
    s = {'type': 'scene',
         'integrator': {'type': 'volpath' if kind != 'plastic' else 'path', 'max_depth': 14, 'hide_emitters': False},
         'sensor': {'type': 'orthographic',
                    'to_world': T().look_at(origin=[0, -1.55, 8], target=[0, 0, .3], up=[0, 1, 0]) @ T().scale([1.08, 1.08, 1]),
                    'sampler': {'type': 'independent', 'sample_count': SPP * (1 if kind == 'plastic' else 3)},
                    'film': {'type': 'hdrfilm', 'width': 384, 'height': 384, 'pixel_format': 'rgba', 'rfilter': {'type': 'gaussian'}}},
         'key': R.light([-4.2, 2.8, 3.4], 1.8, [6, 6, 6.3]),
         'rim': R.light([4.8, .8, 1.5], .5, [7, 7.4, 8]),
         'fill': R.light([1.2, -7.5, 2.2], 2.6, [.5, .5, .55])}
    if kind == 'plastic':  # the whole moulded cap emits
        s['cap'] = {'type': 'ply', 'filename': solid,
                    'bsdf': {'type': 'roughplastic', 'alpha': .3, 'diffuse_reflectance': R.rgb_(RED)},
                    'emitter': {'type': 'area', 'radiance': R.rgb_([.52, .006, .004])}}
        return s
    frosted = kind == 'ember'
    s['cap'] = {'type': 'ply', 'filename': glass,
                'bsdf': {'type': 'roughdielectric', 'alpha': .45 if frosted else .08, 'int_ior': 1.46},
                'interior': {'type': 'homogeneous', 'albedo': R.rgb_([0, 0, 0]), 'sigma_t': R.rgb_([.03, .94, .98]), 'scale': 1.7}}
    for i, part in enumerate(R.stem()):
        s[f'stem{i}'] = {**part, 'bsdf': {'type': 'roughplastic', 'alpha': .2, 'diffuse_reflectance': R.rgb_([.5, .03, .02])}}
    if frosted:  # one concentrated source in the middle
        s['led'] = {'type': 'sphere', 'center': [0, .1, .24], 'radius': .34,
                    'emitter': {'type': 'area', 'radiance': R.rgb_([20, 1.1, .45])}}
        s['plate'] = {'type': 'rectangle', 'to_world': T().translate([0, 0, -.05]) @ T().scale([.8, .8, 1]),
                      'bsdf': {'type': 'diffuse', 'reflectance': R.rgb_([.8, .1, .05])}}
    else:  # a lit floor under the whole cap
        s['plate'] = {'type': 'rectangle', 'to_world': T().translate([0, 0, -.04]) @ T().scale([.82, .82, 1]),
                      'emitter': {'type': 'area', 'radiance': R.rgb_([1.7, .02, .012])}}
    return s


for kind in ('resin', 'plastic', 'ember'):
    img = np.array(mi.render(mi.load_dict(scene(kind)), seed=5))
    rgb, a = img[..., :3], img[..., 3:].clip(0, 1)
    rgb = (rgb / np.maximum(a, 1e-4)).clip(0) * 1.05
    rgb = (rgb * (2.51 * rgb + .03)) / (rgb * (2.43 * rgb + .59) + .14)
    rgb = rgb.clip(0, 1)
    rgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - .055)
    out = Image.fromarray((np.dstack([rgb, a[..., 0]]) * 255).round().astype(np.uint8), 'RGBA')
    if kind != 'plastic':
        alpha = out.getchannel('A')
        out = out.convert('RGB').filter(ImageFilter.MedianFilter(3)).convert('RGBA')
        out.putalpha(alpha)
    out = out.crop(out.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox()).resize((192, 192), Image.LANCZOS)
    out.save(pathlib.Path(OUT).resolve() / f'lit-{kind}.webp', quality=90, method=6)
    out.save(pathlib.Path(OUT).resolve() / f'lit-{kind}.png')
    print(kind, 'ok', flush=True)

sheet = Image.new('RGB', (880, 240), (0, 0, 0))
d = pathlib.Path(OUT).resolve()
for i, p in enumerate([pathlib.Path(KC) / 'red.webp', d / 'lit-resin.png', d / 'lit-plastic.png', d / 'lit-ember.png']):
    im = Image.open(p).convert('RGBA')
    sheet.paste(im, (24 + i * 216, 24), im)
sheet.save(d / 'lit-sheet.png')
