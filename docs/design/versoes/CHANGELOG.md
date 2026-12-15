# Changelog do design do KEYREC

A versão mais nova fica no topo. Versões são imutáveis.

> Nota · 2026-12-15: o artefato do claude.ai (`RyqHsvZcas95KTSAwAyWyy`) deixou de ser cópia do design system. A fonte única é `docs/design/` local, sem versão externa. Os links citados nas versões antigas ficam como histórico.

## v42 · 2026-12-15

Jornada 19 (Biblioteca) aprovada em 2026-12-15: sai o rótulo de proposta

Pasta: `versoes/v42/` · site offline: `versoes/v42/site/index.html`

## v41 · 2026-12-15

Spec v1.6.15: tema claro legível em monitor simples, com textos mais escuros, contorno em teclas e campos, borda da janela, medidor e avisos legíveis e painel neutro mais claro; o escuro não muda (ponto 13)

Pasta: `versoes/v41/` · site offline: `versoes/v41/site/index.html`

## v40 · 2026-12-14

Spec v1.6.14: importar vídeo (Biblioteca e menu do ícone), etapas IMPORTING e COMPACTING no Processing

Pasta: `versoes/v40/` · site offline: `versoes/v40/site/index.html`

## v39 · 2026-12-14

Spec v1.6.13: em Fontes, o título segue o Voltar, 12 px depois dele, e a seta fica a 2 px da palavra (ponto 7)

Pasta: `versoes/v39/` · site offline: `versoes/v39/site/index.html`

## v38 · 2026-12-14

Spec v1.6.12: busca sem anel no foco (teclado escurece o fundo), C aceso e parado após a abertura, barra da região como pílula do app com esc e DONE (pontos 14, 15 e 10)

Pasta: `versoes/v38/` · site offline: `versoes/v38/site/index.html`

## v37 · 2026-12-14

Spec v1.6.11: MIC ao vivo em Fontes, canal desligado com traço cinza e indisponível com Unavailable, rótulos MIC/SYS clicáveis, pílula aberta por padrão, avisos sem triângulo, menu ⋯ sem sombra cortada e com hover cinza (pontos 6, 8, 17, 18, 20 e menu ⋯)

Pasta: `versoes/v37/` · site offline: `versoes/v37/site/index.html`

## v36 · 2026-12-14

Spec v1.6.10: Settings › Output com a pasta num poço e formato e qualidade em teclas latched (ponto 12, opção B do Gabriel)

Pasta: `versoes/v36/` · site offline: `versoes/v36/site/index.html`

## v35 · 2026-12-14

Spec v1.6.9: atalhos de Settings recolhíveis, coluna OK/GET alinhada, cabeçalhos de Settings, Biblioteca e Sobre arrastam, dica [esc] de 24 px, forma da janela refeita em outra escala (pontos 5, 9, 11, 16 e 19); proposta da seção Output na revisão

Pasta: `versoes/v35/` · site offline: `versoes/v35/site/index.html`

## v34 · 2026-12-12

Protótipo: menu ⋯ da pílula sem ícones, como a Jornada 10, a spec 4.4 e o app

Pasta: `versoes/v34/` · site offline: `versoes/v34/site/index.html`

## v33 · 2026-12-12

Tela 04 Primeiro modelo construída no app (Windows e Linux): descrições do tiny e do small, loop Carregando no download, tamanhos arredondados para cima; quadro 09b no protótipo

Pasta: `versoes/v33/` · site offline: `versoes/v33/site/index.html`

## v32 · 2026-12-11

Quadro controles abertos fora da pilha da pílula

Pasta: `versoes/v32/` · site offline: `versoes/v32/site/index.html`

## v31 · 2026-12-11

Pílula C 280 no protótipo e nas telas

Pasta: `versoes/v31/` · site offline: `versoes/v31/site/index.html`

## v30 · 2026-12-11

Pílula 280 nos tokens

Pasta: `versoes/v30/` · site offline: `versoes/v30/site/index.html`

## v29 · 2026-12-10

Contagem: número em Sora 300, seguindo o design

Pasta: `versoes/v29/` · site offline: `versoes/v29/site/index.html`

## v28 · 2026-12-10

Contagem: partículas coloridas no lugar do anel

Pasta: `versoes/v28/` · site offline: `versoes/v28/site/index.html`

## v27 · 2026-12-10

Abertura mais lenta, sem tremida; contagem: keycap vibra a cada número

Pasta: `versoes/v27/` · site offline: `versoes/v27/site/index.html`

## v26 · 2026-12-09

Abertura vigente: batida na fileira do Idle, c vermelho piscando; filme Teclado aceso vira histórico

Pasta: `versoes/v26/` · site offline: `versoes/v26/site/index.html`

## v25 · 2026-12-09

Fontes, rodapé (2026-12-09, decisão do Gabriel): janela 360×428 com 16 px entre os canais e o rodapé, 16 px embaixo e à direita; uma tecla só, DONE, nos dois estados; com a região guardada não há mais REC em Fontes: DONE volta ao Idle com a área e o REC do Idle grava; legenda 'Area kept for your next recording.' / 'Área guardada para a próxima gravação.'; Idle mostra o tamanho da área na linha da fonte. Herda a v24.

