"""Cartões da seção "Jornada": uma tela por cartão, na ordem em que o usuário as encontra.

Reaproveita as telas de screens.py (mesmas classes do design system, tamanhos da DESIGN_SPEC v1.4)
e o kit dos cartões de fluxo. Os textos das telas ficam em inglês, como no app; as anotações em pt-BR.

usage: jornada.py [Nome ...]   (sem argumentos = todos os cartões)
"""
import json
import pathlib
import re
import sys

import render
from kit import card, go, head, nd, shot, step, text, sources as src_line
from screens import (about, countdown, discard_confirm, done, first_model, format_menu, ic, idle, language_menu, library,
                     menu, menubar, permissions, pill, processing, region, settings, shortcut, sources, toast, tray_menu,
                     welcome_toast)

ROOT = pathlib.Path(__file__).resolve().parent.parent
PROJ = ROOT / 'project' / 'components'
OUT = ROOT / 'out-jornada'
GROUP = 'Jornada'
TOTAL = 20

K = lambda t: f'<span class="fx-k">{t}</span>'
GEAR = ic('sliders').replace('class="ic"', 'class="ic fx-inl"').replace('aria-hidden="true"', 'role="img" aria-label="Settings"')

CSS = ('.fx-wide{display:flex;flex-direction:column;gap:14px}'
       '.fx-wide .fx-text{max-width:640px}'
       '.fx-path{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:22px}'
       '.fx-path>div{padding:10px 12px;border-radius:10px;background:var(--surface-raised);box-shadow:0 0 0 .5px var(--fx-edge);'
       'font-size:12px;line-height:17px;color:var(--fx-ink2)}'
       '.fx-path>div>span{display:block;margin-bottom:4px;font:600 10px/14px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--fx-mark)}'
       '.fx-path b{color:var(--fx-ink);font-weight:600}'
       '.fx-states{margin-top:26px}')


def kicker(n):
    return f'Jornada · tela {n:02d} de {TOTAL}'


def path(came, goes):
    """Rodapé com de onde se chega e para onde se vai."""
    return (f'<div class="fx-path"><div><span>Chega de</span>{came}</div>'
            f'<div><span>Segue para</span>{goes}</div></div>')


def wide(num, title, paras, screen, caption='', items=(), alt=''):
    return f'<section class="fx-wide">{text(num, title, paras, alt, items)}{shot(screen, caption)}</section>'


def states(title):
    return f'<div class="fx-sep fx-states"></div><h3 class="fx-h">{title}</h3>'


def gap(px=16):
    return f'<div style="height:{px}px"></div>'



def pill_menu(pill_html, menu_html):
    """The ⋯ menu opens under the ⋯ button, which now sits at the left of the pill."""
    return (f'<div style="display:flex;flex-direction:column;align-items:flex-start;gap:8px;width:248px">{pill_html}'
            f'<div style="margin-left:44px">{menu_html}</div></div>')

def tray_dock(bar, menu_html):
    """Menu bar with the tray menu dropping under the icon (right-aligned, as the OS draws it)."""
    return (f'<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;width:360px">{bar}'
            f'<div style="margin-right:56px">{menu_html}</div></div>')


# ====================================================================== 01 bandeja
def j01_bandeja():
    b = head(kicker(1), 'Ícone na bandeja',
             'O KEYREC não tem conta nem login: tudo roda no computador. Depois de instalar, o primeiro contato é o '
             'ícone da tecla C na barra de menus (macOS), na área de notificação (Windows) ou no painel (Linux).',
             [('Tamanho:', 'ícone 16 px'), ('Estados:', 'fechado · aberto · gravando · transcrevendo')])
    b += step('', 'Clique no ícone',
              ['Com o pop-up fechado, o ícone é a tecla c <b>branca</b>, sem LED. O clique abre o pop-up ancorado sob o ícone; no Windows, acima da barra de tarefas.'],
              menubar({'tray': 'A'}) + menubar({'tray': 'A'}, os='win') + menubar({'tray': 'A'}, os='linux'),
              'macOS · Windows · Linux',
              items=[('A', 'clique: mostra ou esconde o pop-up; botão direito: menu (tela 02)')],
              alt=f'Atalho global {K(shortcut("show", "mac"))} ({K(shortcut("show", "win"))} no Windows e Linux, detectado automaticamente) faz o mesmo. '
                  'No Linux o clique nem sempre chega ao app; lá o menu é o caminho principal.')
    b += states('O ícone mostra o estado')
    b += step('', 'Pop-up aberto', ['A tecla fica <b>vermelha</b>, <b>sem LED</b>: o LED só existe enquanto algo está sendo gravado. É o mesmo c do wordmark dentro do app.'],
              menubar(state='open'), 'pop-up aberto')
    b += gap()
    b += step('', 'Gravando', ['Tecla vermelha com o LED <b>piscando</b> (1,6 s), mesmo com o pop-up escondido. No macOS o tempo corre ao lado.',
                               'Com movimento reduzido, o LED fica aceso fixo.'],
              menubar(state='recording', time='00:12:47'), 'macOS · gravando')
    b += gap()
    b += step('', 'Transcrevendo', ['Tecla <b>vermelha</b> com um arco de loading girando no lugar do LED (no máximo 4 quadros por segundo). Com movimento reduzido, o arco fica parado. Volta ao vermelho de repouso quando a transcrição termina.'],
              menubar(state='transcribing'), 'transcrevendo',
              alt='Os estados são iguais no macOS, no Windows e no Linux. Regra completa em docs/design/MARCA.md §2 e §3.')
    b += path('Instalação e primeira abertura (fora do app: instalador do sistema).',
              '<b>02 Menu do ícone</b> (botão direito). Na primeira vez: <b>03 Permissões</b> (macOS) ou '
              '<b>04 Modelo</b> (Windows e Linux); depois, <b>05 Idle</b>.')
    b += src_line('DESIGN_SPEC §5 · plano 04 §3.2, §3.3.')
    return b


