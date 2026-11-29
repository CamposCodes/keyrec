"""KEYREC screens for the flow cards.

Same markup and classes as the design system previews (bundle.css), at the window sizes of
DESIGN_SPEC section 4. Where an existing preview diverges from the spec (listed in fluxos.md),
the spec wins here. `h` maps a control key to a badge tag, or (tag, position), to mark a click.
"""

ICONS = {
    'sliders': '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'down': '<path d="m6 9 6 6 6-6"/>',
    'left': '<path d="m15 18-6-6 6-6"/>',
    'check': '<path d="M20 6 9 17l-5-5"/>',
    'monitor': '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    'mic': '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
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
}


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


def iconbtn(name, label):
    return f'<button class="iconbtn" tabindex="-1" aria-label="{label}">{ic(name)}</button>'


def wordmark(tag=True):
    # K E Y R E C: the R is blue-glass, the C is red with its LED
    caps = (kc('K', 'sm') + kc('E', 'sm') + kc('Y', 'sm') + kc('R', 'sm blue') + kc('E', 'sm') +
            kc('C', 'sm red', led=True))
    t = '<div class="tag">Transcription &amp; Recording</div>' if tag else ''
    return f'<div class="wordmark" role="img" aria-label="KEYREC"><div class="caps">{caps}</div>{t}</div>'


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


def toggle(on=True, disabled=False, label='Switch', md=False):
    # the old pill toggle is gone: every on/off is the knurled pin switch (static in the cards)
    return hwkit.pin(on, label, md=md, static=True, disabled=disabled)


def knob(label, values, index, size=52):
    return hwkit.knob(label, values, index, size=size, static=True)


def select(text, width=None):
    w = f'width:{width}px;justify-content:space-between;' if width else ''
    return (f'<span style="display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:6px;'
            f'background:var(--surface-sunken);white-space:nowrap;{w}">{text} {ic("down", "color:var(--text-secondary)")}</span>')


# ---------------------------------------------------------------- 01 Idle (360x220)
def idle(h=None, source=('Screen', 'Display 1'), mic_on=True, sys_on=True, sys_disabled=False):
    gear = hit(h, 'settings', iconbtn('sliders', 'Settings'), r=8, g=2)
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=2)
    src = (f'<div style="display:flex;align-items:center;gap:6px;color:var(--text-secondary)">{ic("monitor")}'
           f'<b style="flex:1;font-weight:500;color:var(--text-primary)">{source[0]} · {source[1]}</b>{ic("down")}</div>')
    src = hit(h, 'source', src, r=6, g=3, blk=True)

    def row(lbl, lit, dev, key, on, disabled=False):
        tg = hit(h, key, toggle(on, disabled, lbl), r=8, g=1, pos='l')
        return (f'<div style="display:flex;align-items:center;gap:8px">{tg}<span class="kr-label" style="width:28px">{lbl}</span>'
                f'<span style="flex:1;min-width:0;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{dev}</span>{meter(lit if on else 0, muted=not on)}</div>')

    rows = row('Mic', 6, 'MacBook Pro Mic', 'mic', mic_on) + row('Sys', 3, 'System Audio', 'sys', sys_on, sys_disabled)
    rec = hit(h, 'rec', kc('REC', 'lg red', led=True), r=16, g=5)
    return (f'<div class="popup" style="height:{IDLE_H}px;gap:8px">'
            f'<div class="hdr" style="min-height:50px">{wordmark()}<div style="display:flex;gap:4px">{gear}{close}</div></div>'
            f'<div style="display:flex;flex-direction:column;gap:6px">{src}{rows}</div>'
            f'<div style="display:flex;align-items:center;gap:12px">{rec}'
            f'<b style="flex:1;font:500 15px/20px var(--font-display)">Start recording</b>'
            f'<span style="font:400 12px/18px var(--font-mono);color:var(--text-tertiary)">⌘⇧R</span></div></div>')


