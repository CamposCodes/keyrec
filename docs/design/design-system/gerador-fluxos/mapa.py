"""The overview map: real screens as thumbnails (CSS zoom), connected with labelled arrows.

Geometry is fixed (the card is 700px wide), so nodes and SVG arrows share one coordinate space.
"""
from kit import UNDO, head, sources as src_line
from screens import (IDLE_H, SRC_H, DONE_H, PERM_H, countdown, done, idle, menu, permissions, pill, processing, region, settings, sources, tray_svg)

W = 660          # diagram width
COL = (0, 245, 490)
NW = 170         # node width
Z = NW / 360     # panel thumbnail zoom
LABEL = 20       # node label height + gap


def node(x, y, label, screen, zoom, h, extra=''):
    return (f'<div class="fx-node{extra}" style="left:{x}px;top:{y}px;width:{NW}px"><span>{label}</span>'
            f'<div class="fx-mini" inert style="width:{NW}px;height:{h:.0f}px"><div style="zoom:{zoom:.4f}">{screen}</div></div></div>')


def ndnode(x, y, label, text, h):
    return (f'<div class="fx-node" style="left:{x}px;top:{y}px;width:{NW}px"><span>{label}</span>'
            f'<div class="fx-ndn" style="height:{h}px"><b>Não desenhado</b>{text}</div></div>')


def edge(d, dashed=False):
    dash = ' stroke-dasharray="4 4"' if dashed else ''
    return f'<path d="{d}" fill="none" stroke="var(--fx-line)" stroke-width="1.5"{dash} marker-end="url(#fx-ah)"/>'


def label(x, y, text, align='left', w=None):
    tr = {'left': '', 'center': 'transform:translateX(-50%);', 'right': 'transform:translateX(-100%);'}[align]
    ws = f'width:{w}px;white-space:normal;' if w else ''
    return f'<span class="fx-el" style="left:{x}px;top:{y}px;{tr}{ws}">{text}</span>'


def chip(x, y, text, back=True):
    icon = UNDO if back else ''
    return f'<span class="fx-back fx-abs" style="left:{x}px;top:{y}px">{icon}{text}</span>'


def entry_bar():
    return ('<div class="fx-bar" style="width:170px;justify-content:flex-end">'
            f'<span style="display:flex;align-items:center;height:20px;padding:0 4px;border-radius:5px;box-shadow:0 0 0 2px var(--fx-mark)">{tray_svg()}</span>'
            '<span>19:46</span></div>')


