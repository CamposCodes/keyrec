# Matriz de captura entre sistemas (CAP-14)

Fonte: `docs/plan/BACKLOG.md` (CAP-14), `docs/plan/02-capture.md` §4, §5 e §8, `docs/plan/05-test-strategy.md` §4 e §5.3, `docs/plan/00-decisions.md`.

A v1 sai só para Windows (decisão de 2026-12-04). macOS e Linux são a **fase 2**: as células desses sistemas ficam listadas para não se perderem, mas não fazem parte do aceite da v1. No Linux não há áudio do sistema na v1, por decisão; essas células são limitação registrada, não falha.

Como ler:

- **Auto**: roda no Playwright (`tests/e2e/...`), com as seams de teste (fontes falsas, `use-fake-device-for-media-stream`, falhas `statfs`, `enospc@chunk:N`, `trackEnded@ms`, `micEnded@ms`).
- **Manual**: o que nada consegue simular (loopback real, dois monitores, escala de tela, desconectar um microfone de verdade). O passo a passo está em `docs/qa/roteiro-windows.md`.
- **Fase 2**: fora da v1. Em `tests/e2e/capture.spec.ts` essas células aparecem como `test.skip`.

## Windows 10 e 11 (v1)

| Célula | O que confere                                                                     | Como   | Onde                                                                               |
| ------ | --------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------- |
| C-W1   | Tela inteira com microfone: grava vídeo e a faixa de áudio, manifesto finalizado  | Auto   | `tests/e2e/capture.spec.ts`                                                        |
| C-W2   | Janela escolhida em Sources é o que grava (`sources.video.kind = window`)         | Auto   | `tests/e2e/capture.spec.ts`                                                        |
| C-W3   | Microfone desligado: a gravação sai sem microfone (`sources.mic = false`)         | Auto   | `tests/e2e/capture.spec.ts`                                                        |
| C-W4   | O probe oferece áudio do sistema no Windows                                       | Auto   | `tests/e2e/capture.spec.ts`                                                        |
| C-W4m  | Áudio do sistema real (loopback) chega à gravação e ao medidor                    | Manual | `roteiro-windows.md`; o loopback não é simulável (05 §5.3)                         |
| C-W5   | Recorte de região: Enter guarda a área, a gravação sai com `kind = region`        | Auto   | `tests/e2e/region-overlay.spec.ts`, `tests/e2e/recording/states.spec.ts` (SM-07..09) |
| C-W6   | Pausa e retomada; suspensão do sistema pausa sozinha                              | Auto   | `tests/e2e/recording/states.spec.ts` (SM-25), `tests/e2e/recording-flow.spec.ts`   |
| C-W7   | O SO encerra o compartilhamento: para e guarda o que foi gravado                  | Auto   | `tests/e2e/recording/states.spec.ts` (SM-24), `failures.spec.ts` (FR-02)           |
| C-W8   | Microfone desconectado gravando: avisa e continua gravando (02 §4)                | Auto   | `tests/e2e/recording/failures.spec.ts` (falha `micEnded@ms`)                       |
| C-W8m  | O mesmo com um microfone USB de verdade                                           | Manual | `roteiro-windows.md`                                                               |
| C-W9   | Disco baixo no início: abaixo de 500 MiB não começa                               | Auto   | `failures.spec.ts` (FR-04), `recording-controls.spec.ts`                           |
| C-W10  | Disco baixo gravando: aviso com menos de 10 min, parada abaixo de 200 MiB (SM-27) | Auto   | `tests/e2e/recording/states.spec.ts` (SM-27)                                       |
| C-W11  | Disco cheio (ENOSPC) gravando: `error_disk`, parcial guardado (SM-26, FR-03)      | Auto   | `states.spec.ts` (SM-26), `failures.spec.ts` (FR-03)                               |
| C-W12  | Queda do app gravando: recuperação na reabertura (FR-05, FR-06)                   | Auto   | `tests/e2e/recording/failures.spec.ts`                                             |
| C-W13  | Dois monitores: cada tela aparece em Sources e grava a escolhida                  | Manual | `roteiro-windows.md`, seção 6                                                      |
| C-W14  | Escala de tela 125%/150%: região e tamanho do quadro corretos                     | Manual | `roteiro-windows.md`                                                               |
| C-W15  | Permissão de microfone bloqueada na privacidade do Windows                        | Manual | `roteiro-windows.md`; o atalho `ms-settings:privacy-microphone` (02 §4)            |

## macOS 13, 14 e 15 (fase 2)

| Célula | O que confere                                                         | Estado |
| ------ | --------------------------------------------------------------------- | ------ |
| C-M1   | Tela e microfone depois das permissões (TCC), reabrir após conceder   | Fase 2 |
| C-M2   | Áudio do sistema pelo ScreenCaptureKit no macOS 13+ (14/15 conferir)  | Fase 2 |
| C-M3   | Gatekeeper sem assinatura: passo de liberação documentado (CAP-13)    | Fase 2 |

## Linux: Ubuntu X11, Ubuntu Wayland, Fedora Wayland (fase 2)

| Célula | O que confere                                                         | Estado                                    |
| ------ | --------------------------------------------------------------------- | ----------------------------------------- |
| C-L1   | X11: tela e microfone                                                 | Fase 2                                    |
| C-L2   | Wayland: seletor do portal; cancelar volta ao Idle sem aviso          | Fase 2                                    |
| C-L3   | Áudio do sistema                                                      | Limitação por decisão: não existe na v1   |

## Execução

```
npm run build:test
npx playwright test tests/e2e/capture.spec.ts
```

Resultado da última execução fica no relatório do agente que rodou e em `docs/plan/ANDAMENTO.md`.
