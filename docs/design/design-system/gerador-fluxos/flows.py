"""Content of the flow cards (pt-BR). Behaviour comes from DESIGN_SPEC v1.2, the prototype's Live
mode and docs/plan; anything none of them draws is marked "Não desenhado"."""
from kit import UNDO, arrow_svg, back, card, fork, go, head, nd, note, shot, side_step, sources as src_line, step
from screens import (countdown, discard_confirm, done, ic, idle, kc, menu, menubar, permissions, pill, processing, region,
                     settings, sources, toast, tray_svg, toggle, meter, hit, _keys, _model)

K = lambda t: f'<span class="fx-k">{t}</span>'  # keyboard text inside running copy
# the settings button of the design system (sliders icon), used inline instead of a gear glyph
GEAR = ic('sliders').replace('class="ic"', 'class="ic fx-inl"').replace('aria-hidden="true"', 'role="img" aria-label="Settings"')


def sec(title):
    return f'<div class="fx-sep"></div><h3 class="fx-h">{title}</h3>'


def dock(*items, pill_under=False):
    cls = 'fx-dock pill-under' if pill_under else 'fx-dock'
    return f'<div class="{cls}">{"".join(items)}</div>'


# ====================================================================== 1. abrir
def flow_abrir():
    b = head('Fluxo 1 · Abrir o app', 'Abrir o KEYREC: onde clicar e o que aparece',
             'Onde clicar para abrir, qual tela vem primeiro e o que dá para fazer a partir dela.',
             [('Começa:', 'ícone na bandeja ou atalho'), ('Termina:', '01 Idle, pronto para gravar')])

    b += step('1', 'Clique no ícone do KEYREC',
              ['<b>macOS:</b> na barra de menus. <b>Windows:</b> na área de notificação (o pop-up abre acima da barra de tarefas).'],
              menubar({'tray': '1'}) + '<div style="height:6px"></div>' + menubar({'tray': '1'}, os='win'),
              'Barra de menus (macOS) · área de notificação (Windows)',
              alt=f'Também abrem o pop-up: o atalho {K("⌘⇧K")} ({K("Ctrl+Shift+K")} no Windows e Linux), que mostra e esconde; '
                  'e abrir o app de novo (só existe uma instância).')
    b += '<div style="height:18px"></div>'
    b += side_step('', 'Botão direito no ícone',
                   ['Abre um menu. No Linux o clique no ícone não é confiável, então esse menu é o caminho principal.'],
                   nd('Menu do ícone (menu do sistema operacional)',
                      'Itens: <b>Start/Stop · Pause · Open last transcript · Settings · Quit</b>.',
                      'DESIGN_SPEC §5 · plano 04 §3.2'))
    b += go('o app carrega as configurações e confere as permissões')
    b += ('<div class="fx-choose"><h3>Qual tela abre primeiro?</h3><div>'
          '<p><b>Primeira vez no macOS, ou falta uma permissão</b>09 Permissões (Fluxo 2)</p>'
          '<p><b>Primeira vez no Windows ou Linux</b>Escolha do modelo, não desenhada (Fluxo 2)</p>'
          '<p><b>Tudo certo</b>01 Idle (passo 2, abaixo)</p></div></div>')
    b += go('tudo certo: o pop-up abre sob o ícone')
    b += step('2', 'Primeira tela: 01 Idle',
              ['O pop-up fica ancorado sob o ícone, com 8 px de folga (no Windows, acima da barra de tarefas).',
               'Se você arrastar a janela pelo cabeçalho, a posição é lembrada por monitor.'],
              dock(menubar(state='open'), idle()), 'Barra de menus + 01 · Idle · 360×236')
    b += go('daqui você escolhe o próximo passo')
    b += step('3', 'A partir do Idle', ['Onde clicar na tela inicial. Os pinos MIC e SYS (chaves liga e desliga) também funcionam aqui.'],
              idle({'rec': 'A', 'source': 'B', 'settings': 'C', 'close': 'D'}), '01 · Idle',
              items=[('A', 'REC: começa a gravar (Fluxo 5)'), ('B', 'linha da fonte: tela, janela ou região (Fluxo 4)'),
                     ('C', f'{GEAR}: configurações (Fluxo 3)'), ('D', '✕: esconde o pop-up')],
              alt='Um clique fora também esconde. Settings, Transcrevendo e Concluído não somem assim. '
                  'Para sair de vez: menu do ícone › Quit.')
    b += back('escondido? ícone ou ⌘⇧K mostra de novo (passo 1)')
    b += src_line('DESIGN_SPEC §4.1, §4.9, §5 · protótipo, modo Live · plano 04 §2.3, §3.2, §3.3.')
    css = ('.fx-choose{padding:12px 14px 14px;border-radius:14px;background:var(--surface-raised);box-shadow:0 0 0 .5px var(--fx-edge)}'
           '.fx-choose h3{font:600 12.5px/18px var(--font-ui);margin-bottom:10px!important}'
           '.fx-choose>div{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}'
           '.fx-choose p{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:10px;box-shadow:0 0 0 1px var(--fx-edge);color:var(--fx-ink2);font-size:11.5px;line-height:16px}'
           '.fx-choose p b{color:var(--fx-ink)}')
    return b, css


