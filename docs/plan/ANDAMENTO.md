# KEYREC: andamento

Atualizado em 2026-12-15, na `main` (PR #32). A `main` contém todo o trabalho local. Histórico antigo: `docs/plan/arquivo/ANDAMENTO-historico-2026-12.md`.

## Estado hoje

- Repositório `CamposCodes/keyrec` agora é **público**. Atualização segue manual, pela Release.
- Design só existe local, em `docs/design/` (v42 vigente, fonte única mesclada). Sem Figma e sem artefato externo.
- Escopo v1: só Windows. macOS e Linux ficam para a fase 2 (inclui baselines Linux de app-views e do protótipo). Auto-update (PKG-06) é futuro.
- Jornada 04 (primeiro modelo do Windows) aprovada em 2026-12-15. Jornada 19 (Biblioteca) aprovada em 2026-12-15.
- Binários do whisper e FFmpeg fixados; a Release do Windows sai por tag `v*`.
- Aceite da v1: **17 de 24** itens (`docs/qa/aceite-v1.md`).

## O que falta

Os 7 itens abertos do aceite, em `docs/qa/aceite-v1.md`:

- A1: fechar o backlog da v1 com evidência.
- A2: comparar cada tela do design com o app, nos dois temas.
- A3, A4, C6, C7: roteiro manual no Windows real, com a Release instalada (`docs/qa/roteiro-windows.md`, `docs/qa/update-n-1.md`).
- B6: fechar os change requests pendentes da v1 (`CHANGE-REQUESTS.md`), incluindo canto e borda da janela no Windows 11.

## Quem decide

- Usuário: push e merge, disparar `whisper-build` e commitar `resources/whisper/binaries.json`, criar a tag da Release, rodar o roteiro manual no Windows.
- Opcional, não bloqueia a v1: opção `window.pillEdge` (pílula no topo ou na base) em Configurações; ainda não existe na SettingsView.
