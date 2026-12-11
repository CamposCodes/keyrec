#!/usr/bin/env python3
"""Fonte vetorial dos ícones do KEYREC: o ícone do app e o ícone da bandeja (MARCA.md §3 e §4).

    python docs/design/icones/icones.py

Escreve os SVGs em docs/design/icones/svg/. Eles são a fonte de verdade dos ícones; os PNG, ICO e
ICNS do build saem deles por dois scripts que só rasterizam (rodam com o Electron do projeto):

    node_modules/electron/dist/electron build/icons/generate-icons.cjs     ícone do app e do instalador
    node_modules/electron/dist/electron build/tray/generate-tray-icons.cjs ícone da bandeja

Ícone do app: tecla c vermelha SEM LED sobre Night Board (#151517, canto de 22,5%), tecla em 66% do
quadro, legenda em 30% da tecla (a regra do AppIcon em gerador-fluxos/marca.py). Há duas fontes:
  app-icon.svg         mestre de 1024, usado de 96 px para cima, e o c da Sora 400 em curvas.
  app-icon-medium.svg  o mestre em tamanho óptico médio (40, 48 e 64 px): legenda 1,6x, Sora 600.
  app-icon-NN.svg      16, 20, 24 e 32 px, desenhados no grid de pixels: a tecla cresce para 75%
                       do quadro, as bordas caem em pixel inteiro e o c vira um arco com traço
                       mais grosso, para não virar mancha.

A tecla é a mesma keycap realista do sprite path-traced (keycaps/render.py, red.webp), redesenhada em
vetor por keycap(): parede esquerda acesa pela luz principal, direita na sombra, frente escura com a
luz vazando da esquerda, tampo côncavo (dobras em X), lábio arredondado e, no mestre, granulado de
PBT. O detalhe diminui com o tamanho (full, mid, pixel), mas a luz e o material são os mesmos.

Ícone da bandeja: tecla c com quatro estados (closed, open, recording, transcribing), um SVG por
estado e por escala do Windows: 16 (100%), 20 (125%), 24 (150%) e 32 px (200%). Cada tamanho tem a
própria geometria no grid de pixels; não é o 16 ampliado. Os quadros da animação (LED apagado, arco
girado) saem destes SVGs pelos ids led, led-halo e arc.

Só a biblioteca padrão. As cores vêm do sprite red e dos tokens (bandeja: #F0453A / #9E1A13).
"""

from math import cos, radians, sin
from pathlib import Path

OUT = Path(__file__).resolve().parent / 'svg'

# O c da Sora (wght 400, 1000 unidades por em), de src/renderer/assets/fonts/sora-latin-wght-normal.woff2
# via fontTools (instancer wght=400, SVGPathPen). Caixa: x 52..568, y -18..552 (y para cima).
SORA_C = ('M321 -18Q252 -18 201.5 6.0Q151 30 118.0 70.5Q85 111 68.5 160.0Q52 209 52 258V276Q52 327 68.5 376.0'
          'Q85 425 118.5 464.5Q152 504 202.0 528.0Q252 552 319 552Q386 552 439.5 527.0Q493 502 525.5 456.5'
          'Q558 411 562 349H470Q463 399 424.0 432.5Q385 466 319 466Q262 466 224.0 440.0Q186 414 167.0 369.0'
          'Q148 324 148 267Q148 212 167.0 166.5Q186 121 224.5 94.5Q263 68 321 68Q366 68 399.0 84.0Q432 100 452.0 127.0'
          'Q472 154 476 188H568Q565 125 531.5 79.0Q498 33 443.5 7.5Q389 -18 321 -18Z')