# ---------------------------------------------------------------- 02 Sources (360x400)
def sources(h=None, mode='screen', sel=0, mic_on=True, sys_on=True):
    back = (f'<span style="display:flex;align-items:center;gap:2px;color:var(--focus)">{ic("left")}Back</span>')
    back = hit(h, 'back', back, r=6, g=3, pos='t')
    caps = ''
    for m in ('screen', 'window', 'region'):
        on = m == mode
        cap = kc(m.upper(), led=on, extra=' aria-pressed="true"' if on else '')
        caps += hit(h, m, cap, r=12, g=3, pos='l' if m == 'screen' else 'tr')
    names = {'screen': ('Display 1', 'Display 2'), 'window': ('Safari', 'Terminal'),
             'region': ('Display 1', 'Display 2')}[mode]
    thumbs = ''
    for i, nm in enumerate(names):
        outline = 'outline:2px solid var(--focus);outline-offset:2px;' if i == sel else ''
        color = 'var(--text-primary)' if i == sel else 'var(--text-secondary)'
        box = (f'<div style="width:148px;height:64px;border-radius:6px;background:linear-gradient(135deg,var(--surface-sunken),'
               f'var(--border-hairline));{outline}"></div>')
        box = hit(h, f'thumb{i}', box, r=9, g=3, pos='br')
        thumbs += (f'<div style="display:flex;flex-direction:column;gap:4px">{box}'
                   f'<span style="font-size:11px;color:{color}">{nm}</span></div>')
    def arow(eng, name, lit, key, on):
        dd = hit(h, key + '_dev', f'<span class="hw-sub" style="display:flex;align-items:center;gap:2px">{name}{ic("down", "width:12px;height:12px")}</span>', r=6, g=2, pos='b')
        tg = hit(h, key, toggle(on, label=eng, md=True), r=10, g=1, pos='r')
        return (f'<div class="hw-unit"><span class="hw-eng">{eng}</span>{tg}{meter(lit if on else 0, muted=not on)}{dd}</div>')

    done = hit(h, 'done', kc('DONE'), r=12, g=4)
    return (f'<div class="popup" style="height:{SRC_H}px;gap:8px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}'
            f'<b style="font:500 15px/20px var(--font-display)">Sources</b></div></div>'
            f'<div style="display:flex;flex-direction:column;gap:6px"><span class="kr-label">Capture</span>'
            f'<div class="kr-row">{caps}</div><div style="display:flex;gap:8px">{thumbs}</div></div>'
            f'<div class="hw-ch" style="padding-top:2px">'
            f'{arow("Mic", "MacBook Pro Mic", 6, "amic", mic_on)}{arow("System", "System Audio", 3, "asys", sys_on)}</div>'
            f'<div style="display:flex;justify-content:flex-end;margin-top:auto">{done}</div></div>')


# ---------------------------------------------------------------- 02b Region overlay
def region(h=None, size='640 × 400', width=576, height=300):
    enter = hit(h, 'enter', kc('↵', 'sm'), r=11, g=3, pos='tl')
    esc = hit(h, 'esc', kc('esc', 'sm'), r=11, g=3, pos='tr')
    box = ('<div style="position:absolute;left:150px;top:60px;width:276px;height:160px;background:rgba(255,255,255,.06);'
           'border:1px solid #fff;box-shadow:0 0 0 .5px rgba(0,0,0,.5)">'
           '<span style="position:absolute;left:8px;top:8px;padding:2px 6px;border-radius:4px;background:rgba(0,0,0,.7);'
           f'color:#fff;font:400 12px/18px var(--font-mono)">{size}</span></div>')
    drag = ''
    if h and h.get('drag'):
        drag = ('<span class="fx-hit" style="position:absolute;left:418px;top:212px;width:16px;height:16px;--r:999px;--g:3px">'
                '<i style="display:block;width:16px;height:16px;border-radius:50%;background:rgba(255,255,255,.85)"></i>'
                f'<i class="fx-badge br">{h["drag"]}</i></span>')
    bar = ('<div style="position:absolute;left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;'
           'padding:6px 12px;border-radius:999px;background:rgba(22,22,24,.8);color:#F2F2F4;font-size:11px;white-space:nowrap">'
           f'{enter}confirm {esc}cancel</div>')
    return (f'<div style="position:relative;width:{width}px;height:{height}px;border-radius:8px;overflow:visible;'
            'background:linear-gradient(135deg,#3B4A66,#1A1F2B)"><div style="position:absolute;inset:0;border-radius:8px;'
            f'background:rgba(0,0,0,.45)"></div>{box}{drag}{bar}</div>')


