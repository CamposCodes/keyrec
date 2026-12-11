"""Proposta: só a alavanca (pedido do Gabriel, 2026-12-06: minimalista, sem a placa, a moldura e o acabamento em volta).
Gera proposta-botao.html ao lado. Uso: python docs/design/revisao-telas/proposta_botao.py

Reusa a página da chave de painel (proposta_chave.py) com os sprites botao-* de docs/design/keycaps/hw6.py: a mesma
alavanca de baquelite, agora saindo direto da superfície da tela, e a luz de estado como uma barra de vidro na cabeça dela.
"""
import pathlib

import proposta_chave as P

HERE = pathlib.Path(__file__).resolve().parent

P.PREFIX = 'botao'
P.KINDS = {'baquelite': 'Baquelite', 'cromo': 'Cromada', 'duo': 'Contraste'}
P.TITLE = 'Só o botão'
P.LEDE = ('A alavanca de baquelite das referências, sozinha: sem placa, sem moldura e sem aro. Ela sai direto da superfície da tela, '
          'com uma sombra curta, e a luz de estado é uma barra de vidro na cabeça da própria alavanca, que acende no verde do LED. '
          'Clique nas chaves: a alavanca anda os quadros e a barra acende quando ela assenta.')
P.TEXT = {
    'baquelite': 'A alavanca no PBT do tema: branca no claro, escura no escuro. É a mais calma: some na superfície e só a barra acesa chama atenção. '
                 'Em contrapartida, a posição da alavanca se lê menos, e o estado fica mais com a barra.',
    'cromo': 'A alavanca de metal, nos dois temas. Tem o mesmo peso no claro e no escuro, pega a luz e conversa com o alumínio do knob.',
    'duo': 'A alavanca no PBT oposto ao do tema: escura no claro, branca no escuro, como as teclas de duas cores do teclado. '
           'É a que mais se destaca e a de leitura mais firme: a posição se vê até em 44 px, mesmo com a barra apagada.',
}
P.COMMON = [
    ('O que saiu', 'A placa, a moldura recortada em volta da fenda e o aro da lâmpada. Fica só a alavanca e a luz dela.'),
    ('Como ela pousa', 'A alavanca sai da superfície da tela: o que ficaria abaixo dela é achatado no plano, e uma sombra curta (projetada e de contato) '
                       'tira a sensação de peça flutuando. Sem fenda e sem base desenhadas.'),
    ('Luz de estado', 'Uma barra de vidro verde atravessando a cabeça da alavanca, sobre um forro preto. Apagada: verde-garrafa escuro. '
                      'Acesa: o filamento no verde <code>--keycap-led</code>, visto através do vidro, com halo. Como fica na própria alavanca, '
                      'não ocupa espaço ao lado e não encosta em vizinhos.'),
    ('Render', 'Path-traced no mesmo pipeline do pino (<code>keycaps/hw6.py</code>: mesma câmera, luzes e pós; a alavanca é a mesma da chave de painel, '
               'com a cabeça menos alargada). 5 quadros por variante e tema, mais o quadro 4 com a barra acesa.'),
    ('Movimento', 'O mesmo do pino: a alavanca anda os 5 quadros, um a cada 30 ms (de -24° a +24°, para cima liga). A barra acende quando a alavanca '
                  'assenta no quadro 4, em 140 ms, e apaga assim que ela sai, em 80 ms. Teclado e movimento reduzido trocam na hora.'),
    ('Estado sem depender de cor', 'A alavanca em pé ou deitada, a barra acesa ou apagada e <code>role="switch"</code> com <code>aria-checked</code>. '
                                   'Desativado: opacidade .4 e barra apagada.'),
    ('Tamanho e API', 'Os mesmos 44 e 64 px do pino, com as mesmas margens, e a mesma API. As telas não mudam de layout.'),
]
P.COMMON_H2 = 'Comum às três'

if __name__ == '__main__':
    out = HERE / 'proposta-botao.html'
    out.write_text(P.build(), encoding='utf-8')
    print(out, f'{out.stat().st_size // 1024} KB')