# ====================================================================== 02 menu do ícone
def j02_menu_icone():
    b = head(kicker(2), 'Menu do ícone',
             'Botão direito no ícone. O menu é o nativo do sistema; o desenho fixa os itens, os atalhos e o que fica desativado em cada estado.',
             [('Itens:', 'os 5 da spec §5'), ('Visual:', 'nativo do sistema')])
    b += step('', 'Parado',
              ['Pause fica desativado sem gravação. Na primeira execução, Open last transcript também.',
               'O app <b>detecta o sistema operacional sozinho</b> e mostra só os atalhos que funcionam nele: '
               'no macOS, <b>⌘⇧R</b>; no Windows e no Linux, <b>Ctrl+Shift+R</b> (não existe tecla Win nesses atalhos).'],
              tray_dock(menubar({'tray': 'A'}), tray_menu({'start': 'B', 'last': 'C', 'settings': 'D', 'quit': 'E'})),
              'macOS · menu do ícone',
              items=[('A', 'botão direito no ícone'), ('B', 'Start recording: vai à contagem (09)'),
                     ('C', 'Open last transcript: abre 15 Concluído'), ('D', 'Settings…: abre 17 Settings'),
                     ('E', 'Quit KEYREC: fecha o app')])
    b += gap()
    b += step('', 'Parado no Windows e no Linux',
              ['Mesmos itens, atalhos com Ctrl+Shift. A detecção é automática: não há opção para escolher o sistema.'],
              tray_dock(menubar(os='win'), tray_menu(os='win')), 'Windows · menu do ícone',
              alt='No Linux o menu é o mesmo do Windows (atalhos Ctrl+Shift). Os atalhos vêm de uma função única (shortcut em screens.py), '
                  'usada também no Idle, no Settings, no menu da pílula e na biblioteca vazia.')
    b += states('Durante a gravação')
    b += step('', 'Gravando',
              ['Start vira Stop. Settings fica desativado: a gravação não pode ser perdida por uma troca de ajuste.'],
              tray_dock(menubar(state='recording', time='00:12:47'), tray_menu({'start': 'F', 'pause': 'G'}, state='recording')),
              'macOS · menu durante a gravação',
              items=[('F', 'Stop recording: para e transcreve (14)'), ('G', 'Pause: pausa (13)')],
              alt='O plano 04 §3.2 lista mais itens (recentes, pasta, atualizações, idioma); vale a lista da spec. '
                  'O que Quit faz durante uma gravação não está definido.')
    b += gap()
    b += step('', 'Gravando no Windows e no Linux',
              ['Mesmo menu, com Ctrl+Shift+R para parar e Ctrl+Shift+P para pausar.'],
              tray_dock(menubar(state='recording', os='win'), tray_menu(state='recording', os='win')),
              'Windows · menu durante a gravação')
    b += path('<b>01 Bandeja</b>, botão direito.', '<b>09 Contagem</b>, <b>13 Pausado</b>, <b>14 Transcrevendo</b>, '
              '<b>15 Concluído</b> ou <b>17 Settings</b>.')
    b += src_line('DESIGN_SPEC §5 · plano 04 §2.3, §3.2.')
    return b


# ====================================================================== 03 permissões
def j03_permissoes():
    b = head(kicker(3), 'Permissões (macOS, primeira execução)',
             'Na primeira vez ou quando uma permissão for revogada. CONTINUE fica desativado até as duas permissões.',
             [('Tamanho:', '360×440'), ('Some ao clicar fora:', 'não (ALLOW abre os Ajustes, que tomam o foco)')])
    b += step('', 'Liberar as duas permissões',
              ['Cada <b>ALLOW</b> abre os Ajustes do Sistema na seção certa; o app confere o status a cada 1 s.'],
              permissions({'allow_screen': 'A', 'allow_mic': 'B'}), '03 · Permissões · nada liberado',
              items=[('A', 'Screen Recording'), ('B', 'Microphone')])
    b += states('Estados seguintes')
    b += step('', 'Falta reabrir',
              ['O macOS exige reabrir o app depois de liberar a gravação de tela. O rodapé troca para a tecla azul.'],
              permissions({'relaunch': 'C'}, screen=True, mic=True, foot='relaunch'), '03 · Permissões · reabrir',
              items=[('C', 'Relaunch KEYREC: fecha e abre o app')])
    b += go('o app reabre nesta tela')
    b += step('', 'Tudo liberado', ['A tecla CONTINUE (azul, a cor das ações de avanço) fica ativa; desativada, é uma tecla neutra com legenda cinza.'],
              permissions({'continue': 'D'}, screen=True, mic=True, foot='continue'), '03 · Permissões · completo',
              items=[('D', 'CONTINUE: vai para o Idle')])
    b += path('<b>01 Bandeja</b> na primeira abertura; permissão revogada (<b>06</b>).',
              '<b>05 Idle</b>, com o aviso “You’re all set”.')
    b += src_line('DESIGN_SPEC §4.9, §5 · protótipo, modo Live · plano 01 §5 · plano 02 §3 · backlog (não some no clique fora).')
    return b


# ====================================================================== 04 modelo na primeira execução
def j04_primeiro_modelo():
    b = head(kicker(4), 'Modelo na primeira execução (Windows e Linux)',
             'Sem tela de permissões nesses sistemas: a primeira execução pede o modelo de transcrição. Em vez de uma lista, a escolha é o knob crista '
             '(tiny, base, small), com tamanho e descrição do modelo ao lado e o base recomendado.',
             [('Tamanho:', '360×380 (proposta)'), ('Some ao clicar fora:', 'não')])
    b += step('', 'Escolher e baixar',
              ['O knob já está no base (recomendado); a descrição e o tamanho ao lado mudam ao girar. CONTINUE baixa o modelo escolhido; os outros ficam em Settings.'],
              first_model({'knob': 'A', 'continue': 'B'}), '04 · Modelo · escolher',
              items=[('A', 'knob: gira entre tiny, base e small'), ('B', 'CONTINUE: baixa e segue')])
    b += states('Estados seguintes')
    b += step('', 'Baixando', ['O knob escurece (não gira durante o download); o painel mostra o progresso e o ✕ cancela. CONTINUE espera o fim.'],
              first_model({'cancel_base': 'C'}, state='dl'), '04 · Modelo · baixando',
              items=[('C', '✕: cancela e volta à escolha')])
    b += gap()
    b += step('', 'Sem espaço', ['O app confere o espaço antes (tamanho do modelo mais 10%). O aviso fica no painel; girar o knob para tiny libera o CONTINUE.'],
              first_model(state='nospace'), '04 · Modelo · sem espaço')
    b += path('<b>01 Bandeja</b>, na primeira abertura no Windows e no Linux.',
              '<b>05 Idle</b>, com o aviso “You’re all set”, quando o download termina.')
    b += src_line('DESIGN_SPEC §4.8, §4.9 · plano 03 §4. O plano 04 pede um checklist por sistema; vale a spec. '
                  'Como o modelo chega ao Mac na primeira vez não está definido.')
    return b


