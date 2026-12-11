"""Proposta: alertas do KEYREC (avisos, avisos em linha, bloqueios, erros e confirmações), 2026-12-06.
Gera proposta-alertas.html ao lado.

Uso: python docs/design/revisao-telas/proposta_alertas.py
Proposta para o Gabriel escolher; nada aqui é decisão até entrar no DESIGN_SPEC e no MARCA.md.

"Hoje" sai de screens.py (toast, discard_confirm, done com falha, idle bloqueado, note_line). As três direções usam só
tokens de tokens.json (nenhuma cor nova): a luz de estado é a mesma receita da luz do pino (DESIGN_SPEC 3.5), com o
verde, o âmbar e o vermelho do medidor (meter-low, meter-mid, meter-high); as teclas são os sprites do sistema.
"""
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
GEN = HERE.parent / 'design-system' / 'gerador-fluxos'
sys.path.insert(0, str(GEN))
sys.path.insert(0, str(GEN.parent / 'gerador-hardware'))
import render  # noqa: E402
import screens as S  # noqa: E402

FONTS = '../../../src/renderer/assets/fonts'
TOK = json.loads((GEN.parent / 'project' / 'tokens.json').read_text(encoding='utf-8'))


# ---------------------------------------------------------------- contraste (medido aqui, conferido no Playwright)
def _tok(name, theme):
    for x in TOK['color']['tokens']:
        if x['name'] == name:
            v = x['value']
            return v.get(theme, v.get('light')) if isinstance(v, dict) else v
    raise KeyError(name)


def _rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _mix(a, b, p):   # color-mix(in srgb, a p, b)
    return tuple(round(x * p + y * (1 - p)) for x, y in zip(a, b))


def _lum(c):
    def ch(v):
        v /= 255
        return v / 12.92 if v <= .03928 else ((v + .055) / 1.055) ** 2.4
    r, g, b = (ch(v) for v in c)
    return .2126 * r + .7152 * g + .0722 * b


def ratio(a, b):
    la, lb = sorted((_lum(a), _lum(b)), reverse=True)
    return (la + .05) / (lb + .05)


def contrast_rows():
    rows = []
    for th, lab in (('light', 'claro'), ('dark', 'escuro')):
        plate = _rgb(_tok('surface-raised', th))
        ink = _rgb(_tok('text-on-light', th))
        sec = _rgb(_tok('text-secondary', th))
        rows.append((f'Título, {lab}', 'text-primary sobre surface-raised', ratio(_rgb(_tok('text-primary', th)), plate), 4.5))
        rows.append((f'Descrição e legenda, {lab}', 'text-secondary sobre surface-raised', ratio(sec, plate), 4.5))
        rows.append((f'Ação em texto (12 px, 500), {lab}', 'text-secondary sobre surface-raised', ratio(sec, plate), 4.5))
        rows.append((f'Ícone ✕, {lab}', 'text-secondary sobre surface-raised (não texto)', ratio(sec, plate), 3.0))
        for key, lamp in (('ok', 'meter-low'), ('warn', 'meter-mid'), ('err', 'meter-high')):
            # claro: o aro escuro faz a borda (o verde puro some no claro); escuro: aro = a própria cor da luz
            p = (.45 if key != 'err' else .6) if th == 'light' else 1
            rim = _mix(_rgb(_tok(lamp, th)), ink, p)
            how = f'{lamp} {int(p * 100)} % + text-on-light' if p < 1 else f'{lamp} puro'
            rows.append((f'Aro da luz {key}, {lab}', f'{how}, sobre a placa', ratio(rim, plate), 3.0))
        off = _mix(sec, plate, .8)
        rows.append((f'Aro da luz apagada, {lab}', 'text-secondary 80 % sobre a placa', ratio(off, plate), 3.0))
    return rows


# ---------------------------------------------------------------- peças comuns
SEV = {   # nível: (luz, ícone, papel ARIA, permanência)
    'info': ('off', 'info', 'status', '4 s'),
    'ok': ('ok', 'check', 'status', '4 s'),
    'warn': ('warn', 'alert', 'alert', '6 s'),
    'err': ('err', 'circle-x', 'alert', 'até resolver'),
    'destr': ('warn', 'alert', 'alertdialog', 'até responder'),
}
LEVELS = [('info', 'Informação'), ('ok', 'Tudo certo'), ('warn', 'Aviso'), ('err', 'Erro ou bloqueio'), ('destr', 'Confirmação destrutiva')]

# os mesmos textos do app (Jornada 06, 11, 12, 13, 15) para comparar sem ruído
EX = {
    'info': dict(title='Paused while the computer slept', desc='Press ▶ to continue.', icon='pause'),
    'ok': dict(title='Copied 1,842 words', desc='The transcript is on the clipboard.', icon='check'),
    'warn': dict(title='Low disk space', desc='About 8 min of recording left.', icon='hard-drive'),
    'err': dict(title='Microphone unavailable', desc='Check Privacy settings and try again.', icon='mic-off',
                keys=[('Record without mic', ''), ('Retry', 'blue')]),
    'destr': dict(title='Discard this recording?', desc='12:47 of video and audio will be deleted. This can’t be undone.',
                  icon='alert', keys=[('Keep', ''), ('Discard', 'red hold')], cap='esc keeps'),
}


A_EX = {
    'info': EX['info'],
    'ok': EX['ok'],
    'warn': dict(EX['warn'], close=True),
    'err': dict(title='Microphone unavailable', desc='Check Privacy settings and try again.', icon='mic-off',
                secondary='Record without mic', primary=('Retry', 'blue'), close=True, close_label='Not now'),
    'destr': dict(title='Discard this recording?', desc='12:47 of video and audio will be deleted. Hold to discard.', icon='alert',
                  primary=('Discard', 'red hold'), close=True, close_label='Keep recording', hint='keeps'),
}


def lamp(kind, small=False):
    return f'<i class="lamp {kind}{" s" if small else ""}" aria-hidden="true"></i>'


def key(label, var=''):
    hold = 'hold' in var
    cls = f'kc k {var}'.strip()
    extra = ' aria-describedby="hold-hint"' if hold else ''
    fill = '<i class="fill" aria-hidden="true"></i>' if hold else ''
    return f'<button type="button" class="{cls}" data-act="{label}"{extra}><span>{label}</span>{fill}</button>'


def keyrow(keys, cap=None):
    c = f'<span class="cap">{cap}</span>' if cap else ''
    return c + ''.join(key(l, v) for l, v in keys)


def aria(sev, title):
    role = SEV[sev][2]
    lab = f' aria-label="{title}"' if role == 'alertdialog' else ''
    return f'role="{role}"{lab}'


# ---------------------------------------------------------------- direção A · Lâmpada de painel (recomendada)
# Regra da rodada 2: se o aviso tem um controle (✕ ou tecla), ele fica até ser usado; se não tem, some sozinho.
# Uma tecla só (a primária, sm de 28 px), a alternativa como texto discreto, e o ✕ no canto quando fechar é uma resposta.
def xbtn(label='Dismiss', extra=''):
    return f'<button type="button" class="iconbtn x{extra}" aria-label="{label}" data-x>{S.ic("x")}</button>'


def mini(t):
    return f'<span class="kc mini" aria-hidden="true"><span>{t}</span></span>'


def a_alert(sev, title, desc, icon=None, primary=None, secondary=None, close=False, close_label='Dismiss', hint=None,
            keys=None, cap=None, w=None, static=True, lamp_on_key=False, acts_html=None, **_):
    lk, dicon, _, _ = SEV[sev]
    acts = ''
    if acts_html:
        acts = f'<div class="acts">{acts_html}</div>'
    elif primary or secondary or hint:
        hn = f'<span class="hint">{mini("esc")}{hint}</span>' if hint else ''
        sec = f'<button type="button" class="lk" data-act="{secondary}">{secondary}</button>' if secondary else ''
        pri = key(primary[0], primary[1]) if primary else ''
        if lamp_on_key and primary:
            pri = pri.replace('</span>', '</span><i class="led ' + lk + '"></i>', 1)
        acts = f'<div class="acts">{hn}{sec}{pri}</div>'
    bed = f'<div class="bed">{keyrow(keys, cap)}</div>' if keys else ''   # só para comparar com a rodada 1
    corner = f'<span class="corner">{"" if lamp_on_key else lamp(lk)}{xbtn(close_label) if close else ""}</span>'
    st = f' style="--w:{w}px"' if w else ''
    state = ' in lit' if static else ''
    cls = (' has-x' if close else '') + (' old' if keys else '')
    esc = ' data-esc="1"' if (close or (sev in ('info', 'ok') and not primary)) else ''
    return (f'<div class="al a sev-{sev}{cls}{state}"{st}{esc} {aria(sev, title)}>'
            f'{S.ic(icon or dicon)}<div class="tx"><b>{title}</b><p>{desc}</p>{acts}</div>{corner}{bed}</div>')


# ---------------------------------------------------------------- direção B · Fita de etiqueta
B_WORD = {'info': 'Info', 'ok': 'Done', 'warn': 'Warning', 'err': 'Error', 'destr': 'Confirm'}


def b_alert(sev, title, desc, icon=None, keys=None, cap=None, w=None):
    lk = SEV[sev][0]
    k = f'<div class="keys">{keyrow(keys, cap)}</div>' if keys else ''
    st = f' style="--w:{w}px"' if w else ''
    return (f'<div class="al b sev-{sev} in lit"{st} {aria(sev, title)}>'
            f'<span class="tag">{lamp(lk, True)}{B_WORD[sev]}</span>'
            f'<div class="tx"><b>{title}</b><p>{desc}</p></div>{k}</div>')


