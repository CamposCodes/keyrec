"""Proposta: chave de painel (alavanca de baquelite em moldura, lâmpada piloto em cima). Gera proposta-chave.html ao lado.

Uso: python docs/design/revisao-telas/proposta_chave.py
Proposta para o Gabriel escolher; nada aqui é decisão até entrar no DESIGN_SPEC e no MARCA.md.

Vem das referências de 2026-12-06: interruptores de alavanca moldada (verde ON, bege canelado, creme de baquelite)
e painéis com a lâmpada piloto acima da chave (placa branca com lente vermelha, aço escovado, Braun laranja).
Os sprites são renders path-traced do mesmo pipeline do pino (docs/design/keycaps/hw5.py, mesma câmera, luzes
e pós), 5 quadros por variante e tema, mais o quadro 4 com a lâmpada acesa (-4l), que entra por cima em fade.
"""
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
GEN = HERE.parent / 'design-system' / 'gerador-fluxos'
sys.path.insert(0, str(GEN))
sys.path.insert(0, str(GEN.parent / 'gerador-hardware'))
import render  # noqa: E402
import screens  # noqa: E402
import hwkit  # noqa: E402

HW = '../keycaps/hw'
PREFIX = 'chave'   # proposta_botao.py reusa esta página com os sprites botao-*

KINDS = {
    'baquelite': 'Baquelite',
    'cromo': 'Alavanca cromada',
    'duo': 'Duas cores',
}

CSS = r'''
:root{--ease-out-strong:cubic-bezier(0.23,1,0.32,1)}
.ch{--s:44px;position:relative;flex:none;display:inline-block;width:var(--s);height:var(--s);margin:-8px -10px;padding:0;border:0;
 background:transparent center / 100% 100% no-repeat;cursor:pointer;touch-action:none;-webkit-tap-highlight-color:transparent;border-radius:12px;vertical-align:middle;
 --f0:var(--f0w);--f1:var(--f1w);--f2:var(--f2w);--f3:var(--f3w);--f4:var(--f4w);--lit:var(--litw)}
[data-theme="dark"] .ch{--f0:var(--f0d);--f1:var(--f1d);--f2:var(--f2d);--f3:var(--f3d);--f4:var(--f4d);--lit:var(--litd)}
.ch.md{--s:64px;margin:-6px -12px}
.ch[data-f="0"]{background-image:var(--f0)}.ch[data-f="1"]{background-image:var(--f1)}.ch[data-f="2"]{background-image:var(--f2)}
.ch[data-f="3"]{background-image:var(--f3)}.ch[data-f="4"]{background-image:var(--f4)}
.ch:focus-visible{outline:2px solid var(--focus);outline-offset:-6px}
.ch:disabled{opacity:.4;cursor:default}
/* a lâmpada acesa é o quadro 4 renderizado com o filamento ligado: entra por cima quando a alavanca assenta */
.ch::after{content:"";position:absolute;inset:0;background:var(--lit) center / 100% 100% no-repeat;opacity:0;pointer-events:none;
 transition:opacity 80ms var(--ease-out-strong)}
.ch[data-f="4"]::after{opacity:1;transition-duration:140ms}
.ch:disabled::after,.ch.no-led::after{opacity:0}
@media (prefers-reduced-motion:reduce){.ch::after{transition:none}}
'''

# a mesma caminhada do PinSwitch: um quadro a cada 30 ms; teclado e movimento reduzido trocam na hora
JS = r'''
(function(){var STEP=30;var rm=matchMedia('(prefers-reduced-motion: reduce)');
document.querySelectorAll('.ch').forEach(function(k){var t=null;
 k.addEventListener('click',function(ev){if(k.disabled)return;var on=k.getAttribute('aria-checked')!=='true';k.setAttribute('aria-checked',on?'true':'false');
  var dest=on?4:0;clearTimeout(t);
  if(ev.detail===0||rm.matches){k.setAttribute('data-f',dest);return}
  (function walk(){var f=+k.getAttribute('data-f');if(f===dest)return;k.setAttribute('data-f',f+(dest>f?1:-1));t=setTimeout(walk,STEP)})();
 });
});})();
'''