# ====================================================================== 05 idle
def j05_idle():
    b = head(kicker(5), 'Idle: a tela inicial',
             'A tela que aparece sempre que o pop-up abre. Mostra o que será gravado e as entradas de áudio; REC grava direto.',
             [('Tamanho:', '360×236'), ('Some ao clicar fora:', 'sim')])
    b += step('', 'O que dá para fazer',
              ['Em cada entrada, o pino (controle) fica ao lado do medidor (display): liga ou desliga e já mostra o nível ao vivo, no mesmo lugar.'],
              idle({'rec': 'A', 'source': 'B', 'settings': 'C', 'close': 'D', 'mic': 'E'}), '05 · Idle · 360×236',
              items=[('A', f'REC ({K("⌘⇧R")} no macOS; {K("Ctrl+Shift+R")} no Windows e Linux): começa a contagem'), ('B', 'linha da fonte: abre Sources'),
                     ('C', f'{GEAR}: Settings'), ('D', '✕: esconde o pop-up'), ('E', 'pinos MIC e SYS')])
    b += states('Primeira vez')
    b += step('', 'Aviso de boas-vindas animado',
              ['Depois das permissões ou do modelo, um aviso confirma que está tudo pronto. As teclas K E Y R E C descem 2 px em sequência (60 ms entre uma e outra, 180 ms cada) e o aviso termina parado em 0,72 s; sem LED, que só existe gravando.',
               'Com movimento reduzido, as teclas já aparecem paradas. O card mostra o quadro final.'],
              idle() + welcome_toast(), '05 · Idle + aviso')
    b += path('<b>01 Bandeja</b> ou atalho; <b>03 Permissões</b>; <b>04 Modelo</b>; Back de <b>07 Sources</b> e '
              '<b>17 Settings</b>; esc da contagem; DISCARD (<b>11</b>); NEW REC (<b>15</b>).',
              '<b>07 Sources</b>, <b>09 Contagem</b> (REC) ou <b>17 Settings</b>. Avisos: <b>06</b>.')
    b += src_line('DESIGN_SPEC §4.1 · protótipo, modo Live.')
    return b


# ====================================================================== 06 idle: avisos
def j06_idle_avisos():
    b = head(kicker(6), 'Idle: avisos e bloqueios',
             'O que pode aparecer ao abrir o pop-up ou ao apertar REC. Os avisos usam o Toast sob o pop-up; nenhum abre outra janela.',
             [('Aviso:', 'Toast 280, some em 4 s'), ('Tons:', 'info · warning · danger')])
    b += step('', 'Gravação interrompida', ['O app fechou no meio de uma gravação. Na abertura seguinte, pergunta se recupera.'],
              idle() + toast('info', 'Recover the last recording?', 'KEYREC closed while recording 08:31.',
                             ['Discard', 'Recover'], {'action': 'B', 'action2': 'A'}, icon='retry', keycaps=True),
              '05 · Idle + aviso', items=[('A', 'Recover (ação primária, extrema direita): remonta o vídeo e segue para 14'), ('B', 'Discard: manda as gravações recuperadas para a lixeira')],
              alt='Nos avisos com decisão, os botões são teclas (32 px) à direita e a ação primária, azul, vai por último.')
    b += gap()
    b += step('', 'Permissão de tela revogada', ['Um erro de captura encerra a gravação, volta ao Idle e mostra o aviso.'],
              toast('danger', 'Recording failed', 'Screen permission was revoked.', 'Open permissions', {'action': 'C'}, icon='monitor-off', keycaps=True),
              'Aviso', items=[('C', 'abre 03 Permissões')])
    b += gap()
    b += step('', 'Microfone indisponível', ['O plano oferece tentar de novo ou gravar sem o microfone. O ícone é o microfone cortado, que diz o problema sem ler o texto.'],
              toast('danger', 'Microphone unavailable', 'Check Privacy settings and try again.',
                    ['Record without mic', 'Retry'], {'action': 'E', 'action2': 'D'}, icon='mic-off', keycaps=True),
              'Aviso', items=[('D', 'Retry (primária)'), ('E', 'grava só o áudio do sistema')])
    b += gap()
    b += step('', 'Áudio do sistema indisponível',
              ['O pino fica desativado e o medidor mostra um corte: barras vazias com um traço diagonal, diferente de “desligado” (só apagado). O motivo ocupa o lugar do nome do dispositivo.'],
              idle(sys_on=False, sys_disabled=True, sys_dev='Needs macOS 13 or later'), '05 · Idle · SYS indisponível',
              alt='No Linux sem suporte: “Not available on this system”.')
    b += gap()
    b += step('', 'Pouco espaço em disco',
              ['Ao apertar REC com menos de 2 GB livres (ou uns 10 min de gravação), avisa e grava mesmo assim.'],
              toast('warning', 'Low disk space', 'About 9 min of recording left on this disk.', icon='hard-drive'), 'Aviso')
    b += gap()
    b += step('', 'Sem espaço para gravar', ['Abaixo de 500 MB, o app inteiro fica desativado: um véu esbranquiçado (no escuro, escurecido) cobre engrenagem, fonte, entradas, REC e o atalho; os medidores param. O rótulo diz por quê e o ✕ continua ativo para sair.'],
              idle(rec_disabled=True, rec_label='Not enough space', blocked=True)
              + toast('danger', 'Can’t start recording', 'Less than 500 MB free on this disk.', icon='hard-drive'),
              '05 · Idle · bloqueado')
    b += path('<b>05 Idle</b>, ao abrir ou ao apertar REC; fim de uma gravação com erro (<b>12</b>).',
              '<b>03 Permissões</b>, <b>14 Transcrevendo</b> (Recover) ou de volta a <b>05 Idle</b>.')
    b += src_line('Fluxo7Erros E1, E2, E5 · plano 02 §4, §5, §8 · plano 04 §4.3. Wayland: portal cancelado volta ao Idle sem aviso.')
    return b