# ---------------------------------------------------------------- direção C · Tecla indicadora
def c_alert(sev, title, desc, icon=None, keys=None, cap=None, w=None):
    _, dicon, _, _ = SEV[sev]
    var = {'info': '', 'ok': '', 'warn': 'amber', 'err': 'amber is-pressed', 'destr': ''}[sev]
    led = '<i class="led"></i>' if sev == 'ok' else ''
    ind = f'<span class="kc ind {var}" aria-hidden="true"><span>{S.ic(icon or dicon)}</span>{led}</span>'
    k = f'<div class="keys">{keyrow(keys, cap)}</div>' if keys else ''
    st = f' style="--w:{w}px"' if w else ''
    return (f'<div class="al c sev-{sev} in lit"{st} {aria(sev, title)}>{ind}'
            f'<div class="tx"><b>{title}</b><p>{desc}</p></div>{k}</div>')


def ladder(fn, w=280, grid=False):
    ex = A_EX if fn is a_alert else EX
    rows = ''.join(f'<div class="lv"><span class="lvn">{name}</span>{fn(sev, w=w, **ex[sev])}</div>' for sev, name in LEVELS)
    return f'<div class="ladder{" grid" if grid else ""}">{rows}</div>'


# ---------------------------------------------------------------- Hoje (screens.py, sem mudar nada)
def today_ladder():
    t = [
        ('info', S.toast('info', EX['info']['title'], EX['info']['desc'], icon='pause')),
        ('ok', S.toast('success', EX['ok']['title'], EX['ok']['desc'])),
        ('warn', S.toast('warning', EX['warn']['title'], EX['warn']['desc'], icon='hard-drive')),
        ('err', S.toast('danger', EX['err']['title'], EX['err']['desc'], ['Record without mic', 'Retry'], icon='mic-off', keycaps=True)),
        ('destr', S.discard_confirm()),
    ]
    names = dict(LEVELS)
    rows = ''.join(f'<div class="lv"><span class="lvn">{names[s]}</span>{h}</div>' for s, h in t)
    return f'<div class="ladder today">{rows}</div>'


def stack(*parts, w=360):
    return f'<div class="stk fit" data-w="{w}">' + ''.join(parts) + '</div>'


# ---------------------------------------------------------------- Done com falha e Idle bloqueado na direção A
def done_failed_a():
    h = S.done(state='failed')
    head_old = f'<span style="display:flex;color:var(--rec)">{S.ic("circle-x")}</span>'
    well_old = S.ic('alert', 'width:20px;height:20px;color:var(--warning)')
    assert head_old in h and well_old in h, 'screens.done mudou: atualizar as trocas'
    h = h.replace(head_old, '<span class="bezel sm">' + lamp('err') + '</span>')
    h = h.replace(well_old, '<span class="bezel">' + lamp('err lit-now') + '</span>')
    smaller = S.kc('USE A SMALLER MODEL', 'act')
    assert smaller in h
    h = h.replace(smaller, '<button type="button" class="lk2" tabindex="-1">Use a smaller model</button>')
    return h


def idle_blocked_a():
    return S.idle(rec_disabled=True, rec_label='Not enough space', blocked=True)


# ---------------------------------------------------------------- avisos em linha (Hoje x A)
def inline_pair():
    rows_today = (
        '<div class="row"><span class="kr-label">Sys</span><span class="dv">Needs macOS 13 or later</span></div>'
        + S.note_line('Used by another app. Pick another shortcut.', 'warning')
        + S.note_line('Detected PT · 42% sure', 'info'))
    rows_a = (
        '<div class="row"><span class="kr-label">Sys</span><span class="dv">Needs macOS 13 or later</span></div>'
        f'<div class="note">{lamp("warn", True)}<span>Used by another app. Pick another shortcut.</span></div>'
        f'<div class="note">{lamp("off", True)}<span>Detected PT · 42% sure</span><a class="lk">Re-run as…</a></div>')
    return (f'<div class="pair"><div class="mini" role="group" aria-label="Hoje"><span class="cap2">Hoje</span>{rows_today}</div>'
            f'<div class="mini" role="group" aria-label="Proposta"><span class="cap2">Proposta A</span>{rows_a}</div></div>')


# ---------------------------------------------------------------- estados quadro a quadro (A)
def frames():
    w = dict(A_EX['warn'])
    f = [
        ('0 ms', 'entra 8 px acima, transparente', 'opacity:.2;transform:translateY(-8px)', '', w),
        ('110 ms', 'desce com easing.out', 'opacity:.8;transform:translateY(-2px)', '', w),
        ('220 ms', 'assentou; luz ainda apagada', '', '', w),
        ('+140 ms', 'a luz acende quando a placa assenta; tem ✕, então fica', '', 'lit', w),
        ('sem controle', 'some em 4 s; ponteiro ou foco seguram o tempo (anel azul)', '', 'lit hov', A_EX['ok']),
        ('✕ apertado', 'encolhe a .94 em 120 ms; a placa sai em seguida', '', 'lit xp', w),
        ('saída 140 ms', 'a luz apaga primeiro, depois sobe 4 px', 'opacity:.35;transform:translateY(-4px)', '', w),
    ]
    out = ''
    for t, d, style, cls, ex in f:
        h = a_alert('warn' if ex is w else 'ok', w=248, static=False, **ex)
        h = h.replace('style="--w:248px"', f'style="--w:248px;{style}"', 1).replace('class="al a ', f'class="al a in {cls} frozen ', 1)
        out += f'<figure class="fr"><div class="fit" data-w="248">{h}</div><figcaption><b>{t}</b>{d}</figcaption></figure>'
    k = a_alert('err', w=248, **A_EX['err']).replace('class="kc k blue"', 'class="kc k blue is-pressed"').replace('class="al a ', 'class="al a frozen ', 1)
    out += f'<figure class="fr"><div class="fit" data-w="248">{k}</div><figcaption><b>tecla apertada</b>desce 2 px em 90 ms; solta com a mola de 200 ms</figcaption></figure>'
    return f'<div class="frames">{out}</div>'


# ---------------------------------------------------------------- CSS
MOTION_RM = '''.al,.al.in,.al.out{transform:none!important;transition:opacity 120ms linear!important}
.al .lamp{transition:none!important;animation:none!important}
.al .kc.k{transition:filter 120ms linear!important}'''

