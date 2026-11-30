# KEYREC: decisões de marca

Fechadas em 2026-11-30. Este arquivo é a fonte de verdade da identidade visual. Figma, artefatos e o protótipo HTML são cópias geradas a partir de `docs/design/`, e nenhuma delas pode ser a única fonte nem depender de uma conta.

## 1. Símbolo e LED

- O LED fica na tecla **c**, que é vermelha. A opção "K com LED" foi descartada.
- Só o c é colorido. K, E, Y, R e E são teclas brancas (neutras), no tema claro e no escuro. O R em vidro azul saiu da marca.

## 2. Regra do LED (estado do app)

| Estado | LED do c |
|---|---|
| Padrão (marca parada, materiais, app fechado) | apagado |
| App aberto (pop-up visível) | aceso fixo |
| Gravando | pisca (`duration-pulse` 1600 ms) |

Reduced motion: gravando, o LED fica aceso fixo em vez de piscar.

## 3. Ícone da bandeja

Uma tecla **C** com três estados:

| Estado | Ícone |
|---|---|
| App em segundo plano, pop-up fechado | tecla branca, LED apagado |
| Pop-up aberto | tecla vermelha, LED aceso |
| Gravando | tecla vermelha, LED piscando |

## 4. Ícone do app (Dock, Menu Iniciar, instalador, site)

Tecla c vermelha com o LED aceso, sobre o fundo escuro Night Board (`#151517`). Feita a partir do sprite `docs/design/keycaps/` (red). Tamanhos: 16 a 1024 px.

## 5. Wordmark na interface

- Seis teclas pequenas (20 px), sem a tagline, no cabeçalho do Idle e do Transcrevendo.
- A tagline "Transcription & Recording" fica só na tela de Permissões, na abertura e no marketing.

## 6. Abertura (Motion)

"Teclado aceso": as seis teclas já estão na fileira, apagadas, e acendem em onda da esquerda para a direita. Depois o c vermelho é clicado (afunda e volta com mola amortecida), e o LED acende **no próprio c** ao voltar, para então respirar. Sem brilho de fundo nem anel. Filme: https://claude.ai/artifact/KkukaKAxrK3nrrFyFxQyHo (cópia; o roteiro vale por este arquivo).

## 7. Fonte de verdade e cópias

- Fonte: `docs/design/` (este arquivo, `DESIGN_SPEC.md`, `tokens.json`, `keycaps/`, `design-system/`).
- Cópias: o artefato do design system (publicado nesta conta; o link antigo `SDPRBkfdYomHnxsKMaM8iD` ficou congelado na versão 17), o Figma (via plugin `figma-plugin/`) e `prototype/index.html`.
- Toda mudança entra primeiro aqui; as cópias são regeneradas depois.

## A aplicar

- Wordmark, sprites e telas (`design-system/gerador-fluxos/screens.py`, `bundle.css`): R neutro, LED no c conforme a regra, cabeçalho sem tagline.
- Ícone da bandeja (`tray_svg` em `screens.py`, `TrayIcon`), com os três estados.
- Ícone do app, gerado a partir do sprite red.
- Filme: LED de volta no c, depois do clique.
- `DESIGN_SPEC.md`, README do design system, plugin do Figma e protótipo.
