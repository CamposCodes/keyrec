# Jornada

As telas do KEYREC uma a uma, na ordem em que o usuário as encontra. Cada cartão do grupo **Jornada** em Components é uma tela: o desenho em tamanho real (claro e escuro seguem o tema da página), os pontos de clique marcados com letras, os estados seguintes e de onde se chega e para onde se vai.

O KEYREC não tem conta nem login: tudo roda no computador. A jornada começa no ícone da bandeja, depois da instalação.

| Ordem | Cartão | Tela | Tamanho |
|---|---|---|---|
| 01 | Jornada01Bandeja | ícone na barra de menus, área de notificação ou painel; parado, gravando e transcrevendo | 16 px |
| 02 | Jornada02MenuIcone | menu do botão direito no ícone, parado e gravando | menu nativo |
| 03 | Jornada03Permissoes | permissões na primeira execução (macOS) | 360×440 |
| 04 | Jornada04PrimeiroModelo | escolha e download do modelo na primeira execução (Windows e Linux) | 360×380 |
| 05 | Jornada05Idle | Idle, a tela inicial | 360×236 |
| 06 | Jornada06IdleAvisos | recuperação após queda, permissão revogada, microfone e áudio do sistema indisponíveis, disco | 360×236 + aviso |
| 07 | Jornada07Sources | tela, janela ou região e áudio; lista do microfone | 360×400 |
| 08 | Jornada08Regiao | recorte da região com as oito alças (só com REGION) | tela inteira |
| 09 | Jornada09Contagem | contagem antes de gravar | 360×220 |
| 10 | Jornada10Gravando | pílula de gravação, menu ⋯ e mudo | 248×48 |
| 11 | Jornada11Descartar | confirmação ao descartar | 248 de largura |
| 12 | Jornada12GravandoAvisos | avisos durante a gravação: microfone, sinal, disco, parada pelo sistema | pílula + aviso |
| 13 | Jornada13Pausado | pílula pausada e pausa por suspensão | 248×48 |
| 14 | Jornada14Transcrevendo | etapas e progresso da transcrição | 360×200 |
| 15 | Jornada15Concluido | transcrição pronta, exportar, idioma incerto, busca vazia, avisos | 360×480 |
| 16 | Jornada16ConcluidoFalha | concluído sem transcrição (whisper ou ffmpeg falharam) | 360×480 |
| 17 | Jornada17Settings | ajustes (rola), com Library e About no fim | 360×520 |
| 18 | Jornada18SettingsAjustes | lista de idiomas, gravar atalho, conflito, formato, erros de download | 360×520 |
| 19 | Jornada19Biblioteca | lista de gravações, ações e estado vazio | 360×520 |
| 20 | Jornada20Sobre | versão, canal e atualização pronta | 360×440 |

Diferença para os **Fluxos**: os fluxos contam um processo passo a passo e cruzam telas; a jornada mostra cada tela uma vez, com tudo o que dá para fazer nela. As telas vêm de `gerador-fluxos/screens.py`, as mesmas dos fluxos, e seguem a DESIGN_SPEC v1.6.

## Decisões tomadas nos cartões

- **Pílula (spec 4.4 e 4.5):** sem ponto vermelho; a tecla ■ acesa é a luz de gravação e o botão de parar. Pausado: ■ apagado, tempo piscando a 50%, medidor vazio no lugar e ▶ neutro.
- **LED (v1.6):** o c só tem LED enquanto grava (pisca). Bandeja: fechado branco sem LED, aberto vermelho sem LED, gravando com LED piscando, transcrevendo vermelho com arco de loading. Ícone do app sem LED.
- **Escala de teclas:** sm 32 (atalho, tecla de linha, decisões dos avisos), act 36 (ação de rodapé e teclas de modo do Sources), base 40, lg 56 (REC). CONTINUE, Relaunch, RESTART e RETRY usam a tecla azul; a verde foi aposentada; azul desativada vira tecla neutra com legenda cinza; laranja (COPY) desativada fica igual à neutra desativada ao lado (SAVE).
- **Atalhos por sistema (02):** macOS ⌘⇧R; Windows e Linux Ctrl+Shift+R. A detecção é automática; não existe tecla Win.
- **Modelo (04):** knob crista tiny · base · small no lugar da lista, com painel de detalhe.
- **Idle (05, 06):** pino colado ao medidor; aviso de boas-vindas com as teclas descendo em sequência; SYS indisponível com medidor cortado; bloqueio por falta de espaço com véu (também sobre o atalho) e medidores parados; ações dos avisos como teclas à direita, primária azul por último.
- **Sources (07):** miniaturas primeiro, depois as teclas de modo (act, 36 px) com o rótulo MODE, depois o áudio e DONE.
- **Contagem (09):** anel de progresso em volta da tecla, onda a cada segundo e anel vermelho no último segundo; o cartão mostra um quadro parado.
- **Pílula (10, 11, 12, 13):** controles principais nas pontas, foco na direita: [II ou ▶] na ponta esquerda, logo depois o [⋯] (o menu abre sob ele), tempo e medidor no meio, [■] (a luz de gravação) na ponta direita. A pausa é desenhada como duas barras. Pausado, o ■ fica apagado e sem brilho também no escuro. **16:** USE A SMALLER MODEL (tecla neutra) e RETRY azul (primária) por último, ambas em act.
- **Contagem de teclas:** o limite de 4 teclas por tela conta teclas de ação. O Wordmark (6 teclas) e as KeyCombo de Settings não entram na conta, como a própria spec já desenha no Idle e em Settings. Falta escrever isso no README (Principles 1).
- **Cores de legenda:** texto que precisa ser lido usa `text-secondary`; o tom (aviso, erro, sucesso) vai no ícone. `text-tertiary` fica para atalhos, carimbos de tempo e placeholders (spec §6).
- **Permissões não somem no clique fora:** ALLOW abre os Ajustes do Sistema, que tomam o foco. Segue o backlog; a lista de exceções da spec §5 precisa incluir Permissões.
- **Biblioteca e Sobre** vêm do plano 04 (abas de Settings). Para manter a tela única da spec, são subtelas abertas por linhas no fim de Settings, com Back.
- **Avisos com a pílula:** aparecem logo abaixo dela. Os que param a gravação já mostram o painel de 14 Transcrevendo.
- **Área de toque do ⋯ da pílula:** 28 px de largura (a spec 4.4 diz 24; a regra de acessibilidade pede 28). A pílula ainda cabe em 248.

## Ainda sem desenho ou sem decisão

- Instalação (é o instalador do sistema) e o caminho Wayland (portal do sistema e recorte sobre imagem parada).
- Qual entrada está muda, na pílula: não cabe em 248 px.
- Rótulo PAUSED com movimento reduzido: a spec §3.2 pede, a §4.5 não reserva lugar.
- O que acontece ao clicar num trecho da transcrição.
- O que Quit faz durante uma gravação; como o modelo chega ao Mac na primeira execução.
- Valores da lista de qualidade; formato padrão (spec MP4, plano 02 WebM).
- Nome da opção de pop-up no vídeo: spec 4.3 “Show pop-up in recording” e 4.8 “Hide pop-up in capture” (os cartões usam o de 4.8).

Gerador: `docs/design/design-system/gerador-fluxos/jornada.py` (escreve `components/Jornada*/` e as capturas em `out-jornada/`).
