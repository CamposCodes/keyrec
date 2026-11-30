"""KEYREC screens for the flow and journey cards.

Same markup and classes as the design system previews (bundle.css), at the window sizes of
DESIGN_SPEC section 4. Where an existing preview diverges from the spec (listed in fluxos.md),
the spec wins here. `h` maps a control key to a badge tag, or (tag, position), to mark a click.

Spacing uses the token scale (space-1..10: 2 4 6 8 12 16 20 24 32 40). Text that people need to
read uses text-primary or text-secondary; text-tertiary is kept for timestamps, shortcut hints and
placeholders (DESIGN_SPEC section 6).
"""

ICONS = {
    'sliders': '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'down': '<path d="m6 9 6 6 6-6"/>',
    'left': '<path d="m15 18-6-6 6-6"/>',
    'right': '<path d="m9 18 6-6-6-6"/>',
    'check': '<path d="M20 6 9 17l-5-5"/>',
    'monitor': '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    'mic': '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
    'mic-off': '<path d="m2 2 20 20"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/>'
               '<path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><path d="M12 19v3"/>',
    'volume': '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>',
    'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    'folder': '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    'play': '<path d="M6 3l14 9-14 9V3Z"/>',
    'circle-check': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    'more': '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    'pause': '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
    'info': '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    'alert': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    'circle-x': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    'retry': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    'hard-drive': '<path d="M22 12H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>'
                  '<path d="M6 16h.01"/><path d="M10 16h.01"/>',
}

# tone -> (color token, default icon); toasts and inline notes share it
TONES = {'info': ('var(--info)', 'info'), 'success': ('var(--success)', 'circle-check'),
         'warning': ('var(--warning)', 'alert'), 'danger': ('var(--rec)', 'circle-x')}


def ic(name, style=''):
    st = f' style="{style}"' if style else ''
    return f'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"{st}>{ICONS[name]}</svg>'


def hit(h, key, inner, pos='tr', r=10, g=4, blk=False, style=''):
    """Wrap `inner` with the click marker when `key` is highlighted."""
    v = (h or {}).get(key)
    if v is None:
        return inner
    if isinstance(v, tuple):
        v, pos = v
    cls = 'fx-hit blk' if blk else 'fx-hit'
    return f'<span class="{cls}" style="--r:{r}px;--g:{g}px;{style}">{inner}<i class="fx-badge {pos}">{v}</i></span>'


def kc(label, cls='', led=False, disabled=False, extra=''):
    c = f'kc {cls}'.strip()
    d = ' disabled' if disabled else ''
    led_html = '<i class="led"></i>' if led else ''
    return f'<button class="{c}" tabindex="-1"{d}{extra}><span>{label}</span>{led_html}</button>'


def iconbtn(name, label, expanded=None):
    ex = '' if expanded is None else f' aria-haspopup="menu" aria-expanded="{"true" if expanded else "false"}"'
    return f'<button class="iconbtn" tabindex="-1" aria-label="{label}"{ex}>{ic(name)}</button>'


def wordmark(tag=False, led='on'):
    """K E Y R E C (docs/design/MARCA.md): só o c é colorido, as outras teclas são neutras.
    led: 'off' (marca parada, app fechado) · 'on' (app aberto, o padrão dentro do pop-up) · 'blink' (gravando).
    tag=True: wordmark completo com a tagline (só Permissões, primeira execução, abertura e marketing);
    sem tagline é o compacto do cabeçalho, com teclas de 20 px."""
    led_cls = {'off': '', 'on': ' led-on', 'blink': ' led-on led-blink'}[led]
    caps = ''.join(kc(c, 'sm') for c in 'KEYRE') + kc('C', 'sm red' + led_cls, led=led != 'off')
    t = '<div class="tag">Transcription &amp; Recording</div>' if tag else ''
    cls = 'wordmark' if tag else 'wordmark compact'
    return f'<div class="{cls}" role="img" aria-label="KEYREC"><div class="caps">{caps}</div>{t}</div>'


def meter(lit, n=12, muted=False):
    bars = ''
    for i in range(1, n + 1):
        c = '' if muted or i > lit else ('l' if i <= 8 else ('m' if i <= 11 else 'h'))
        bars += f'<b class="{c}"></b>'
    return f'<div class="meter" role="meter" aria-valuenow="{0 if muted else lit}" aria-valuemin="0" aria-valuemax="{n}">{bars}</div>'


import sys as _sys, pathlib as _pl
_sys.path.insert(0, str(_pl.Path(__file__).resolve().parent.parent / 'gerador-hardware'))
import hwkit  # noqa: E402

IDLE_H, SRC_H, DONE_H = 236, 400, 480   # DESIGN_SPEC v1.4 (Idle grew 16px for the pin switches)
SET_H, PERM_H, MODEL_H = 520, 440, 380

CAPTION = 'font-size:11px;line-height:14px;color:var(--text-secondary)'
MONO_SM = 'font:400 12px/18px var(--font-mono)'
TITLE = 'font:500 15px/20px var(--font-display)'


def toggle(on=True, disabled=False, label='Switch', md=False):
    # the old pill toggle is gone: every on/off is the knurled pin switch (static in the cards)
    return hwkit.pin(on, label, md=md, static=True, disabled=disabled)


def knob(label, values, index, size=52):
    return hwkit.knob(label, values, index, size=size, static=True)


def select(text, width=None, open_=False):
    w = f'width:{width}px;justify-content:space-between;box-sizing:border-box;' if width else ''
    ring = 'box-shadow:inset 0 0 0 1px var(--focus);' if open_ else ''
    return (f'<span style="display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:6px;'
            f'background:var(--surface-sunken);white-space:nowrap;{ring}{w}">{text} {ic("down", "color:var(--text-secondary)")}</span>')


def note_line(text, tone='warning', indent=0):
    """Inline caption under a row: the icon carries the tone, the text stays readable (text-secondary)."""
    var, icon = TONES[tone]
    return (f'<div style="display:flex;align-items:flex-start;gap:6px;padding-left:{indent}px;{CAPTION}">'
            f'{ic(icon, f"width:12px;height:12px;margin-top:1px;color:{var}")}<span>{text}</span></div>')


def ck(text, on=False):
    """Menu item text with a leading check column (12px), so checked and unchecked items align."""
    mark = ic('check', 'width:12px;height:12px') if on else '<i style="width:12px;flex:none"></i>'
    return f'<span style="display:flex;align-items:center;gap:8px;min-width:0">{mark}{text}</span>'


def menu_list(items, width=200, h=None, style='', cls=''):
    """items: (key, text, kbd, extra-class) tuples, '-' for a separator, ('label', text) for a group label."""
    out = ''
    for it in items:
        if it == '-':
            out += '<div class="sep"></div>'
            continue
        if it[0] == 'label':
            out += f'<div class="kr-label" style="padding:6px 8px 2px">{it[1]}</div>'
            continue
        key, text, kbd, extra = (list(it) + ['', '', ''])[:4]
        k = f'<kbd>{kbd}</kbd>' if kbd else ''
        cls_ = f'mi {extra}'.strip()
        row = f'<div class="{cls_}">{text}{k}</div>'
        out += hit(h, key, row, r=7, g=0, blk=True, pos='l') if key else row
    return f'<div class="menu {cls}" role="menu" style="width:{width}px;{style}">{out}</div>'


