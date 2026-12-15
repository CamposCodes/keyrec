# KEYREC — Decisões do usuário (prevalecem sobre os planos)

- Nome: KEYREC
- Plataformas: Windows + macOS + Linux
- Transcrição: local (whisper.cpp)
- Framework de UI: **Vue 3** (substitui Svelte em 01 e React em 04; XState continua via @xstate/vue, Motion → @vueuse/motion ou CSS)
- Design: ~~Figma via MCP~~ substituído em 2026-12-04: só `docs/design/` local

## Pendências antes da execução
- 01/02/04: versões não verificadas online; ARCH-01/PKG-01 devem fixar e auditar (npm audit + GHSA) antes de qualquer código.
- 02: mapear dependências placeholder (ARCH-scaffold etc.) para IDs ARCH-xx reais.
- 02 e 04 ambos definem máquina de estados de gravação (CAP-09 x UI-xx): unificar.

## Decisões de 2026-11-27 (backlog)
- Auditoria: npm audit + GitHub Advisories (sem Snyk)
- ~~UI em paralelo ao Figma~~ substituído em 2026-12-04: sem Figma
- CUDA: fora da v1 (Vulkan/Metal apenas)
- Updates: GitHub Releases
- Defaults assumidos: CSS + @vueuse/motion para springs; Dependabot
- Assinatura (Apple/Windows): adiada para a fase de release

## Decisões de 2026-11-28
- appId: com.keyrec.app (permanente)
- Licença: MIT
- Repositório: GitHub público CamposCodes/keyrec
- Links externos: só github.com por enquanto
- Commits/PRs: SEM co-autoria do Claude (sem Co-Authored-By / Claude-Session / "Generated with Claude Code")
- Fontes: Sora + DM Mono (spec v1.2, opção C)

## Pending/assumed (2026-11-28)
- FFmpeg license: ASSUMED accept LGPL-3.0+ (BtbN lgpl builds, run as separate process). Re-pin to 9.1 in CAP-02 if LGPL builds exist.
- macOS whisper binaries signing: decide in ARCH-17.
- Linux v1: SEM áudio do sistema (opção desabilitada com explicação; reason linux-loopback-disabled). Não ligar PulseaudioLoopbackForScreenShare.
- MP4 export: libopenh264 fallback DESLIGADO (softwareFallback:false default). Sem encoder de hardware → MP4 indisponível com explicação; WebM ok.

## Decisões de 2026-12-04 (atualizações e assinatura)
- Sem assinatura de código Apple e Windows (inclusive os binários do whisper no macOS), sem investimento por ora. O aviso do SmartScreen no Windows e o bloqueio do Gatekeeper no macOS são aceitos; as notas da release explicam como abrir o app. Substitui "Assinatura (Apple/Windows): adiada para a fase de release" (2026-11-27).
- Release: a build de tag não falha mais por falta de certificado (`verify-signatures.ts plan` dá aviso, não erro; grupo de secrets pela metade continua sendo erro). Se um certificado for configurado no futuro, os passos de assinatura voltam a funcionar só com os secrets.
- A Release do GitHub é publicada (não rascunho) com os instaladores. O workflow sobe tudo como rascunho e publica no último passo, só com o GITHUB_TOKEN automático do run (sem token pessoal). Os latest*.yml continuam sendo gerados e anexados, mas nada depende deles.
- Atualizador (PKG-06), se um dia for ligado: electron-updater sem download nem instalação automáticos da biblioteca; canal stable/beta pela setting `updates.channel` (beta lê pre-releases); sem downgrade; nunca instala durante uma sessão de gravação. Windows e Linux atualizariam pelo app (integridade pelo SHA-512 do latest*.yml); macOS só avisaria, porque o Squirrel.Mac exige app assinado.
- Assinatura Ed25519 do latest-linux.yml/AppImage: adiada. O SHA256SUMS segue assinado com GPG quando a chave existir (opcional, sem secret obrigatório).
- PKG-08: o critério "signed update succeeds; unsigned fails" sai. Vale instalar N por cima de N-1 manualmente, com builds não assinadas (docs/qa/update-n-1.md).
- (Substituído em 2026-12-15: o repositório agora é PÚBLICO; a atualização segue manual.) Repositório CamposCodes/keyrec continua PRIVADO. Atualização é MANUAL: os colaboradores baixam o instalador na página da Release e instalam por cima. O auto-update fica implementado, mas dormente: o módulo só liga o electron-updater com a flag de build MAIN_VITE_KEYREC_AUTO_UPDATE=1, que nenhuma build usa; o app não tem token e não consulta o GitHub. Ligar o auto-update é tarefa futura, quando o produto sair para mais pessoas e o repositório puder ser público. Sem Ed25519 e sem assinatura.

## Decisões de 2026-12-04 (escopo do produto)
- v1 sai só para Windows. macOS e Linux ficam para a segunda fase; QA manual em Mac e Linux fica fora da v1.
- Linux: sem captura de áudio do sistema na v1 (opção desabilitada com explicação). Confirma a decisão de 2026-11-28.
- Sem assinatura de código (Apple, Windows, binários do whisper no macOS) e sem chave Ed25519. Não fazer trabalho de assinatura nem de chave.
- Auto-update (PKG-06, electron-updater) é trabalho futuro, não atual: não construir nem ligar atualizador.
- Links externos abrem só github.com.
- FFmpeg só LGPL-3.0+: nunca `--enable-gpl` nem `--enable-nonfree`. Substitui o "ASSUMED" de 2026-11-28.
- Binários do whisper: só o usuário dispara o workflow `whisper-build` e só o usuário commita `resources/whisper/binaries.json`. Agentes nunca geram nem editam esse arquivo.
- Design vive só em `docs/design/`. Sem Figma: DES-01 e a paridade com frames do Figma saem do escopo. A paridade visual usa o protótipo local.

## Decisões de 2026-12-15
- Repositório `CamposCodes/keyrec` agora é público. Atualização segue manual; auto-update continua futuro.
- Fonte única do design: `docs/design/` local, sem artefato externo. Jornada 04 e Jornada 19 aprovadas.
