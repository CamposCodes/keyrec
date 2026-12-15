"""KEYREC screens for the flow and journey cards.

Same markup and classes as the design system previews (bundle.css), at the window sizes of
DESIGN_SPEC section 4. Where an existing preview diverges from the spec (listed in fluxos.md),
the spec wins here. `h` maps a control key to a badge tag, or (tag, position), to mark a click.

Spacing uses the token scale (space-1..10: 2 4 6 8 12 16 20 24 32 40). Text that people need to
read uses text-primary or text-secondary; text-tertiary is kept for timestamps and placeholders.
Shortcut hints always use text-secondary (DESIGN_SPEC 3.6 and 6).
"""
import pathlib
import re

# Fonte vetorial dos ícones (app e bandeja): docs/design/icones/icones.py escreve estes SVGs, e o
# build rasteriza os mesmos arquivos. As telas os embutem para mostrar exatamente o que o app usa.
ICONES = pathlib.Path(__file__).resolve().parents[2] / 'icones' / 'svg'


def icone_svg(name, size, prefix):
    """Um SVG de docs/design/icones/svg embutível no HTML: no tamanho pedido, com os ids prefixados
    (vários ícones na mesma página não podem dividir gradientes nem recortes)."""
    s = (ICONES / name).read_text(encoding='utf-8').strip()
    for i in set(re.findall(r'id="([^"]+)"', s)):
        s = s.replace(f'id="{i}"', f'id="{prefix}{i}"').replace(f'url(#{i})', f'url(#{prefix}{i})')
    s = s.replace(' xmlns="http://www.w3.org/2000/svg"', '', 1)
    s = re.sub(r'width="\d+" height="\d+"', f'width="{size}" height="{size}"', s, count=1)
    return s.replace('<svg ', '<svg aria-hidden="true" style="flex:none" ', 1)

ICONS = {
    'sliders': '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'down': '<path d="m6 9 6 6 6-6"/>',
    'left': '<path d="m15 18-6-6 6-6"/>',
    'right': '<path d="m9 18 6-6-6-6"/>',
    'check': '<path d="M20 6 9 17l-5-5"/>',
    'app-window': '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 4v4"/><path d="M2 8h20"/><path d="M6 4v4"/>',
    'scan': '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>',
    'monitor': '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    'mic': '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
    'mic-off': '<path d="m2 2 20 20"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/>'
               '<path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><path d="M12 19v3"/>',
    'volume': '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>',
    'volume-x': '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/>',
    'monitor-off': '<path d="M17 17H4a2 2 0 0 1-2-2V5c0-1.5 1-2 1-2"/><path d="M22 15V5a2 2 0 0 0-2-2H9"/><path d="M8 21h8"/><path d="M12 17v4"/><path d="m2 2 20 20"/>',
    'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    'folder': '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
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
    # pílula: mudo e controles abertos (2026-12-06, direção C)
    'flag': '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
    'trash-2': '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>'
               '<path d="M10 11v6"/><path d="M14 11v6"/>',
    'chevrons-right-left': '<path d="m20 17-5-5 5-5"/><path d="m4 17 5-5-5-5"/>',
    # importar vídeo (spec v1.6.14, 2026-12-14): Lucide file-video-camera, no rodapé da Biblioteca
    'file-video-camera': '<path d="M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>'
                         '<rect width="8" height="6" x="2" y="12" rx="1"/><path d="m10 15.5 4 2.5v-6l-4 2.5"/>',
}

# tone -> (state light, default icon); alerts and inline notes share it (DESIGN_SPEC 3.7, "lâmpada de painel", 2026-12-06).
# The tone is a light with the pin-light recipe (3.5) in the meter colours, never a coloured stripe or icon:
# info = unlit lens, success = meter-low, warning = meter-mid, danger = meter-high (blinks 3x when it lights, then steady).
# A warning has no default icon and never draws the triangle: its amber light says it (point 20, 2026-12-14).
TONES = {'info': ('off', 'info'), 'success': ('ok', 'check'), 'warning': ('warn', None), 'danger': ('err', 'circle-x')}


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


# Atalhos globais: fonte única. O app detecta o SO e mostra só o que funciona nele
# (macOS ⌘⇧letra; Windows e Linux Ctrl+Shift+letra; não existe tecla Win). Toda tela com atalho usa isto.
SHORTCUT_LETTER = {'start': 'R', 'pause': 'P', 'marker': 'M', 'show': 'K', 'mute': 'U'}   # mute: Mute mic (2026-12-06)


def shortcut(action, os='mac'):
    """Atalho como texto: '⌘⇧R' no macOS, 'Ctrl+Shift+R' no Windows e Linux."""
    letter = SHORTCUT_LETTER[action]
    return f'⌘⇧{letter}' if os == 'mac' else f'Ctrl+Shift+{letter}'


def shortcut_keys(action, os='mac'):
    """Atalho como teclas separadas (para teclas sm): ('⌘','⇧','R') ou ('Ctrl','Shift','R')."""
    letter = SHORTCUT_LETTER[action]
    return ('⌘', '⇧', letter) if os == 'mac' else ('Ctrl', 'Shift', letter)


def wordmark(tag=False, led='off'):
    """K E Y R E C (docs/design/MARCA.md): só o c é colorido, as outras teclas são neutras.
    Regra do LED (v1.6): o LED do c só existe enquanto algo está sendo GRAVADO.
    led: 'off' (padrão: repouso, app aberto, materiais; tecla vermelha SEM LED) · 'blink' (gravando) ·
    'lit' (cabeçalho do Idle depois da abertura, 2026-12-09: o c inteiro aceso, .kc.red.lit; desde 2026-12-14,
    ponto 15, aceso e PARADO, sem o kr-breathe da pílula (bundle.css: .wordmark .kc.red.lit); MARCA §6,
    DESIGN_SPEC 2.8 e 4.1; fonte da animação: docs/design/motion/abertura/abertura-idle.html).
    Telas do app (todas, também Permissões e primeiro modelo, v21): só o compacto do cabeçalho,
    sem tagline, com teclas de 20 px. tag=True (wordmark completo com a tagline) fica para
    material de marca e marketing; nenhuma tela do app o usa."""
    led_cls = {'off': '', 'blink': ' led-on led-blink', 'lit': ' lit'}[led]
    caps = ''.join(kc(c, 'sm') for c in 'KEYRE') + kc('C', 'sm red' + led_cls, led=led == 'blink')
    t = '<div class="tag">Transcription &amp; Recording</div>' if tag else ''
    cls = 'wordmark' if tag else 'wordmark compact'
    return f'<div class="{cls}" role="img" aria-label="KEYREC"><div class="caps">{caps}</div>{t}</div>'


def meter(lit, n=12, muted=False, cut=False, off=False):
    """cut=True: entrada indisponível. Barras vazias com um traço diagonal em text.secondary (não só apagado).
    off=True (2026-12-14, ponto 8): canal desligado. O mesmo traço, em cinza (text.tertiary); cut prevalece."""
    bars = ''
    for i in range(1, n + 1):
        c = '' if muted or cut or off or i > lit else ('l' if i <= 8 else ('m' if i <= 11 else 'h'))
        bars += f'<b class="{c}"></b>'
    if cut or off:
        w = n * 3 + (n - 1) * 2
        ink = 'var(--text-secondary)' if cut else 'var(--text-tertiary)'
        bars += (f'<svg viewBox="0 0 {w} 16" aria-hidden="true"><path d="M-1 15 {w + 1} 1" stroke="var(--surface-popup-solid)" stroke-width="4.5" fill="none"/>'
                 f'<path d="M-1 15 {w + 1} 1" stroke="{ink}" stroke-width="1.5" stroke-linecap="round" fill="none"/></svg>')
        label = 'Unavailable' if cut else 'Off'
        return f'<div class="meter cut" role="meter" aria-label="{label}" aria-valuenow="0" aria-valuemin="0" aria-valuemax="{n}">{bars}</div>'
    return f'<div class="meter" role="meter" aria-valuenow="{0 if muted else lit}" aria-valuemin="0" aria-valuemax="{n}">{bars}</div>'


import sys as _sys, pathlib as _pl
_sys.path.insert(0, str(_pl.Path(__file__).resolve().parent.parent / 'gerador-hardware'))
import hwkit  # noqa: E402
import particulas  # noqa: E402  (contagem: partículas no lugar do anel, 2026-12-10)

IDLE_H, SRC_H, DONE_H = 236, 428, 480   # DESIGN_SPEC v1.4 (Idle grew 16px for the pin switches); Sources 428 (4.2, 2026-12-09)
SET_H = 520
# v21 (2026-12-06): as duas telas de primeira vez medem 360x368, a altura do conteúdo mais alto
# (Permissões: legenda em 291) + 24 de respiro sobre o rodapé + tecla 36 + borda 16. Antes 440 e 380.
PERM_H = MODEL_H = 368
ABOUT_H = 440   # Sobre (dentro de Settings) não mudou

CAPTION = 'font-size:11px;line-height:14px;color:var(--text-secondary)'
MONO_SM = 'font:400 12px/18px var(--font-mono)'
TITLE = 'font:500 15px/20px var(--font-display)'