# ---------------------------------------------------------------- 03 Countdown (360x220)
def countdown(h=None, digit=3):
    esc = hit(h, 'esc', kc('esc', 'sm'), r=11, g=4)
    return ('<div class="popup" style="height:220px;align-items:center;justify-content:center">'
            f'<button class="kc lg is-pressed" tabindex="-1"><span style="font-size:28px">{digit}</span></button>'
            f'<div style="display:flex;align-items:center;gap:12px;color:var(--text-secondary)">Recording starts…{esc}'
            '<span style="font-size:11px;color:var(--text-tertiary)">cancel</span></div></div>')


# ---------------------------------------------------------------- 04/05 Recording pill (248x48)
def timer(time='00:12:47', paused=False):
    hh, mm, ss = time.split(':')
    p = ' paused' if paused else ''
    return f'<span class="timer sm{p}" role="timer"><b>{hh}</b><i>:</i><b>{mm}</b><i>:</i><b>{ss}</b></span>'


def pill(h=None, paused=False, time='00:12:47', lit=5, muted=False):
    more = hit(h, 'more', iconbtn('more', 'More'), r=7, g=1)
    stop = hit(h, 'stop', kc('■', 'sm red', led=True), r=10, g=2)
    if paused:
        resume = hit(h, 'resume', kc('▶', 'sm green'), r=10, g=2)
        return (f'<div class="pill"><span style="color:var(--warning)">{ic("pause")}</span>{timer(time, True)}'
                f'<span class="sr-only">Paused</span><span style="flex:1"></span>{resume}{stop}{more}</div>')
    pause = hit(h, 'pause', kc('II', 'sm'), r=10, g=2, pos='tl')
    bars = ''.join(f'<b class="{"" if muted or i > lit else "l"}"></b>' for i in range(1, 13))
    return (f'<div class="pill"><span class="rec-dot"></span>{timer(time)}'
            f'<div class="meter" style="width:38px;overflow:hidden" role="meter" aria-valuenow="{lit}" aria-valuemin="0" aria-valuemax="12">{bars}</div>'
            f'<span style="flex:1"></span>{pause}{stop}{more}</div>')


def menu(h=None, mute_mic='Mute mic', mute_sys='Mute system'):
    def item(key, text, kbd=''):
        k = f' <kbd>{kbd}</kbd>' if kbd else ''
        return hit(h, key, f'<div class="mi">{text}{k}</div>', r=7, g=0, blk=True, pos='l')

    return (f'<div class="menu" role="menu">{item("mutemic", mute_mic)}{item("mutesys", mute_sys)}'
            f'{item("marker", "Add marker", "⌘⇧M")}<div class="sep"></div>{item("discard", "Discard")}</div>')


# ---------------------------------------------------------------- 06 Processing (360x200)
def processing(h=None, step='Transcribing', pct=64, quote='“…e então decidimos mover o lançamento”'):
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=2)
    cancel = hit(h, 'cancel', kc('CANCEL'), r=12, g=3, pos='tl')
    if pct is None:
        bar = '<div class="progress indet" style="flex:1"><i></i></div>'
        pct_txt, eta, quote = '—', 'preparing', ''
    else:
        bar = f'<div class="progress" style="flex:1"><i style="width:{pct}%"></i></div>'
        pct_txt, eta = f'{pct}%', '~0:38 left'
    return ('<div class="popup" style="height:200px;gap:4px">'
            f'<div class="hdr">{wordmark(tag=False)}{close}</div>'
            f'<span class="kr-label" style="color:var(--focus)">{step}</span>'
            '<b style="font-weight:500">meeting-2026-11-27.mp4 · 12:47</b>'
            f'<div style="display:flex;align-items:center;gap:8px">{bar}'
            f'<span style="font:400 12px/16px var(--font-mono);color:var(--text-secondary);width:30px;text-align:right">{pct_txt}</span></div>'
            '<div style="display:flex;justify-content:space-between;font-size:11px;line-height:14px;color:var(--text-tertiary)">'
            f'<span>whisper · base · pt-BR</span><span>{eta}</span></div>'
            '<div style="margin-top:auto;display:flex;align-items:center;gap:12px">'
            f'<i style="flex:1;min-width:0;color:var(--text-secondary);font-size:12px;line-height:16px">{quote}</i>{cancel}</div></div>')


