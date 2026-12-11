"""Aplica as decisões de docs/design/MARCA.md aos cartões de marca e às telas antigas do design system.

- Wordmark: só o c colorido; sem LED em repouso, LED piscando só gravando; completo (com tagline) e compacto (20 px).
- TrayIcon: tecla c nos quatro estados (fechado, aberto, gravando, transcrevendo).
- AppIcon: c vermelho SEM LED sobre Night Board, do SVG de docs/design/icones.
- PopupIdle, ScreenPermissions, ScreenProcessing e Cover: troca o wordmark antigo (R azul) pelo novo.
Idempotente.
"""
import pathlib
import re

from screens import icone_svg, tray_svg, wordmark

C = pathlib.Path(__file__).resolve().parent.parent / 'project' / 'components'
KC_JS = ("<script>document.querySelectorAll('.kc').forEach(b=>b.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter')b.classList.add('is-pressed')}));"
         "document.querySelectorAll('.kc').forEach(b=>b.addEventListener('keyup',()=>b.classList.remove('is-pressed')))</script>")


def write(name, marker, body, readme):
    d = C / name
    d.mkdir(exist_ok=True)
    (d / 'preview.html').write_text(f'<!-- @dsCard {marker} -->\n{body}\n{KC_JS}', encoding='utf-8', newline='\n')
    (d / 'README.md').write_text(readme.strip() + '\n', encoding='utf-8', newline='\n')


lab = lambda t: f'<span class="kr-label">{t}</span>'
col = lambda inner, t: f'<div style="display:flex;flex-direction:column;align-items:flex-start;gap:8px">{inner}{lab(t)}</div>'

# ---------------------------------------------------------------- Wordmark
write('Wordmark', 'group="Brand" height=200', (
    '<div class="kr-stage" style="gap:24px">'
    + col(wordmark(tag=True), 'completo · repouso, sem LED (materiais)')
    + '<div class="kr-row" style="gap:32px;align-items:flex-start">'
    + col(wordmark(), 'compacto · repouso e app aberto, sem LED')
    + col(wordmark(led='blink'), 'compacto · gravando, LED piscando')
    + '</div></div>'), """
# Wordmark

Six keycaps spelling K E Y R E C. Only the **c** is colored (red, and it only has an LED while recording); K, E, Y, R and E are neutral caps. The blue-glass R is no longer part of the mark. Source of the rule: `docs/design/MARCA.md`.

| Form | Where | Caps |
|---|---|---|
| full, with the tagline "Transcription & Recording" | opening film, marketing and brand material; never an app screen (2026-12-06) | sm 32 px, gap 4 |
| compact, no tagline | the header of every app screen, left-aligned: Idle, Permissions, first-run model, Processing, About | 20 px, gap 3, legend 8 px |

LED of the c: it exists **only while something is being recorded**. At rest, with the app open or closed, the c is red **without an LED**. While recording it **blinks** (`duration-pulse`, 1600 ms); reduced motion keeps it lit and steady. The tray icon follows the same rule (TrayIcon).

Never recolor the caps, never set it as flat text, never use more than one per screen. It does not count toward the 4-caps-per-screen limit, which counts action caps only. Markup: `wordmark(tag, led)` with `led='off'` (default) or `'blink'` in `design-system/gerador-fluxos/screens.py`.
""")

# ---------------------------------------------------------------- TrayIcon
big = lambda k: tray_svg(k, 48)
scales = lambda k: ('<div style="display:flex;align-items:flex-end;gap:6px">'
                    + ''.join(tray_svg(k, n) for n in (16, 20, 24, 32)) + '</div>')
write('TrayIcon', 'group="Brand" height=170', (
    '<div class="kr-stage"><div class="kr-row" style="align-items:flex-start;gap:32px">'
    + col(big('closed') + scales('closed'), 'fechado')
    + col(big('open') + scales('open'), 'aberto')
    + col(big('recording') + scales('recording'), 'gravando')
    + col(big('transcribing') + scales('transcribing'), 'transcrevendo')
    + '</div></div>'), """
# TrayIcon

Tray icon (Windows notification area, macOS menu bar, Linux panel): a small **c keycap**, the same realistic cap as the keycap sprites (lit left wall, shaded right wall, dark front, dished top, rounded lip), the same on every OS. Source of the rule: `docs/design/MARCA.md` §3.

| State | Icon |
|---|---|
| closed: app in the background, pop-up hidden | white cap, no LED, 1 px edge so it reads on light and dark bars |
| open: pop-up visible, idle | red cap, no LED |
| recording | red cap, LED blinking (1600 ms); macOS also shows the elapsed time as the tray title |
| transcribing | red cap with a loading arc (3/4 ring on a wine disc) turning where the LED would be, at most 4 fps; reduced motion: the arc stays still |

Drawn on the pixel grid at each Windows scale: 16 px (100%), 20 px (125%), 24 px (150%) and 32 px (200%); each scale is its own drawing, not the 16 px one enlarged, and the c is a pixel-aligned arc so it reads at 16 px. Shipped as colored PNG frames (`build/tray/`, `name.png`, `name@1.25x.png`, `name@1.5x.png`, `name@2x.png`); no macOS template image, the color carries the state. Reduced motion: the LED stays lit and steady while recording.

Source: `docs/design/icones/icones.py` writes `docs/design/icones/svg/tray-<state>-<size>.svg`; `build/tray/generate-tray-icons.cjs` renders the frames, and `tray_svg(kind, size)` in `design-system/gerador-fluxos/screens.py` embeds the same files here.
""")

