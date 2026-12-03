# KEYREC

## Design e marca: fonte de verdade local

- A fonte de verdade é sempre local, em `docs/design/`: `MARCA.md` (decisões de marca), `DESIGN_SPEC.md`, `tokens.json`, `design-system/project/` (design system completo), `keycaps/` (sprites) e `prototype/`. Nenhuma decisão pode existir só num artefato, no Figma ou numa conta.
- Versão vigente: `docs/design/versoes/ATUAL.md`. Histórico: `docs/design/versoes/CHANGELOG.md`. Cada versão é um snapshot imutável em `docs/design/versoes/vN/`, com o site do design system offline (`site/index.html`), as telas em PNG, o protótipo, o plugin do Figma e um `MANIFEST.sha256`.
- Toda mudança de design segue esta ordem:
  1. Editar a fonte local.
  2. Regenerar as telas (`design-system/gerador-fluxos/jornada.py` e `build.py`).
  3. Tirar um snapshot com `python docs/design/versionar.py <N> "<nota>"`.
  4. Republicar as cópias (artefato, Figma).
- Cópias externas, que podem estar atrás da versão local:
  - Artefato do design system (cópia da v18): https://claude.ai/artifact/RyqHsvZcas95KTSAwAyWyy. O link antigo `https://claude.ai/artifact/SDPRBkfdYomHnxsKMaM8iD` ficou congelado na v17 e não é mais acessível.
  - Figma, gerado pelo plugin `docs/design/figma-plugin/`.
- Leia o README de `docs/design/design-system/` antes de mexer no design system.
- Fontes: Sora na interface e nas legendas das teclas; DM Mono nos números.

## Outros agentes

- `AGENTS.md` espelha estas instruções para Codex e outros agentes. Ao mudar regras aqui, atualize lá.
