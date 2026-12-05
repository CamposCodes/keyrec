# Aceite da v1 (Windows)

Checklist de completude da v1: o que precisa estar pronto para publicar a primeira Release para os colaboradores. Escopo pelas decisões de 2026-12-04 (`docs/plan/00-decisions.md`): só Windows, sem assinatura de código, repositório privado, atualização manual por Release, auto-update fora (futuro).

**Auditoria feita em 2026-12-05**, só com leitura: arquivos da árvore de trabalho na branch `design/v18-marca-e-jornada`, `grep`, `git` e `gh` (sem rodar testes, builds nem o app). Um item só está marcado `[x]` quando a evidência abaixo dele prova o critério. Código que existe mas não foi testado nesta auditoria conta como **não comprovado**.

Situação da árvore no momento da auditoria: 31 commits locais à frente de `origin/main` (`git rev-list --count origin/main..HEAD`), a branch não existe no remoto, e há 59 arquivos alterados ou novos sem commit (`git status --short`), entre eles `src/shared/machine/recordingMachine.ts`, `src/shared/ipc/library.ts`, `src/shared/ipc/recording.ts`, `src/shared/settingsSchema.ts` e os specs E2E de gravação.

Resumo: **0 de 24 itens comprovados.** (O pedido original fala em 21 itens; a lista pedida tem 24 e todos estão aqui.)

## A. Funcionalidades

### A1. Backlog da v1 fechado

- [ ] **Critério:** toda tarefa de `docs/plan/BACKLOG.md` que vale para a v1 (fora as marcadas FUTURE e DES-01) está fechada, com evidência registrada no `ANDAMENTO.md`.
- **Estado atual:** não comprovado.
  - O `BACKLOG.md` não tem coluna de estado: nenhuma linha de tarefa está marcada como feita (`grep -iE "\| *(done|feito)|✅"` só acha a linha 35, que é o estado `done` da tabela de janelas, não uma tarefa).
  - Pelo `ANDAMENTO.md`, só as ondas 0 a 3 estão dadas como completas. Ficam em andamento ou sem conferência, entre outras: CAP-09, CAP-10 e CAP-11 (parciais), CAP-12, STO-04, TRX-09 a TRX-12, UI-02, UI-06, UI-07, UI-08, UI-10, UI-11, CAP-14, PKG-08, TEST-06, TEST-09 a TEST-11.
  - Arquivos que o BACKLOG exige e não existem: `docs/qa/capture-matrix.md` e `tests/e2e/capture.spec.ts` (CAP-14). `tests/e2e/packaged/` só tem `launch.spec.ts`, que abre o app empacotado mas não instala nem grava (PKG-08 pede instalar, abrir e gravar).

### A2. Telas do design conferidas

- [ ] **Critério:** cada tela da Jornada v18 e do `docs/design/DESIGN_SPEC.md` §4 foi comparada com o app, nos dois temas, e as divergências foram corrigidas ou registradas (UI-11, com o protótipo local como referência, sem Figma).
- **Estado atual:** não comprovado.
  - Existe a referência: `tests/visual/reference/win32/` tem 18 imagens (9 telas × 2 temas) e `tests/visual/prototype.spec.ts` (TEST-07).
  - UI-11 (passe de acessibilidade e paridade visual) não começou, pelo `ANDAMENTO.md`. `tests/e2e/a11y/` só tem `launch.a11y.spec.ts`.
  - Divergência aberta registrada pelo TEST-07: na tela idle escura, o protótipo ainda mostra o R azul e o LED aceso no c, contra o MARCA v1.5/v1.6.

### A3. Fluxo completo no Windows

- [ ] **Critério:** num Windows real, com a Release instalada: gravar (tela, janela e região), pausar, parar, transcrever com o modelo real, ver a tela Pronto, exportar e abrir o vídeo. Evidência: seções 1 a 4 de `docs/qa/roteiro-windows.md` marcadas.
- **Estado atual:** não comprovado. Não existe Release (`gh release list --repo CamposCodes/keyrec` vazio) e o roteiro foi escrito hoje, sem execução. O E2E automático usa fontes sintéticas e stubs do ffmpeg e do whisper.

### A4. Recuperação, disco, bandeja, atalhos, configurações e biblioteca

