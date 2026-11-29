"""Apply the hardware decisions (knob=crista, pin switch, layouts) to design-system/project/.

Writes bundle.css (hardware section), the Knob and PinSwitch components, the screens that used the
old Toggle, and the README/tokens text. The flow cards are rebuilt by gerador-fluxos/build.py.
Idempotent: the hardware CSS section is replaced if present.
"""
import json
import pathlib
import re

import hwkit
from hwkit import knob, pin

P = pathlib.Path(__file__).resolve().parent.parent / 'project'
C = P / 'components'
MARK = '/* ==== HARDWARE:'

# ---------------------------------------------------------------- bundle.css
css = (C / 'bundle.css').read_text(encoding='utf-8')
if MARK in css:
    css = css[:css.index(MARK)].rstrip() + '\n'
css += hwkit.css()
(C / 'bundle.css').write_text(css, encoding='utf-8', newline='\n')

KC_JS = ("<script>document.querySelectorAll('.kc').forEach(b=>b.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter')b.classList.add('is-pressed')}));"
         "document.querySelectorAll('.kc').forEach(b=>b.addEventListener('keyup',()=>b.classList.remove('is-pressed')))</script>")
HW_JS = f'<script>{hwkit.JS}</script>'


def write(name, marker, body, readme=None, hw=True):
    d = C / name
    d.mkdir(exist_ok=True)
    (d / 'preview.html').write_text(f'<!-- @dsCard {marker} -->\n{body}\n{KC_JS}' + (HW_JS if hw else ''), encoding='utf-8', newline='\n')
    if readme:
        (d / 'README.md').write_text(readme.strip() + '\n', encoding='utf-8', newline='\n')


def ic(d, st=''):
    s = f' style="{st}"' if st else ''
    return f'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"{s}>{d}</svg>'


DOWN = '<path d="m6 9 6 6 6-6"/>'
METER = lambda n: ('<div class="meter" role="meter" aria-label="level" aria-valuenow="%d" aria-valuemin="0" aria-valuemax="12">' % n
                   + ''.join(f'<b class="{"l" if i < n else ""}"></b>' for i in range(12)) + '</div>')
cap = lambda t, c='', a='': f'<button class="kc {c}" {a}><span>{t}</span></button>'
BACK = ('<div class="hdr"><div style="display:flex;align-items:center;gap:12px"><span style="display:flex;align-items:center;gap:2px;color:var(--focus)">'
        + ic('<path d="m15 18-6-6 6-6"/>') + 'Back</span><b style="font:500 15px/20px var(--font-display)">%s</b></div></div>')


def channel(eng, dev, n, on=True):
    return (f'<div class="hw-unit"><span class="hw-eng">{eng}</span>{pin(on, eng, md=True)}{METER(n if on else 0)}'
            f'<span class="hw-sub" style="display:flex;align-items:center;gap:2px">{dev}{ic(DOWN, "width:12px;height:12px")}</span></div>')