CSS = r'''
/* VOICE    trabalho: uma revisão de design para o Gabriel decidir, precisa e sóbria como as telas do app
   IDEA     o painel de um aparelho: placa, luz de estado e uma tecla só, como o resto do KEYREC
   PICTURE  a escada de severidade desenhada com as peças reais, Hoje ao lado de três direções
   COLOUR   só tokens de tokens.json; a luz usa meter-low, meter-mid e meter-high; teclas azul e vermelha do sistema
   TYPE     Sora na interface e no texto; DM Mono em tempos, medidas e números
   LAYOUT   coluna única de 1080 px; telas em mesas (bg-canvas); no celular tudo empilha e as telas encolhem por zoom */
:root{--ease-out-strong:cubic-bezier(0.23,1,0.32,1)}

/* ===== a luz de estado: a mesma receita da luz do pino (DESIGN_SPEC 3.5) ===== */
.lamp{display:block;flex:none;box-sizing:border-box;width:8px;height:8px;border-radius:50%;
 border:1px solid color-mix(in srgb,var(--text-secondary) 80%,transparent);background:color-mix(in srgb,var(--text-secondary) 18%,transparent);
 transition:background-color var(--duration-instant) var(--ease-out-strong),border-color var(--duration-instant) var(--ease-out-strong),box-shadow var(--duration-instant) var(--ease-out-strong)}
.lamp.s{width:6px;height:6px}
.lit .lamp.ok,.lamp.ok.lit-now,.mini .lamp.ok{border-color:color-mix(in srgb,var(--meter-low) 45%,var(--text-on-light));background:var(--meter-low);box-shadow:0 0 6px 1px var(--meter-low)}
.lit .lamp.warn,.lamp.warn.lit-now,.mini .lamp.warn{border-color:color-mix(in srgb,var(--meter-mid) 45%,var(--text-on-light));background:var(--meter-mid);box-shadow:0 0 6px 1px color-mix(in srgb,var(--meter-mid) 80%,transparent)}
.lit .lamp.err,.lamp.err.lit-now,.popup .lamp.err{border-color:color-mix(in srgb,var(--meter-high) 60%,var(--text-on-light));background:var(--meter-high);box-shadow:0 0 6px 1px color-mix(in srgb,var(--meter-high) 70%,transparent)}
.lit .lamp{transition-duration:var(--duration-fast)}
/* no escuro o aro é a própria cor da luz (o aro escurecido do claro some no fundo escuro) */
[data-theme="dark"] .lit .lamp.ok,[data-theme="dark"] .lamp.ok.lit-now,[data-theme="dark"] .mini .lamp.ok{border-color:var(--meter-low)}
[data-theme="dark"] .lit .lamp.warn,[data-theme="dark"] .lamp.warn.lit-now,[data-theme="dark"] .mini .lamp.warn{border-color:var(--meter-mid)}
[data-theme="dark"] .lit .lamp.err,[data-theme="dark"] .lamp.err.lit-now,[data-theme="dark"] .popup .lamp.err{border-color:var(--meter-high)}
/* erro: pisca três vezes quando acende e fica fixo, como uma luz de falha */
.al.blink .lamp.err,.popup .lamp.err.lit-now{animation:fault 1080ms steps(1,end) 1}
@keyframes fault{0%,33%,66%{opacity:1}16%,50%,83%{opacity:.25}}
/* a moldura da luz no Concluído com falha: a luz num furo rebaixado do painel */
.bezel{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--surface-sunken);box-shadow:var(--shadow-well)}
.bezel .lamp{width:10px;height:10px}
.bezel.sm{width:18px;height:18px}.bezel.sm .lamp{width:8px;height:8px}

/* ===== comum às três direções ===== */
.al{position:relative;box-sizing:border-box;width:var(--w,280px);color:var(--text-primary);font:300 13px/18px var(--font-ui)}
.al .tx{min-width:0}
.al b{display:block;font-weight:500;line-height:18px}
.al p{margin:2px 0 0;font-size:11px;line-height:14px;font-weight:400;color:var(--text-secondary)}
.al .kc.k{--h:32px;min-width:64px;padding:0 12px calc(var(--h)*.22);font-size:10px;font-weight:400;letter-spacing:.06em;
 transition:transform var(--duration-release) var(--ease-spring),filter var(--duration-fast) var(--ease-out)}
.al .kc.k:active:not(:disabled),.al .kc.k.is-pressed{transform:translateY(2px);filter:brightness(.93) drop-shadow(0 1px 1px rgba(0,0,0,.35));transition-duration:90ms;transition-timing-function:var(--ease-out-strong)}
@media (hover:hover) and (pointer:fine){.al .kc.k:hover:not(:active):not(.is-pressed){transform:translateY(-1px)}}
.al .kc.k:focus-visible{outline:2px solid var(--focus);outline-offset:3px;border-radius:calc(var(--h)*.24)}
.al .cap{margin-right:auto;font:400 12px/18px var(--font-mono);color:var(--text-secondary)}
/* segurar para apagar: a face enche de baixo para cima em 600 ms; soltar antes volta em 200 ms */
.kc.hold .fill{position:absolute;z-index:0;inset:5% 8% 22% 8%;border-radius:calc(var(--h)*.18);pointer-events:none;
 background:color-mix(in srgb,var(--text-on-color) 34%,transparent);clip-path:inset(100% 0 0 0);transition:clip-path 200ms var(--ease-out-strong)}
.kc.hold.holding .fill{clip-path:inset(0 0 0 0);transition:clip-path 600ms linear}

/* ===== A · Lâmpada de painel ===== */
.a{display:grid;grid-template-columns:16px minmax(0,1fr);column-gap:10px;padding:12px;border-radius:var(--radius-md);
 background:var(--surface-raised);box-shadow:var(--shadow-menu)}
/* só a linha do título abre espaço para o canto; a descrição e a linha de ação usam a largura toda */
.a .tx>b{padding-right:20px}
.a.has-x .tx>b{padding-right:42px}
.a:has(.acts){padding-bottom:10px}
.a>.ic{color:var(--text-secondary);margin-top:1px}
/* o canto: a luz, e o ✕ quando fechar é uma resposta (iconbtn 28 px de alvo, ícone de 14) */
.a>.corner{position:absolute;top:7px;right:8px;display:flex;align-items:center;gap:0;height:28px}
.a>.corner .lamp{margin:0 4px}
.a .x{width:28px;height:28px;color:var(--text-secondary);transition:transform 120ms var(--ease-out-strong),background-color var(--duration-fast) var(--ease-out),color var(--duration-fast) var(--ease-out)}
.a .x .ic{width:14px;height:14px}
@media (hover:hover) and (pointer:fine){.a .x:hover{color:var(--text-primary)}}
.a .x:active,.a.xp .x{transform:scale(.94);background:var(--surface-sunken)}
.a .x:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
/* a linha de ação: alternativa em texto à esquerda, uma tecla à direita; alinhada ao título, sem leito */
.a .acts{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:4px 12px;margin-top:6px}
.a .kc.k{--h:28px;min-width:56px;padding:0 10px calc(var(--h)*.22)}
.a .lk,.lk2{margin-right:auto;margin-left:-6px;min-height:28px;padding:0 6px;border:0;border-radius:var(--radius-sm);background:none;cursor:pointer;
 font:500 12px/16px var(--font-ui);color:var(--text-secondary);text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--text-secondary) 45%,transparent);
 text-underline-offset:3px;transition:color var(--duration-fast) var(--ease-out),transform 120ms var(--ease-out-strong)}
.lk2{margin:0}
@media (hover:hover) and (pointer:fine){.a .lk:hover,.lk2:hover{color:var(--text-primary)}}
.a .lk:active,.lk2:active{transform:scale(.97)}
.a .lk:focus-visible,.lk2:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.a .hint{margin-right:auto;display:inline-flex;align-items:center;gap:6px;font:400 11px/14px var(--font-ui);color:var(--text-secondary)}
.kc.mini{--h:20px;min-width:30px;padding:0 6px calc(var(--h)*.22);font-size:9px;font-weight:400;letter-spacing:.04em;cursor:default;pointer-events:none}
.kc .led.err{background:var(--meter-high);box-shadow:0 0 4px var(--meter-high)}
.kc .led.off{display:none}
.a.old{padding-bottom:12px}
.a .bed{grid-column:1/-1;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin:12px -28px -12px -12px;padding:8px 12px;
 border-radius:0 0 var(--radius-md) var(--radius-md);background:var(--surface-sunken);box-shadow:var(--shadow-well)}
.a .bed .cap:only-child{margin:0 auto 0 0;font:400 11px/14px var(--font-ui)}

/* ===== B · Fita de etiqueta ===== */
.b{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:0 10px;align-items:start;padding:10px 12px 12px;
 border-radius:0 0 var(--radius-md) var(--radius-md);background:var(--surface-raised);box-shadow:inset 0 1px 2px rgba(0,0,0,.10),var(--shadow-menu)}
.b .tag{display:inline-flex;align-items:center;gap:6px;height:20px;padding:0 7px;border-radius:var(--radius-xs);background:var(--surface-sunken);box-shadow:var(--shadow-well);
 font:500 10px/12px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--text-secondary)}
.b .keys{grid-column:1/-1;display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:8px;margin-top:10px}

/* ===== C · Tecla indicadora ===== */
.c{display:grid;grid-template-columns:32px minmax(0,1fr);gap:0 12px;align-items:start;padding:12px;border-radius:var(--radius-md);background:var(--surface-raised);box-shadow:var(--shadow-menu)}
.c .kc.ind{--h:32px;min-width:32px;width:32px;padding:0 0 calc(var(--h)*.22);cursor:default}
.c .kc.ind .ic{width:14px;height:14px}
.c .kc.ind.is-pressed{transform:translateY(2px);filter:brightness(.93) drop-shadow(0 1px 1px rgba(0,0,0,.35))}
.c .keys{grid-column:1/-1;display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:8px;margin-top:10px}

/* ===== movimento (demonstração; os quadros parados já vêm com .in) ===== */
.al{transition:opacity var(--duration-base) var(--ease-out),transform var(--duration-base) var(--ease-out)}
.al:not(.in){opacity:0;transform:translateY(-8px)}
.al.out{opacity:0;transform:translateY(-4px);transition-duration:140ms}
.al.frozen{transition:none}
@media (prefers-reduced-motion:reduce){%RM%}
.rm %RMS%
@media (forced-colors:active){.lamp{border-color:CanvasText;background:Canvas;box-shadow:none}.lit .lamp:not(.off){background:Highlight;border-color:Highlight}
 .al{border:1px solid CanvasText}}
'''


def _scoped(rules, prefix):
    """As mesmas regras de movimento reduzido, presas a .rm (o botão 'Simular movimento reduzido' da demonstração)."""
    out = []
    for line in rules.split('\n'):
        sel, body = line.split('{', 1)
        out.append(','.join(f'{prefix} {s.strip()}' for s in sel.split(',')) + '{' + body)
    return '\n'.join(out)


CSS = CSS.replace('%RM%', MOTION_RM).replace('.rm %RMS%', _scoped(MOTION_RM, '.rm'))

