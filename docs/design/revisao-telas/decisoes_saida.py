"""Settings, seção Output (Saída): um layout novo, lado a lado, para o Gabriel escolher (ponto 12, 2026-12-13).

Pedido: "a seção Saída não está boa e não conversa com o layout geral". Hoje ela é um caminho em DM Mono com a tecla
CHANGE, e Format e Quality como dois seletores; na spec os dois dividem uma linha, no app cada um tem a sua. Só para a
página de revisão design-atual.html: nada aqui muda screens.py, a spec ou o app até a escolha. Uso em design_atual.py:
`import decisoes_saida as DEC_SAIDA` e `DEC_SAIDA.section()` (âncora #decisoes-saida); o CSS é o de decisoes_fontes.
"""

import screens as S
from decisoes_fontes import _pair

LABEL_ROW = 'color:var(--text-secondary)'
SMALL = 'font:400 11px/14px var(--font-mono);color:var(--text-secondary)'


def _panel(section):
    """Só a seção, num painel de 360 com o cabeçalho de Settings, para comparar sem rolar a tela inteira."""
    back = f'<span style="display:flex;align-items:center;gap:2px;color:var(--text-secondary)">{S.ic("left")}Back</span>'
    return (f'<div class="popup" style="height:auto;gap:12px;padding-bottom:20px">'
            f'<div class="hdr"><div style="display:flex;align-items:center;gap:12px">{back}'
            f'<b style="{S.TITLE}">Settings</b></div></div>'
            f'<div style="display:flex;flex-direction:column;gap:4px;padding:0 4px 0 0">{section}</div></div>')


def _row(label, ctl, min_h=36):
    return S._row(f'<span style="{LABEL_ROW}">{label}</span>', ctl, min_h)


def _caps(options, on):
    """Teclas de escolha lado a lado, como as de modo de Fontes: a escolhida afundada com o LED verde (spec 3.1)."""
    caps = ''.join(S.kc(o, 'sm wide', led=(i == on), extra=' aria-pressed="true"' if i == on else '')
                   for i, o in enumerate(options))
    return f'<span style="display:flex;gap:6px">{caps}</span>'


def _folder_well():
    """A pasta num poço (o mesmo surface.sunken do Done e das permissões): ícone, o nome da pasta em Sora e o caminho
    de cima em DM Mono, cortado no meio quando não cabe; CHANGE dentro do poço, à direita."""
    name = '<b style="font:500 13px/16px var(--font-ui);color:var(--text-primary)">KEYREC</b>'
    path = f'<span style="{SMALL};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">~/Movies</span>'
    return (f'<div class="well" style="flex-direction:row;align-items:center;gap:10px;padding:8px 8px 8px 12px">'
            f'{S.ic("folder", "color:var(--text-secondary);flex:none")}'
            f'<span style="flex:1;min-width:0;display:grid;gap:2px">{name}{path}</span>'
            f'{S.kc("CHANGE", "sm")}</div>')


def today():
    """A: como está hoje na spec (4.8) e nas telas: caminho em DM Mono, CHANGE, e os dois seletores numa linha."""
    folder = f'<span style="{S.MONO_SM};color:var(--text-secondary)">~/Movies/KEYREC</span>'
    return _panel('<span class="kr-label">Output</span>'
                  f'{S._row(folder, S.kc("CHANGE", "sm"), 40)}'
                  '<div style="display:flex;gap:16px;align-items:center">'
                  f'<span style="display:flex;gap:8px;align-items:center"><span style="{LABEL_ROW}">Format</span>{S.select("MP4")}</span>'
                  f'<span style="display:flex;gap:8px;align-items:center"><span style="{LABEL_ROW}">Quality</span>{S.select("High")}</span>'
                  '</div>')


def well_caps():
    """B (recomendada): a pasta num poço e as escolhas como teclas, a identidade do resto do app."""
    return _panel('<span class="kr-label">Output</span>'
                  f'{_folder_well()}'
                  f'<div style="height:4px"></div>'
                  f'{_row("Format", _caps(["WEBM", "MP4"], 1))}'
                  f'{_row("Quality", _caps(["HIGH", "MED", "LOW"], 0))}')


def well_selects():
    """C: a pasta no mesmo poço, e Format e Quality como seletores, um por linha, iguais aos de Language e App language."""
    return _panel('<span class="kr-label">Output</span>'
                  f'{_folder_well()}'
                  f'<div style="height:4px"></div>'
                  f'{_row("Format", S.select("MP4"), 32)}'
                  f'{_row("Quality", S.select("High"), 32)}')


def section():
    qs = [
        _pair('1 · A pasta e as escolhas',
              'Hoje a pasta é um caminho solto em DM Mono, e Format e Quality são seletores sem a cara de tecla do resto '
              'do app. B põe a pasta num poço (o mesmo fundo afundado do Done e das permissões), com o nome em destaque e o '
              'caminho embaixo, e transforma as escolhas em teclas, como as de modo de Fontes: a escolhida fica afundada com '
              'a luz verde.',
              ('A', 'como está (spec 4.8)', today(), 'Output · hoje'),
              ('B', 'poço + teclas (recomendado)', well_caps(), 'Output · poço e teclas')),
        _pair('2 · Se as teclas parecerem demais',
              'C mantém o poço da pasta e deixa Format e Quality como seletores, um por linha, iguais aos de Language e '
              'App language. Fica mais quieto e ainda alinha a seção com as outras.',
              ('B', 'poço + teclas', well_caps(), 'Output · poço e teclas'),
              ('C', 'poço + seletores', well_selects(), 'Output · poço e seletores')),
    ]
    why = ('<p><b>Recomendação: B.</b> São só duas e três opções, todas visíveis de uma vez: uma tecla é um clique, e um '
           'seletor são dois, além de esconder o que não está escolhido. As teclas latched com a luz verde já significam '
           '"escolhido" em Fontes, então a seção passa a falar a mesma língua do app. O poço dá à pasta o peso de um lugar '
           '(o nome lido primeiro, o caminho como detalhe) e mantém CHANGE no mesmo ponto. Em C, a mudança é menor e a '
           'seção fica coerente com Language.</p>')
    head = ('<header class="fx-head"><span class="kr-label">Decisões</span><h2>Settings: a seção Output (ponto 12)</h2>'
            '<p><b>Decidido em 2026-12-14: B</b> (o Gabriel seguiu a recomendação). B está no app, na spec 4.8 (v1.6.10) e '
            'nas telas 17 e 18; A e C ficam aqui como registro.</p></header>')
    return (f'<div class="card dec" id="decisoes-saida"><div class="fx" lang="pt-BR">{head}{"".join(qs)}'
            f'<div class="dec-q">{why}</div></div></div>')
