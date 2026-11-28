"""One-off: fixes found in the first visual review."""
import pathlib
import re

HERE = pathlib.Path(__file__).resolve().parent


def edit(path, pairs):
    p = HERE / path
    s = p.read_text(encoding='utf-8')
    for a, b, *n in pairs:
        want = n[0] if n else 1
        assert s.count(a) == want, (path, a[:90], s.count(a), want)
        s = s.replace(a, b)
    p.write_text(s, encoding='utf-8', newline='\n')


edit('kit.py', [
    (".fx-src{margin-top:22px;", ".fx .fx-src{margin-top:22px;"),
    (".fx-nd.full{width:100%}", ".fx-nd.full{width:100%}\n.fx-inl{display:inline-block;width:13px;height:13px;vertical-align:-2px}"),
])

edit('screens.py', [
    # Back: badge above, so it does not cover the panel title
    ("back = hit(h, 'back', back, r=6, g=3, pos='r')", "back = hit(h, 'back', back, r=6, g=3, pos='t')", 2),
    # cancel-download: badge outside the row, not over the percentage
    ("cancel = hit(h, 'cancel_' + name, iconbtn('x', 'Cancel download'), r=7, g=0, pos='l')",
     "cancel = hit(h, 'cancel_' + name, iconbtn('x', 'Cancel download'), r=7, g=0, pos='r')"),
    # thumbnails: badge below; wider ring only around the selected one (it already has a blue outline)
    ("box = hit(h, f'thumb{i}', box, r=9, g=6)", "box = hit(h, f'thumb{i}', box, r=9, g=6 if i == sel else 3, pos='br')"),
    # audio toggles in Sources: badge to the right, off the meter
    ("tg = hit(h, key, toggle(on), r=999, g=3, pos='l')", "tg = hit(h, key, toggle(on), r=999, g=3, pos='r')"),
    # Done: keep badges off the EXPORT label and the caps
    ("exports = hit(h, 'export', f'<span style=\"display:flex;gap:8px\">{exports}</span>', r=12, g=4, pos='tl')",
     "exports = hit(h, 'export', f'<span style=\"display:flex;gap:8px\">{exports}</span>', r=12, g=4, pos='l')"),
    ("openv = hit(h, 'open', f'<span style=\"{link}\">{ic(\"play\")}Open video</span>', r=6, g=3, pos='tl')",
     "openv = hit(h, 'open', f'<span style=\"{link}\">{ic(\"play\")}Open video</span>', r=6, g=3, pos='l')"),
    ("folder = hit(h, 'folder', f'<span style=\"{link}\">{ic(\"folder\")}Show in folder</span>', r=6, g=3)",
     "folder = hit(h, 'folder', f'<span style=\"{link}\">{ic(\"folder\")}Show in folder</span>', r=6, g=3, pos='r')"),
    # toast action link
    ("act = ' · ' + hit(h, 'action', f'<a>{action}</a>', r=6, g=3)", "act = ' · ' + hit(h, 'action', f'<a>{action}</a>', r=6, g=3, pos='r')"),
    # settings: fade the cut edge of the scrolled area, like the prototype
    ("""    if view == 'top':
        pos, thumb_top = 'top:0', 4
    else:
        pos, thumb_top = 'bottom:0', 436 - 4 - 280""",
     """    if view == 'top':
        pos, thumb_top, fade = 'top:0', 4, '180deg'
    else:
        pos, thumb_top, fade = 'bottom:0', 436 - 4 - 280, '0deg'
    mask = f'linear-gradient({fade},#000 calc(100% - 28px),transparent)'"""),
    ("""f'<div class="fx-clip-ok" style="position:relative;height:{viewport}px;margin:0 -16px;overflow:hidden">'
            f'<div style="position:absolute;left:0;right:0;{pos};display:flex;flex-direction:column;gap:12px;padding:0 16px">{content}</div>'""",
     """f'<div class="fx-clip-ok" style="position:relative;height:{viewport}px;margin:0 -16px;overflow:hidden">'
            f'<div style="position:absolute;inset:0;overflow:hidden;-webkit-mask-image:{mask};mask-image:{mask}">'
            f'<div style="position:absolute;left:0;right:0;{pos};display:flex;flex-direction:column;gap:12px;padding:0 16px">{content}</div></div>'"""),
])

# the settings button in the design system is the "sliders" icon: use it in running copy instead of a gear glyph
GEAR = '{GEAR}'
s = (HERE / 'flows.py').read_text(encoding='utf-8')
s = s.replace("K = lambda t: f'<span class=\"fx-k\">{t}</span>'  # keyboard text inside running copy",
              "K = lambda t: f'<span class=\"fx-k\">{t}</span>'  # keyboard text inside running copy\n"
              "# the settings button of the design system (sliders icon), used inline instead of a gear glyph\n"
              "GEAR = ic('sliders').replace('class=\"ic\"', 'class=\"ic fx-inl\"').replace('aria-hidden=\"true\"', 'role=\"img\" aria-label=\"Settings\"')")