def ch(kind, on, label='Switch', md=False, disabled=False, focus=False):
    vars_ = ';'.join(f'--f{n}{c}:url({HW}/{PREFIX}-{kind}-{c}-{n}.webp)' for c in 'wd' for n in range(5))
    vars_ += ''.join(f';--lit{c}:url({HW}/{PREFIX}-{kind}-{c}-4l.webp)' for c in 'wd')
    if focus:
        vars_ += ';outline:2px solid var(--focus);outline-offset:-6px'
    c = 'ch' + (' md' if md else '')
    return (f'<button type="button" class="{c}" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{label}" '
            f'data-f="{4 if on else 0}"{" disabled" if disabled else ""} style="{vars_}"></button>')


def preload():
    urls = [f'{HW}/{PREFIX}-{k}-{c}-{n}.webp' for k in KINDS for c in 'wd' for n in (*range(5), '4l')]
    return '<div aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">' + ''.join(
        f'<img src="{u}" alt="">' for u in urls) + '</div>'


PAGE_CSS = r'''
@font-face{font-family:Sora;src:url(../../../src/renderer/assets/fonts/sora-latin-wght-normal.woff2)}
@font-face{font-family:"DM Mono";src:url(../../../src/renderer/assets/fonts/dm-mono-latin-400-normal.woff2)}
html{background:#d9d8d5}body{margin:0;padding:40px 48px 64px;font-family:Sora,sans-serif;color:#1c1c1e;max-width:1180px}
h1{font:500 22px/28px Sora,sans-serif;margin:0 0 8px;letter-spacing:-.01em}
h2{font:500 16px/22px Sora,sans-serif;margin:48px 0 6px}
p.lede{font-size:14px;line-height:21px;color:#45454a;max-width:72ch;margin:0}
p.note{font-size:12.5px;line-height:19px;color:#45454a;max-width:74ch;margin:0 0 16px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.stage{border-radius:14px;padding:20px 22px;background:var(--surface-popup-solid);color:var(--text-primary);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.stage .cap{font:400 11px/14px "DM Mono",monospace;color:var(--text-secondary);letter-spacing:.04em;margin-bottom:12px}
table.spec{border-collapse:collapse}
table.spec th{font:400 11px/14px "DM Mono",monospace;color:var(--text-secondary);text-align:center;padding:0 18px 10px;font-weight:400}
table.spec td{text-align:center;padding:12px 18px;height:64px}
table.spec td.r{text-align:left;padding-left:0;font:400 11px/14px "DM Mono",monospace;color:var(--text-secondary)}
.zoom{display:flex;gap:90px;align-items:flex-end;justify-content:center;padding:10px 0 6px}
.zoom .z{display:block;zoom:3}
.zoom figure{margin:0;display:grid;justify-items:center;gap:10px}
.zoom figcaption{font:400 12px/16px "DM Mono",monospace;color:var(--text-secondary);letter-spacing:.04em}
.ctx{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;margin-top:16px}
.ctx .stage{padding:16px}
.lineup{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
.lineup .stage{display:grid;justify-items:center;gap:10px}
.lineup .row{display:flex;gap:34px;align-items:center;padding:8px 0}
.lineup .lbl{font:500 13px/18px Sora,sans-serif}
.lineup .today{opacity:.85}
.variant{margin-top:56px}.variant h2{margin:0 0 6px}
.rec{display:inline-block;font:400 10.5px/14px "DM Mono",monospace;letter-spacing:.04em;padding:2px 6px;border-radius:4px;background:#1c1c1e;color:#f2f2f0;margin-left:8px;vertical-align:2px}
table.t{border-collapse:collapse;font-size:12.5px;line-height:18px;width:100%;margin-top:12px}
table.t th,table.t td{text-align:left;vertical-align:top;padding:8px 12px 8px 0;border-top:1px solid rgba(0,0,0,.1)}
table.t th{font-weight:500;width:190px}
table.t code{font:400 11.5px "DM Mono",monospace}
'''

COLS = [('desligado', dict(on=False)), ('ligado', dict(on=True)), ('desativado', dict(on=True, disabled=True)),
        ('foco', dict(on=True, focus=True))]