PAGE_CSS = r'''
@font-face{font-family:Sora;src:url(%F%/sora-latin-wght-normal.woff2) format("woff2");font-weight:100 800;font-display:swap}
@font-face{font-family:"DM Mono";src:url(%F%/dm-mono-latin-400-normal.woff2) format("woff2");font-weight:400;font-display:swap}
html{background:var(--surface-popup-solid);color-scheme:light}
html[data-theme="dark"]{color-scheme:dark}
*{min-width:0}
body{margin:0;font:400 15px/1.6 var(--font-ui);color:var(--text-primary);overflow-x:clip}
::selection{background:color-mix(in srgb,var(--focus) 24%,transparent)}
a{color:inherit;text-underline-offset:3px}
.wrap{max-width:1080px;margin:0 auto;padding:44px 24px 80px}
h1{font:500 34px/1.1 var(--font-display);letter-spacing:-.02em;margin:0 0 14px;text-wrap:balance}
h2{font:500 22px/1.2 var(--font-display);letter-spacing:-.01em;margin:0 0 10px;text-wrap:balance}
h3{font:500 15px/20px var(--font-display);margin:28px 0 10px}
p{margin:0 0 12px;max-width:70ch}
.lede{font-size:16px;line-height:1.6;color:var(--text-secondary)}
.muted{color:var(--text-secondary)}
section{margin-top:64px}
.bar{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;margin:20px 0 0}
.seg{display:inline-flex;gap:4px;padding:3px;border-radius:10px;background:var(--surface-sunken)}
.seg button{font:500 13px/18px var(--font-ui);border:0;border-radius:7px;padding:8px 14px;min-height:36px;background:none;color:inherit;cursor:pointer;
 transition:transform 120ms var(--ease-out-strong)}
.seg button:active{transform:scale(.97)}
.seg button[aria-pressed="true"]{background:var(--surface-raised);box-shadow:0 1px 2px rgba(0,0,0,.12)}
button:focus-visible,a:focus-visible,label:focus-within{outline:2px solid var(--focus);outline-offset:2px}
nav.toc{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px}
nav.toc a{color:var(--text-secondary);text-decoration:none}nav.toc a:hover{color:var(--text-primary);text-decoration:underline}
/* a decisão no topo */
.verdict{display:grid;gap:20px;margin-top:32px}
.verdict .say{font-size:16px;line-height:1.6}
.ladder.grid{grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:20px 24px;align-items:start}
.desk.c3{display:grid;grid-template-columns:auto auto auto;justify-content:space-between;gap:24px;align-items:start}
.desk.c3>div{min-width:0}
.verdict .say b{font-weight:600}
.desk{border-radius:16px;padding:24px;background:var(--bg-canvas);overflow:hidden;font:300 13px/18px var(--font-ui)}
.desk.c2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:28px 24px;align-items:start}
.desk .lbl{display:block;font:500 13px/18px var(--font-ui);color:var(--text-primary);margin:0 0 10px}
html[data-theme="dark"] .desk .lbl{color:var(--text-secondary)}
.ladder{display:grid;gap:14px;justify-items:start}
.ladder .lv{display:grid;gap:6px;justify-items:start}
.lvn{font:400 12px/16px var(--font-ui);color:var(--text-primary)}
html[data-theme="dark"] .lvn{color:var(--text-secondary)}
.stk{display:flex;flex-direction:column;align-items:center;gap:8px}
.stk .pill+.al,.stk .pill+.menu{align-self:flex-start}
.fit{max-width:100%}
.cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
.dir{display:grid;gap:14px;align-content:start}
.dir h3{margin:0}
.dir .tagline{font-size:13px;line-height:20px;color:var(--text-secondary);margin:0}
ul.pc{margin:0;padding:0 0 0 18px;font-size:13px;line-height:20px}
ul.pc li{margin:2px 0}
.pc .plus::marker{content:"+  "}.pc .minus::marker{content:"−  "}
.pick{display:inline-block;font:500 12px/18px var(--font-ui);padding:2px 10px;border-radius:999px;background:var(--surface-raised);box-shadow:var(--shadow-menu)}
.critique{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:24px;align-items:start}
ol.crit{margin:0;padding-left:20px;font-size:14px;line-height:22px;columns:2 340px;column-gap:40px}
ol.crit li{break-inside:avoid}
ol.crit li{margin:0 0 8px}
.ctx{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:32px 24px;align-items:start}
.ctx figure{margin:0;display:grid;gap:10px;justify-items:center}
.ctx figcaption{font-size:13px;line-height:19px;color:var(--text-primary);max-width:44ch;justify-self:start}
html[data-theme="dark"] .ctx figcaption{color:var(--text-secondary)}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.mini{display:grid;gap:8px;align-content:start;padding:16px;border-radius:var(--radius-popup);background:var(--surface-popup-solid);box-shadow:var(--shadow-popup);font:300 13px/18px var(--font-ui)}
.mini .cap2{font:500 10px/12px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--text-secondary)}
.mini .row{display:flex;gap:8px;align-items:center}.mini .row .kr-label{width:28px}.mini .dv{color:var(--text-secondary);font-size:13px}
.mini .note{display:flex;align-items:center;gap:7px;font-size:11px;line-height:14px;font-weight:400;color:var(--text-secondary)}
.mini .note .lk{margin-left:auto;font-weight:500;color:var(--text-secondary);text-decoration:none;white-space:nowrap}
.frames{display:grid;grid-template-columns:repeat(auto-fill,minmax(248px,1fr));gap:24px 20px}
.fr{margin:0;display:grid;gap:8px;align-content:start}
.fr figcaption{font-size:12px;line-height:17px;color:var(--text-primary)}
html[data-theme="dark"] .fr figcaption{color:var(--text-secondary)}
.fr figcaption b{display:block;font:400 12px/16px var(--font-mono)}
.al.hov{box-shadow:var(--shadow-menu),0 0 0 2px var(--focus)}
/* caminhos dos botões */
.opts{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:28px 24px;align-items:start}
.opt{margin:0;display:grid;gap:10px;align-content:start}
.opt figcaption{font-size:13px;line-height:19px;color:var(--text-primary)}
html[data-theme="dark"] .opt figcaption{color:var(--text-secondary)}
.opt .hgt{font:400 12px/16px var(--font-mono);color:inherit}
.opt .vd{display:block;margin-top:4px;font-weight:500}
.a .lk.kb{display:inline-flex;align-items:center;gap:6px;text-decoration:none;color:var(--text-primary);margin:0}
.a .lk.kb+.lk.kb{margin-left:0}
table.bt{font-size:13px;line-height:19px}
table.bt th{width:auto;font-size:13px}
table.bt td:first-child{font-weight:500;white-space:nowrap}
table.bt th:nth-child(1){width:11%}table.bt th:nth-child(2){width:17%}table.bt th:nth-child(3){width:19%}
table.bt th:nth-child(4){width:31%}table.bt th:nth-child(5){width:13%}table.bt th:nth-child(6){width:9%}
table.bt td:first-child{white-space:normal}
table.bt td:nth-child(5),table.bt td:nth-child(6){white-space:nowrap}
/* demonstração */
.demo{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:24px;align-items:start}
.ctl{display:grid;gap:14px;align-content:start}
.ctl .grp{display:grid;gap:8px}
.ctl .grp>span{font:500 12px/16px var(--font-ui);color:var(--text-secondary)}
.trig{display:flex;flex-wrap:wrap;gap:8px}
.trig button{display:inline-flex;align-items:center;gap:8px;font:500 13px/18px var(--font-ui);min-height:40px;padding:0 14px;border:0;border-radius:10px;
 background:var(--surface-raised);color:var(--text-primary);box-shadow:var(--shadow-menu);cursor:pointer;transition:transform 140ms var(--ease-out-strong)}
.trig button:active{transform:scale(.97)}
.trig button .lamp{border-color:color-mix(in srgb,var(--text-secondary) 80%,transparent)}
.chk{display:inline-flex;gap:8px;align-items:center;font-size:13px;min-height:40px;cursor:pointer;border-radius:8px}
.chk input{width:18px;height:18px;accent-color:var(--focus);margin:0}
.stage{display:grid;justify-items:center;min-height:440px;align-content:start;padding:24px 12px}
.stage .host{display:flex;flex-direction:column;align-items:center;gap:8px;width:100%;max-width:360px}
.stage .region{display:flex;flex-direction:column;gap:8px;align-items:center}
.stage[data-host="pill"] .host{align-items:flex-start}
.stage[data-host="pill"] .region{align-items:flex-start}
#log{font:400 12px/18px var(--font-mono);color:var(--text-primary);min-height:36px}
table.t{border-collapse:collapse;width:100%;font-size:14px;line-height:21px}
table.t th,table.t td{text-align:left;vertical-align:top;padding:10px 14px 10px 0;border-top:1px solid var(--border-hairline)}
table.t th{font-weight:500;width:28%}
table.t td.n{font:400 13px/21px var(--font-mono);white-space:nowrap;text-align:right}
table.t code,p code,li code{font:400 13px var(--font-mono);overflow-wrap:anywhere}
.scroll{overflow-x:auto}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (max-width:860px){
 .cols{grid-template-columns:minmax(0,1fr)}.demo{grid-template-columns:minmax(0,1fr)}
 .desk.c3{grid-template-columns:minmax(0,1fr);justify-items:stretch}
}
@media (max-width:640px){
 .wrap{padding:28px 16px 56px}h1{font-size:28px}h2{font-size:20px}
 .desk{padding:16px 12px}.desk.c2,.ctx,.pair{grid-template-columns:minmax(0,1fr)}
 .stage{min-height:460px;padding:12px 0}
 table.t th{width:auto;display:block;padding-bottom:0;border-top:1px solid var(--border-hairline)}table.t td{display:block;padding-top:4px;border:0}
 table.t td.n{text-align:left}
 table.bt thead{display:none}table.bt tr{display:grid;border-top:1px solid var(--border-hairline);padding:10px 0}
 table.bt td{display:grid;grid-template-columns:6.5em minmax(0,1fr);gap:8px;border:0;padding:3px 0;white-space:normal!important}
 table.bt td::before{content:attr(data-l);font-weight:500;color:var(--text-secondary)}
 table.cr thead{display:none}table.cr tr{display:grid;grid-template-columns:minmax(0,1fr) auto;border-top:1px solid var(--border-hairline);padding:8px 0}
 table.cr td{border:0;padding:2px 0}table.cr td:nth-child(2){grid-column:1/-1;order:3;color:var(--text-secondary);font-size:13px}
}
'''.replace('%F%', FONTS)


# ---------------------------------------------------------------- JS: tema, zoom no celular, demonstração
def demo_templates():
    """Os alertas da demonstração, por anfitrião (painel 328, pílula 248), gerados com a mesma função da direção A."""
    out = {}
    for host, w in (('panel', 328), ('pill', 248)):
        d = {}
        d['info'] = a_alert('info', 'Recording stopped by the system', 'Screen sharing ended. What was recorded is saved.', 'monitor-off', w=w, static=False) \
            if host == 'panel' else a_alert('info', 'Paused while the computer slept', 'Press ▶ to continue.', 'pause', w=w, static=False)
        d['ok'] = a_alert('ok', 'Copied 1,842 words', 'The transcript is on the clipboard.', 'check', w=w, static=False)
        d['warn'] = a_alert('warn', 'Low disk space', 'About 9 min of recording left on this disk.', 'hard-drive', close=True, w=w, static=False) \
            if host == 'panel' else a_alert('warn', 'Microphone disconnected', 'Recording continues with system audio.', 'mic-off', close=True, w=w, static=False)
        d['err'] = a_alert('err', w=w, static=False, **A_EX['err']) \
            if host == 'panel' else a_alert('err', 'Recording stopped', 'Couldn’t write to disk. The partial file is kept.', 'hard-drive', close=True, w=w, static=False)
        d['destr'] = a_alert('destr', w=w, static=False, **A_EX['destr'])
        out[host] = d
    return out