for a, b in [
    ("[('Entradas:', '⚙ no Idle, ⚙ no Concluído ou menu do ícone')", "[('Entradas:', f'{GEAR} no Idle ou no Concluído, ou menu do ícone')"),
    ("b += step('1', 'Clique em ⚙', ['No cabeçalho do <b>01 Idle</b>.']", "b += step('1', f'Clique em {GEAR}', ['No cabeçalho do <b>01 Idle</b>, o botão de ajustes.']"),
    ("alt='Também abrem Settings: o ⚙ de 07 Concluído", "alt=f'Também abrem Settings: o {GEAR} de 07 Concluído"),
    ("('C', '⚙: configurações (Fluxo 3)')", "('C', f'{GEAR}: configurações (Fluxo 3)')"),
    ("'<div class=\"fx-text\" style=\"max-width:640px\"><p><b>G · ⚙</b> abre 08 Settings;", "f'<div class=\"fx-text\" style=\"max-width:640px\"><p><b>G · {GEAR}</b> abre 08 Settings;"),
]:
    assert s.count(a) == 1, (a, s.count(a))
    s = s.replace(a, b)

# branch sub-steps get their own letters (C1, C2...), so they are not confused with the main step numbers
for a, b in [
    ("pill({'more': 'C'}) + menu({'mutemic': '1', 'mutesys': '1', 'marker': '2', 'discard': '3'}),",
     "pill({'more': 'C'}) + menu({'mutemic': 'C1', 'mutesys': 'C1', 'marker': 'C2', 'discard': 'C3'}),"),
    ("items=[('1', 'Mute mic ou Mute system'), ('2', f'Add marker ({K(\"⌘⇧M\")})'), ('3', 'Discard')],",
     "items=[('C1', 'Mute mic ou Mute system'), ('C2', f'Add marker ({K(\"⌘⇧M\")})'), ('C3', 'Discard')],"),
    ("more += step('1', 'Silenciar uma fonte',", "more += step('C1', 'Silenciar uma fonte',"),
    ("more += step('2', 'Marcar o momento',", "more += step('C2', 'Marcar o momento',"),
    ("more += back('1 e 2 voltam ao passo 4')", "more += back('C1 e C2: a gravação segue (passo 4)')"),
    ("more += step('3', 'Descartar',", "more += step('C3', 'Descartar',"),
    ("more += back('3 volta ao passo 2')", "more += back('C3 volta ao passo 2')"),
    # region branch
    ("<ol><li><span class=\"fx-tag\">1</span><span>arraste para marcar a área</span></li>'",
     "<ol><li><span class=\"fx-tag\">C1</span><span>arraste para marcar a área</span></li>'"),
    ("f'<li><span class=\"fx-tag\">2</span><span>{K(\"Enter\")} confirma (no protótipo, duplo clique também)</span></li>'",
     "f'<li><span class=\"fx-tag\">C2</span><span>{K(\"Enter\")} confirma (no protótipo, duplo clique também)</span></li>'"),
    ("f'<li><span class=\"fx-tag\">3</span><span>{K(\"Esc\")} cancela</span></li></ol></div>'",
     "f'<li><span class=\"fx-tag\">C3</span><span>{K(\"Esc\")} cancela</span></li></ol></div>'"),
    ("shot(region({'drag': '1', 'enter': '2', 'esc': '3'}),", "shot(region({'drag': 'C1', 'enter': 'C2', 'esc': 'C3'}),"),
    ("reg += go('Enter confirma e volta direto ao Idle')", "reg += go('C2: Enter confirma e volta direto ao Idle')"),
    ("reg += step('C2', 'Resumo com a região',", "reg += step('C4', 'Resumo com a região',"),
    ("reg += back('Esc volta para 02 Sources, sem mudar nada')", "reg += back('C3: Esc volta para 02 Sources, sem mudar nada')"),
    # transcription branches
    ("('E e F · Fora do app', openv), ('G e H', rest)]", "('E, F · Fora do app', openv), ('G, H · Ajustes e fechar', rest)]"),
]:
    assert s.count(a) == 1, (a, s.count(a))
    s = s.replace(a, b)
(HERE / 'flows.py').write_text(s, encoding='utf-8', newline='\n')

edit('mapa.py', [
    ("n.append(node(COL[0], 750, '⋯ · Menu da pílula', menu(), 0.85, 103))",
     "n.append(node(COL[0], 750, 'Menu ⋯ da pílula', menu(), 0.85, 103))"),
    ("    n.append(chip(COL[2], 1127, '✕ esconde o pop-up', back=False))",
     "    e.append(edge('M415 1138H487'))\n    n.append(chip(COL[2], 1127, '✕ esconde o pop-up', back=False))"),
    ("    n.append(chip(18, 1175, '⚙: 08, Back volta', back=False))",
     "    n.append(chip(18, 1175, 'ajustes: 08 e Back', back=False))"),
    ("    l.append(label(452, 386, '⚙', 'center'))", "    l.append(label(452, 386, 'ajustes', 'center'))"),
])
print('ok')