SORA_C_BOX = (52, -18, 568, 552)
# O mesmo c em wght 600, para o tamanho óptico médio (40 a 64 px), onde o traço da 400 fica fino demais.
SORA_C_600 = ('M319.5 -19Q249 -19 197.25 4.75Q145.5 28.5 111.25 68.75Q77 109 60.0 159.0Q43 209 43 261V280'
              'Q43 334.5 60.5 385.0Q78 435.5 112.75 475.25Q147.5 515 199.0 538.5Q250.5 562 318.5 562Q390 562 445.75 534.5'
              'Q501.5 507 535.0 458.0Q568.5 409 572.5 344H437.5Q432.5 385.5 402.25 413.75Q372 442 318.5 442'
              'Q272.5 442 242.25 420.0Q212 398 197.0 359.5Q182 321 182 270.5Q182 222.5 196.25 183.75Q210.5 145 241.0 123.0'
              'Q271.5 101 319.5 101Q356 101 382.0 114.0Q408 127 423.5 149.75Q439 172.5 442.5 202H577.5'
              'Q574 135.5 539.5 86.0Q505 36.5 448.25 8.75Q391.5 -19 319.5 -19Z')
SORA_C_600_BOX = (43, -19, 577.5, 562)

NIGHT_BOARD = '#151517'

# Paletas da tecla realista, medidas no sprite path-traced (keycaps/render.py, red.webp): luz principal
# no alto à esquerda, luz de recorte à direita, tampo côncavo, PBT fosco. a/b = início/fim do gradiente.
RED_SPRITE = dict(
    face_a='#D02E2A', face_b='#DA524F',          # tampo: mais escuro no alto-esquerda, claro embaixo-direita
    top_a='#E65450', top_b='#D53531',            # parede de cima, fina e acesa
    left_a='#E2322C', left_b='#C8211C', left_edge='#9E0A08',
    right_a='#8A1412', right_b='#740807',
    front_lit='#A8170F', front_mid='#6A0606', front_dark='#540402',
)
# A bandeja usa o vermelho dos tokens (#F0453A / #9E1A13), mais claro, com a mesma luz.
RED_TRAY = dict(
    face_a='#E83F34', face_b='#F46A60',
    top_a='#F57067', top_b='#E8463C',
    left_a='#E33B31', left_b='#CC2A21', left_edge='#A8150F',
    right_a='#9C1A13', right_b='#86100C',
    front_lit='#B01D15', front_mid='#7E0F0A', front_dark='#6A0906',
)
WHITE_TRAY = dict(
    face_a='#E9E8E4', face_b='#FBFAF8',
    top_a='#FFFFFF', top_b='#F1F0EC',
    left_a='#E6E4DF', left_b='#D5D3CD', left_edge='#B4B2AB',
    right_a='#ACAAA3', right_b='#9A9891',
    front_lit='#BCBAB3', front_mid='#97958E', front_dark='#85837C',
)


def fmt(v):
    return f'{v:.3f}'.rstrip('0').rstrip('.')


def svg(size, view, body, defs=''):
    d = f'<defs>{defs}</defs>' if defs else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" '
            f'viewBox="0 0 {view} {view}">{d}{body}</svg>\n')


def rrect(x0, y0, x1, y1, r, extra=''):
    return (f'<rect x="{fmt(x0)}" y="{fmt(y0)}" width="{fmt(x1 - x0)}" height="{fmt(y1 - y0)}" '
            f'rx="{fmt(r)}"{extra}/>')


def poly(pts, extra=''):
    return '<path d="M' + 'L'.join(f'{fmt(x)} {fmt(y)}' for x, y in pts) + f'Z"{extra}/>'


def lin(gid, x1, y1, x2, y2, stops):
    """Gradiente linear em coordenadas do viewBox; stops = [(offset, cor, opacidade)]."""
    st = ''.join(f'<stop offset="{fmt(o)}" stop-color="{c}"' + (f' stop-opacity="{fmt(a)}"' if a != 1 else '') + '/>'
                 for o, c, a in stops)
    return (f'<linearGradient id="{gid}" gradientUnits="userSpaceOnUse" x1="{fmt(x1)}" y1="{fmt(y1)}" '
            f'x2="{fmt(x2)}" y2="{fmt(y2)}">{st}</linearGradient>')


def c_arc(cx, cy, r, open_deg=42):
    """O c como arco aberto à direita, das pontas a +-open_deg da horizontal (sentido anti-horário)."""
    a = radians(open_deg)
    x0, y0 = cx + r * cos(a), cy - r * sin(a)
    x1, y1 = cx + r * cos(a), cy + r * sin(a)
    return f'M{fmt(x0)} {fmt(y0)}A{fmt(r)} {fmt(r)} 0 1 0 {fmt(x1)} {fmt(y1)}'


