"""Proposta da pílula: mudo do microfone direto na pílula e uma opção no ⋯ para deixar os controles abertos.
Gera proposta-pilula.html ao lado: demonstração ao vivo (temas claro e escuro, borda de cima e de baixo), três
direções com quadros de estado, a recomendação e o que mudaria na DESIGN_SPEC.

Uso: python docs/design/revisao-telas/proposta_pilula.py
Página de revisão para o Gabriel (proposta, não implementação). A base é a pílula real de screens.py e bundle.css;
a fonte continua sendo a DESIGN_SPEC (§3.3, §3.6, §4.4, §4.5, §5).
"""
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'design-system' / 'gerador-fluxos'))
import render  # noqa: E402
import screens as S  # noqa: E402

FONTS = '../../../src/renderer/assets/fonts'
OS_KEYS = {'mic': 'Ctrl+Shift+U', 'marker': 'Ctrl+Shift+M'}   # v1 só Windows: Ctrl+Shift+letra

ICONS = dict(S.ICONS)
ICONS.update({
    'flag': '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
    'trash': '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>'
             '<path d="M10 11v6"/><path d="M14 11v6"/>',
    'pin': '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76'
           'a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    'fold-v': '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
    'fold-h': '<path d="m20 17-5-5 5-5"/><path d="m4 17 5-5-5-5"/>',
})

PAUSE_BARS = ('<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="currentColor">'
              '<rect x="1.5" y="1" width="2.5" height="8" rx=".6"/><rect x="6" y="1" width="2.5" height="8" rx=".6"/></svg>')


def ico(name, cls=''):
    c = f'ic {cls}'.strip()
    return f'<svg class="{c}" viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>'


def kcap(act, legend, label, cls='', title=''):
    t = f' title="{title}"' if title else ''
    return (f'<button type="button" class="kc sm {cls}" data-act="{act}" aria-label="{label}"{t}>'
            f'<span>{legend}</span></button>')


def ib(act, inner, label, cls='', pressed=None, disabled=False, title='', extra=''):
    p = '' if pressed is None else f' aria-pressed="{"true" if pressed else "false"}"'
    d = ' disabled' if disabled else ''
    t = f' title="{title}"' if title else ''
    return f'<button type="button" class="iconbtn {cls}" data-act="{act}" aria-label="{label}"{p}{d}{t}{extra}>{inner}</button>'


def meter(lit, src='mix', muted=False, cut=False, n=8):
    bars = ''.join(f'<b class="{"l" if (not muted and not cut and i <= lit) else ""}"></b>' for i in range(1, n + 1))
    cls = 'meter' + (' muted' if muted else '') + (' cut' if cut else '')
    lab = {'mix': 'Level', 'mic': 'Microphone level', 'sys': 'System audio level'}[src]
    w = n * 3 + (n - 1) * 2
    svg = (f'<svg viewBox="0 0 {w} 16" aria-hidden="true"><path d="M-1 15 {w + 1} 1" stroke="var(--surface-popup-solid)" '
           f'stroke-width="4.5" fill="none"/><path d="M-1 15 {w + 1} 1" stroke="var(--text-secondary)" stroke-width="1.5" '
           f'stroke-linecap="round" fill="none"/></svg>')
    now = 0 if (muted or cut) else lit
    return (f'<div class="{cls}" data-src="{src}" role="meter" aria-label="{lab}" aria-valuemin="0" aria-valuemax="{n}" '
            f'aria-valuenow="{now}">{bars}{svg}</div>')


def mic_btn(mic, extra_cls=''):
    """Mudo do microfone: botão plano (UI secundária é plana, §1), alternância com aria-pressed; o rótulo não muda."""
    title = {'live': f'Mute mic · {OS_KEYS["mic"]}', 'muted': f'Unmute mic · {OS_KEYS["mic"]}',
             'off': 'Microphone unavailable'}[mic]
    return ib('mic', ico('mic', 'mic-on') + ico('mic-off', 'mic-off'), 'Mute microphone', f'mute mic {extra_cls}'.strip(),
              pressed=(mic == 'muted'), disabled=(mic == 'off'), title=title,
              extra=f' aria-keyshortcuts="Control+Shift+U"')


def sys_btn(sys_):
    title = 'Unmute system audio' if sys_ == 'muted' else 'Mute system audio'
    return ib('sys', ico('volume', 'sys-on') + ico('volume-x', 'sys-off'), 'Mute system audio', 'mute sys',
              pressed=(sys_ == 'muted'), title=title)


def menu(dir_, mic, sys_, keep, paused, mid):
    def mi(act, icon, label, kbd='', role='menuitem', checked=None, dis=False):
        c = '' if checked is None else f' aria-checked="{"true" if checked else "false"}"'
        d = ' aria-disabled="true"' if dis else ''
        k = f'<kbd>{kbd}</kbd>' if kbd else ''
        return (f'<button type="button" class="mi{" dis" if dis else ""}" role="{role}" data-act="{act}" tabindex="-1"{c}{d}>'
                f'<span class="mil">{icon}{label}</span>{k}</button>')
    keep_label = 'Keep menu open' if dir_ == 'A' else 'Keep controls open'
    items = (
        mi('mic', ico('mic-off', 'mic-on') + ico('mic', 'mic-off'),
           '<span class="mic-on">Mute mic</span><span class="mic-off">Unmute mic</span>', OS_KEYS['mic'], dis=(mic == 'off'))
        + mi('sys', ico('volume-x', 'sys-on') + ico('volume', 'sys-off'),
             '<span class="sys-on">Mute system</span><span class="sys-off">Unmute system</span>')
        + mi('marker', ico('flag'), 'Add marker', OS_KEYS['marker'], dis=paused)
        + '<div class="sep" role="separator"></div>'
        + mi('keep', ico('pin'), keep_label, role='menuitemcheckbox', checked=keep).replace(
            '</button>', ico('check', 'chk') + '</button>')
        + '<div class="sep" role="separator"></div>'
        + mi('discard', ico('trash'), 'Discard…'))
    return f'<div class="menu pl-menu" role="menu" id="{mid}" aria-label="Recording options">{items}</div>'


def confirm(time='12:47', uid='c'):
    return ('<div class="menu pl-confirm" role="alertdialog" aria-label="Discard recording" aria-describedby="' + uid + '-d">'
            '<b>Discard this recording?</b>'
            f'<p id="{uid}-d"><span class="cf-t">{time}</span> of video and audio will be deleted. This can’t be undone.</p>'
            '<div class="cf-row"><span class="cf-esc">esc keeps</span>'
            + kcap('keep-rec', 'keep', 'Keep recording') + kcap('discard-yes', 'discard', 'Discard recording', 'red')
            + '</div></div>')


_N = [0]