# ====================================================================== 07 sources
def j07_sources():
    b = head(kicker(7), 'Sources: o que gravar',
             'Primeiro você escolhe o monitor ou a janela nas miniaturas; depois o modo (tela, janela ou região); por fim as entradas de áudio. Não há Salvar: a escolha vale na hora e DONE volta ao Idle.',
             [('Tamanho:', '360×400'), ('Some ao clicar fora:', 'sim')])
    b += step('', 'Fonte, modo e áudio',
              ['Ordem de cima para baixo: o que gravar (miniaturas), como recortar (modo) e o áudio. '
               'As três teclas de modo ficam travadas como num teclado: a escolhida desce e acende o LED.'],
              sources({'screen': 'B', 'thumb1': 'A', 'amic': 'C', 'amic_dev': 'D', 'done': 'E'}), '07 · Sources · 360×400',
              items=[('A', 'Displays: miniatura escolhe o monitor (ou a janela, em WINDOW)'), ('B', 'modo: SCREEN · WINDOW · REGION'),
                     ('C', 'pino: liga ou desliga o canal'), ('D', 'nome do dispositivo: abre a lista'),
                     ('E', 'DONE: volta ao Idle')])
    b += states('Outros estados')
    b += step('', 'Lista do microfone', ['O ✓ marca o dispositivo em uso; a troca vale na hora.'],
              sources(dev_menu=True, h={'dev1': 'F'}), '07 · Sources · lista aberta', items=[('F', 'outro microfone')])
    b += gap()
    b += step('', 'WINDOW', ['O rótulo vira Windows e as miniaturas passam a ser as janelas abertas, com o título de cada uma.'],
              sources(mode='window'), '07 · Sources · janela')
    b += path('Linha da fonte no <b>05 Idle</b>.', '<b>05 Idle</b> (DONE ou Back). Com REGION, <b>08 Região</b>.')
    b += src_line('DESIGN_SPEC §3.4, §4.2 · plano 02 §2.')
    return b


# ====================================================================== 08 região
def j08_regiao():
    b = head(kicker(8), 'Região: recortar a área',
             'Só aparece quando REGION está escolhido. A tela inteira escurece e você arrasta o retângulo; o tamanho aparece no canto.',
             [('Tamanho:', 'tela inteira'), ('Teclado:', '↵ confirma · esc cancela')])
    b += wide('', 'Arraste, ajuste e confirme',
              ['As oito alças mudam o tamanho; arrastar por dentro move o retângulo. A barra de baixo confirma ou cancela.'],
              region({'enter': 'A', 'esc': 'B', 'drag': 'C', 'move': 'D'}), '08 · Região · sobre a área de trabalho',
              items=[('A', '↵ confirm'), ('B', 'esc cancel'), ('C', 'alça: muda o tamanho (as oito iguais)'), ('D', 'arrastar por dentro: move')],
              alt='O fundo é uma área de trabalho de exemplo, não interface do KEYREC. No Wayland o portal do sistema escolhe a tela '
                  'e o recorte é feito sobre uma imagem parada; essa variante não está desenhada.')
    b += path('REGION em <b>07 Sources</b>.', '<b>07 Sources</b> com a região guardada.')
    b += src_line('DESIGN_SPEC §4.2 · plano 02 §2.3.')
    return b


# ====================================================================== 09 contagem
def j09_contagem():
    b = head(kicker(9), 'Contagem',
             'Depois do REC, a tecla grande conta 3, 2, 1 (o padrão; Settings oferece off, 3, 5 ou 10 s). O pop-up encolhe 16 px. '
             'Um anel fino em volta da tecla se preenche a cada segundo, a tecla afunda e solta uma onda a cada número, e no último segundo o anel fica vermelho.',
             [('Tamanho:', '360×220'), ('Teclado:', 'esc cancela')])
    b += step('', 'Prestes a gravar', ['Cada número é a tecla pressionada; o anel mostra o segundo em curso. esc volta ao Idle sem gravar.'],
              countdown({'esc': 'A'}), '09 · Contagem · 360×220', items=[('A', 'esc: cancela')],
              alt='A imagem é um quadro parado (anel a dois terços). A animação roda no preview (ScreenCountdown): a cada segundo a tecla afunda 2 px e volta, '
                  'o número assenta de 1,25 para 1, uma onda sai da tecla e some (1 s) e o anel enche de novo; no último segundo anel e onda '
                  'ficam vermelhos, anunciando a gravação. O ciclo dura o mesmo que a contagem. '
                  'Com movimento reduzido nada se move: fica o número e o anel parado.')
    b += path('REC no <b>05 Idle</b>, atalho ou Start recording no menu do ícone (<b>02</b>).',
              '<b>10 Gravando</b> no fim da contagem; <b>05 Idle</b> se cancelar.')
    b += src_line('DESIGN_SPEC §4.3.')
    return b


# ====================================================================== 10 gravando
def j10_gravando():
    b = head(kicker(10), 'Gravando: a pílula',
             'O pop-up vira uma pílula de 248×48. Não há ponto vermelho: a tecla ■ acesa é a luz de gravação e o botão de parar. '
             'Só essa luz pulsa. Controles principais nas pontas: II à esquerda e ■ à direita, onde o olho termina; o ⋯ logo depois do II, e a leitura (tempo e medidor) no meio. Por padrão a pílula não aparece no vídeo.',
             [('Tamanho:', '248×48'), ('Atalhos:', '⌘⇧R para · ⌘⇧P pausa · ⌘⇧M marca')])
    b += step('', 'Controles', ['Nas pontas, os controles: II (pausa) à esquerda e ■ (parar, a luz de gravação) à direita. No meio, o ⋯ e a leitura: tempo em DM Mono e um medidor de 8 barras que junta microfone e sistema.'],
              pill({'stop': 'A', 'pause': 'B', 'more': 'C'}), '10 · Gravando · 248×48',
              items=[('A', '■ aceso: para e começa a transcrição (canto direito)'), ('B', 'II: pausa'), ('C', '⋯: menu')])
    b += states('Menu ⋯')
    b += step('', 'Mais opções', ['Com o menu aberto o ⋯ fica marcado. Mudo por entrada, marcador e descartar.'],
              pill_menu(pill(menu_open=True), menu({'mutemic': 'D', 'marker': 'E', 'discard': 'F'})), '10 · Gravando · menu',
              items=[('D', 'Mute mic: o item vira “Unmute mic”'), ('E', 'Add marker'), ('F', 'Discard…: pede confirmação (11)')])
    b += gap()
    b += step('', 'Microfone mudo', ['O item troca de nome; o medidor segue com o áudio do sistema.'],
              pill_menu(pill(menu_open=True), menu(mute_mic='Unmute mic')), '10 · Gravando · mic mudo',
              alt='A pílula não mostra qual entrada está muda: com 248 px não cabe um ícone a mais. Decisão pendente.')
    b += path('Fim da <b>09 Contagem</b>; ▶ da <b>13 Pausado</b>; KEEP da <b>11 Descartar</b>.',
              '<b>13 Pausado</b>, <b>11 Descartar</b> ou, ao parar, <b>14 Transcrevendo</b>. Avisos: <b>12</b>.')
    b += src_line('DESIGN_SPEC §3.1, §4.4 · plano 02 §4.')
    return b