# ====================================================================== 2. primeira execução
def flow_primeira_vez():
    b = head('Fluxo 2 · Primeira execução', 'Liberar as permissões e começar',
             'Só na primeira vez, ou quando uma permissão for revogada. No macOS são duas permissões; no Windows e Linux, a escolha do modelo.',
             [('Começa:', 'abrir o app (Fluxo 1)'), ('Termina:', '01 Idle')])
    b += '<h3 class="fx-h">No macOS</h3>'
    b += step('1', 'ALLOW em Screen Recording',
              ['A primeira tela é <b>09 Permissões</b>. CONTINUE fica desativado até as duas permissões.',
               'Clique em <b>ALLOW</b> na linha Screen Recording.'],
              permissions({'allow_screen': '1'}) + toast('info', 'Opening System Settings', 'Privacy &amp; Security › Screen Recording'),
              '09 · Permissões · 360×368')
    b += go('o macOS abre os Ajustes (fora do app); o KEYREC confere o status a cada 1 s')
    b += step('2', 'ALLOW em Microphone',
              ['Screen Recording já mostra <b>✓ Granted</b>. O macOS exige reabrir o app depois dessa permissão, por isso '
               'aparece <b>Relaunch KEYREC</b> no rodapé.', 'Clique em <b>ALLOW</b> na linha Microphone.'],
              permissions({'allow_mic': '2'}, screen=True, foot='relaunch')
              + toast('info', 'Opening System Settings', 'Privacy &amp; Security › Microphone'),
              '09 · Permissões · tela liberada',
              alt='A spec manda o ALLOW abrir os Ajustes do Sistema; o plano 02 cita o pedido nativo do macOS para o microfone.')
    b += go('microfone liberado: ✓ Granted')
    b += step('3', 'Relaunch KEYREC', ['Clique na tecla azul. O app fecha e abre de novo.'],
              permissions({'relaunch': '3'}, screen=True, mic=True, foot='relaunch'),
              '09 · Permissões · falta reabrir',
              alt='A ordem é livre: dá para reabrir antes de liberar o microfone; nesse caso CONTINUE segue desativado. '
                  'Pelo plano 04, com tudo liberado o app poderia abrir direto no Idle; o protótipo volta a esta tela.')
    b += go('o app reabre na tela de permissões')
    b += step('4', 'CONTINUE', ['Com as duas permissões, a tecla verde fica ativa. Clique nela.'],
              permissions({'continue': '4'}, screen=True, mic=True, foot='continue'),
              '09 · Permissões · completo')
    b += go('abre 01 Idle com o aviso “You’re all set”')
    b += step('5', 'Pronto', ['Daqui você já pode gravar (Fluxo 5) ou configurar (Fluxo 3).'],
              idle() + toast('success', 'You’re all set', 'Nothing leaves your computer'),
              '01 · Idle + aviso')

    b += sec('No Windows e Linux')
    b += side_step('', 'Sem tela de permissões',
                   ['A spec pula direto para a escolha do modelo: uma versão menor da lista de 08 Settings, com <b>base</b> recomendado. Depois, 01 Idle.'],
                   nd('Escolha do modelo na primeira execução',
                      'A lista reduzida, com “base” recomendado, e como se confirma a escolha.', 'DESIGN_SPEC §4.9'),
                   alt='O plano 04 descreve aqui um checklist por sistema (microfone, nota do PipeWire no Linux). A spec prevalece.')
    b += src_line('DESIGN_SPEC §4.9 · protótipo, modo Live · plano 01 §5 · plano 02 §3 · plano 04 §2.3.')
    return b, ''


