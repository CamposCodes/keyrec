# KEYREC

## Design e marca: fonte de verdade local

- A fonte de verdade é sempre local, em `docs/design/`: `MARCA.md` (decisões de marca), `DESIGN_SPEC.md`, `tokens.json`, `design-system/project/` (design system completo), `keycaps/` (sprites), `icones/` (fonte vetorial dos ícones do app e da bandeja) e `prototype/`. Nenhuma decisão pode existir só num artefato ou numa conta. Sem Figma (decisão de 2026-12-04).
- Versão vigente: `docs/design/versoes/ATUAL.md`. Histórico: `docs/design/versoes/CHANGELOG.md`. Cada versão é um snapshot imutável em `docs/design/versoes/vN/`, com o site do design system offline (`site/index.html`), as telas em PNG, o protótipo, o plugin do Figma e um `MANIFEST.sha256`.
- Toda mudança de design segue esta ordem:
  1. Editar a fonte local.
  2. Regenerar as telas (`design-system/gerador-fluxos/jornada.py` e `build.py`). Se mudar ícone do app ou da bandeja: `python docs/design/icones/icones.py` e depois `build/icons/generate-icons.cjs` e `build/tray/generate-tray-icons.cjs` com o Electron do projeto.
  3. Tirar um snapshot com `python docs/design/versionar.py <N> "<nota>"`.
- Cópia externa, que pode estar atrás da versão local: artefato do design system (cópia da v18), https://claude.ai/artifact/RyqHsvZcas95KTSAwAyWyy. O link antigo `https://claude.ai/artifact/SDPRBkfdYomHnxsKMaM8iD` ficou congelado na v17 e não é mais acessível.
- Leia o README de `docs/design/design-system/` antes de mexer no design system.
- Fontes: Sora na interface e nas legendas das teclas; DM Mono nos números.

## Escopo do produto (decisões de 2026-12-04)

- v1 só Windows; macOS e Linux na segunda fase. Linux sem áudio do sistema.
- Sem assinatura de código e sem Ed25519. Auto-update (PKG-06, electron-updater) é futuro: não construir nem ligar.
- Links externos abrem só github.com. FFmpeg só LGPL (nunca `--enable-gpl` nem `--enable-nonfree`).
- Só o usuário dispara o `whisper-build` e commita `resources/whisper/binaries.json`.
- Detalhes: `docs/plan/00-decisions.md` e `docs/plan/AGENT-BRIEF.md`.

## Outros agentes

- Estado do projeto (feito e pendente): `docs/plan/ANDAMENTO.md`. Atualize ao fechar cada onda.
- `AGENTS.md` espelha estas instruções para Codex e outros agentes. Ao mudar regras aqui, atualize lá.