# ---------------------------------------------------------------- 07 Done (360x480)
SEGS = [('00:00:02', 'Bom dia a todos, vamos começar pela revisão do roadmap.'),
        ('00:00:09', 'O primeiro ponto é o lançamento do app de gravação.'),
        ('00:00:21', 'A transcrição roda local com o whisper, nada sai da máquina.'),
        ('00:00:34', 'Precisamos fechar o <u>design do pop-up</u> até sexta.')]


def done(h=None, search=None):
    gear = hit(h, 'settings', iconbtn('sliders', 'Settings'), r=8, g=2, pos='tl')
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=2)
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
    fknob = hit(h, 'format', f'<span style="display:block;width:150px">{knob("Export format", ["TXT", "SRT", "VTT", "MD"], 1, 56)}</span>', r=40, g=0, pos='l')
    exports = hit(h, 'export', kc('SAVE'), r=12, g=3, pos='tl')
    copy = hit(h, 'copy', kc('COPY', 'orange'), r=12, g=3)
    link = 'display:flex;gap:6px;align-items:center'
    openv = hit(h, 'open', f'<span style="{link}">{ic("play")}Open video</span>', r=6, g=3, pos='l')
    folder = hit(h, 'folder', f'<span style="{link}">{ic("folder")}Show in folder</span>', r=6, g=3, pos='r')
    newrec = hit(h, 'newrec', kc('NEW REC', 'red', led=True), r=12, g=4, pos='tr')
    return (f'<div class="popup" style="height:{DONE_H}px;gap:6px">'
            '<div class="hdr"><div style="display:flex;align-items:center;gap:6px">'
            f'<span class="ok">{ic("circle-check")}</span><b style="font:500 15px/20px var(--font-display)">Ready</b>'
            '<span style="font-size:11px;color:var(--text-secondary)">12:47 · 1,842 words</span></div>'
            f'<div style="display:flex;gap:4px">{gear}{close}</div></div>'
            f'<div class="well" style="height:150px;overflow:hidden">{field}{rows}</div>'
            '<div style="display:flex;flex-direction:column;gap:2px;margin-top:2px"><span class="kr-label">Export</span>'
            f'<div style="display:flex;justify-content:center">{fknob}</div>'
            f'<div style="display:flex;gap:8px;justify-content:center;align-items:flex-end">{exports}{copy}{newrec}</div></div>'
            f'<div style="display:flex;gap:16px;color:var(--focus);margin-top:auto;justify-content:center">{openv}{folder}</div></div>')


# ---------------------------------------------------------------- 08 Settings (360x520, scrolls)
def _model(h, key, name, size, note, state, on=False, pct=38):
    radio = f'<span class="r {"on" if on else ""}"></span>'
    if state == 'ok':
        tail = f'<span class="ok">{ic("check")}</span>'
    elif state == 'get':
        tail = hit(h, 'get_' + name, kc('GET', 'sm'), r=11, g=2, pos='l')
    else:  # downloading: bar, percent and cancel (spec 4.8)
        cancel = hit(h, 'cancel_' + name, iconbtn('x', 'Cancel download'), r=7, g=0, pos='tr')
        tail = ('<span style="display:flex;align-items:center;gap:6px">'
                f'<span class="progress" style="display:block;width:44px"><i style="width:{pct}%"></i></span>'
                f'<span style="font:400 11px/14px var(--font-mono);color:var(--text-secondary)">{pct}%</span>{cancel}</span>')
    row = f'<div class="model">{radio}<span class="n">{name}</span><span class="s">{size}</span><span class="d">{note}</span>{tail}</div>'
    return hit(h, key, row, r=7, g=2, blk=True, pos='tl')