def toggle(on=True, disabled=False, label='Switch', md=False, led=True):
    """PinSwitch, alavanca de lado V3 (2026-12-06, spec 3.5): o pino serrilhado visto de lado sobre a base de PBT, com a
    fenda de luz; bundle.css /* pino: alavanca de lado V3 */. Parado nos cartões (data-static, fora do tab)."""
    c = 'pin md' if md else 'pin'
    c += '' if led else ' no-led'
    d = ' disabled' if disabled else ''
    return (f'<button type="button" class="{c}" role="switch" aria-checked="{"true" if on else "false"}" '
            f'aria-label="{label}" tabindex="-1" data-static{d}>'
            '<i class="swing"><i class="arm"></i></i><i class="base"></i><i class="glow"></i></button>')


def knob(label, values, index, size=52):
    return hwkit.knob(label, values, index, size=size, static=True)


def select(text, width=None, open_=False):
    w = f'width:{width}px;justify-content:space-between;box-sizing:border-box;' if width else ''
    # at rest the 3:1 outline of a field in light (border-control, v1.6.15; transparent in dark); open, the focus blue
    ring = 'box-shadow:inset 0 0 0 1px var(--focus);' if open_ else 'box-shadow:inset 0 0 0 1px var(--border-control);'
    return (f'<span style="display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:6px;'
            f'background:var(--surface-sunken);white-space:nowrap;{ring}{w}">{text} {ic("down", "color:var(--text-secondary)")}</span>')


def lamp(tone, small=False):
    """The alert's state light (3.7): the pin-light recipe in the meter colours; aria-hidden, the words carry it."""
    return f'<i class="lamp {TONES[tone][0]}{" s" if small else ""}" aria-hidden="true"></i>'


def note_line(text, tone='warning', indent=0):
    """Inline caption under a row: a 6 px state light carries the tone, the text stays readable (text-secondary)."""
    return (f'<div class="note" style="padding-left:{indent}px">{lamp(tone, True)}<span>{text}</span></div>')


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
         sys_dev='System Audio', mic_dev='MacBook Pro Mic', rec_disabled=False, rec_label='Start recording', os='mac',
         blocked=False):
    gear = hit(h, 'settings', iconbtn('sliders', 'Settings'), r=8, g=0, pos='tl')
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=0)
    src = (f'<div style="display:flex;align-items:center;gap:6px;color:var(--text-secondary)">{ic("monitor")}'
           f'<b style="flex:1;font-weight:500;color:var(--text-primary)">{source[0]} · {source[1]}</b>{ic("down")}</div>')
    src = hit(h, 'source', src, r=6, g=3, blk=True)

    def row(lbl, lit, dev, key, on, disabled=False):
        # controle + display lado a lado: [pino][medidor] formam um par na ponta direita da linha
        tg = hit(h, key, toggle(on, disabled, lbl), r=8, g=1, pos='t')
        lbl_color = 'color:var(--text-secondary);' if disabled else ''
        # 2026-12-14: o rótulo é o <label> do pino (ponto 17); indisponível diz "Unavailable" no lugar do dispositivo e
        # desligado leva o traço cinza no medidor (ponto 8)
        dev = 'Unavailable' if disabled else dev
        return (f'<div style="display:flex;align-items:center;gap:8px"><label class="kr-label" style="width:28px;cursor:pointer;{lbl_color}">{lbl}</label>'
                f'<span style="flex:1;min-width:0;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{dev}</span>'
                f'<span style="display:flex;align-items:center;gap:8px">{tg}{meter(lit if on and not blocked else 0, muted=blocked, cut=disabled, off=not on and not disabled)}</span></div>')

    rows = row('Mic', 6, mic_dev, 'mic', mic_on) + row('Sys', 3, sys_dev, 'sys', sys_on, sys_disabled)
    rec = hit(h, 'rec', kc('REC', 'lg red', disabled=rec_disabled), r=16, g=5)
    lab_color = 'var(--text-secondary)' if rec_disabled else 'var(--text-primary)'
    veil = '<i class="veil"></i>' if blocked else ''
    if blocked:
        # app inteiro desativado: véu forte sobre engrenagem, fonte, entradas e REC; o rótulo e o ✕ ficam legíveis
        gear = f'<span class="veil-wrap">{gear}{veil}</span>'
        rec = f'<span class="veil-wrap" style="display:flex">{rec}{veil}</span>'
    body = f'<div style="display:flex;flex-direction:column;gap:6px">{src}{rows}</div>'
    hint = f'<span style="{MONO_SM};color:var(--text-secondary)">{shortcut("start", os)}</span>'
    if blocked:
        # bloqueado: medidores parados (nada é monitorado) e o atalho de gravar também fica sob o véu
        body = f'<div class="veil-wrap">{body}{veil}</div>'
        hint = f'<span class="veil-wrap">{hint}{veil}</span>'
    return (f'<div class="popup" style="height:{IDLE_H}px;gap:8px">'
            # abertura (2026-12-09): o quadro parado é o estado depois dela, o c vermelho aceso
            f'<div class="hdr">{wordmark(led="lit")}<div style="display:flex;gap:8px">{gear}{close}</div></div>'
            f'{body}'
            # v21: a ação primária fica na ponta direita (DESIGN_SPEC 3.1); rótulo e atalho empilhados à esquerda
            f'<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:auto">'
            f'<div style="display:grid;gap:4px;min-width:0"><b style="{TITLE};color:{lab_color}">{rec_label}</b>{hint}</div>'
            f'{rec}</div></div>')


# ---------------------------------------------------------------- 02 Sources (360x428)
# Spec 4.2 (2026-12-08, decisões do Gabriel): MODO primeiro, miniaturas 148x84 em duas colunas space-between
# (16 a 344 px) numa rolagem só delas, nome sob a miniatura, região guardada na miniatura do monitor (P1).
THUMB_W, THUMB_H = 148, 84
# A grade rola dentro do espaço que sobra entre a linha de modo e os canais: em 360x428 cabe uma fileira inteira
# (84 + 6 + 14) mais a folga do contorno (4 em cima, 8 embaixo, sobre os vãos vizinhos): 118 px, medido no
# cartão e no app (SourceSelectView em 360x428; os 8 px a mais de 2026-12-09 ficam acima do rodapé, não na grade).
GRID_VIEW_H = 118
GRID_ROW_GAP = 12
# A legenda da área guardada (2026-12-09): sem tecla REC em Fontes, ela diz só que a área vale para a próxima gravação.
REGION_NOTE = 'Area kept for your next recording.'


def _mini(art):
    """Stand-in of the OS picture inside a thumbnail (spec 4.2): a believable miniature in muted neutral colours,
    never KEYREC colours. It is the system's content, like the desktop behind the region overlay."""
    def win(x, y, w, ht, body='#EEF0F3', bar='#D6DAE1', lines='rgba(30,34,44,.16)', z=1):
        rows = ''.join(f'<i style="display:block;height:2px;margin:0 0 3px;width:{v}%;border-radius:1px;background:{lines}"></i>'
                       for v in (82, 64, 74, 40))
        return (f'<i style="position:absolute;left:{x}%;top:{y}%;width:{w}%;height:{ht}%;z-index:{z};border-radius:2px;overflow:hidden;'
                f'background:{body};box-shadow:0 1px 3px rgba(0,0,0,.28)">'
                f'<i style="display:block;height:5px;background:{bar}"></i><i style="display:block;padding:4px 5px 0">{rows}</i></i>')
    taskbar = ('<i style="position:absolute;left:0;right:0;bottom:0;height:7px;background:rgba(18,20,26,.58);display:flex;'
               'align-items:center;justify-content:center;gap:3px">'
               + '<i style="width:4px;height:4px;border-radius:1px;background:rgba(255,255,255,.55)"></i>' * 5 + '</i>')
    if art == 'desk-a':
        bg = 'radial-gradient(90% 120% at 15% 0%,#A7B6CC,transparent 60%),linear-gradient(160deg,#6A7D98,#3B4A62)'
        inner = win(8, 12, 50, 58) + win(42, 30, 48, 52, z=2) + taskbar
    elif art == 'desk-b':
        bg = 'radial-gradient(90% 120% at 85% 0%,#D9C2AE,transparent 60%),linear-gradient(160deg,#9C877A,#5A4C57)'
        inner = win(14, 14, 72, 64) + taskbar
    elif art == 'term':
        bg = '#1C1F26'
        rows = ''.join(f'<i style="display:block;height:2px;margin:0 0 4px;width:{v}%;border-radius:1px;background:rgba(220,226,236,{a})"></i>'
                       for v, a in ((58, .5), (34, .32), (72, .32), (46, .32), (64, .5), (38, .32), (52, .32), (20, .6)))
        inner = f'<i style="display:block;height:9px;background:#2A2E37"></i><i style="display:block;padding:6px 9px 0">{rows}</i>'
    else:   # a window of a document, a page or a list: the title bar, then lines of content
        accent = {'doc': '#D6DAE1', 'mail': '#C9D3E2', 'cal': '#D8D2C8', 'sheet': '#CFDACB', 'notes': '#E2DCC4'}.get(art, '#D6DAE1')
        rows = ''.join(f'<i style="display:block;height:2px;margin:0 0 4px;width:{v}%;border-radius:1px;background:rgba(30,34,44,.16)"></i>'
                       for v in (70, 88, 54, 80, 36, 76, 62, 84, 44))
        side = (f'<i style="position:absolute;left:0;top:9px;bottom:0;width:26%;background:{accent};opacity:.55"></i>'
                if art in ('mail', 'notes') else '')
        pad = '7px 9px 0 calc(26% + 8px)' if side else '8px 10px 0'
        inner = (f'<i style="display:block;height:9px;background:{accent}"></i>{side}'
                 f'<i style="display:block;padding:{pad}">{rows}</i>')
        bg = '#F4F5F7'
    return bg, inner


