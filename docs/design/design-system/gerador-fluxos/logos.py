"""Gera project/assets/Logos/ a partir das regras de docs/design/MARCA.md.

- tray-closed.svg, tray-open.svg, tray-recording.svg, tray-transcribing.svg (o ícone da bandeja em 16 px,
  animado, a partir de docs/design/icones/svg)
- wordmark-{light,dark}.png (completo, com tagline) e wordmark-compact-{light,dark}.png (ambos sem LED: repouso)
- app-icon-{1024,512,256,128,64,32,16}.png (c vermelho SEM LED sobre Night Board): cópias dos PNG que o build
  gera em build/icons (build/icons/generate-icons.cjs), para o design system mostrar os mesmos pixels do app
Wordmarks: PNG com fundo transparente, renderizados no Edge headless com a mesma marcação das telas.
"""
import pathlib
import re
import shutil

import render
from screens import tray_svg, wordmark

LOGOS = pathlib.Path(__file__).resolve().parent.parent / 'project' / 'assets' / 'Logos'
BUILD_ICONS = pathlib.Path(__file__).resolve().parents[4] / 'build' / 'icons'
OUT = pathlib.Path(__file__).resolve().parent.parent / 'out-marca'
FONTS = ('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;500;600'
         '&family=DM+Mono:wght@300;400;500&display=swap">')


def shot(name, html, theme, w, h):
    page = render.page(theme, f'<style>html,body{{margin:0;background:transparent!important}}</style>{FONTS}{html}')
    src = OUT / f'logo-{name}.html'
    src.write_text(page, encoding='utf-8')
    png = LOGOS / f'{name}.png'
    render.edge([f'--window-size={w},{h}', '--default-background-color=00000000', f'--screenshot={png}', src.as_uri()],
                OUT / '_edge-profile')
    print(name, png.stat().st_size, 'bytes')


def main():
    OUT.mkdir(exist_ok=True)
    for k in ('closed', 'open', 'recording', 'transcribing'):
        svg = tray_svg(k).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ', 1)
        svg = svg.replace('var(--surface-raised)', '#FFFFFF').replace('var(--text-primary)', '#1C1C1E')
        svg = re.sub(r' style="flex:none"', '', svg)
        (LOGOS / f'tray-{k}.svg').write_text(svg, encoding='utf-8', newline='\n')
    pad = '<div style="padding:12px;display:inline-block">{}</div>'
    for th in ('light', 'dark'):
        shot(f'wordmark-{th}', pad.format(wordmark(tag=True)), th, 260, 100)
        shot(f'wordmark-compact-{th}', pad.format(wordmark()), th, 170, 46)
    # brand caps: no keycap-edge contour (the light-theme outline of the app's caps, v1.6.15, is not part of the mark)
    big = ''.join(f'<span class="kc{" red" if c == "c" else ""}" style="--h:200px;font-size:60px;font-weight:300;--kc-edge:transparent"><span>{c}</span></span>' for c in 'keyrec')
    for th in ('light', 'dark'):
        shot(f'wordmark-caps-{th}', f'<div style="display:flex;gap:16px;padding:8px">{big}</div>', th, 1312, 228)
    for px in (1024, 512, 256, 128, 64, 32, 16):
        src = BUILD_ICONS / ('icon.png' if px == 1024 else f'linux/{px}x{px}.png')
        shutil.copyfile(src, LOGOS / f'app-icon-{px}.png')
        print(f'app-icon-{px}', 'copiado de', src.relative_to(BUILD_ICONS.parent.parent))


if __name__ == '__main__':
    main()
