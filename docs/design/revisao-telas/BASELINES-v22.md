# Baselines do Playwright que mudam com a v22 (V3 do PinSwitch + v1.6.4)

Levantamento estático em 2026-12-08, sem rodar e sem regravar nada. Regravar só quando o Gabriel disser.

## app-views.spec.ts (`tests/visual/__screenshots__/app-views.spec.ts/win32/`)

Mudam com certeza (10):

- `idle-light.png`, `idle-dark.png`: wordmark compacto, linha da fonte com ícone do tipo, pinos ao lado dos medidores, REC à direita, ⚙ e ✕ a 8 px, alavanca V3.
- `sources-light.png`, `sources-dark.png`: `SourceRow` e alavanca V3 (e a correção do nome longo do microfone).
- `settings-light.png`, `settings-dark.png`: linhas com pino de 36 px, alavanca V3, ⚙/✕ a 8 px, alvo de 28 px nos links.
- `permissions-light.png`, `permissions-dark.png`: janela de 440 para 368, cabeçalho compacto, CONTINUE azul.
- `done-light.png`, `done-dark.png`: ⚙/✕ a 8 px, ícone de busca em secondary.

Não devem mudar (6): `countdown-*`, `recording-*`, `paused-*`.

## prototype.spec.ts (`tests/visual/reference/win32/`, comparação byte a byte)

Mudam com certeza (10): `permissions-*` (quadro 440 → 368), `idle-*` e `processing-*` (wordmark compacto), `sources-*` e `settings-*` (alavanca V3 no protótipo).

Não devem mudar (8): `countdown-*`, `recording-*`, `paused-*`, `done-*`.

## hardware/, keycap/, composite/

Sem baselines no disco: são gerados pela CI no Linux. Nada para regravar no Windows.

## Como regravar depois (Windows)

Com uma config fora do repo (testDir `tests/visual`, `testMatch` do spec, `globalSetup` `tests/e2e/fixtures/global-setup.ts`):

```
npm run build:test
npx playwright test -c <cfg> app-views.spec.ts -g "idle|sources|settings|permissions|done" --update-snapshots --reporter=list
KEYREC_UPDATE_REFERENCE=1 npx playwright test -c <cfg> prototype.spec.ts --reporter=list
```

Atenção: `prototype.spec.ts` grava sozinho qualquer referência que falte, então não rode em modo de comparação sem querer gravar.

## Acréscimos da v23 (2026-12-08)

- app-views: `recording-*` e `paused-*` agora também mudam (pílula com 16 px nas pontas); `sources-*` muda de novo (360×420, ordem A, miniaturas 84); `settings-*` muda (tecla OK); qualquer tela com alerta muda (direção A).
- reference (protótipo): `recording-*`, `paused-*`, `sources-*` (agora 360×420: a comparação acusa tamanho até regravar), `settings-*` e as telas com alertas.
- composite e keycap (CI no Linux): bloco Toast de `composite.spec.ts` (largura 328, sem faixa), galerias de Sources, e as células novas `green-glass` em `keycap.spec.ts`.
- e2e: `popup-window.spec.ts` e `recording/states.spec.ts` esperam 420; `failures.spec.ts` fecha o aviso do microfone pelo ✕.