TEXT = {
    'baquelite': 'Placa e alavanca no mesmo PBT das teclas, a alavanca com o brilho de peça moldada, como o interruptor '
                 'verde de ON, o bege e o creme das referências. É a mais fiel às referências e a mais discreta: a peça '
                 'é uma cor só, o estado se lê pela alavanca e pela lâmpada.',
    'cromo': 'Placa de PBT e alavanca de metal cromado, como a chave de bastão dos aparelhos antigos. O cromo pega a luz '
             'e chama o olho sem trazer cor nova, e conversa com o alumínio do knob e do pino. É a de mais acabamento.',
    'duo': 'A alavanca no PBT oposto ao da placa (escura na placa branca, branca na escura), como as teclas de duas '
           'cores do teclado. É a de mais contraste: a posição da alavanca se lê até no tamanho de 44 px, sem depender da lâmpada.',
}


def themed(theme, inner, cap):
    return f'<div class="stage" data-theme="{theme}"><div class="cap">{cap}</div>{inner}</div>'


def spec(kind):
    head = '<tr><th></th>' + ''.join(f'<th>{n}</th>' for n, _ in COLS) + '</tr>'
    rows = ''.join(f'<tr><td class="r">{lab}</td>' + ''.join(f'<td>{ch(kind, md=md, **kw)}</td>' for _, kw in COLS) + '</tr>'
                   for lab, md in (('sm · 44', False), ('md · 64', True)))
    return f'<table class="spec">{head}{rows}</table>'


def zoom(kind):
    return '<div class="zoom">' + ''.join(
        f'<figure><span class="z">{ch(kind, md=True, **kw)}</span><figcaption>{n}</figcaption></figure>' for n, kw in COLS[:2]) + '</div>'


def with_kind(kind, fn, *a, **kw):
    old = screens.toggle
    screens.toggle = lambda on=True, disabled=False, label='Switch', md=False: ch(kind, on, label, md=md, disabled=disabled)
    try:
        return fn(*a, **kw)
    finally:
        screens.toggle = old


def ctx(kind):
    wrap = lambda th, h, c: f'<div class="stage" data-theme="{th}"><div class="cap">{c}</div><div class="fx-ui">{h}</div></div>'
    return ('<div class="ctx">' + wrap('light', with_kind(kind, screens.idle, sys_on=False), '05 Idle · claro')
            + wrap('dark', with_kind(kind, screens.idle, sys_on=False), '05 Idle · escuro')
            + wrap('light', with_kind(kind, screens.sources), '07 Sources · claro')
            + wrap('dark', with_kind(kind, screens.sources), '07 Sources · escuro') + '</div>')


def lineup(theme):
    today = (f'<div class="stage today" data-theme="{theme}"><span class="lbl">Hoje · pino</span>'
             f'<div class="row">{hwkit.pin(False, "Switch", md=True, static=True)}{hwkit.pin(True, "Switch", md=True, static=True)}</div></div>')
    cells = ''.join(f'<div class="stage" data-theme="{theme}"><span class="lbl">{chr(65 + i)} · {name}</span>'
                    f'<div class="row">{ch(k, False, md=True)}{ch(k, True, md=True)}</div></div>' for i, (k, name) in enumerate(KINDS.items()))
    return f'<div class="lineup">{today}{cells}</div>'


