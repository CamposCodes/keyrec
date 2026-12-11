# KEYREC: instruções para agentes de IA

Arquivo lido por Codex e outros agentes que seguem a convenção `AGENTS.md`. O Claude Code lê `CLAUDE.md`. Os dois cobrem o mesmo projeto: ao mudar uma regra aqui, confira `CLAUDE.md` (e vice-versa).

## Projeto

KEYREC: gravador de tela e áudio com transcrição local. Electron 45 + Vue 3.5 + TypeScript strict. Ferramentas: electron-vite 6, Vitest 5, Playwright 1.65. Raiz: este diretório.

Leia primeiro: `docs/plan/AGENT-BRIEF.md` (regras duras, convenções do scaffold, armadilhas) e `docs/plan/00-decisions.md` (as decisões do usuário prevalecem sobre tudo).
Estado atual (o que foi feito e o que falta): `docs/plan/ANDAMENTO.md`. Atualize ao fechar cada onda.
Detalhe por área: `docs/plan/01-architecture-security.md`, `02-capture.md`, `03-transcription.md`, `04-ui-storage-packaging.md`, `05-test-strategy.md`, `BACKLOG.md`, `CHANGE-REQUESTS.md`, `deps-audit.md`.

## Código

- `src/main`, `src/preload`, `src/utility`, `src/renderer`, `src/capture-renderer`, `src/overlay`, `src/shared`. Textos de UI em `locales/{en,pt-BR}`.
- Imports relativos, sem path aliases. Projetos de tipos: `tsconfig.node.json` (main, preload, utility, shared, scripts, tests) e `tsconfig.web.json` (renderer, capture-renderer, overlay, shared).
- Use nomes de classes, métodos e variáveis que descrevam o propósito. Sem abreviações ambíguas (id, url, http e similares são aceitas).
- Não edite `package.json`, `package-lock.json` nem `.npmrc` sem pedido explícito.
- Não use `npm run format` nem `npm run lint:fix` (afetam o repo todo). Use `npx prettier --write <arquivos>` e `npx eslint --fix <arquivos>`.

## Comandos

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`: devem passar antes de entregar.
- `npm run dev`, `npm run build`, `npm run e2e`, `npm run check:i18n`.
- Em testes unitários, sempre mocke o electron: `vi.mock('electron', factory)`.
- Nunca inicie o Electron com `-e` ou `node -e` inline no Windows; escreva um `.cjs` e rode.

## Regras de operação (valem para qualquer agente)

- Banco de dados: somente leitura (SELECT, EXPLAIN sem ANALYZE de escrita, catálogos). Nada de INSERT/UPDATE/DELETE, DDL ou DCL contra um banco real. Se uma escrita for necessária, entregue o SQL como texto, marcado como NÃO executado, para revisão humana.
- Git/GitHub: sem commit, push, merge, PR, branch, tag, rebase ou force-push sem pedido explícito. Apresente as mudanças para revisão.
- Responda ao usuário em português, com acentuação correta.

## Escopo do produto (decisões de 2026-12-04)

- v1 só Windows; macOS e Linux na segunda fase. Linux sem áudio do sistema.
- Sem assinatura de código e sem Ed25519. Auto-update (PKG-06, electron-updater) é futuro: não construir nem ligar.
- Links externos abrem só github.com. FFmpeg só LGPL (nunca `--enable-gpl` nem `--enable-nonfree`).
- Só o usuário dispara o `whisper-build` e commita `resources/whisper/binaries.json`.
- Detalhes: `docs/plan/00-decisions.md` e `docs/plan/AGENT-BRIEF.md`.

## Design e marca: fonte de verdade local

- A fonte de verdade é sempre local, em `docs/design/`: `MARCA.md`, `DESIGN_SPEC.md`, `tokens.json`, `design-system/project/`, `keycaps/`, `icones/` e `prototype/`. Nenhuma decisão pode existir só num artefato ou numa conta. Sem Figma (decisão de 2026-12-04).
- Versão vigente: `docs/design/versoes/ATUAL.md`. Histórico: `docs/design/versoes/CHANGELOG.md`. Cada versão é um snapshot imutável em `docs/design/versoes/vN/`.
- Toda mudança de design segue esta ordem:
  1. Editar a fonte local.
  2. Regenerar as telas (`design-system/gerador-fluxos/jornada.py` e `build.py`). Se mudar ícone do app ou da bandeja: `python docs/design/icones/icones.py` e depois `build/icons/generate-icons.cjs` e `build/tray/generate-tray-icons.cjs` com o Electron do projeto.
  3. Tirar um snapshot com `python docs/design/versionar.py <N> "<nota>"`.
- Cópia externa (pode estar atrás da versão local): artefato do design system v18 https://claude.ai/artifact/RyqHsvZcas95KTSAwAyWyy.
- Leia o README de `docs/design/design-system/` antes de mexer no design system.
- Fontes: Sora na interface e nas legendas das teclas; DM Mono nos números.
- Stack de front: Vue 3. Nunca assuma React ou Next.