# ---------------------------------------------------------------- 01 Idle (360x236)
def idle(h=None, source=('Screen', 'Display 1'), mic_on=True, sys_on=True, sys_disabled=False,
         sys_dev='System Audio', mic_dev='MacBook Pro Mic', rec_disabled=False, rec_label='Start recording'):
    gear = hit(h, 'settings', iconbtn('sliders', 'Settings'), r=8, g=0, pos='tl')
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=0)
    src = (f'<div style="display:flex;align-items:center;gap:6px;color:var(--text-secondary)">{ic("monitor")}'
           f'<b style="flex:1;font-weight:500;color:var(--text-primary)">{source[0]} · {source[1]}</b>{ic("down")}</div>')
    src = hit(h, 'source', src, r=6, g=3, blk=True)

    def row(lbl, lit, dev, key, on, disabled=False):
        tg = hit(h, key, toggle(on, disabled, lbl), r=8, g=1, pos='l')
        return (f'<div style="display:flex;align-items:center;gap:8px">{tg}<span class="kr-label" style="width:28px">{lbl}</span>'
                f'<span style="flex:1;min-width:0;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{dev}</span>'
                f'{meter(lit if on else 0, muted=not on)}</div>')

    rows = row('Mic', 6, mic_dev, 'mic', mic_on) + row('Sys', 3, sys_dev, 'sys', sys_on, sys_disabled)
    rec = hit(h, 'rec', kc('REC', 'lg red', led=True, disabled=rec_disabled), r=16, g=5)
    lab_color = 'var(--text-secondary)' if rec_disabled else 'var(--text-primary)'
    return (f'<div class="popup" style="height:{IDLE_H}px;gap:8px">'
            f'<div class="hdr">{wordmark()}<div style="display:flex;gap:4px">{gear}{close}</div></div>'
            f'<div style="display:flex;flex-direction:column;gap:6px">{src}{rows}</div>'
            f'<div style="display:flex;align-items:center;gap:12px;margin-top:auto">{rec}'
            f'<b style="flex:1;{TITLE};color:{lab_color}">{rec_label}</b>'
            f'<span style="{MONO_SM};color:var(--text-tertiary)">⌘⇧R</span></div></div>')


# ---------------------------------------------------------------- 02 Sources (360x400)
def _thumb(h, i, mode, name, detail, selected):
    if selected:
        edge = 'outline:2px solid var(--focus);outline-offset:2px;'
        check = ('<span style="position:absolute;top:4px;right:4px;width:16px;height:16px;border-radius:50%;'
                 f'background:var(--focus);color:#fff;display:grid;place-items:center">{ic("check", "width:10px;height:10px;stroke-width:3")}</span>')
    else:
        edge, check = 'box-shadow:inset 0 0 0 1px var(--border-hairline);', ''
    if mode == 'window':
        dots = '<i style="width:4px;height:4px;border-radius:50%;background:var(--text-tertiary)"></i>' * 3
        inner = (f'<div style="height:12px;flex:none;display:flex;align-items:center;gap:4px;padding:0 6px;background:var(--border-hairline)">{dots}</div>'
                 f'<div style="flex:1;display:grid;place-items:center;{CAPTION}">{detail}</div>')
    else:
        inner = f'<div style="flex:1;display:grid;place-items:center;font:400 11px/14px var(--font-mono);color:var(--text-secondary)">{detail}</div>'
    box = (f'<div style="position:relative;width:148px;height:64px;box-sizing:border-box;border-radius:6px;display:flex;flex-direction:column;'
           f'overflow:hidden;background:var(--surface-sunken);{edge}">{inner}{check}</div>')
    box = hit(h, f'thumb{i}', box, r=9, g=3, pos='br')
    color = 'var(--text-primary);font-weight:500' if selected else 'var(--text-secondary)'
    return (f'<div style="display:flex;flex-direction:column;gap:6px">{box}'
            f'<span style="font-size:11px;line-height:14px;color:{color}">{name}</span></div>')


def sources(h=None, mode='screen', sel=0, mic_on=True, sys_on=True, dev_menu=False):
    back = (f'<span style="display:flex;align-items:center;gap:2px;color:var(--focus)">{ic("left")}Back</span>')
    back = hit(h, 'back', back, r=6, g=3, pos='t')
    caps = ''
    for m in ('screen', 'window', 'region'):
        on = m == mode
        cap = kc(m.upper(), led=on, extra=' aria-pressed="true"' if on else '')
        caps += hit(h, m, cap, r=12, g=3, pos='l' if m == 'screen' else 'tr')
    names = {'screen': (('Display 1', '2560 × 1440'), ('Display 2', '1920 × 1080')),
             'window': (('Safari', 'Docs · KEYREC'), ('Terminal', 'zsh · 120×32')),
             'region': (('Display 1', '2560 × 1440'), ('Display 2', '1920 × 1080'))}[mode]
    thumbs = ''.join(_thumb(h, i, mode, nm, det, i == sel) for i, (nm, det) in enumerate(names))

    def arow(eng, name, lit, key, on, open_=False):
        mark = 'color:var(--text-primary);' if open_ else ''
        dd = hit(h, key + '_dev', f'<span class="hw-sub" style="display:flex;align-items:center;gap:2px;{mark}">{name}{ic("down", "width:12px;height:12px")}</span>', r=6, g=2, pos='b')
        tg = hit(h, key, toggle(on, label=eng, md=True), r=10, g=1, pos='r')
        return (f'<div class="hw-unit"><span class="hw-eng">{eng}</span>{tg}{meter(lit if on else 0, muted=not on)}{dd}</div>')

    overlay = ''
    if dev_menu:
        items = [('dev0', ck('MacBook Pro Mic', True)), ('dev1', ck('AirPods Pro')), ('dev2', ck('Studio Display Mic')),
                 '-', ('dev3', ck('System default'))]
        overlay = menu_list(items, width=200, h=h, style='position:absolute;left:24px;bottom:68px;z-index:5')
    done = hit(h, 'done', kc('DONE'), r=12, g=4)
    return (f'<div class="popup" style="position:relative;height:{SRC_H}px;gap:8px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}'
            f'<b style="{TITLE}">Sources</b></div></div>'
            f'<div style="display:flex;flex-direction:column;gap:8px"><span class="kr-label">Capture</span>'
            f'<div class="kr-row">{caps}</div><div style="display:flex;gap:16px;margin-top:4px">{thumbs}</div></div>'
            f'<div class="hw-ch" style="padding-top:4px">'
            f'{arow("Mic", "MacBook Pro Mic", 6, "amic", mic_on, dev_menu)}{arow("System", "System Audio", 3, "asys", sys_on)}</div>'
            f'<div style="display:flex;justify-content:flex-end;margin-top:auto">{done}</div>{overlay}</div>')


