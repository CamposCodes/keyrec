"""Slice a tall screenshot into side-by-side columns for review.  usage: sheet.py name theme [col_h]"""
import pathlib
import sys

from PIL import Image

OUT = pathlib.Path(__file__).resolve().parent.parent / 'out'
name, theme = sys.argv[1], sys.argv[2]
col = int(sys.argv[3]) if len(sys.argv) > 3 else 1300
im = Image.open(OUT / f'{name}-{theme}.png').convert('RGB')
n = (im.height + col - 1) // col
sheet = Image.new('RGB', (700 * n + 16 * (n - 1), min(col, im.height)), (255, 0, 255))
for i in range(n):
    sheet.paste(im.crop((0, i * col, 700, min(im.height, (i + 1) * col))), (i * 716, 0))
sheet.save(OUT / f'sheet-{name}-{theme}.png')
print(sheet.size, n)