def _keys(h, key, label, combo, recording=False, warn=''):
    if recording:
        field = ('<span style="display:flex;align-items:center;gap:2px;height:32px;padding:0 10px;border-radius:6px;'
                 'background:var(--surface-sunken);box-shadow:inset 0 0 0 1px var(--focus);color:var(--text-secondary)">'
                 'Press keys…<span style="width:1.5px;height:14px;background:var(--focus)"></span></span>')
    else:
        field = '<span style="display:flex;gap:4px">' + ''.join(kc(k, 'sm') for k in combo) + '</span>'
    field = hit(h, key, field, r=11, g=3, pos='l')
    w = (f'<div style="display:flex;align-items:center;gap:6px;margin-top:-2px;font-size:11px;line-height:14px;color:var(--warning)">'
         f'{ic("alert", "width:12px;height:12px")}{warn}</div>') if warn else ''
    return (f'<div style="display:flex;align-items:center;gap:8px"><span style="flex:1">{label}</span>{field}</div>{w}')


def settings(h=None, view='top', size_state=None, rec_pause=False, warn_pause='', translate=False, sel='base',
             small='get', medium='dl'):
    """view: 'top' or 'bottom' (scrolled)."""
    back = f'<span style="display:flex;align-items:center;gap:2px;color:var(--focus)">{ic("left")}Back</span>'
    back = hit(h, 'back', back, r=6, g=3, pos='t')
    rows = (_model(h, 'row_tiny', 'tiny', '75 MB', 'fastest', 'ok', sel == 'tiny') +
            _model(h, 'row_base', 'base', '142 MB', 'balanced', 'ok', sel == 'base') +
            _model(h, 'row_small', 'small', '466 MB', 'better', small, sel == 'small', pct=38) +
            _model(h, 'row_medium', 'medium', '1.5 GB', 'best', medium, sel == 'medium', pct=61) +
            _model(h, 'row_large', 'large-v3', '2.9 GB', 'max', 'get', False))
    chk_mark = ic('check', 'width:10px;height:10px;stroke-width:3') if translate else ''
    chk = ('<span style="width:14px;height:14px;box-sizing:border-box;border-radius:4px;display:grid;place-items:center;'
           + ('background:var(--focus);color:#fff' if translate else 'border:1.5px solid var(--text-tertiary)')
           + f'">{chk_mark}</span>')
    chk_row = (f'<div style="display:flex;align-items:center;gap:8px;min-height:28px"><span style="flex:1">Translate to English</span>'
               f'{hit(h, "translate", toggle(translate, label="Translate to English"), r=8, g=1, pos="l")}</div>')
    lang = hit(h, 'language', select('Auto-detect', 210), r=8, g=3, pos='tl')
    keys = (_keys(h, 'k_start', 'Start / Stop', ('⌘', '⇧', 'R')) +
            _keys(h, 'k_pause', 'Pause / Resume', ('⌘', '⇧', 'P'), recording=rec_pause, warn=warn_pause) +
            _keys(h, 'k_marker', 'Marker', ('⌘', '⇧', 'M')))
    change = hit(h, 'change', kc('CHANGE'), r=12, g=3, pos='l')
    fmt = hit(h, 'format', select('MP4'), r=8, g=3, pos='t')
    qual = hit(h, 'quality', select('High'), r=8, g=3, pos='t')

    def grow(key, label, ctl, round_=999):
        c = hit(h, key, ctl, r=round_, g=3, pos='l')
        return f'<div style="display:flex;align-items:center;gap:8px;min-height:28px"><span style="flex:1">{label}</span>{c}</div>'

    general = (grow('launch', 'Launch at login', toggle(True, label='Launch at login'), 8) +
               grow('hide', 'Hide pop-up in capture', toggle(True, label='Hide pop-up in capture'), 8) +
               '<div class="hw-ch">'
               + hit(h, 'countdown', f'<div class="hw-unit" style="width:150px"><span class="hw-eng">Countdown</span>{knob("Countdown", ["off", "3 s", "5 s", "10 s"], 1)}</div>', r=12, g=0, pos='tl')
               + hit(h, 'theme', f'<div class="hw-unit" style="width:150px"><span class="hw-eng">Theme</span>{knob("Theme", ["Auto", "Light", "Dark"], 0)}</div>', r=12, g=0, pos='tr')
               + '</div>')
    sec = 'display:flex;flex-direction:column;gap:6px'
    content = (f'<div style="display:flex;flex-direction:column"><span class="kr-label">Model</span>{rows}</div>'
               f'<div style="{sec}"><div style="display:flex;align-items:center;gap:8px"><span style="flex:1"><span class="kr-label">Language</span></span>{lang}</div>'
               f'{chk_row}</div>'
               f'<div style="{sec}"><span class="kr-label">Hotkeys</span>{keys}</div>'
               f'<div style="{sec}"><span class="kr-label">Output</span><div style="display:flex;align-items:center;gap:8px;min-height:40px">'
               '<span style="flex:1"><span style="font:400 12px/18px var(--font-mono);color:var(--text-secondary)">~/Movies/KEYREC</span></span>'
               f'{change}</div><div style="display:flex;gap:16px;align-items:center">'
               f'<span style="display:flex;gap:8px;align-items:center"><span style="color:var(--text-secondary)">Format</span>{fmt}</span>'
               f'<span style="display:flex;gap:8px;align-items:center"><span style="color:var(--text-secondary)">Quality</span>{qual}</span></div></div>'
               f'<div style="{sec}"><span class="kr-label">General</span>{general}</div>')
    viewport = 436
    if view == 'top':
        pos, thumb_top, fade = 'top:0', 4, '180deg'
    else:
        pos, thumb_top, fade = 'bottom:0', 436 - 4 - 280, '0deg'
    mask = f'linear-gradient({fade},#000 calc(100% - 28px),transparent)'
    thumb = (f'<i style="position:absolute;right:5px;top:{thumb_top}px;width:4px;height:280px;border-radius:2px;'
             'background:var(--text-tertiary);opacity:.45"></i>')
    return ('<div class="popup" style="height:520px;gap:12px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}'
            '<b style="font:500 15px/20px var(--font-display)">Settings</b></div></div>'
            f'<div class="fx-clip-ok" style="position:relative;height:{viewport}px;margin:0 -16px;overflow:hidden">'
            f'<div style="position:absolute;inset:0;overflow:hidden;-webkit-mask-image:{mask};mask-image:{mask}">'
            f'<div style="position:absolute;left:0;right:0;{pos};display:flex;flex-direction:column;gap:12px;padding:0 16px">{content}</div></div>'
            f'{thumb}</div></div>')