# ---------------------------------------------------------------- 02b Region overlay
def region(h=None, size='640 × 400', width=576, height=300):
    enter = hit(h, 'enter', kc('↵', 'sm'), r=11, g=3, pos='tl')
    esc = hit(h, 'esc', kc('esc', 'sm'), r=11, g=3, pos='tr')
    x0, y0, bw, bh = 150, 56, 276, 160
    handles = ''
    for hx in (0, bw / 2, bw):
        for hy in (0, bh / 2, bh):
            if hx == bw / 2 and hy == bh / 2:
                continue
            dot = '<i style="display:block;width:8px;height:8px;border-radius:2px;background:#fff;box-shadow:0 0 0 .5px rgba(0,0,0,.6)"></i>'
            if hx == bw and hy == bh and h and h.get('drag'):
                dot = (f'<span class="fx-hit" style="--r:4px;--g:3px">{dot}<i class="fx-badge br">{h["drag"]}</i></span>')
            handles += f'<span style="position:absolute;left:{hx - 4:.0f}px;top:{hy - 4:.0f}px;display:flex">{dot}</span>'
    move = ''
    if h and h.get('move'):
        move = (f'<span class="fx-hit" style="position:absolute;left:{bw / 2 - 40:.0f}px;top:{bh / 2 - 12:.0f}px;width:80px;height:24px;--r:6px;--g:0px">'
                f'<i class="fx-badge tr">{h["move"]}</i></span>')
    box = (f'<div class="fx-clip-ok" style="position:absolute;left:{x0}px;top:{y0}px;width:{bw}px;height:{bh}px;box-sizing:border-box;background:rgba(255,255,255,.06);'
           'border:1px solid #fff;box-shadow:0 0 0 .5px rgba(0,0,0,.5)">'
           '<span style="position:absolute;left:8px;top:8px;padding:2px 6px;border-radius:4px;background:rgba(0,0,0,.7);'
           f'color:#fff;font:400 12px/18px var(--font-mono)">{size}</span>{handles}{move}</div>')
    bar = ('<div style="position:absolute;left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;'
           'padding:4px 12px 4px 8px;border-radius:999px;background:rgba(22,22,24,.86);color:#F2F2F4;font-size:12px;line-height:16px;white-space:nowrap">'
           f'{enter}confirm<span style="width:4px"></span>{esc}cancel</div>')
    # the desktop behind is a flat stand-in (OS context, not KEYREC interface)
    return (f'<div style="position:relative;width:{width}px;height:{height}px;border-radius:8px;overflow:visible;background:#2B3242">'
            '<div style="position:absolute;left:24px;top:24px;width:200px;height:120px;border-radius:6px;background:#3A4357"></div>'
            '<div style="position:absolute;right:32px;top:40px;width:180px;height:200px;border-radius:6px;background:#354056"></div>'
            '<div style="position:absolute;inset:0;border-radius:8px;background:rgba(0,0,0,.45)"></div>'
            f'{box}{bar}</div>')


# ---------------------------------------------------------------- 03 Countdown (360x220)
def countdown(h=None, digit=3):
    esc = hit(h, 'esc', kc('esc', 'sm'), r=11, g=4)
    return ('<div class="popup" style="height:220px;align-items:center;justify-content:center">'
            f'<button class="kc lg is-pressed" tabindex="-1"><span style="font-size:28px">{digit}</span></button>'
            f'<div style="display:flex;align-items:center;gap:12px;color:var(--text-secondary)">Recording starts…'
            f'<span style="display:flex;align-items:center;gap:8px">{esc}<span style="{CAPTION}">cancel</span></span></div></div>')


# ---------------------------------------------------------------- 04/05 Recording pill (248x48), DESIGN_SPEC 4.4 / 4.5
def timer(time='00:12:47', paused=False):
    hh, mm, ss = time.split(':')
    p = ' paused' if paused else ''
    return f'<span class="timer sm{p}" role="timer"><b>{hh}</b><i>:</i><b>{mm}</b><i>:</i><b>{ss}</b></span>'


def pill(h=None, paused=False, time='00:12:47', lit=5, muted=False, menu_open=None):
    """[■ lit] timer meter [II] ⋯ while recording; [■ off] timer(blinking) empty-meter [▶] ⋯ when paused.
    There is no REC dot: the lit stop cap is the recording light (spec 4.4)."""
    more = hit(h, 'more', iconbtn('more', 'More', expanded=menu_open), r=7, g=1)
    stop = hit(h, 'stop', kc('■', 'sm red' + ('' if paused else ' lit'), extra=' aria-label="Stop"'), r=10, g=2, pos='tl')
    empty = paused or muted
    bars = ''.join(f'<b class="{"" if empty or i > lit else "l"}"></b>' for i in range(1, 13))
    mtr = (f'<div class="meter" role="meter" aria-valuenow="{0 if empty else lit}" aria-valuemin="0" aria-valuemax="8">{bars}</div>')
    if paused:
        ctl = hit(h, 'resume', kc('▶', 'sm', extra=' aria-label="Resume"'), r=10, g=2, pos='tl')
        state = '<span class="sr-only" aria-live="polite">Paused</span>'
    else:
        ctl = hit(h, 'pause', kc('II', 'sm', extra=' aria-label="Pause"'), r=10, g=2, pos='tl')
        state = ''
    return (f'<div class="pill">{stop}{timer(time, paused)}{mtr}{state}'
            f'<span style="flex:1"></span>{ctl}{more}</div>')


def menu(h=None, mute_mic='Mute mic', mute_sys='Mute system'):
    items = [('mutemic', mute_mic), ('mutesys', mute_sys), ('marker', 'Add marker', '⌘⇧M'), '-',
             ('discard', 'Discard…')]
    return menu_list(items, width=200, h=h)


def discard_confirm(h=None, time='12:47'):
    """The Discard item opens this small confirmation under the pill; esc keeps recording."""
    keep = hit(h, 'keep', kc('KEEP', 'sm'), r=11, g=3, pos='tl')
    drop = hit(h, 'confirm', kc('DISCARD', 'sm red'), r=11, g=3)
    return ('<div class="menu" role="alertdialog" aria-label="Discard recording" style="width:248px;padding:12px;display:flex;flex-direction:column;gap:4px">'
            '<b style="font-weight:500;line-height:18px">Discard this recording?</b>'
            f'<p style="margin:0;{CAPTION}">{time} of video and audio will be deleted. This can’t be undone.</p>'
            f'<div style="display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-top:8px">'
            f'<span style="{MONO_SM};color:var(--text-tertiary);margin-right:auto">esc keeps</span>{keep}{drop}</div></div>')