def sora_c(cx, cy, height, bold=False):
    """O c da Sora centrado em (cx, cy), com a altura dada (em unidades do viewBox)."""
    x0, y0, x1, y1 = SORA_C_600_BOX if bold else SORA_C_BOX
    s = height / (y1 - y0)
    tx = cx - (x0 + x1) / 2 * s
    ty = cy + (y0 + y1) / 2 * s
    return f'<path transform="translate({fmt(tx)} {fmt(ty)}) scale({fmt(s)} {fmt(-s)})" d="{SORA_C_600 if bold else SORA_C}"/>'


def keycap(uid, body, face, pal, lod):
    """A tecla realista, vista de frente e um pouco de cima, como o sprite path-traced.

    body, face: (x0, y0, x1, y1, raio) do corpo e do tampo. lod (nível de detalhe):
      'full'   mestre: emendas suaves entre as paredes, dobras do côncavo, lábio, granulado de PBT
      'mid'    40 a 64 px: dobras e lábio, sem granulado
      'pixel'  16 a 32 px e bandeja: gradientes das paredes, côncavo e brilho do lábio; bordas no pixel
    Devolve (defs, svg)."""
    bx0, by0, bx1, by1, br = body
    fx0, fy0, fx1, fy1, fr = face
    w = bx1 - bx0
    m = w * .08  # as paredes passam do corpo, para o desfoque das emendas não clarear a borda
    soft = lod in ('full', 'mid')
    d = [f'<clipPath id="{uid}-body">{rrect(bx0, by0, bx1, by1, br)}</clipPath>',
         f'<clipPath id="{uid}-face">{rrect(fx0, fy0, fx1, fy1, fr)}</clipPath>',
         lin(f'{uid}-top', 0, by0, 0, fy0, [(0, pal['top_a'], 1), (1, pal['top_b'], 1)]),
         lin(f'{uid}-left', 0, fy0, 0, by1, [(0, pal['left_a'], 1), (1, pal['left_b'], 1)]),
         lin(f'{uid}-ledge', bx0, 0, fx0, 0, [(0, pal['left_edge'], .9), (.45, pal['left_edge'], 0)]),
         lin(f'{uid}-right', 0, by0, 0, by1, [(0, pal['right_a'], 1), (1, pal['right_b'], 1)]),
         lin(f'{uid}-front', bx0, 0, bx1, 0, [(0, pal['front_lit'], 1), (.38, pal['front_mid'], 1), (1, pal['front_dark'], 1)]),
         # sob o lábio a parede da frente pega um pouco de luz; embaixo, a sombra de contato
         lin(f'{uid}-fshade', 0, fy1, 0, by1, [(0, '#FFFFFF', .10), (.35, '#FFFFFF', 0), (.8, '#000000', 0), (1, '#000000', .25)]),
         lin(f'{uid}-dish', fx0, fy0, fx1, fy1, [(0, pal['face_a'], 1), (1, pal['face_b'], 1)]),
         lin(f'{uid}-lhi', fx0, fy0, (fx0 + fx1) / 2, (fy0 + fy1) / 2, [(0, '#FFFFFF', .5), (.55, '#FFFFFF', 0)]),
         lin(f'{uid}-llo', (fx0 + fx1) / 2, (fy0 + fy1) / 2, fx1, fy1, [(.35, '#000000', 0), (1, '#000000', .28)])]
    if soft:
        d.append(f'<filter id="{uid}-seam" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" '
                 f'x="{fmt(bx0 - m)}" y="{fmt(by0 - m)}" width="{fmt(w + 2 * m)}" height="{fmt(by1 - by0 + 2 * m)}">'
                 f'<feGaussianBlur stdDeviation="{fmt(w * .012)}"/></filter>')
        d.append(f'<filter id="{uid}-fold" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" '
                 f'x="{fmt(fx0)}" y="{fmt(fy0)}" width="{fmt(fx1 - fx0)}" height="{fmt(fy1 - fy0)}">'
                 f'<feGaussianBlur stdDeviation="{fmt(w * .006)}"/></filter>')
    if lod == 'full':
        d.append(f'<filter id="{uid}-grain" x="0" y="0" width="100%" height="100%">'
                 '<feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="3"/>'
                 '<feColorMatrix type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1"/>'
                 '<feComposite in2="SourceAlpha" operator="in"/></filter>')
    walls = (poly([(bx0 - m, by0 - m), (bx1 + m, by0 - m), (fx1, fy0), (fx0, fy0)], f' fill="url(#{uid}-top)"')
             + poly([(bx0 - m, by0 - m), (fx0, fy0), (fx0, fy1), (bx0 - m, by1 + m)], f' fill="url(#{uid}-left)"')
             + poly([(bx1 + m, by0 - m), (bx1 + m, by1 + m), (fx1, fy1), (fx1, fy0)], f' fill="url(#{uid}-right)"')
             + poly([(bx0 - m, by1 + m), (fx0, fy1), (fx1, fy1), (bx1 + m, by1 + m)], f' fill="url(#{uid}-front)"'))
    walls += (poly([(bx0 - m, by0), (fx0, fy0), (fx0, fy1), (bx0 - m, by1)], f' fill="url(#{uid}-ledge)"')
              + poly([(bx0 - m, by1 + m), (fx0, fy1), (fx1, fy1), (bx1 + m, by1 + m)], f' fill="url(#{uid}-fshade)"'))
    if soft:
        walls = f'<g filter="url(#{uid}-seam)">{walls}</g>'
    out = (f'<g clip-path="url(#{uid}-body)">'
           + rrect(bx0, by0, bx1, by1, br, f' fill="{pal["front_mid"]}"')
           + walls
           + '</g>')
    # tampo côncavo
    cx, cy = (fx0 + fx1) / 2, (fy0 + fy1) / 2 + (fy1 - fy0) * .08
    out += rrect(fx0, fy0, fx1, fy1, fr, f' fill="url(#{uid}-dish)"')
    if soft:
        # as quatro dobras do côncavo, do centro para os lados: esquerda na sombra, direita e baixo na luz
        folds = (poly([(fx0, fy0), (cx, cy), (fx0, fy1)], ' fill="#000000" fill-opacity=".07"')
                 + poly([(fx1, fy0), (cx, cy), (fx1, fy1)], ' fill="#FFFFFF" fill-opacity=".06"')
                 + poly([(fx0, fy1), (cx, cy), (fx1, fy1)], ' fill="#FFFFFF" fill-opacity=".05"'))
        out += f'<g clip-path="url(#{uid}-face)"><g filter="url(#{uid}-fold)">{folds}</g></g>'
    # lábio arredondado: brilho no alto-esquerda, sombra embaixo-direita
    lw = max(w * .016, .9) if soft else max(w * .045, .75)
    inset = lw / 2
    lip = lambda g, op: rrect(fx0 + inset, fy0 + inset, fx1 - inset, fy1 - inset, max(fr - inset, 0),
                              f' fill="none" stroke="url(#{uid}-{g})" stroke-width="{fmt(lw)}" stroke-opacity="{op}"')
    out += lip('lhi', '1' if soft else '.6') + lip('llo', '1' if soft else '.7')
    if lod == 'full':
        out += (f'<g clip-path="url(#{uid}-body)" style="mix-blend-mode:overlay" opacity=".16">'
                + rrect(bx0, by0, bx1, by1, br, f' fill="#000000" filter="url(#{uid}-grain)"') + '</g>')
    return ''.join(d), out


