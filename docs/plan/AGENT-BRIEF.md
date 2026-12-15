# KEYREC: guia para agentes (ler primeiro)

Raiz: este repositório. Electron 45.5.0 + Vue 3.5 + TypeScript strict. Ferramentas: electron-vite 6, Vitest 5, Playwright 1.65. Escopo do produto e decisões duradouras: só em `docs/plan/00-decisions.md` (as decisões do usuário prevalecem sobre tudo). Regras de design e marca: `CLAUDE.md` (`AGENTS.md` espelha).

Leia, nesta ordem:
1. `docs/plan/00-decisions.md`.
2. `docs/plan/ANDAMENTO.md`: estado, o que falta, quem decide.
3. `docs/plan/BACKLOG.md`: a linha da sua tarefa (arquivos, dependências, critérios, cláusula "Test:").
4. `docs/plan/CHANGE-REQUESTS.md`: pedidos abertos para a sua tarefa.
5. `docs/plan/05-test-strategy.md` e `docs/plan/deps-audit.md` (versões fixadas).
6. `docs/plan/01` a `04` e `docs/design/DESIGN_SPEC.md`, conforme a necessidade.

## Regras duras

- Mexa só nos arquivos da sua tarefa. Para mudar arquivo de outra tarefa, registre em `CHANGE-REQUESTS.md`.
- Não edite `package.json`, `package-lock.json` nem `.npmrc`; peça como "DEP-AMEND". Não rode `npm ci` nem `npm install`.
- Confira APIs na documentação oficial das versões fixadas.
- Antes de entregar: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`. Cada critério precisa de evidência (saída de comando ou teste).
- Git: sem commit, push, branch nem stash, salvo pedido explícito. O usuário decide push e merge.
- Não rode `npm run format` nem `npm run lint:fix` (afetam o repo todo). Use `npx prettier --write <arquivos>` e `npx eslint --fix <arquivos>`.
- Rascunhos só em `<scratchpad>/<ID-DA-TAREFA>/`, nunca na raiz do scratchpad. Cobertura em `--coverage.reportsDirectory=coverage-<ID>` (apague depois). Playwright local: `--output=<scratch>/<ID>/pw` e `PLAYWRIGHT_HTML_REPORT=<scratch>/<ID>/report`.

## Sondas do Electron

- Não abra diálogos no desktop do usuário: `show:false`, mate o processo ao fim. Um erro não tratado no main abre um modal "JavaScript error".
- Nunca use `-e` nem `node -e` no Windows (as aspas quebram e abre um modal). Escreva um `.cjs` na pasta de rascunho e rode.

## Convenções de código

- Módulos do main: `src/main/modules/<x>.ts` exporta por padrão `defineModule({ name, order?, init?, ready?, start?, dispose? })` (`src/main/lifecycle.ts`). São carregados sozinhos. Hook que lança encerra o app com código 1. `dispose` roda uma vez e chama `app.exit(0)`.
- Renderer: `src/renderer/plugins/*.ts` exporta `(app)=>void|Promise<void>`; `src/renderer/styles/*.css` é carregado sozinho; cada `<nome>.html` é uma página com um `<nome>.ts` fino ao lado.
- Renderer: sem atributo `style=""` estático (CSP `style-src self`; o hoisting do Vue o descarta). Use classes ou `:style`. Não escreva `eval` nem `new Function`, nem em comentário (a varredura ARCH-08 busca no bundle).
- Texto de UI: `locales/{en,pt-BR}/<ns>.json` próprio, namespace registrado em `src/shared/i18n/schema.ts`, `useT()` (não `$t`). Sintaxe estrita (`{name}`, plurais `a|b|c`, sem HTML nem links); plural: `t(key,{count: format.number(n)}, n)`; rótulos em caixa natural (o CSS põe em maiúsculas). Rode `npm run check:i18n`.
- Processos utilitários: `import p from '../utility/x/index?modulePath'` e `utilityProcess.fork(p)`.
- Sem path aliases, só imports relativos. Projetos de tipos: `tsconfig.node.json` (main, preload, utility, shared, scripts, tests) e `tsconfig.web.json` (renderer, capture-renderer, overlay, shared). Teste que importa `.vue` fica ao lado do código do renderer. Pasta nova de código entra antes num `include` do tsconfig, senão o ESLint não faz o parse.
- `src/shared` está nos dois tsconfigs: sem tipos do Node.
- Preload em sandbox só pode `require('electron')`: sem events, timers, url nem Buffer.
- O Electron 45 reporta captura de tela como a permissão `display-capture`.
- Em testes unitários sempre `vi.mock('electron', factory)` (sem mock ele tenta baixar o binário). O jsdom não tem `matchMedia` nem `ResizeObserver`: stub por teste.
- Com `strictTypeChecked`: evite listeners `async` de EventEmitter, `async` sem uso e `any` vindo de `...args`.

## Entrega

Arquivos criados ou alterados; cada critério com a evidência; desvios; DEP-AMEND e change requests; o que não foi verificado.