# ---------------------------------------------------------------- 06 Processing (360x200)
def processing(h=None, step='Transcribing', pct=64, quote='“…e então decidimos mover o lançamento”'):
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=0)
    cancel = hit(h, 'cancel', kc('CANCEL'), r=12, g=3, pos='tl')
    if pct is None:
        # indeterminate: a 30% segment loops (spec 3.9); frozen mid-track in the static card
        bar = '<div class="progress indet" style="flex:1"><i style="animation:none;margin-left:36%"></i></div>'
        pct_txt, eta = '', ''
        quote_html = f'<span style="flex:1;min-width:0;{CAPTION}">The transcript starts in a moment.</span>'
    else:
        bar = f'<div class="progress" style="flex:1"><i style="width:{pct}%"></i></div>'
        pct_txt, eta = f'{pct}%', '~0:38 left'
        quote_html = f'<i style="flex:1;min-width:0;color:var(--text-secondary);font-size:12px;line-height:16px">{quote}</i>'
    return ('<div class="popup" style="height:200px;gap:4px">'
            f'<div class="hdr">{wordmark(tag=False)}{close}</div>'
            f'<span class="kr-label" style="color:var(--focus)">{step}</span>'
            '<b style="font-weight:500">meeting-2026-11-27.webm · 12:47</b>'
            f'<div style="display:flex;align-items:center;gap:8px;height:16px">{bar}'
            f'<span style="font:400 12px/16px var(--font-mono);color:var(--text-secondary);width:32px;text-align:right">{pct_txt}</span></div>'
            f'<div style="display:flex;justify-content:space-between;{CAPTION}">'
            f'<span>whisper · base · pt-BR</span><span>{eta}</span></div>'
            f'<div style="margin-top:auto;display:flex;align-items:center;gap:12px">{quote_html}{cancel}</div></div>')


# ---------------------------------------------------------------- 07 Done (360x480)
SEGS = [('00:00:02', 'Bom dia a todos, vamos começar pela revisão do roadmap.'),
        ('00:00:09', 'O primeiro ponto é o lançamento do app de gravação.'),
        ('00:00:21', 'A transcrição roda local com o whisper, nada sai da máquina.'),
        ('00:00:34', 'Precisamos fechar o <u>design do pop-up</u> até sexta.')]
WELL_H = 168   # 12 + search 28 + 6 + two 44px segments + 6 + one 22px line: the cut falls on a line edge


def _scroll_thumb(top, height, right=3):
    return (f'<i aria-hidden="true" style="position:absolute;right:{right}px;top:{top}px;width:6px;height:{height}px;border-radius:3px;'
            'background:var(--text-secondary);opacity:.35"></i>')


def done(h=None, search=None, state='ok', lang_banner=False):
    """state: 'ok' · 'failed' (whisper stopped) · 'noaudio' (ffmpeg could not extract the audio)."""
    gear = hit(h, 'settings', iconbtn('sliders', 'Settings'), r=8, g=0, pos='tl')
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=0)
    failed = state != 'ok'
    if failed:
        head = (f'<span style="display:flex;color:var(--rec)">{ic("circle-x")}</span><b style="{TITLE}">Not transcribed</b>'
                f'<span style="{CAPTION}">12:47 · video saved</span>')
    else:
        head = (f'<span class="ok" style="display:flex">{ic("circle-check")}</span><b style="{TITLE}">Ready</b>'
                f'<span style="{CAPTION}">12:47 · 1,842 words</span>')
    if failed:
        title, desc = {'failed': ('Transcription failed', 'whisper stopped at 41%: not enough memory for the medium model.'),
                       'noaudio': ('Couldn’t extract the audio', 'ffmpeg exited with an error. The video file is safe.')}[state]
        retry = hit(h, 'retry', kc('RETRY', 'sm'), r=11, g=3)
        smaller = hit(h, 'smaller', '<span style="color:var(--focus)">Use a smaller model</span>', r=6, g=3, pos='r') if state == 'failed' else ''
        body = (f'<div style="height:{WELL_H}px;box-sizing:border-box" class="well">'
                '<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center;padding:0 12px">'
                f'{ic("alert", "width:20px;height:20px;color:var(--warning)")}'
                f'<b style="font-weight:500;margin-top:4px">{title}</b><span style="{CAPTION}">{desc}</span>'
                f'<div style="display:flex;align-items:center;gap:12px;margin-top:8px">{retry}{smaller}</div></div></div>')
    else:
        field = f'<div class="search">{ic("search")}{search or "Search transcript"}</div>'
        if search:
            field = f'<div class="search" style="color:var(--text-primary)">{ic("search", "color:var(--text-tertiary)")}{search}</div>'
        field = hit(h, 'search', field, r=7, g=3, blk=True, pos='tl')
        segs = SEGS
        if search:
            segs = [(t, x.replace(search, f'<mark style="background:rgba(255,180,60,.4);color:inherit;border-radius:2px">{search}</mark>'))
                    for t, x in SEGS if search in x]
        rows = ''
        for i, (t, x) in enumerate(segs):
            active = ' active' if i == (0 if search else 1) else ''
            row = f'<div class="seg{active}"><time>{t}</time><span>{x}</span></div>'
            rows += hit(h, f'seg{i}', row, r=6, g=1, blk=True, pos='tl')
        if search and not segs:
            rows = (f'<div style="flex:1;display:grid;place-items:center;text-align:center;{CAPTION}">'
                    f'<span>No matches for “{search}”<br>Try fewer letters.</span></div>')
        banner = ''
        if lang_banner:
            rerun = hit(h, 'rerun', f'<span style="display:flex;align-items:center;gap:2px;color:var(--focus);font-weight:500">Re-run as…{ic("down", "width:12px;height:12px")}</span>', r=6, g=2, pos='r')
            banner = (f'<div style="display:flex;align-items:center;gap:6px;min-height:24px;padding:0 8px;border-radius:4px;'
                      f'background:rgba(47,107,255,.08);{CAPTION}">{ic("info", "width:12px;height:12px;color:var(--info)")}'
                      f'<span style="flex:1">Detected PT · 42% sure</span>{rerun}</div>')
        thumb = '' if (search or not rows) else _scroll_thumb(44, 64)
        body = (f'<div class="well fx-clip-ok" style="position:relative;height:{WELL_H}px;box-sizing:border-box;overflow:hidden">'
                f'{field}{banner}{rows}{thumb}</div>')
    k = knob('Export format', ['TXT', 'SRT', 'VTT', 'MD'], 1, 56)
    dim = 'opacity:.4;' if failed else ''
    fknob = hit(h, 'format', f'<span style="display:block;width:140px;{dim}">{k}</span>', r=40, g=0, pos='l')
    exports = hit(h, 'export', kc('SAVE', disabled=failed), r=12, g=3, pos='bl')
    copy = hit(h, 'copy', kc('COPY', 'orange', disabled=failed), r=12, g=3, pos='b')
    link = 'display:flex;gap:6px;align-items:center'
    openv = hit(h, 'open', f'<span style="{link}">{ic("play")}Open video</span>', r=6, g=3, pos='l')
    folder = hit(h, 'folder', f'<span style="{link}">{ic("folder")}Show in folder</span>', r=6, g=3, pos='r')
    newrec = hit(h, 'newrec', kc('NEW REC', 'red', led=True), r=12, g=3, pos='br')
    return (f'<div class="popup" style="height:{DONE_H}px;gap:12px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:8px">{head}</div>'
            f'<div style="display:flex;gap:4px">{gear}{close}</div></div>'
            f'{body}'
            '<div style="display:flex;flex-direction:column;gap:8px"><span class="kr-label">Export</span>'
            f'<div style="display:flex;justify-content:center">{fknob}</div>'
            f'<div style="display:flex;gap:8px;justify-content:center;align-items:center">{exports}{copy}{newrec}</div></div>'
            f'<div style="display:flex;gap:16px;color:var(--focus);margin-top:auto;justify-content:center">{openv}{folder}</div></div>')