def flow_mapa():
    b = head('Mapa de fluxo', 'Como as telas do KEYREC se ligam',
             'Visão geral dos sete processos. As miniaturas são as telas reais; os cartões Fluxo 1 a 7 mostram cada passo em tamanho real.')
    b += ('<div class="fx-legend">'
          '<span><i class="fx-lg-mark"><u>1</u></i>onde clicar (nos fluxos)</span>'
          '<span><svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true"><path d="M0 5H22M17 1l6 4-6 4" fill="none" stroke="var(--fx-line)" stroke-width="1.5"/></svg>leva a</span>'
          f'<span class="fx-back">{UNDO}volta para</span>'
          '<span><i class="fx-lg-nd"></i>não desenhado</span></div>')

    n = []
    # spine: entry -> permissions -> idle -> countdown -> recording -> processing -> done
    n.append(f'<div class="fx-node" style="left:{COL[1]}px;top:0;width:{NW}px"><span>Ícone na bandeja ou ⌘⇧K</span>{entry_bar()}</div>')
    n.append(node(COL[1], 84, '09 · Permissões (1ª vez)', permissions(), Z, PERM_H * Z))
    n.append(ndnode(COL[0], 84, '1ª vez · Windows/Linux', 'Escolha do modelo, com “base” recomendado', 90))
    n.append(node(COL[1], 354, '01 · Idle (tela inicial)', idle(), Z, IDLE_H * Z))
    n.append(node(COL[0], 354, '02 · Fontes', sources(), Z, SRC_H * Z))
    n.append(node(COL[2], 354, '08 · Settings', settings(medium='get'), Z, 520 * Z))
    n.append(node(COL[0], 602, '02b · Região (tela cheia)', region(), NW / 576, 300 * NW / 576))
    n.append(node(COL[1], 562, '03 · Contagem', countdown(), Z, 220 * Z))
    n.append(node(COL[1], 750, '04 · Gravando (pílula)', pill(), NW / 280, 48 * NW / 280))
    n.append(node(COL[2], 750, '05 · Pausado', pill(paused=True), NW / 280, 48 * NW / 280))
    n.append(node(COL[0], 750, 'Menu ⋯ da pílula', menu(), 0.85, 133))   # menu ⋯ de 224 px com Keep controls open (2026-12-06)
    n.append(node(COL[1], 912, '06 · Transcrevendo', processing(), Z, 200 * Z))
    n.append(node(COL[1], 1092, '07 · Concluído', done(), Z, DONE_H * Z))

    e = []
    l = []
    # entry
    e.append(edge('M330 48V80'))
    l.append(label(338, 52, '1ª vez no macOS'))
    e.append(edge('M245 34H85V80'))
    l.append(label(92, 38, '1ª vez Win/Linux'))
    e.append(edge('M415 34H462V338H392V370'))
    l.append(label(468, 170, 'já configurado: abre direto no Idle', w=110))
    e.append(edge('M330 312V351'))
    l.append(label(338, 322, 'Continue'))
    e.append(edge('M85 194V334H268V351', dashed=True))
    l.append(label(92, 314, 'depois'))
    # idle <-> sources / settings
    e.append(edge('M245 402H173'))
    l.append(label(208, 386, 'fonte ▾', 'center'))
    e.append(edge('M170 442H242'))
    l.append(label(208, 448, 'Done/Back', 'center'))
    e.append(edge('M415 402H487'))
    l.append(label(452, 386, 'ajustes', 'center'))
    e.append(edge('M490 442H418'))
    l.append(label(452, 448, 'Back', 'center'))
    # sources <-> region
    e.append(edge('M60 563V600'))
    l.append(label(66, 576, 'REGION'))
    e.append(edge('M122 600V565'))
    l.append(label(128, 576, 'Esc'))
    e.append(edge('M170 662H214V504H262V480'))
    l.append(label(176, 646, 'Enter'))
    # idle <-> countdown -> recording
    e.append(edge('M310 478V560'))
    l.append(label(304, 520, 'REC · ⌘⇧R', 'right'))
    e.append(edge('M358 562V480'))
    l.append(label(364, 520, 'Esc'))
    e.append(edge('M330 686V748'))
    l.append(label(338, 710, '3 · 2 · 1'))
    # recording <-> paused / menu
    e.append(edge('M415 778H487'))
    l.append(label(452, 762, 'II · ⌘⇧P', 'center'))
    e.append(edge('M490 796H418'))
    l.append(label(452, 802, '▶', 'center'))
    e.append(edge('M245 786H173'))
    l.append(label(208, 768, '⋯', 'center'))
    # stop
    e.append(edge('M330 805V910'))
    l.append(label(338, 850, '■ · ⌘⇧R'))
    e.append(edge('M575 805V964H418'))
    l.append(label(582, 872, '■'))
    e.append(edge('M330 1028V1090'))
    l.append(label(338, 1050, 'pronto (100%)'))
    # returns, as chips
    e.append(edge('M245 964H178'))
    n.append(chip(40, 953, 'CANCEL: 01'))
    e.append(edge('M245 1138H178'))
    n.append(chip(18, 1127, 'NEW REC: 01'))
    e.append(edge('M245 1186H178'))
    n.append(chip(18, 1175, 'ajustes: 08 e Back', back=False))
    e.append(edge('M245 1234H178'))
    n.append(chip(0, 1223, 'exportar, copiar, vídeo', back=False))
    n.append(chip(0, 885, 'mudo, marcador: 04'))
    n.append(chip(0, 913, 'Discard: 01'))
    n.append(chip(COL[2], 636, 'menu do ícone › Settings', back=False))
    e.append(edge('M415 1138H487'))
    n.append(chip(COL[2], 1127, '✕ esconde o pop-up', back=False))

    height = 1330
    svg = (f'<svg class="fx-edges" width="{W}" height="{height}" viewBox="0 0 {W} {height}" aria-hidden="true">'
           '<defs><marker id="fx-ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">'
           '<path d="M0 0L10 5L0 10z" fill="var(--fx-line)"/></marker></defs>' + ''.join(e) + '</svg>')
    desc = ('Diagrama: o ícone na bandeja abre as permissões na primeira vez, ou direto o 01 Idle. Do Idle saem 02 Fontes e '
            '08 Settings; REC leva a 03 Contagem, 04 Gravando (que alterna com 05 Pausado), 06 Transcrevendo e 07 Concluído.')
    b += f'<div class="fx-map" role="img" aria-label="{desc}" style="height:{height}px">{svg}{"".join(n)}{"".join(l)}</div>'

    index = [
        ('Fluxo 1', 'Abrir o app', 'bandeja, atalho, qual tela abre, mostrar e esconder'),
        ('Fluxo 2', 'Primeira execução', 'permissões no macOS; Windows e Linux'),
        ('Fluxo 3', 'Configuração (2 partes)', 'modelo, idioma, atalhos, saída, opções gerais'),
        ('Fluxo 4', 'Fonte de captura', 'tela, janela, região, microfone, áudio do sistema'),
        ('Fluxo 5', 'Gravação', 'contagem, pílula, pausa, marcador, mudo, descartar, parar'),
        ('Fluxo 6', 'Transcrição e conclusão', 'progresso, busca, exportar, copiar, abrir, nova gravação'),
        ('Fluxo 7', 'Erros e exceções', 'o que está desenhado e a lista do que não está'),
    ]
    rows = ''.join(f'<li><b>{a}</b><span><strong>{t}</strong>{d}</span></li>' for a, t, d in index)
    keys = [('⌘⇧R', 'iniciar ou parar a gravação'), ('⌘⇧P', 'pausar ou retomar'), ('⌘⇧M', 'marcador'),
            ('⌘⇧K', 'mostrar ou esconder o pop-up'), ('Esc', 'cancela a contagem ou a região (não é global)')]
    klist = ''.join(f'<li><span class="fx-k">{k}</span>{v}</li>' for k, v in keys)
    b += ('<div class="fx-cols"><section><h3>Os sete fluxos</h3><ul class="fx-index">' + rows + '</ul></section>'
          '<section><h3>Atalhos globais</h3><ul class="fx-keys">' + klist + '</ul>'
          '<p>No Windows e no Linux, <span class="fx-k">Ctrl</span> no lugar de <span class="fx-k">⌘</span>.</p>'
          '<h3 style="margin-top:14px">Menu do ícone (botão direito)</h3>'
          '<p>Start/Stop, Pause, Open last transcript, Settings, Quit. Visual não desenhado.</p></section></div>')
    b += src_line('DESIGN_SPEC §4 e §5 · protótipo, modo Live · planos 02 a 04.')

    css = (
        '.fx-legend{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;margin:-6px 0 22px;font-size:11.5px;color:var(--fx-ink2)}'
        '.fx-legend>span{display:inline-flex;align-items:center;gap:8px}'
        '.fx-lg-mark{position:relative;display:inline-block;width:22px;height:14px;border:2px solid var(--fx-mark);border-radius:5px;margin-right:4px}'
        '.fx-lg-mark u{position:absolute;top:-8px;right:-9px;width:14px;height:14px;border-radius:50%;background:var(--fx-mark);color:var(--fx-on-mark);font:600 9px/14px var(--font-ui);text-align:center;text-decoration:none}'
        '.fx-lg-nd{display:inline-block;width:22px;height:14px;border:1.5px dashed var(--fx-line);border-radius:5px}'
        f'.fx-map{{position:relative;width:{W}px}}'
        '.fx-edges{position:absolute;left:0;top:0;overflow:visible}'
        '.fx-node{position:absolute;display:flex;flex-direction:column;gap:6px}'
        '.fx-node>span{font:600 11px/14px var(--font-ui);color:var(--text-primary);white-space:nowrap}'
        '.fx-mini{position:relative}.fx-mini>div{position:absolute;left:0;top:0}'
        '.fx-ndn{box-sizing:border-box;padding:10px 12px;border:1.5px dashed var(--fx-line);border-radius:10px;font-size:11.5px;line-height:16px;color:var(--fx-ink2)}'
        '.fx-ndn b{display:block;margin-bottom:4px;font:600 10px/14px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--fx-mark)}'
        '.fx-el{position:absolute;font:500 10.5px/14px var(--font-ui);color:var(--text-primary);white-space:nowrap}'
        '.fx-abs{position:absolute;background:var(--bg-canvas)}'
        '.fx-cols{display:grid;grid-template-columns:1.25fr 1fr;gap:28px;margin-top:28px;padding-top:22px;border-top:1px solid var(--fx-edge)}'
        '.fx-cols h3{font:500 10px/12px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--fx-ink2);margin-bottom:10px!important}'
        '.fx-cols ul{list-style:none;padding:0;display:flex;flex-direction:column;gap:8px}'
        '.fx-index li{display:grid;grid-template-columns:56px 1fr;gap:8px}.fx-index li>b{font-weight:600}'
        '.fx-index strong{display:block;font-weight:600}.fx-index span{color:var(--fx-ink2)}.fx-index strong{color:var(--text-primary)}'
        '.fx-keys li{display:flex;gap:10px;align-items:center;color:var(--fx-ink2)}.fx-keys .fx-k{min-width:40px;text-align:center}'
        '.fx-cols p{margin-top:8px;color:var(--fx-ink2);font-size:11.5px;line-height:16px}')
    return b, css