# ====================================================================== 3. configurar
def flow_configurar():
    b = head('Fluxo 3 · Configuração, parte 1 de 2', 'Abrir Settings, escolher o modelo e o idioma',
             'Settings é uma tela só, que rola (360×520). Não há botão Salvar: cada escolha vale na hora e Back conclui.',
             [('Entradas:', f'{GEAR} no Idle ou no Concluído, ou menu do ícone'), ('Continua:', 'parte 2, atalhos, saída e geral'),
              ('', 'Bloqueado durante a gravação')])
    b += step('1', f'Clique em {GEAR}', ['No cabeçalho do <b>01 Idle</b>, o botão de ajustes.'], idle({'settings': '1'}), '01 · Idle',
              alt=f'Também abrem Settings: o {GEAR} de 07 Concluído (o Back volta para ele) e o menu do ícone › Settings (menu não desenhado).')
    b += go('abre 08 Settings')
    b += step('2', 'Escolha o modelo', ['Os modelos com a tecla verde <b>OK</b> já estão no computador. Para baixar outro, clique em <b>GET</b>.'],
              settings({'row_base': 'A', 'get_small': '2'}, medium='get'), '08 · Settings · 360×520, topo',
              items=[('A', 'linha com OK: um clique seleciona o modelo'), ('2', 'GET: baixa o modelo')])
    b += go('clique em GET')
    b += step('3', 'Acompanhe o download', ['A linha mostra a barra e o percentual. Ao terminar, GET vira a tecla <b>OK</b> e aparece o aviso abaixo.'],
              settings({'cancel_small': 'A'}, small='dl', medium='get') + toast('info', 'Model ready', 'small · runs on this device'),
              '08 · Settings · baixando', items=[('A', '✕ cancela e a linha volta a mostrar GET')],
              alt='Falta de espaço ou arquivo inválido: tela de erro não desenhada.')
    b += go('agora o idioma')
    b += step('4', 'Idioma e tradução', ['<b>Language</b> começa em Auto-detect; abra para fixar um idioma.'],
              settings({'language': '4', 'translate': 'A'}, medium='get') + nd('Lista de idiomas aberta', 'O seletor existe; a lista e a busca de idiomas não.', 'DESIGN_SPEC §4.8 · plano 03 §4.1'),
              '08 · Settings · idioma', items=[('A', 'Translate to English: pino liga e desliga a tradução')])
    b += back('parte 2: atalhos, saída, opções gerais e Back')
    b += src_line('DESIGN_SPEC §4.8, §5 · protótipo, modo Live · plano 03 §3.2, §4 · plano 04 §2.3.')
    return b, ''


def flow_opcoes():
    b = head('Fluxo 3 · Configuração, parte 2 de 2', 'Atalhos, saída, opções gerais e concluir',
             'Continua na mesma tela 08 Settings: role até o que precisa e termine com Back.',
             [('Começa:', '08 Settings (parte 1)'), ('Termina:', 'Back, na tela de origem')])
    b += step('5', 'Clique no atalho que quer mudar',
              ['Clique no conjunto de teclas da ação.', 'A legenda amarela avisa que a combinação também é usada em outro lugar.'],
              settings({'k_pause': '5'}, medium='get', warn_pause='Also used for Page Setup in some apps'),
              '08 · Settings · atalhos',
              alt=f'Padrões: Start/Stop {K("⌘⇧R")}, Pause/Resume {K("⌘⇧P")}, Marker {K("⌘⇧M")} (Ctrl no Windows e Linux).')
    b += go('o campo vira “Press keys…”')
    b += step('6', 'Pressione a nova combinação',
              ['Um modificador mais uma tecla. Salva na hora e mostra o aviso.', f'{K("Esc")} ou um clique fora cancela.'],
              settings(medium='get', rec_pause=True) + toast('success', 'Shortcut updated', '⌃ ⇧ O'),
              '08 · Settings · gravando atalho',
              alt='Mostrar/esconder (⌘⇧K) não aparece nesta lista: trocar esse atalho não está desenhado.')
    b += go('role a tela para baixo')
    b += step('7', 'Pasta e formato de saída', ['Clique em <b>CHANGE</b> para escolher outra pasta no seletor do sistema.'],
              settings({'change': '7', 'format': 'A', 'quality': 'B'}, view='bottom', medium='get')
              + nd('Seletor de pasta e listas de Format e Quality', 'A pasta usa o seletor do próprio sistema; as opções de cada lista não estão definidas.', 'DESIGN_SPEC §4.8'),
              '08 · Settings · rolado', items=[('A', 'Format: formato do vídeo (MP4)'), ('B', 'Quality: qualidade (High)')],
              alt='O plano 02 prevê WebM como padrão e “Export MP4” à parte; a spec mostra o seletor com MP4.')
    b += go('opções gerais, na mesma tela')
    b += step('8', 'Opções gerais', ['Ligue, desligue ou escolha.'],
              settings({'launch': 'A', 'theme': 'B', 'countdown': 'C', 'hide': 'D'}, view='bottom', medium='get'),
              '08 · Settings · rolado',
              items=[('A', 'Launch at login: abre junto com o sistema'), ('B', 'Theme: knob Auto, Light ou Dark'),
                     ('C', 'Countdown: knob off, 3, 5 ou 10 s'), ('D', 'Hide pop-up in capture: pop-up fora do vídeo')],
              alt='Os knobs giram com arrasto, setas ou clique no valor. Os valores do Countdown seguem o plano 02 (0, 3, 5 e 10 s).')
    b += go('não há botão Salvar: já está valendo')
    b += step('9', 'Back para concluir', ['Clique em <b>Back</b>, no topo.'],
              settings({'back': '9'}, small='ok', medium='get'), '08 · Settings',
              alt='Settings não some com um clique fora.')
    b += back('volta para 01 Idle ou 07 Concluído, de onde você veio')
    b += '<div style="height:18px"></div>'
    b += nd('Itens dos planos que a spec não desenha',
            'Abas (Geral, Áudio, Transcrição, Atalhos, Armazenamento, Sobre), Biblioteca com busca, atualizações e idioma da interface.',
            'plano 04 §4.4, §5.3, §5.5 · BACKLOG UI-10', full=True)
    b += src_line('DESIGN_SPEC §3, §4.8, §5 · protótipo, modo Live · plano 02 §1, §4 · plano 04 §2.3, §3.3, §4.4.')
    return b, ''