# ---------------------------------------------------------------- 08 Settings (360x520, scrolls)
def _model(h, key, name, size, note, state, on=False, pct=38, msg='', tone='warning'):
    """state: ok · get · getdis (GET disabled) · dl (downloading) · none (no trailing control)."""
    radio = f'<span class="r {"on" if on else ""}"></span>'
    if state == 'ok':
        tail = f'<span class="ok" style="display:flex">{ic("check")}</span>'
    elif state in ('get', 'getdis'):
        tail = hit(h, 'get_' + name, kc('GET', 'sm', disabled=state == 'getdis'), r=11, g=2, pos='l')
    elif state == 'none':
        tail = ''
    else:  # downloading: bar, percent and cancel (spec 4.8)
        cancel = hit(h, 'cancel_' + name, iconbtn('x', 'Cancel download'), r=7, g=0, pos='tr')
        tail = ('<span style="display:flex;align-items:center;gap:6px">'
                f'<span class="progress" style="display:block;width:44px"><i style="width:{pct}%"></i></span>'
                f'<span style="font:400 11px/14px var(--font-mono);color:var(--text-secondary)">{pct}%</span>{cancel}</span>')
    tail = f'<span style="display:flex;justify-content:flex-end;min-width:32px">{tail}</span>'
    row = f'<div class="model">{radio}<span class="n">{name}</span><span class="s">{size}</span><span class="d">{note}</span>{tail}</div>'
    row = hit(h, key, row, r=7, g=2, blk=True, pos='tl')
    if msg:
        row += f'<div style="margin:-2px 0 6px">{note_line(msg, tone, indent=22)}</div>'
    return row


def _keys(h, key, label, combo, recording=False, warn=''):
    if recording:
        field = ('<span style="display:flex;align-items:center;gap:2px;height:32px;padding:0 12px;border-radius:6px;box-sizing:border-box;'
                 'background:var(--surface-sunken);box-shadow:inset 0 0 0 1px var(--focus);color:var(--text-secondary)">'
                 'Press keys…<span style="width:2px;height:14px;background:var(--focus)"></span></span>')
    else:
        field = '<span style="display:flex;gap:4px">' + ''.join(kc(k, 'sm') for k in combo) + '</span>'
    field = hit(h, key, field, r=11, g=3, pos='l')
    w = f'<div style="margin-top:-2px">{note_line(warn, "warning")}</div>' if warn else ''
    return (f'<div style="display:flex;align-items:center;gap:8px;min-height:36px"><span style="flex:1">{label}</span>{field}</div>{w}')


def _row(label, ctl, min_h=28):
    return (f'<div style="display:flex;align-items:center;gap:8px;min-height:{min_h}px">'
            f'<span style="flex:1;min-width:0">{label}</span>{ctl}</div>')


def _link_row(h, key, label, value):
    ctl = (f'<span style="display:flex;align-items:center;gap:4px;color:var(--text-secondary)">'
           f'<span style="{MONO_SM}">{value}</span>{ic("right")}</span>')
    return hit(h, key, _row(label, ctl, 32), r=6, g=2, blk=True, pos='tl')


def settings(h=None, view='top', size_state=None, rec_pause=False, warn_pause='', translate=False, sel='base',
             small='get', medium='dl', large='get', msgs=None, overlay='', warn_start=''):
    """view: 'top', 'bottom' (scrolled to the end) or an int scroll offset in px.
    msgs: {model name: (caption, tone)} shown under a model row."""
    msgs = msgs or {}
    back = f'<span style="display:flex;align-items:center;gap:2px;color:var(--focus)">{ic("left")}Back</span>'
    back = hit(h, 'back', back, r=6, g=3, pos='t')

    def m(key, name, size, note, state, pct=38):
        msg, tone = msgs.get(name, ('', 'warning'))
        return _model(h, key, name, size, note, state, sel == name, pct=pct, msg=msg, tone=tone)

    rows = (m('row_tiny', 'tiny', '75 MB', 'fastest', 'ok') +
            m('row_base', 'base', '142 MB', 'balanced', 'ok') +
            m('row_small', 'small', '466 MB', 'better', small, 38) +
            m('row_medium', 'medium', '1.5 GB', 'best', medium, 61) +
            m('row_large', 'large-v3', '2.9 GB', 'max', large))
    lang = hit(h, 'language', select('Auto-detect', 210, open_='lang' in overlay), r=8, g=3, pos='tl')
    chk_row = _row('Translate to English', hit(h, 'translate', toggle(translate, label='Translate to English'), r=8, g=1, pos='l'))
    keys = (_keys(h, 'k_start', 'Start / Stop', ('⌘', '⇧', 'R'), warn=warn_start) +
            _keys(h, 'k_pause', 'Pause / Resume', ('⌘', '⇧', 'P'), recording=rec_pause, warn=warn_pause) +
            _keys(h, 'k_marker', 'Marker', ('⌘', '⇧', 'M')) +
            _keys(h, 'k_show', 'Show / Hide', ('⌘', '⇧', 'K')))
    change = hit(h, 'change', kc('CHANGE', 'sm'), r=11, g=3, pos='l')
    fmt = hit(h, 'format', select('MP4', open_='fmt' in overlay), r=8, g=3, pos='t')
    qual = hit(h, 'quality', select('High'), r=8, g=3, pos='t')

    def grow(key, label, ctl, round_=999):
        return _row(label, hit(h, key, ctl, r=round_, g=3, pos='l'))

    general = (grow('launch', 'Launch at login', toggle(True, label='Launch at login'), 8) +
               grow('hide', 'Hide pop-up in capture', toggle(True, label='Hide pop-up in capture'), 8) +
               grow('uilang', 'App language', select('English'), 8) +
               '<div class="hw-ch" style="margin-top:8px">'
               + hit(h, 'countdown', f'<div class="hw-unit" style="width:148px;padding-top:4px"><span class="hw-eng">Countdown</span>{knob("Countdown", ["off", "3 s", "5 s", "10 s"], 1)}</div>', r=12, g=2, pos='tl')
               + hit(h, 'theme', f'<div class="hw-unit" style="width:148px;padding-top:4px"><span class="hw-eng">Theme</span>{knob("Theme", ["Auto", "Light", "Dark"], 0)}</div>', r=12, g=2, pos='tr')
               + '</div>')
    sec = 'display:flex;flex-direction:column;gap:4px'
    folder_txt = f'<span style="{MONO_SM};color:var(--text-secondary)">~/Movies/KEYREC</span>'
    content = (f'<div style="display:flex;flex-direction:column"><span class="kr-label" style="margin-bottom:4px">Model</span>{rows}</div>'
               f'<div style="{sec}">{_row("<span class=kr-label>Language</span>", lang)}{chk_row}</div>'
               f'<div style="{sec}"><span class="kr-label">Hotkeys</span>{keys}</div>'
               f'<div style="{sec}"><span class="kr-label">Output</span>'
               f'{_row(folder_txt, change, 40)}'
               '<div style="display:flex;gap:16px;align-items:center">'
               f'<span style="display:flex;gap:8px;align-items:center"><span style="color:var(--text-secondary)">Format</span>{fmt}</span>'
               f'<span style="display:flex;gap:8px;align-items:center"><span style="color:var(--text-secondary)">Quality</span>{qual}</span></div></div>'
               f'<div style="{sec}"><span class="kr-label">General</span>{general}</div>'
               f'<div style="{sec}"><span class="kr-label">Library</span>{_link_row(h, "library", "Recordings", "14 · 3.2 GB")}</div>'
               f'<div style="{sec}"><span class="kr-label">About</span>{_link_row(h, "about", "KEYREC", "1.0.0")}</div>')
    viewport, th = 436, 196
    if view == 'top':
        pos, thumb_top = 'top:0', 4
    elif view == 'bottom':
        pos, thumb_top = 'bottom:0', viewport - 4 - th
    else:
        pos, thumb_top = f'top:{-int(view)}px', 4 + int(int(view) * 0.416)
    return (f'<div class="popup" style="position:relative;height:{SET_H}px;gap:12px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}'
            f'<b style="{TITLE}">Settings</b></div></div>'
            f'<div class="fx-clip-ok" style="position:relative;height:{viewport}px;margin:0 -16px;overflow:hidden">'
            f'<div style="position:absolute;left:0;right:0;{pos};display:flex;flex-direction:column;gap:20px;padding:0 20px 32px 16px">{content}</div>'
            f'{_scroll_thumb(thumb_top, th)}</div>{overlay}</div>')