JS = r'''
{
const root=document.documentElement;
const tb=document.querySelectorAll('[data-t]');
function theme(t){root.setAttribute('data-theme',t);root.setAttribute('data-mode',t);tb.forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===t?'true':'false'));}
tb.forEach(b=>b.addEventListener('click',()=>theme(b.dataset.t)));
theme(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
/* no celular as telas (360 px) encolhem por zoom, sem rolagem lateral */
function fit(){document.querySelectorAll('.fit').forEach(el=>{el.style.zoom='';const w=+el.dataset.w;const av=el.parentElement.clientWidth;const k=Math.min(1,av/w);el.style.zoom=k<1?k.toFixed(3):'';});}
addEventListener('resize',fit);fit();
function heights(){document.querySelectorAll('.hgt').forEach(s=>{const m=document.getElementById(s.dataset.for);const al=m&&m.firstElementChild;if(al)s.textContent='· '+Math.round(al.offsetHeight)+' px';});}
heights();if(document.fonts)document.fonts.ready.then(heights);
if(document.fonts)document.fonts.ready.then(fit);

/* ---------- demonstração ---------- */
const T=%TPL%;
const rmq=matchMedia('(prefers-reduced-motion: reduce)');
const stage=document.getElementById('stage');
const region=document.getElementById('region');
const live=document.getElementById('live');
const logEl=document.getElementById('log');
const hostP=document.getElementById('host-panel'),hostL=document.getElementById('host-pill');
let host='panel';
const reduced=()=>rmq.matches||root.classList.contains('rm');
const STAY={info:4000,ok:4000};
function log(t){logEl.textContent=t;}
function setHost(h){host=h;stage.dataset.host=h;hostP.hidden=h!=='panel';hostL.hidden=h!=='pill';
 document.querySelectorAll('[data-h]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.h===h?'true':'false'));
 region.querySelectorAll('.al').forEach(el=>el.remove());fit();}
document.querySelectorAll('[data-h]').forEach(b=>b.addEventListener('click',()=>setHost(b.dataset.h)));
document.getElementById('rm').addEventListener('change',e=>root.classList.toggle('rm',e.target.checked));

function dismiss(el,why){
 if(!el||el.dataset.gone)return;el.dataset.gone='1';clearTimeout(el._t);
 el.classList.remove('lit');                                   /* a luz apaga primeiro */
 setTimeout(()=>{el.classList.add('out');setTimeout(()=>el.remove(),reduced()?130:150);},reduced()?0:80);
 if(why)log(why);
 if(el._ret&&document.contains(el._ret))el._ret.focus({preventScroll:true});
}
function arm(el,ms){
 let left=ms,start=0;
 const run=()=>{if(el._hold)return;start=Date.now();el._t=setTimeout(()=>dismiss(el,'sumiu sozinho depois de '+ms/1000+' s'),left);};
 const stop=()=>{clearTimeout(el._t);left-=Date.now()-start;};
 const on=()=>{if(!el._hold){el._hold=true;stop();}};
 const off=()=>{if(el._hold&&!el.matches(':hover')&&!el.contains(document.activeElement)){el._hold=false;run();}};
 el.addEventListener('pointerenter',on);el.addEventListener('pointerleave',off);
 el.addEventListener('focusin',on);el.addEventListener('focusout',()=>setTimeout(off,0));
 run();
}
function show(sev){
 const same=region.querySelector('.sev-'+sev);if(same)dismiss(same);
 const list=region.querySelectorAll('.al:not([data-gone])');if(list.length>=3)dismiss(list[0]);
 const wrap=document.createElement('div');wrap.innerHTML=T[host][sev];const el=wrap.firstElementChild;
 const isErr=sev==='err',isDialog=sev==='destr';
 region.appendChild(el);
 el.getBoundingClientRect();                                   /* parte do estado de cima antes da transição */
 el.classList.add('in');
 /* a luz acende quando a placa assenta (220 ms); com movimento reduzido, junto */
 setTimeout(()=>{el.classList.add('lit');if(isErr&&!reduced())el.classList.add('blink');},reduced()?0:220);
 if(STAY[sev])arm(el,STAY[sev]);
 if(isDialog){el._ret=document.activeElement;setTimeout(()=>el.querySelector('[data-x]')?.focus({preventScroll:true}),reduced()?0:220);}
 wireKeys(el);
 log('mostrou: '+sev+(STAY[sev]?' · sem controle: some em '+STAY[sev]/1000+' s (para com foco ou ponteiro)':(el.querySelector('[data-x]')?' · fica até o ✕, esc ou a tecla':' · fica até ser resolvido')));
}
document.querySelectorAll('[data-show]').forEach(b=>b.addEventListener('click',()=>show(b.dataset.show)));

function wireKeys(scope){
 scope.querySelectorAll('[data-x]').forEach(x=>{if(x._w)return;x._w=1;const al=x.closest('.al');
  x.addEventListener('click',()=>{const lab=x.getAttribute('aria-label');if(al&&al.closest('#region'))setTimeout(()=>dismiss(al,'✕ ('+lab+')'),reduced()?0:100);else log('✕ ('+lab+')');});});
 scope.querySelectorAll('.lk').forEach(l=>{if(l._w)return;l._w=1;const al=l.closest('.al');
  l.addEventListener('click',()=>{const lab=l.textContent.trim();if(al&&al.closest('#region'))setTimeout(()=>dismiss(al,'“'+lab+'”'),reduced()?0:80);else log('“'+lab+'”');});});
 scope.querySelectorAll('.kc.k').forEach(k=>{
  if(k._w)return;k._w=1;
  const al=k.closest('.al');
  if(k.classList.contains('hold')){
   let t=null;
   const begin=()=>{if(t)return;k.classList.add('holding');t=setTimeout(()=>{t=null;k.classList.remove('holding');if(al&&al.closest('#region'))dismiss(al,'DISCARD segurada 600 ms: apagou');else log('DISCARD segurada: apagaria');},600);};
   const cancel=()=>{if(!t)return;clearTimeout(t);t=null;k.classList.remove('holding');log('soltou antes de 600 ms: nada foi apagado');};
   k.addEventListener('pointerdown',e=>{if(e.button!==0)return;k.setPointerCapture(e.pointerId);begin();});
   k.addEventListener('pointerup',cancel);k.addEventListener('pointercancel',cancel);
   k.addEventListener('keydown',e=>{if((e.key===' '||e.key==='Enter')){e.preventDefault();if(!e.repeat)begin();}});
   k.addEventListener('keyup',e=>{if(e.key===' '||e.key==='Enter')cancel();});
   /* clique sintético de leitor de tela (sem ponteiro nem tecla): o diálogo já é a confirmação */
   k.addEventListener('click',e=>{if(e.detail===0&&!k.classList.contains('holding')&&e.pointerType!=='mouse'&&!k._kb){if(al&&al.closest('#region'))dismiss(al,'DISCARD por tecnologia assistiva: apagou');}});
   k.addEventListener('keydown',()=>{k._kb=1;});k.addEventListener('keyup',()=>setTimeout(()=>{k._kb=0;},0));
  } else {
   k.addEventListener('click',()=>{const lab=k.dataset.act||k.textContent.trim();
    if(al&&al.closest('#region'))setTimeout(()=>dismiss(al,lab.toUpperCase()+' apertada'),reduced()?0:120);else log(lab.toUpperCase()+' apertada');});
  }
 });
}
wireKeys(document);
/* esc fecha o aviso de cima que tem ✕ ou que some sozinho; decisões sem ✕ e bloqueios não fecham */
addEventListener('keydown',e=>{if(e.key!=='Escape')return;const top=[...region.querySelectorAll('.al[data-esc]:not([data-gone])')].pop();if(top)dismiss(top,'esc: '+(top.classList.contains('sev-destr')?'manteve a gravação':'fechou o aviso'));});
setHost('panel');
setTimeout(()=>show('ok'),400);
}
'''


# ---------------------------------------------------------------- textos
CRIT = [
    ('A faixa de 4 px à esquerda', 'é a única listra colorida do sistema e o que mais lembra um banner genérico. Num app onde o estado mora em luzes (a tecla travada, o pino, o REC aceso), o aviso é a única peça que fala por uma tarja de tinta.'),
    ('Quatro tons, dois de fora da família', '<code>success</code> (#34C759) é um segundo verde, diferente do verde do LED (<code>meter-low</code>) que já quer dizer “ligado”. <code>info</code> é o mesmo azul do foco e da tecla de avançar, então um aviso de informação com Retry põe dois azuis na mesma peça. <code>danger</code> é o vermelho do REC.'),
    ('A mesma peça para tudo', '“Copied 1,842 words”, que some em 4 s, e “Microphone unavailable”, que pede uma decisão, só mudam a cor da faixa. Nada diz “isto fica e precisa de você”.'),
    ('Mais largo que a pílula', 'sob a pílula de 248 px aparece um aviso de 280 px: a peça que explica a gravação não cabe no aparelho que grava.'),
    ('Duas severidades na tela de falha', 'o Concluído com falha tem um círculo vermelho no cabeçalho e um triângulo laranja no poço para o mesmo erro.'),
    ('Botões que ocupam a peça', 'toda decisão vira duas teclas cheias numa linha própria, e KEEP é uma tecla que só fecha. Nada tem ✕ nem esc, e o Toast.vue tira um aviso com duas teclas da tela em 4 s se quem chama esquecer <code>duration: 0</code>.'),
    ('Confirmação com cara de menu', 'Discard this recording? usa a superfície do menu; a pergunta mais séria do app parece mais uma lista de opções. E o gerador marca todo aviso como <code>role="status"</code>, enquanto o Toast.vue já usa <code>alert</code> para aviso e erro.'),
]