def pill(dir_='B', mode='compact', edge='top', paused=False, mic='live', sys_='live', mic_lit=5, sys_lit=3,
         pop=None, demo=False, flash=False, fv=None, time='00:12:47'):
    """dir_: A menu preso · B gaveta · C pílula larga. pop: None | 'menu' | 'confirm'. fv: data-act a marcar com o anel de foco."""
    _N[0] += 1
    uid = f'{"d" if demo else "s"}{dir_}{_N[0]}'
    hh, mm, ss = time.split(':')
    live_mic = mic == 'live'
    live_sys = sys_ == 'live'
    mix = 0 if paused else max(mic_lit if live_mic else 0, sys_lit if live_sys else 0)
    mix_muted = (not paused) and not (live_mic or live_sys)
    keep = mode == 'expanded'
    ctl = (kcap('pause', PAUSE_BARS, 'Pause', 'k-pause', title='Pause · Ctrl+Shift+P')
           + kcap('pause', '▶', 'Resume', 'k-resume', title='Resume · Ctrl+Shift+P'))
    more = ib('more', ico('more'), 'More', 'more', extra=f' aria-haspopup="menu" aria-expanded="{"true" if pop == "menu" or (dir_ == "A" and keep) else "false"}" aria-controls="{uid}-m"')
    fold = ib('fold', ico('fold-h' if dir_ == 'C' else 'fold-v'), 'Collapse controls', 'fold', title='Collapse controls',
              extra=f' aria-expanded="true" aria-controls="{uid}-x"') if dir_ in 'BC' else ''
    tmr = (f'<span class="timer sm{" paused" if paused else ""}" role="timer" aria-label="Elapsed time">'
           f'<b>{hh}</b><i>:</i><b>{mm}</b><i>:</i><b>{ss}</b></span>')
    flash_html = f'<span class="flash" aria-hidden="true">{ico("flag")}<span class="ftxt">Marker <span class="ft">{mm}:{ss}</span></span></span>'
    mg = f'<span class="mg">{flash_html}{meter(mix, "mix", muted=mix_muted)}{mic_btn(mic)}</span>'
    stop = kcap('stop', '■', 'Stop', 'red stop' + ('' if paused else ' lit'), title='Stop · Ctrl+Shift+R')
    marker = ib('marker', ico('flag'), 'Add marker', 'mk', disabled=paused, title=f'Add marker · {OS_KEYS["marker"]}',
                extra=' aria-keyshortcuts="Control+Shift+M"')
    discard = ib('discard', ico('trash'), 'Discard recording…', 'dc', title='Discard…')
    inline = ''
    if dir_ == 'C':
        inline = (f'<span class="pl-inl" id="{uid}-x" role="group" aria-label="More controls"><span class="pl-inl-in">'
                  f'{sys_btn(sys_)}{marker}<i class="vsep"></i>{discard}</span></span>')
    main = (f'<div class="pl-row main">{ctl}{more}{fold}{tmr}{mg}{inline}<span class="sp"></span>{stop}</div>')
    deck = ''
    if dir_ == 'B':
        mic_m = meter(0 if paused else mic_lit, 'mic', muted=(mic == 'muted' and not paused), cut=(mic == 'off'))
        sys_m = meter(0 if paused else sys_lit, 'sys', muted=(sys_ == 'muted' and not paused))
        deck = (f'<div class="pl-deck" id="{uid}-x" role="group" aria-label="Recording controls"><div class="pl-deck-in"><div class="pl-row dk">'
                f'<span class="ch">{mic_btn(mic, "dmic")}{mic_m}</span><span class="ch">{sys_btn(sys_)}{sys_m}</span>'
                f'<span class="sp"></span>{marker}<i class="vsep"></i>{discard}</div></div></div>')
    pop_html = ''
    if dir_ != 'B' or demo or pop:
        show_menu = pop == 'menu' or (dir_ == 'A' and keep)
        pop_html = (f'<div class="pl-pop m"{"" if show_menu else " hidden"}>{menu(dir_, mic, sys_, keep, paused, uid + "-m")}</div>'
                    f'<div class="pl-pop c"{"" if pop == "confirm" else " hidden"}>{confirm(mm + ":" + ss, uid)}</div>')
    live = '<span class="sr-only" aria-live="polite">Paused</span>' if paused and not demo else ''
    attrs = (f'data-dir="{dir_}" data-mode="{mode}" data-edge="{edge}" data-paused="{1 if paused else 0}" '
             f'data-mic="{mic}" data-sys="{sys_}"' + (' data-flash' if flash else '') + (' data-demo' if demo else '')
             + (f' data-fv="{fv}"' if fv else ''))
    return f'<div class="pl" {attrs}><div class="pl-box">{main}{deck}</div>{pop_html}{live}</div>'


# ------------------------------------------------------------------------------------------- quadros estáticos
def cell(inner, cap, edge=None, h=None, wide=False):
    st = f' style="height:{h}px"' if h else ''
    e = ''
    if edge == 'top':
        e = '<i class="edge t" aria-hidden="true"><span>borda de cima da tela</span></i>'
    elif edge == 'bottom':
        e = '<i class="edge b" aria-hidden="true"><span>barra de tarefas</span></i>'
    cls = f'cell{" wide" if wide else ""}{" e-" + edge if edge else ""}'
    return (f'<figure class="{cls}"><div class="cell-art" inert{st}>{e}<div class="cell-pl">{inner}</div></div>'
            f'<figcaption>{cap}</figcaption></figure>')


def board(cells, cols=2):
    return f'<div class="fit" data-w="720" data-wm="400"><div class="board c{cols}">{"".join(cells)}</div></div>'


def mute_states():
    return board([
        cell(pill(mic='live'), '<b>Ao vivo.</b> Ícone de microfone em cinza; o medidor mostra o que entra no arquivo.'),
        cell(pill(mic='muted', sys_lit=3), '<b>Mudo, sistema ligado.</b> Microfone cortado e afundado; o medidor segue só com o áudio do sistema.'),
        cell(pill(mic='muted', sys_='muted'), '<b>Nada entra.</b> Microfone e sistema mudos: barras vazias e esmaecidas, o estado mudo da §3.3.'),
        cell(pill(mic='off'), '<b>Indisponível.</b> Microfone desligado no Idle ou desconectado: ícone cortado a 40 %, sem clique.'),
        cell(pill(mic='muted', paused=True), '<b>Pausado e mudo.</b> O mudo continua valendo; o medidor fica vazio como em toda pausa.'),
        cell(pill(mic='live', fv='mic'), '<b>Foco pelo teclado.</b> Tab chega ao botão; Espaço alterna. Ctrl+Shift+U faz o mesmo de qualquer lugar.'),
    ])


def dir_a():
    return board([
        cell(pill('A', pop='menu'), 'O ⋯ ganha <b>Keep menu open</b>, uma caixa de seleção.', edge='top', h=290),
        cell(pill('A', 'expanded', mic='muted'), 'Marcado, o menu fica preso sob a pílula: escolher um item não o fecha.', edge='top', h=290),
        cell(pill('A', 'expanded', 'bottom'), 'Na borda de baixo o menu preso abre para cima.', edge='bottom', h=290),
        cell(pill('A', 'expanded', paused=True), 'Pausado: o menu continua preso; Add marker fica desativado.', edge='top', h=290),
    ])


def dir_b():
    return board([
        cell(pill('B', pop='menu'), 'O ⋯ ganha <b>Keep controls open</b>, uma caixa de seleção.', edge='top', h=290),
        cell(pill('B', 'expanded', mic='muted'), 'Marcado, sai uma gaveta da própria pílula: o medidor se divide em MIC e SYS, cada um com seu mudo.', edge='top', h=290),
        cell(pill('B', 'expanded', 'bottom', sys_='muted'), 'Na borda de baixo a gaveta abre para cima e a fileira da pílula não se move.', edge='bottom', h=290),
        cell(pill('B', 'expanded', paused=True, mic='muted'), 'Pausado: a gaveta fica, os medidores esvaziam, o mudo vale e o marcador desativa.', edge='top', h=290),
    ])


