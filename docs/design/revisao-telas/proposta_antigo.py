"""Proposta: liga/desliga de painel antigo, sofisticado. Gera proposta-antigo.html ao lado.

Uso: python docs/design/revisao-telas/proposta_antigo.py
Proposta para o Gabriel escolher; nada aqui é decisão até entrar no DESIGN_SPEC e no MARCA.md.

As três alavancas já existem no sistema: são renders path-traced do mesmo pipeline do pino
(docs/design/keycaps/hw.py), com 5 quadros cada (lever-bola, lever-preto, lever-cilindro). A proposta
junta cada uma a uma lâmpada-joia de painel antigo: aro cromado e lente de vidro facetado, verde-garrafa
apagada e verde --keycap-led acesa, no canto de cima à direita (onde a luz do pino foi decidida).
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

# lx/ly: posição da joia na caixa do sprite (fração), longe da alavanca nos dois extremos do curso
KINDS = {
    'bola': dict(name='Alavanca de bola cromada', lx=.70, ly=.22),
    'preto': dict(name='Ponta de baquelite', lx=.78, ly=.10),
    'cilindro': dict(name='Alavanca em fenda', lx=.67, ly=.17),
}

CSS = r'''
:root{--keycap-led:var(--meter-low);--ease-out-strong:cubic-bezier(0.23,1,0.32,1);--duration-instant:80ms}
.tg{--s:44px;--j:8px;--lens:1.5px;position:relative;flex:none;display:inline-block;width:var(--s);height:var(--s);margin:-8px -10px;padding:0;border:0;
 background:transparent center / 100% 100% no-repeat;cursor:pointer;touch-action:none;-webkit-tap-highlight-color:transparent;border-radius:12px;vertical-align:middle}
.tg.md{--s:64px;--j:11px;--lens:2px;margin:-6px -12px}
.tg[data-f="0"]{background-image:var(--f0)}.tg[data-f="1"]{background-image:var(--f1)}.tg[data-f="2"]{background-image:var(--f2)}
.tg[data-f="3"]{background-image:var(--f3)}.tg[data-f="4"]{background-image:var(--f4)}
.tg:focus-visible{outline:2px solid var(--focus);outline-offset:-6px}
.tg:disabled{opacity:.4;cursor:default}
/* a lâmpada-joia: aro cromado torneado e lente de vidro facetado */
.tg>i{position:absolute;left:var(--lx);top:var(--ly);width:var(--j);height:var(--j);border-radius:50%;pointer-events:none;
 background:radial-gradient(circle at 34% 28%,#ffffff 0 8%,#d9dbde 22%,#9a9ca1 48%,#5d6065 72%,#2e3034 100%);
 box-shadow:0 1px 1px rgba(0,0,0,.45),0 0 0 .5px rgba(0,0,0,.35)}
.tg>i::before,.tg>i::after{content:"";position:absolute;inset:var(--lens);border-radius:50%;transition:opacity var(--duration-instant) var(--ease-out-strong)}
/* apagada: verde-garrafa, as facetas ainda pegam luz (a lâmpada se vê, só não brilha) */
.tg>i::after{background:radial-gradient(circle at 36% 30%,rgba(255,255,255,.75) 0 10%,rgba(255,255,255,0) 26%),
 conic-gradient(from 20deg,#22311b,#3d5531,#1c2816,#33482a,#1f2d18,#41593a,#22311b);box-shadow:inset 0 0 0 .5px rgba(0,0,0,.6)}
/* acesa: o verde do LED, facetado, com halo */
.tg>i::before{opacity:0;background:radial-gradient(circle at 36% 30%,#ffffff 0 12%,rgba(255,255,255,0) 30%),
 conic-gradient(from 20deg,#a6e86a,#d8ffb0,#86cf49,#c1f58e,#93d957,#e2ffc4,#a6e86a);
 box-shadow:0 0 4px 1px color-mix(in srgb,var(--keycap-led) 85%,transparent),0 0 10px 2px color-mix(in srgb,var(--keycap-led) 45%,transparent);z-index:1}
/* acende quando a alavanca assenta (quadro 4), apaga assim que sai */
.tg[data-f="4"]>i::before{opacity:1;transition-duration:var(--duration-fast)}
.tg:disabled>i::before,.tg.no-led>i::before{opacity:0}
@media (prefers-reduced-motion:reduce){.tg>i::before{transition:none}}
@media (forced-colors:active){.tg>i{background:CanvasText}.tg>i::after{background:Canvas}.tg[data-f="4"]>i::before{background:Highlight;box-shadow:none}}
'''

# a mesma caminhada do PinSwitch: um quadro a cada 30 ms; teclado e movimento reduzido trocam na hora
JS = r'''
(function(){var STEP=30;var rm=matchMedia('(prefers-reduced-motion: reduce)');
document.querySelectorAll('.tg').forEach(function(k){var t=null;
 k.addEventListener('click',function(ev){if(k.disabled)return;var on=k.getAttribute('aria-checked')!=='true';k.setAttribute('aria-checked',on?'true':'false');
  var dest=on?4:0;clearTimeout(t);
  if(ev.detail===0||rm.matches){k.setAttribute('data-f',dest);return}
  (function walk(){var f=+k.getAttribute('data-f');if(f===dest)return;k.setAttribute('data-f',f+(dest>f?1:-1));t=setTimeout(walk,STEP)})();
 });
});})();
'''


def tg(kind, on, label='Switch', md=False, disabled=False, focus=False):
    k = KINDS[kind]
    frames = ';'.join(f'--f{n}:url({HW}/lever-{kind}-{n}.webp)' for n in range(5))
    style = f'{frames};--lx:calc({k["lx"]} * var(--s));--ly:calc({k["ly"]} * var(--s))'
    if focus:
        style += ';outline:2px solid var(--focus);outline-offset:-6px'
    c = 'tg' + (' md' if md else '')
    return (f'<button type="button" class="{c}" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{label}" '
            f'data-f="{4 if on else 0}"{" disabled" if disabled else ""} style="{style}"><i></i></button>')


PAGE_CSS = r'''
@font-face{font-family:Sora;src:url(../../../src/renderer/assets/fonts/sora-latin-wght-normal.woff2)}
@font-face{font-family:"DM Mono";src:url(../../../src/renderer/assets/fonts/dm-mono-latin-400-normal.woff2)}
html{background:#d9d8d5}body{margin:0;padding:40px 48px 64px;font-family:Sora,sans-serif;color:#1c1c1e;max-width:1180px}
h1{font:500 22px/28px Sora,sans-serif;margin:0 0 8px;letter-spacing:-.01em}
h2{font:500 16px/22px Sora,sans-serif;margin:48px 0 6px}
p.lede{font-size:14px;line-height:21px;color:#45454a;max-width:70ch;margin:0}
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
.lineup{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.lineup .stage{display:grid;justify-items:center;gap:10px}
.lineup .row{display:flex;gap:34px;align-items:center;padding:8px 0}
.lineup .lbl{font:500 13px/18px Sora,sans-serif}
.variant{margin-top:56px}.variant h2{margin:0 0 6px}
table.t{border-collapse:collapse;font-size:12.5px;line-height:18px;width:100%;margin-top:12px}
table.t th,table.t td{text-align:left;vertical-align:top;padding:8px 12px 8px 0;border-top:1px solid rgba(0,0,0,.1)}
table.t th{font-weight:500;width:190px}
table.t code{font:400 11.5px "DM Mono",monospace}
'''

COLS = [('desligado', dict(on=False)), ('ligado', dict(on=True)), ('desativado', dict(on=True, disabled=True)),
        ('foco', dict(on=True, focus=True))]

TEXT = {
    'bola': 'A alavanca de bola cromada sobre porca serrilhada, de painel de aparelho de medição e de rádio antigo. '
            'É a mais clássica e a mais leve na linha: o metal conversa com o knob de alumínio do sistema.',
    'preto': 'Ponta de baquelite preta, haste cromada e arruela dentada, como em gravador de rolo e mesa de estúdio. '
             'É a mais sofisticada e a de mais presença: o preto dá peso, o cromo dá o acabamento.',
    'cilindro': 'A alavanca de alumínio em fenda, parente direta do pino de hoje, com a joia no lugar do LED. '
                'É a troca mais conservadora: muda a luz, não a peça.',
}


def themed(theme, inner, cap):
    return f'<div class="stage" data-theme="{theme}"><div class="cap">{cap}</div>{inner}</div>'


def spec(kind):
    head = '<tr><th></th>' + ''.join(f'<th>{n}</th>' for n, _ in COLS) + '</tr>'
    rows = ''.join(f'<tr><td class="r">{lab}</td>' + ''.join(f'<td>{tg(kind, md=md, **kw)}</td>' for _, kw in COLS) + '</tr>'
                   for lab, md in (('sm · 44', False), ('md · 64', True)))
    return f'<table class="spec">{head}{rows}</table>'


def zoom(kind):
    return '<div class="zoom">' + ''.join(
        f'<figure><span class="z">{tg(kind, md=True, **kw)}</span><figcaption>{n}</figcaption></figure>' for n, kw in COLS[:2]) + '</div>'


def with_kind(kind, fn, *a, **kw):
    old = screens.toggle
    screens.toggle = lambda on=True, disabled=False, label='Switch', md=False: tg(kind, on, label, md=md, disabled=disabled)
    try:
        return fn(*a, **kw)
    finally:
        screens.toggle = old


def ctx(kind):
    wrap = lambda th, h, c: f'<div class="stage" data-theme="{th}"><div class="cap">{c}</div><div class="fx-ui">{h}</div></div>'
    return ('<div class="ctx">' + wrap('light', with_kind(kind, screens.idle, sys_on=False), '05 Idle · claro')
            + wrap('dark', with_kind(kind, screens.idle, sys_on=False), '05 Idle · escuro')
            + wrap('light', with_kind(kind, screens.sources), '07 Sources · md') + '</div>')


def lineup(theme):
    cells = ''.join(f'<div class="stage" data-theme="{theme}"><span class="lbl">{chr(65 + i)} · {KINDS[k]["name"]}</span>'
                    f'<div class="row">{tg(k, False, md=True)}{tg(k, True, md=True)}</div></div>' for i, k in enumerate(KINDS))
    return f'<div class="lineup">{cells}</div>'


COMMON = [
    ('De onde vem', 'As três alavancas são renders do mesmo pipeline path-traced do pino e dos knobs (<code>keycaps/hw.py</code>), já com os 5 quadros do curso. Nada foi desenhado por cima: é o hardware do sistema.'),
    ('Lâmpada-joia', 'Aro cromado torneado e lente de vidro facetado, no canto de cima à direita, onde a luz do pino foi decidida. Apagada: verde-garrafa, as facetas ainda pegam luz. Acesa: o verde <code>--keycap-led</code>, facetado, com halo.'),
    ('Movimento', 'O mesmo do pino: a alavanca anda os 5 quadros, um a cada 30 ms (120 ms no total). A joia acende quando a alavanca assenta no quadro 4, em 140 ms, e apaga assim que ela sai, em 80 ms. Teclado e movimento reduzido trocam na hora.'),
    ('Estado sem depender de cor', 'A alavanca para cima ou para baixo, a joia acesa ou apagada e <code>role="switch"</code> com <code>aria-checked</code>. Desativado: opacidade .4 e joia apagada.'),
    ('Tamanho e API', 'Os mesmos 44 e 64 px do pino, com as mesmas margens negativas, e a mesma API (<code>v-model</code>, <code>label</code>, <code>size</code>, <code>disabled</code>, <code>led</code>). Trocar de alavanca é trocar o sprite.'),
]


def build():
    rows = lambda items: ''.join(f'<tr><th>{a}</th><td>{b}</td></tr>' for a, b in items)
    html = ('<h1>Liga/desliga de painel antigo</h1>'
            '<p class="lede">Alavancas de aparelho antigo, em metal torneado e baquelite, com uma lâmpada-joia de vidro facetado ao lado. '
            'As alavancas já existem no sistema, renderizadas no mesmo pipeline do pino: a proposta escolhe a peça e acrescenta a joia. '
            'Clique nas chaves: elas andam os quadros como o pino de hoje.</p>'
            '<h2>As três</h2>' + lineup('light') + '<div style="height:16px"></div>' + lineup('dark'))
    for i, k in enumerate(KINDS):
        html += (f'<section class="variant"><h2>{chr(65 + i)} · {KINDS[k]["name"]}</h2><p class="note">{TEXT[k]}</p>'
                 f'<div class="pair">{themed("light", spec(k), "estados · claro")}{themed("dark", spec(k), "estados · escuro")}</div>'
                 f'<div class="pair" style="margin-top:16px">{themed("light", zoom(k), "ampliado 3× · claro")}{themed("dark", zoom(k), "ampliado 3× · escuro")}</div>'
                 f'{ctx(k)}</section>')
    html += f'<h2>Comum às três</h2><table class="t">{rows(COMMON)}</table>'
    return ('<!doctype html><html lang="pt-BR" data-theme="light"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1"><title>KEYREC · Liga/desliga de painel antigo</title>'
            f'<style>{render.tokens_css()}</style><style>{render.CSS}</style><style>{CSS}</style><style>{PAGE_CSS}</style>'
            f'</head><body>{html}<script>{JS}</script></body></html>')


if __name__ == '__main__':
    out = HERE / 'proposta-antigo.html'
    out.write_text(build(), encoding='utf-8')
    print(out, f'{out.stat().st_size // 1024} KB')
