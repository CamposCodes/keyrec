"""Aplica as decisões de docs/design/MARCA.md aos cartões de marca e às telas antigas do design system.

- Wordmark: só o c colorido; sem LED em repouso, LED piscando só gravando; completo (com tagline) e compacto (20 px).
- TrayIcon: tecla c nos quatro estados (fechado, aberto, gravando, transcrevendo).
- AppIcon (novo): c vermelho SEM LED sobre Night Board.
- PopupIdle, ScreenPermissions, ScreenProcessing e Cover: troca o wordmark antigo (R azul) pelo novo.
Idempotente.
"""
import pathlib
import re

from screens import tray_svg, wordmark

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
write('TrayIcon', 'group="Brand" height=150', (
    '<div class="kr-stage"><div class="kr-row" style="align-items:flex-start;gap:32px">'
    + col(big('closed') + tray_svg('closed'), 'fechado')
    + col(big('open') + tray_svg('open'), 'aberto')
    + col(big('recording') + tray_svg('recording'), 'gravando')
    + col(big('transcribing') + tray_svg('transcribing'), 'transcrevendo')
    + '</div></div>'), """
# TrayIcon

16×16 tray icon (macOS menu bar, Windows notification area, Linux panel): a small **c keycap**, the same on every OS. Source of the rule: `docs/design/MARCA.md` §3.

| State | Icon |
|---|---|
| closed: app in the background, pop-up hidden | white cap, no LED, hairline edge so it reads on light and dark bars |
| open: pop-up visible, idle | red cap, no LED |
| recording | red cap, LED blinking (1600 ms); macOS also shows the elapsed time as the tray title |
| transcribing | red cap with a loading arc (3/4 ring, 1.6 px stroke) turning where the LED would be, at most 4 fps; reduced motion: the arc stays still |

Ship it as colored PNG/ICO at 16, 32 and 48 px (no macOS template image: the color carries the state). Reduced motion: the LED stays lit and steady while recording. Markup: `tray_svg(kind)` in `design-system/gerador-fluxos/screens.py`.
""")

# ---------------------------------------------------------------- AppIcon
def app_icon(px):
    cap = round(px * .66)
    return (f'<div class="appicon" style="width:{px}px;height:{px}px;border-radius:{round(px * .225)}px;background:#151517;'
            'display:grid;place-items:center;box-shadow:inset 0 0 0 .5px rgba(255,255,255,.12)" data-theme="dark">'
            f'<span class="kc red" style="--h:{cap}px;font-size:{max(6, round(cap * .3))}px;cursor:default"><span>c</span></span></div>')


write('AppIcon', 'group="Brand" height=210', (
    '<div class="kr-stage"><div class="kr-row" style="align-items:flex-end;gap:24px">'
    + ''.join(col(app_icon(p), f'{p} px') for p in (128, 64, 32, 16))
    + '</div></div>'), """
# AppIcon

The app icon for the Dock, Start menu, installer and website: the red **c** keycap **without an LED** (the LED only exists while recording), centered on a Night Board square (`#151517`, corner radius 22.5%). Rendered from the red sprite in `docs/design/keycaps/`. Source of the rule: `docs/design/MARCA.md` §4.

Sizes: 16, 32, 48, 64, 128, 256, 512 and 1024 px (ICO, ICNS and PNG). At 16 and 32 px the legend may be dropped; the red cap carries the mark.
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