Pasta: `versoes/v25/` · site offline: `versoes/v25/site/index.html`

## v24 · 2026-12-09

Igual à v23, com a linha SegmentedSource da §7.3 dizendo que em Fontes as teclas de modo ficam espalhadas com space-between (16 a 344 px, §4.2). Decisões de Fontes do Gabriel registradas: ordem A, miniaturas 148×84 em 360×420, grade space-between com rolagem própria, preview da região P1.

Pasta: `versoes/v24/` · site offline: `versoes/v24/site/index.html`

## v23 · 2026-12-08

v1.6.4 + decisões de 2026-12-08 (em refino, sem commit até a auditoria): pílula com 16 px nas pontas para pausa e REC, que nunca saem da pílula (280×48, aberta 392×48; a pergunta de descarte encolhe); Fontes em 360×420 com o modo antes das miniaturas (rótulo Mode), miniaturas 148×84 em grade space-between alinhada às teclas, rolagem própria com barra de 6 px e fade, miniaturas com imagem inteira e nome embaixo; preview da região P1 na miniatura do monitor (borda branca, véu, tamanho em DM Mono, legenda 'REC records this area.') e protótipo voltando a Fontes com a região guardada; keycap OK verde translúcida (green-glass, mesmo tamanho do GET, estado sem ação) no lugar do check do modelo baixado em Ajustes, com o rádio azul marcando o selecionado; alertas direção A também no app e no protótipo, com a luz de estado ao lado do ícone (à esquerda), texto a partir de 52 px. Herda a v22.

Pasta: `versoes/v23/` · site offline: `versoes/v23/site/index.html`

## v22 · 2026-12-08

v1.6.4 com a alavanca V3 do PinSwitch (em refino, sem commit até a auditoria): todo liga/desliga é a alavanca de lado (pino serrilhado girando ±26° sobre base de PBT, fenda de luz verde com aro fino, prop led padrão ligada, apagada quando desativado; sm 36×30, md 58×48), no spec §3.5/§7.3, MARCA §8, app (PinSwitch.vue) e protótipo; alertas com a tecla pequena kc sm de 32 px também no §4.1; Fontes: teclas de modo espalhadas (space-between), nome longo do dispositivo cortado no fim com reticências e título, risco diagonal no medidor indisponível; Permissões e primeiro modelo 360×368 no app; protótipo com CONTINUE azul e pinos ao lado dos medidores no Idle. Herda tudo da v21.

Pasta: `versoes/v22/` · site offline: `versoes/v22/site/index.html`

## v21 · 2026-12-06

v1.6.4 (em refino, sem commit até a auditoria): Idle com REC à direita (rótulo e atalho à esquerda), marca compacta sem tagline no §4.1, ícone da fonte por tipo (monitor, app-window, scan), ⚙ e ✕ a 8 px, alvo do pino de 32 px e linhas com pino de 36 px em Settings, 6 px entre as linhas de modelo, dicas de atalho do menu em text-secondary; luz de estado no PinSwitch (acesa ligado, apagada desligado e sempre apagada quando desativado, prop led padrão true); seção Decisões definidas no MARCA.md; auditoria: links e rótulos em text-secondary, REC sem LED em repouso, Sources com REC antes de DONE na região guardada, §4.8 com LIBRARY e ABOUT, Sobre sem auto-update, ícones de busca em secondary; todo CONTINUE é a tecla azul, também desativado (azul a 45 %); telas do app só com o wordmark compacto, sem tagline (Permissões e primeiro modelo); Permissões e primeiro modelo em 360×368 (sem o vão acima do rodapé, 24 px antes do CONTINUE); pílula com mudo do microfone (272×48) e Keep controls open na forma larga 384×48 (direção C); alertas como lâmpada de painel (direção A): luz de estado no canto, uma tecla de 28 px, alternativa em texto, ✕ para fechar, descartar segurando

Pasta: `versoes/v21/` · site offline: `versoes/v21/site/index.html`

## v20 · 2026-12-05

v1.6.3: contraste medido, links text-secondary, menu color-mix, teclas azuis opacas, wordmark sem R azul e sem LED no protótipo, ícone settings-2, avisos de microfone e disco na Jornada 12, hard-drive no índice

Pasta: `versoes/v20/` · site offline: `versoes/v20/site/index.html`

## v19 · 2026-12-05

DESIGN_SPEC v1.6.2: aviso de recuperação Discard/Recover, dicas de atalho em text-secondary, Enter na região volta a Sources, menu da pílula, formato e qualidade, ações da Biblioteca

Pasta: `versoes/v19/` · site offline: `versoes/v19/site/index.html`

## v18 · 2026-11-30

Marca fechada (MARCA.md: só o c colorido, LED apagado/aceso/piscando, bandeja com a tecla c, ícone do app, wordmark compacto e logos novos), DESIGN_SPEC v1.5, seção Jornada com 20 telas na ordem de uso revisada por 2 Haiku, 2 Sonnet e 1 Opus, abertura com o LED no c. Cópia publicada: https://claude.ai/artifact/RyqHsvZcas95KTSAwAyWyy

Pasta: `versoes/v18/` · site offline: `versoes/v18/site/index.html`