# ====================================================================== 4. fontes
def flow_fontes():
    b = head('Fluxo 4 · Fonte de captura', 'Escolher o que gravar e o áudio',
             'A fonte é escolhida antes de gravar, pela linha de resumo do Idle. REC grava o que está no resumo.',
             [('Começa:', '01 Idle, linha da fonte'), ('Termina:', '01 Idle com o resumo novo')])
    b += step('1', 'Clique na linha da fonte', ['<b>Screen · Display 1 ▾</b> abre a escolha de fonte.'],
              idle({'source': '1', 'mic': 'A', 'sys': 'A'}), '01 · Idle',
              items=[('A', 'MIC e SYS também ligam e desligam direto daqui')])
    b += go('abre 02 Sources')
    b += step('2', 'Escolha o tipo e o alvo', ['<b>SCREEN</b> já vem marcado e mostra os monitores. Clique na miniatura que quer gravar.'],
              sources({'screen': 'A', 'window': 'B', 'region': 'C', 'thumb1': '2'}), '02 · Sources · 360×428',
              items=[('A', 'SCREEN: um monitor inteiro'), ('B', 'WINDOW: uma janela'), ('C', 'REGION: um retângulo da tela')])

    win = step('B', 'Escolha a janela', ['As miniaturas viram as janelas abertas, com o título embaixo (no protótipo, seis; a grade rola sozinha). Clique em uma.'],
               sources({'thumb1': 'B'}, mode='window'), '02 · Sources · janelas')
    reg = ('<div class="fx-wide"><div class="fx-text" style="max-width:600px"><h3><span class="fx-num">C</span><span>Desenhe a região</span></h3>'
           '<p>O pop-up some e uma camada cobre a tela inteira. O tamanho aparece no canto da seleção.</p>'
           f'<ol><li><span class="fx-tag">C1</span><span>arraste para marcar a área</span></li>'
           f'<li><span class="fx-tag">C2</span><span>{K("Enter")} confirma (no protótipo, duplo clique também)</span></li>'
           f'<li><span class="fx-tag">C3</span><span>{K("Esc")} cancela</span></li></ol></div>'
           + shot(region({'drag': 'C1', 'enter': 'C2', 'esc': 'C3'}), '02b · Região · camada em tela cheia, 1440×900') + '</div>')
    # A tela de Sources com a área na miniatura está na Jornada 07 (este cartão já passa de 4000 px com ela).
    reg += go('C2: Enter volta para 02 Sources com a área na miniatura do monitor (Jornada 07); DONE leva ao Idle, cujo REC grava a área')
    reg += step('C4', 'Resumo com a região', ['Depois do DONE em Sources, o Idle mostra o tamanho marcado.'],
                idle(source=('Region', '640 × 400')), '01 · Idle')
    reg += back('C3: Esc volta para 02 Sources, sem mudar nada')
    reg += '<div style="height:12px"></div>'
    reg += nd('Ajustes finos da região',
              'Alças para redimensionar a seleção e, no Wayland, o recorte sobre uma imagem parada do portal.',
              'plano 02 §3, §6', full=True)
    b += fork('Os outros dois tipos de captura', [('WINDOW', win), ('REGION', reg)])

    b += go('com o tipo escolhido, confira o áudio na mesma tela')
    b += step('3', 'Confira o áudio', ['O medidor mostra o nível ao vivo. Desligada, a fonte fica com o medidor apagado.'],
              sources({'amic_dev': 'A', 'amic': 'B', 'asys': 'C'}), '02 · Sources · áudio',
              items=[('A', '▾ troca o dispositivo (lista não desenhada)'), ('B', 'pino: liga ou desliga o microfone'),
                     ('C', 'pino: liga ou desliga o áudio do sistema')],
              alt='Sem suporte a áudio do sistema, o pino fica desativado com uma explicação (plano 02 §8). A explicação não está desenhada.')
    b += go('confirme')
    b += step('4', 'DONE ou Back', ['Os dois voltam para o Idle.'], sources({'done': '4', 'back': '4'}), '02 · Sources')
    b += go('volta ao 01 Idle')
    b += step('5', 'Pronto: clique em REC', ['O resumo mostra a escolha. A gravação continua no Fluxo 5.'],
              idle({'rec': '5'}, source=('Window', 'Terminal')), '01 · Idle',
              alt='Divergência: no plano 04 o REC abre a escolha de fonte (salvo com “lembrar fonte”). A spec e o protótipo gravam direto o que está no resumo.')
    b += src_line('DESIGN_SPEC §3.4, §4.2, §5 · protótipo, modo Live · plano 02 §6, §8 · plano 04 §2.3.')
    return b, ''


