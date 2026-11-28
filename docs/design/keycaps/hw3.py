"""Final pieces: black knob without skirt, knurled pin with a deeper 'off'. Usage: python hw3.py OUT_DIR [samples]"""
import sys, json, pathlib
import numpy as np
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hw as H
import hw2 as W

parts, (fr, fz) = H.knob('saia')
box = H.render('knob-saia', parts, 1.5, 384, True, 256)
per = 384 / 3.0; side = box[2] - box[0]
m = json.loads((H.R.OUT / 'meta.json').read_text())
m['saia'] = {'x': (192 - box[0]) / side, 'y': (192 - (fz - H.TARGET[2]) * np.sin(H.TILT) * per - box[1]) / side,
             'r': fr * per / side, 'k': float(np.cos(H.TILT))}
(H.R.OUT / 'meta.json').write_text(json.dumps(m))
for c in ('w', 'd'):
    for i, a in enumerate((-58, -36, -14, 10, 32)):   # frame 0 = off, lies well down; 4 = on
        H.render(f'pin-{c}-{i}', W.pin(a, c), W.HALF, W.PX, False, W.OUT_PX)