- [ ] **Critério:** seções 5 a 9 do roteiro Windows marcadas, e os cenários FR-03, FR-04, FR-05, FR-06, SM-26, SM-27, HK-01..06, TR-01..05, ST-01..05 e LIB-01..03 do `docs/plan/05-test-strategy.md` passando.
- **Estado atual:** não comprovado. O código existe (`src/main/capture/recovery.ts`, `disk-guard.ts`, `src/main/tray/`, `src/main/hotkeys/`, `src/renderer/views/settings/`, `views/library/`), mas há lacunas conhecidas no próprio código:
  - Disco: não há aviso antes da parada por pouco espaço (SM-27 pede "warning toast first"); `disk-guard.ts` só bloqueia abaixo de 500 MiB e para abaixo de 200 MiB.
  - Microfone desconectado: a spec pede continuar e avisar (`02-capture.md`); `src/main/capture/commands.ts` só reage ao fim da faixa de vídeo.
  - Aviso de recuperação com uma ação só (ver B5).

### A5. Traduções

- [ ] **Critério:** `en` e `pt-BR` com as mesmas chaves (`npm run check:i18n` verde), nenhum texto cru nem cortado nas telas (E2E de i18n verde), e a troca de idioma atualiza pop-up e bandeja (I18N-01..04). A revisão nativa do pt-BR fica fora, por decisão de 2026-12-04.
- **Estado atual:** não comprovado. As duas pastas `locales/en` e `locales/pt-BR` têm os mesmos 11 arquivos (`diff` das listagens), mas `check:i18n` e o E2E de i18n não foram rodados nesta auditoria.

## B. Pedidos do Coordenador

### B1. Totais da biblioteca

- [ ] **Critério:** o cabeçalho da Biblioteca mostra o número e o tamanho de **todas** as gravações, vindos de `library.list`, e não só das 200 carregadas.
- **Estado atual:** aberto pela metade. O contrato já tem os totais (`src/shared/ipc/library.ts`, linhas 255 a 263: `total`, `totalCount`, `totalBytes`; arquivo sem commit). Mas `src/renderer/views/library/LibraryPanel.vue`, linha 64, ainda calcula o tamanho somando só os itens carregados (`items.value.reduce(...)`).

### B2. Menu `⋯` da pílula

- [ ] **Critério:** o `⋯` da pílula abre Silenciar mic, Silenciar sistema, Adicionar marcador e Descartar (DESIGN_SPEC §4.4), e cada um funciona.
- **Estado atual:** aberto. Os canais existem no contrato (`src/shared/ipc/recording.ts`: `setMicMuted`, marcador, `recording.discard`; sem commit) e no serviço (`src/main/capture/service.ts`, `setMicMuted`), com teste novo `tests/integration/capture/pill-menu.test.ts` (sem commit). Mas o botão da pílula continua desligado: `src/renderer/views/RecordingView.vue`, linha 51, `<IconButton class="kr-pill__more" ... disabled>`.

### B3. Formato e qualidade

- [ ] **Critério:** `capture.format` (webm, mp4) e `capture.quality` (high, medium, low) nas configurações, com os padrões do `02-capture.md`, com seletor em Ajustes > Saída (DESIGN_SPEC §4.8, "Format / Quality") e usados pela gravação.
- **Estado atual:** aberto. O schema já tem os campos (`src/shared/settingsSchema.ts`, linhas 148 e 150, padrões `webm` e `high`; `src/shared/capture/vocabulary.ts`, linhas 51 e 58; sem commit). `src/renderer/views/settings/SettingsView.vue` não tem nenhum seletor de formato ou qualidade (a seção Saída só tem a pasta e "Trocar").

### B4. Enter na região

- [ ] **Critério:** Enter no seletor de região confirma, volta para Fontes com a área guardada e não começa a gravar (decisão do Coordenador de 2026-12-05, SM-08). Esc volta para Fontes sem área.
- **Estado atual:** implementado na árvore, sem commit e sem teste rodado. A máquina tem o evento `regionConfirmed` (`src/shared/machine/recordingMachine.ts`, linhas 22, 80 e 136), `src/main/capture/commands.ts` o usa, e `tests/e2e/recording-controls.spec.ts` (linhas 80 a 98) espera `sourceSelect` depois de Esc e de Enter. Falta rodar e commitar.

### B5. Aviso de recuperação

- [ ] **Critério:** o aviso "Gravação recuperada" tem duas ações, Recuperar e Descartar; Descartar manda o parcial para a Lixeira (decisão do Coordenador de 2026-12-05, Jornada 06). O DESIGN_SPEC §3.7 é alinhado.
- **Estado atual:** aberto. `src/renderer/composables/useRecoveryNotice.ts` ainda mostra uma ação só, **Abrir** (e o teste `useRecoveryNotice.test.ts`, linha 13, exige "one action only"). O canal para descartar existe (`library.discardRecovered`, usado pelo E2E FR-06 em `tests/e2e/recording/failures.spec.ts`, linhas 106 a 140), e o `Toast` ganhou suporte a segunda ação (`useToasts.ts`, linha 31), mas o aviso não o usa.