def dir_c():
    return board([
        cell(pill('C', pop='menu'), 'O ⋯ ganha <b>Keep controls open</b>.', edge='top', h=270, wide=True),
        cell(pill('C', 'expanded', mic='muted'), 'Marcado, os controles entram na mesma fileira: a pílula alarga de 272 para 384 px e a altura não muda.', edge='top', h=120, wide=True),
        cell(pill('C', 'expanded', 'bottom', paused=True), 'Na borda de baixo é igual (não cresce para cima nem para baixo). Pausado: marcador desativado.', edge='bottom', h=120, wide=True),
    ], cols=1)


def stage():
    pills = ''.join(pill(d, demo=True) for d in 'ABC')
    desk = ('<div class="win" aria-hidden="true"><div class="win-bar"><i></i><i></i><i></i></div>'
            '<div class="win-body"><div class="side"></div><div class="doc"><b></b><b></b><b class="s"></b><b></b><b class="s"></b></div></div></div>'
            '<div class="bar" aria-hidden="true"><span class="apps"><i></i><i></i><i></i><i></i><i></i></span><span class="clock">14:32</span></div>')
    return (f'<div class="fit" data-w="720" data-wm="400"><div class="stage" data-edge="top" id="stage" aria-label="Demonstração da pílula">'
            f'{desk}<div class="anchor">{pills}</div></div></div>')


# ------------------------------------------------------------------------------------------------- página
PAGE_CSS = r'''
/* VOICE  revisão de design, sóbria, para uma decisão do Gabriel
   IDEA   a própria pílula do KEYREC sobre uma mesa de trabalho: o objeto de verdade, depois os quadros de estado
   PICTURE a demonstração ao vivo no topo, com a pílula funcionando nas duas bordas da tela
   COLOUR tokens do KEYREC (Studio Grey e Night Board), sem cor nova
   TYPE   Sora na interface, DM Mono nos números
   LAYOUT coluna de 760 px; as maquetes têm 720 px e encolhem por zoom no celular */
@font-face{font-family:Sora;src:url(%F%/sora-latin-wght-normal.woff2);font-weight:100 800}
@font-face{font-family:"DM Mono";src:url(%F%/dm-mono-latin-300-normal.woff2);font-weight:300}
@font-face{font-family:"DM Mono";src:url(%F%/dm-mono-latin-400-normal.woff2);font-weight:400}
@font-face{font-family:"DM Mono";src:url(%F%/dm-mono-latin-500-normal.woff2);font-weight:500}
html,html body{background:#d9d8d5}
html.dk,html.dk body{background:#0e0e10}
*{box-sizing:border-box}
body{margin:0;padding:40px 24px 80px;font:300 15px/23px Sora,sans-serif;color:#1c1c1e;overflow-x:clip}
html.dk body{color:#ececee}
::selection{background:color-mix(in srgb,#2F6BFF 26%,transparent)}
.col{max-width:760px;margin:0 auto}
h1{font:500 26px/32px Sora,sans-serif;margin:0 0 12px;letter-spacing:-.015em;text-wrap:balance}
h2{font:500 19px/26px Sora,sans-serif;margin:56px 0 10px;letter-spacing:-.01em;text-wrap:balance}
h3{font:500 16px/22px Sora,sans-serif;margin:36px 0 8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
p,li,dd{color:#3d3d42;max-width:68ch}
html.dk p,html.dk li,html.dk dd{color:#b4b4ba}
p{margin:0 0 12px}
b,strong{font-weight:500;color:inherit}
html:not(.dk) b{color:#1c1c1e}
ul{margin:0 0 12px;padding-left:20px}li{margin:3px 0}
code,kbd.k{font:400 13px/18px "DM Mono",monospace;background:rgba(0,0,0,.06);padding:1px 5px;border-radius:5px;color:inherit}
html.dk code,html.dk kbd.k{background:rgba(255,255,255,.09)}
a{color:inherit;text-underline-offset:3px}
.tag{font:500 12px/18px Sora,sans-serif;padding:2px 9px;border-radius:999px;background:#2D59C3;color:#fff;letter-spacing:.01em}
.tg{display:inline-flex;gap:3px;padding:3px;border-radius:10px;background:rgba(0,0,0,.07)}
html.dk .tg{background:rgba(255,255,255,.08)}
.tg button{font:500 13px/18px Sora,sans-serif;border:0;border-radius:7px;padding:8px 13px;min-height:34px;background:none;color:inherit;cursor:pointer;transition:transform 120ms cubic-bezier(.23,1,.32,1)}
.tg button:active{transform:scale(.97)}
.tg button[aria-pressed="true"]{background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.14)}
html.dk .tg button[aria-pressed="true"]{background:#2c2c30}
.tg button:focus-visible,.lnk:focus-visible{outline:2px solid #2F6BFF;outline-offset:2px}
.ctrls{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin:18px 0 14px}
.ctrls label{font-size:13px;color:inherit;display:flex;align-items:center;gap:8px}
.ctrls .lab{font-size:13px;opacity:.85}
.lnk{font:500 13px/18px Sora,sans-serif;border:0;background:none;color:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer;padding:8px 4px;min-height:34px}
.try{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:4px 24px;margin:14px 0 0;padding:0;list-style:none;font-size:14px;line-height:21px}
.try li{max-width:none}
.try kbd.k{font-size:12px}
.persist{font-size:13px;line-height:19px;margin-top:10px}
nav.toc{display:flex;flex-wrap:wrap;gap:4px 16px;margin:16px 0 0;font-size:13px;line-height:20px}
nav.toc a{opacity:.8;text-decoration:none;padding:4px 0}nav.toc a:hover{opacity:1;text-decoration:underline}
.top-row{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;margin-top:16px}
.fit{width:720px;margin:0 auto}
.fit.narrow .board.c2{grid-template-columns:1fr}
@media (max-width:800px){body{padding:28px 16px 56px}h1{font-size:23px;line-height:29px}.fit{margin:0}}
/* palco: mesa de trabalho com uma janela e a barra de tarefas */
.stage{position:relative;height:360px;border-radius:16px;overflow:hidden;background:var(--bg-canvas);box-shadow:inset 0 0 0 1px var(--border-hairline)}
.win{position:absolute;left:56px;right:56px;top:70px;bottom:60px;border-radius:10px;background:var(--surface-raised);box-shadow:0 0 0 .5px rgba(0,0,0,.12),0 10px 30px rgba(0,0,0,.14);overflow:hidden}
.win-bar{height:28px;display:flex;justify-content:flex-end;gap:14px;align-items:center;padding:0 14px;border-bottom:1px solid var(--border-hairline)}
.win-bar i{width:10px;height:1.5px;background:var(--text-tertiary)}
.win-body{display:flex;height:calc(100% - 28px)}
.side{width:150px;border-right:1px solid var(--border-hairline);background:var(--surface-sunken)}
.doc{flex:1;padding:22px 26px;display:flex;flex-direction:column;gap:12px}
.doc b{display:block;height:8px;border-radius:4px;background:var(--surface-sunken);box-shadow:inset 0 0 0 100px var(--border-hairline)}
.doc b:first-child{width:46%;height:12px}.doc b.s{width:72%}
.bar{position:absolute;left:0;right:0;bottom:0;height:40px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--surface-popup-solid) 92%,transparent);border-top:1px solid var(--border-hairline)}
.bar .apps{display:flex;gap:8px}.bar .apps i{width:22px;height:22px;border-radius:6px;background:var(--surface-sunken);box-shadow:inset 0 0 0 100px var(--border-hairline)}
.bar .clock{position:absolute;right:16px;font:400 12px/16px var(--font-mono);color:color-mix(in srgb,var(--text-secondary),var(--text-primary) 35%)}
.anchor{position:absolute;left:50%;top:12px;width:max-content;transform:translateX(-50%);z-index:3}
.stage[data-edge="bottom"] .anchor{top:auto;bottom:52px}
/* quadros */
.board{display:grid;gap:14px}.board.c2{grid-template-columns:1fr 1fr}.board.c1{grid-template-columns:1fr}
.cell{margin:0;display:flex;flex-direction:column;gap:8px}
.cell-art{position:relative;height:96px;border-radius:14px;background:var(--bg-canvas);box-shadow:inset 0 0 0 1px var(--border-hairline);display:flex;justify-content:center;align-items:center;overflow:hidden}
.e-top .cell-art{align-items:flex-start}.e-bottom .cell-art{align-items:flex-end}
.e-top .cell-pl{width:max-content;margin-top:30px}.e-bottom .cell-pl{margin-bottom:42px}
.edge{position:absolute;left:0;right:0;display:flex;align-items:center;justify-content:center;font:400 11px/14px Sora,sans-serif;font-style:normal;color:color-mix(in srgb,var(--text-secondary),var(--text-primary) 35%)}
.edge.t{top:0;height:18px;border-bottom:1.5px dashed color-mix(in srgb,var(--text-secondary) 55%,transparent)}
.edge.b{bottom:0;height:30px;background:color-mix(in srgb,var(--surface-popup-solid) 92%,transparent);border-top:1px solid var(--border-hairline)}
figcaption{font-size:13px;line-height:19px;color:#3d3d42;padding:0 2px}
html.dk figcaption{color:#b4b4ba}
.pc{display:grid;grid-template-columns:1fr 1fr;gap:8px 28px;margin:16px 0 0}
.pc h4{font:500 13px/18px Sora,sans-serif;margin:0 0 2px}
.pc ul{font-size:14px;line-height:21px}
@media (max-width:640px){.pc{grid-template-columns:1fr}}
.rec{border-radius:14px;padding:18px 20px;margin:18px 0 0;background:rgba(0,0,0,.045)}
html.dk .rec{background:rgba(255,255,255,.05)}
.rec p:last-child{margin:0}
dl.spec{display:grid;grid-template-columns:minmax(0,170px) minmax(0,1fr);gap:12px 22px;margin:14px 0 0}
dl.spec dt{font:500 14px/22px Sora,sans-serif}
dl.spec dd{margin:0;font-size:14px;line-height:22px}
@media (max-width:640px){dl.spec{grid-template-columns:1fr;gap:2px}dl.spec dd{margin-bottom:12px}}
'''