# ---------------------------------------------------------------- Knob
write('Knob', 'group="Controls" height=372', (
    '<div class="kr-stage"><div class="kr-label">Countdown · Theme · 52</div>'
    '<div class="hw-ch" style="width:328px">'
    f'<div class="hw-unit" style="width:150px"><span class="hw-eng">Countdown</span>{knob("Countdown", ["off", "3 s", "5 s", "10 s"], 1)}</div>'
    f'<div class="hw-unit" style="width:150px"><span class="hw-eng">Theme</span>{knob("Theme", ["Auto", "Light", "Dark"], 0)}</div></div>'
    '<div class="kr-label">Export format · 56 · drag, arrows or click a value</div>'
    f'<div style="width:180px">{knob("Export format", ["TXT", "SRT", "VTT", "MD"], 1, 56)}</div></div>'),
    """
# Knob

The crista knob: a fin (chicken-head) knob in dark PBT with a light line on top, used for any choice of 3 or 4 fixed values (Countdown, Theme, Export format).

Anatomy: a path-traced body (`docs/design/keycaps/hw/nk-crista-0..30.webp`, rendered by `keycaps/hw4.py`) shot every 10° from −150° to +150°; the body itself turns, by cross-fading the two nearest frames of one sprite sheet (`--knob-crista` in bundle.css). Around it, a 3px dot per detent and the value labels (Sora 11px; the current one 600 in `text-primary`).

| Prop | Values |
|---|---|
| values | 3 values over a 140° sweep · 4 values over 200° |
| size | 52 (Settings, two side by side) · 56 (Export) · height = size + 56 for the labels |
| state | rest · dragging (`scale(.97)`, cursor grabbing) · focus (2px `focus` ring, offset 8) · static (in flow cards, `data-static`) |

Behaviour
- Drag 1:1 with pointer capture (36px of travel per detent, horizontal right or vertical up turns clockwise). On release the velocity is projected to the nearest detent; past the ends it rubber-bands.
- Settles with a critically damped spring (period 0.3s) that can be grabbed mid-flight. A click without drag steps to the next value; clicking a label goes to it.
- Arrow keys, Home and End move instantly, with no animation. Reduced motion: every change is instant.
- `role="slider"` with `aria-valuemin/max/now` and `aria-valuetext` (the label). Fires `knobchange` with `{index, value}`.
- Dark theme: a thin rim light (`drop-shadow(0 0 .6px rgba(255,255,255,.42))`) separates the dark body from the dark panel. Light theme: one soft contact shadow (`0 4px 4px rgba(0,0,0,.32)`).
- Markup: `knob()` in `design-system/gerador-hardware/hwkit.py`; script `KRhw` (same file) wires every live knob.
""")

# ---------------------------------------------------------------- PinSwitch
write('PinSwitch', 'group="Controls" height=230', (
    '<div class="kr-stage"><div class="kr-label">sm 44 · off · on · disabled</div><div class="kr-row" style="align-items:center;gap:24px">'
    f'{pin(False, "Example off")}{pin(True, "Example on")}{pin(False, "Unavailable", disabled=True)}</div>'
    '<div class="kr-label">md 64 · click, flick or Space</div><div class="kr-row" style="align-items:center;gap:28px">'
    f'{pin(False, "Microphone", md=True)}{pin(True, "System audio", md=True)}</div></div>'),
    """
# PinSwitch

The on/off control: a knurled aluminium pin that tilts in a PBT base. It replaces the old pill Toggle everywhere (Idle, Sources, Settings).

Anatomy: five path-traced frames per theme (`docs/design/keycaps/hw/pin-w-0..4.webp` on the light base, `pin-d-0..4.webp` on the dark base). Frame 0 = off, the pin lying well down; frame 4 = on, standing and leaning up. No LED beside it: the pin angle is the state.

| Prop | Values |
|---|---|
| size | sm 44 (rows: Idle, Settings) · md 64 (Sources channel columns). Negative margins trim the transparent padding, so the layout box is about 24×28 (sm) and 40×52 (md) |
| state | off · on · disabled (opacity .4) · static (flow cards) |

Behaviour
- Click toggles, animating through the frames 30ms each. A vertical flick (10px) sets the state directly: up = on, down = off.
- Keyboard (Space / Enter) toggles instantly, no animation. Reduced motion: instant.
- `<button role="switch" aria-checked aria-label>`; the frame lives in `data-f` so the theme swaps the sprite set with no script. Fires `pinchange` with `{on}`.
- Focus: 2px `focus` ring inset 6px, hugging the pin.
- Markup: `pin()` in `design-system/gerador-hardware/hwkit.py`.
""")

# ---------------------------------------------------------------- Toggle -> removed (superseded by PinSwitch)
for f in ('preview.html', 'README.md'):
    p = C / 'Toggle' / f
    if p.exists():
        p.unlink()
if (C / 'Toggle').exists():
    (C / 'Toggle').rmdir()

# ---------------------------------------------------------------- PopupIdle (Linhas compactas)
idle = (C / 'PopupIdle' / 'preview.html').read_text(encoding='utf-8')
hdr = re.search(r'<div class="hdr">[^\n]*', idle).group(0)


def irow(lbl, name, n, label):
    return (f'<div style="display:flex;align-items:center;gap:8px">{pin(True, label)}<span class="kr-label" style="width:28px">{lbl}</span>'
            f'<span style="flex:1;min-width:0;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{name}</span>{METER(n)}</div>')