### B6. Change requests da v1 fechados

- [ ] **Critério:** nenhum item de `docs/plan/CHANGE-REQUESTS.md` com "Estado: pendente" que valha para a v1 (os obsoletos e os de fase 2 marcados como tal).
- **Estado atual:** aberto. `grep -c "Estado 2026-12-04: pendente"` dá **75** itens pendentes (169 aplicados, 11 obsoletos). O resumo no topo do arquivo diz 79; a diferença não foi reconciliada. Os pendentes estão divididos por pacote no topo do arquivo (os maiores: P com 18, C com 9, G e H com 6 cada). Ninguém reconferiu desde 2026-12-04.

## C. Testes

### C1. Os 9 `test.fixme` destravados

- [ ] **Critério:** nenhum `test.fixme` nos specs de `tests/e2e`, e os testes que eram fixme passam.
- **Estado atual:** destravados no código, não comprovados.
  - Na árvore de trabalho, `grep -rn "fixme" tests/` não acha nada.
  - No `HEAD` havia 8 (`git grep fixme HEAD -- tests/`): LIB-02 (`app-suite/library.spec.ts`), FR-02, FR-03 e FR-06 (`recording/failures.spec.ts`), SM-06, SM-18, SM-24 e SM-26 (`recording/states.spec.ts`). O nono, a linha em inglês do i18n, saiu no commit `fbb3585`. Todos os 8 agora são `test(...)` normais, mas em arquivos **sem commit**, e não foram rodados nesta auditoria.

### C2. Cobertura

- [ ] **Critério:** `vitest run --coverage` completo atinge os limites de `docs/plan/05-test-strategy.md` §7, configurados em `vitest.config.mts`, na árvore que vai para a main.
- **Estado atual:** não comprovado. O `ANDAMENTO.md` registra 96,78% de linhas com todos os limites atendidos em 2026-12-04, mas o código mudou depois (59 arquivos sem commit) e não houve nova rodada.

### C3. Regressão completa

- [ ] **Critério:** `npm run typecheck`, `npm run lint`, `npm run format:check`, Vitest completo e E2E completo verdes, duas rodadas seguidas, na árvore final.
- **Estado atual:** não comprovado. A última rodada verde registrada é de 2026-12-04 (`ANDAMENTO.md`: Vitest 9674 passam; E2E 181 passam e 14 pulados, com 2 de 4 rodadas verdes). Depois disso houve 4 commits locais e as mudanças sem commit.

### C4. CI no GitHub

- [ ] **Critério:** `ci.yml`, `e2e.yml` e `nightly.yml` verdes no GitHub, no commit que vai virar a Release.
- **Estado atual:** não comprovado. `gh run list --repo CamposCodes/keyrec` mostra só execuções na `main` de 2026-11-29 (um "CI" com sucesso e outro com falha, e o `whisper-build` com falha). `e2e.yml` e `nightly.yml` nunca rodaram no GitHub (commit local `90bb7f6`). A branch atual não foi enviada ao remoto.

### C5. Binários reais

- [ ] **Critério:** os testes `@real-binary` (`tests/integration/ffmpeg/real-binary.test.ts`, `service.real.test.ts`, `tests/integration/transcription/binary.test.ts`) passam com o ffmpeg e o whisper-cli fixados, e o pacote do Windows leva os dois (`verify:package` sem `--allow-missing whisper`).
- **Estado atual:** não comprovado. O ffmpeg do win32-x64 está em `resources/bin/win32-x64/` (`ffmpeg.exe`, `ffprobe.exe`). O whisper-cli não tem pin: `resources/whisper/binaries.json` não existe (ver D3), e o `ci.yml` empacota com `allow_missing: whisper`.

### C6. Instalador por cima (N-1 para N)

- [ ] **Critério:** `docs/qa/update-n-1.md` executado no Windows com duas Releases reais, com gravações, configurações e versão em Sobre conferidas.
- **Estado atual:** não comprovado. O roteiro existe, mas não há nenhuma Release publicada (`gh release list` vazio), então não houve execução.

### C7. Roteiro Windows

- [ ] **Critério:** `docs/qa/roteiro-windows.md` executado na Release candidata, com o resultado geral marcado e as lacunas anotadas.
- **Estado atual:** não comprovado. O roteiro foi escrito em 2026-12-05 e não foi executado.