def _crop(rect, size):
    """The kept area on its display's thumbnail (spec 4.2, P1): the overlay's box scaled down, a veil outside it
    and the size in a DM Mono chip inside its top-left corner."""
    x, y, w, ht = rect
    box = (f'<i style="position:absolute;left:{x}%;top:{y}%;width:{w}%;height:{ht}%;box-sizing:border-box;z-index:3;'
           'border:1px solid #fff;box-shadow:0 0 0 .5px rgba(0,0,0,.7),0 0 0 999px rgba(0,0,0,.42)"></i>')
    chip = (f'<span style="position:absolute;left:calc({x}% + 3px);top:calc({y}% + 3px);z-index:4;padding:0 3px;border-radius:3px;'
            f'background:rgba(0,0,0,.62);color:#fff;font:400 10px/12px var(--font-mono);white-space:nowrap">{size}</span>')
    return box + chip


def _thumb(h, i, art, name, selected, crop=None):
    """A tile (spec 4.2): the 148x84 picture on surface.sunken with a hairline, the name under it.
    Chosen: 2px focus outline 2px out and the name in text.primary 500; no check badge."""
    edge = 'outline:2px solid var(--focus);outline-offset:2px;' if selected else ''
    bg, inner = _mini(art)
    over = _crop(*crop) if crop else ''
    box = (f'<div style="position:relative;width:{THUMB_W}px;height:{THUMB_H}px;box-sizing:border-box;border-radius:6px;overflow:hidden;'
           f'background:{bg};{edge}">{inner}{over}'
           '<i style="position:absolute;inset:0;z-index:5;border-radius:6px;box-shadow:inset 0 0 0 .5px var(--border-hairline)"></i></div>')
    box = hit(h, f'thumb{i}', box, r=9, g=3, pos='br')
    color = 'var(--text-primary);font-weight:500' if selected else 'var(--text-secondary)'
    return (f'<div style="display:flex;flex-direction:column;gap:6px;width:{THUMB_W}px;min-width:0">{box}'
            f'<span style="font-size:11px;line-height:14px;color:{color};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{name}</span></div>')


SRC_DISPLAYS = (('Display 1', 'desk-a'), ('Display 2', 'desk-b'))
SRC_WINDOWS = (('Docs · KEYREC', 'doc'), ('Terminal', 'term'), ('Meeting notes', 'notes'),
               ('Inbox · Mail', 'mail'), ('Calendar', 'cal'), ('Budget 2027', 'sheet'))


def _grid(h, tiles, scroll=0):
    """The scroller of the grid (spec 4.2): it takes the room left and scrolls on its own; its padding (4 px, 8 px at
    the bottom, over the gaps around it) holds the chosen outline; an 8 px fade where tiles are hidden; a 6 px thumb
    in the right padding of the pop-up. The card is a still, so the thumb is drawn (the renderer hides scrollbars)."""
    rows = (len(tiles) + 1) // 2
    full = 4 + rows * (THUMB_H + 20) + (rows - 1) * GRID_ROW_GAP + 8
    view = GRID_VIEW_H
    more = full > view
    scroll = min(scroll, max(0, full - view))
    above, below = more and scroll > 0, more and scroll < full - view
    top_stops = 'transparent 0,#000 10px' if above else '#000 0'
    bottom_stops = '#000 calc(100% - 10px),transparent 100%' if below else '#000 100%'
    grid = (f'<div style="display:grid;grid-template-columns:repeat(2,{THUMB_W}px);justify-content:space-between;row-gap:{GRID_ROW_GAP}px;'
            f'padding:4px 6px 8px 4px;transform:translateY(-{scroll}px)">{"".join(tiles)}</div>')
    if not more:
        # Everything fits: no scrollbar and no fade, and nothing is clipped (the click markers may stick out).
        return f'<div class="fx-clip-ok" style="flex:1 1 auto;min-height:0;margin:-4px -16px -8px -4px;padding-right:10px">{grid}</div>'
    th = max(24, round(view * view / full))
    top = round((view - th) * scroll / (full - view))
    bar = (f'<i style="position:absolute;right:4px;top:{top}px;width:6px;height:{th}px;border-radius:3px;'
           # --scrollbar-thumb do app (tokens.css); o design system ainda não tem o token, daí o valor de reserva.
           'background:var(--scrollbar-thumb,rgba(128,128,134,.45))"></i>')
    return (f'<div class="fx-clip-ok" style="position:relative;flex:1 1 auto;min-height:0;margin:-4px -16px -8px -4px">'
            f'<div style="position:absolute;inset:0 10px 0 0;overflow:hidden;'
            f'-webkit-mask-image:linear-gradient(180deg,{top_stops},{bottom_stops})">{grid}</div>{bar}</div>')


def sources(h=None, mode='screen', sel=0, mic_on=True, sys_on=True, dev_menu=False, region_kept=False,
            sys_disabled=False, sys_dev='System Audio', windows=2, scroll=0,
            region_rect=(22, 18, 50, 50), region_size='1280 × 720'):
    """Ordem A (spec 4.2, 2026-12-08): MODO e as três teclas, as miniaturas (rótulo e grade), os canais, DONE.
    windows: quantas janelas há em WINDOW (6 mostra a grade rolando); scroll: px já rolados na grade.
    region_kept=True (modo REGION, com a área já escolhida, P1): o rótulo vira Region, a miniatura do monitor
    mostra a área (region_rect em % do monitor, region_size no chip) e o rodapé tem a legenda REGION_NOTE à
    esquerda e só o DONE, que volta ao Idle com a área guardada; o REC do Idle grava a área (2026-12-09, Gabriel).
    Rodapé (2026-12-09, "respiro"): 16 px acima (o vão de seção, spec 2.5), 16 embaixo e 16 à direita.
    sys_disabled=True: áudio do sistema indisponível, como no Idle (spec 3.3, 4.2, 2026-12-06): pino desativado,
    medidor cortado (.meter.cut) e o motivo no lugar do dispositivo, sem ▾ (não há lista)."""
    back = (f'<span style="display:flex;align-items:center;gap:2px;color:var(--text-secondary)">{ic("left")}Back</span>')
    back = hit(h, 'back', back, r=6, g=3, pos='t')
    caps = ''
    for m in ('screen', 'window', 'region'):
        on = m == mode
        cap = kc(m.upper(), 'act', led=on, extra=' aria-pressed="true"' if on else '')
        caps += hit(h, m, cap, r=12, g=3, pos='l' if m == 'screen' else 'tr')
    tile_src = SRC_WINDOWS[:windows] if mode == 'window' else SRC_DISPLAYS
    crop = (region_rect, region_size) if region_kept else None
    thumbs = [_thumb(h, i, art, nm, i == sel, crop if i == sel else None) for i, (nm, art) in enumerate(tile_src)]
    thumbs_label = {'window': 'Windows', 'region': 'Region' if region_kept else 'Displays'}.get(mode, 'Displays')

    def arow(eng, name, lit, key, on, open_=False, disabled=False):
        mark = 'color:var(--text-primary);' if open_ else ''
        if disabled:
            # 2026-12-14 (ponto 8): só a palavra, o motivo vai para a dica do pino
            dd = hit(h, key + '_dev', '<span class="hw-sub">Unavailable</span>', r=6, g=2, pos='b')
        else:
            # Um nome longo é cortado no fim, dentro da coluna, e a seta fica (spec 4.2, 2026-12-08).
            dd = hit(h, key + '_dev', f'<span class="hw-sub" style="display:flex;align-items:center;gap:2px;min-width:0;{mark}">'
                     f'<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{name}</span>'
                     f'{ic("down", "width:12px;height:12px;flex:none")}</span>', r=6, g=2, pos='b', style='max-width:100%;min-width:0')
        tg = hit(h, key, toggle(on, disabled, label=eng, md=True), r=10, g=1, pos='r')
        # 2026-12-14: o medidor do MIC é ao vivo com Fontes aberta (ponto 6); desligado, traço cinza (ponto 8)
        return (f'<div class="hw-unit"><label class="hw-eng" style="cursor:pointer">{eng}</label>{tg}'
                f'{meter(lit if on else 0, cut=disabled, off=not on and not disabled)}{dd}</div>')

    overlay = ''
    if dev_menu:
        items = [('dev0', ck('MacBook Pro Mic', True)), ('dev1', ck('AirPods Pro')), ('dev2', ck('Studio Display Mic')),
                 '-', ('dev3', ck('System default'))]
        overlay = menu_list(items, width=200, h=h, style='position:absolute;left:24px;bottom:92px;z-index:5')   # sobre o nome do microfone (os canais ficam 68 px acima da borda)
    done = hit(h, 'done', kc('DONE', 'act'), r=12, g=4)
    note = f'<p style="margin:0;flex:1;min-width:0;{CAPTION}">{REGION_NOTE}</p>' if region_kept else ''
    # O cabeçalho avança 4 px sobre a margem e sobre o vão, como o do app (.kr-view__hdr): sem isso a grade
    # de 148x84 não cabe na janela (spec 4.2).
    return (f'<div class="popup" style="position:relative;height:{SRC_H}px;gap:8px">'
            f'<div class="hdr" style="margin:-4px 0"><div style="display:flex;align-items:center;gap:12px">{back}'
            f'<b style="{TITLE}">Sources</b></div></div>'
            f'<div style="display:flex;flex-direction:column;gap:6px;flex:none"><span class="kr-label" id="src-mode">Mode</span>'
            # As três teclas de modo espalhadas na linha (spec 4.2, 2026-12-08, pedido do Gabriel).
            f'<div class="kr-row" style="justify-content:space-between" role="group" aria-labelledby="src-mode">{caps}</div></div>'
            # Ordem A (2026-12-08): as miniaturas depois do modo, numa rolagem só delas que ocupa o espaço que sobra.
            f'<div class="fx-clip-ok" style="display:flex;flex-direction:column;gap:8px;flex:1 1 auto;min-height:0">'
            f'<span class="kr-label">{thumbs_label}</span>{_grid(h, thumbs, scroll)}</div>'
            # Cada canal ocupa a sua metade: medido pelo conteúdo, um nome longo invadiria o outro.
            f'<div class="hw-ch" style="justify-items:stretch">'
            f'{arow("Mic", "MacBook Pro Mic", 6, "amic", mic_on, dev_menu)}{arow("System", sys_dev, 3, "asys", sys_on, disabled=sys_disabled)}</div>'
            # Rodapé (2026-12-09): 8 do vão da janela + 8 = 16 px acima dos canais; uma tecla só, DONE, nos dois estados.
            f'<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:auto;padding-top:8px">{note}{done}</div>{overlay}</div>')