# ---------------------------------------------------------------- 09 Permissions (360x440)
def permissions(h=None, screen=False, mic=False, foot='disabled'):
    def row(icon, name, desc, key, granted, border=''):
        if granted:
            slot = f'<span class="ok" style="display:flex;gap:4px;align-items:center;font-size:11px">{ic("check")}Granted</span>'
        else:
            slot = hit(h, key, kc('ALLOW'), r=12, g=3, pos='tl')
        return (f'<div style="display:flex;align-items:center;gap:10px;height:56px;padding:0 12px;{border}">'
                f'<span style="color:var(--text-secondary)">{ic(icon)}</span><div style="flex:1;min-width:0">'
                f'<b style="display:block;font-weight:500">{name}</b><span style="display:block;font-size:11px;line-height:14px;color:var(--text-tertiary)">{desc}</span></div>{slot}</div>')

    if foot == 'relaunch':
        buttons = hit(h, 'relaunch', kc('Relaunch KEYREC', 'blue'), r=12, g=4)
    elif foot == 'continue':
        buttons = hit(h, 'continue', kc('CONTINUE', 'green'), r=12, g=4)
    else:
        buttons = kc('CONTINUE', 'green', disabled=True)
    return ('<div class="popup" style="height:440px;gap:12px">'
            f'<div style="display:flex;justify-content:center">{wordmark()}</div>'
            '<div><b style="display:block;font:500 22px/28px var(--font-display);letter-spacing:-.22px">Two quick permissions</b>'
            '<p style="margin:4px 0 0;color:var(--text-secondary);line-height:18px">KEYREC records and transcribes on this Mac. Nothing leaves your computer.</p></div>'
            '<div style="border-radius:10px;background:var(--surface-sunken)">'
            + row('monitor', 'Screen Recording', 'Needed to capture screen &amp; windows', 'allow_screen', screen)
            + row('mic', 'Microphone', 'Needed to record your voice', 'allow_mic', mic, 'border-top:1px solid var(--border-hairline)')
            + '</div><span style="font-size:11px;color:var(--text-tertiary)">System audio uses ScreenCaptureKit (macOS 13+)</span>'
            f'<div style="display:flex;justify-content:flex-end;margin-top:auto">{buttons}</div></div>')