# ====================================================================== 11 descartar
def j11_descartar():
    b = head(kicker(11), 'Descartar a gravação',
             'Discard… apaga o que foi gravado; por isso pede confirmação logo abaixo da pílula. A gravação continua enquanto a pergunta está aberta.',
             [('Tamanho:', '248 de largura'), ('Teclado:', 'esc mantém')])
    b += step('', 'Confirmar', ['A tecla vermelha é a única ação que apaga. KEEP e esc fecham a pergunta.'],
              pill(menu_open=True) + discard_confirm({'keep': 'A', 'confirm': 'B'}), '11 · Descartar · 248',
              items=[('A', 'KEEP: volta a gravar'), ('B', 'DISCARD: apaga e volta ao Idle')])
    b += states('Depois de descartar')
    b += step('', 'Aviso', ['O pop-up volta ao Idle e confirma que nada foi salvo.'],
              idle() + toast('warning', 'Recording discarded', 'Nothing was saved.'), '05 · Idle + aviso')
    b += path('Discard… no menu ⋯ (<b>10</b> ou <b>13</b>).', '<b>10 Gravando</b> (KEEP) ou <b>05 Idle</b> (DISCARD).')
    b += src_line('DESIGN_SPEC §3.6, §4.4 · Fluxo5Gravar.')
    return b


# ====================================================================== 12 gravando: avisos
def j12_gravando_avisos():
    b = head(kicker(12), 'Gravando: avisos',
             'Durante a gravação só a pílula fica na tela; os avisos aparecem logo abaixo dela. Os que param a gravação guardam o que já foi gravado.',
             [('Aviso:', 'Toast 280 sob a pílula'), ('Posição:', 'proposta (a spec não define)')])
    rows = [
        ('Microfone desconectado', 'A gravação continua com o áudio do sistema.', dict(),
         toast('warning', 'Microphone disconnected', 'Recording continues with system audio.', icon='mic-off'), ''),
        ('Microfone sem sinal', 'Depois de 5 s quase em silêncio.', dict(lit=0),
         toast('info', 'No sound from the mic', 'Check that it isn’t muted on the device.'), ''),
        ('Pouco espaço', 'Menos de 10 min de gravação no disco.', dict(time='00:41:05'),
         toast('warning', 'Low disk space', 'About 8 min of recording left.', icon='hard-drive'), ''),
        ('Disco lento', 'A fila de gravação passou de 256 MB: a gravação pausa sozinha.', dict(paused=True),
         toast('warning', 'Paused: disk too slow', 'Resume when other apps finish writing.'), 'segue em 13 Pausado'),
        ('Disco cheio', 'Abaixo de 200 MB a gravação para e é finalizada.', dict(time='00:49:12'),
         toast('danger', 'Recording stopped', 'The disk is almost full. What was recorded is saved.', icon='hard-drive'),
         'segue para 14 Transcrevendo'),
        ('Parada pelo sistema', '“Parar de compartilhar” do sistema ou monitor removido.', dict(),
         toast('info', 'Recording stopped by the system', 'Screen sharing ended. What was recorded is saved.'),
         'segue para 14 Transcrevendo'),
        ('Falha ao gravar no disco', 'Erro de escrita ou do codificador: para e guarda o arquivo parcial.', dict(),
         toast('danger', 'Recording stopped', 'Couldn’t write to disk. The partial file is kept.'),
         'segue para 14; a recuperação roda depois'),
    ]
    for i, (title, desc, kw, t, alt) in enumerate(rows):
        if i:
            b += gap()
        if alt.startswith('segue para 14'):
            # the recording already stopped: the pill becomes the processing panel, the notice explains why
            b += step('', title, [desc], processing(step='Saving video', pct=None) + t, '14 · Transcrevendo + aviso', alt=alt)
        else:
            b += step('', title, [desc], pill(**kw) + t, 'Pílula + aviso', alt=alt)
    b += path('<b>10 Gravando</b> ou <b>13 Pausado</b>.', '<b>13 Pausado</b>, <b>14 Transcrevendo</b> ou a mesma pílula.')
    b += src_line('Fluxo7Erros (tabela) · plano 02 §4, §5, §7, §8.')
    return b


# ====================================================================== 13 pausado
def j13_pausado():
    b = head(kicker(13), 'Pausado',
             'A mesma pílula e a mesma ordem: a luz da tecla ■ (à direita) apaga, o tempo pisca a 50% e o medidor fica no lugar, vazio. A tecla ▶ (no lugar do II, à esquerda) é neutra e retoma.',
             [('Tamanho:', '248×48'), ('Leitor de tela:', '“Paused”')])
    b += step('', 'Retomar ou parar', ['A palavra PAUSED não aparece; quem usa leitor de tela ouve “Paused”.'],
              pill({'resume': 'A', 'stop': 'B'}, paused=True), '13 · Pausado · 248×48',
              items=[('A', '▶: retoma'), ('B', '■ apagado: para e transcreve (na ponta direita)')],
              alt='Movimento reduzido: a spec §3.2 pede o rótulo PAUSED parado no lugar do tempo piscando, '
                  'mas a §4.5 não reserva lugar para ele na pílula. Decisão pendente.')
    b += states('Pausa automática')
    b += step('', 'O computador suspendeu', ['Ao voltar, a pílula está pausada e um aviso explica.'],
              pill(paused=True) + toast('info', 'Paused while the computer slept', 'Press ▶ to continue.', icon='pause'),
              'Pílula + aviso')
    b += path('II em <b>10 Gravando</b>, ⌘⇧P ou Pause no menu do ícone; suspensão; disco lento (<b>12</b>).',
              '<b>10 Gravando</b> ou <b>14 Transcrevendo</b>.')
    b += src_line('DESIGN_SPEC §3.2, §4.5 · plano 02 §4.')
    return b