DIRS = [
    ('A', 'Lâmpada de painel', a_alert, 'recomendada',
     'A placa continua (superfície raised, raio md, sombra do menu), sem a faixa. A severidade é uma luz de estado no canto superior direito, '
     'onde ficam o LED das teclas e a luz do pino, com a mesma receita: apagada para informação, verde do LED para tudo certo, âmbar do medidor para aviso, '
     'vermelho do medidor para erro, que pisca três vezes ao acender e fica fixo. O pictograma fica em text-secondary, como uma gravação no painel. '
     'Botões: uma tecla só (a primária, 28 px), a alternativa em texto discreto e um ✕ no canto quando fechar é uma resposta. Se tem controle, fica; se não tem, some.',
     ['Usa peças que o sistema já tem: placa, luz do pino, iconbtn e teclas.', 'A presença de um controle diz “fica”; a luz diz “quão grave”.', 'Uma tecla por aviso: nada disputa com REC e nada estoura o orçamento de teclas coloridas.'],
     ['A luz é pequena (8 px): depende do título e do pictograma para quem não distingue as cores (o que é a regra, não um defeito).']),
    ('B', 'Fita de etiqueta', b_alert, '',
     'O aviso sai de baixo do anfitrião como uma fita de rotuladora: preso à borda, com a largura dele e cantos retos em cima. '
     'Uma etiqueta rebaixada traz a luz e uma palavra em micro label (INFO, DONE, WARNING, ERROR, CONFIRM). Entra “impresso”, revelado de cima para baixo.',
     ['Resolve a largura de vez: a fita é sempre do tamanho do anfitrião.', 'A palavra da etiqueta dá a severidade sem cor nenhuma.'],
     ['A palavra repete o que a luz e o título já dizem, e o micro label em maiúsculas vira ruído em avisos de 4 s.', 'Presa à borda, não funciona dentro da janela do painel, onde o ToastHost põe os avisos hoje.']),
    ('C', 'Tecla indicadora', c_alert, '',
     'Uma tecla de 32 px, que não se aperta, faz o papel do ícone: neutra para informação, neutra com o LED verde para tudo certo, a tecla âmbar '
     '(a variante “só status”) para aviso, e a âmbar travada para erro. Ao entrar ela desce uma vez, como as teclas do aviso de boas-vindas.',
     ['É a ideia mais “KEYREC”: o aviso também é uma tecla.', 'Conversa com o aviso de boas-vindas, que já anima as teclas.'],
     ['Quebra a regra de uma tecla colorida por tela: âmbar mais Retry azul são duas.', 'Uma tecla que não se aperta ao lado de teclas que se apertam engana o dedo.', 'Mais teclas disputando atenção com REC.']),
]

SPEC = [
    ('§3.7 Toast → Alert', 'Sai a faixa de 4 px. Entra a luz de estado de 8 px no canto superior direito, com a receita da luz do pino (3.5). '
     'Pictograma Lucide 16 px em <code>text-secondary</code> à esquerda. Padding 12 (10 embaixo quando há linha de ação); só a linha do título recua para o canto (20 px com a luz, 42 com luz e ✕), a descrição usa a largura toda.'),
    ('Botões do aviso', 'Uma tecla só por aviso: a primária, <code>sm</code> de 28 px (min. 56, legenda 10 px), na ponta direita da linha de ação, que fica alinhada ao título e não tem leito. '
     'A alternativa é texto: Sora 12/500, <code>text-secondary</code>, sublinhado a 45 %, alvo de 28 px. '
     'Um botão que só fecha (OK, Dismiss, Keep) não existe: vira o ✕ do canto, <code>iconbtn</code> de 28 px com <code>ic("x")</code> de 14 px e <code>aria-label</code> do que ele faz (“Not now”, “Keep recording”), à direita da luz. esc faz o mesmo.'),
    ('Comportamento', 'Se tem controle, fica; se não tem, some em 4 s (para com ponteiro ou foco). Aviso e erro sem decisão passam a ficar com ✕ (hoje somem em 4 s). '
     'Decisão fica até a escolha; ✕ só onde “agora não” é resposta. Bloqueio fica enquanto durar, sem controle. Confirmação destrutiva: ✕ = manter. Até 3 empilhados.'),
    ('Níveis', 'info: luz apagada, <code>role="status"</code> · tudo certo: <code>meter-low</code>, status · aviso: <code>meter-mid</code>, <code>role="alert"</code> · '
     'erro ou bloqueio: <code>meter-high</code>, pisca 3× e fica, alert · confirmação destrutiva: <code>meter-mid</code>, <code>role="alertdialog"</code> com o foco no ✕. O tom <code>danger</code> vira <code>error</code>.'),
    ('§2.3 Cores', 'Nenhuma cor nova. Os avisos deixam de usar <code>success</code>, <code>warning</code>, <code>info</code> e <code>rec</code>; usam o trio do medidor. '
     'Sugestão: apelidos <code>lamp-ok</code>, <code>lamp-warn</code> e <code>lamp-err</code> em tokens.json, apontando para <code>meter-low</code>, <code>meter-mid</code> e <code>meter-high</code>.'),
    ('§2.8 Movimento', 'Entrar: desce 8 px e aparece em <code>duration.base</code> (220 ms) com <code>easing.out</code>; a luz acende 220 ms depois, em <code>duration.fast</code>. '
     'Sair: a luz apaga em 80 ms e a placa sobe 4 px e some em 140 ms. ✕ e texto encolhem a .94 e .97 em 120 ms ao apertar; a tecla desce 2 px. Erro: três piscadas em 1080 ms. '
     'Movimento reduzido: só opacidade, 120 ms linear, luz junto e sem piscar.'),
    ('Largura e lugar', 'A largura segue o anfitrião: 248 sob a pílula (encostado à esquerda, como o menu ⋯), 328 no painel (as bordas do conteúdo). Até 3 empilhados, o mais novo embaixo, 8 px entre eles.'),
    ('§4.4 e Jornada 12', 'Avisos durante a gravação com 248 px e ✕; somem sozinhos quando a causa acaba. Os que param a gravação ficam com ✕.'),
    ('§4.7 e Jornada 16', 'Concluído com falha: uma luz vermelha no cabeçalho e no poço (moldura de 24 px). RETRY azul é a única tecla; USE A SMALLER MODEL vira texto.'),
    ('Jornada 06', 'Recover: tecla Recover e Discard em texto, sem ✕. Microphone unavailable: Retry, Record without mic em texto e ✕ “Not now”. Bloqueio: sem controle.'),
    ('Jornada 11', 'KEEP sai e vira o ✕ (“Keep recording”), com o foco inicial. DISCARD pede segurar 600 ms (face enche de baixo para cima, linear; soltar antes volta em 200 ms); Espaço e Enter seguram igual. Legenda: [esc] keeps; descrição: “Hold to discard.”'),
    ('Avisos em linha', '<code>note_line</code> troca o ícone colorido de 12 px por uma luz de 6 px; o texto continua <code>text-secondary</code>. A faixa azul do idioma incerto vira uma linha com a luz apagada e Re-run as….'),
    ('§6 Acessibilidade', 'Contraste medido abaixo. O estado nunca depende só da cor: luz + pictograma + título; o erro também pisca. Forced colors: luz <code>Highlight</code>, placa com borda <code>CanvasText</code>.'),
    ('App e testes', 'Toast.vue (luz, ✕, texto secundário, segurar, <code>duration</code> 0 para quem tem controle), ToastHost.vue (esc, larguras), messages.ts (tons). Cartões da Jornada 05, 06, 11, 12, 13, 15 e 16 e as baselines do Playwright só depois da escolha.'),
]

OPEN = [
    ('Vermelho no erro', 'A luz de erro usa <code>meter-high</code>, o vermelho que o medidor já usa para “passou do limite”. Se o vermelho deve ficar só com o REC, a alternativa é o âmbar piscando para erro e fixo para aviso: funciona, mas com movimento reduzido os dois ficam iguais e só o pictograma e o título os separam.'),
    ('Onde o aviso aparece no painel', 'O ToastHost põe os avisos no alto da janela, por cima do conteúdo; as telas da Jornada desenham embaixo. A proposta mantém o desenho embaixo (328 px) e precisa da sua escolha antes de mexer no ToastHost.'),
    ('Segurar para apagar', 'Se segurar 600 ms parecer demais, DISCARD volta a ser um clique simples e o resto fica igual.'),
    ('A pílula', 'Sob a pílula, a janela de 248×48 precisa crescer para baixo para mostrar o aviso. É um detalhe do Electron (setBounds), fora desta proposta.'),
    ('Tecla de 28 px', 'A tecla do aviso fica com 28 px, abaixo do <code>sm</code> de 32 da spec e no limite do alvo mínimo (§6). Se preferir não abrir um tamanho novo, fica <code>sm</code> de 32 e a linha cresce 4 px.'),
    ('Avisos que ficam', 'A spec diz que todo toast some em 4 s. A proposta faz aviso e erro sem decisão ficarem com ✕. Se a pílula com um aviso parado incomodar durante gravações longas, a alternativa é 10 s com o tempo parado enquanto o ponteiro estiver na pílula.'),
    ('Recover sem ✕', 'Fechar o Recover deixaria os arquivos recuperados sem destino. Se quiser um “depois”, o ✕ pode adiar para a próxima abertura.'),
    ('Foco na confirmação', 'O alertdialog leva o foco ao ✕ e o devolve ao fechar, mas a demonstração não prende o Tab dentro dele. No app, prender ou não é decisão do ToastHost.'),
]