# ====================================================================== 5. gravar
def flow_gravar():
    b = head('Fluxo 5 · Gravação', 'Gravar: abrir, iniciar, pausar, marcar e parar',
             'Do ícone na bandeja até o clique em parar. Durante a gravação o pop-up vira uma pílula pequena.',
             [('Começa:', 'ícone na bandeja ou ⌘⇧R'), ('Termina:', '06 Transcrevendo (Fluxo 6)')])
    b += step('1', 'Abra o pop-up', ['Clique no ícone do KEYREC na barra de menus ou na área de notificação.'],
              menubar({'tray': '1'}), 'Barra de menus',
              alt=f'Ou use {K("⌘⇧K")} ({K("Ctrl+Shift+K")}).')
    b += go('o pop-up abre sob o ícone, já em 01 Idle')
    b += step('2', 'Clique em REC',
              ['A primeira tela é <b>01 Idle</b>. Confira a fonte e o áudio no resumo (para trocar, Fluxo 4) e clique na tecla vermelha.'],
              dock(menubar(state='open'), idle({'rec': '2'})), 'Barra de menus + 01 · Idle',
              alt=f'Sem abrir o pop-up: {K("⌘⇧R")} ({K("Ctrl+Shift+R")}) ou menu do ícone › Start/Stop.')
    b += go('começa a contagem 3 · 2 · 1')
    b += step('3', 'Contagem regressiva', ['Cada número é uma tecla que afunda uma vez por segundo. Não precisa clicar.'],
              countdown({'esc': 'A'}), '03 · Contagem · 360×220',
              items=[('A', 'esc (ou a tecla Esc) cancela')],
              alt='Nos últimos 200 ms o pop-up some, para não aparecer no vídeo (a menos que “Hide pop-up in capture” esteja desligado). '
                  'A duração se ajusta em Settings › Countdown.')
    b += back('Esc volta para 01 Idle (passo 2)')
    b += go('a contagem termina sozinha')
    b += step('4', 'Gravando',
              ['O pop-up vira a pílula <b>04 Gravando</b>, no topo e ao centro, 12 px abaixo da barra de menus. '
               'O ícone ganha o ponto vermelho e o tempo (no macOS).'],
              dock(menubar(state='recording', time='12:47'), pill({'pause': 'A', 'stop': 'B', 'more': 'C'}), pill_under=True),
              'Barra de menus + 04 · Pílula · 280×48',
              items=[('A', f'II pausa ({K("⌘⇧P")})'), ('B', f'■ para ({K("⌘⇧R")})'), ('C', '⋯ mudo, marcador e descartar')],
              alt='A pílula não aparece no vídeo (padrão), não some com clique fora e pode ser arrastada pelo fundo. '
                  'Settings fica bloqueado enquanto grava ou pausa.')

    pause = step('A', 'Clique em II: pausado',
                 [f'<b>05 Pausado</b>: a luz do ■ apaga, o tempo pisca e o medidor fica vazio. Clique no <b>▶</b> (ou {K("⌘⇧P")}) para retomar.',
                  'O ■ também para direto daqui.'],
                 pill({'resume': 'A'}, paused=True), '05 · Pausado · 280×48')
    pause += back('▶ volta ao passo 4')

    more = step('C', 'Clique em ⋯', ['O menu abre logo abaixo da pílula.'],
                pill({'more': 'C'}, menu_open=True) + menu({'mutemic': 'C1', 'mutesys': 'C1', 'marker': 'C2', 'discard': 'C3'}),
                'Pílula + menu',
                items=[('C1', 'Mute mic ou Mute system'), ('C2', f'Add marker ({K("⌘⇧M")})'), ('C3', 'Discard')],
                alt=f'{K("Esc")} fecha o menu (protótipo).')
    more += '<div style="height:20px"></div>'
    more += step('C1', 'Silenciar uma fonte',
                 ['A gravação continua. Na próxima abertura do menu o item aparece como <b>Unmute</b>.'],
                 menu(mute_mic='Unmute mic'), 'Menu depois de “Mute mic”',
                 alt='Como a pílula indica uma única fonte muda não está desenhado (o medidor une as duas).')
    more += '<div style="height:20px"></div>'
    more += step('C2', 'Marcar o momento', ['Aparece o aviso e a gravação segue.'],
                 toast('info', 'Marker added', 'at 12:47'), 'Aviso (some em 4 s)')
    more += back('C1 e C2: a gravação segue (passo 4)')
    more += '<div style="height:20px"></div>'
    more += step('C3', 'Descartar', ['Uma pergunta logo abaixo da pílula confirma. DISCARD volta ao <b>01 Idle</b> sem salvar nada.'],
                 discard_confirm() + idle() + toast('warning', 'Recording discarded', 'Nothing was saved'), 'Confirmação + 01 · Idle + aviso',
                 alt='O ✕ (Keep recording) ou Esc mantém a gravação (Jornada11Descartar).')
    more += back('C3 volta ao passo 2')
    b += fork('Durante a gravação', [('Pausar e retomar', pause), ('Menu ⋯', more)])

    b += go('quando terminar, pare', h=40)
    b += step('5', 'Clique em ■', ['Na pílula gravando ou pausada.'],
              pill({'stop': '5'}) + pill({'stop': '5'}, paused=True), '04 · Gravando ou 05 · Pausado',
              alt=f'Também: {K("⌘⇧R")} ou menu do ícone › Start/Stop.')
    b += go('abre 06 Transcrevendo; o ícone da bandeja volta ao normal')
    b += step('6', 'O vídeo é salvo', ['A transcrição começa sozinha. Continue no <b>Fluxo 6</b>.'],
              processing(step='Saving video', pct=None), '06 · Transcrevendo · 360×200',
              alt='Um ícone de “transcrevendo” na bandeja é citado no plano 04, sem desenho.')
    b += src_line('DESIGN_SPEC §3.2, §3.3, §4.3 a §4.6, §5 · protótipo, modo Live · plano 02 §4 · plano 04 §2.3.')
    return b, ''