# ====================================================================== 14 transcrevendo
def j14_transcrevendo():
    b = head(kicker(14), 'Transcrevendo',
             'O vídeo é salvo, o áudio é extraído e o whisper transcreve no próprio computador. O rótulo mostra a etapa: '
             'SAVING VIDEO, EXTRACTING AUDIO e TRANSCRIBING.',
             [('Tamanho:', '360×200'), ('Some ao clicar fora:', 'não')])
    b += step('', 'Transcrevendo', ['Barra, percentual e tempo restante; o modelo e o idioma ficam embaixo, com a última frase reconhecida.'],
              processing({'cancel': 'A', 'close': 'B'}), '14 · Transcrevendo · 360×200',
              items=[('A', 'CANCEL: para a transcrição'), ('B', '✕: esconde; o ícone da bandeja mostra que continua (01)')])
    b += states('Etapas antes da transcrição')
    b += step('', 'Extraindo o áudio', ['Nas duas primeiras etapas a barra é indeterminada e não há percentual.'],
              processing(step='Extracting audio', pct=None), '14 · Transcrevendo · extraindo')
    b += path('■ na pílula (<b>10</b> ou <b>13</b>); parada por disco ou sistema (<b>12</b>); Recover (<b>06</b>); RETRY (<b>16</b>).',
              '<b>15 Concluído</b>; com falha, <b>16</b>; com CANCEL, <b>05 Idle</b>.')
    b += src_line('DESIGN_SPEC §4.6 · plano 03 §5 · CANCEL: protótipo volta ao Idle, plano 04 vai ao Concluído sem transcrição.')
    return b


# ====================================================================== 15 concluído
def j15_concluido():
    b = head(kicker(15), 'Concluído',
             'A transcrição pronta, com busca. O knob escolhe o formato; SAVE grava na pasta de saída, COPY copia o texto. '
             'Abre também por Open last transcript (02) e pela Biblioteca (19).',
             [('Tamanho:', '360×480'), ('Some ao clicar fora:', 'não')])
    b += step('', 'Exportar e seguir',
              ['A lista rola (barra fina à direita); a busca destaca os trechos encontrados.'],
              done({'search': 'A', 'format': 'B', 'export': 'C', 'copy': 'D', 'newrec': 'E', 'open': 'F'}), '15 · Concluído · 360×480',
              items=[('A', 'busca no texto'), ('B', 'knob: TXT · SRT · VTT · MD'), ('C', 'SAVE'),
                     ('D', 'COPY'), ('E', 'NEW REC: volta ao Idle'), ('F', 'abre o vídeo ou a pasta')],
              alt='O que acontece ao clicar num trecho (abrir o vídeo naquele tempo?) não está definido.')
    b += states('Outros estados')
    b += step('', 'Idioma incerto', ['Abaixo de 50% de certeza, uma faixa avisa sem bloquear.'],
              done({'rerun': 'G'}, lang_banner=True), '15 · Concluído · idioma incerto', items=[('G', 'Re-run as…: escolhe o idioma e transcreve de novo')])
    b += gap()
    b += step('', 'Busca sem resultado', ['A lista dá lugar a uma frase curta.'], done(search='roadmapp'), '15 · Concluído · sem resultado')
    b += gap()
    b += step('', 'Avisos', ['SAVE e COPY confirmam com um aviso de sucesso; o de SAVE tem “Show”.'],
              toast('success', 'Saved transcript.srt', 'In ~/Movies/KEYREC/2026-11.', 'Show', {'action': 'H'})
              + toast('success', 'Copied 1,842 words', 'The transcript is on the clipboard.'),
              'Avisos de sucesso', items=[('H', 'Show: mostra o arquivo na pasta')])
    b += path('Fim da <b>14 Transcrevendo</b>; Open last transcript (<b>02</b>); uma gravação da <b>19 Biblioteca</b>.',
              f'<b>05 Idle</b> (NEW REC), <b>17 Settings</b> ({GEAR}) ou <b>14</b> (Re-run).')
    b += src_line('DESIGN_SPEC §3.8, §4.7 · plano 03 §3.2, §6 · plano 04 §2.3.')
    return b


# ====================================================================== 16 concluído: falha
def j16_concluido_falha():
    b = head(kicker(16), 'Concluído sem transcrição',
             'Quando o whisper ou o ffmpeg falham, o vídeo fica salvo e a tela diz o que houve. SAVE e COPY ficam desativados; '
             'NEW REC, o vídeo e a pasta continuam.',
             [('Tamanho:', '360×480'), ('Some ao clicar fora:', 'não')])
    b += step('', 'Falha na transcrição', ['Duas teclas na mesma escala (act, 36 px): USE A SMALLER MODEL (neutra) é a alternativa; RETRY (azul, ação principal) vem por último, como nos avisos com decisão, e transcreve de novo com o mesmo modelo.'],
              done({'retry': 'A', 'smaller': 'B', 'newrec': 'C'}, state='failed'), '16 · Concluído · falha',
              items=[('A', 'RETRY: volta a 14 (azul, primária)'), ('B', 'USE A SMALLER MODEL: abre a lista de modelos em 17 (neutra)'), ('C', 'NEW REC')])
    b += states('Áudio não extraído')
    b += step('', 'ffmpeg falhou', ['Os arquivos parciais ficam guardados para tentar de novo.'],
              done(state='noaudio'), '16 · Concluído · sem áudio')
    b += path('<b>14 Transcrevendo</b> com erro.', '<b>14</b> (RETRY), <b>17 Settings</b> ou <b>05 Idle</b>.')
    b += src_line('plano 02 §8 · plano 04 §2.3 (T_ERROR vai ao Concluído com marca de erro) · Fluxo7Erros.')
    return b


