"""One-off: split the configuration flow in two parts, shorten flow 6, fix the map overflow."""
import pathlib

HERE = pathlib.Path(__file__).resolve().parent


def edit(path, pairs):
    p = HERE / path
    s = p.read_text(encoding='utf-8')
    for a, b in pairs:
        assert s.count(a) == 1, (path, a[:80], s.count(a))
        s = s.replace(a, b)
    p.write_text(s, encoding='utf-8', newline='\n')


edit('flows.py', [
    ("""    b = head('Fluxo 3 · Configuração', 'Configurar modelo, idioma, atalhos, saída e opções',
             'Settings é uma tela só, que rola (360×520). Não há botão Salvar: cada escolha vale na hora e Back conclui.',
             [('Entradas:', '⚙ no Idle, ⚙ no Concluído ou menu do ícone'), ('Termina:', 'Back'), ('', 'Bloqueado durante a gravação')])""",
     """    b = head('Fluxo 3 · Configuração, parte 1 de 2', 'Abrir Settings, escolher o modelo e o idioma',
             'Settings é uma tela só, que rola (360×520). Não há botão Salvar: cada escolha vale na hora e Back conclui.',
             [('Entradas:', '⚙ no Idle, ⚙ no Concluído ou menu do ícone'), ('Continua:', 'parte 2, atalhos, saída e geral'),
              ('', 'Bloqueado durante a gravação')])"""),
    ("""    b += go('agora os atalhos')
    b += step('5',""",
     """    b += back('parte 2: atalhos, saída, opções gerais e Back')
    b += src_line('DESIGN_SPEC §4.8, §5 · protótipo, modo Live · plano 03 §3.2, §4 · plano 04 §2.3.')
    return b, ''


def flow_opcoes():
    b = head('Fluxo 3 · Configuração, parte 2 de 2', 'Atalhos, saída, opções gerais e concluir',
             'Continua na mesma tela 08 Settings: role até o que precisa e termine com Back.',
             [('Começa:', '08 Settings (parte 1)'), ('Termina:', 'Back, na tela de origem')])
    b += step('5',"""),
    ("""    b += src_line('DESIGN_SPEC §3, §4.8, §5 · protótipo, modo Live · plano 03 §4 · plano 04 §2.3.')""",
     """    b += src_line('DESIGN_SPEC §3, §4.8, §5 · protótipo, modo Live · plano 02 §1, §4 · plano 04 §2.3, §3.3, §4.4.')"""),
    ("""    b += go('quando terminar', h=40)
    b += step('5', 'NEW REC', ['Clique na tecla vermelha para começar outra.'], done({'newrec': '5'}), '07 · Concluído')
    b += go('volta ao 01 Idle com a sessão zerada')
    b += step('6', 'Pronto para a próxima', ['Recomece pelo Fluxo 5.'], idle(), '01 · Idle')""",
     """    b += go('NEW REC (5, no passo 4) quando quiser começar outra', h=40)
    b += step('5', 'Volta ao 01 Idle', ['A sessão é zerada. Recomece pelo Fluxo 5.'], idle(), '01 · Idle')"""),
])

edit('mapa.py', [
    ("n.append(chip(COL[2], 1127, '✕ esconde (volta pela bandeja)', back=False))",
     "n.append(chip(COL[2], 1127, '✕ esconde o pop-up', back=False))"),
    ("        ('Fluxo 3', 'Configuração', 'modelo, idioma, atalhos, saída, opções gerais'),",
     "        ('Fluxo 3', 'Configuração (2 partes)', 'modelo, idioma, atalhos, saída, opções gerais'),"),
])

edit('build.py', [
    ("""    'Fluxo3Configurar': (flow_configurar, 'Configurar modelo, idioma, atalhos e saída',
                         'Passo a passo da tela 08 Settings: modelo, idioma, atalhos, pasta e formato de saída e opções gerais.\\n\\n'
                         'Não há botão Salvar: cada escolha vale na hora e Back volta para a tela de origem.'),""",
     """    'Fluxo3Configurar': (flow_configurar, 'Configurar, parte 1: abrir, modelo e idioma',
                         'Configuração, parte 1 de 2: como abrir 08 Settings, escolher e baixar o modelo e o idioma.\\n\\n'
                         'A parte 2 (Fluxo3Opcoes) cobre atalhos, pasta e formato de saída, opções gerais e o Back.'),
    'Fluxo3Opcoes': (flow_opcoes, 'Configurar, parte 2: atalhos, saída e geral',
                     'Configuração, parte 2 de 2: trocar atalhos, pasta e formato de saída, opções gerais e concluir com Back.\\n\\n'
                     'Não há botão Salvar: cada escolha vale na hora e Back volta para a tela de origem.'),"""),
    ("from flows import (flow_abrir, flow_configurar, flow_erros, flow_fontes, flow_gravar, flow_primeira_vez,\n                   flow_transcrever)",
     "from flows import (flow_abrir, flow_configurar, flow_erros, flow_fontes, flow_gravar, flow_opcoes,\n                   flow_primeira_vez, flow_transcrever)"),
    ("'Comece por aqui; cada processo tem o seu cartão (Fluxo1Abrir a Fluxo7Erros) com o passo a passo em tamanho real.'),",
     "'Comece por aqui; cada processo tem o seu cartão (Fluxo1Abrir a Fluxo7Erros; a configuração tem duas partes) com o passo a passo em tamanho real.'),"),
])

edit('render.py', [
    ("if(e.matches('.progress,.progress *,.meter,.meter *,.kc,.kc>span,.toast,.pill .meter'))continue;",
     "if(e.matches('.progress,.progress *,.meter,.meter *,.kc,.kc>span,.toast,.pill .meter,.fx-lg-mark'))continue;"),
])
print('ok')