def language_menu(h=None, top=296):
    """Open language list in Settings: search on top, recent first, then all 99 (plan 03 §3.2)."""
    search = hit(h, 'lsearch', f'<div class="search" style="margin:2px 2px 4px">{ic("search")}Search languages</div>', r=7, g=0, blk=True, pos='l')
    items = [('lauto', ck('Auto-detect', True)), '-', ('label', 'Recent'), ('lpt', ck('Português (Brasil)')), ('len', ck('English')),
             '-', ('label', 'All languages'), ('laf', ck('Afrikaans')), ('lsq', ck('Albanian')), ('lam', ck('Amharic'))]
    lst = menu_list(items, width=210, h=h, cls='fx-clip-ok',
                    style=f'position:absolute;right:20px;top:{top}px;z-index:5;max-height:212px;overflow:hidden')
    return lst.replace('role="menu"', 'role="listbox" data-lang', 1).replace('">', '">' + search, 1)


def format_menu(h=None, top=0):
    items = [('fmp4', ck('MP4', True), ''), ('fwebm', ck('WebM'), '')]
    lst = menu_list(items, width=120, h=h, style=f'position:absolute;left:74px;top:{top}px;z-index:5')
    return lst.replace('role="menu"', 'role="listbox" data-fmt', 1)


# ---------------------------------------------------------------- 09 Permissions (360x440)
def permissions(h=None, screen=False, mic=False, foot='disabled'):
    def row(icon, name, desc, key, granted, border=''):
        if granted:
            slot = (f'<span style="display:flex;gap:4px;align-items:center;justify-content:flex-end;min-width:56px;{CAPTION}">'
                    f'<span class="ok" style="display:flex">{ic("check", "width:12px;height:12px")}</span>Granted</span>')
        else:
            slot = f'<span style="display:flex;justify-content:flex-end;min-width:56px">{hit(h, key, kc("ALLOW"), r=12, g=3, pos="tl")}</span>'
        return (f'<div style="display:flex;align-items:center;gap:8px;height:56px;padding:0 12px;{border}">'
                f'<span style="display:flex;color:var(--text-secondary)">{ic(icon)}</span><div style="flex:1;min-width:0">'
                f'<b style="display:block;font-weight:500">{name}</b><span style="display:block;{CAPTION};white-space:nowrap">{desc}</span></div>{slot}</div>')

    if foot == 'relaunch':
        buttons = hit(h, 'relaunch', kc('Relaunch KEYREC', 'blue', extra=' style="padding:0 16px 9px"'), r=12, g=4)
    elif foot == 'continue':
        buttons = hit(h, 'continue', kc('CONTINUE', 'green'), r=12, g=4)
    else:
        buttons = kc('CONTINUE', 'green', disabled=True)
    return (f'<div class="popup" style="height:{PERM_H}px;gap:16px">'
            f'<div style="display:flex;justify-content:center">{wordmark(tag=True)}</div>'
            '<div><b style="display:block;font:500 22px/28px var(--font-display);letter-spacing:-.22px">Two quick permissions</b>'
            '<p style="margin:4px 0 0;color:var(--text-secondary);line-height:18px">KEYREC records and transcribes on this Mac. Nothing leaves your computer.</p></div>'
            '<div style="display:flex;flex-direction:column;gap:8px"><div style="border-radius:10px;background:var(--surface-sunken)">'
            + row('monitor', 'Screen Recording', 'Needed to capture screen &amp; windows', 'allow_screen', screen)
            + row('mic', 'Microphone', 'Needed to record your voice', 'allow_mic', mic, 'border-top:1px solid var(--border-hairline)')
            + '</div><span style="font-size:11px;line-height:14px;color:var(--text-tertiary)">System audio uses ScreenCaptureKit (macOS 13+)</span></div>'
            f'<div style="display:flex;justify-content:flex-end;margin-top:auto">{buttons}</div></div>')