PILL_CSS = r'''
/* ===== pílula proposta: mesma superfície, teclas e medidor do bundle.css, estendidos ===== */
.pl[hidden]{display:none!important}
.pl{position:relative;display:inline-block;font:300 13px/16px var(--font-ui);color:var(--text-primary);text-align:left}
.pl-box{display:flex;flex-direction:column;min-width:272px;border-radius:24px;background:var(--surface-popup);box-shadow:var(--shadow-popup);backdrop-filter:blur(30px) saturate(180%)}
.pl[data-edge="bottom"] .pl-box{flex-direction:column-reverse}
.pl-row{display:flex;align-items:center;gap:6px;height:48px;padding:0 6px 0 12px}
.pl-row>*{flex:none}
.pl .sp{flex:1 1 0;min-width:0}
.pl .kc.sm{--h:30px}
[data-theme="dark"] .pl .kc.red:not(.lit){--glow:transparent}
.pl .timer.paused{animation:kr-blink var(--duration-pulse) ease-in-out infinite}
.pl .iconbtn{width:28px;height:28px;-webkit-app-region:no-drag}
.pl .iconbtn .ic{width:16px;height:16px}
.pl .iconbtn:disabled{opacity:.4;cursor:default;transform:none}
.pl .iconbtn:disabled:hover{background:none}
.pl .iconbtn[aria-pressed="true"]{background:var(--surface-sunken);color:var(--text-primary);box-shadow:inset 0 1px 2px rgba(0,0,0,.14)}
[data-theme="dark"] .pl .iconbtn[aria-pressed="true"]{box-shadow:inset 0 1px 2px rgba(0,0,0,.5)}
.pl .meter{width:38px;flex:none;position:relative}
.pl .meter b{flex:none;width:3px;transition:background-color 60ms linear}
.pl .meter.muted b{opacity:.5}
.pl .meter svg{display:none}
.pl .meter.cut svg{display:block;position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.mg{position:relative;display:flex;align-items:center;gap:4px}
.flash{display:none;position:absolute;left:0;top:50%;transform:translateY(-50%);width:38px;align-items:center;justify-content:center;gap:5px;color:var(--text-secondary);white-space:nowrap;font:400 12px/16px var(--font-mono)}
.flash .ic{width:14px;height:14px}
.flash .ftxt{display:none;font-family:var(--font-ui);font-size:12px}
.flash .ft{font-family:var(--font-mono)}
.pl[data-flash] .flash{display:flex}
.pl[data-flash] .mg>.meter{visibility:hidden}
/* ícones e textos que trocam com o estado */
.pl:not([data-mic="live"]) .mic-on,.pl[data-mic="live"] .mic-off{display:none}
.pl:not([data-sys="live"]) .sys-on,.pl[data-sys="live"] .sys-off{display:none}
.pl[data-paused="1"] .k-pause,.pl[data-paused="0"] .k-resume{display:none}
.pl[data-mode="compact"] .fold{display:none}
.pl[data-mode="expanded"]:not([data-dir="A"]) .more{display:none}
.pl .vsep{width:1px;height:16px;background:var(--border-hairline);box-shadow:inset 0 0 0 100px var(--border-hairline)}
/* B: gaveta dentro da pílula */
.pl-deck{display:grid;grid-template-rows:0fr;transition:grid-template-rows 160ms var(--ease-out)}
.pl-deck-in{min-height:0;overflow:hidden;visibility:hidden;transition:visibility 0s linear 160ms}
.pl-row.dk{height:40px;padding:0 6px 0 12px;gap:6px;opacity:0;transform:translateY(-4px);transition:opacity 100ms ease-out,transform 160ms var(--ease-out)}
.pl[data-edge="bottom"] .pl-row.dk{transform:translateY(4px)}
.pl .ch{display:flex;align-items:center;gap:4px;margin-right:6px}
.pl[data-mode="expanded"] .pl-deck{grid-template-rows:1fr;transition-duration:220ms}
.pl[data-mode="expanded"] .pl-deck-in{visibility:visible;transition-delay:0s}
.pl[data-mode="expanded"] .pl-row.dk{opacity:1;transform:none;transition:opacity 120ms ease-out 60ms,transform 220ms var(--ease-out)}
.pl[data-dir="B"] .pl-row.dk{border-top:1px solid var(--border-hairline)}
.pl[data-dir="B"][data-edge="bottom"] .pl-row.dk{border-top:0;border-bottom:1px solid var(--border-hairline)}
.pl[data-dir="B"][data-mode="expanded"] .mg{visibility:hidden}
.pl[data-dir="B"][data-mode="expanded"] .mg .flash{visibility:visible;width:auto}
.pl[data-dir="B"][data-mode="expanded"] .flash .ftxt{display:inline}
/* C: controles na mesma fileira */
.pl-inl{display:grid;grid-template-columns:0fr;transition:grid-template-columns 160ms var(--ease-out);margin-left:-6px}
.pl-inl-in{min-width:0;overflow:hidden;display:flex;align-items:center;gap:6px;visibility:hidden;opacity:0;transition:visibility 0s linear 160ms,opacity 100ms ease-out}
.pl-inl-in>*{flex:none}
.pl-inl-in>:first-child{margin-left:12px}
.pl[data-mode="expanded"] .pl-inl{grid-template-columns:1fr;transition-duration:220ms}
.pl[data-mode="expanded"] .pl-inl-in{visibility:visible;opacity:1;transition:visibility 0s,opacity 120ms ease-out 60ms}
/* menu e confirmação: abrem do lado livre da tela */
.pl-pop{position:absolute;z-index:6;top:calc(100% + 8px);transform-origin:top left;transition:opacity 150ms var(--ease-out),transform 150ms var(--ease-out)}
.pl-pop.m{left:44px}.pl-pop.c{left:0}
.pl[data-edge="bottom"] .pl-pop{top:auto;bottom:calc(100% + 8px);transform-origin:bottom left}
.pl-pop[hidden]{display:none}
@starting-style{.pl-pop{opacity:0;transform:translateY(-4px) scale(.97)}.pl[data-edge="bottom"] .pl-pop{opacity:0;transform:translateY(4px) scale(.97)}}
.pl-pop.kb{transition:none}
.pl-menu{width:224px}
.pl .mi{width:100%;border:0;background:none;font:300 13px/16px var(--font-ui);text-align:left;cursor:pointer;color:var(--text-primary);position:relative}
.pl .mi:focus{outline:none}
.pl .mi:focus-visible,.pl .mi:focus{background:color-mix(in srgb,var(--focus),var(--text-on-light,#2A2A2A) 28%);color:#fff}
.pl .mi:focus kbd{color:#fff}
.pl .mi.dis{color:var(--text-tertiary);cursor:default}
.pl .mi.dis kbd{color:var(--text-tertiary)}
.pl .mi.dis:hover,.pl .mi.dis:focus{background:none;color:var(--text-tertiary)}
.mil{display:flex;align-items:center;gap:8px;min-width:0}
.mil .ic{width:14px;height:14px}
.pl .mi .chk{width:13px;height:13px;visibility:hidden}
.pl .mi[aria-checked="true"] .chk{visibility:visible}
.pl-confirm{width:272px;padding:12px;display:flex;flex-direction:column;gap:4px}
.pl-confirm b{font-weight:500;line-height:18px}
.pl-confirm p{margin:0;font-size:11px;line-height:14px;font-weight:400;color:var(--text-secondary)}
.cf-row{display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-top:8px}
.cf-esc{font:400 12px/18px var(--font-mono);color:var(--text-secondary);margin-right:auto}
/* foco */
.pl .iconbtn:focus-visible,.pl[data-fv="mic"] .mg .mute.mic{outline:2px solid var(--focus);outline-offset:2px}
.pl .kc:focus-visible{outline:2px solid var(--focus);outline-offset:3px;border-radius:calc(var(--h)*.24)}
@media (prefers-reduced-motion:reduce){
 .pl-deck,.pl-inl,.pl-row.dk,.pl-pop,.pl[data-mode="expanded"] .pl-deck,.pl[data-mode="expanded"] .pl-inl{transition:none!important}
 .pl-row.dk{transform:none!important}
 .pl[data-mode="expanded"] .pl-row.dk,.pl[data-mode="expanded"] .pl-inl-in{transition:opacity 120ms linear!important}
 @starting-style{.pl-pop,.pl[data-edge="bottom"] .pl-pop{transform:none}}
}
.cell .pl-pop{transition:none}
@media (prefers-contrast:more){.pl-box{outline:1px solid rgba(0,0,0,.3);outline-offset:-1px}[data-theme="dark"] .pl-box{outline-color:rgba(255,255,255,.3)}}
@media (prefers-reduced-transparency:reduce){.pl-box{background:var(--surface-popup-solid);backdrop-filter:none}}
'''

