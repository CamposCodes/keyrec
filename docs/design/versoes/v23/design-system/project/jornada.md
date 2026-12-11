# Jornada

As telas do KEYREC uma a uma, na ordem em que o usuário as encontra. Cada cartão do grupo **Jornada** em Components é uma tela: o desenho em tamanho real (claro e escuro seguem o tema da página), os pontos de clique marcados com letras, os estados seguintes e de onde se chega e para onde se vai.

O KEYREC não tem conta nem login: tudo roda no computador. A jornada começa no ícone da bandeja, depois da instalação.

| Ordem | Cartão | Tela | Tamanho |
|---|---|---|---|
| 01 | Jornada01Bandeja | ícone na barra de menus, área de notificação ou painel; parado, gravando e transcrevendo | 16 px |
| 02 | Jornada02MenuIcone | menu do botão direito no ícone, parado e gravando | menu nativo |
| 03 | Jornada03Permissoes | permissões na primeira execução (macOS) | 360×368 |
| 04 | Jornada04PrimeiroModelo | escolha e download do modelo na primeira execução (Windows e Linux) | 360×368 |
| 05 | Jornada05Idle | Idle, a tela inicial | 360×236 |
| 06 | Jornada06IdleAvisos | recuperação após queda, permissão revogada, microfone e áudio do sistema indisponíveis, disco | 360×236 + aviso |
| 07 | Jornada07Sources | tela, janela ou região e áudio; lista do microfone | 360×420 |
| 08 | Jornada08Regiao | recorte da região com as oito alças (só com REGION) | tela inteira |
| 09 | Jornada09Contagem | contagem antes de gravar | 360×220 |
| 10 | Jornada10Gravando | pílula de gravação, mudo do microfone, menu ⋯ e controles abertos | 280×48 · aberta 392×48 |
| 11 | Jornada11Descartar | confirmação ao descartar | 248 de largura |
| 12 | Jornada12GravandoAvisos | avisos durante a gravação: microfone, sinal, disco, parada pelo sistema | pílula + aviso |
| 13 | Jornada13Pausado | pílula pausada (também com os controles abertos) e pausa por suspensão | 280×48 · aberta 392×48 |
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
- **Escala de teclas:** sm 32 (atalho, tecla de linha e a tecla única dos avisos), act 36 (ação de rodapé e teclas de modo do Sources), base 40, lg 56 (REC). CONTINUE, Relaunch, RESTART e RETRY usam a tecla azul; a verde foi aposentada; azul desativada continua azul, a 45 % e sem brilho; laranja (COPY) desativada fica igual à neutra desativada ao lado (SAVE).
- **Atalhos por sistema (02):** macOS ⌘⇧R; Windows e Linux Ctrl+Shift+R. A detecção é automática; não existe tecla Win.
- **Modelo (04):** knob crista tiny · base · small no lugar da lista, com painel de detalhe.
- **Idle (05, 06):** pino colado ao medidor; aviso de boas-vindas com as teclas descendo em sequência; SYS indisponível com medidor cortado; bloqueio por falta de espaço com véu (também sobre o atalho) e medidores parados; avisos com luz de estado no canto (lâmpada de painel, spec 3.7): uma tecla só, a primária, à direita; a alternativa em texto; o que só fecha é o ✕ do canto.
- **Sources (07):** miniaturas primeiro, depois as teclas de modo (act, 36 px) com o rótulo MODE, depois o áudio e DONE.
- **Contagem (09):** anel de progresso em volta da tecla, onda a cada segundo e anel vermelho no último segundo; o cartão mostra um quadro parado.
- **Pílula (10, 11, 12, 13):** controles principais nas pontas, foco na direita: [II ou ▶] na ponta esquerda, logo depois o [⋯] (o menu abre sob ele), tempo e medidor no meio, [■] (a luz de gravação) na ponta direita. A pausa é desenhada como duas barras. Pausado, o ■ fica apagado e sem brilho também no escuro. **Mudo e controles abertos (2026-12-06, direção C):** botão plano de microfone 4 px depois do medidor (vivo, mudo afundado, indisponível a 40 %), ⌘⇧U; o ⋯ (224 px) ganha Keep controls open, que põe Mute system, Add marker e Discard… na mesma fileira (384×48, altura igual) e troca o ⋯ por Collapse controls. **16:** USE A SMALLER MODEL (tecla neutra) e RETRY azul (primária) por último, ambas em act.
- **Contagem de teclas:** o limite de 4 teclas por tela conta teclas de ação. O Wordmark (6 teclas) e as KeyCombo de Settings não entram na conta, como a própria spec já desenha no Idle e em Settings. Falta escrever isso no README (Principles 1).
- **Cores de legenda:** texto que precisa ser lido usa `text-secondary`; o tom (aviso, erro, sucesso) vai na luz de estado (avisos e linhas de aviso), não no ícone nem numa faixa. `text-tertiary` fica para atalhos, carimbos de tempo e placeholders (spec §6).
- **Permissões não somem no clique fora:** ALLOW abre os Ajustes do Sistema, que tomam o foco. Segue o backlog; a lista de exceções da spec §5 precisa incluir Permissões.
- **Biblioteca e Sobre** vêm do plano 04 (abas de Settings). Para manter a tela única da spec, são subtelas abertas por linhas no fim de Settings, com Back.
- **Avisos com a pílula:** aparecem logo abaixo dela, da largura dela e alinhados à esquerda. Os que param a gravação já mostram o painel de 14 Transcrevendo.
- **Avisos: lâmpada de painel (2026-12-06, spec 3.7):** luz no canto (apagada info, verde tudo certo, âmbar aviso, vermelha erro, que pisca 3 vezes). Com controle (✕, tecla ou texto) o aviso fica até ser usado; sem controle some em 4 s. Descartar (11): ✕ "Keep recording" com o foco, DISCARD segurado 600 ms, esc mantém. Concluído com falha (16): luz vermelha no cabeçalho e num furo no poço; RETRY é a tecla e Use a smaller model é texto. Confirmado pelo Gabriel: luz de erro piscando 3 vezes, a regra de duração, Recover sem ✕, posição como os cartões desenham (o ToastHost do app deve seguir) e a tecla é a `sm` do sistema (32 px), sem tamanho próprio. Tab preso na confirmação: não decidido.
- **Área de toque do ⋯ e do mudo da pílula:** 28 px de largura (spec 4.4 e 6). A pílula tem 280 px, com padding 16 nas duas pontas (2026-12-08), para as teclas [II] e [■] terem o mesmo respiro e o anel de foco nunca sair dela.

## Ainda sem desenho ou sem decisão

- Instalação (é o instalador do sistema) e o caminho Wayland (portal do sistema e recorte sobre imagem parada).
- A janela da pílula (280×48 e 392×48), para onde ela alarga, `pill.controls` e o registro do atalho ⌘⇧U: pendentes na spec §5, que é do REC.
- Rótulo PAUSED com movimento reduzido: a spec §3.2 pede, a §4.5 não reserva lugar.
- O que acontece ao clicar num trecho da transcrição.
- Avisos: se o Tab fica preso na confirmação de descartar. No app, o ToastHost (hoje no topo) precisa passar para baixo do painel ou da pílula, e a janela da pílula precisa crescer para caber o aviso.
- O que Quit faz durante uma gravação; como o modelo chega ao Mac na primeira execução.
- Valores da lista de qualidade; formato padrão (spec MP4, plano 02 WebM).
- Nome da opção de pop-up no vídeo: spec 4.3 “Show pop-up in recording” e 4.8 “Hide pop-up in capture” (os cartões usam o de 4.8).

Gerador: `docs/design/design-system/gerador-fluxos/jornada.py` (escreve `components/Jornada*/` e as capturas em `out-jornada/`).
