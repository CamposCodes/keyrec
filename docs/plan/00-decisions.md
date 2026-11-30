# KEYREC — Decisões do usuário (prevalecem sobre os planos)

- Nome: KEYREC
- Plataformas: Windows + macOS + Linux
- Transcrição: local (whisper.cpp)
- Framework de UI: **Vue 3** (substitui Svelte em 01 e React em 04; XState continua via @xstate/vue, Motion → @vueuse/motion ou CSS)
- Design: Figma via MCP oficial (https://mcp.figma.com/mcp)

## Pendências antes da execução
- 01/02/04: versões não verificadas online; ARCH-01/PKG-01 devem fixar e auditar (npm audit + GHSA) antes de qualquer código.
- 02: mapear dependências placeholder (ARCH-scaffold etc.) para IDs ARCH-xx reais.
- 02 e 04 ambos definem máquina de estados de gravação (CAP-09 x UI-xx): unificar.

## Decisões de 2026-11-27 (backlog)
- Auditoria: npm audit + GitHub Advisories (sem Snyk)
- UI construída em paralelo ao Figma (DES-01 só para checagem visual final)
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