# ------------------------------------------------------------------------------------- ícone do app

def app_master(legend=1.0, bold=False):
    """legend: multiplica a legenda (1 = 30% da tecla); o tamanho óptico médio usa 1,6 e a Sora 600."""
    v = 1024
    cap = 676  # 66% do quadro
    k0 = (v - cap) / 2
    k1 = k0 + cap
    lift = -18  # a tecla sobe um pouco: o tampo, não o corpo, fica no centro óptico do quadro
    # Tampo do sprite: x 12,5%..84%, y 5%..70% da tecla (o lado direito e a frente ficam na sombra).
    body = (k0, k0 + lift, k1, k1 + lift, .10 * cap)
    face = (k0 + .125 * cap, k0 + .05 * cap + lift, k0 + .84 * cap, k0 + .70 * cap + lift, .11 * cap)
    lod = 'mid' if bold else 'full'
    kdefs, key = keycap('k', body, face, RED_SPRITE, lod)
    defs = (kdefs
            + '<radialGradient id="glow" cx=".5" cy=".5" r=".5">'
              '<stop offset="0" stop-color="#E0302A" stop-opacity=".42"/>'
              '<stop offset="1" stop-color="#E0302A" stop-opacity="0"/></radialGradient>'
            + '<filter id="drop" x="-20%" y="-20%" width="140%" height="150%">'
              '<feGaussianBlur stdDeviation="22"/></filter>'
            + '<filter id="ink" x="-20%" y="-20%" width="140%" height="140%">'
              '<feDropShadow dx="0" dy="3" stdDeviation="2" flood-color="#5A0000" flood-opacity=".35"/></filter>')
    cx = (face[0] + face[2]) / 2
    cy = (face[1] + face[3]) / 2
    legend_h = legend * .3 * cap * (570 / 1000)  # corpo de fonte = 30% da tecla; o c da Sora tem 0,57 em de altura
    out = (rrect(0, 0, v, v, .225 * v, f' fill="{NIGHT_BOARD}"')
           + rrect(1.5, 1.5, v - 1.5, v - 1.5, .225 * v - 1.5,
                   ' fill="none" stroke="#FFFFFF" stroke-opacity=".12" stroke-width="3"')
           + '<ellipse cx="512" cy="520" rx="420" ry="420" fill="url(#glow)"/>'
           + rrect(k0 + 10, k0 + 40 + lift, k1 - 10, k1 + 36 + lift, .10 * cap,
                   ' fill="#000000" fill-opacity=".6" filter="url(#drop)"')
           + key
           + f'<g fill="#FFFFFF" filter="url(#ink)">{sora_c(cx, cy, legend_h, bold)}</g>')
    return svg(1024, v, out, defs)