# ====================================================================== 17 settings
def j17_settings():
    b = head(kicker(17), 'Settings',
             'Uma tela só, que rola. Cada mudança vale na hora; Back volta para a tela de onde veio. Não abre durante a gravação: '
             'o item Settings do menu do ícone fica desativado (02).',
             [('Tamanho:', '360×520, rola'), ('Some ao clicar fora:', 'não')])
    b += step('', 'Topo: modelo, idioma e atalhos', ['Modelos com ✓ já estão no computador; GET baixa.'],
              settings({'row_base': 'A', 'get_small': 'B', 'language': 'C', 'k_start': 'D'}, medium='dl'), '17 · Settings · topo',
              items=[('A', 'modelo escolhido'), ('B', 'GET: baixa'), ('C', 'idioma (lista em 18)'), ('D', 'clique para gravar outro atalho')])
    b += states('Rolado até o fim')
    b += step('', 'Saída, geral, biblioteca e sobre', ['Pasta, formato e qualidade; pinos, idioma do app e os knobs; os atalhos para a biblioteca e o Sobre.'],
              settings({'change': 'E', 'countdown': 'F', 'library': 'G', 'about': 'H'}, view='bottom', medium='get'),
              '17 · Settings · fim',
              items=[('E', 'CHANGE: abre o seletor de pastas do sistema'), ('F', 'knobs Countdown e Theme'),
                     ('G', 'Recordings: abre 19 Biblioteca'), ('H', 'KEYREC 1.0.0: abre 20 Sobre')],
              alt='Biblioteca e Sobre vêm do plano 04 (abas de Settings). Aqui são subtelas com Back, para manter a tela única da spec.')
    b += path(f'{GEAR} no <b>05 Idle</b> ou no <b>15 Concluído</b>; Settings… no menu do ícone (<b>02</b>).',
              'Back: a tela de origem. <b>18</b> (listas e atalhos), <b>19 Biblioteca</b>, <b>20 Sobre</b>.')
    b += src_line('DESIGN_SPEC §4.8 · plano 03 §3.2 · plano 04 §2.3, §4.4, §5.3.')
    return b


# ====================================================================== 18 settings: listas, atalhos e downloads
def j18_settings_ajustes():
    b = head(kicker(18), 'Settings: listas, atalhos e downloads',
             'Os estados de Settings que mudam uma linha: lista aberta, gravação de atalho, conflito e erros de download.',
             [('Tamanho:', '360×520'), ('Teclado:', 'esc fecha a lista ou cancela o atalho')])
    b += step('', 'Lista de idiomas', ['Busca no topo, os recentes primeiro e depois os 99 idiomas. O ✓ marca o atual.'],
              settings({'language': 'A', 'lpt': 'B'}, medium='get', overlay=language_menu({'lsearch': 'C'})), '18 · Settings · idiomas',
              items=[('A', 'seletor aberto'), ('B', 'escolhe o idioma'), ('C', 'digite para filtrar')])
    b += gap()
    b += step('', 'Gravar outro atalho', ['O campo espera a combinação; esc cancela e mantém a anterior.'],
              settings({'k_pause': 'D'}, view=262, medium='get', rec_pause=True), '18 · Settings · atalho',
              items=[('D', 'aperte a nova combinação')])
    b += gap()
    b += step('', 'Atalho em conflito', ['Quando outro app já usa a combinação, a linha ganha a legenda de aviso.'],
              settings(view=262, medium='get', warn_start='In use by another app. Pick another combo.'), '18 · Settings · conflito')
    b += gap()
    b += step('', 'Formato de saída', ['MP4 ou WebM. A qualidade usa o mesmo tipo de lista: High, Medium ou Low.'],
              settings({'fmp4': 'E'}, view=456, medium='get', overlay=format_menu(top=FORMAT_TOP)), '18 · Settings · formato',
              items=[('E', 'MP4 (padrão da spec)')])
    b += gap()
    b += step('', 'Downloads de modelo', ['Baixando, sem espaço e arquivo corrompido. O ✕ cancela e a linha volta a GET.'],
              settings({'cancel_small': 'F'}, small='dl', medium='getdis', large='get',
                       msgs={'medium': ('Needs 1.7 GB free. 1.1 GB left on this disk.', 'warning'),
                             'large-v3': ('Download was damaged and removed. Try again.', 'danger')}),
              '18 · Settings · modelos', items=[('F', '✕: cancela o download')])
    b += path('<b>17 Settings</b>.', '<b>17 Settings</b>, com a mudança aplicada.')
    b += src_line('DESIGN_SPEC §3.9, §4.8 · plano 03 §3.2, §4 · plano 04 §3.3 · divergência: plano 02 grava WebM por padrão.')
    return b


FORMAT_TOP = 172


# ====================================================================== 19 biblioteca
def j19_biblioteca():
    b = head(kicker(19), 'Biblioteca',
             'Todas as gravações, com busca no texto das transcrições. Abre por Recordings em Settings. Clicar numa linha abre o Concluído dela.',
             [('Tamanho:', '360×520'), ('Some ao clicar fora:', 'não')])
    b += step('', 'Lista', ['Agrupada por data. A linha mostra duração, palavras e idioma, ou o que falta.'],
              library({'search': 'A', 'row0': ('B', 'l'), 'more1': 'C', 'folder': 'D'}), '19 · Biblioteca · 360×520',
              items=[('A', 'busca nos nomes e nas transcrições'), ('B', 'linha: abre 15 Concluído'), ('C', '⋯: ações da gravação'),
                     ('D', 'abre a pasta de saída')])
    b += states('Outros estados')
    b += step('', 'Ações', ['Apagar manda para a Lixeira, nunca apaga direto.'],
              library({'mrerun': 'E', 'mtrash': 'F'}, menu_open=True), '19 · Biblioteca · ações',
              items=[('E', 'Re-transcribe…: escolhe modelo e idioma'), ('F', 'Move to Trash')])
    b += gap()
    b += step('', 'Vazia', ['Antes da primeira gravação.'], library(empty=True), '19 · Biblioteca · vazia')
    b += path('Recordings em <b>17 Settings</b>.', '<b>15 Concluído</b> da gravação, <b>14</b> (Re-transcribe) ou Back para <b>17</b>.')
    b += src_line('plano 04 §4.2, §4.4. A spec não tem biblioteca; esta tela é proposta a partir do plano.')
    return b


