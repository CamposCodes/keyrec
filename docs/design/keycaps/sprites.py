"""Render every cap colour, crop to the silhouette and save 192px WebP sprites. Usage: python sprites.py OUT_DIR [samples]"""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from PIL import Image
import render as R

for name in R.CAPS:
    im = R.render(name)
    im = im.crop(im.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox())
    im.resize((192, 192), Image.LANCZOS).save(R.OUT / f'{name}.webp', quality=88, method=6)
    print(name, (R.OUT / f'{name}.webp').stat().st_size, flush=True)
