> Arquivo: histórico do ANDAMENTO até 2026-12-15 (ondas, subagentes, hashes). Não é fonte de estado; o estado vigente está em `../ANDAMENTO.md`.

# KEYREC: andamento

Atualizado em 2026-12-02, na branch `design/v18-marca-e-jornada` (HEAD `bef0694`).

## Publicação e aprovação (2026-12-15)

- **Push e merge:** conferido em 2026-12-15, todo o trabalho commitado já estava na `main` do remoto (`7a7f199`, PR #29), inclusive `0833d52` (conserto do whisper-build). Nenhuma branch local tinha commits fora da `main`, exceto `backup/refino-telas-5fe588a` (snapshot v21 antigo, não integrado).
- **Jornada 04 (tela de primeiro modelo do Windows): APROVADA pelo usuário em 2026-12-15.**
- **Fica de fora:** o WIP não commitado do worktree principal em `design/v18-marca-e-jornada` (51 arquivos) e o stash `wip: Linux visual spec fixes` ficam intocados, porque podem ser de outro agente. `IdleView.vue` modificado em `REC-idle-rec-direita`, idem.

## Onda de design v22 a v31 no app (2026-12-11, branch `feat/design-v29-completo`, worktree `REC-refino-telas`, sem push)

- **Feito:** pílula C (280×48, 392×48 com os controles abertos, menu ⋯ de 224, descarte como alerta sob a pílula), mudo do mic (Ctrl+Shift+U) e mudo do sistema, prévia da região por monitor, alertas do painel (12 px abaixo, 328 de largura), "Can't start recording" com o Idle bloqueado por falta de disco, boas-vindas "You're all set", abertura do Idle, contagem com tremor e partículas, marcador (flash com a bandeira e atalho global).
- **Fechamento:** o protótipo agora desenha a pílula da §4.4 (commits `3e3d9b5`, `39cef13`), snapshot de design v31 (`db06ed1`). O bloqueio do Idle por disco vive no contexto da máquina (`diskBlocked`) e só sai com `diskFreed`, mesmo saindo e voltando ao Idle (`d435042`). Referências do protótipo win32 regravadas (`0f39483`); as baselines win32 de app-views não mudaram.
- **Validação (2026-12-11): VERDE.** typecheck, eslint, prettier, i18n (389 mensagens); Vitest 10025 passaram, 46 pulados; E2E 231 passaram, 10 pulados, 1 instável (`states.spec.ts:198`, passa 3/3 isolado e na pasta `recording` 45/45); app-views win32 4/4.
- **Pendente:** baselines Linux: as de composite estão em dia (PR #29); as de app-views e protótipo no Linux ficam para a fase 2, porque essas suítes rodam só no Windows; tela de primeiro modelo do Windows (Jornada 04), ainda "proposta" no design; o snapshot v31 traz o quadro "controls open" do protótipo dentro da pilha das pílulas (corrigido na fonte depois, entra na v32); artefato externo do design system segue atrás da versão local.

## Levantamento de 2026-12-04 (leitura da árvore de arquivos, sem rodar testes)

Anula o que as seções abaixo dizem ser "pendente" ou "nada iniciado" quando houver arquivo correspondente aqui. HEAD continua `bef0694`; há cerca de 268 arquivos alterados ou novos sem commit.

- **Commitado:** ondas 0 a 3 completas e a maior parte da onda 4 (captura, região, hotkeys, ffmpeg, downloader de modelos, exportadores, componentes compostos, workflows de release).
- **Existe no disco, sem commit, falta validar:**
  - Biblioteca e recuperação: `src/main/services/library/reconcile.ts` e `retention.ts` (STO-04), `src/main/capture/recovery.ts` (CAP-12), `disk-guard.ts` (CAP-11, parcial), `src/main/modules/library-maintenance.ts`.
  - Transcrição: `src/main/transcription/service.ts` e `benchmark.ts` (TRX-10, TRX-12), `src/main/modules/transcription.ts`. TRX-09 (worker do whisper-cli) segue parcial.
  - Bandeja: `src/main/modules/tray.ts` e `src/main/tray/` (UI-08), só o código; falta conferir.
  - UI: `src/renderer/views/` tem Boot, Idle, SourceSelect, Countdown, Recording, Paused, Transcribing, Done, Permissions, Error, `library/` e `settings/` (UI-06, UI-07, UI-10). Completude não conferida.
- **Em andamento:** CAP-09 (máquina XState), CAP-10 (recorte de região), CAP-11.
- **Falta no plano:** TRX-11 (gerenciador de modelos na UI), UI-11, PKG-08, CAP-13, CAP-14, CAP-15, TEST-06, 07, 09, 10 e 11.
- **Falta fora do backlog:** estabilizar a onda 4 (falhas no Vitest, erros de typecheck web e lint), configurar upstream da branch, reconferir `CHANGE-REQUESTS.md`.
- **Decisão de 2026-12-04 (FECHADA):** pendência do Figma (DES-01 e reconferência da v18). O Figma não será usado; o design fica somente nos documentos locais em `docs/design`.
- **Decisão de 2026-12-04 (FECHADA):** o repositório `CamposCodes/keyrec` continua PRIVADO e a atualização do REC é manual: colaboradores baixam a Release no GitHub. Auto-update (PKG-06) fica desligado/adiado até o produto sair para mais pessoas.
- **Tarefa futura (não é pendência atual):** auto-update (PKG-06, `electron-updater`). Será desenvolvido quando todo o projeto já tiver sido testado e o repositório puder ficar público.
- **Pendências humanas:** ver a seção "Pendências de decisão e de humano" abaixo (`binaries.json`).
- **Remoto, conferido em 2026-12-04:** `origin` = https://github.com/CamposCodes/keyrec.git, que só tem `main` (em `3c71e25`). A branch `design/v18-marca-e-jornada` não existe no remoto, então o upstream não foi configurado. Push e merge só depois de typecheck, lint e testes (unit, contract e E2E) verdes, por decisão do usuário. Sem force push.
- **Validação geral, 2026-12-04: VERDE.** typecheck 0 erros, lint e prettier limpos, Vitest 9674 passam, E2E completo 181 passam e 14 pulados (2 de 4 rodadas completas verdes; as outras 2 tiveram uma falha cada, por carga, que passa isolada). Corrigidos: SEC-17 (boot tolera falta do preload, `src/renderer/bridge/missing.ts`), region-overlay (o Windows não reporta isFullScreen com thickFrame false; o teste confere os limites), TR-01 (os apps de teste agora isolam a pasta Videos em `src/main/testing/early.ts`), harness net.fetch (espera idle).
- **Commits locais, 2026-12-04, sem push:** `375152d` docs(plan), `afa8a62` shared, `5ad06a7` main, `d587946` renderer, `c9b0a07` testes, `59f8ef1` (Vitest exclui `scripts/test/scripts.test.ts`, que roda com `node --test` num passo novo do ci.yml). Em 2026-12-05: `0833d52` (whisper-build: upload Linux pelo workspace, vulkan opcional no Windows com CPU obrigatório; falta o usuário disparar) e `fca3fb2` (canais `recording.setMicMuted`, `recording.addMarker`, `recording.discard`; eventos `regionConfirmed`, `micMuted`, `discarded`; `capture.format` webm|mp4 padrão webm e `capture.quality` high|medium|low padrão high; `totalCount`/`totalBytes` na listagem; `library.discardRecovered`; 9 fixme destravados; Vitest 9720 verde com cobertura). Decisão (Coordenador, 2026-12-05): o aviso de recuperação mostra Discard e Recover, como na v18; Discard manda as recuperadas à lixeira. Depois: `03e65c1` e `af520cd` (docs/qa: roteiro Windows, espelho FFmpeg, aceite v1, instalação por cima só Windows), `ed0f1e9` (spec empacotada 6/6; FFmpeg real verde; whisper real falha só por falta do binário), `d9c37e7` (evento `recording.warning`: aviso de disco baixo antes da parada SM-27, microfone desconectado, matriz de captura CAP-14 em `docs/qa/capture-matrix.md` e `tests/e2e/capture.spec.ts`), `ecbc85d` (canal `recording.setToastSpace`: avisos abaixo da pílula com ícones, FR-13). Depois: `13e483b` (canal `recording.setPillSpace`, `region` no snapshot, evento `forgetRegion`), `9ef3bc2` (início com pouco disco só mostra Error), `d90fddb` (FFmpeg fixado em `autobuild-2026-11-30-12-45` LGPL, checksums do arquivo oficial; espelho e prazo de 11/12 encerrados), `6e0075d` (release.yml só por tag, sem environment, só Windows), `087b1f8` (FR-06 espera a lixeira). **Validação final de 2026-12-05: VERDE** — typecheck, lint, prettier, i18n; Vitest 9793 passaram com cobertura; E2E completo 226 passaram, 10 pulados, FR-06 corrigido e 3/3 em repetição. 57 commits locais à frente de origin/main; push e merge aguardam a confirmação do usuário. Ficaram fora: `CLAUDE.md` e `AGENTS.md` (linha que aponta para este arquivo, que não é commitado) e este ANDAMENTO.
- **Antes do push faltam:** a cópia dos designs externos para `docs/design` (aguardando o caminho do usuário) e uma rodada final de validação. Pergunta ao usuário: apagar 16 pastas de teste em `C:\Users\gcamp\Videos\KEYREC\2026-12`?
- **Refactor de `docs/design/`: FECHADO em 2026-12-04, commit `4b8372c`.** O commit tem 126 arquivos, todos em `docs/design/`, e nenhuma referência a caminho antigo ficou quebrada.
- **`resources/whisper/binaries.json`, revisado em 2026-12-04: continua ABERTO, sem commit.** O arquivo não existe e não há fonte verificável para ele. O repositório CamposCodes/keyrec não tem release nem tag, e o release upstream v1.9.6 tem 0 assets. A única execução do whisper-build (46204263517, 2026-11-29) falhou em três dos seis alvos. No win32-x64 falhou o smoke test `vulkan-module-loads`. No linux-x64 e no linux-arm64 o upload não achou `/__w/_temp/dist/*`, provavelmente porque o caminho do container difere do caminho do runner. Por isso os jobs de checksums e de publicação foram pulados. Para fechar: corrigir essas falhas, rodar o whisper-build com `release_tag` e copiar o `binaries.json` gerado para `resources/whisper/`, conferindo com `npm run fetch:whisper`. **Correção no disco em 2026-12-05, sem commit e ainda não executada no CI:** o job build passa a usar `$RUNNER_TEMP` nos passos e grava os arquivos em `whisper-dist/` no workspace (caminho igual dentro e fora do container). No win32-x64 o smoke roda com `--vulkan-smoke optional`: se o módulo Vulkan não carregar (o runner não tem GPU), vira aviso, e os testes de CPU continuam obrigatórios. No linux-x64 o Vulkan segue obrigatório (lavapipe). Só uma nova execução disparada pelo usuário confirma.

## Plano de execução 2026-12-04

Consolida o trabalho aberto. Fontes: BACKLOG.md, este arquivo, CHANGE-REQUESTS.md e `git status` (87 modificados, 100 novos, 1 removido, tudo sem commit). Decisões de 2026-12-04 já aplicadas: sem assinatura de código, sem Figma, repositório privado com atualização manual, auto-update futuro, revisão pt-BR fora, ícones finais. Existência de arquivo não prova tarefa pronta: cada pacote abaixo termina com critério de verificação.

### 1. Pacotes de trabalho

Legenda: **P** = pode rodar em paralelo com os demais pacotes independentes; **S** = sequencial, depende do que está na coluna.

| # | Pacote | Objetivo | Áreas | Critério de pronto | Depende de | P/S |
|---|---|---|---|---|---|---|
| A | Estabilização da onda 4 | Zerar falhas de Vitest (19 do Menu, estilos do overlay e de compostos, TranscriptView, tokens, workflow de release), erros de typecheck web (Menu, SourcePicker, SourceRow, TranscriptView) e 50 erros de lint, mais 23 arquivos do Prettier | `src/renderer/components/composite/`, `src/overlay/`, `tests/unit/`, `.github/workflows/release.yml` | `npm run typecheck`, `lint`, `format:check` e `vitest run` verdes no Windows | nada | P, mas bloqueia o commit de B a E |
| B | Commit e publicação do que existe | Revisar e commitar o refactor de `docs/design/arquivo/` (56 arquivos no stage) e o código novo em commits por tema; configurar upstream de `design/v18-marca-e-jornada`, push, PR e merge | git, `.gitignore` (confirmar que `coverage/`, `playwright-report/`, `test-results/` não entram) | Árvore limpa, branch no remoto privado, merge feito | A | S |
| C | CAP-09 máquina de gravação | Fechar a máquina XState única e o CaptureService no processo principal | `src/shared/machine/recordingMachine.ts`, `src/main/modules/recording.ts`, `src/main/capture/service.ts` | Matriz de estados SM do `05-test-strategy.md` coberta por teste unitário e um E2E de início, pausa e parada | nada | P |
| D | CAP-10 e CAP-11 | CAP-10: recorte de região validado no E2E com a máquina real. CAP-11: política de erro completa (tabela do `02-capture.md` §8) além da guarda de disco já feita | `src/capture-renderer/`, `src/main/capture/disk-guard.ts` | Cada código de erro da tabela tem teste; E2E de disco cheio e região passam | C | S |
| E | CAP-12 recuperação de crash | Fechar o fluxo de arranque: varredura, prompt, job de recuperação, marcação de sessão | `src/main/capture/recovery.ts`, `src/main/modules/library-maintenance.ts` | E2E com SIGKILL e relançamento recupera o `.partial` | C | S |
| F | STO-04 biblioteca | Validar reconciliação e retenção (arquivo ausente, lixeira, lista de `.partial`) | `src/main/services/library/reconcile.ts`, `retention.ts` | Testes unitários e de integração verdes | nada | P |
| G | TRX-09 worker do whisper-cli | Utility process que roda o whisper-cli (argumentos do `03-transcription.md` §3, parser de progresso, JSON para `Transcript`) | `src/utility/transcriber/`, `src/main/transcription/` | Teste com `speech-16k-mono.wav` e o modelo tiny; cancelamento em até 3 s | binário do pacote J | S |
| H | TRX-10 TranscriptionService | Fila, estados, progresso limitado, cancelamento ao sair, códigos de erro, handlers IPC | `src/main/transcription/service.ts`, `src/main/ipc/handlers/trx.ts` | Contrato IPC e testes de estado verdes | G | S |
| I | TRX-11 UI de transcrição | Gerenciador de modelos (linhas de 32px, GET, ✓, retomar, apagar), seletor de idioma, barra de progresso com cancelar, diálogo de exportar. Não há pasta de views de modelos | `src/renderer/features/transcription/`, `locales/*/transcription.json` | Baixar, retomar e apagar pela UI; exportar grava no disco; axe sem violação séria | H, TRX-08 (feito) | S |
| J | whisper-build e `binaries.json` | Rodar `whisper-build.yml` sem assinatura (aviso aceito), commitar `resources/whisper/binaries.json` (hoje só existe `VERSION.json`) | `.github/workflows/whisper-build.yml`, `resources/whisper/` | `binaries.json` commitado com checksums; resolvedor TRX-07 encontra o binário nas 3 plataformas | nada | P (humano dispara o workflow) |
| K | UI-02 e UI-06 views de gravação | Ponte `useRecording` e views Idle, SourceSelect, Countdown, Recording, Paused conforme DESIGN_SPEC | `src/renderer/views/`, `src/renderer/composables/` | Cada estado da máquina renderiza a view certa; E2E do fluxo feliz | C | S |
| L | UI-07 views de resultado | Processing, Done (copiar, abrir, revelar, lixeira), Permissions, textos de todos os códigos de erro | `src/renderer/views/`, `locales/*/errors.json` | Cada código de erro tem texto en e pt-BR; E2E do fluxo até Done | H, K | S |
| M | UI-10 e UI-08 | Settings (geral, áudio, transcrição com lista de modelos, hotkeys, sobre) e Biblioteca; bandeja com ícone por estado, menu localizado e 5 recentes; aplicar `launchAtLogin` (CR do STO-01) | `src/renderer/views/settings/`, `library/`, `src/main/tray/`, `src/main/modules/tray.ts`, `locales/*/tray.json` | Persistência de configuração e menu da bandeja testados por estado e idioma | I para a lista de modelos; bandeja só precisa de C | Bandeja P, Settings S |
| N | UI-11 acessibilidade e paridade | Passe de acessibilidade, movimento e paridade visual. Sem Figma: a referência é `docs/design/prototype/index.html` e o DESIGN_SPEC | renderer inteiro, `tests/visual/`, `tests/e2e/a11y/` | axe sem violação séria; contraste conforme §6; `toHaveScreenshot` estável | K, L, M, O | S, por último |
| O | TEST-07 referência visual | Capturar cada `[data-screen]` do protótipo, claro e escuro, nos tamanhos do spec | `tests/visual/prototype.spec.ts`, `tests/visual/reference/` | 9 telas × 2 temas gravados e reproduzíveis | nada | P |
| P | TEST-06 CI de E2E | `e2e.yml` em 3 sistemas e `nightly.yml`, scripts de cobertura de cenários e de relatório de testes instáveis | `.github/workflows/`, `scripts/test/` | E2E verde em 3 sistemas, actions fixadas por SHA | nada | P |
| Q | TEST-09, 10 e 11 | E2E de transcrição, suíte do fluxo de gravação (SM-01..34, FR-01..12) e suíte do app. Sem assinatura, o grupo UPD do TEST-11 e o "update assinado" do PKG-08 saem do escopo | `tests/e2e/transcription/`, `recording/`, `app/` | Todos os IDs de cenário mapeados e passando | I, K, L, M, P | S |
| R | CAP-14 matriz entre sistemas | Documentar e rodar as células automatizáveis; Linux sem áudio do sistema entra como limitação por decisão | `docs/qa/capture-matrix.md`, `tests/e2e/capture.spec.ts` | Cada célula passa ou tem limitação registrada | C a E, K, P | S |
| S | CAP-13 verificação em build | QA manual em build sem assinatura: no Mac o bloqueio do Gatekeeper é aceito, registrar o passo de liberação e confirmar tela e microfone após a permissão | `docs/qa/capture-packaging.md` | Notas commitadas, gravação ok no Windows e no Mac | build de release, máquina Mac (humano) | S |
| T | CAP-15 ffmpeg LGPL no macOS | Workflow que compila o ffmpeg para darwin-arm64 e darwin-x64 (tarball com SHA-256 e GPG, dav1d estático) | `.github/workflows/`, `resources/ffmpeg/VERSION.json`, `scripts/fetch-ffmpeg.mjs` | Os dois alvos deixam de usar `build-from-source`; o app abre o ffmpeg no Mac | nada | P |
| U | PKG-08 smoke empacotado | Instalar, abrir, gravar com mock nos 3 sistemas. Sem etapa de atualização N-1 para N | `tests/e2e/packaged/` | Verde nos 3 sistemas | P, build empacotado | S |
| V | Change requests abertos | Reconferir `CHANGE-REQUESTS.md` item a item e marcar "aplicado" ou abrir tarefa. Já citados: `locales/*/errors.json`, encaminhamento de logs dos utility processes, `launchAtLogin`, `library.open/reveal/trash` (STO-03), ffprobe (CAP-07) | `docs/plan/CHANGE-REQUESTS.md` | Cada item com marca de estado | nada | P |
| W | Higiene dos docs de agentes | Separar regras permanentes e notas de ondas em `AGENT-BRIEF.md`; alinhar `AGENTS.md` e `CLAUDE.md`; atualizar o BACKLOG e o `ANDAMENTO.md` às decisões de 2026-12-04 (ARCH-17 e PKG-06 reclassificados, UI-11 sem Figma, CAP-13 sem assinatura) | `docs/plan/`, `AGENTS.md`, `CLAUDE.md` | Sem referência a Figma, assinatura ou atualizador como trabalho atual | nada | P |
| X | Release manual | Conferir `release.yml` em modo sem assinatura com `GITHUB_TOKEN`: gera instaladores, publica a Release (não rascunho) para colaboradores baixarem. Sem `latest*.yml` consumido por updater | `.github/workflows/release.yml`, `electron-builder.yml` | Uma tag gera uma Release baixável nos 3 sistemas | A, B, J | S |

Futuro, fora do plano atual: auto-update (PKG-06) e as etapas de assinatura (ARCH-17, notarização).

### 2. Decisões que ainda dependem do usuário

1. **Áudio do sistema no Linux v1** (CR de CAP-01): o plano e o backlog já assumem "sem", com a opção desabilitada e explicada na UI. Confirmar que continua assim.
2. **Links externos permitidos** (CR de ARCH-09): assumido só `github.com`. Confirmar.
3. **Licença do FFmpeg:** assumido LGPL-3.0+. Confirmar (afeta o CAP-15).
4. **Mac sem assinatura:** confirmar que o público do Mac aceita liberar o app manualmente (clique direito, Abrir), já que o Gatekeeper bloqueia por padrão e o ffmpeg e o whisper-cli também são binários sem assinatura.
5. **Quem dispara o `whisper-build`** e quem commita `binaries.json` (pacote J).
6. **Máquina Mac e Linux para a QA manual** (CAP-13, CAP-14): quem tem acesso a cada uma.
7. **Escopo do v1 por sistema:** se o primeiro lançamento é só Windows, os pacotes R, S, T e U reduzem. O backlog assume os três.

### 3. Ordem sugerida

1. **Já:** A (estabilização), J (disparar `whisper-build`), V (change requests), W (docs), O, P e T em paralelo. Nenhum depende de outro.
2. **Depois de A:** B (commitar e publicar o que existe), para a base deixar de ter 188 arquivos soltos.
3. **Núcleo de gravação:** C, depois D e E em paralelo; F em paralelo desde o início.
4. **Transcrição:** G (após J), depois H, depois I.
5. **UI:** K (após C), depois L (após H e K), M (bandeja pode começar após C; Settings após I).
6. **Testes de fluxo:** Q e R conforme as views fecham.
7. **Fechamento:** N (UI-11), S (QA manual), U (smoke empacotado) e X (release manual).

Caminho crítico: C, K, L, Q, N, U, X. Os pacotes G, H e I correm ao lado e se juntam em L.

## Coordenação 2026-12-04

Coordenador técnico (terminal "Coordenador"). Base: `git status` com 193 entradas sem commit, quase todas em `src/`, `locales/`, `tests/e2e`, `tests/unit`, `vitest.config.mts` e `release.yml`, todas do terminal REC.

### Julgamento do plano

Regra: só roda em paralelo agora o que usa arquivos novos ou docs que o REC não toca. O resto espera o REC fechar a estabilização.

| Pacote | Veredito | Motivo |
|---|---|---|
| A | REC, não paralelizar | É a estabilização do que o REC já edita (composite, overlay, tests/unit, release.yml). Duas mãos nos mesmos arquivos geram conflito. |
| B | Espera A | Commit e push só com typecheck, lint e testes verdes. Commits por tema, só quando o REC liberar a árvore. |
| C, D, E, F | REC | `recording.ts`, `service.ts`, `recovery.ts`, `reconcile.ts` já existem sem commit e estão em mãos do REC. Ordem: C, depois D e E, F em paralelo. |
| G, H, I | REC (G, H) e fila (I) | `transcription/*` e `utility/transcriber` estão modificados pelo REC. G depende do binário do J. Dependência oculta: G e H compartilham `src/shared/transcription/types.ts`, modificado. I só começa depois de H. |
| J | Humano e REC | O REC trata o whisper-build. Falta corrigir as 3 falhas da execução de 29/11 antes de disparar. Decisão 5 abaixo. |
| K, L, M | Fila, REC | `src/renderer/views/` e `features/` já existem sem commit. Não abrir segundo agente aqui. M bandeja pode ir depois de C. |
| N | Por último | Depende de K, L, M, O. |
| O | APROVADO, paralelo | Só arquivos novos em `tests/visual/`. |
| P | APROVADO, paralelo, ajustado | Só workflows novos e `scripts/test/`. Ajuste: não editar `package.json` nem `release.yml` (REC); scripts npm ficam como pendência. |
| Q | Fila | Depende de I, K, L, M, P. |
| R, S | Fila e humano | R depende de C a E, K, P. S precisa de Mac. |
| T | APROVADO, paralelo | Workflow novo; `VERSION.json` e `fetch-ffmpeg.mjs` só se não estiverem modificados. Checksums vêm só de execução real. |
| U | Fila | Depende de P e build empacotado. |
| V | APROVADO, paralelo, só leitura | Só escreve em `CHANGE-REQUESTS.md`, que ninguém edita. Alimenta o REC. |
| W | Dividido | Agora só `AGENT-BRIEF.md`. `CLAUDE.md`, `AGENTS.md`, `BACKLOG.md` e `00-decisions.md` estão modificados pelo REC: esperar. |
| X | Fila | `release.yml` está modificado pelo REC; depende de A, B, J. |

Dependência oculta: a decisão 7 (v1 só Windows) muda R, S, T e U. Recomendação 7 abaixo; T segue rodando porque só prepara workflow, sem custo de integração.

### Recomendações para as 7 decisões abertas

Todas foram aceitas pelo usuário em 2026-12-04. Ver "Decisões do usuário" logo abaixo.

1. Áudio do sistema no Linux v1: manter sem, com opção desabilitada e explicada na UI. Usuário.
2. Links externos: só `github.com`. Usuário.
3. FFmpeg: LGPL-3.0+ sem `--enable-gpl` nem `--enable-nonfree`. Usuário (afeta T).
4. Mac sem assinatura: aceitar o bloqueio manual (clique direito, Abrir) e documentar o passo no README. Só vale se houver público Mac no v1. Usuário.
5. whisper-build e `binaries.json`: o REC corrige as 3 falhas e o usuário dispara o workflow no GitHub; o commit do `binaries.json` fica com quem dispara, nunca gerado à mão. Usuário.
6. Mac e Linux para QA manual: quem tem a máquina. Usuário. Alternativa sem máquina: runners do GitHub cobrem só smoke automatizado.
7. v1 só Windows: recomendado. Reduz R, S, U e deixa Mac e Linux como segunda fase. Usuário.

### Decisões do usuário (2026-12-04, via Jarvis): FECHADAS

Aceitas todas as recomendações acima:

- Linux sem áudio do sistema na v1.
- Links externos só `github.com`.
- FFmpeg LGPL.
- Mac aceita o bloqueio manual.
- **v1 só Windows.**
- QA manual em Mac e Linux: fora do escopo da v1.
- whisper-build: o REC pode consertar o workflow; quem dispara e commita o `binaries.json` é o usuário.

Consequências:

- R, S, T e U ficam restritos ao Windows ou adiados para a fase 2.
- O workflow do T fica commitado sem rodar.
- As licenças divergem por plataforma. Os builds de Windows e Linux já fixados têm `--enable-version3`, portanto são LGPL v3. O build do Mac (T) sai LGPL v2.1+. Para a v1 vale v3, que é o que o `licenseAssessment` registra. A escolha para o Mac fica para a fase 2.
- Espelhamento do ffmpeg (prazo 2026-12-11, `pin.mirrors` vazio): os 4 arquivos são os de Windows x64 e arm64 e os de Linux x64 e arm64, todos de um `autobuild` do FFmpeg-Builds, que expira. Para a v1, o crítico são os 2 de Windows.

### Divisão de trabalho com o REC (proposta de 2026-12-04, aguardando aceite do REC)

| Dono | Pacotes | Área de arquivos |
|---|---|---|
| REC | A, B, C, D, E, G, H, conserto do workflow do J, X | `src/main/capture`, `src/main/modules/recording*`, `src/shared/machine`, `src/main/transcription`, `src/utility`, `src/main/ipc`, `src/shared/ipc`, `.github/workflows/release.yml` e `whisper-build.yml`, `electron-builder.yml`, `package.json` |
| Coordenador | F, I, K, L, M, N, Q, W, pendências de P e T | `src/main/services/library`, `src/renderer/views`, `features`, `composables`, `src/main/tray`, `locales/*`, `tests/e2e`, `tests/visual`, `docs/plan` (exceto quando o REC fechar uma onda) |

Regras:

- O Coordenador só começa em `src/renderer` e `locales` depois do commit do B.
- O F pode começar logo depois do A, porque tem arquivos próprios.
- Contrato compartilhado (`src/shared/ipc`, tipos de transcrição): mudança só pelo REC, a pedido.
- Cada lado commita só os próprios arquivos.

### Status dos subagentes (Opus, disparados nesta sessão)

| Pacote | Status |
|---|---|
| O referência visual | feito (TEST-07), commit local. São 18 imagens (9 telas, tema claro e escuro), só em `reference/win32`, estáveis em 2 execuções. Linux grava na primeira execução. Divergência: na tela idle-dark o protótipo ainda mostra o R azul e o LED aceso no c, contra o MARCA v1.5/v1.6; corrigir no protótipo e regravar com `KEYREC_UPDATE_REFERENCE=1`. Sem axe nem modo live |
| P CI de E2E | feito, commit local `90bb7f6`: `e2e.yml`, `nightly.yml` e `scripts/test/` (cobertura de cenários, relatório de testes instáveis, 3 testes passando). SHAs das actions conferidos. Nunca rodou no GitHub. Pendências: actionlint antes do merge; cobertura de cenários em 6 de 41 (roda com `--report-only` até Q); script `test:ci-scripts` no `package.json` (fica para depois do REC); `error-code-coverage.ts` não feito |
| T ffmpeg macOS | workflow `ffmpeg-build.yml` pronto, commit local `7d1b2cd`, nunca executado. Pendências: versão e SHA do dav1d (placeholders), `MACOS_MIN` 12.0 a confirmar, licença sai LGPL v2.1+ (o `licenseAssessment` diz v3: usuário escolhe), criar environment `ffmpeg-release`, disparar, colar os `.pin.json` no `VERSION.json`, atualizar `licenses/ffmpeg/NOTICE.txt` |
| V change requests | feito, commit local `9fce144`. 255 itens: 165 aplicados (só por grep, testes não rodados), 79 pendentes por pacote (P 18, C 9, G 6, H 6...), 11 obsoletos. Humano: confirmar `EXTERNAL_LINK_HOSTS`; espelhar os arquivos do ffmpeg (`mirrors` vazio) antes de 2026-12-11. A lista de pendentes de A vai para o REC |
| W (parcial, AGENT-BRIEF) | feito, commit local `5a2c4ad`. Resto do W, depois do B: tirar o Figma de `CLAUDE.md` e `AGENTS.md` ("Republicar as cópias (artefato, Figma)", `figma-plugin/`); no `00-decisions.md`, corrigir o Figma, o PKG-06 com electron-updater dado como decidido, a Ed25519 "adiada" e o ARCH-17, e acrescentar as 7 decisões de hoje; no `BACKLOG.md`, reclassificar o Figma, o PKG-06/Ed25519, o ARCH-17 e o CAP-13 |
| Q gravação (`tests/e2e/recording/`, novo) | feito (TEST-10), commit local `0c990e6`. 43 testes: 34 passam, 7 fixme, 2 skip de macOS. Para o REC: ligar os faults `stopTimeout` e `trackEnded@ms` (`capture-window.ts`/`session.ts`) e o `enospc@chunk:N` (`chunk-writer.ts` recebendo o FaultyFs); Escape na `SourceSelectView.vue`; ação de descartar a recuperação (FR-06, `useRecoveryNotice.ts` mais IPC de lixeira); `recording-controls.spec.ts:62` espera idle, mas o Escape na região volta para sourceSelect, como diz a matriz. Matriz: o SM-04 só desabilita o botão no v18 |
| Q transcrição e app (`tests/e2e/transcription/`, `tests/e2e/app-suite/`, novos) | feito (TEST-09 e TEST-11, sem UPD), commit local `3390b86`. 44 testes passam e 2 ficam em fixme. `scenario-coverage` 41/41, o que permite tirar o `--report-only` do `e2e.yml` depois do B. Para o REC: overflow em pt-BR em `.kr-model__note` (`ModelManager.vue` ou texto mais curto em `locales/pt-BR/transcription.json`); seam `library` em `src/main/testing/seams/` para o LIB-02. Rodou contra o `out/` antigo; rodar de novo depois do B |
| Divergências de design | Feitas, com commits locais: atalhos de menu em text-secondary (`7aeea00`); teste do aviso de recuperação com uma ação só (`14f87e0`); "Re-run as…" com menu de idiomas e `trx.start` (`268c8bc`). **Enter na região:** precisa de contrato do REC: evento `regionConfirmed` em `regionSelect` indo para `sourceSelect`; `source.kind: 'region'` com o retângulo no snapshot; `commands.ts` `start()` para depois da confirmação; `recording-controls.spec.ts` espera `sourceSelect` no Escape e no Enter. **Contradições no `docs/design`, decisão do usuário:** o aviso de recuperação tem uma ação no §3.7, mas Recover e Discard na Jornada06; dicas em tertiary ainda permitidas no §3.6 e no §6; Enter na região vai para Sources na Jornada08 e para o Idle no Fluxo4 |
| Ellipsis só em dispositivo e caminho (§4.3 e `i18n.spec`); "Re-transcribe…" da biblioteca com escolha de idioma | Feito, com commits locais `fbb3585` e `f9fc71f`. A isenção vale para quem tem `data-overflow="ellipsis"` (`SourceRow.vue`, `SettingsView.vue`). Em pt-BR, a nota do modelo foi encurtada. Os dois fixme do i18n saíram. O `fbb3585` commitou mudanças que já estavam na árvore sem autor conhecido, provavelmente do REC. "Re-transcribe" usa `useLanguageMenu`. Foco do teclado ao reabrir o menu não conferido |
| Design v19 (DESIGN_SPEC v1.6.2) | Feito, commit local `3b6c630`, snapshot `docs/design/versoes/v19/`. Entraram: o aviso de recuperação com Discard e Recover, as dicas em text-secondary, o Enter na região voltando para Sources, o Mute e Unmute da pílula e o formato e a qualidade nas Configurações. O artefato publicado segue na v18. A página `revisao-telas` não foi regenerada |
| Configurações (formato, qualidade) e totais da biblioteca | Feito, commit local `6dfafbc`. Os seletores ficam na seção OUTPUT. O cabeçalho da biblioteca usa `totalCount` e `totalBytes`. O aviso de recuperação já estava ligado pelo REC. App-suite E2E 28/28. A cobertura nova é só unitária |
| Pílula ⋯ e região | Feito no renderer, commit local `b6ae3b0`. O menu tem Mute/Unmute, Marker e Discard com confirmação. Sources mostra a região guardada e o REC grava. Lacunas no main, decididas e passadas ao REC: (1) a janela da pílula (248×48) cresce enquanto o menu ou um toast estiver aberto, em `sizes.ts` e `popup.ts`; (2) o snapshot leva `region: {x,y,w,h} \| null`, e Esc sem região volta a `kind` anterior; (3) a região sobrevive a Back e DONE até a fonte mudar, e o Idle não a apaga. Marker e Discard ficaram sem ícone (não existem no design system). Mute system está fora da v1 |
| Biblioteca: abrir e copiar a transcrição | feito, commit local `6dd9262`, com os canais que já existiam. Ainda diverge: "Re-transcribe…" sem a escolha de modelo e idioma (junta com o "Re-run as…"); total do cabeçalho conta só as 200 carregadas (pedir ao REC um total no `library.list`); ícones no menu que o protótipo não tem. Copiar não tem E2E |
| Resto do W, ícone template da bandeja no macOS, revisão do detector do `i18n.spec` | feito, commits locais `cd13cf7`, `8da408e` e `a86fa58`. A bandeja do macOS usa template, mas os PNGs são coloridos e precisam de versão monocromática na fase 2 do Mac. A exceção de ellipsis no `i18n.spec` foi revertida porque escondia cortes reais. O teste em inglês ficou em fixme: o nome do dispositivo em `SourceRow` corta. Proposta do Coordenador: o §4.3 passa a permitir reticências só em nome de dispositivo e em caminho, isentos por classe, e o resto continua proibido. Ficaram sem revisão menções a Figma e assinatura em `docs/plan/01` a `05` |
| Menu ⋯ da pílula; seletores de formato e qualidade | fila: contrato IPC e campos `capture.format`/`capture.quality` pedidos ao REC |

**Decisões do Coordenador, que é o decisor do projeto por delegação do usuário (2026-12-05):**

1. **Aviso de recuperação:** duas ações, Recover e Discard, como na Jornada06. Discard manda o parcial para a lixeira. O §3.7 do DESIGN_SPEC deve ser alinhado.
2. **Dicas de atalho:** sempre text-secondary. O §3.6 e o §6 devem ser alinhados.
3. **Enter na região:** confirma e volta para Sources com a região guardada, como na Jornada08. O Fluxo4 está errado.
4. **Contratos do REC:**
   - Menu ⋯ da pílula: canais mute, marker e discard.
   - `capture.format` e `capture.quality`: valores e padrões pelo `02-capture.md`.
   - Total no `library.list`.
   - Evento `regionConfirmed`.
5. **Regra geral para dúvidas de design:** vale a Jornada v18 sobre o texto do spec, e o spec é corrigido depois.

6. **Release (2026-12-05):**
   - **FFmpeg:** pin no autobuild-2026-11-30 do FFmpeg-Builds, com checksums do arquivo oficial da release. O espelho deixa de existir e o prazo de 11/12 cai. Antes do commit, verificar o fetch nos 2 alvos Windows e a linha de configure LGPL.
   - **Environment de release:** sai dos jobs; o disparo é só por tag.
   - **Release da v1:** só Windows; macOS e Linux saem da matriz até a fase 2.
7. **UI-11 (N): primeiro passe feito.** Commits locais `4d79898`, `e35c7db` e `a16b6b7`.
   - axe: de 9 tipos de violação séria para 0, nos dois temas e nos dois idiomas.
   - Foram adicionados testes de contraste, de reduced motion e de paridade visual (app-views, só win32).
   - Pendências: o menu da pílula fica em fixme até a janela crescer (REC); Boot e Processing não são escaneados.
9. **Segundo passe de UI-11 feito.** Commits locais `2c5b9a1`, `31dfd85`, `71731d1`, `7d2de62` e `97382ab`.
   - Entraram: a pílula na ordem do protótipo, o Idle com wordmark completo, o well SCREEN e os pins à esquerda, a ordem de Sources e a correção do a11y instável (140/140 com repeat 5).
   - Diferença contra o protótipo caiu para 6–24%. O resto vem sobretudo de dados fictícios.
   - Decisões: o ícone de ajustes fica com os sliders (`settings-2`, o único do registro); o R neutro do app está certo e o protótipo é que está desatualizado.
   - Em andamento: o resto de Sources (chip com o nome, "Mode", ícones nos modos, título centralizado) e o design v20 (contraste do §6, Back neutro, protótipo com a marca vigente).
   - Pendências: as baselines composite de Linux precisam ser regravadas via `e2e.yml` update-snapshots. As referências do `prototype.spec.ts` precisam ser regravadas depois do v20.
10. **Design v20 (DESIGN_SPEC v1.6.3):** commit local `2ec9749`.
    - Entraram: os contrastes medidos no §6, o Back neutro, o menu com color-mix, o `settings-2`, os avisos de microfone e de disco da Jornada 12 e o protótipo com a marca vigente.
    - O `hard-drive.svg` está no `design-system.json`, com `blob: null` até a republicação do artefato.
    - As referências do protótipo foram regravadas e estão estáveis em 2 execuções (commit `9609268`).
    - Revisar a tradução pt-BR dos avisos da Jornada 12.
11. **Sources e menu da pílula fechados.**
    - Sources: commit local `f3b96c9`, com o chip do nome dentro da miniatura, "Mode" e o título centralizado. A diferença para o protótipo ficou em 23,3% no claro e 23,8% no escuro.
    - **Decisão:** os botões de modo ficam sem ícone na v1. `app-window` e `scan` não existem no design system, e ícone só em Screen deixaria a fileira inconsistente.
    - a11y do menu da pílula aberto: commit `5e0bac1`, 10/10 com repeat 2.
    - Pendência: o FR-06 (`failures.spec.ts:144`) falhou numa rodada. É do REC, recuperação.
8. **Decisão: acessibilidade vence o protótipo.** Os links Back e `.kr-view__link` ficam em text-secondary, não em azul. No resto, vale a Jornada v19.
   - Segundo passe em andamento: ordem da pílula, layout do Idle e de Sources, teste a11y instável.
   - Depois disso, uma versão de design nova vai alinhar o §6 aos contrastes medidos: tertiary claro 2,88:1, legenda laranja 5,36:1, legenda verde 8,27:1. Também registra o Back neutro.

Continuam exclusivas do usuário: apagar as pastas de teste em Vídeos, push ou merge na main, e onde ficam os designs externos.

**Fase 2, depois da estabilização do REC (commits `375152d` a `c9b0a07`):** o Coordenador está liberado para refinar biblioteca, renderer, bandeja, traduções, E2E, acessibilidade e docs. Continuam proibidos: `src/main/capture`, `src/main/transcription`, `src/shared/ipc`, `src/shared/machine`, `settingsSchema`, `release.yml` e `whisper-build.yml`. Commits só locais até o REC publicar.

**Divisão acertada com o REC (2026-12-04), substitui a proposta acima.**

- **REC:** A com os 4 change requests, C a I, K, L, M, PKG-06 conforme as decisões de hoje, conserto do whisper-build (sem disparar e sem commitar o `binaries.json`) e B, só com tudo verde.
- **Coordenador:** W no `AGENT-BRIEF` agora e o resto do W depois do B. Q em arquivos novos. R e U como docs e specs novos, só Windows. N por último.
- **Bloqueado para o Coordenador até o B:** `src/`, `locales/`, `tests/e2e` e `tests/unit` existentes, `vitest.config`, `release.yml`, `whisper-build.yml`, `BACKLOG`, `00-decisions`, `CLAUDE.md` e `AGENTS.md`.
- **Commits locais do Coordenador:** entram no push do B. O origin só tem a `main`.

Fila com ordem: REC fecha A, depois B; em seguida C, D e E, F; G, H, I; K, L, M; Q, R; N, S, U, X. Os subagentes só commitam localmente e só os próprios arquivos.

## Como este arquivo foi montado

Fontes: `docs/plan/BACKLOG.md` (tarefas e ondas), `docs/plan/CHANGE-REQUESTS.md`, `docs/plan/00-decisions.md`, `git log` (5 commits) e a existência dos arquivos em `src/`, `tests/`, `.github/` e `build/`.

Limites:

- O levantamento inicial usou os arquivos e as mensagens de commit. As verificações executadas na retomada estão registradas abaixo. Nas demais tarefas, a presença de código e teste ainda precisa de validação.
- Não tive acesso às conversas das sessões de agentes, só ao que ficou no repositório. O que foi decidido e não gravou arquivo não aparece.
- Itens marcados com "?" precisam ser conferidos por quem conhece a tarefa.
- Atualize este arquivo ao fechar cada onda.

## Histórico

| Data | Commit | O que entrou |
|---|---|---|
| 2026-11-27 | (planos) | Planos 01 a 05, BACKLOG consolidado, decisões do usuário, auditoria de dependências |
| 2026-11-28 | `ed51806` | Ondas 0 a 2: scaffold Electron 45.5 + Vue 3 + TS, segurança (protocolo `app://`, CSP, guardas de navegação e permissão), IPC tipado, logger, i18n (en, pt-BR), tokens e tema, medidores de áudio, pipeline do whisper.cpp, manifesto de modelos, config do electron-builder, suítes Vitest e Playwright, CI |
| 2026-11-28 | `3c71e25` | Onda 3: bridge de preload, utility processes, serviço de permissões, fuses e ASAR integrity, capacidades de captura, ffmpeg LGPL, escrita de chunks à prova de crash, settings, biblioteca SQLite com FTS5, contrato IPC de transcrição, família de keycaps e primitivos, seams de teste |
| 2026-11-30 | `03b7b8a` | Design v18: marca fechada, DESIGN_SPEC v1.5, jornada com 20 telas, abertura com o LED no c, `versionar.py`, snapshot `versoes/v18/` |
| 2026-11-30 | `d2f3f63` | Onda 4 (maior parte): renderer de captura, região, hotkeys, jobs do ffmpeg, downloader de modelos, overlay, workflows de release |
| 2026-12-02 | `bef0694` | `AGENTS.md` para Codex e outros agentes; nota no `CLAUDE.md` |

## Feito

### Ondas 0 a 3 (completas, segundo os commits)

ARCH-01 a ARCH-16, ARCH-20, UI-01, PKG-03, PKG-07, CAP-01 a CAP-04, TRX-02, TRX-03, TRX-04, TRX-07, STO-01, STO-02, UI-03, UI-04, TEST-01, TEST-02, TEST-04.

### Onda 4 (arquivos presentes, conferir fechamento)

| Tarefa | Evidência |
|---|---|
| ARCH-17 release | `.github/workflows/release.yml`, `whisper-build.yml` |
| ARCH-18 regressão de segurança | `tests/unit/security/` |
| ARCH-19 e2e empacotado | `.github/workflows/e2e-packaged.yml` usa o perfil `KEYREC_FUSE_PROFILE=e2e` definido em `build/afterPack-fuses.ts`. Perfil de release mantém o inspetor desligado. Teste em `tests/e2e/packaged/launch.spec.ts`. |
| UI-05 gerenciador do pop-up | `src/main/windows/`, `src/main/modules/popup.ts`, `tests/e2e/popup-window.spec.ts` |
| STO-03 caminhos | `src/main/services/paths*.ts` |
| UI-09 hotkeys | `src/main/hotkeys/`, `tests/e2e/hotkeys.spec.ts` |
| CAP-05 display-media e fontes | `src/main/capture/display-media.ts`, `sources.ts` |
| CAP-06 renderer de captura | `src/capture-renderer/` (mixer, recorders, codecs, chunks, sessão) |
| CAP-07 FfmpegService | `src/main/ffmpeg/` (jobs, locate, service) |
| CAP-08 overlay de região | `src/main/capture/region*.ts`, `src/overlay/`, `tests/e2e/region-overlay.spec.ts` |
| TRX-05 downloader de modelos | `src/main/models/downloader.ts`, `store.ts` |
| TRX-08 exportadores | `src/shared/transcription/export/` |
| UI-12 componentes compostos | `src/renderer/components/composite/`. O menu recebe foco ao montar já aberto. Os 468 testes dos componentes compostos e a checagem de tipos do projeto passaram. |
| UI-03b controles de hardware | `src/renderer/components/hardware/` |
| TEST-03 fixtures Playwright | `tests/e2e/fixtures/` |
| TEST-05 contrato IPC | `tests/contract/` |

### Design

- Jornada de 20 telas. O snapshot imutável v18 registra a spec v1.5. A fonte local em edição já contém a revisão v1.6.1, com pausa à esquerda e parada à direita na pílula de gravação.
- Plugin do Figma em `docs/design/figma-plugin/`. DES-01 (arquivo no Figma) foi feito por esse plugin, não pelo MCP. Fechado em 2026-12-04: o Figma não será mais usado, sem reconferência da v18.
- Cópia publicada do design system: https://claude.ai/artifact/RyqHsvZcas95KTSAwAyWyy

### Infraestrutura para agentes

`AGENTS.md` (Codex e outros) e `CLAUDE.md` (Claude Code); `docs/plan/AGENT-BRIEF.md` com regras duras e armadilhas.

### Retomada da onda 5 em 2026-12-02

- TEST-08 implementada. A dependência `@axe-core/playwright` 4.14.1 já estava instalada. A fixture em `tests/e2e/fixtures/axe.ts` verifica a página inteira e relata a regra e os elementos com violações sérias ou críticas. Em Windows, passaram os três cenários de `tests/e2e/a11y/launch.a11y.spec.ts`: abertura em claro, abertura em escuro e detecção de um botão sem nome acessível.
- O primeiro teste no escuro encontrou contraste insuficiente no texto de abertura. O pop-up agora usa o componente `Surface` com o material informado pelo processo principal. A abertura validada ainda é a tela provisória. As verificações das telas de gravação entram junto com as respectivas views.
- A build de teste passou. O typecheck encontrou erros nos mocks de `region-host.test.ts` e, no projeto web, nos testes de componentes compostos. O lint global encontrou 50 erros em arquivos da onda 4. O Prettier apontou pendências no overlay e nos testes de release, entre outros. Os arquivos de código de TEST-08 e o pop-up passaram na verificação local de lint e formatação.
- Verificação final em Windows: os cinco E2E de abertura e acessibilidade passaram juntos. O Vitest completo teve 9.398 testes aprovados, 43 falhas e 48 ignorados. As falhas estão em seis arquivos de teste: estilos do overlay (19), Menu (19), estilos de componentes compostos (1), TranscriptView (1), tokens de design (1) e workflow de release (2). A checagem global de formatação apontou 23 arquivos. A onda 4 ainda precisa de estabilização antes de ser considerada validada.

### Estabilização do overlay de região

Os testes de estilo de CAP-08 agora leem os arquivos CSS, Vue e HTML diretamente em Node. A comparação com o protótipo normaliza os valores de cor dos dois lados e verifica o bloqueio de rolagem tanto em `html` quanto em `body`. O teste do host reutiliza a janela simulada tipada e cria um logger por caso.

Passaram os 68 testes de `tests/unit/overlay-styles.test.ts` e `src/main/capture/region-host.test.ts`. Na suíte completa do Windows, passaram 9.417 testes, falharam 24 e 48 foram ignorados. O typecheck de Node passou. O projeto web ainda acusa erros nos testes de Menu, SourcePicker, SourceRow e TranscriptView. O foco do menu concentra 19 das 24 falhas do Vitest.

## Falta

### Mudanças locais ainda sem commit

O refactor da pasta de design foi commitado em 2026-12-04 (`4b8372c`) e o código das ondas 5 a 8 em cinco commits locais (`375152d` a `c9b0a07`). Só `CLAUDE.md`, `AGENTS.md` e este arquivo seguem sem commit.

### Onda 5

- CAP-09 em desenvolvimento (2026-12-03). A máquina XState em `src/shared/machine/recordingMachine.ts` registra pausas e resultados de finalização. O módulo `src/main/modules/recording.ts` inicia o ator no processo principal, acompanha permissões e atualiza o estado do pop-up. Passaram seis casos unitários da máquina e do módulo, e a build de teste. O CaptureService em `src/main/capture/service.ts` inicia um gravador já preparado e finaliza a sessão com remux, WAV mono de 16 kHz e atualização do manifesto. Duas integrações com escrita real em pasta temporária e FFmpeg simulado passaram, incluindo uma falha ao extrair o WAV. O pop-up e os atalhos já acionam início, pausa, retomada e parada. O início verifica permissões, prepara as fontes e respeita a contagem configurada. Esc cancela a preparação. Permanecem pendentes a integração com a biblioteca e a transcrição, a validação com hardware físico e a cobertura completa de SM-01 a SM-34. Os seis E2E passaram no Windows, incluindo gravação de fontes sintéticas até a finalização das duas faixas com FFmpeg simulado. Na validação de 04/12/2026, a suíte geral passou com 9.461 testes aprovados e 48 ignorados. A cobertura de linhas foi de 96,78%, com todos os limites atendidos.
- CAP-10 parcial. A janela de captura aceita uma região em pixels físicos, valida os limites e grava a área com TrackProcessor e VideoFrame quando disponíveis, com alternativa via canvas, inclusive quando a fonte chega redimensionada. O teste em Electron no Windows verificou 160 × 90 tanto na preparação quanto no cabeçalho da faixa do WebM. Cada quadro enviado ao codificador contém apenas os pixels do recorte. Passaram também 32 testes de geometria e contrato nesta execução. O botão Região do pop-up abre o seletor em sessões com monitor identificável. Esc volta ao pop-up e Enter grava a região no monitor escolhido. Os três E2E dos controles passaram no Windows com fonte sintética. Faltam integrar os seletores de sistema (incluindo o portal Wayland) e medir CPU a 1080p30.
- STO-04 reconciliação e retenção (`src/main/services/library/` tem só database, migrations, search, service, text, types, view). Pendente.
- TRX-09 worker do whisper-cli: só existem `binary.ts` e o stub/contrato do `utility/transcriber`. Pendente ou parcial (?).
- CAP-13 verificação de captura em build assinado (manual, precisa de ARCH-17 e segredos). Pendente.
- CAP-15 pendente. Os dois alvos macOS ainda usam `build-from-source` em `resources/ffmpeg/VERSION.json` e falta o workflow que compila os arquivos distribuíveis.
- TEST-06 e2e.yml e nightly.yml: só existem `ci.yml`, `e2e-packaged.yml`, `release.yml`, `whisper-build.yml`. Pendente.
- TEST-07 referência visual a partir do protótipo: há `tests/visual/` para keycap, hardware e composite, mas não das telas do protótipo. Parcial (?).

### Onda 6

CAP-11 parcial. O processo principal verifica o volume de destino antes de abrir a captura e bloqueia o início abaixo de 500 MiB. Durante a sessão, consulta o volume a cada 10 segundos e solicita a finalização abaixo de 200 MiB. O E2E no Windows confirmou bloqueio a 499 MiB, início a 500 MiB e manifesto finalizado após uma queda simulada para 199 MiB. Um teste de integração injetou ENOSPC na segunda escrita e falhas ao parar e cancelar o gravador. O primeiro bloco permaneceu intacto, o manifesto foi marcado como error_disk e a sessão informou CAP_E_DISK. Permanecem o aviso antecipado, a estimativa de tempo restante e a recuperação da mídia na reabertura (CAP-12).

UI-08 bandeja, UI-02 ponte do renderer com a máquina (`useRecording`, registro de views), CAP-11 guarda de disco e política de erro, CAP-12 recuperação de crash, TRX-10 TranscriptionService, PKG-06 atualizador. A aplicação do material de janela em `Surface` foi antecipada na abertura durante TEST-08. O pop-up já consulta o estado inicial via recording.getSnapshot, acompanha recording.changed e aplica a revisão mais recente em body[data-state]. Três E2E de abertura e recarga passaram no Windows. Um teste de renderer verifica a chegada de uma notificação antes da resposta inicial. O pop-up já envia os comandos de gravação via IPC. O registro de views continua pendente.

### Onda 7

UI-06 views Idle, SourceSelect, Countdown, Recording, Paused; TRX-11 UI de transcrição e gerenciador de modelos; TRX-12 benchmark e advisor de hardware. Nada iniciado.

### Onda 8

UI-07 views Processing, Done e Permissions (inclui cópia da transcrição via clipboard e textos de todos os códigos de erro); UI-10 Settings e Biblioteca; CAP-14 matriz de captura entre SOs; TEST-09 e2e de transcrição. Nada iniciado.

### Onda 9

UI-11 acessibilidade, movimento e paridade visual; PKG-08 smoke empacotado entre SOs; TEST-10 cenários do fluxo de gravação; TEST-11 suíte do app. Nada iniciado.

## Pendências de decisão e de humano

Decisões já tomadas estão em `docs/plan/00-decisions.md` (appId `com.keyrec.app`, MIT, repo `CamposCodes/keyrec`, Sora + DM Mono, Linux v1 sem áudio do sistema, MP4 sem fallback openh264). Em aberto:

- Links externos permitidos: assumido só `github.com`; confirmar.
- Licença do FFmpeg: assumido LGPL-3.0+; confirmar.
- **Decidido pelo usuário em 2026-12-04:** assinatura de código Apple e Windows (incluindo os binários do whisper no macOS) não será feita por ora, sem investimento. O aviso de editor desconhecido no Windows e o bloqueio no Mac são aceitos. Não é mais pendência aberta. Reflexo: ARCH-17 (assinatura e notarização), CAP-13 e PKG-08 que dependem de builds assinados ficam sem previsão.
- **FECHADA, decidido pelo usuário em 2026-12-04:** chave Ed25519 de assinatura de updates. Não haverá preocupação com chaves de assinatura por ora; os avisos de segurança são aceitos, contanto que o app continue executando e atualizando. Não é mais pendência aberta.
- **FECHADA, 2026-12-04:** token de publicação. O usuário marcou "Read and write permissions" em Settings > Actions > General do keyrec, e o `GITHUB_TOKEN` automático basta. O REC conferiu o `release.yml` (commits locais `e3e303d` e `a127b44`). Só o job publish pede `contents: write`, com `github.token`; o electron-builder roda com `--publish never`, sem token. A Release é publicada, não fica em rascunho, e só depois de conferir um instalador por sistema. Falta de certificado vira aviso. Ação do usuário que ainda falta no GitHub: criar o environment `release` (Settings > Environments), que os jobs build e finalize usam. Num repositório privado isso pode exigir plano pago; sem ele, é preciso tirar `environment: release` desses jobs.
- **FECHADA, 2026-12-04:** repositório privado. O usuário decidiu manter o repositório privado e fazer a atualização manual, com os colaboradores baixando a Release. O updater (PKG-06) ficou implementado mas inativo, atrás da flag de build `MAIN_VITE_KEYREC_AUTO_UPDATE`, sem token no app. O roteiro manual está em `docs/qa/update-n-1.md`.
- **ABERTA, decidido pelo usuário em 2026-12-05:** E2E do Linux. O job `E2E (ubuntu-latest)` falhou na main em 216c095 (run 47523168619); o Windows passou. O foco é o Windows e essa falha não bloqueia a tag v0.1.0. Causa provável: baselines de Linux a regravar via `e2e.yml` update-snapshots. Card "Pendência: E2E do Linux" no quadro Projeto.
- **ABERTA, decidido pelo Coordenador em 2026-12-06:** controle de `window.pillEdge` (pílula no topo ou na base) em Configurações. A Fase B da posição das janelas já tem o campo no schema (só main), o item da bandeja "Restaurar posição padrão" e o canal `popup.resetPosition`; falta a opção na SettingsView, depois do refino do Claude Pessoal (branch design/refino-telas), com o schema de patch do renderer liberando o campo.
- **Futuro, não é pendência atual:** auto-update, para quando o projeto estiver todo testado e o repositório puder ficar público.
- `resources/whisper/binaries.json` precisa ser commitado por um humano após a primeira execução do `whisper-build`.
- **FECHADA, decidido pelo usuário em 2026-12-04:** o `jfk.wav` (trecho de discurso presidencial dos EUA, amostra do whisper.cpp) será mantido; o usuário entende que não há direitos autorais impeditivos. Não é mais pendência aberta.
- **Decisão de 2026-12-04:** revisão nativa do pt-BR removida das pendências; será feita só quando o sistema estiver completo e refinado.
- **FECHADA, decidido pelo usuário em 2026-12-04:** ícones da marca. Os atuais (`build/icons/icon.ico` e `icon.icns`, `build/tray/*.ico` e os SVGs do design system) são considerados finais por enquanto. Não é mais pendência aberta.

## Riscos conhecidos

- `docs/plan/AGENT-BRIEF.md` mistura regras permanentes com notas de ondas passadas (ex.: "node_modules is stale until the post-wave npm ci"). Separar.
- `AGENTS.md` e `CLAUDE.md` duplicam as regras de design. Sem verificação automática de divergência.
- Os change requests em `CHANGE-REQUESTS.md` não têm marca de "aplicado" por item: só a seção "Applied after Wave 3" do BACKLOG resume o que foi fechado. Itens posteriores (ex.: `locales/*/errors.json`, encaminhamento de logs dos utility processes) precisam ser reconferidos.
- Nenhum push feito desde `bef0694`: a branch não tem upstream configurado.