BEH_HEAD = ['Tipo', 'Exemplos', 'Hoje', 'Proposta', 'Fecha com', 'Papel']
BEH = [
    ('Tudo certo', 'Copied 1,842 words · You’re all set · Saved transcript.srt (com Show)',
     'Some em 4 s (§3.7, <code>TOAST_DURATION_MS</code>); o tempo para com ponteiro ou foco (Toast.vue).',
     'Igual: some em 4 s, parando com ponteiro ou foco. Com Show (ação real, em texto) fica 6 s.', 'tempo · esc', 'status'),
    ('Informação', 'Paused while the computer slept · Recording stopped by the system', 'Some em 4 s.',
     'Some em 4 s; o estado continua visível na própria tela (pílula pausada, painel de processamento).', 'tempo · esc', 'status'),
    ('Aviso', 'Microphone disconnected · No sound from the mic · Low disk space · Paused: disk too slow', 'Some em 4 s, como todo toast.',
     'Fica, com ✕. Some sozinho quando a causa acaba (o microfone volta). Gravando, você olha o que grava, não a pílula: 4 s passam sem ninguém ver.', '✕ · esc · causa resolvida', 'alert'),
    ('Erro sem decisão', 'Recording stopped (disk full · couldn’t write)', 'Some em 4 s.',
     'Fica, com ✕: o motivo ainda importa quando você volta.', '✕ · esc', 'alert'),
    ('Decisão', 'Recover the last recording? · Microphone unavailable · Screen permission revoked',
     'Recover não some (§3.7). Os outros: o Toast.vue usa 4 s mesmo com duas teclas, a não ser que quem chama passe <code>duration: 0</code>.',
     'Fica até a escolha. Uma tecla e a alternativa em texto; ✕ só onde “agora não” é resposta (Not now). Recover não tem ✕.', 'tecla · texto · ✕ quando houver', 'alert'),
    ('Bloqueio', 'Can’t start recording (menos de 500 MB)', 'Toast comum sobre o Idle com véu.',
     'Fica enquanto durar, sem ✕ nem tecla: fechar não desbloqueia. Some sozinho quando houver espaço; o ✕ do painel segue ativo.', 'causa resolvida', 'alert'),
    ('Confirmação destrutiva', 'Discard this recording?', 'Menu com KEEP e DISCARD; esc mantém (Jornada 11).',
     'KEEP só fechava: vira o ✕ (Keep recording), com o foco inicial. DISCARD é a única tecla e pede segurar 600 ms.', '✕ · esc · segurar DISCARD', 'alertdialog'),
]


def _opt(i, h, title, text, verdict, w=280):
    return (f'<figure class="opt"><div class="fit" data-w="{w}"><div class="m" id="opt{i}">{h}</div></div>'
            f'<figcaption><b>{title}</b> <span class="hgt" data-for="opt{i}"></span><br>{text}<span class="vd">{verdict}</span></figcaption></figure>')


def button_options():
    e = A_EX['err']
    hints = (f'<button type="button" class="lk" data-act="Record without mic">Record without mic</button>'
             f'<button type="button" class="lk kb" data-act="Retry">{mini("↵")}Retry</button>')
    o = [
        (S.toast('danger', e['title'], e['desc'], ['Record without mic', 'Retry'], icon='mic-off', keycaps=True),
         'Hoje', 'Duas teclas cheias numa linha própria; “agora não” não existe.', 'referência'),
        (a_alert('err', e['title'], e['desc'], e['icon'], keys=[('Record without mic', ''), ('Retry', 'blue')], w=280),
         '1 · Leito com duas teclas (rodada 1)', 'O leito rebaixado diz “fica”, mas custa uma faixa inteira e duas teclas de 32 px.', 'descartado: pesado'),
        (a_alert('err', w=280, **e),
         '2 · Uma tecla, texto e ✕', 'Retry é a única tecla (28 px); Record without mic vira texto; “agora não” é o ✕ do canto. Mesma linha, sem leito.', 'escolhido'),
        (a_alert('err', e['title'], e['desc'], e['icon'], acts_html=hints, close=True, close_label='Not now', w=280),
         '3 · Dicas de teclado', 'Teclinhas ↵ e esc no lugar das teclas. Bonito, mas ↵ só funciona com o foco dentro do aviso, e um <code>role="alert"</code> não pega o foco: a dica mentiria quase sempre.', 'só na confirmação (esc)'),
        (a_alert('err', w=280, lamp_on_key=True, **e),
         '4 · A luz na tecla', 'A luz do aviso vira o LED da tecla que o resolve. Junta decisão e luz, mas um LED vermelho numa tecla é o LED da marca, que quer dizer “gravando” (MARCA §2).', 'descartado: conflita com a marca'),
    ]
    return ''.join(_opt(i, *x) for i, x in enumerate(o))


def confirm_options():
    o = [
        (S.discard_confirm(), 'Hoje', 'KEEP é uma tecla que só fecha; o card tem cara de menu.', 'referência', 248),
        (a_alert('destr', w=248, **A_EX['destr']), 'Proposta', 'KEEP vira o ✕ (e esc, que a teclinha lembra). Uma tecla só, a que apaga, e ela pede segurar.', 'escolhido', 248),
    ]
    return ''.join(_opt(10 + i, h, t, x, v, w) for i, (h, t, x, v, w) in enumerate(o))


def contrast_table():
    rows = ''.join(f'<tr><td>{a}</td><td>{b}</td><td class="n">{r:.2f}:1 {"✓" if r >= m else "✗"} <span class="muted">(mín. {m:g})</span></td></tr>'
                   for a, b, r, m in contrast_rows())
    return (f'<div class="scroll"><table class="t cr"><thead><tr><th>O quê</th><th>Medida</th><th>Contraste</th></tr></thead>'
            f'<tbody>{rows}</tbody></table></div>')