# ====================================================================== 6. transcrever
def flow_transcrever():
    b = head('Fluxo 6 · Transcrição e conclusão', 'Transcrever, revisar, exportar e começar de novo',
             'Depois de parar, o KEYREC salva o vídeo, extrai o áudio e transcreve no próprio computador. Nada é enviado.',
             [('Começa:', '■ parar (Fluxo 5)'), ('Termina:', 'NEW REC ou pop-up escondido')])
    b += step('1', 'Salvando o vídeo', ['Sem clique. A barra fica indeterminada.'],
              processing(step='Saving video', pct=None), '06 · Transcrevendo · 360×200')
    b += go('automático')
    b += step('2', 'Extraindo o áudio', ['Sem clique.'], processing(step='Extracting audio', pct=None), '06 · Transcrevendo')
    b += go('automático')
    b += step('3', 'Transcrevendo',
              ['Percentual, tempo restante, modelo e idioma, e o último trecho reconhecido.'],
              processing({'cancel': 'A', 'close': 'B'}), '06 · Transcrevendo · 64%',
              items=[('A', 'CANCEL cancela e volta ao 01 Idle (protótipo)'), ('B', '✕ esconde o pop-up; ele não some com clique fora')],
              alt='Divergência: o plano 04 diz que CANCEL leva ao Concluído sem transcrição. Erro de transcrição não está desenhado.')
    b += back('CANCEL volta ao 01 Idle')
    b += go('chega a 100%, sozinho')
    b += step('4', 'Concluído',
              ['<b>07 Concluído</b>: daqui em diante nada é automático. Escolha o que fazer.'],
              done({'search': 'A', 'seg2': 'B', 'export': 'C', 'copy': 'D', 'open': 'E', 'folder': 'F', 'settings': 'G',
                    'close': 'H', 'newrec': '5'}), '07 · Concluído · 360×480',
              items=[('A', 'buscar na transcrição'), ('B', 'trecho: leva àquele ponto do vídeo (player não desenhado)'),
                     ('C', 'SAVE salva no formato do knob (TXT, SRT, VTT ou MD)'), ('D', 'copiar o texto'), ('E', 'abrir o vídeo'),
                     ('F', 'mostrar na pasta'), ('G', 'Settings'), ('H', 'esconder'), ('5', 'NEW REC (passo 5)')])

    search = step('A', 'Buscar', ['Digite no campo: ficam só os trechos com o termo, com ele destacado.'],
                  done(search='lançamento'), '07 · Concluído · busca')
    export = step('C', 'Exportar', ['Gire o knob de formato e aperte <b>SAVE</b>: salva na pasta de saída e mostra o aviso, com um atalho <b>Show</b>.'],
                  toast('success', 'Saved as SRT', 'meeting-2026-11-27.srt', 'Show'), 'Aviso (some em 4 s)',
                  alt='O que o Show abre não está definido.')
    copy = step('D', 'Copiar', ['A transcrição vai para a área de transferência.'],
                toast('success', 'Copied 1,842 words', 'Transcript is on the clipboard'), 'Aviso')
    openv = side_step('E', 'Abrir o vídeo (E) ou a pasta (F)',
                      ['O vídeo e a pasta abrem no programa do sistema (plano 04 §4.3). Os avisos ao lado aparecem só no protótipo; a spec não os pede.'],
                      toast('info', 'Opening video', 'meeting-2026-11-27.mp4')
                      + toast('info', 'Showing in folder', '~/Movies/KEYREC')
                      + nd('Player e gerenciador de arquivos', 'São os do sistema operacional.', 'DESIGN_SPEC §4.7'))
    rest = (f'<div class="fx-text" style="max-width:640px"><p><b>G · {GEAR}</b> abre 08 Settings; o Back volta para cá (Fluxo 3).</p>'
            '<p><b>H · ✕</b> esconde o pop-up; o ícone da bandeja traz de volta. O Concluído não some com clique fora.</p></div>')
    rest += back('G: Back volta ao 07 Concluído')
    b += fork('O que cada controle faz', [('A · Busca', search), ('C · Exportar', export), ('D · Copiar', copy),
                                         ('E, F · Fora do app', openv), ('G, H · Ajustes e fechar', rest)])

    b += go('NEW REC (5, no passo 4) quando quiser começar outra', h=40)
    b += step('5', 'Volta ao 01 Idle', ['A sessão é zerada. Recomece pelo Fluxo 5.'], idle(), '01 · Idle')
    b += note('<b>Sem desenho:</b> a tela que “Open last transcript” (menu do ícone) abre. '
              '<b>Só no plano 04:</b> apagar a gravação a partir do Concluído e recolher a tela sozinha depois de alguns segundos.')
    b += src_line('DESIGN_SPEC §3.7, §3.8, §4.6, §4.7, §5 · protótipo, modo Live · plano 03 §3 · plano 04 §2.3.')
    return b, ''