# ---------------------------------------------------------------- 09b First-run model (Windows and Linux, 360x440)
def first_model(h=None, state='pick'):
    """spec 4.9: on Windows and Linux the first run skips permissions and asks for a model:
    a mini version of the 4.8 model list with base recommended. state: pick · dl · nospace."""
    rec = '' if state == 'dl' else '<span style="color:var(--focus);font-weight:500">recommended</span>'
    base_state = {'pick': 'none', 'dl': 'dl', 'nospace': 'none'}[state]
    msg = 'Needs 157 MB free. 90 MB left on C:.' if state == 'nospace' else ''
    rows = (_model(h, 'row_tiny', 'tiny', '75 MB', 'fastest', 'none') +
            _model(h, 'row_base', 'base', '142 MB', rec, base_state, True, pct=38, msg=msg) +
            _model(h, 'row_small', 'small', '466 MB', 'better', 'none'))
    if state == 'pick':
        foot_txt = 'Downloads 142 MB once.'
        cont = hit(h, 'continue', kc('CONTINUE', 'green'), r=12, g=4)
    elif state == 'dl':
        foot_txt = 'Downloading base · 54 of 142 MB'
        cont = kc('CONTINUE', 'green', disabled=True)
    else:
        foot_txt = 'Free some space or pick tiny.'
        cont = kc('CONTINUE', 'green', disabled=True)
    return (f'<div class="popup" style="height:{MODEL_H}px;gap:16px">'
            f'<div style="display:flex;justify-content:center">{wordmark(tag=True)}</div>'
            '<div><b style="display:block;font:500 22px/28px var(--font-display);letter-spacing:-.22px">Pick a transcription model</b>'
            '<p style="margin:4px 0 0;color:var(--text-secondary);line-height:18px">Whisper runs on this computer. You can switch models later in Settings.</p></div>'
            f'<div style="padding:4px 12px;border-radius:10px;background:var(--surface-sunken)">{rows}</div>'
            f'<div style="display:flex;align-items:center;gap:12px;margin-top:auto"><span style="flex:1;{CAPTION}">{foot_txt}</span>{cont}</div></div>')


# ---------------------------------------------------------------- toasts (3.7)
def toast(tone, title, desc, action=None, h=None, icon=None):
    var, default_icon = TONES[tone]
    act = ''
    if action:
        acts = action if isinstance(action, (list, tuple)) else [action]
        keys = ['action', 'action2', 'action3']
        act = ' · '.join(hit(h, keys[i], f'<a>{a}</a>', r=6, g=3, pos='b') for i, a in enumerate(acts))
        act = f'<span style="display:block;margin-top:4px">{act}</span>'
    return (f'<div class="toast" style="--tone:{var}" role="status">{ic(icon or default_icon)}<div><b>{title}</b>'
            f'<p>{desc}{act}</p></div></div>')


# ---------------------------------------------------------------- Library (inside Settings, 360x520) · plan 04 §4.4
LIB = [('Today', [('meeting-2026-11-27', '12:47', '1,842 words · pt-BR', 'ok'),
                  ('demo-onboarding', '03:05', '402 words · en', 'ok')]),
       ('This week', [('standup-2026-11-24', '15:20', 'Not transcribed', 'none'),
                      ('interview-draft', '41:08', 'File missing', 'missing')]),
       ('Earlier', [('kickoff-2026-10-30', '58:12', '7,904 words · pt-BR', 'ok')])]


def library(h=None, menu_open=False, empty=False):
    back = hit(h, 'back', f'<span style="display:flex;align-items:center;gap:2px;color:var(--focus)">{ic("left")}Back</span>', r=6, g=3, pos='t')
    search = hit(h, 'search', f'<div class="search" style="background:var(--surface-sunken)">{ic("search")}Search recordings and transcripts</div>', r=7, g=3, blk=True, pos='tl')
    body = ''
    if empty:
        body = (f'<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center">'
                f'{ic("folder", "width:20px;height:20px;color:var(--text-secondary)")}'
                '<b style="font-weight:500;margin-top:4px">No recordings yet</b>'
                f'<span style="{CAPTION}">Press REC or ⌘⇧R to make the first one.</span></div>')
    else:
        n = 0
        for group, items in LIB:
            body += f'<span class="kr-label" style="margin-top:8px">{group}</span>'
            for name, dur, sub, st in items:
                dim = 'color:var(--text-secondary)' if st == 'missing' else ''
                subc = {'ok': 'var(--text-secondary)', 'none': 'var(--text-secondary)', 'missing': 'var(--text-secondary)'}[st]
                lead = {'ok': '', 'none': ic('info', 'width:12px;height:12px;color:var(--info)'),
                        'missing': ic('alert', 'width:12px;height:12px;color:var(--warning)')}[st]
                more = hit(h, f'more{n}', iconbtn('more', 'Actions', expanded=(menu_open and n == 0) if n == 0 else None), r=7, g=0)
                active = 'background:rgba(47,107,255,.08);' if (menu_open and n == 0) else ''
                thumb = (f'<span style="position:relative;width:56px;height:32px;flex:none;border-radius:4px;background:var(--surface-sunken);'
                         f'box-shadow:inset 0 0 0 1px var(--border-hairline)"><span style="position:absolute;right:4px;bottom:2px;'
                         f'font:400 10px/12px var(--font-mono);color:var(--text-secondary)">{dur}</span></span>')
                row = (f'<div style="display:flex;align-items:center;gap:12px;height:48px;padding:0 4px 0 8px;border-radius:6px;{active}">{thumb}'
                       f'<span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px">'
                       f'<b style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;{dim}">{name}</b>'
                       f'<span style="display:flex;align-items:center;gap:4px;font-size:11px;line-height:14px;color:{subc}">{lead}{sub}</span></span>{more}</div>')
                body += hit(h, f'row{n}', row, r=8, g=1, blk=True, pos='tl')
                n += 1
    overlay = ''
    if menu_open:
        items = [('mopen', 'Open transcript'), ('mvideo', 'Open video'), ('mfolder', 'Show in folder'), ('mcopy', 'Copy transcript'),
                 ('mrerun', 'Re-transcribe…'), '-', ('mtrash', 'Move to Trash')]
        overlay = menu_list(items, width=200, h=h, style='position:absolute;right:20px;top:160px;z-index:5')
    folder = hit(h, 'folder', f'<span style="display:flex;gap:6px;align-items:center;color:var(--focus)">{ic("folder")}Open recordings folder</span>', r=6, g=3, pos='r')
    return (f'<div class="popup" style="position:relative;height:{SET_H}px;gap:8px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}<b style="{TITLE}">Recordings</b></div>'
            f'<span style="{MONO_SM};color:var(--text-secondary)">{"0" if empty else "14 · 3.2 GB"}</span></div>'
            f'{search}<div style="flex:1;min-height:0;display:flex;flex-direction:column;gap:2px">{body}</div>'
            f'<div style="display:flex;justify-content:center;padding-top:4px">{folder}</div>{overlay}</div>')


