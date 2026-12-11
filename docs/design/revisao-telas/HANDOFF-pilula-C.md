# Pílula: mudo do microfone e controles abertos (direção C · pílula larga)

Decisão do Gabriel em 2026-12-06: implementar a proposta "KEYREC · proposta da pílula (mudo e menu expandido)" na **direção C, pílula larga**.

- Protótipo interativo (privado do Gabriel): https://claude.ai/artifact/WVReMFATiCNVTUK2uS2Dp1. No seletor "Direção", escolha "C · larga".
- Arquivos locais, legíveis do disco (worktree `E:\CAMPOS-DEV\06-PRO-IDEIAS\REC-refino-telas`, branch `design/refino-telas`, sem commit):
  - `docs/design/revisao-telas/proposta-pilula.html`: abrir no navegador; tem demo, quadros de estado e a seção "O que mudaria na DESIGN_SPEC".
  - `docs/design/revisao-telas/proposta_pilula.py`: o gerador, com a marcação de referência em `pill()`, `mic_btn()`, `sys_btn()`, `menu()`, `confirm()`, `PILL_CSS` e `JS`.
- Base visual: `screens.py` (`pill`) e `bundle.css` do design system no mesmo worktree. A pílula segue a spec v1.6.4: [II] à esquerda, ■ à direita.

## O que construir

### 1. Mudo do microfone na pílula (sempre visível)

- Fica 4 px à direita do medidor junto. É um IconButton plano de 28 px, não uma tecla.
- Pílula compacta com **272×48**, contra 248×48 hoje. Ordem: `[II] ⋯ tempo medidor [mic] … [■]`.
- O botão funciona como alternância com `aria-pressed`. O rótulo acessível fixo é "Mute microphone"; o title muda entre "Mute mic · Ctrl+Shift+U" e "Unmute mic · Ctrl+Shift+U".
- Estados:
  - **live**: ícone `mic`.
  - **muted**: ícone `mic-off`, botão afundado (fundo `surface.sunken`, sombra interna leve, ícone `text.primary`).
  - **off** (indisponível): `mic-off` a 40 %, desativado, title "Microphone unavailable".
- Medidor junto: mostra só as entradas que estão indo para o arquivo. Com todas mudas, fica no estado mudo da §3.3: barras na cor do trilho, a 50 %, sem risco. O risco diagonal (`.meter.cut`) é só para entrada indisponível.
- Atalho global novo: Mute mic `CmdOrCtrl+Shift+U`, configurável.
  - No macOS ⌘⇧U; no Windows Ctrl+Shift+U. Mostrar só o do SO, como os outros.
  - No Linux (fase 2) o Ctrl+Shift+U é do IBus, então lá precisará de outro padrão.
- Settings › Shortcuts ganha a linha Mute mic.

### 2. Menu ⋯

- Itens, nesta ordem:
  1. Mute mic / Unmute mic, mostrando o atalho
  2. Mute system / Unmute system
  3. Add marker (Ctrl+Shift+M)
  4. separador
  5. **Keep controls open**, um `menuitemcheckbox`
  6. separador
  7. Discard…
- O menu passa a ter 224 px de largura: o atalho do Windows não cabe em 200.

### 3. Controles abertos: direção C, pílula larga

- Com "Keep controls open" marcado, os controles entram **na mesma fileira**, entre a leitura e o ■:
  - Mute system (`volume` / `volume-x`, `aria-pressed`)
  - Add marker (`flag`, `aria-keyshortcuts="Control+Shift+M"`)
  - um fio vertical
  - Discard… (`trash-2`)
- O grupo é `role="group"` com `aria-label="More controls"`.
- A pílula vai de **272×48 para 384×48**, e a **altura não muda**: não cresce para cima nem para baixo, na borda de cima ou na de baixo.
- O ⋯ é substituído por um botão "Collapse controls" (ícone horizontal, `aria-expanded="true"`, `aria-controls` do grupo). Recolher devolve a pílula a 272 e o foco ao ⋯.
- Esc não recolhe, porque os controles foram fixados; esc fecha só menus e a confirmação.
- A escolha fica salva como `pill.controls` (`compact` por padrão, ou `expanded`), e a próxima gravação começa como a anterior terminou. "Reset window position" não muda essa escolha.
- **Pausado:** continua aberto, os medidores esvaziam, os mudos funcionam e Add marker fica desativado.
- **Discard:** continua pedindo confirmação, como na Jornada 11.
- **Movimento:** ao alargar e encolher, transição de largura curta (`duration.base` / `easing.out` ao abrir; fechar mais rápido, cerca de 160 ms). Com movimento reduzido ou por atalho de teclado, muda na hora.
- **Para onde a janela alarga** (a proposta não fixou): manter a pílula dentro da área de trabalho. Sugestão: alargar mantendo o centro da pílula e limitar às bordas da tela. Isso é da §5 (Window), que é do REC; decida e registre lá.

### 4. Acessibilidade

- Mic com `aria-pressed` e `aria-keyshortcuts`.
- Recolher com `aria-expanded` e `aria-controls`.
- "Keep controls open" como `menuitemcheckbox`.
- Região viva com os anúncios "Microphone muted", "Microphone on", "Controls open" e "Controls collapsed".
- Foco visível.
- Os controles novos ficam fora da captura, como a pílula (`setContentProtection(true)`).

### 5. Textos

- Strings novas em `locales/en` e `pt-BR`.

## Decisões em aberto (padrões da proposta até o Gabriel dizer outra coisa)

- Atalho: Ctrl+Shift+U.
- Texto da opção: "Keep controls open".
- Add marker em pausa: desativado.
- A escolha compacto/aberto fica só no ⋯; Settings não ganha esse controle.

## Contras conhecidos da C (o Gabriel escolheu mesmo assim)

- 384 px no topo da tela cobrem abas e títulos.
- São nove controles numa linha, com o descartar perto do ■.
- O medidor continua junto, sem mostrar qual canal está mudo. O botão afundado é o sinal.

## O que muda no design (fonte local)

- DESIGN_SPEC §4.4, §4.5, §3.3, §3.9 (forma de alternância do IconButton e ícones `flag`, `trash-2`, `chevrons-down-up`), §2.8 e §6, como na seção "O que mudaria na DESIGN_SPEC" da proposta, trocando a gaveta 272×88 pela pílula larga 384×48.
- A **§5 é do REC**: tamanhos 272×48 e 384×48, `pill.controls` e o atalho novo.
- Jornada 10 e 13 ganham os estados.
- O app de hoje ainda põe o ■ à esquerda e não tem Mute system no ⋯. A implementação segue a spec v1.6.4.

## Regras do projeto

- Ver `CLAUDE.md` e `AGENTS.md`: sem push na main, sem mexer em tags, workflows, `package.json` sem necessidade, nem em `resources/whisper/binaries.json`. Commits sem trailer de co-autoria do Claude.
- Testes: rodar typecheck, lint, Prettier e os testes dos componentes tocados. Listar as baselines do Playwright que mudam antes de regravar, e regravar só com o OK do Gabriel.
