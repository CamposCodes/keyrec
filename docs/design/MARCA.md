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

## 3. Ícone da bandeja

Uma tecla **C** com quatro estados:

| Estado | Ícone |
|---|---|
| App em segundo plano, pop-up fechado | tecla branca, sem LED |
| Pop-up aberto (repouso) | tecla vermelha, sem LED |
| Gravando | tecla vermelha, LED piscando |
| Transcrevendo | tecla **vermelha** com um arco de loading girando no canto do LED (máx. 4 quadros por segundo; movimento reduzido: parado) |

Desenho (decisão de 2026-12-05): a mesma keycap realista dos sprites (§4), redesenhada no grid de pixels em cada escala do Windows: 16, 20, 24 e 32 px (100%, 125%, 150% e 200%). O c é um arco alinhado ao pixel, para ler em 16 px; a tecla branca tem contorno de 1 px para não sumir na barra clara. Fonte: `icones/icones.py`.

## 4. Ícone do app (Dock, Menu Iniciar, instalador, site)

Tecla c vermelha **sem LED** (o LED só existe gravando), sobre o fundo escuro Night Board (`#151517`). A tecla é a keycap realista do sprite `docs/design/keycaps/` (red, path-traced por `render.py`), redesenhada em vetor (decisão de 2026-12-05): parede esquerda acesa, direita na sombra, frente escura, tampo côncavo com as dobras em X, lábio arredondado e granulado de PBT nos tamanhos grandes. Tamanhos: 16 a 1024 px, com três desenhos: o mestre (96 px para cima), um tamanho óptico médio com o c maior (40 a 64 px) e o grid de pixels (16, 20, 24 e 32 px). Instalador one-click: o setup, o desinstalador e a janela de progresso usam este ícone. Fonte: `icones/icones.py`, que escreve os SVGs em `icones/svg/`; o build e o design system usam os mesmos arquivos.

## 5. Wordmark na interface

- Seis teclas pequenas (20 px), sem a tagline, no cabeçalho do Idle e do Transcrevendo.
- A tagline "Transcription & Recording" fica só na tela de Permissões, na abertura e no marketing.

## 6. Abertura (Motion)

"Teclado aceso": as seis teclas já estão na fileira, apagadas, e acendem em onda da esquerda para a direita. Depois o c vermelho é clicado (afunda e volta com mola amortecida) e o LED acende **no próprio c** quando a tecla volta, para então respirar. Sem brilho de fundo nem anel.

Exceção demonstrativa (decisão de 2026-11-30): o LED na abertura é só demonstração da marca. No funcionamento real vale a regra do §2 e do §3: tecla branca com o app fechado em segundo plano, vermelha sem LED com o app aberto, e LED só durante a gravação. Filme: https://claude.ai/artifact/KkukaKAxrK3nrrFyFxQyHo (cópia; fonte em `motion/abertura/`).

## 7. Fonte de verdade e cópias

- Fonte: `docs/design/` (este arquivo, `DESIGN_SPEC.md`, `tokens.json`, `keycaps/`, `icones/`, `design-system/`).
- Cópias: o artefato do design system (publicado nesta conta; o link antigo `SDPRBkfdYomHnxsKMaM8iD` ficou congelado na versão 17), o Figma (via plugin `figma-plugin/`) e `prototype/index.html`.
- Toda mudança entra primeiro aqui; as cópias são regeneradas depois.

## A aplicar

- Wordmark, sprites e telas (`design-system/gerador-fluxos/screens.py`, `bundle.css`): R neutro, LED no c conforme a regra da v1.6 (só gravando), cabeçalho sem tagline.
- Ícone da bandeja (`tray_svg` em `screens.py`, `TrayIcon`), com os quatro estados.
- Ícone do app, gerado a partir do sprite red.
- `DESIGN_SPEC.md`, README do design system, plugin do Figma e protótipo.
