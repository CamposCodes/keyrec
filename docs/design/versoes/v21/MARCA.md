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

Decididas pelo Gabriel. Valem até nova decisão dele; a auditoria do design confere o resto. Referência: design v21, spec v1.6.4 (`versoes/ATUAL.md`).

| Decisão | Onde está |
|---|---|
| **v21 é a referência** do design e do app | `versoes/v21/`, `DESIGN_SPEC.md` v1.6.4 |
| Tela inicial: **REC na ponta direita** do rodapé, com "Start recording" e o atalho empilhados à esquerda | DESIGN_SPEC §4.1, Jornada 05 e 06 |
| **Wordmark compacto, sem tagline**, no cabeçalho do Idle (e do Transcrevendo) | §5 acima, DESIGN_SPEC §3.9 e §4.1 |
| **Linha da fonte sem faixa** (sem fundo rebaixado) e **sem linha divisória** sob o cabeçalho | DESIGN_SPEC §4.1 |
| **Pinos MIC e SYS junto do medidor**, à direita; rótulo e dispositivo à esquerda | DESIGN_SPEC §4.1 |
| **Ação primária na ponta direita** de todo rodapé | DESIGN_SPEC §3.1 |
| **Luz de estado no pino**, no próprio componente e **ligada por padrão** em todos os usos: acesa (verde) ligado, apagada (lente escura, ainda visível) desligado; acende quando o pino assenta. A posição do pino segue como segundo sinal e o `aria-checked` continua | DESIGN_SPEC §3.5 |
| **Todo CONTINUE é a tecla azul**, também desativado: a mesma tecla azul a 45 %, sem brilho (antes, tecla neutra com legenda cinza) (2026-12-06) | DESIGN_SPEC §3.1 |
| Telas do app usam só o wordmark compacto, sem tagline (também Permissões e primeiro modelo) (2026-12-06) | §5 acima, DESIGN_SPEC §3.9 e §4.9, Jornada 03 e 04 |
| **Permissões e primeiro modelo medem 360×368**: a janela segue o conteúdo, com 24 px sobre o rodapé, sem o vão vazio acima do CONTINUE (antes 440 e 380); o wordmark fica no mesmo ponto do Idle (2026-12-06) | DESIGN_SPEC §4.9, Jornada 03 e 04 |
| **Pílula: mudo do microfone sempre visível e "Keep controls open" na forma larga (direção C)**: compacta 272×48 com o botão de mic ao lado do medidor; aberta 384×48 com Mute system, Add marker e Discard na mesma fileira; altura fixa; escolha lembrada em `pill.controls` (2026-12-06). Detalhes: `revisao-telas/HANDOFF-pilula-C.md` | DESIGN_SPEC §4.4, §4.5, §3.3, §3.6, §3.9, §2.8, §4.8 (Hotkeys) e §6; Jornada 10 e 13. §5 (janela, `pill.controls`, atalho) pendente no REC |
| **Alertas: lâmpada de painel (direção A)**: a faixa colorida de 4 px saiu; a gravidade é uma luz de estado no canto, a receita da luz do pino nas cores do medidor (info apagada, tudo certo verde, aviso âmbar, erro vermelho que pisca 3 vezes). **Regra dos botões:** no máximo uma tecla (a primária, 28 px, azul ou vermelha se apaga); a alternativa é texto; o que só fecha (OK, Dismiss, Keep, Not now) é o ✕ do canto, e esc faz o mesmo. Com controle, o aviso fica até ser usado; sem controle, some em 4 s (substitui "todo aviso some em 4 s"). Descartar: ✕ "Keep recording" com o foco e DISCARD segurado 600 ms. Padrões até o Gabriel decidir: luz de erro vermelha piscando 3 vezes, tecla de 28 px, Recover sem ✕, posição como a Jornada desenha hoje, Tab preso não decidido (2026-12-06) | DESIGN_SPEC §3.7, §2.8, §4.1, §4.4, §4.7, §6, Jornada 05, 06, 11, 12, 13, 15, 16 |
| **Prop `led`** do PinSwitch (booleana, padrão `true`) para desligar a luz onde o Gabriel decidir; nenhum uso atual a desliga | DESIGN_SPEC §3.5 |

## A aplicar

- Wordmark, sprites e telas (`design-system/gerador-fluxos/screens.py`, `bundle.css`): R neutro, LED no c conforme a regra da v1.6 (só gravando), cabeçalho sem tagline.
- Ícone da bandeja (`tray_svg` em `screens.py`, `TrayIcon`), com os quatro estados.
- Ícone do app, gerado a partir do sprite red.
- `DESIGN_SPEC.md`, README do design system, plugin do Figma e protótipo.