# Grid de pixels do ícone do app em tamanho pequeno. Unidades = pixels do tamanho final.
#   key: corpo da tecla (x0, y0, x1, y1, raio); face: tampo; c: (cx, cy, r, traço)
APP_SMALL = {
    16: dict(plate_r=3.5, key=(2, 2, 14, 14, 2), face=(3, 2.5, 13, 11, 1.5), c=(8, 6.75, 2.5, 1.25)),
    20: dict(plate_r=4.5, key=(2.5, 2.5, 17.5, 17.5, 2.5), face=(4, 3, 16, 13.5, 2), c=(10, 8.25, 3, 1.5)),
    24: dict(plate_r=5.5, key=(3, 3, 21, 21, 3), face=(4.5, 3.5, 19.5, 16, 2.5), c=(12, 9.75, 3.25, 1.6)),
    32: dict(plate_r=7, key=(4, 4, 28, 28, 4), face=(6, 4.75, 26, 21, 3), c=(16, 12.875, 4, 2)),
}


def app_small(size):
    p = APP_SMALL[size]
    kdefs, key = keycap(f'k{size}', p['key'], p['face'], RED_SPRITE, 'pixel')
    cx, cy, r, w = p['c']
    kx0, ky0, kx1, ky1, kr = p['key']
    out = (rrect(0, 0, size, size, p['plate_r'], f' fill="{NIGHT_BOARD}"')
           + rrect(.25, .25, size - .25, size - .25, p['plate_r'] - .25,
                   ' fill="none" stroke="#FFFFFF" stroke-opacity=".14" stroke-width=".5"')
           # sombra de contato da tecla na placa
           + rrect(kx0 + .5, ky0 + 1, kx1 - .5, ky1 + .75, kr, ' fill="#000000" fill-opacity=".55"')
           + key
           + f'<path d="{c_arc(cx, cy, r)}" fill="none" stroke="#FFFFFF" stroke-width="{fmt(w)}"/>')
    return svg(size, size, out, kdefs)