# ---------------------------------------------------------------- AppIcon
def app_icon(px):
    """O ícone do app no tamanho px, do mesmo SVG que o build rasteriza (docs/design/icones/svg): o
    desenho no grid de pixels até 32 px, o tamanho óptico médio de 40 a 64 px e o mestre acima."""
    name = (f'app-icon-{px}.svg' if px in (16, 20, 24, 32)
            else 'app-icon-medium.svg' if px <= 64 else 'app-icon.svg')
    return icone_svg(name, px, f'appicon-{px}-')


write('AppIcon', 'group="Brand" height=210', (
    '<div class="kr-stage"><div class="kr-row" style="align-items:flex-end;gap:24px">'
    + ''.join(col(app_icon(p), f'{p} px') for p in (128, 64, 48, 32, 24, 16))
    + '</div></div>'), """
# AppIcon

The app icon for the Start menu, taskbar, installer, Dock and website: the red **c** keycap **without an LED** (the LED only exists while recording), centered on a Night Board square (`#151517`, corner radius 22.5%, 0.5 px white edge at 12%). The cap is the realistic red sprite of `docs/design/keycaps/` (`red.webp`, path-traced by `render.py`) redrawn as a vector: lit left wall, shaded right wall, dark front with light spilling from the left, dished top with its X folds, rounded lip and, at the large sizes, the PBT grain. Source of the rule: `docs/design/MARCA.md` §4.

| Sizes | Drawing |
|---|---|
| 96 px and up | master: cap at 66% of the square, Sora 400 c at 30% of the cap |
| 40 to 64 px | medium optical size: the same cap, c 1.6× larger in Sora 600 |
| 16, 20, 24 and 32 px | on the pixel grid: cap at 75%, pixel-aligned edges, the c as a thicker arc |

Files: ICO 16, 20, 24, 32, 40, 48, 64, 128, 256 (exe, installer, uninstaller); ICNS; Linux PNG 16 to 512. Source: `docs/design/icones/icones.py` writes the SVGs in `docs/design/icones/svg/`; `build/icons/generate-icons.cjs` renders them, and `app_icon(px)` embeds the same files here.
""")

# ---------------------------------------------------------------- telas antigas e capa
WM = re.compile(r'<div class="wordmark"[^>]*><div class="caps">.*?</div>(?:<div class="tag">.*?</div>)?</div>', re.S)
# 2026-12-06: toda tela do app usa só o wordmark compacto, sem tagline, à esquerda (também Permissões)
for name in ('PopupIdle', 'ScreenPermissions', 'ScreenProcessing'):
    p = C / name / 'preview.html'
    s = p.read_text(encoding='utf-8')
    t = WM.sub(lambda m: wordmark(), s)
    t = t.replace('<div style="display:flex;justify-content:center"><div class="wordmark', '<div class="hdr"><div class="wordmark')
    t = t.replace('<div class="hdr" style="min-height:50px">', '<div class="hdr">')
    if t != s:
        p.write_text(t, encoding='utf-8', newline='\n')
        print('wordmark atualizado:', name)
cv = C / 'Cover' / 'preview.html'
s = cv.read_text(encoding='utf-8')
t = s.replace('<span class="kc blue"', '<span class="kc light"')
if t != s:
    cv.write_text(t, encoding='utf-8', newline='\n')
    print('capa: r neutro')

css = C / 'bundle.css'
s = css.read_text(encoding='utf-8')
if '.appicon .kc.red .led' not in s:
    css.write_text(s.rstrip() + '\n.appicon .kc.red .led{display:block}.appicon .kc,.appicon .kc:hover{transform:none}\n', encoding='utf-8', newline='\n')
print('ok')