## D. Publicação

### D1. Designs externos no projeto

- [ ] **Critério:** os designs que estão fora do repositório foram copiados para `docs/design/`, conforme o `CLAUDE.md` ("nenhuma decisão pode existir só num artefato ou numa conta").
- **Estado atual:** aberto. O `ANDAMENTO.md` diz "Antes do push faltam: a cópia dos designs externos para `docs/design` (aguardando o caminho do usuário)", e a lista do Coordenador mantém "onde ficam os designs externos" como decisão exclusiva do usuário.

### D2. Código na main

- [ ] **Critério:** tudo commitado, branch enviada, PR aberto e mesclado na `main` com o CI verde. Push e merge são decisão do usuário.
- **Estado atual:** aberto. `origin/main` está em `3c71e25` (onda 3). A branch local tem 31 commits à frente, não existe no remoto e tem 59 arquivos sem commit.

### D3. `binaries.json` pelo usuário

- [ ] **Critério:** o usuário disparou o `whisper-build` com `release_tag`, a execução passou nos alvos da v1, e o usuário commitou `resources/whisper/binaries.json` (agentes não geram nem editam esse arquivo).
- **Estado atual:** aberto. `resources/whisper/` só tem `VERSION.json`. A única execução (2026-11-29) falhou em três alvos. A correção do workflow está no disco desde 2026-12-05, sem commit e sem nova execução (`ANDAMENTO.md`).

### D4. FFmpeg espelhado

- [ ] **Critério:** os quatro arquivos do pin espelhados num lugar que não expira, antes de 2026-12-11, e o download do CI funcionando depois que o release diário sumir. Passo a passo em `docs/qa/ffmpeg-espelho.md`.
- **Estado atual:** aberto. `resources/ffmpeg/VERSION.json` tem `"mirrors": []` (linha 102). O release upstream `autobuild-2026-11-28-13-45` ainda existe em 2026-12-05. Atenção: o repositório é privado (`gh repo view`: `PRIVATE`) e o `fetch-ffmpeg.mjs` baixa sem token, então um espelho no próprio `CamposCodes/keyrec` não funciona como `mirrors` sem mudar os workflows (opções no `ffmpeg-espelho.md`).

### D5. Release publicada, com notas de como abrir sem assinatura

- [ ] **Critério:** uma tag `v*` gerou uma Release **publicada** (não rascunho) com os instaladores de Windows e o `SHA256SUMS`, e as notas explicam como abrir o app sem assinatura e como atualizar por cima.
- **Estado atual:** aberto pela metade.
  - As notas estão prontas no código: `scripts/verify-signatures.notes.ts`, `buildReleaseNotes`, linhas 128 a 141, escreve a seção "Unsigned builds" ("SmartScreen says "Windows protected your PC". Choose **More info**, then **Run anyway**.") e a seção "Updating" (instalar por cima, sem auto-update). O `release.yml` usa esse texto (linhas 745 a 769, `--notes-file`).
  - Não existe nenhuma Release (`gh release list --repo CamposCodes/keyrec` vazio).
  - O `ANDAMENTO.md` registra uma ação do usuário pendente no GitHub: criar o environment `release` (os jobs de build e de checksums usam `environment: release`, `release.yml` linhas 238 e 588). Num repositório privado isso pode exigir plano pago; sem ele, é preciso tirar `environment: release` desses jobs.
  - O `release.yml` ainda monta macOS e Linux além do Windows. Fora do escopo da v1, mas o macOS não tem ffmpeg fixado (CAP-15), e uma tag não monta sem ele.

### D6. `ANDAMENTO.md` limpo

- [ ] **Critério:** `docs/plan/ANDAMENTO.md` reflete o estado real e não traz como "pendente" ou "nada iniciado" o que já foi feito, nem o contrário.
- **Estado atual:** aberto. O arquivo não está no git (`git ls-files` vazio) e se contradiz: o cabeçalho diz "Atualizado em 2026-12-02 (HEAD `bef0694`)", e as seções "Onda 7" e "Onda 8" ainda dizem "Nada iniciado" para UI-06, UI-07 e UI-10, que existem e foram commitadas (`d587946`). As "Pendências de decisão" ainda listam como abertos os links externos e a licença do FFmpeg, decididos em 2026-12-04.

## Como atualizar este checklist

Ao fechar um item, marque `[x]` e troque o "Estado atual" pela evidência nova: o comando e a saída, o commit, o link da execução do CI ou da Release. Não marque com base só na existência de arquivo.