# ---------------------------------------------------------------- página
def build():
    rows = lambda items: ''.join(f'<tr><th>{a}</th><td>{b}</td></tr>' for a, b in items)
    A = DIRS[0]

    head = ('<header><h1>Alertas: a mesma placa, uma luz de estado</h1>'
            '<p class="lede">Uma proposta para alinhar os avisos do KEYREC (os que somem sozinhos, os em linha, os que bloqueiam, as falhas e as confirmações) '
            'com o resto do sistema. Hoje eles são a única peça que fala por uma faixa de cor. Aqui eles falam como o aparelho: uma luz de estado, '
            'uma tecla só, um ✕ quando fechar é uma resposta, e movimento de peça que assenta.</p>'
            '<div class="bar"><div class="seg" role="group" aria-label="Tema"><button type="button" data-t="light" aria-pressed="true">Claro</button>'
            '<button type="button" data-t="dark" aria-pressed="false">Escuro</button></div>'
            '<nav class="toc" aria-label="Seções"><a href="#hoje">Hoje</a><a href="#direcoes">Direções</a><a href="#comportamento">Some ou fecha?</a><a href="#botoes">Botões</a><a href="#contexto">Nas telas</a>'
            '<a href="#demo">Demonstração</a><a href="#estados">Estados</a><a href="#acessibilidade">Acessibilidade</a><a href="#spec">O que muda</a></nav></div></header>')

    verdict = ('<div class="verdict"><div class="say"><p><b>Recomendação: direção A, Lâmpada de painel.</b> A placa fica, a faixa sai. '
               'A severidade passa a ser uma luz de estado no canto, com a receita da luz do pino e as três cores do medidor, '
               'Cada aviso tem no máximo uma tecla; a alternativa é texto, e o que só fechava vira um ✕ no canto. Se tem controle, fica; se não tem, some em 4 s. '
               'Da direção B vem uma regra: o aviso tem a largura do aparelho em que aparece.</p>'
               '<p class="muted">Nenhuma cor nova: tudo sai de tokens.json. Os textos das telas ficam em inglês, como no app.</p></div>'
               f'<div class="desk">{ladder(a_alert, grid=True)}</div></div>')

    hoje = ('<section id="hoje"><h2>Hoje</h2><p>Os avisos como estão no design system, desenhados por <code>screens.py</code>, com os textos da Jornada.</p>'
            f'<div class="desk c3"><div><span class="lbl">Escada de severidade</span>{today_ladder()}</div>'
            f'<div><span class="lbl">Sob a pílula</span>'
            f'{stack(S.pill(), S.toast("warning", "Microphone disconnected", "Recording continues with system audio.", icon="mic-off"), w=280)}</div>'
            f'<div><span class="lbl">Concluído com falha</span>{stack(S.done(state="failed"))}</div></div>'
            '<h3>O que não conversa com o resto do sistema</h3>'
            '<ol class="crit">' + ''.join(f'<li><b>{a}:</b> {b}</li>' for a, b in CRIT) + '</ol></section>')

    cols = ''
    for letter, name, fn, tag, text, plus, minus in DIRS:
        badge = f' <span class="pick">{tag}</span>' if tag else ''
        cols += (f'<div class="dir"><h3>{letter} · {name}{badge}</h3><p class="tagline">{text}</p>'
                 f'<div class="desk">{ladder(fn, w=260)}</div>'
                 '<ul class="pc">' + ''.join(f'<li class="plus">{p}</li>' for p in plus) + ''.join(f'<li class="minus">{m}</li>' for m in minus) + '</ul></div>')
    direcoes = (f'<section id="direcoes"><h2>Três direções</h2><p>As mesmas cinco mensagens em cada uma, do mais leve ao mais sério. '
                f'Todas guardam o que já funciona hoje: teclas de decisão à direita, a neutra antes e a azul por último.</p><div class="cols">{cols}</div></section>')

    ctx_items = [
        (stack(S.idle(), a_alert('ok', 'You’re all set', 'Nothing leaves your computer.', 'check', w=328)),
         '<b>Painel · tudo certo.</b> 328 px. Sem controle nenhum: some em 4 s (o tempo para com ponteiro ou foco).'),
        (stack(S.idle(), a_alert('info', 'Recover the last recording?', 'KEYREC closed while recording 08:31.', 'retry',
                                 secondary='Discard', primary=('Recover', 'blue'), w=328)),
         '<b>Painel · decisão.</b> Uma tecla só, Recover; Discard vira texto. Sem ✕: fechar deixaria os arquivos recuperados sem destino, então fica até você escolher.'),
        (stack(S.pill(), a_alert('warn', 'Microphone disconnected', 'Recording continues with system audio.', 'mic-off', close=True, w=248), w=248),
         '<b>Pílula · aviso.</b> Largura da pílula. Fica com ✕, porque durante a gravação você olha o que grava, não a pílula; some sozinho se o microfone voltar.'),
        (stack(S.pill(menu_open=True), a_alert('destr', w=248, **A_EX['destr']), w=248),
         '<b>Pílula · confirmação destrutiva.</b> KEEP só fechava: virou o ✕ (e esc). Fica uma tecla, DISCARD, que pede segurar 600 ms. O foco começa no ✕. Experimente segurar.'),
        (stack(done_failed_a()),
         '<b>Concluído com falha.</b> Um erro, uma luz (cabeçalho e moldura no poço). Uma tecla só, RETRY; Use a smaller model vira texto.'),
        (stack(idle_blocked_a(), a_alert('err', 'Can’t start recording', 'Less than 500 MB free on this disk. Free up space and KEYREC unlocks by itself.', 'hard-drive', w=328)),
         '<b>Painel · bloqueio.</b> O véu continua. Sem ✕ nem tecla: fechar o aviso não desbloquearia nada. Some sozinho quando houver espaço; o ✕ do painel segue ativo.'),
        (stack(S.processing(step='Saving video', pct=None), a_alert('err', 'Recording stopped', 'The disk is almost full. What was recorded is saved.', 'hard-drive', close=True, w=328)),
         '<b>Gravação parada.</b> O motivo importa depois: fica com ✕ em vez de sumir em 4 s.'),
        (f'<div class="fit" data-w="360" style="width:100%">{inline_pair()}</div>',
         '<b>Em linha.</b> O ícone colorido de 12 px vira uma luz de 6 px; o texto continua legível em text-secondary. A faixa azul do idioma vira uma linha comum.'),
    ]
    ctx = ''.join(f'<figure>{h}<figcaption>{c}</figcaption></figure>' for h, c in ctx_items)
    beh_rows = ''.join('<tr>' + ''.join(f'<td data-l="{h}"><span>{v}</span></td>' for h, v in zip(BEH_HEAD, r)) + '</tr>' for r in BEH)
    comportamento = ('<section id="comportamento"><h2>Some sozinho ou precisa fechar?</h2>'
                     '<p>Os dois, e a regra cabe numa frase: <b>se o aviso tem um controle (✕, tecla ou texto de ação), ele fica até ser usado; se não tem, some sozinho em 4 s</b>, '
                     'e o tempo para enquanto o ponteiro ou o foco estão nele. Até 3 ao mesmo tempo, o mais novo embaixo. '
                     'A coluna “Hoje” vem da DESIGN_SPEC §3.7 e do Toast.vue e ToastHost.vue; a coluna “Proposta” é o que o desenho abaixo segue.</p>'
                     '<div class="scroll"><table class="t bt"><thead><tr>' + ''.join(f'<th>{h}</th>' for h in BEH_HEAD) + f'</tr></thead><tbody>{beh_rows}</tbody></table></div></section>')
    botoes = ('<section id="botoes"><h2>Os botões: quatro caminhos para o mesmo aviso</h2>'
              '<p>O mesmo erro com três respostas (tentar de novo, gravar sem microfone, agora não), desenhado de quatro jeitos, mais o de hoje. A altura de cada um é medida na página.</p>'
              f'<div class="desk opts">{button_options()}</div>'
              '<h3>Confirmação destrutiva: hoje e proposta</h3>'
              f'<div class="desk opts">{confirm_options()}</div></section>')
    contexto = (f'<section id="contexto"><h2>A direção A nas telas</h2><p>Os avisos da Jornada (05, 06, 11, 12, 15 e 16) refeitos com a direção A, '
                f'sobre as telas de hoje. Siga o tema no topo para ver o escuro.</p><div class="desk ctx">{ctx}</div></section>')

    demo = ('<section id="demo"><h2>Demonstração</h2><p>Dispare um aviso, aperte as teclas, segure DISCARD, use Tab, Espaço e esc. '
            'Os avisos leves somem sozinhos e o tempo para enquanto o ponteiro ou o foco estão neles.</p>'
            '<div class="desk demo"><div class="ctl">'
            '<div class="grp"><span>Onde</span><div class="seg" role="group" aria-label="Anfitrião"><button type="button" data-h="panel" aria-pressed="true">Painel</button>'
            '<button type="button" data-h="pill" aria-pressed="false">Pílula</button></div></div>'
            '<div class="grp"><span>Disparar</span><div class="trig">'
            + ''.join(f'<button type="button" data-show="{s}"><i class="lamp {SEV[s][0]} lit-now" aria-hidden="true"></i>{n}</button>' for s, n in LEVELS) +
            '</div></div>'
            '<label class="chk"><input type="checkbox" id="rm">Simular movimento reduzido</label>'
            '<div id="log" aria-live="polite"></div></div>'
            '<div class="stage" id="stage" data-host="panel"><div class="host"><div id="host-panel" class="fit" data-w="360">' + S.idle() + '</div>'
            '<div id="host-pill" hidden>' + S.pill() + '</div>'
            '<div class="region" id="region"></div></div></div></div>'
            '<span id="hold-hint" class="sr">Hold to discard</span></section>')

    estados = ('<section id="estados"><h2>Estados e tempos</h2><p>Um momento só: a placa assenta e a luz acende, como o pino que fecha no fim do curso. '
               'Nada brilha no hover; o ponteiro e o foco só seguram o tempo (o anel azul abaixo marca o foco).</p>'
               f'<div class="desk">{frames()}</div>'
               '<h3>Movimento reduzido</h3><p>Sem deslocamento: a placa só aparece e some em 120 ms linear, a luz acende junto e o erro não pisca. '
               'A barra de segurar continua, porque ela é informação (quanto falta), não enfeite.</p></section>')

    acess = ('<section id="acessibilidade"><h2>Acessibilidade</h2>'
             '<table class="t"><tbody>'
             '<tr><th>Papéis</th><td>Informação e tudo certo: <code>role="status"</code> (educado). Aviso e erro: <code>role="alert"</code>. '
             'Confirmação destrutiva: <code>role="alertdialog"</code> com nome, foco no ✕ (manter) e volta do foco ao fechar. Nenhum outro aviso rouba o foco.</td></tr>'
             '<tr><th>Nunca só a cor</th><td>Luz + pictograma + título; o erro pisca ao acender. A luz é <code>aria-hidden</code>: o título diz tudo.</td></tr>'
             '<tr><th>Tempo</th><td>Só some sozinho o que não tem controle: 4 s, parando com ponteiro ou foco (WCAG 2.2.1), como o Toast.vue já faz. Nenhum controle desaparece antes de ser alcançado.</td></tr>'
             '<tr><th>Teclado</th><td>Ordem do Tab: texto de ação, tecla, ✕ (o ✕ por último, embora fique no canto). Espaço e Enter apertam (e seguram DISCARD). esc fecha o aviso de cima que tem ✕ ou some sozinho, e mantém a gravação na confirmação; nunca fecha uma decisão sem ✕ nem um bloqueio.</td></tr>'
             '<tr><th>Alvo</th><td>Tecla de 28 px, ✕ de 28×28 e texto de ação com 28 px de altura: todos no mínimo da spec (28) e dentro dos 24 px do WCAG 2.5.8.</td></tr>'
             '</tbody></table>'
             f'<h3>Contraste medido</h3>{contrast_table()}</section>')

    spec = (f'<section id="spec"><h2>O que muda na spec se a direção A for escolhida</h2><table class="t"><tbody>{rows(SPEC)}</tbody></table>'
            f'<h3>Em aberto</h3><table class="t"><tbody>{rows(OPEN)}</tbody></table>'
            '<p class="muted" style="margin-top:24px">Fonte: <code>docs/design/revisao-telas/proposta_alertas.py</code>. “Hoje” sai de <code>screens.py</code>; '
            'as propostas usam só tokens de <code>tokens.json</code> e os sprites das teclas.</p></section>')

    css = render.CSS
    css = re.sub(r'@import url\("https://fonts\.googleapis\.com[^;]*;', '', css)
    tpl = json.dumps(demo_templates(), ensure_ascii=False)
    return ('<!doctype html><html lang="pt-BR" data-theme="light" data-mode="light"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1"><title>KEYREC · proposta de alertas</title>'
            f'<style>{render.tokens_css()}</style><style>{css}</style><style>{CSS}</style><style>{PAGE_CSS}</style></head>'
            f'<body><main class="wrap">{head}{verdict}{hoje}{direcoes}{comportamento}{botoes}{contexto}{demo}{estados}{acess}{spec}</main>'
            f'<script>{JS.replace("%TPL%", tpl)}</script></body></html>')


if __name__ == '__main__':
    out = HERE / 'proposta-alertas.html'
    out.write_text(build(), encoding='utf-8')
    print(out, f'{out.stat().st_size // 1024} KB')
    for a, b, r, m in contrast_rows():
        print(f'{a:40s} {r:5.2f} {"ok" if r >= m else "FALHA"}')
