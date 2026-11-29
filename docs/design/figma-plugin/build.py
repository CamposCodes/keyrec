"""Build the KEYREC Figma sync plugin (spec v1.4): embeds tokens, sliced keycap sprites and hardware sprites
(PinSwitch pin-{w,d}-{0,4}, crista Knob frames) into code.js. Edit src.js, never code.js.
Usage: python build.py   (run from any folder)"""
import base64, io, json, pathlib, re
from PIL import Image

HERE = pathlib.Path(__file__).parent
DESIGN = HERE.parent
tok = json.loads((DESIGN / 'tokens.json').read_text(encoding='utf8'))

def get(path):
    node = tok
    for p in path.split('.'):
        node = node[p]
    return node

def resolve(v):
    if isinstance(v, str):
        m = re.fullmatch(r'\{(.+)\}', v)
        if m:
            return resolve(get(m.group(1))['$value'])
    return v

def flat(node, prefix=''):
    out = {}
    for k, v in node.items():
        if k.startswith('$'):
            continue
        if isinstance(v, dict) and '$value' in v:
            out[prefix + k] = resolve(v['$value'])
        elif isinstance(v, dict):
            out.update(flat(v, prefix + k + '/'))
    return out

data = {
    'light': flat(tok['theme']['light']),
    'dark': flat(tok['theme']['dark']),
    'primitive': flat(tok['primitive']),
    'space': {k: v['value'] for k, v in flat(tok['space']).items() if isinstance(v, dict)},
    'radius': {k: v['value'] for k, v in flat(tok['radius']).items() if isinstance(v, dict)},
    'size': {k: v['value'] for k, v in flat(tok['size']).items() if isinstance(v, dict)},
    'hardware': flat(tok['hardware']),
    'type': {k: {**v, 'fontFamily': resolve(v['fontFamily'])} for k, v in flat(tok['typography']).items()},
}

# Keycap sprites: 192px, CSS border-image slice 56 -> left / middle / right PNG slices.
sprites = {}
for name in ['white', 'dark', 'red', 'blue', 'orange', 'green', 'amber']:
    im = Image.open(DESIGN / 'keycaps' / f'{name}.webp').convert('RGBA')
    parts = {'l': im.crop((0, 0, 56, 192)), 'm': im.crop((56, 0, 136, 192)), 'r': im.crop((136, 0, 192, 192))}
    sprites[name] = {}
    for k, p in parts.items():
        buf = io.BytesIO(); p.save(buf, 'PNG', optimize=True)
        sprites[name][k] = base64.b64encode(buf.getvalue()).decode()

# Hardware sprites (PNG, because figma.createImage does not take WebP): pin on/off per theme, crista knob frames.
# Knob frame i = angle -150 + 10*i. Detents: 3 values (140 deg) -> -70,0,70 = frames 8,15,22;
# 4 values (200 deg) -> -100,-33,33,100 = frames 5,12,18,25 (nearest frame to the 10 deg grid).
HW = {}
def png64(path):
    im = Image.open(path).convert('RGBA')
    buf = io.BytesIO(); im.save(buf, 'PNG', optimize=True)
    return base64.b64encode(buf.getvalue()).decode()
for t in ['w', 'd']:
    for f in [0, 4]:
        HW[f'pin-{t}-{f}'] = png64(DESIGN / 'keycaps' / 'hw' / f'pin-{t}-{f}.webp')
for f in [5, 8, 12, 15, 18, 22, 25]:
    HW[f'nk-crista-{f}'] = png64(DESIGN / 'keycaps' / 'hw' / f'nk-crista-{f}.webp')

src = (HERE / 'src.js').read_text(encoding='utf8')
code = ('const TOKENS = ' + json.dumps(data) + ';\nconst SPRITES = ' + json.dumps(sprites) + ';\nconst HW_SPRITES = ' + json.dumps(HW) + ';\n' + src)
(HERE / 'code.js').write_text(code, encoding='utf8')
print('code.js', len(code) // 1024, 'KB')