# ---------------------------------------------------------------- 02b Region overlay
def region(h=None, size='640 × 400', width=576, height=300):
    """Seleção de região (spec 4.2). Desde 2026-12-14 (ponto 10, decisão do Gabriel) a barra e a dica são a pílula do
    app, no material do pop-up (.rg-bar/.rg-hint no bundle.css), e não mais as placas escuras: a barra pendurada 8 px
    sob o canto inferior direito da caixa com o tamanho em DM Mono, um fio, a tecla esc pequena e o DONE de Fontes;
    a dica no topo, centrada, com as teclas como mini teclas dos alertas. Linhas da caixa e mira seguem brancas e pretas."""
    enter = hit(h, 'enter', kc('DONE', 'act'), r=12, g=3, pos='tr')
    esc = hit(h, 'esc', kc('esc', 'sm'), r=11, g=3, pos='tl')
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
           f'border:1px solid #fff;box-shadow:0 0 0 .5px rgba(0,0,0,.5)">{handles}{move}</div>')
    # a barra: o canto direito alinhado com o da caixa, 8 px abaixo dela
    bar = (f'<div class="rg-bar" style="position:absolute;right:{width - x0 - bw}px;top:{y0 + bh + 8}px">'
           f'<span class="rg-size">{size}</span><i class="rg-rule"></i>{esc}{enter}</div>')
    hint = ('<div class="rg-hint" style="position:absolute;left:50%;top:16px;transform:translateX(-50%)">Drag to select<span>·</span>'
            '<span class="kc mini" aria-hidden="true"><span>enter</span></span>confirm<span>·</span>'
            '<span class="kc mini" aria-hidden="true"><span>esc</span></span>cancel</div>')
    # the desktop behind is a flat stand-in (OS context, not KEYREC interface)
    return (f'<div style="position:relative;width:{width}px;height:{height}px;border-radius:8px;overflow:visible;background:#2B3242">'
            '<div style="position:absolute;left:24px;top:24px;width:200px;height:120px;border-radius:6px;background:#3A4357"></div>'
            '<div style="position:absolute;right:32px;top:40px;width:180px;height:200px;border-radius:6px;background:#354056"></div>'
            '<div style="position:absolute;inset:0;border-radius:8px;background:rgba(0,0,0,.45)"></div>'
            f'{box}{bar}{hint}</div>')


# ---------------------------------------------------------------- 03 Countdown (360x220)
def countdown(h=None, digit=3, live=False):
    """The digit key, with colored particles bursting from its edges on each beat (spec 4.3, approved 2026-12-10; they
    replace the old progress ring and ripple). live=True (component preview only) adds the CSS loop 3-2-1 (the key sinks
    2px, shakes and the digit settles 1.25 -> 1) and empty particle slots that the preview script paints (particulas.JS).
    The card PNG is a still: the burst of 3 at 150 ms, positions precomputed from the same seeds (particulas.still)."""
    esc = hit(h, 'esc', kc('esc', 'sm'), r=11, g=4)
    digits = ''.join(f'<b style="--i:{i}">{n}</b>' for i, n in enumerate(range(digit, 0, -1))) if live else f'<b>{digit}</b>'
    fx = ('<i class="cd-fx" aria-hidden="true">' + '<i></i>' * 16 + '</i>') if live else particulas.still(digit)
    return ('<div class="popup" style="height:220px;align-items:center;justify-content:center">'
            f'<div class="cd{" cd-live" if live else ""}">{fx}'
            f'<button class="kc lg is-pressed" tabindex="-1" role="timer" aria-label="Recording starts in {digit}"><span style="font-size:28px">{digits}</span></button></div>'
            f'<div style="display:flex;align-items:center;gap:12px;color:var(--text-secondary)">Recording starts…'
            f'<span style="display:flex;align-items:center;gap:8px">{esc}<span style="{CAPTION}">cancel</span></span></div></div>')


# ---------------------------------------------------------------- 04/05 Recording pill (280x48), DESIGN_SPEC 4.4 / 4.5
def timer(time='00:12:47', paused=False):
    hh, mm, ss = time.split(':')
    p = ' paused' if paused else ''
    return f'<span class="timer sm{p}" role="timer"><b>{hh}</b><i>:</i><b>{mm}</b><i>:</i><b>{ss}</b></span>'


def toggle_btn(name, label, pressed=False, disabled=False, title='', keys=''):
    """IconButton na forma de alternância (spec 3.9, 2026-12-06): aria-pressed; afundado = fundo surface.sunken."""
    d = ' disabled' if disabled else ''
    t = f' title="{title}"' if title else ''
    k = f' aria-keyshortcuts="{keys}"' if keys else ''
    return (f'<button class="iconbtn tgl" tabindex="-1" aria-label="{label}" aria-pressed="{"true" if pressed else "false"}"'
            f'{d}{t}{k}>{ic(name)}</button>')


def mic_button(h=None, mic='live', os='mac'):
    """Mudo do microfone na pílula (spec 4.4): live = mic · muted = mic-off afundado · off = indisponível (40 %, sem clique).
    O rótulo acessível é fixo ("Mute microphone"); o estado vai no aria-pressed."""
    title = {'live': f'Mute mic · {shortcut("mute", os)}', 'muted': f'Unmute mic · {shortcut("mute", os)}',
             'off': 'Microphone unavailable'}[mic]
    btn = toggle_btn('mic' if mic == 'live' else 'mic-off', 'Mute microphone', pressed=mic == 'muted', disabled=mic == 'off',
                     title=title, keys='Control+Shift+U')
    return hit(h, 'mic', btn, r=7, g=1)