# ---------------------------------------------------------------- About and updates (inside Settings, 360x440) · plan 04 §5.3
def about(h=None, state='current'):
    back = hit(h, 'back', f'<span style="display:flex;align-items:center;gap:2px;color:var(--focus)">{ic("left")}Back</span>', r=6, g=3, pos='t')
    if state == 'available':
        status = (f'<div style="display:flex;align-items:center;gap:8px">{ic("info", "color:var(--info)")}'
                  '<b style="flex:1;font-weight:500">Version 1.1.0 is ready</b></div>'
                  '<div class="well" style="gap:4px;padding:12px;font-size:12px;line-height:16px;color:var(--text-secondary)">'
                  '<span>· Faster transcription on Apple silicon</span><span>· Search keeps your place in long transcripts</span>'
                  '<span>· Fixes the meter freezing after sleep</span></div>'
                  f'<span style="{CAPTION}">Installs when KEYREC restarts. Never during a recording.</span>')
        action = hit(h, 'restart', kc('RESTART TO UPDATE', 'blue', extra=' style="padding:0 16px 9px"'), r=12, g=4)
    else:
        status = (f'<div style="display:flex;align-items:center;gap:8px"><span class="ok" style="display:flex">{ic("circle-check")}</span>'
                  f'<b style="flex:1;font-weight:500">Up to date</b><span style="{CAPTION}">checked 10 min ago</span></div>')
        action = hit(h, 'check', kc('CHECK NOW'), r=12, g=4)
    chan = hit(h, 'channel', select('Stable'), r=8, g=3, pos='l')
    auto = hit(h, 'auto', toggle(True, label='Download updates automatically'), r=8, g=1, pos='l')
    links = ('<span style="display:flex;gap:12px;font-size:11px;line-height:14px;white-space:nowrap">'
             + hit(h, 'notes', '<span style="color:var(--focus)">Release notes</span>', r=6, g=2, pos='b')
             + hit(h, 'licenses', '<span style="color:var(--focus)">Licenses</span>', r=6, g=2, pos='b') + '</span>')
    return (f'<div class="popup" style="height:{PERM_H}px;gap:16px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}<b style="{TITLE}">About</b></div></div>'
            '<div style="display:flex;align-items:center;gap:12px">'
            f'{wordmark(tag=False)}<span style="display:flex;flex-direction:column;gap:2px"><b style="font-weight:500">KEYREC 1.0.0</b>'
            f'<span style="{CAPTION}">whisper.cpp 1.9.6</span></span></div>'
            f'<div style="display:flex;flex-direction:column;gap:8px">{status}{links}</div>'
            f'<div class="fx-clip-ok" style="display:flex;flex-direction:column;gap:4px"><span class="kr-label">Updates</span>'
            f'{_row("Channel", chan)}{_row("Download updates automatically", auto)}</div>'
            f'<div style="display:flex;justify-content:flex-end;margin-top:auto">{action}</div></div>')


# ---------------------------------------------------------------- OS chrome around the pop-up (context, not app screens)
def tray_svg(kind='closed', size=16):
    """Ícone da bandeja: uma tecla c (docs/design/MARCA.md §3), igual em macOS, Windows e Linux.
    closed: tecla branca, LED apagado (app em segundo plano, pop-up fechado)
    open: tecla vermelha, LED aceso (pop-up aberto)
    recording: tecla vermelha, LED piscando (duration-pulse 1600 ms)
    transcribing: tecla branca com o arco no canto (no máximo 4 quadros por segundo, plano 04 §3.2)"""
    red = kind in ('open', 'recording')
    top, side, ink = ('#F0453A', '#9E1A13', '#FFFFFF') if red else ('#F4F3F0', '#B4B2AC', '#3A3A3E')
    edge = '' if red else ' stroke="rgba(0,0,0,.5)" stroke-width=".75"'
    body = (f'<rect x="1.5" y="1.5" width="13" height="13.5" rx="3" fill="{side}"{edge}/>'
            f'<rect x="2.5" y="2" width="11" height="10.5" rx="2.5" fill="{top}"/>'
            f'<text x="7.6" y="10" text-anchor="middle" font-family="Sora, sans-serif" font-weight="400" font-size="7" fill="{ink}">c</text>')
    if red:
        blink = ('<animate attributeName="opacity" values="1;.15;1" dur="1.6s" repeatCount="indefinite"/>'
                 if kind == 'recording' else '')
        body += (f'<circle cx="11" cy="4.6" r="2" fill="#FFB3AB" opacity=".55">{blink}</circle>'
                 f'<circle cx="11" cy="4.6" r="1.2" fill="#FFFFFF">{blink}</circle>')
    elif kind == 'transcribing':
        body += ('<circle cx="13" cy="3" r="3" fill="var(--surface-raised)"/>'
                 '<path d="M13 0.8a2.2 2.2 0 1 1-2.2 2.2" fill="none" stroke="var(--text-primary)" stroke-width="1.2" stroke-linecap="round"/>')
    return f'<svg width="{size}" height="{size}" viewBox="0 0 16 16" aria-hidden="true" style="flex:none">{body}</svg>'


def menubar(h=None, state='closed', time=None, os='mac', width=360):
    """state: closed (pop-up fechado) · open (pop-up aberto) · recording · transcribing."""
    kind = state if state in ('open', 'recording', 'transcribing') else 'closed'
    title = f'<span style="{MONO_SM}">{time}</span>' if time and os == 'mac' else ''
    tray = f'<span style="display:flex;align-items:center;gap:6px;height:20px;padding:0 4px">{tray_svg(kind)}{title}</span>'
    tray = hit(h, 'tray', tray, r=6, g=2, pos='b')
    if os == 'win':
        left = '<span style="color:var(--text-secondary)">Barra de tarefas</span>'
        clock = '<span>19:46</span>'
    elif os == 'linux':
        left = '<span style="color:var(--text-secondary)">Atividades</span>'
        clock = '<span>sex 27 nov 19:46</span>'
    else:
        left = '<span style="color:var(--text-secondary)">Preview&#8195;File&#8195;Edit</span>'
        clock = '<span>Fri 27 Nov&#8195;19:46</span>'
    return (f'<div class="fx-bar" style="width:{width}px">{left}'
            f'<span style="margin-left:auto;display:flex;align-items:center;gap:12px">{tray}{clock}</span></div>')


def tray_menu(h=None, state='idle', os='mac'):
    """Right click on the tray icon (DESIGN_SPEC §5). The real menu is native; this is the reference for items and states."""
    mod = '⌘⇧' if os == 'mac' else 'Ctrl+Shift+'
    if state == 'recording':
        items = [('start', 'Stop recording', f'{mod}R'), ('pause', 'Pause', f'{mod}P'), '-',
                 ('last', 'Open last transcript'), ('settings', 'Settings…', '', 'dis'), '-', ('quit', 'Quit KEYREC')]
    elif state == 'first':
        items = [('start', 'Start recording', f'{mod}R'), ('pause', 'Pause', f'{mod}P', 'dis'), '-',
                 ('last', 'Open last transcript', '', 'dis'), ('settings', 'Settings…'), '-', ('quit', 'Quit KEYREC')]
    else:
        items = [('start', 'Start recording', f'{mod}R'), ('pause', 'Pause', f'{mod}P', 'dis'), '-',
                 ('last', 'Open last transcript'), ('settings', 'Settings…'), '-', ('quit', 'Quit KEYREC')]
    return menu_list(items, width=220, h=h)