# ====================================================================== 20 sobre
def j20_sobre():
    b = head(kicker(20), 'Sobre e atualizações',
             'Versão, canal e atualizações. O app confere ao abrir e a cada 6 h, baixa em segundo plano e nunca instala durante uma gravação.',
             [('Tamanho:', '360×440'), ('Some ao clicar fora:', 'não')])
    b += step('', 'Em dia', ['CHECK NOW confere na hora.'], about({'check': 'A', 'channel': 'B'}), '20 · Sobre · em dia',
              items=[('A', 'CHECK NOW'), ('B', 'canal: Stable ou Beta')])
    b += states('Atualização pronta')
    b += step('', 'Reiniciar para atualizar', ['As novidades aparecem antes de reiniciar.'],
              about({'restart': 'C'}, state='available'), '20 · Sobre · atualização',
              items=[('C', 'fecha, instala e abre de novo')],
              alt='Linux com deb ou rpm: só avisa; a atualização vem do gerenciador de pacotes.')
    b += path('KEYREC em <b>17 Settings</b>.', 'Back para <b>17 Settings</b>; ao reiniciar, <b>05 Idle</b>.')
    b += src_line('plano 04 §5.3, §5.5. A spec não tem esta tela; é proposta a partir do plano.')
    return b


CARDS = {
    'Jornada01Bandeja': (j01_bandeja, 'Tela 01: ícone na bandeja, o primeiro contato'),
    'Jornada02MenuIcone': (j02_menu_icone, 'Tela 02: menu do ícone na bandeja'),
    'Jornada03Permissoes': (j03_permissoes, 'Tela 03: permissões na primeira execução no macOS'),
    'Jornada04PrimeiroModelo': (j04_primeiro_modelo, 'Tela 04: modelo na primeira execução no Windows e Linux'),
    'Jornada05Idle': (j05_idle, 'Tela 05: Idle, a tela inicial'),
    'Jornada06IdleAvisos': (j06_idle_avisos, 'Tela 06: avisos e bloqueios no Idle'),
    'Jornada07Sources': (j07_sources, 'Tela 07: Sources, o que gravar'),
    'Jornada08Regiao': (j08_regiao, 'Tela 08: recorte da região'),
    'Jornada09Contagem': (j09_contagem, 'Tela 09: contagem antes de gravar'),
    'Jornada10Gravando': (j10_gravando, 'Tela 10: pílula de gravação'),
    'Jornada11Descartar': (j11_descartar, 'Tela 11: confirmação ao descartar'),
    'Jornada12GravandoAvisos': (j12_gravando_avisos, 'Tela 12: avisos durante a gravação'),
    'Jornada13Pausado': (j13_pausado, 'Tela 13: pílula pausada'),
    'Jornada14Transcrevendo': (j14_transcrevendo, 'Tela 14: transcrevendo'),
    'Jornada15Concluido': (j15_concluido, 'Tela 15: transcrição pronta'),
    'Jornada16ConcluidoFalha': (j16_concluido_falha, 'Tela 16: concluído sem transcrição'),
    'Jornada17Settings': (j17_settings, 'Tela 17: Settings'),
    'Jornada18SettingsAjustes': (j18_settings_ajustes, 'Tela 18: listas, atalhos e downloads em Settings'),
    'Jornada19Biblioteca': (j19_biblioteca, 'Tela 19: biblioteca de gravações'),
    'Jornada20Sobre': (j20_sobre, 'Tela 20: sobre e atualizações'),
}


def attrs(subtitle, height):
    assert '--' not in subtitle
    return f'group="{GROUP}" width=700 height={height} page subtitle="{subtitle}"'


def measure(name, html, theme):
    OUT.mkdir(parents=True, exist_ok=True)
    src = OUT / f'{name}-{theme}.probe.html'
    src.write_text(render.page(theme, html, probe=True), encoding='utf-8')
    dom = render.edge(['--window-size=726,993', '--dump-dom', src.as_uri()], OUT / f'_edge-profile-{__import__("os").getpid()}').stdout.decode('utf-8', 'replace')
    m = re.search(r'<pre id="probe-out"[^>]*>(.*?)</pre>', dom, re.S)
    if not m:
        raise SystemExit(f'{name} {theme}: probe did not run')
    txt = m.group(1).replace('&quot;', '"').replace('&gt;', '>').replace('&lt;', '<').replace('&amp;', '&')
    return json.loads(txt)


def shoot(name, html, theme, height):
    src = OUT / f'{name}-{theme}.html'
    src.write_text(render.page(theme, html), encoding='utf-8')
    png = OUT / f'{name}-{theme}.png'
    render.edge([f'--window-size=700,{height}', f'--screenshot={png}', src.as_uri()], OUT / f'_edge-profile-{__import__("os").getpid()}')


def main(names):
    for name in names or CARDS:
        fn, subtitle = CARDS[name]
        body = fn()
        draft = card(attrs(subtitle, 1200), body, CSS)
        data = {t: measure(name, draft, t) for t in ('light', 'dark')}
        height = max(d['h'] for d in data.values())
        html = card(attrs(subtitle, height), body, CSS)
        d = PROJ / name
        d.mkdir(parents=True, exist_ok=True)
        (d / 'preview.html').write_text(html, encoding='utf-8', newline='\n')
        readme = (f'# {name}\n\n{subtitle}. Parte da seção **Jornada**: uma tela por cartão, na ordem em que o usuário as encontra.\n\n'
                  'Gerado por `design-system/gerador-fluxos/jornada.py`.\n')
        (d / 'README.md').write_text(readme, encoding='utf-8', newline='\n')
        print(f'{name}: height {height} (light {data["light"]["h"]}, dark {data["dark"]["h"]}), '
              f'{(d / "preview.html").stat().st_size} bytes')
        for t, dd in data.items():
            for s in dd['issues'][:20]:
                print(f'   [{t}] {s}')
        for t in ('light', 'dark'):
            shoot(name, html, t, height)


if __name__ == '__main__':
    main(sys.argv[1:])