JS = r'''
{
const root=document.documentElement;
const live=document.getElementById('live');
const KEY='keyrec-proposta-pilula';
let saved={};try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')||{}}catch(e){saved={}}
const st={dir:'B',edge:'top',expanded:!!saved.expanded,paused:false,mic:'live',sys:'live',avail:true,menu:false,confirm:false,t:12*60+47};
const stage=document.getElementById('stage');
const pills=[...document.querySelectorAll('.pl[data-demo]')];
const cur=()=>pills.find(p=>p.dataset.dir===st.dir);
let flashT=0;
function say(m){live.textContent='';setTimeout(()=>{live.textContent=m},40)}
function save(){try{localStorage.setItem(KEY,JSON.stringify({expanded:st.expanded}))}catch(e){}}
function hms(s){return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,'0'))}
function micState(){return st.avail?st.mic:'off'}
function apply(){
 const mic=micState();
 stage.dataset.edge=st.edge;
 pills.forEach(p=>{
  const on=p.dataset.dir===st.dir;
  p.hidden=!on;
  p.dataset.mode=st.expanded?'expanded':'compact';
  p.dataset.edge=st.edge;p.dataset.paused=st.paused?'1':'0';p.dataset.mic=mic;p.dataset.sys=st.sys;
  p.querySelectorAll('.mute.mic').forEach(b=>{b.disabled=mic==='off';b.setAttribute('aria-pressed',String(mic==='muted'));
   b.title=mic==='off'?'Microphone unavailable':(mic==='muted'?'Unmute mic · Ctrl+Shift+U':'Mute mic · Ctrl+Shift+U')});
  p.querySelectorAll('.mute.sys').forEach(b=>{b.setAttribute('aria-pressed',String(st.sys==='muted'));b.title=st.sys==='muted'?'Unmute system audio':'Mute system audio'});
  p.querySelectorAll('[data-act="marker"]').forEach(b=>{if(b.classList.contains('mi')){b.classList.toggle('dis',st.paused);st.paused?b.setAttribute('aria-disabled','true'):b.removeAttribute('aria-disabled')}else b.disabled=st.paused});
  const mm=p.querySelector('.mi[data-act="mic"]');if(mm){mm.classList.toggle('dis',mic==='off');mic==='off'?mm.setAttribute('aria-disabled','true'):mm.removeAttribute('aria-disabled')}
  const stop=p.querySelector('.stop');stop.classList.toggle('lit',!st.paused);
  p.querySelector('.timer').classList.toggle('paused',st.paused);
  const pinned=st.dir==='A'&&st.expanded&&p.dataset.dir==='A';
  const menuOn=on&&(st.menu||(p.dataset.dir==='A'&&st.expanded));
  const pm=p.querySelector('.pl-pop.m'),pc=p.querySelector('.pl-pop.c');
  pm.hidden=!menuOn;pc.hidden=!(on&&st.confirm);
  p.querySelector('.more').setAttribute('aria-expanded',String(menuOn));
  p.querySelectorAll('.mi[data-act="keep"]').forEach(b=>b.setAttribute('aria-checked',String(st.expanded)));
  const x=p.querySelector('.pl-deck,.pl-inl');if(x)x.inert=!st.expanded;
  p.querySelector('.mg').inert=st.expanded&&p.dataset.dir==='B';
 });
 renderTime();
}
function renderTime(){const [h,m,s]=hms(st.t);pills.forEach(p=>{const b=p.querySelectorAll('.timer b');b[0].textContent=h;b[1].textContent=m;b[2].textContent=s;
 const ct=p.querySelector('.cf-t');if(ct)ct.textContent=m+':'+s})}
setInterval(()=>{if(!st.paused){st.t++;renderTime()}},1000);
/* medidores: fala no microfone, música baixa no sistema; ataque imediato, queda de 300 ms */
const lv={mic:0,sys:0},shown={mix:0,mic:0,sys:0};let ph=0,last=performance.now();
function tick(now){
 const dt=Math.min(100,now-last);last=now;ph+=dt;
 const syl=Math.max(0,Math.sin(ph/130)*Math.sin(ph/910+1.3));
 const tm={mic:Math.min(1,.15+syl*.8+Math.random()*.12),sys:.22+Math.sin(ph/400)*.06+Math.random()*.08};
 const mic=micState(),p=cur();
 const val={mic:st.paused||mic!=='live'?0:tm.mic,sys:st.paused||st.sys!=='live'?0:tm.sys};
 val.mix=Math.max(val.mic,val.sys);
 for(const k of ['mix','mic','sys']){shown[k]=val[k]>=shown[k]?val[k]:Math.max(val[k],shown[k]-dt/300)}
 if(p)p.querySelectorAll('.meter').forEach(m=>{const src=m.dataset.src,n=Math.round(shown[src]*8);
  const muted=!st.paused&&(src==='mic'?mic==='muted':src==='sys'?st.sys==='muted':(mic!=='live'&&st.sys!=='live'));
  m.classList.toggle('muted',muted);m.classList.toggle('cut',src==='mic'&&mic==='off');
  m.setAttribute('aria-valuenow',String(n));
  [...m.children].forEach((b,i)=>{if(b.tagName==='B')b.className=i<n?'l':''})});
 requestAnimationFrame(tick)}
requestAnimationFrame(tick);
/* ações */
function focusIn(sel){const p=cur();const el=p&&p.querySelector(sel);if(el)el.focus()}
function openMenu(kb){st.menu=true;st.confirm=false;apply();const pm=cur().querySelector('.pl-pop.m');pm.classList.toggle('kb',!!kb);
 const first=[...pm.querySelectorAll('.mi')].find(i=>!i.classList.contains('dis'));if(first)first.focus()}
function closeMenu(ret){st.menu=false;apply();if(ret)focusIn('.more')}
function act(a,src){
 const fromMenu=src&&src.classList.contains('mi');
 if(fromMenu&&src.getAttribute('aria-disabled')==='true')return;
 const pinnedA=st.dir==='A'&&st.expanded;
 switch(a){
  case 'pause':st.paused=!st.paused;say(st.paused?'Paused':'Recording');apply();focusIn(st.paused?'.k-resume':'.k-pause');return;
  case 'stop':st.t=0;st.paused=false;st.confirm=false;st.menu=false;say('Stopped. The app would go to Transcribing; the demo starts again.');apply();return;
  case 'more':if(pinnedA){st.expanded=false;save();say('Menu closed');apply();focusIn('.more');return}
   st.menu?closeMenu(true):openMenu(false);return;
  case 'mic':if(micState()==='off')return;st.mic=st.mic==='muted'?'live':'muted';say(st.mic==='muted'?'Microphone muted':'Microphone on');break;
  case 'sys':st.sys=st.sys==='muted'?'live':'muted';say(st.sys==='muted'?'System audio muted':'System audio on');break;
  case 'marker':if(st.paused)return;{const [,m,s]=hms(st.t);say('Marker added at '+hms(st.t).join(':'));
   pills.forEach(p=>{p.querySelector('.ft').textContent=m+':'+s;p.dataset.flash=''});clearTimeout(flashT);
   flashT=setTimeout(()=>pills.forEach(p=>delete p.dataset.flash),1600)}break;
  case 'keep':st.expanded=!st.expanded;st.menu=false;save();
   say(st.expanded?(st.dir==='A'?'Menu kept open':'Controls open'):(st.dir==='A'?'Menu closed':'Controls collapsed'));apply();
   if(st.dir==='A')focusIn(st.expanded?'.mi[data-act="keep"]':'.more');else focusIn(st.expanded?'.fold':'.more');return;
  case 'fold':st.expanded=false;save();say('Controls collapsed');apply();focusIn('.more');return;
  case 'discard':st.menu=false;st.confirm=true;apply();focusIn('.pl-pop.c [data-act="keep-rec"]');return;
  case 'keep-rec':st.confirm=false;apply();focusIn(st.expanded&&st.dir!=='A'?'.dc':'.more');return;
  case 'discard-yes':st.confirm=false;st.t=0;st.paused=false;say('Recording discarded; the demo starts again.');apply();focusIn('.more');return;
 }
 if(fromMenu&&!pinnedA){st.menu=false;apply();focusIn('.more')}else apply();
}
document.addEventListener('click',e=>{const b=e.target.closest('.pl[data-demo] [data-act]');if(b&&!b.disabled)act(b.dataset.act,b)});
document.addEventListener('pointerdown',e=>{if(!st.menu)return;if(e.target.closest('.pl-pop.m,.more'))return;closeMenu(false)});
document.addEventListener('keydown',e=>{
 if(e.ctrlKey&&e.shiftKey&&!e.altKey&&e.code==='KeyU'){e.preventDefault();act('mic');return}
 const p=cur();if(!p)return;
 const inMenu=e.target.closest&&e.target.closest('.pl-pop.m');
 if(e.key==='Escape'){if(st.confirm){st.confirm=false;apply();focusIn(st.expanded&&st.dir!=='A'?'.dc':'.more');e.preventDefault()}
  else if(st.menu){closeMenu(true);e.preventDefault()}return}
 if(e.target.classList&&e.target.classList.contains('more')&&(e.key==='ArrowDown'||e.key==='Enter'||e.key===' ')&&!(st.dir==='A'&&st.expanded)){e.preventDefault();openMenu(true);return}
 if(inMenu){const items=[...inMenu.querySelectorAll('.mi')];const i=items.indexOf(document.activeElement);
  if(e.key==='ArrowDown'){e.preventDefault();items[(i+1)%items.length].focus()}
  else if(e.key==='ArrowUp'){e.preventDefault();items[(i-1+items.length)%items.length].focus()}
  else if(e.key==='Home'){e.preventDefault();items[0].focus()}
  else if(e.key==='End'){e.preventDefault();items[items.length-1].focus()}
  else if(e.key==='Tab'&&st.menu){closeMenu(false)}}
});
/* controles da página */
function group(id,key,map){document.querySelectorAll('#'+id+' button').forEach(b=>b.addEventListener('click',()=>{
 st[key]=map?map(b.dataset.v):b.dataset.v;st.menu=false;st.confirm=false;
 document.querySelectorAll('#'+id+' button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));apply()}))}
group('g-dir','dir');group('g-edge','edge');group('g-mic','avail',v=>v==='1');
document.getElementById('reset').addEventListener('click',()=>{Object.assign(st,{expanded:false,paused:false,mic:'live',sys:'live',menu:false,confirm:false,t:12*60+47});save();apply();say('Demo reset')});
/* tema */
const tb=document.querySelectorAll('#g-theme button');
function theme(t){root.setAttribute('data-theme',t);root.setAttribute('data-mode',t);root.style.colorScheme=t;root.classList.toggle('dk',t==='dark');
 tb.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.v===t)))}
tb.forEach(b=>b.addEventListener('click',()=>theme(b.dataset.v)));
theme(root.getAttribute('data-theme')==='dark'?'dark':'light');
/* maquetes de 720 px encolhem por zoom no celular */
const fits=[...document.querySelectorAll('.fit')];
function fit(){fits.forEach(f=>{const av=f.parentElement.clientWidth,m=av<600&&f.dataset.wm;const w=+(m?f.dataset.wm:f.dataset.w);f.classList.toggle('narrow',!!m);f.style.width=w+'px';const k=Math.min(1,av/w);f.style.zoom=k<1?String(k):''})}
const ro=new ResizeObserver(fit);ro.observe(document.querySelector('.col'));fit();
apply();
if(st.expanded)document.getElementById('persist').textContent='A escolha ficou salva neste navegador: a pílula abriu com os controles abertos, como abriria na próxima gravação.';
}
'''


