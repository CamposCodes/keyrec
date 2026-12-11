# KEYREC: decisões de marca

Fechadas em 2026-11-30. Este arquivo é a fonte de verdade da identidade visual. Figma, artefatos e o protótipo HTML são cópias geradas a partir de `docs/design/`, e nenhuma delas pode ser a única fonte nem depender de uma conta.

## 1. Símbolo e LED

- O LED fica na tecla **c**, que é vermelha. A opção "K com LED" foi descartada.
- Só o c é colorido. K, E, Y, R e E são teclas brancas (neutras), no tema claro e no escuro. O R em vidro azul saiu da marca.

## 2. Regra do LED (v1.6, decisão de 2026-11-30)

O LED da tecla c **só existe enquanto algo está sendo gravado**. Em repouso, com o app aberto ou fechado, o c é vermelho **sem LED**.

| Estado | LED do c |
|---|---|
| Repouso, app aberto, marca parada, materiais | **sem LED** (c vermelho liso) |
| Gravando | pisca (`duration-pulse` 1600 ms) |
| Transcrevendo (só na bandeja) | sem LED; um arco de loading girando ocupa o lugar dele |

Reduced motion: gravando, o LED fica aceso fixo em vez de piscar; o arco de loading fica parado.

Não são o LED da marca (decisão de 2026-11-30, ficam como estão):
- O pontinho verde na tecla de modo escolhida (SCREEN, WINDOW, REGION) é um indicador de seleção.
- No tema escuro, as teclas REC e NEW REC têm um brilho vermelho suave em repouso, para serem achadas; não é LED.
- A luz de estado do pino (PinSwitch, decisão de 2026-12-05, §8): verde aceso quando ligado, lente apagada quando desligado. É um indicador de estado do controle, não o LED da marca.

## 3. Ícone da bandeja

Uma tecla **C** com quatro estados:

| Estado | Ícone |
|---|---|
| App em segundo plano, pop-up fechado | tecla branca, sem LED |
| Pop-up aberto (repouso) | tecla vermelha, sem LED |
| Gravando | tecla vermelha, LED piscando |
| Transcrevendo | tecla **vermelha** com um arco de loading girando no canto do LED (máx. 4 quadros por segundo; movimento reduzido: parado) |

## 4. Ícone do app (Dock, Menu Iniciar, instalador, site)

Tecla c vermelha **sem LED** (o LED só existe gravando), sobre o fundo escuro Night Board (`#151517`). Feita a partir do sprite `docs/design/keycaps/` (red). Tamanhos: 16 a 1024 px.

## 5. Wordmark na interface

- Seis teclas pequenas (20 px), sem a tagline, à esquerda no cabeçalho de todas as telas do app: Idle, Transcrevendo, Sobre, e também Permissões e primeiro modelo (2026-12-06).
- A tagline "Transcription & Recording" fica só na abertura, no marketing e no material de marca; nenhuma tela do app a mostra.

## 6. Abertura (Motion)

"Teclado aceso": as seis teclas já estão na fileira, apagadas, e acendem em onda da esquerda para a direita. Depois o c vermelho é clicado (afunda e volta com mola amortecida) e o LED acende **no próprio c** quando a tecla volta, para então respirar. Sem brilho de fundo nem anel.

Exceção demonstrativa (decisão de 2026-11-30): o LED na abertura é só demonstração da marca. No funcionamento real vale a regra do §2 e do §3: tecla branca com o app fechado em segundo plano, vermelha sem LED com o app aberto, e LED só durante a gravação. Filme: https://claude.ai/artifact/KkukaKAxrK3nrrFyFxQyHo (cópia; fonte em `motion/abertura/`).

## 7. Fonte de verdade e cópias

- Fonte: `docs/design/` (este arquivo, `DESIGN_SPEC.md`, `tokens.json`, `keycaps/`, `design-system/`).
- Cópias: o artefato do design system (publicado nesta conta; o link antigo `SDPRBkfdYomHnxsKMaM8iD` ficou congelado na versão 17), o Figma (via plugin `figma-plugin/`) e `prototype/index.html`.
- Toda mudança entra primeiro aqui; as cópias são regeneradas depois.

## 8. Decisões definidas (2026-12-05)

Decididas pelo Gabriel. Valem até nova decisão dele; a auditoria do design confere o resto. Referência: design v25, spec v1.6.4 (`versoes/ATUAL.md`).