COMMON = [
    ('De onde vem', 'Das referências: a alavanca moldada de baquelite que sai de uma moldura recortada (o interruptor verde de ON, o bege, o creme) '
                    'e a lâmpada piloto logo acima da chave (a placa branca com lente vermelha, a placa de aço, o painel laranja). '
                    'A placa tem o contorno e o PBT das teclas, então a peça é antiga no corpo e do sistema no material.'),
    ('Render', 'Path-traced no mesmo pipeline do pino e dos knobs (<code>keycaps/hw5.py</code>: mesma câmera, luzes e pós). '
               'Nada é desenhado por cima em CSS. 5 quadros por variante e tema, mais o quadro 4 com a lâmpada acesa.'),
    ('Lâmpada piloto', 'Aro de baquelite preta e cúpula de vidro verde sobre um copo. Apagada: verde-garrafa escuro, o vidro ainda pega reflexo. '
                       'Acesa: o filamento no verde <code>--keycap-led</code>, visto através do vidro, com halo. Fica no corpo da peça, '
                       'acima da alavanca, como nas referências, em vez do canto de cima à direita.'),
    ('Cor', 'Nenhuma cor nova: PBT branco e escuro das teclas, cromo do sistema e o verde do LED como ligado. '
            'Laranja continua sendo tecla de ação e vermelho continua sendo REC.'),
    ('Movimento', 'O mesmo do pino: a alavanca anda os 5 quadros, um a cada 30 ms (de -24° a +24°, para cima liga). '
                  'A lâmpada acende quando a alavanca assenta no quadro 4, em 140 ms, e apaga assim que ela sai, em 80 ms. '
                  'Teclado e movimento reduzido trocam na hora.'),
    ('Estado sem depender de cor', 'A alavanca para cima ou para baixo, a lâmpada acesa ou apagada e <code>role="switch"</code> com '
                                   '<code>aria-checked</code>. Desativado: opacidade .4 e lâmpada apagada.'),
    ('Tamanho e API', 'Os mesmos 44 e 64 px do pino, com as mesmas margens negativas, e a mesma API (<code>v-model</code>, <code>label</code>, '
                      '<code>size</code>, <code>disabled</code>). As telas não mudam de layout.'),
    ('Contraste medido', 'Nos sprites, a lente acesa contra o aro preto: 8,7:1 no claro e 12,8:1 no escuro. Acesa contra apagada: 10:1. '
                         'O aro era cromado e caía para 1,7:1 no claro (lente clara entre aro e placa claros); por isso virou baquelite preta.'),
    ('Em aberto', 'A prop <code>led</code>: com a lâmpada no corpo, <code>led=false</code> deixa a lâmpada sempre apagada (ou pede um sprite sem lâmpada). '
                  'Na baquelite escura, a alavanca escura na placa escura se lê pouco a 44 px: ali o estado fica com a lâmpada.'),
]


TITLE = 'Chave de painel'
LEDE = ('Uma alavanca de baquelite saindo de uma moldura recortada, numa placa com o contorno e o PBT das teclas, '
        'e uma lâmpada piloto de vidro logo acima, que acende no verde do LED. O corpo vem das referências; o material, a luz e o '
        'movimento são os do sistema. Clique nas chaves: a alavanca anda os quadros e a lâmpada acende quando ela assenta.')
COMMON_H2 = 'Comum às três'


def build():
    rows = lambda items: ''.join(f'<tr><th>{a}</th><td>{b}</td></tr>' for a, b in items)
    html = (f'<h1>{TITLE}</h1><p class="lede">{LEDE}</p>'
            '<h2>As três, ao lado do pino de hoje</h2>' + lineup('light') + '<div style="height:16px"></div>' + lineup('dark'))
    for i, (k, name) in enumerate(KINDS.items()):
        tag = '<span class="rec">recomendada</span>' if k == 'cromo' else ''
        html += (f'<section class="variant"><h2>{chr(65 + i)} · {name}{tag}</h2><p class="note">{TEXT[k]}</p>'
                 f'<div class="pair">{themed("light", spec(k), "estados · claro")}{themed("dark", spec(k), "estados · escuro")}</div>'
                 f'<div class="pair" style="margin-top:16px">{themed("light", zoom(k), "ampliado 3× · claro")}{themed("dark", zoom(k), "ampliado 3× · escuro")}</div>'
                 f'{ctx(k)}</section>')
    html += f'<h2>{COMMON_H2}</h2><table class="t">{rows(COMMON)}</table>'
    return ('<!doctype html><html lang="pt-BR" data-theme="light"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width, initial-scale=1"><title>KEYREC · {TITLE}</title>'
            f'<style>{render.tokens_css()}</style><style>{render.CSS}</style><style>{CSS}</style><style>{PAGE_CSS}</style>'
            f'</head><body>{preload()}{html}<script>{JS}</script></body></html>')


if __name__ == '__main__':
    out = HERE / 'proposta-chave.html'
    out.write_text(build(), encoding='utf-8')
    print(out, f'{out.stat().st_size // 1024} KB')