write('PopupIdle', 'group="Screens" height=320', (
    '<div class="kr-stage"><div class="popup" style="height:236px;gap:8px">' + hdr +
    '<div style="display:flex;flex-direction:column;gap:6px"><div style="display:flex;align-items:center;gap:6px;color:var(--text-secondary)">'
    + ic('<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>')
    + '<b style="flex:1;font-weight:500;color:var(--text-primary)">Screen · Display 1</b>' + ic(DOWN) + '</div>'
    + irow('Mic', 'MacBook Pro Mic', 6, 'Microphone') + irow('Sys', 'System Audio', 3, 'System audio') + '</div>'
    '<div style="display:flex;align-items:center;gap:12px"><button class="kc lg red" aria-label="Start recording"><span>REC</span><i class="led"></i></button>'
    '<b style="flex:1;font:500 15px/20px var(--font-display)">Start recording</b>'
    '<span style="font:400 12px/18px var(--font-mono);color:var(--text-tertiary)">⌘⇧R</span></div></div></div>'),
    """
# PopupIdle

The panel form of the pop-up, shown in its Idle state: 360 wide, padding 16, `radius-popup`, `surface-popup` over a 30px backdrop blur, `shadow-popup`. The header is the drag region (wordmark left, settings and close right).

01 Idle uses the compact rows ("Linhas compactas"): the source summary, then one row per audio input with a small PinSwitch at the left, the MIC / SYS label, the device name and the LevelMeter; then the red REC cap. The pins make the panel 236 tall (was 220).

All panel states (Figma frames `Screen/<Theme>/<NN State>`): 01 Idle 360×236 · 02 Sources 360×400 · 03 Countdown 360×220 · 04 Recording pill 248×48 · 05 Paused pill · 06 Processing 360×200 · 07 Done 360×480 · 08 Settings 360×520 (scrolls) · 09 Permissions 360×440. The window morphs height over 360ms `ease-out` keeping the top-center anchor.
""")

# ---------------------------------------------------------------- ScreenSources (Teclas e canais)
thumbs = ''.join(
    f'<div style="display:flex;flex-direction:column;gap:4px"><div style="width:148px;height:64px;border-radius:6px;background:linear-gradient(135deg,var(--surface-sunken),var(--border-hairline));{"outline:2px solid var(--focus);outline-offset:2px" if i == 1 else ""}"></div>'
    f'<span style="font-size:11px;color:var(--text-{"primary" if i == 1 else "secondary"})">Display {i}</span></div>' for i in (1, 2))
write('ScreenSources', 'group="Screens" height=480', (
    '<div class="kr-stage"><div class="popup" style="height:400px;gap:8px">' + BACK % 'Sources' +
    '<div style="display:flex;flex-direction:column;gap:6px"><span class="kr-label">Capture</span><div class="kr-row">'
    '<button class="kc" aria-pressed="true"><span>SCREEN</span><i class="led"></i></button>' + cap('WINDOW') + cap('REGION') + '</div>'
    f'<div style="display:flex;gap:8px">{thumbs}</div></div>'
    f'<div class="hw-ch" style="padding-top:2px">{channel("Mic", "MacBook Pro Mic", 6)}{channel("System", "System Audio", 3)}</div>'
    '<div style="display:flex;justify-content:flex-end;margin-top:auto">' + cap('DONE') + '</div></div></div>'),
    """
# ScreenSources

02 Sources, 360×400 ("Teclas e canais"). CAPTURE keeps the three latched caps (SCREEN, WINDOW, REGION: one click each) and the 148×64 thumbnails (selected: 2px `focus` outline, 2px offset). Audio is two channel columns, MIC and SYSTEM, each a SourceRow channel: tracked label, md PinSwitch, LevelMeter, device name with its ▾ menu. DONE returns to Idle.
""")

# ---------------------------------------------------------------- SourceRow -> audio channel
write('SourceRow', 'group="Capture" height=190', (
    f'<div class="kr-stage"><div class="hw-ch" style="width:328px">{channel("Mic", "MacBook Pro Mic", 6)}{channel("System", "System Audio", 0, on=False)}</div></div>'),
    """
# SourceRow

One audio channel column: the tracked label (MIC, SYSTEM), an md PinSwitch, a LevelMeter and the device name (11px, truncated) with its ▾ device menu. Two of them sit side by side in 02 Sources. Off: pin down, meter muted. The Idle summary shows the same inputs as compact rows (PopupIdle).
""")