def pill(h=None, paused=False, time='00:12:47', lit=5, muted=False, menu_open=None, mic='live', sys_='live',
         expanded=False, os='mac'):
    """[II] ⋯ timer meter [mic] ... [■ lit] while recording; [▶] ⋯ timer(blinking) empty-meter [mic] ... [■ off] when paused.
    There is no REC dot: the lit stop cap is the recording light (spec 4.4).
    mic: 'live' | 'muted' | 'off' (unavailable). sys_: 'live' | 'muted'. muted=True (legado): nada entra (mic e sistema mudos).
    expanded: direção C (2026-12-06), "Keep controls open": Mute system, Add marker, fio e Discard… na mesma fileira,
    392×48; o ⋯ vira Collapse controls. Compacta 280×48; padding 16 nas duas pontas (2026-12-08)."""
    if muted:
        mic, sys_ = ('muted' if mic == 'live' else mic), 'muted'
    if expanded:
        more = hit(h, 'collapse', '<button class="iconbtn" tabindex="-1" aria-label="Collapse controls" title="Collapse controls" '
                   'aria-expanded="true">' + ic('chevrons-right-left') + '</button>', r=7, g=1)
    else:
        more = hit(h, 'more', iconbtn('more', 'More', expanded=menu_open), r=7, g=1)
    stop = hit(h, 'stop', kc('■', 'sm red' + ('' if paused else ' lit'), extra=' aria-label="Stop"'), r=10, g=2, pos='tr')
    # o medidor junto mostra só o que vai para o arquivo; nada entrando = estado mudo (spec 3.3)
    silent = mic != 'live' and sys_ != 'live'
    empty = paused or silent
    bars = ''.join(f'<b class="{"" if empty or i > lit else "l"}"></b>' for i in range(1, 13))
    mcls = 'meter muted' if silent and not paused else 'meter'
    mtr = (f'<div class="{mcls}" role="meter" aria-valuenow="{0 if empty else lit}" aria-valuemin="0" aria-valuemax="8">{bars}</div>'
           f'{mic_button(h, mic, os)}')
    extra = ''
    if expanded:
        extra = ('<span class="pill-more" role="group" aria-label="More controls">'
                 + hit(h, 'sys', toggle_btn('volume' if sys_ == 'live' else 'volume-x', 'Mute system audio', pressed=sys_ == 'muted',
                                            title='Unmute system audio' if sys_ == 'muted' else 'Mute system audio'), r=7, g=1)
                 + hit(h, 'marker', f'<button class="iconbtn" tabindex="-1" aria-label="Add marker" title="Add marker · {shortcut("marker", os)}" '
                                    f'aria-keyshortcuts="Control+Shift+M"{" disabled" if paused else ""}>{ic("flag")}</button>', r=7, g=1)
                 + '<i class="pill-sep" aria-hidden="true"></i>'
                 + hit(h, 'discard', '<button class="iconbtn" tabindex="-1" aria-label="Discard recording…" title="Discard…">'
                                     + ic('trash-2') + '</button>', r=7, g=1)
                 + '</span>')
    if paused:
        ctl = hit(h, 'resume', kc('▶', 'sm', extra=' aria-label="Resume"'), r=10, g=2, pos='tl')
        state = '<span class="sr-only" aria-live="polite">Paused</span>'
    else:
        # pausa desenhada como duas barras (o texto "II" virava "ii" com o text-transform minúsculo das teclas)
        bars_icon = ('<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="currentColor">'
                     '<rect x="1.5" y="1" width="2.5" height="8" rx=".6"/><rect x="6" y="1" width="2.5" height="8" rx=".6"/></svg>')
        ctl = hit(h, 'pause', kc(bars_icon, 'sm', extra=' aria-label="Pause"'), r=10, g=2, pos='tl')
        state = ''
    # main controls at the two ends, the stop (the recording light) at the far right, where the eye lands;
    # pause/resume at the far left, then the ⋯ menu and the readouts (time, meter, mic) in the middle.
    # No spacer element: the stop is the last child and bundle.css pushes it with margin-left:auto (a spacer
    # would cost two gaps, which the 16 px padding at both ends needs, spec 4.4)
    cls = 'pill open' if expanded else 'pill'
    return f'<div class="{cls}">{ctl}{more}{timer(time, paused)}{mtr}{extra}{state}{stop}</div>'


def menu(h=None, mute_mic='Mute mic', mute_sys='Mute system', os='mac', keep=False, mic_off=False, paused=False):
    """Menu ⋯ da pílula (spec 4.4, 2026-12-06): 224 px; Keep controls open é uma caixa de seleção (check à direita)."""
    check = ic('check', 'width:13px;height:13px') if keep else ''
    keep_txt = f'<span>Keep controls open</span>{check}'
    items = [('mutemic', mute_mic, shortcut('mute', os), 'dis' if mic_off else ''), ('mutesys', mute_sys),
             ('marker', 'Add marker', shortcut('marker', os), 'dis' if paused else ''), '-',
             ('keep', keep_txt), '-',
             ('discard', 'Discard…')]
    # pill-menu: no drop shadow, which the pill window's shape would cut; a hairline inside (spec 4.4, 2026-12-14)
    return menu_list(items, width=224, h=h, cls='pill-menu')


def discard_confirm(h=None, time='12:47', width=None):
    """The Discard item opens this confirmation under the pill (3.7, Jornada 11). KEEP only closed it, so it is the ✕
    ("Keep recording", focused when it opens; esc does the same). DISCARD is the one key and is held 600 ms."""
    return toast('warning', 'Discard this recording?', f'{time} of video and audio will be deleted. Hold to discard.',
                 ['Discard'], h={'action': (h or {}).get('confirm'), 'close': (h or {}).get('keep')} if h else None,
                 keycaps=True, close=True, close_label='Keep recording', hint='keeps', hold=True,
                 role='alertdialog', width=width or pill_alert_w(), focus_close=True)