# ====================================================================== 7. erros
def flow_erros():
    b = head('Fluxo 7 · Erros e exceções', 'Quando algo dá errado',
             'Vira tela só o que a spec, o protótipo ou o design system desenham. O resto está na lista “Não desenhado”, '
             'com o comportamento previsto nos planos.')
    b += '<h3 class="fx-h">Desenhado</h3>'
    b += step('E1', 'Permissão de tela revogada',
              ['Um erro de captura encerra a gravação, volta ao <b>01 Idle</b> e mostra o aviso.'],
              idle() + toast('danger', 'Recording failed', 'Screen permission was revoked.'), '01 · Idle + aviso',
              alt='No macOS, na próxima abertura o app volta a 09 Permissões (Fluxo 2). O diálogo com link direto do plano 02 não está desenhado.')
    b += '<div style="height:22px"></div>'
    b += step('E2', 'Microfone indisponível', ['Aviso vermelho com <b>Retry</b> para tentar de novo.'],
              toast('danger', 'Microphone unavailable', 'Check Privacy settings and try again', 'Retry', {'action': '1'}, icon='alert'),
              'Aviso do protótipo',
              alt='Oferecer gravar sem o microfone (plano 02 §8) não está desenhado.')
    b += '<div style="height:22px"></div>'
    keys = (f'<div class="popup" style="gap:6px"><span class="kr-label">Hotkeys</span>'
            f'{_keys(None, "k_start", "Start / Stop", ("⌘", "⇧", "R"))}'
            f'{_keys(None, "k_pause", "Pause / Resume", ("⌘", "⇧", "P"), warn="Also used for Page Setup in some apps")}</div>')
    b += step('E3', 'Atalho em conflito',
              ['Em 08 Settings a linha ganha a legenda amarela. O design system também prevê o aviso.'],
              toast('warning', 'Hotkey in use', '⌘⇧R is taken by another app.') + keys, 'Aviso + detalhe de 08 Settings')
    b += '<div style="height:22px"></div>'
    models = (f'<div class="popup" style="gap:0"><span class="kr-label">Model</span>'
              f'{_model({"cancel_small": "1"}, "r1", "small", "466 MB", "better", "dl")}</div>')
    after = (f'<div class="popup" style="gap:0"><span class="kr-label">Model</span>'
             f'{_model(None, "r2", "small", "466 MB", "better", "get")}</div>')
    b += step('E4', 'Download de modelo cancelado', ['<b>✕</b> interrompe o download e a linha volta a mostrar <b>GET</b>.'],
              models + arrow_svg(28) + after, 'Detalhe de 08 Settings')
    b += '<div style="height:22px"></div>'
    nosys = (f'<div class="popup" style="gap:6px"><div style="display:flex;align-items:center;gap:8px">{toggle(False, True, "Sys")}<span class="kr-label" style="width:28px">Sys</span>'
             f'{meter(0, muted=True)}<span style="flex:1;color:var(--text-secondary)">System Audio</span></div></div>')
    b += step('E5', 'Áudio do sistema indisponível', ['O pino fica desativado quando o sistema não permite capturar o áudio.'],
              nosys + nd('Explicação ao lado do pino', 'O plano pede uma explicação; ela não foi desenhada.', 'plano 02 §8'),
              'Detalhe de 01 Idle')

    b += sec('Não desenhado (comportamento previsto nos planos)')
    rows = [
        ('Permissão de tela ausente (macOS)', 'Diálogo que bloqueia, com link direto aos Ajustes e opção de reiniciar.', '02 §8'),
        ('Pouco espaço antes de gravar', 'Avisa abaixo de 2 GB ou de uns 10 min de gravação (o que for maior); bloqueia abaixo de 500 MB.', '02 §8'),
        ('Pouco espaço gravando', 'Avisa com menos de 10 min; abaixo de 200 MB para e finaliza.', '02 §8'),
        ('Falha ao escrever no disco', 'Para a gravação, marca erro de disco e recupera depois de liberar espaço.', '02 §8'),
        ('Erro do codificador', 'Para, guarda o arquivo parcial e roda a recuperação.', '02 §8'),
        ('ffmpeg falha', 'Mantém os arquivos parciais e permite tentar de novo pela interface.', '02 §8'),
        ('Disco lento demais', 'Avisa; se a fila de gravação passar de 256 MB, pausa sozinho.', '02 §5'),
        ('Microfone removido gravando', 'Continua gravando e mostra um aviso.', '02 §4'),
        ('Microfone sem sinal', 'Dica de “sem sinal” depois de 5 s quase em silêncio.', '02 §7'),
        ('“Parar de compartilhar” do sistema ou monitor removido', 'Para com cuidado e mantém o que foi gravado.', '02 §4'),
        ('Computador suspende', 'Pausa sozinho. Bloqueio de tela: configurável.', '02 §4'),
        ('App fechado no meio da gravação', 'Na abertura seguinte, pergunta se recupera.', '02 §5 · 04 §4.3'),
        ('Falha na transcrição', 'Vai para Concluído com uma marca de erro.', '04 §2.3'),
        ('Idioma detectado com menos de 50%', 'Faixa que não bloqueia: “Detected PT (42%). Re-run as…”.', '03 §3.2'),
        ('Sem espaço para baixar um modelo', 'Confere antes de começar (tamanho do modelo mais 10%).', '03 §4'),
        ('Modelo baixado corrompido', 'Apaga o arquivo e mostra um erro.', '03 §4'),
        ('Portal do Wayland cancelado', 'Volta ao Idle sem aviso.', '02 §8'),
    ]
    body = ''.join(f'<tr><th scope="row">{a}</th><td>{c}</td><td class="s">{s}</td></tr>' for a, c, s in rows)
    b += ('<table class="fx-table"><thead><tr><th>Situação</th><th>O que deve acontecer</th><th>Plano</th></tr></thead>'
          f'<tbody>{body}</tbody></table>')
    b += src_line('DESIGN_SPEC §3.7, §4.8, §4.9 · protótipo (modo Canvas e Live) · design system Toast e PinSwitch · planos 02, 03 e 04.')
    css = ('.fx-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11.5px;line-height:16px}'
           '.fx-table th,.fx-table td{text-align:left;vertical-align:top;padding:7px 10px 7px 0;border-bottom:1px solid var(--fx-edge)}'
           '.fx-table thead th{font:500 10px/12px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--fx-ink2)}'
           '.fx-table th:first-child{width:236px;font-weight:600}.fx-table th:last-child{width:86px}'
           '.fx-table td{color:var(--fx-ink2)}.fx-table td.s{font:400 10.5px/16px var(--font-mono)}')
    return b, css