def seg(id_, label, opts, sel):
    bs = ''.join(f'<button type="button" data-v="{v}" aria-pressed="{"true" if v == sel else "false"}">{t}</button>' for v, t in opts)
    return f'<span class="lab" id="{id_}-l">{label}</span><span class="tg" role="group" aria-labelledby="{id_}-l" id="{id_}">{bs}</span>'


def build():
    K = lambda s: f'<kbd class="k">{s}</kbd>'  # noqa: E731
    head = f'''
<h1>KEYREC · proposta da pílula: mudo e controles abertos</h1>
<p>Dois pedidos: mutar o microfone direto na pílula, sem abrir o ⋯, e uma opção dentro do próprio ⋯ para que os controles
fiquem abertos, à mão, durante a gravação. A base é a pílula real do design system (teclas, medidor, menu e superfície do
<code>bundle.css</code>), na ordem da spec: pausa na ponta esquerda, ■ na direita, leitura no meio. A recomendação é a
<b>direção B, a gaveta</b>.</p>
<div class="top-row">{seg('g-theme', 'Tema', [('light', 'Claro'), ('dark', 'Escuro')], 'light')}</div>
<nav class="toc" aria-label="Seções"><a href="#demo">Demonstração</a><a href="#mudo">Mudo na pílula</a><a href="#direcoes">Três direções</a>
<a href="#gaveta">Comportamento da gaveta</a><a href="#spec">Mudanças na spec</a><a href="#pendencias">Para decidir</a></nav>'''

    demo = f'''
<h2 id="demo">Demonstração</h2>
<p>A pílula funcionando sobre uma tela de trabalho. O tempo corre e o medidor reage; tudo é clicável e funciona pelo teclado.</p>
<div class="ctrls">
<label>{seg('g-dir', 'Direção', [('A', 'A · menu preso'), ('B', 'B · gaveta'), ('C', 'C · larga')], 'B')}</label>
<label>{seg('g-edge', 'Borda', [('top', 'Em cima'), ('bottom', 'Embaixo')], 'top')}</label>
<label>{seg('g-mic', 'Microfone', [('1', 'Disponível'), ('0', 'Indisponível')], '1')}</label>
<button type="button" class="lnk" id="reset">Recomeçar</button>
</div>
{stage()}
<ul class="try">
<li>Clique no microfone ao lado do medidor, ou {K('Ctrl+Shift+U')}.</li>
<li>Abra o ⋯ e marque <b>Keep controls open</b>.</li>
<li>O botão que fica no lugar do ⋯ recolhe os controles.</li>
<li>II pausa e ▶ retoma; ■ para (a demonstração recomeça).</li>
</ul>
<p class="persist" id="persist">A escolha de deixar os controles abertos fica salva neste navegador, como ficaria no app.</p>
<span class="sr-only" aria-live="polite" id="live"></span>'''

    mudo = f'''
<h2 id="mudo">Mudo na pílula (vale para as três direções)</h2>
<p>Um botão plano de microfone logo à direita do medidor, como no Idle, onde o pino de cada entrada fica junto do medidor.
É plano, e não uma tecla, porque a spec reserva as teclas para as ações principais (pausa e ■) e põe a UI secundária plana
(§1, no máximo 4 teclas por tela). Para caber, a pílula passa de <b>248 para 272 px</b>; a altura continua 48.</p>
{mute_states()}
<ul style="margin-top:16px">
<li><b>Como lê ao lado do medidor.</b> O medidor da pílula junta as duas entradas e mostra o que de fato entra no arquivo. Microfone
mudo: o medidor segue só com o sistema. Nada entrando: barras vazias e esmaecidas com o ícone cortado, o estado mudo da §3.3.</li>
<li><b>Mudo e indisponível não se confundem.</b> Mudo é escolha e se desfaz com um clique (ícone cortado, botão afundado). Indisponível é
falta da entrada (desligada no Idle ou desconectada, como no aviso da Jornada 12): ícone cortado a 40 %, sem clique.</li>
<li><b>Atalho {K('Ctrl+Shift+U')}</b>, no esquema global Ctrl+Shift+letra (R, P, M e K já estão em uso; U de “mUte”). Configurável em
Settings, como os outros. No Linux (segunda fase) o IBus usa Ctrl+Shift+U para Unicode, então lá o padrão precisa ser outro.</li>
<li><b>Acessibilidade.</b> <code>&lt;button aria-pressed&gt;</code> com rótulo fixo “Mute microphone” e <code>aria-keyshortcuts</code>;
a região <code>aria-live</code> da pílula diz “Microphone muted” e “Microphone on”. Ação pelo teclado troca na hora, sem animação.</li>
</ul>'''

    dirs = f'''
<h2 id="direcoes">Três direções para “deixar aberto”</h2>
<p>O ⋯ da spec tem Mute mic, Mute system, Add marker e Discard… As três direções põem a mesma opção no fim do menu, como caixa
de seleção (<code>menuitemcheckbox</code>), e diferem no que acontece quando ela é marcada.</p>

<h3>A · Menu preso</h3>
<p>O menu passa a não fechar: fica preso sob a pílula (ou sobre ela, na borda de baixo) e os itens viram alternâncias que não o fecham.</p>
{dir_a()}
<div class="pc"><div><h4>A favor</h4><ul><li>Nenhum componente novo: é o Menu da §3.6.</li><li>Fácil de implementar e de explicar.</li></ul></div>
<div><h4>Contra</h4><ul><li>Uma lista de texto de cerca de 190 px fica aberta sobre a tela o tempo todo.</li><li>Ler linhas de texto no meio da gravação é mais lento que achar um ícone.</li><li>Duas superfícies flutuando; o ⋯ fica com dois papéis.</li></ul></div></div>

<h3>B · Gaveta <span class="tag">Recomendada</span></h3>
<p>Uma gaveta sai da própria pílula. O medidor junto se divide nos dois canais, MIC e SYS, cada um com seu mudo, e depois vêm o
marcador e o descarte. A fileira da pílula não muda de lugar; o botão de recolher fica onde estava o ⋯.</p>
{dir_b()}
<div class="pc"><div><h4>A favor</h4><ul><li>Mantém a largura de 272 px: cobre pouco da tela no topo.</li><li>Cresce como a spec já manda: para o lado livre, sem mover a pílula.</li><li>Cada canal com seu medidor deixa claro o que está mudo.</li><li>Uma superfície só; recolher é um clique.</li></ul></div>
<div><h4>Contra</h4><ul><li>A janela muda de altura (48 para 88), como já muda com o menu e os avisos.</li><li>O botão de microfone aparece em lugares diferentes nas duas formas (na fileira ou na gaveta).</li></ul></div></div>

<h3>C · Pílula larga</h3>
<p>Os controles entram na mesma fileira, entre a leitura e o ■. A altura fica 48 e a pílula alarga.</p>
{dir_c()}
<div class="pc"><div><h4>A favor</h4><ul><li>Não cresce para cima nem para baixo: a regra da borda não importa.</li><li>Uma só linha de leitura.</li></ul></div>
<div><h4>Contra</h4><ul><li>384 px no topo da tela, 41 % mais larga: cobre abas e títulos.</li><li>Nove controles numa linha; o descarte fica perto do ■.</li><li>O medidor continua junto e não mostra qual canal está mudo.</li></ul></div></div>

<div class="rec"><p><b>Por que B.</b> É a única que mostra os dois canais separados, que é o que a pessoa precisa conferir quando
muta alguma coisa. Ela reaproveita a regra de crescimento que o app acabou de ganhar (para baixo no topo, para cima na borda de baixo,
sem mover a pílula), fica estreita e mantém tudo numa superfície só. A ficaria como plano mínimo, se o objetivo for só não perder o menu;
C serve se a altura fixa for mais importante que a largura.</p></div>'''

    gaveta = '''
<h2 id="gaveta">Comportamento da gaveta (B)</h2>
<ul>
<li><b>Abrir.</b> ⋯ → Keep controls open. O menu fecha e a gaveta abre em 220 ms (<code>duration.base</code>, <code>easing.out</code>);
o conteúdo aparece em 120 ms e se desloca 4 px a partir da pílula. O foco vai para o botão de recolher.</li>
<li><b>Recolher.</b> O botão de recolher fica no lugar do ⋯ (<code>aria-expanded="true"</code>, <code>aria-controls</code> da gaveta) e
fecha em 160 ms: sair é mais rápido que entrar. O foco volta ao ⋯. Esc não recolhe, porque a gaveta foi fixada; Esc fecha só menus e a confirmação.</li>
<li><b>Para onde cresce.</b> Pela regra da §5: com o centro da pílula na metade de cima da área de trabalho, a gaveta abre para baixo; na
metade de baixo (borda de baixo ou arrastada até lá), abre para cima e a janela cresce para cima sem mover a pílula. A direção é decidida ao abrir.</li>
<li><b>Lembrar a escolha.</b> Fica salva como <code>pill.controls</code> (<code>compact</code> por padrão, ou <code>expanded</code>): a próxima
gravação começa como a anterior terminou. “Reset window position” não muda essa escolha.</li>
<li><b>Pausado.</b> A gaveta fica aberta, os medidores esvaziam como em toda pausa, os mudos continuam funcionando e Add marker fica
desativado (o marcador cairia no corte).</li>
<li><b>Descartar.</b> Continua pedindo confirmação (Jornada 11); o cartão abre do lado livre, logo depois da gaveta.</li>
<li><b>Movimento reduzido.</b> A gaveta abre e fecha na hora; só a opacidade do conteúdo muda. Atalhos de teclado nunca animam.</li>
<li><b>Janela.</b> 272×48 recolhida e 272×88 aberta, mais o espaço do menu e dos avisos (<code>withPillSpace</code>). A gaveta também fica fora da captura.</li>
</ul>'''

    spec = '''
<h2 id="spec">O que mudaria na DESIGN_SPEC</h2>
<dl class="spec">
<dt>§4.4 Recording</dt><dd>Pílula de <b>272×48</b> (era 248). Ordem: [II] ⋯ tempo medidor [mic] … [■]. O botão de microfone é um IconButton de 28 px,
4 px depois do medidor. O ⋯ fica: Mute mic (com Ctrl+Shift+U), Mute system, Add marker (Ctrl+Shift+M), separador, <b>Keep controls open</b>
(caixa de seleção), separador, Discard… Menu com 224 px (o atalho do Windows não cabe em 200). Nova forma aberta de <b>272×88</b> com a
gaveta: MIC (mudo + medidor de 8 barras), SYS (mudo + medidor), Add marker e Discard…, depois de um fio de 1 px; o ⋯ vira “Collapse controls”. Diagramas novos das duas formas.</dd>
<dt>§4.5 Paused</dt><dd>A forma aberta continua aberta; medidores vazios; os mudos funcionam; Add marker desativado.</dd>
<dt>§3.3 LevelMeter</dt><dd>O medidor junto da pílula mostra só as entradas que estão entrando no arquivo; com todas mudas, fica no estado mudo
(barras na cor do trilho, a 50 %). Separar “mudo” (escolha, botão afundado) de “indisponível” (<code>.meter.cut</code>, traço diagonal).</dd>
<dt>§3.9 IconButton</dt><dd>Forma de alternância com <code>aria-pressed</code>: afundado = fundo <code>surface.sunken</code>, sombra interna leve e ícone
<code>text.primary</code>. Desativado: opacidade .4. Ícones novos no índice: <code>flag</code>, <code>trash-2</code>, <code>pin</code>, <code>chevrons-down-up</code>.</dd>
<dt>§2.8 Motion</dt><dd>Gaveta: abre em 220 ms <code>easing.out</code>, fecha em 160 ms; conteúdo em 120 ms, 4 px. Movimento reduzido: na hora.</dd>
<dt>§5 Window</dt><dd>Tamanhos da pílula 272×48 e 272×88. A regra de crescimento (lado livre, pílula parada) vale também para a gaveta.
Nova configuração <code>pill.controls</code> (<code>compact</code> ou <code>expanded</code>), lembrada entre gravações. Atalho global novo:
Mute mic <code>CmdOrCtrl+Shift+U</code>, configurável.</dd>
<dt>§6 Accessibility</dt><dd>Mic com <code>aria-pressed</code> e <code>aria-keyshortcuts</code>; recolher com <code>aria-expanded</code> e
<code>aria-controls</code>; Keep controls open como <code>menuitemcheckbox</code>. Anúncios novos na região viva: “Microphone muted”,
“Microphone on”, “Controls open”, “Controls collapsed”.</dd>
<dt>Jornada e Settings</dt><dd>Jornada 10 ganha os estados do mudo e a gaveta; Jornada 13 a gaveta pausada. Settings › Shortcuts ganha a linha
Mute mic. Textos novos em <code>locales/en</code> e <code>pt-BR</code>.</dd>
</dl>
<p style="margin-top:16px">Observação: o app de hoje ainda põe o ■ na esquerda e não tem Mute system no ⋯; a proposta segue a spec v1.6.4.</p>'''

    pend = '''
<h2 id="pendencias">Para decidir</h2>
<ul>
<li>Direção: B (recomendada), A ou C.</li>
<li>Atalho do mudo: Ctrl+Shift+U ou outra letra.</li>
<li>Texto da opção: “Keep controls open” ou “Keep expanded”.</li>
<li>Add marker em pausa: desativado (proposta) ou permitido.</li>
<li>Se a escolha compacta/aberta também aparece em Settings ou fica só no ⋯.</li>
</ul>'''

    css = (render.CSS.replace('@import url("https://fonts.googleapis.com/css2?family=Sora:wght@300..600&family=DM+Mono:wght@300;400;500&display=swap");', ''))
    page_css = PAGE_CSS.replace('%F%', FONTS)
    return ('<!doctype html><html lang="pt-BR" data-theme="light" data-mode="light"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1"><title>KEYREC · proposta da pílula</title>'
            f'<style>{render.tokens_css()}</style><style>{css}</style><style>{page_css}</style><style>{PILL_CSS}</style></head>'
            f'<body><main class="col">{head}{demo}{mudo}{dirs}{gaveta}{spec}{pend}</main>'
            f'<script>{JS}</script></body></html>')


if __name__ == '__main__':
    out = HERE / 'proposta-pilula.html'
    out.write_text(build(), encoding='utf-8')
    print(out, f'{out.stat().st_size // 1024} KB')