# ---------------------------------------------------------------- 06 Processing (360x200)
def processing(h=None, step='Transcribing', pct=64, quote='“…e então decidimos mover o lançamento”',
               title='meeting-2026-11-27.webm · 12:47', meta='whisper · base · pt-BR', eta='~0:38 left', note=None,
               cancel_label=None):
    """Processing (4.6). Uma importação (v1.6.14) troca o título (arquivo · duração), a linha de meta
    (`WebM · VP9 + Opus` ao compactar), a frase reconhecida por uma nota (`note`) e o nome acessível do CANCEL."""
    close = hit(h, 'close', iconbtn('x', 'Close'), r=8, g=0)
    aria = f' aria-label="{cancel_label}"' if cancel_label else ''
    cancel = hit(h, 'cancel', kc('CANCEL', 'act', extra=aria), r=12, g=3, pos='tl')
    if pct is None:
        # indeterminate: a 30% segment loops (spec 3.9); frozen mid-track in the static card
        bar = '<div class="progress indet" style="flex:1"><i style="animation:none;margin-left:36%"></i></div>'
        pct_txt, eta = '', ''
        quote_html = f'<span style="flex:1;min-width:0;{CAPTION}">The transcript starts in a moment.</span>'
    else:
        bar = f'<div class="progress" style="flex:1"><i style="width:{pct}%"></i></div>'
        pct_txt = f'{pct}%'
        quote_html = f'<i style="flex:1;min-width:0;color:var(--text-secondary);font-size:12px;line-height:16px">{quote}</i>'
    if note is not None:
        quote_html = f'<span style="flex:1;min-width:0;{CAPTION}">{note}</span>'
    return ('<div class="popup" style="height:200px;gap:4px">'
            f'<div class="hdr">{wordmark(tag=False)}{close}</div>'
            f'<span class="kr-label" style="color:var(--text-secondary)">{step}</span>'
            f'<b style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{title}</b>'
            f'<div style="display:flex;align-items:center;gap:8px;height:16px">{bar}'
            f'<span style="font:400 12px/16px var(--font-mono);color:var(--text-secondary);width:32px;text-align:right">{pct_txt}</span></div>'
            f'<div style="display:flex;justify-content:space-between;{CAPTION}">'
            f'<span>{meta}</span><span>{eta}</span></div>'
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
        # one error, one light (3.7): the danger light in the header and, larger, in a recessed bezel in the well
        head = (f'<span class="bezel sm">{lamp("danger")}</span><b style="{TITLE}">Not transcribed</b>'
                f'<span style="{CAPTION}">12:47 · video saved</span>')
    else:
        head = (f'<span class="ok" style="display:flex">{ic("circle-check")}</span><b style="{TITLE}">Ready</b>'
                f'<span style="{CAPTION}">12:47 · 1,842 words</span>')
    if failed:
        title, desc = {'failed': ('Transcription failed', 'whisper stopped at 41%: not enough memory for the medium model.'),
                       'noaudio': ('Couldn’t extract the audio', 'ffmpeg exited with an error. The video file is safe.')}[state]
        # regra dos botões de aviso (3.7): uma tecla só, a primária (RETRY, azul); a alternativa é texto
        retry = hit(h, 'retry', kc('RETRY', 'act blue'), r=11, g=3)
        smaller = hit(h, 'smaller', '<button class="lk" tabindex="-1">Use a smaller model</button>', r=7, g=2, pos='tl') if state == 'failed' else ''
        body = (f'<div style="height:{WELL_H}px;box-sizing:border-box" class="well">'
                '<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center;padding:0 12px">'
                f'<span class="bezel blink">{lamp("danger")}</span>'
                f'<b style="font-weight:500;margin-top:4px">{title}</b><span style="{CAPTION}">{desc}</span>'
                f'<div style="display:flex;align-items:center;gap:12px;margin-top:8px">{smaller}{retry}</div></div></div>')
    else:
        field = f'<div class="search">{ic("search")}{search or "Search transcript"}</div>'
        if search:
            field = f'<div class="search" style="color:var(--text-primary)">{ic("search", "color:var(--text-secondary)")}{search}</div>'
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
            # aviso em linha (3.7): luz apagada de 6 px (info), sem faixa azul; a ação é texto
            rerun = hit(h, 'rerun', '<button class="lk" tabindex="-1" style="margin:0 -6px 0 0">Re-run as…</button>', r=6, g=2, pos='r')
            banner = (f'<div class="note" style="min-height:28px;padding:0 8px">{lamp("info", True)}'
                      f'<span style="flex:1">Detected PT · 42% sure</span>{rerun}</div>')
        thumb = '' if (search or not rows) else _scroll_thumb(44, 64)
        body = (f'<div class="well fx-clip-ok" style="position:relative;height:{WELL_H}px;box-sizing:border-box;overflow:hidden">'
                f'{field}{banner}{rows}{thumb}</div>')
    k = knob('Export format', ['TXT', 'SRT', 'VTT', 'MD'], 1, 56)
    dim = 'opacity:.4;' if failed else ''
    fknob = hit(h, 'format', f'<span style="display:block;width:140px;{dim}">{k}</span>', r=40, g=0, pos='l')
    exports = hit(h, 'export', kc('SAVE', 'act', disabled=failed), r=12, g=3, pos='bl')
    copy = hit(h, 'copy', kc('COPY', 'orange act', disabled=failed), r=12, g=3, pos='b')
    link = 'display:flex;gap:6px;align-items:center'
    openv = hit(h, 'open', f'<span style="{link}">{ic("play")}Open video</span>', r=6, g=3, pos='l')
    folder = hit(h, 'folder', f'<span style="{link}">{ic("folder")}Show in folder</span>', r=6, g=3, pos='r')
    newrec = hit(h, 'newrec', kc('NEW REC', 'red act'), r=12, g=3, pos='br')
    return (f'<div class="popup" style="height:{DONE_H}px;gap:12px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:8px">{head}</div>'
            f'<div style="display:flex;gap:8px">{gear}{close}</div></div>'
            f'{body}'
            '<div style="display:flex;flex-direction:column;gap:8px"><span class="kr-label">Export</span>'
            f'<div style="display:flex;justify-content:center">{fknob}</div>'
            f'<div style="display:flex;gap:8px;justify-content:center;align-items:center">{exports}{copy}{newrec}</div></div>'
            f'<div style="display:flex;gap:16px;color:var(--text-secondary);margin-top:auto;justify-content:center">{openv}{folder}</div></div>')


# ---------------------------------------------------------------- 08 Settings (360x520, scrolls)
def _model(h, key, name, size, note, state, on=False, pct=38, msg='', tone='warning'):
    """state: ok · get · getdis (GET disabled) · dl (downloading) · none (no trailing control).
    ok (2026-12-08): the OK key, green glass, the same kc sm as GET, also on the chosen row (the blue radio marks
    the choice). A state, not an action: a span with role img, not a button."""
    radio = f'<span class="r {"on" if on else ""}"></span>'
    if state == 'ok':
        tail = f'<span class="kc sm greenglass" role="img" aria-label="{name} downloaded"><span>OK</span></span>'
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
        row += f'<div style="margin:-4px 0 0">{note_line(msg, tone, indent=22)}</div>'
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


# The five hotkey rows (36 px) and the 4 px gaps above them: what a collapsed HOTKEYS takes away (spec 4.8).
HOTKEYS_ROWS_H = 5 * 36 + 5 * 4


def _disclosure(label, open_):
    """A section label that is a disclosure button (spec 4.8, 2026-12-13): the label at the left, the chevron of the
    selects at the right, turned 180° when open."""
    turn = 'transform:rotate(180deg);' if open_ else ''
    return (f'<span class="kr-label" role="button" aria-expanded="{"true" if open_ else "false"}" '
            f'style="display:flex;align-items:center;justify-content:space-between;min-height:16px">{label}'
            f'{ic("down", f"width:14px;height:14px;color:var(--text-secondary);{turn}")}</span>')


def _choice(h, key, options, on):
    """Teclas de escolha lado a lado (KeycapChoice, spec 4.8): sm wide, a escolhida latched com o LED verde,
    como as de modo de Fontes. Cada tecla tem o marcador <key>_<legenda> (ex.: f_mp4)."""
    caps = ''.join(hit(h, f'{key}_{o.lower()}', kc(o, 'sm wide', led=(i == on), extra=' aria-pressed="true"' if i == on else ''),
                       r=11, g=2, pos='t')
                   for i, o in enumerate(options))
    return f'<span role="radiogroup" style="display:flex;gap:6px">{caps}</span>'


def _folder_well(change):
    """A pasta de saída num poço (spec 4.8, 2026-12-14): ícone, o nome em Sora, a pasta de cima em DM Mono e CHANGE
    dentro, à direita."""
    name = '<b style="font:500 13px/16px var(--font-ui);color:var(--text-primary)">KEYREC</b>'
    path = '<span style="font:400 11px/14px var(--font-mono);color:var(--text-secondary)">~/Movies</span>'
    return (f'<div class="well" style="flex-direction:row;align-items:center;gap:10px;min-height:48px;box-sizing:border-box;'
            f'padding:6px 6px 6px 12px">{ic("folder", "color:var(--text-secondary);flex:none")}'
            f'<span style="flex:1;min-width:0;display:grid;gap:2px">{name}{path}</span>{change}</div>')


def _row(label, ctl, min_h=28):
    return (f'<div style="display:flex;align-items:center;gap:8px;min-height:{min_h}px">'
            f'<span style="flex:1;min-width:0">{label}</span>{ctl}</div>')


def _link_row(h, key, label, value):
    ctl = (f'<span style="display:flex;align-items:center;gap:4px;color:var(--text-secondary)">'
           f'<span style="{MONO_SM}">{value}</span>{ic("right")}</span>')
    return hit(h, key, _row(label, ctl, 32), r=6, g=2, blk=True, pos='tl')


def settings(h=None, view='top', size_state=None, rec_pause=False, warn_pause='', translate=False, sel='base',
             small='get', medium='dl', large='get', msgs=None, overlay='', warn_start='', os='mac', keys_open=None):
    """view: 'top', 'bottom' (scrolled to the end) or an int scroll offset in px, measured with HOTKEYS open.
    msgs: {model name: (caption, tone)} shown under a model row.
    keys_open: HOTKEYS is a disclosure that starts collapsed (2026-12-13, spec 4.8). None opens it when the card
    is about a hotkey (a k_ marker, a hotkey being recorded or a warning), as the app opens it for a warning;
    a collapsed section is HOTKEYS_ROWS_H shorter, and an int view moves up by as much, so what it shows stays put."""
    msgs = msgs or {}
    if keys_open is None:
        keys_open = rec_pause or bool(warn_pause or warn_start) or any(k.startswith('k_') for k in (h or {}))
    if not keys_open and isinstance(view, int):
        view = max(0, view - HOTKEYS_ROWS_H)
    back = f'<span style="display:flex;align-items:center;gap:2px;color:var(--text-secondary)">{ic("left")}Back</span>'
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
    # v21: linhas com pino têm 36 px (o alvo do pino tem 32 px), assim dois alvos nunca se tocam
    chk_row = _row('Translate to English', hit(h, 'translate', toggle(translate, label='Translate to English'), r=8, g=1, pos='l'), 36)
    keys = (_keys(h, 'k_start', 'Start / Stop', shortcut_keys('start', os), warn=warn_start) +
            _keys(h, 'k_pause', 'Pause / Resume', shortcut_keys('pause', os), recording=rec_pause, warn=warn_pause) +
            _keys(h, 'k_marker', 'Marker', shortcut_keys('marker', os)) +
            _keys(h, 'k_mute', 'Mute mic', shortcut_keys('mute', os)) +   # 2026-12-06: mudo do microfone
            _keys(h, 'k_show', 'Show / Hide', shortcut_keys('show', os)))
    # Output (2026-12-14, ponto 12, opção B do Gabriel): a pasta num poço com CHANGE dentro; formato e
    # qualidade como teclas latched, uma linha cada (eram seletores)
    change = hit(h, 'change', kc('CHANGE', 'sm'), r=11, g=3, pos='l')
    fmt = hit(h, 'format', _choice(h, 'f', ['WebM', 'MP4'], 1), r=8, g=3, pos='l')
    qual = hit(h, 'quality', _choice(h, 'q', ['High', 'Medium', 'Low'], 0), r=8, g=3, pos='l')

    def grow(key, label, ctl, round_=999, min_h=28):
        return _row(label, hit(h, key, ctl, r=round_, g=3, pos='l'), min_h)

    general = (grow('launch', 'Launch at login', toggle(True, label='Launch at login'), 8, 36) +
               grow('hide', 'Hide pop-up in capture', toggle(True, label='Hide pop-up in capture'), 8, 36) +
               grow('uilang', 'App language', select('English'), 8) +
               '<div class="hw-ch" style="margin-top:8px">'
               + hit(h, 'countdown', f'<div class="hw-unit" style="width:148px;padding-top:4px"><span class="hw-eng">Countdown</span>{knob("Countdown", ["off", "3 s", "5 s", "10 s"], 1)}</div>', r=12, g=2, pos='tl')
               + hit(h, 'theme', f'<div class="hw-unit" style="width:148px;padding-top:4px"><span class="hw-eng">Theme</span>{knob("Theme", ["Auto", "Light", "Dark"], 0)}</div>', r=12, g=2, pos='tr')
               + '</div>')
    sec = 'display:flex;flex-direction:column;gap:4px'
    # v21: 6 px entre as linhas de modelo, para as teclas GET não formarem uma peça contínua
    content = (f'<div style="display:flex;flex-direction:column;gap:6px"><span class="kr-label" style="margin-bottom:-2px">Model</span>{rows}</div>'
               f'<div style="{sec}">{_row("<span class=kr-label>Language</span>", lang)}{chk_row}</div>'
               f'<div style="{sec}">{hit(h, "hotkeys", _disclosure("Hotkeys", keys_open), r=6, g=2, blk=True, pos="l")}{keys if keys_open else ""}</div>'
               f'<div style="{sec}"><span class="kr-label">Output</span>'
               f'{_folder_well(change)}'
               f'{_row("Format", fmt, 36)}{_row("Quality", qual, 36)}</div>'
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


# ---------------------------------------------------------------- 09 Permissions (360x368)
def permissions(h=None, screen=False, mic=False, foot='disabled'):
    def row(icon, name, desc, key, granted, border=''):
        if granted:
            slot = (f'<span style="display:flex;gap:4px;align-items:center;justify-content:flex-end;min-width:56px;{CAPTION}">'
                    f'<span class="ok" style="display:flex">{ic("check", "width:12px;height:12px")}</span>Granted</span>')
        else:
            slot = f'<span style="display:flex;justify-content:flex-end;min-width:56px">{hit(h, key, kc("ALLOW", "sm"), r=12, g=3, pos="tl")}</span>'
        return (f'<div style="display:flex;align-items:center;gap:8px;height:56px;padding:0 12px;{border}">'
                f'<span style="display:flex;color:var(--text-secondary)">{ic(icon)}</span><div style="flex:1;min-width:0">'
                f'<b style="display:block;font-weight:500">{name}</b><span style="display:block;{CAPTION};white-space:nowrap">{desc}</span></div>{slot}</div>')

    if foot == 'relaunch':
        buttons = hit(h, 'relaunch', kc('Relaunch KEYREC', 'blue act'), r=12, g=4)
    elif foot == 'continue':
        buttons = hit(h, 'continue', kc('CONTINUE', 'blue act'), r=12, g=4)
    else:
        buttons = kc('CONTINUE', 'blue act', disabled=True)
    return (f'<div class="popup" style="height:{PERM_H}px;gap:16px">'
            # v21 (2026-12-06): o mesmo cabeçalho compacto do Idle, à esquerda e sem tagline
            f'<div class="hdr">{wordmark()}</div>'
            '<div><b style="display:block;font:500 22px/28px var(--font-display);letter-spacing:-.22px">Two quick permissions</b>'
            '<p style="margin:4px 0 0;color:var(--text-secondary);line-height:18px">KEYREC records and transcribes on this Mac. Nothing leaves your computer.</p></div>'
            '<div style="display:flex;flex-direction:column;gap:8px"><div style="border-radius:10px;background:var(--surface-sunken)">'
            + row('monitor', 'Screen Recording', 'Needed to capture screen &amp; windows', 'allow_screen', screen)
            + row('mic', 'Microphone', 'Needed to record your voice', 'allow_mic', mic, 'border-top:1px solid var(--border-hairline)')
            + '</div><span style="font-size:11px;line-height:14px;color:var(--text-tertiary)">System audio uses ScreenCaptureKit (macOS 13+)</span></div>'
            f'<div style="display:flex;justify-content:flex-end;margin-top:auto">{buttons}</div></div>')


# ---------------------------------------------------------------- 09b First-run model (Windows and Linux, 360x368)
def first_model(h=None, state='pick'):
    """spec 4.9: on Windows and Linux the first run skips permissions and asks for a model.
    The choice is the crest knob (tiny · base · small, base recommended) with the chosen model's size and
    description beside it. state: pick · dl · nospace (the knob stays on base in all three)."""
    values = ['tiny', 'base', 'small']
    k = knob('Transcription model', values, 1, 52)
    busy = state == 'dl'
    dim = 'opacity:.4;' if busy else ''
    dial = hit(h, 'knob', f'<span style="display:block;width:148px;{dim}">{k}</span>', r=40, g=0, pos='tl')
    name = ('<span style="display:flex;align-items:baseline;gap:8px">'
            '<b style="font:500 15px/20px var(--font-display)">base</b>'
            '<span style="font:400 12px/18px var(--font-mono);color:var(--text-secondary)">142 MB</span></span>')
    badge = '' if busy else '<span style="color:var(--text-secondary);font-weight:500">Recommended</span>'
    desc = '<span style="display:block;color:var(--text-secondary);line-height:18px">Balanced speed and accuracy.</span>'
    if busy:
        cancel = hit(h, 'cancel_base', iconbtn('x', 'Cancel download'), r=7, g=0, pos='tr')
        status = ('<span style="display:flex;align-items:center;gap:6px;margin-top:8px">'
                  '<span class="progress" style="display:block;flex:1"><i style="width:38%"></i></span>'
                  f'<span style="font:400 11px/14px var(--font-mono);color:var(--text-secondary)">38%</span>{cancel}</span>')
    elif state == 'nospace':
        status = f'<div style="margin-top:8px">{note_line("Needs 157 MB. Only 90 MB free on C:.", "warning")}</div>'
    else:
        status = ''
    detail = (f'<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px">{name}{badge}{desc}{status}</div>')
    if state == 'pick':
        foot_txt = 'Downloads 142 MB once.'
        cont = hit(h, 'continue', kc('CONTINUE', 'blue act'), r=12, g=4)
    elif busy:
        foot_txt = 'Downloading base · 54 of 142 MB'
        cont = kc('CONTINUE', 'blue act', disabled=True)
    else:
        foot_txt = 'Free some space or turn to tiny (75 MB).'
        cont = kc('CONTINUE', 'blue act', disabled=True)
    return (f'<div class="popup" style="height:{MODEL_H}px;gap:16px">'
            # v21 (2026-12-06): o mesmo cabeçalho compacto do Idle, à esquerda e sem tagline
            f'<div class="hdr">{wordmark()}</div>'
            '<div><b style="display:block;font:500 22px/28px var(--font-display);letter-spacing:-.22px">Pick a transcription model</b>'
            '<p style="margin:4px 0 0;color:var(--text-secondary);line-height:18px">Whisper runs on this computer. You can switch models later in Settings.</p></div>'
            f'<div style="display:flex;align-items:center;gap:12px;padding:8px 12px;border-radius:10px;background:var(--surface-sunken)">{dial}{detail}</div>'
            f'<div style="display:flex;align-items:center;gap:12px;margin-top:auto"><span style="flex:1;{CAPTION}">{foot_txt}</span>{cont}</div></div>')


# ---------------------------------------------------------------- alerts (3.7): "lâmpada de painel", 2026-12-06
# A plate (surface-raised) with a state light in the top-right corner, the pin-light recipe (3.5) in the meter colours.
# Buttons: at most ONE key per alert (the primary, the system's small key kc sm, 32 px, blue, or red when it deletes); any other real
# choice is quiet text; a button that would only close (OK, Dismiss, Keep) is not drawn: it is the ✕ in the corner
# (iconbtn 28 px, ic('x') 14 px, aria-label of what it does), and esc does the same.
# Behaviour: if an alert has a control (✕, key or text action) it stays until used; if it has none it goes after 4 s
# (the timer stops under the pointer or the focus). Warnings and errors with no decision stay with a ✕ (this replaces
# the old "every toast goes after 4 s"). Decisions stay until chosen; blocking alerts stay while the block lasts.
ALERT_W = 328        # under the panel: the content edges (360 - 2 x 16)


def pill_alert_w():
    """Under the pill an alert is as wide as the pill (3.7: the alert takes the width of its host)."""
    return globals().get('PILL_W', 280)


def toast(tone, title, desc, action=None, h=None, icon=None, keycaps=False, close=None, close_label='Dismiss',
          hint=None, hold=False, role=None, width=None, focus_close=False):
    """action: one label or a list; the LAST is the primary. keycaps=True draws the primary as the one key (blue, or
    red with hold=True); the others are text. Without keycaps every action is text (e.g. Show).
    close: None = by rule (warning and danger with no decision get the ✕), True or False to force it.
    h keys: action (primary), action2 / action3 (text), close (the ✕)."""
    kind, default_icon = TONES[tone]
    icon = icon or default_icon
    if tone == 'warning' and icon == 'alert':
        icon = None  # point 20: the amber light is the warning; the text starts right after it
    acts = action if isinstance(action, (list, tuple)) else ([action] if action else [])
    decision = keycaps and bool(acts)
    if close is None:
        close = tone in ('warning', 'danger') and not decision
    act = ''
    if acts:
        names = ['action', 'action2', 'action3']
        prim = acts[-1] if keycaps else None
        texts = acts[:-1] if keycaps else acts
        out = ''
        if hint:
            out += f'<span class="hint"><span class="kc mini" aria-hidden="true"><span>esc</span></span>{hint}</span>'
        # h keys follow the position in the list (action, action2, ...), as before
        for n, a in enumerate(texts):
            out += hit(h, names[n], f'<button class="lk" tabindex="-1">{a}</button>', r=7, g=0, pos='b')
        if prim:
            var = 'red hold' if hold else 'blue'
            fill = '<i class="fill" aria-hidden="true"></i>' if hold else ''
            # the system's small key (kc sm, 32 px, legend 10 px), the same as GET, ALLOW and CHANGE in the panel rows
            out += hit(h, names[len(acts) - 1], f'<button class="kc sm {var}" tabindex="-1"><span>{prim}</span>{fill}</button>', r=11, g=2, pos='b')
        act = f'<div class="acts">{out}</div>'
    x = ''
    if close:
        ring = ' style="outline:2px solid var(--focus-ring);outline-offset:1px"' if focus_close else ''
        x = hit(h, 'close', f'<button class="iconbtn x" tabindex="-1" aria-label="{close_label}"{ring}>{ic("x")}</button>', r=8, g=0)
    role = role or ('alert' if (tone in ('warning', 'danger') or decision) else 'status')
    lab = f' aria-label="{title}"' if role == 'alertdialog' else ''
    cls = 'toast' + (' has-x' if close else '') + (' blink' if tone == 'danger' else '') + ('' if icon else ' no-ic')
    stays = 'control' if (close or acts) else 'timed'
    return (f'<div class="{cls}" style="--w:{width or ALERT_W}px" role="{role}"{lab} data-stays="{stays}">{lamp(tone)}{ic(icon) if icon else ""}'
            f'<div class="tx"><b>{title}</b><p>{desc}</p>{act}</div>' + (f'<span class="corner">{x}</span>' if x else '') + '</div>')


def welcome_toast(static=True, width=None):
    """Aviso de boas-vindas (Idle, primeira vez): as seis teclas K E Y R E C descem em sequência (0,72 s no total,
    bundle.css kr-welcome-press); sem movimento reduzido elas só aparecem paradas. static=True congela nos cartões.
    É um "tudo certo": luz verde antes do título, sem controle, some em 4 s."""
    cls = 'toast welcome static' if static else 'toast welcome'
    return (f'<div class="{cls}" style="--w:{width or ALERT_W}px" role="status" data-stays="timed">{wordmark()}'
            f'<div><b>{lamp("success")}You’re all set</b><p>Nothing leaves your computer.</p></div></div>')


# ---------------------------------------------------------------- Library (inside Settings, 360x520) · plan 04 §4.4
LIB = [('Today', [('meeting-2026-11-27', '12:47', '1,842 words · pt-BR', 'ok'),
                  ('demo-onboarding', '03:05', '402 words · en', 'ok')]),
       ('This week', [('standup-2026-11-24', '15:20', 'Not transcribed', 'none'),
                      ('interview-draft', '41:08', 'File missing', 'missing')]),
       ('Earlier', [('kickoff-2026-10-30', '58:12', '7,904 words · pt-BR', 'ok')])]


def library(h=None, menu_open=False, empty=False, os='mac', import_link=True):
    """Biblioteca. import_link (v1.6.14): o rodapé tem dois links, a pasta à esquerda e Import video… à direita."""
    back = hit(h, 'back', f'<span style="display:flex;align-items:center;gap:2px;color:var(--text-secondary)">{ic("left")}Back</span>', r=6, g=3, pos='t')
    search = hit(h, 'search', f'<div class="search" style="background:var(--surface-sunken)">{ic("search")}Search recordings and transcripts</div>', r=7, g=3, blk=True, pos='tl')
    body = ''
    if empty:
        body = (f'<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center">'
                f'{ic("folder", "width:20px;height:20px;color:var(--text-secondary)")}'
                '<b style="font-weight:500;margin-top:4px">No recordings yet</b>'
                f'<span style="{CAPTION}">Press REC or {shortcut("start", os)} to make the first one.</span></div>')
    else:
        n = 0
        for group, items in LIB:
            body += f'<span class="kr-label" style="margin-top:8px">{group}</span>'
            for name, dur, sub, st in items:
                dim = 'color:var(--text-secondary)' if st == 'missing' else ''
                subc = {'ok': 'var(--text-secondary)', 'none': 'var(--text-secondary)', 'missing': 'var(--text-secondary)'}[st]
                lead = {'ok': '', 'none': ic('info', 'width:12px;height:12px;color:var(--info)'),
                        'missing': ic('alert', 'width:12px;height:12px;color:var(--ink-warning)')}[st]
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
    folder = hit(h, 'folder', f'<span style="display:flex;gap:6px;align-items:center;color:var(--text-secondary)">{ic("folder")}Open recordings folder</span>', r=6, g=3, pos='r')
    importer = ''
    if import_link:
        importer = hit(h, 'import', f'<span style="display:flex;gap:6px;align-items:center;color:var(--text-secondary)">{ic("file-video-camera")}Import video…</span>', r=6, g=3, pos='r')
    foot_justify = 'space-between' if import_link else 'center'
    return (f'<div class="popup" style="position:relative;height:{SET_H}px;gap:8px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}<b style="{TITLE}">Recordings</b></div>'
            f'<span style="{MONO_SM};color:var(--text-secondary)">{"0" if empty else "14 · 3.2 GB"}</span></div>'
            f'{search}<div style="flex:1;min-height:0;display:flex;flex-direction:column;gap:2px">{body}</div>'
            f'<div style="display:flex;justify-content:{foot_justify};padding-top:4px">{folder}{importer}</div>{overlay}</div>')


# ---------------------------------------------------------------- About and updates (inside Settings, 360x440) · plan 04 §5.3
def about(h=None):
    """Sobre (v1.6.4): atualização manual, sem auto-update (decisão de 2026-12-04; PKG-06 é futuro).
    Diz como atualizar e leva à página de Releases do GitHub, o único host externo permitido."""
    back = hit(h, 'back', f'<span style="display:flex;align-items:center;gap:2px;color:var(--text-secondary)">{ic("left")}Back</span>', r=6, g=3, pos='t')
    release = hit(h, 'release', f'<span style="display:flex;align-items:center;gap:6px;color:var(--text-secondary)">{ic("download")}Download new version</span>', r=6, g=3, pos='r')
    return (f'<div class="popup" style="height:{ABOUT_H}px;gap:16px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}<b style="{TITLE}">About</b></div></div>'
            '<div style="display:flex;align-items:center;gap:12px">'
            f'{wordmark(tag=False)}<span style="display:flex;flex-direction:column;gap:2px"><b style="font-weight:500">KEYREC 1.0.0</b>'
            f'<span style="{CAPTION}">Records and transcribes on this computer. Nothing leaves it.</span></span></div>'
            '<div style="display:flex;flex-direction:column;gap:8px"><span class="kr-label">Updates</span>'
            f'<span style="{CAPTION}">KEYREC updates by hand: download the newest release from GitHub and install it over this one.</span>'
            f'{release}</div></div>')


# ---------------------------------------------------------------- OS chrome around the pop-up (context, not app screens)
def tray_svg(kind='closed', size=16):
    """Ícone da bandeja: uma tecla c realista (docs/design/MARCA.md §3), igual em macOS, Windows e Linux.
    Regra do LED (v1.6): o LED só existe enquanto algo está sendo gravado.
    closed: tecla branca, sem LED (app em segundo plano, pop-up fechado)
    open: tecla vermelha, sem LED (pop-up aberto, repouso)
    recording: tecla vermelha, LED piscando (duration-pulse 1600 ms)
    transcribing: tecla VERMELHA com um arco girando (loading) no lugar do LED; no máximo 4 quadros por segundo (plano 04 §3.2)
    O desenho vem de docs/design/icones/svg/tray-<estado>-<16|20|24|32>.svg: usa a escala do Windows
    mais próxima acima de `size` (16 px na tela e no build são o mesmo arquivo)."""
    src = next((n for n in (16, 20, 24, 32) if n >= size), 32)
    s = icone_svg(f'tray-{kind}-{src}.svg', size, f'tray-{kind}-{size}-')
    if kind == 'recording':
        blink = '<animate attributeName="opacity" values="1;.15;1" dur="1.6s" repeatCount="indefinite"/>'
        s = re.sub(r'(<circle id="[^"]*led(?:-halo)?"[^>]*?)/>', r'\1>' + blink + '</circle>', s)
    elif kind == 'transcribing':
        m = re.search(r'data-cx="([\d.]+)" data-cy="([\d.]+)"', s)
        c = f'{m[1]} {m[2]}'
        spin = ('<animateTransform attributeName="transform" type="rotate" '
                f'values="0 {c};90 {c};180 {c};270 {c};360 {c}" calcMode="discrete" dur="1s" repeatCount="indefinite"/>')
        s = re.sub(r'(<path id="[^"]*arc"[^>]*?)/>', r'\1>' + spin + '</path>', s)
    return s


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
    start, pause = shortcut('start', os), shortcut('pause', os)
    # Import video… (v1.6.14) vem depois de Open last transcript e só fica ativo em Idle, Done, Settings e Error.
    if state == 'recording':
        items = [('start', 'Stop recording', start), ('pause', 'Pause', pause), '-',
                 ('last', 'Open last transcript'), ('import', 'Import video…', '', 'dis'), ('settings', 'Settings…', '', 'dis'),
                 '-', ('quit', 'Quit KEYREC')]
    elif state == 'first':
        items = [('start', 'Start recording', start), ('pause', 'Pause', pause, 'dis'), '-',
                 ('last', 'Open last transcript', '', 'dis'), ('import', 'Import video…'), ('settings', 'Settings…'), '-',
                 ('quit', 'Quit KEYREC')]
    elif state == 'importing':
        items = [('start', 'Start recording', start, 'dis'), ('pause', 'Pause', pause, 'dis'), '-',
                 ('last', 'Open last transcript'), ('import', 'Import video…', '', 'dis'), ('settings', 'Settings…', '', 'dis'),
                 '-', ('quit', 'Quit KEYREC')]
    else:
        items = [('start', 'Start recording', start), ('pause', 'Pause', pause, 'dis'), '-',
                 ('last', 'Open last transcript'), ('import', 'Import video…'), ('settings', 'Settings…'), '-',
                 ('quit', 'Quit KEYREC')]
    width = 220 if os == 'mac' else 252
    return menu_list(items, width=width, h=h)