# ---------------------------------------------------------------- toasts (3.7)
TONES = {'info': ('var(--info)', 'info'), 'success': ('var(--success)', 'circle-check'),
         'warning': ('var(--warning)', 'alert'), 'danger': ('var(--rec)', 'circle-x')}


def toast(tone, title, desc, action=None, h=None, icon=None):
    var, default_icon = TONES[tone]
    act = ''
    if action:
        act = ' · ' + hit(h, 'action', f'<a>{action}</a>', r=6, g=3, pos='r')
    return (f'<div class="toast" style="--tone:{var}" role="status">{ic(icon or default_icon)}<div><b>{title}</b>'
            f'<p>{desc}{act}</p></div></div>')


# ---------------------------------------------------------------- OS chrome around the pop-up (context, not app screens)
def tray_svg(kind='template', size=16):
    if kind == 'color':
        body = ('<rect x="1.5" y="1.5" width="13" height="13.5" rx="3" fill="#9E1A13"/>'
                '<rect x="1.5" y="1.5" width="13" height="12" rx="3" fill="#F0453A"/>'
                '<text x="8" y="10.5" text-anchor="middle" font-family="Sora, sans-serif" font-weight="500" font-size="7" fill="#fff">C</text>')
    else:
        body = ('<rect x="1.5" y="1.5" width="13" height="13.5" rx="3" fill="none" stroke="var(--text-primary)" stroke-width="1.25"/>'
                '<rect x="1.5" y="1.5" width="13" height="12" rx="3" fill="none" stroke="var(--text-primary)" stroke-width="1.25"/>'
                '<text x="8" y="10.5" text-anchor="middle" font-family="Sora, sans-serif" font-weight="500" font-size="7" fill="var(--text-primary)">C</text>')
        if kind == 'recording':
            body += '<circle cx="13.5" cy="2.5" r="2.5" fill="#FF2D20"/>'
    return f'<svg width="{size}" height="{size}" viewBox="0 0 16 16" aria-hidden="true" style="flex:none">{body}</svg>'


def menubar(h=None, state='idle', time=None, os='mac', width=360):
    kind = 'color' if os == 'win' else ('recording' if state == 'recording' else 'template')
    title = f'<span style="font:400 12px/18px var(--font-mono)">{time}</span>' if time and os == 'mac' else ''
    tray = f'<span style="display:flex;align-items:center;gap:6px;height:20px;padding:0 4px">{tray_svg(kind)}{title}</span>'
    tray = hit(h, 'tray', tray, r=6, g=2, pos='b')
    if os == 'win':
        left = '<span style="color:var(--text-secondary)">Barra de tarefas</span>'
        clock = '<span>19:46</span>'
    else:
        left = '<span style="color:var(--text-secondary)">Preview&#8195;File&#8195;Edit</span>'
        clock = '<span>Fri 27 Nov&#8195;19:46</span>'
    return (f'<div class="fx-bar" style="width:{width}px">{left}'
            f'<span style="margin-left:auto;display:flex;align-items:center;gap:12px">{tray}{clock}</span></div>')