# ---------------------------------------------------------------- ScreenSettings (Lista com hardware)
st = (C / 'ScreenSettings' / 'preview.html').read_text(encoding='utf-8')
body = st.split('\n', 1)[1].split('<script>')[0]
lang_end = body.index('<div style="display:flex;flex-direction:column;gap:6px"><span class="kr-label">Hotkeys</span>')
translate = ('<div style="display:flex;align-items:center;gap:8px;min-height:28px"><span style="flex:1">Translate to English</span>'
             f'{pin(False, "Translate to English")}</div>')
body = body[:lang_end] + translate + body[lang_end:]
g0 = body.index('<div style="display:flex;flex-direction:column;gap:6px"><span class="kr-label">General</span>')
row = lambda t, c: f'<div style="display:flex;align-items:center;gap:8px;min-height:28px"><span style="flex:1">{t}</span>{c}</div>'
general = ('<div style="display:flex;flex-direction:column;gap:6px"><span class="kr-label">General</span>'
           + row('Launch at login', pin(True, 'Launch at login')) + row('Hide pop-up in capture', pin(True, 'Hide pop-up in capture'))
           + '<div class="hw-ch">'
           f'<div class="hw-unit"><span class="hw-eng">Countdown</span>{knob("Countdown", ["off", "3 s", "5 s", "10 s"], 1)}</div>'
           f'<div class="hw-unit"><span class="hw-eng">Theme</span>{knob("Theme", ["Auto", "Light", "Dark"], 0)}</div></div></div>')
body = body[:g0] + general + '</div></div>'
write('ScreenSettings', 'group="Screens" height=600', body.replace('height:520px;overflow:auto', 'height:520px;overflow:auto;box-sizing:border-box'),
      """
# ScreenSettings

08 Settings, 360×520 and scrolls ("Lista com hardware": today's order in rows). MODEL (ModelRow list), LANGUAGE select with a Translate to English PinSwitch, HOTKEYS (KeyCombo per action; conflicts show a `warning` caption), OUTPUT folder, GENERAL: Launch at login and Hide pop-up in capture as PinSwitches at the right, then Countdown (off · 3 · 5 · 10 s) and Theme (Auto · Light · Dark) as two crista Knobs side by side at the end. Every change applies at once; Back returns. Does not hide on blur.
""")

# ---------------------------------------------------------------- ScreenDone (Knob de formato)
dn = (C / 'ScreenDone' / 'preview.html').read_text(encoding='utf-8').split('\n', 1)[1].split('<script>')[0]
e0 = dn.index('<div style="display:flex;flex-direction:column;gap:8px"><span class="kr-label">Export</span>')
links = re.search(r'<div style="display:flex;gap:16px;color:var\(--focus\)">.*?Show in folder</span></div>', dn, re.S).group(0)
export = ('<div style="display:flex;flex-direction:column;gap:2px"><span class="kr-label">Export</span>'
          f'<div style="display:flex;justify-content:center"><div style="width:170px">{knob("Export format", ["TXT", "SRT", "VTT", "MD"], 0, 56)}</div></div>'
          '<div style="display:flex;gap:8px;justify-content:center;align-items:flex-end">' + cap('SAVE') + cap('COPY', 'orange')
          + '<button class="kc red"><span>NEW REC</span><i class="led"></i></button></div></div>')
dn = (dn[:e0].replace('height:236px', 'height:150px').replace('style="gap:12px"', 'style="gap:8px;height:480px;box-sizing:border-box"', 1)
      + export + links.replace('color:var(--focus)"', 'color:var(--focus);justify-content:center;margin-top:auto"') + '</div></div>')
write('ScreenDone', 'group="Screens" height=560', dn, """
# ScreenDone

07 Done, 360×480 ("Knob de formato"). Header with a success check, duration and word count; a 150px TranscriptView; EXPORT: a crista Knob picks TXT, SRT, VTT or MD, then one row of caps: SAVE (writes that format to the output folder), an orange COPY and the red NEW REC. Text links to the video and folder sit at the bottom.
""")