| Decisão | Onde está |
|---|---|
| **v25 é a referência** do design e do app | `versoes/v25/`, `DESIGN_SPEC.md` v1.6.4 |
| Tela inicial: **REC na ponta direita** do rodapé, com "Start recording" e o atalho empilhados à esquerda | DESIGN_SPEC §4.1, Jornada 05 e 06 |
| **Wordmark compacto, sem tagline**, no cabeçalho do Idle (e do Transcrevendo) | §5 acima, DESIGN_SPEC §3.9 e §4.1 |
| **Linha da fonte sem faixa** (sem fundo rebaixado) e **sem linha divisória** sob o cabeçalho | DESIGN_SPEC §4.1 |
| **Pinos MIC e SYS junto do medidor**, à direita; rótulo e dispositivo à esquerda | DESIGN_SPEC §4.1 |
| **Ação primária na ponta direita** de todo rodapé | DESIGN_SPEC §3.1 |
| **Luz de estado no pino**, no próprio componente e **ligada por padrão** em todos os usos: acesa (verde) ligado, apagada (ainda visível) desligado; acende quando o pino assenta. A posição do pino segue como sinal junto com a luz e o `aria-checked` continua. Desde a V3 (2026-12-06, linha abaixo) a luz é a fenda da base, não mais o LED redondo ao lado do pino | DESIGN_SPEC §3.5 |
| **Todo CONTINUE é a tecla azul**, também desativado: a mesma tecla azul a 45 %, sem brilho (antes, tecla neutra com legenda cinza) (2026-12-06) | DESIGN_SPEC §3.1 |
| Telas do app usam só o wordmark compacto, sem tagline (também Permissões e primeiro modelo) (2026-12-06) | §5 acima, DESIGN_SPEC §3.9 e §4.9, Jornada 03 e 04 |
| **Permissões e primeiro modelo medem 360×368**: a janela segue o conteúdo, com 24 px sobre o rodapé, sem o vão vazio acima do CONTINUE (antes 440 e 380); o wordmark fica no mesmo ponto do Idle (2026-12-06) | DESIGN_SPEC §4.9, Jornada 03 e 04 |
| **Pílula: mudo do microfone sempre visível e "Keep controls open" na forma larga (direção C)**: compacta 272×48 com o botão de mic ao lado do medidor; aberta 384×48 com Mute system, Add marker e Discard na mesma fileira; altura fixa; escolha lembrada em `pill.controls` (2026-12-06). Desde 2026-12-08, padding 16 nas duas pontas para as teclas [II] e [■] terem o mesmo respiro e o anel de foco nunca sair da pílula: compacta 280×48, aberta 392×48. Detalhes: `revisao-telas/HANDOFF-pilula-C.md` | DESIGN_SPEC §4.4, §4.5, §3.3, §3.6, §3.9, §2.8, §4.8 (Hotkeys) e §6; Jornada 10 e 13. §5 (janela, `pill.controls`, atalho) pendente no REC |
| **Alertas: lâmpada de painel (direção A)**: a faixa colorida de 4 px saiu; a gravidade é uma luz de estado ao lado do ícone, à esquerda, na linha do título (2026-12-08: luz ao lado do ícone, pedido do Gabriel; antes ficava no canto, junto do ✕), a receita da luz do pino nas cores do medidor (info apagada, tudo certo verde, aviso âmbar, erro vermelho que pisca 3 vezes). **Regra dos botões:** no máximo uma tecla (a primária, a tecla pequena do sistema, `sm` 32 px, a mesma de GET, ALLOW e CHANGE; azul ou vermelha se apaga); a alternativa é texto; o que só fecha (OK, Dismiss, Keep, Not now) é o ✕ do canto, e esc faz o mesmo. Com controle, o aviso fica até ser usado; sem controle, some em 4 s (substitui "todo aviso some em 4 s"). Descartar: ✕ "Keep recording" com o foco e DISCARD segurado 600 ms. Confirmado pelo Gabriel: luz de erro vermelha piscando 3 vezes, a regra de duração, Recover sem ✕, posição como o design desenha hoje, e a tecla segue o padrão menor do sistema em vez de um tamanho próprio. Tab preso na confirmação: não decidido (2026-12-06) | DESIGN_SPEC §3.7, §2.8, §4.1, §4.4, §4.7, §6, Jornada 05, 06, 11, 12, 13, 15, 16 |
| **Prop `led`** do PinSwitch (booleana, padrão `true`) para desligar a luz onde o Gabriel decidir; nenhum uso atual a desliga | DESIGN_SPEC §3.5 |
| **Pino: alavanca de lado (V3)** em todos os usos (Idle, Fontes, Configurações): o pino serrilhado de hoje visto de lado, girando ±26° num pivô sobre uma base em pílula de PBT (branca no claro, escura no escuro), com uma **fenda fina de luz verde** na base dentro de um aro escuro finíssimo: apagada é um sulco do mesmo plástico, acesa é um fio do verde do LED. A luz faz parte do componente (prop `led`, padrão ligada) e fica apagada quando desativado. sm 36×30 (alvo 36×32), md 58×48; mola de 260 ms, arrasto 1:1 com elástico e velocidade, luz em 140 ms depois de 150 ms; teclado e movimento reduzido trocam na hora. Substitui o pino de cinco quadros e o LED redondo. Sprites renderizados em `keycaps/hw7.py` (`keycaps/hw/alav-*`). Proposta: `revisao-telas/proposta-interruptor.html` (2026-12-06) | DESIGN_SPEC §3.5 e §7.3, `tokens.json` `hardware.pin`, `bundle.css` (seção "pino: alavanca de lado V3"), Jornada 05, 07 e 17 |
| Fontes: **teclas de MODO espalhadas na linha** (`space-between`): TELA na borda esquerda do conteúdo, REGIÃO na direita, espaço igual entre elas, teclas no tamanho `act` sem esticar (2026-12-08, pedido do Gabriel) | DESIGN_SPEC §4.2, Jornada 07 |
| **Tecla OK** (`green-glass`): o vidro da tecla azul no verde do medidor e do LED, mesmo tamanho de GET; é estado, não ação (não se aperta). Em Configurações, o modelo baixado mostra OK no lugar do ✓, e GET vira OK quando o download termina; o modelo escolhido mantém o OK verde e o rádio azul marca a escolha (o OK azul ficou só em `revisao-telas/decisoes_modelo.py`) (2026-12-08, pedido do Gabriel) | DESIGN_SPEC §2.3, §3.1, §4.8 e §7.3, `tokens.json` `keycap.green-glass`, `keycaps/greenglass.webp`, Jornada 17 e 18 |
| Fontes (2026-12-08, decisões do Gabriel): **MODO primeiro**, depois as miniaturas, os canais e DONE; miniaturas **148×84** em duas colunas `space-between` alinhadas com as teclas de modo, numa **rolagem só delas** (barra de 6 px, esmaecido na borda onde há mais); janela **360×420** (**360×428** desde 2026-12-09, linha abaixo); o nome fica sob a miniatura e a escolhida tem o contorno `focus`, sem selo; a **região guardada aparece na miniatura do monitor** (P1: véu fora, borda branca, tamanho em DM Mono) com a legenda "REC records this area." | DESIGN_SPEC §3.4 e §4.2, Jornada 07 |
| Fontes: **rodapé com respiro e uma tecla só** (2026-12-09, pedido do Gabriel): 16 px entre os canais e o rodapé (o vão de seção), 16 embaixo e à direita, janela **360×428** (grade, cabeçalho, modo e canais não se mexem); **só o DONE** (`act`, na ponta direita) nos dois estados. Com a área guardada **não há REC em Fontes**: DONE volta ao Idle com a área, a linha da fonte do Idle mostra a área e o REC do Idle grava, como em toda fonte. A legenda passa a "Area kept for your next recording." ("Área guardada para a próxima gravação."). Fontes volta a ter 4 teclas | DESIGN_SPEC §4.2, Jornada 07, `revisao-telas/decisoes_rodape.py` |

## A aplicar

- Wordmark, sprites e telas (`design-system/gerador-fluxos/screens.py`, `bundle.css`): R neutro, LED no c conforme a regra da v1.6 (só gravando), cabeçalho sem tagline.
- Ícone da bandeja (`tray_svg` em `screens.py`, `TrayIcon`), com os quatro estados.
- Ícone do app, gerado a partir do sprite red.
- `DESIGN_SPEC.md`, README do design system, plugin do Figma e protótipo.