# ---------------------------------------------------------------------------- ícone da bandeja

# Por escala: corpo, tampo, c (cx, cy, r, traço), LED (cx, cy, núcleo, halo), arco (cx, cy, r, traço, disco).
TRAY = {
    16: dict(body=(1, 1, 15, 15, 3), face=(2, 1.5, 14, 11.5, 2.25),
             c=(7.5, 6.5, 2.75, 1.5), led=(12, 3.5, 1.25, 2.25), arc=(11.75, 4.25, 1.75, 1.5, 3.25)),
    20: dict(body=(1, 1, 19, 19, 3.5), face=(2, 1.5, 18, 14.5, 2.75),
             c=(9.5, 8, 3.5, 1.75), led=(15, 4.5, 1.5, 2.75), arc=(14.75, 5.25, 2.25, 1.75, 4)),
    24: dict(body=(1.5, 1.5, 22.5, 22.5, 4.5), face=(3, 2, 21, 17, 3.25),
             c=(11.5, 9.5, 4, 2), led=(18, 5.5, 1.75, 3.25), arc=(17.75, 6.25, 2.5, 2, 4.75)),
    32: dict(body=(2, 2, 30, 30, 6), face=(4, 3, 28, 23, 4.5),
             c=(15, 13, 5.5, 2.5), led=(24, 7, 2.25, 4.25), arc=(23.5, 8, 3.25, 2.5, 6.25)),
}


def tray(state, size):
    p = TRAY[size]
    white = state == 'closed'
    kdefs, key = keycap(f't{size}', p['body'], p['face'], WHITE_TRAY if white else RED_TRAY, 'pixel')
    bx0, by0, bx1, by1, br = p['body']
    out = key
    if white:
        # Contorno de 1 px por dentro do corpo: a tecla branca não some na barra de tarefas clara.
        out += rrect(bx0 + .5, by0 + .5, bx1 - .5, by1 - .5, br - .5,
                     ' fill="none" stroke="#000000" stroke-opacity=".38" stroke-width="1"')
    cx, cy, r, w = p['c']
    ink = '#3A3A3E' if white else '#FFFFFF'
    out += f'<path d="{c_arc(cx, cy, r)}" fill="none" stroke="{ink}" stroke-width="{fmt(w)}"/>'
    if state == 'recording':
        lx, ly, core, halo = p['led']
        out += (f'<circle id="led-halo" cx="{fmt(lx)}" cy="{fmt(ly)}" r="{fmt(halo)}" fill="#FFB3AB" opacity=".6"/>'
                f'<circle id="led" cx="{fmt(lx)}" cy="{fmt(ly)}" r="{fmt(core)}" fill="#FFFFFF"/>')
    elif state == 'transcribing':
        ax, ay, ar, aw, disc = p['arc']
        # Disco vinho e um arco de 3/4 de volta (a abertura é o que lê como loading em tamanho pequeno).
        out += (f'<circle cx="{fmt(ax)}" cy="{fmt(ay)}" r="{fmt(disc)}" fill="#7A100B"/>'
                f'<path id="arc" data-cx="{fmt(ax)}" data-cy="{fmt(ay)}" '
                f'd="M{fmt(ax)} {fmt(ay - ar)}A{fmt(ar)} {fmt(ar)} 0 1 1 {fmt(ax - ar)} {fmt(ay)}" '
                f'fill="none" stroke="#FFFFFF" stroke-width="{fmt(aw)}" stroke-linecap="round"/>')
    return svg(size, size, out, kdefs)


def main():
    OUT.mkdir(exist_ok=True)
    files = {'app-icon.svg': app_master(), 'app-icon-medium.svg': app_master(legend=1.6, bold=True)}
    for n in APP_SMALL:
        files[f'app-icon-{n}.svg'] = app_small(n)
    for state in ('closed', 'open', 'recording', 'transcribing'):
        for n in TRAY:
            files[f'tray-{state}-{n}.svg'] = tray(state, n)
    for name, text in files.items():
        (OUT / name).write_text(text, encoding='utf-8', newline='\n')
        print('svg', name)


if __name__ == '__main__':
    main()