# ---------------------------------------------------------------- other previews: drop the dead .toggle script
for f in C.glob('*/preview.html'):
    s = f.read_text(encoding='utf-8')
    t = s.replace(";document.querySelectorAll('.toggle').forEach(t=>t.addEventListener('click',()=>t.setAttribute('aria-checked',t.getAttribute('aria-checked')!=='true')))", '')
    if t != s:
        f.write_text(t, encoding='utf-8', newline='\n')

# ---------------------------------------------------------------- README (author part only; the generated sections are left to the page)
r = (P / 'README.md').read_text(encoding='utf-8')
pairs = [
    ("`radius-pill` for the recording pill and toggle;", "`radius-pill` for the recording pill;"),
    ("`duration-fast` 140ms hover/toggle", "`duration-fast` 140ms hover"),
    ("offset 3px on caps and 2px on icon buttons and toggles.", "offset 3px on caps, 2px on icon buttons, 8px around knobs and inset 6px on pin switches."),
    ("toggles are `role=\"switch\"`;", "pin switches are `role=\"switch\"`, knobs `role=\"slider\"` with `aria-valuetext`;"),
]
for a, b in pairs:
    if a in r:
        r = r.replace(a, b)
HW = """## Hardware controls

Besides keycaps, two more pieces of the same keyboard: the **crista Knob** (fin knob in dark PBT, light line on top) for a choice of 3 or 4 values, and the **PinSwitch** (knurled aluminium pin tilting in a PBT base) for on/off. Both are path-traced sprites (`docs/design/keycaps/hw/`), embedded in `components/bundle.css`.

- Where: Idle rows (sm pins for MIC and SYS) · Sources channel columns (md pins) · Settings (pins for Translate, Launch at login, Hide pop-up in capture; knobs for Countdown and Theme) · Done (format knob before SAVE, COPY, NEW REC). Countdown itself stays a keycap with the number.
- Knob: drag 1:1 with pointer capture, momentum projected to a detent, rubber-band past the ends, critically damped spring that can be interrupted; arrows, Home and End are instant; click a label to go there.
- Pin: click animates through five frames (30ms each), a vertical flick sets it (up = on), Space is instant. No LED beside it.
- Reduced motion makes both instant. Dark theme adds a thin rim light around knobs.
- Sizes: knob 52 (Settings) and 56 (Export); pin sm 44 and md 64 (`size-*` tokens).

"""
if '## Hardware controls' not in r:
    r = r.replace('## Iconography', HW + '## Iconography', 1)
(P / 'README.md').write_text(r, encoding='utf-8', newline='\n')

# ---------------------------------------------------------------- tokens.json: sizes and the knob shadows
t = json.loads((P / 'tokens.json').read_text(encoding='utf-8'))
t.setdefault('size', {'tokens': []})
have = {x['name'] for x in t['size']['tokens']}
for name, val, use in [
    ('size-knob', '52px', 'Crista knob in Settings (Countdown, Theme). Box height = size + 56 for the labels.'),
    ('size-knob-lg', '56px', 'Crista knob for the Export format in 07 Done.'),
    ('size-pin-sm', '44px', 'PinSwitch in rows (Idle, Settings); layout box about 24×28 after the negative margins.'),
    ('size-pin-md', '64px', 'PinSwitch in the Sources channel columns.'),
]:
    if name not in have:
        t['size']['tokens'].append({'name': name, 'value': val, 'usage': use})
sh = {x['name'] for x in t['shadow']['tokens']}
if 'shadow-knob' not in sh:
    t['shadow']['tokens'].append({'name': 'shadow-knob', 'value': {'light': '0 4px 4px rgba(0,0,0,.32)', 'dark': '0 0 0.6px rgba(255,255,255,.42), 0 4px 5px rgba(0,0,0,.55)'},
                                  'usage': 'Knob contact shadow, applied as drop-shadow() filters. Dark adds the thin rim light that separates the dark body from the dark panel.'})
    t['shadow']['tokens'].append({'name': 'shadow-pin', 'value': '0 3px 3px rgba(0,0,0,.3)', 'usage': 'PinSwitch contact shadow (drop-shadow filter).'})
(P / 'tokens.json').write_text(json.dumps(t, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
print('ok', len(css) // 1024, 'KB bundle.css')
