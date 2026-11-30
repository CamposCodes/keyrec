"""Aplica as decisões de docs/design/MARCA.md aos cartões de marca e às telas antigas do design system.

- Wordmark: só o c colorido; LED apagado / aceso / piscando; completo (com tagline) e compacto (20 px).
- TrayIcon: tecla c nos quatro estados (fechado, aberto, gravando, transcrevendo).
- AppIcon (novo): c vermelho com LED sobre Night Board.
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
    + col(wordmark(tag=True, led='off'), 'completo · LED apagado (marca parada, materiais)')
    + '<div class="kr-row" style="gap:32px;align-items:flex-start">'
    + col(wordmark(led='off'), 'compacto · apagado')
    + col(wordmark(led='on'), 'compacto · app aberto')
    + col(wordmark(led='blink'), 'compacto · gravando')
    + '</div></div>'), """
# Wordmark

Six keycaps spelling K E Y R E C. Only the **c** is colored (red, with its LED); K, E, Y, R and E are neutral caps. The blue-glass R is no longer part of the mark. Source of the rule: `docs/design/MARCA.md`.

| Form | Where | Caps |
|---|---|---|
| full, with the tagline "Transcription & Recording" | Permissions, first-run model, opening film, marketing | sm 32 px, gap 4 |
| compact, no tagline | panel header (Idle, Processing, About) | 20 px, gap 3, legend 8 px |

LED of the c (the app state): **off** when the mark stands alone or the app is closed · **on** inside the open pop-up · **blinking** (`duration-pulse`, 1600 ms) while recording; reduced motion keeps it on. The tray icon follows the same rule (TrayIcon).

Never recolor the caps, never set it as flat text, never use more than one per screen. It does not count toward the 4-caps-per-screen limit, which counts action caps only. Markup: `wordmark(tag, led)` in `design-system/gerador-fluxos/screens.py`.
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
| closed: app in the background, pop-up hidden | white cap, LED off, hairline edge so it reads on light and dark bars |
| open: pop-up visible | red cap, LED on |
| recording | red cap, LED blinking (1600 ms); macOS also shows the elapsed time as the tray title |
| transcribing | white cap with a turning arc in the corner (at most 4 fps) |

Ship it as colored PNG/ICO at 16, 32 and 48 px (no macOS template image: the color carries the state). Reduced motion: the LED stays on while recording. Markup: `tray_svg(kind)` in `design-system/gerador-fluxos/screens.py`.
""")

# ---------------------------------------------------------------- AppIcon
def app_icon(px):
    cap = round(px * .66)
    return (f'<div class="appicon" style="width:{px}px;height:{px}px;border-radius:{round(px * .225)}px;background:#151517;'
            'display:grid;place-items:center;box-shadow:inset 0 0 0 .5px rgba(255,255,255,.12)" data-theme="dark">'
            f'<span class="kc red" style="--h:{cap}px;font-size:{max(6, round(cap * .3))}px;cursor:default"><span>c</span><i class="led"></i></span></div>')


write('AppIcon', 'group="Brand" height=210', (
    '<div class="kr-stage"><div class="kr-row" style="align-items:flex-end;gap:24px">'
    + ''.join(col(app_icon(p), f'{p} px') for p in (128, 64, 32, 16))
    + '</div></div>'), """
# AppIcon

The app icon for the Dock, Start menu, installer and website: the red **c** keycap with its LED on, centered on a Night Board square (`#151517`, corner radius 22.5%). Rendered from the red sprite in `docs/design/keycaps/`. Source of the rule: `docs/design/MARCA.md` §4.

Sizes: 16, 32, 48, 64, 128, 256, 512 and 1024 px (ICO, ICNS and PNG). At 16 and 32 px the legend may be dropped; the red cap and the LED carry the mark.
""")

# ---------------------------------------------------------------- telas antigas e capa
WM = re.compile(r'<div class="wordmark"[^>]*><div class="caps">.*?</div>(?:<div class="tag">.*?</div>)?</div>', re.S)
for name, tag in (('PopupIdle', False), ('ScreenPermissions', True), ('ScreenProcessing', False)):
    p = C / name / 'preview.html'
    s = p.read_text(encoding='utf-8')
    t = WM.sub(lambda m: wordmark(tag=tag), s)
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
