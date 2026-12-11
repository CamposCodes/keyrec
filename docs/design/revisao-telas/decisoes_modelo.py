"""Settings, seção Model: a tecla OK no modelo escolhido, verde ou azul, lado a lado (pedido do Gabriel, 2026-12-08).

Só para a página de revisão design-atual.html. A opção recomendada (A) já está em screens.py, na spec, no app e no
protótipo; a outra (B) existe só aqui, trocada por texto sobre a própria screens.settings(), para as duas telas serem
idênticas em tudo que não está em decisão. Uso em design_atual.py: `import decisoes_modelo as DEC_MODELO` e
`DEC_MODELO.section()` (âncora #decisoes-modelo); o CSS é o de decisoes_fontes (.card.dec, .dec-q, .dec-row).
"""

import screens as S
from decisoes_fontes import _pair

SEL = 'base'  # o modelo escolhido em screens.settings()
OK_GREEN = (f'<span class="kc sm greenglass" role="img" aria-label="{SEL} downloaded"><span>OK</span></span>')
# B: a mesma tecla OK, mas no vidro azul (a tecla de avanço, CONTINUE), parada como estado
OK_BLUE = (f'<span class="kc sm blue" role="img" aria-label="{SEL} downloaded, in use" '
           'style="cursor:default;pointer-events:none"><span>OK</span></span>')


def selected_blue(h):
    """Opção B: o modelo escolhido ganha a tecla OK azul; os outros baixados seguem com a verde."""
    assert h.count(OK_GREEN) == 1, 'a linha do modelo escolhido mudou em screens.settings()'
    return h.replace(OK_GREEN, OK_BLUE)


def section():
    base = S.settings()
    downloading = S.settings(small='dl', medium='get')
    qs = [
        _pair('1 · Modelo escolhido: OK verde ou azul',
              'Todo modelo baixado mostra a tecla OK (vidro verde, o mesmo tamanho de GET). A dúvida é o modelo escolhido: '
              'ele já tem o rádio azul. A repete o verde e deixa o rádio dizer qual é o escolhido; B pinta o OK dele de azul.',
              ('A', 'verde em todos (recomendado)', base, 'Settings · OK verde no escolhido'),
              ('B', 'azul no escolhido', selected_blue(base), 'Settings · OK azul no escolhido')),
        _pair('2 · Mesmo par durante um download',
              'Com uma linha baixando, a coluna da direita tem quatro estados ao mesmo tempo: OK, OK, barra e GET. '
              'Em B entram duas cores de tecla na mesma coluna, além do rádio azul.',
              ('A', 'verde em todos os baixados', downloading, 'Settings · baixando · A'),
              ('B', 'azul no escolhido', selected_blue(downloading), 'Settings · baixando · B')),
    ]
    why = ('<p><b>Recomendação: A.</b> O escolhido já se distingue pelo rádio azul cheio, com o nome e o '
           '<code>aria-checked</code>; um OK azul diria a mesma coisa duas vezes. O azul no KEYREC é a tecla de avanço '
           '(CONTINUE, Relaunch) e o foco: uma tecla azul parada, que não se aperta, contradiz isso. E a regra do '
           'design system é no máximo uma tecla colorida além do REC por tela; B põe duas cores de tecla na mesma '
           'coluna. Em A, verde quer dizer só "está no computador", a cor da luz do pino e do medidor.</p>')
    head = ('<header class="fx-head"><span class="kr-label">Decisões</span><h2>Settings: a tecla OK no modelo escolhido</h2>'
            '<p>GET vira a tecla OK (vidro verde, estado e não ação) quando o download termina. A vale hoje na spec, nas telas, '
            'no app e no protótipo; B existe só nesta página.</p></header>')
    return (f'<div class="card dec" id="decisoes-modelo"><div class="fx" lang="pt-BR">{head}{"".join(qs)}'
            f'<div class="dec-q">{why}</div></div></div>')
