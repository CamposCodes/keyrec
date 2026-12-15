# Change requests abertos

Log completo de 2026-11 a 2026-12 (255 itens, 62 reconferidos em 2026-12-12): `arquivo/CHANGE-REQUESTS-historico.md`. Aqui ficam só os abertos para a v1 e os adiados para a fase 2.

Regra: quem precisa mudar o arquivo de outra tarefa registra aqui `- <tarefa dona>: <mudança>`, em português, e não edita o arquivo. Quem fecha o item remove a linha e atualiza `docs/qa/aceite-v1.md` (B6).

## Abertos para a v1 (Windows)

- CAP-09, deslocamento entre vídeo e áudio: o `t0` do arquivo difere do sidecar em 40 a 60 ms e isso não é reportado; o alinhamento da transcrição precisa dele. Falta também detectar atraso e dar prioridade ao processo. `warmUp`, `armDisplayMedia` e a parada parcial já existem.
- CAP-09/CAP-11, atraso do vídeo sob carga (VP9 1564x742 a 30 fps perde o final da gravação): há fps e qualidade configuráveis, mas nenhuma detecção de atraso nem aviso.
- UI-04/UI-11, canto e borda da janela no Windows 11: correção feita (janela transparente, fundo sólido, sem acrylic nem sombra externa, DESIGN_SPEC 2.9) e confirmada na tela em 2026-12-12; falta o E2E completo.

## Fase 2 (macOS e Linux)

- CAP-13: conferir os links de permissão do macOS 15 e 26.
- CAP-08: recorte de quadro parado no Wayland (o corte já existe em `capture/region.ts`).
- CAP-14: matriz manual de macOS e Linux; a do Windows está em `docs/qa/capture-matrix.md`. No macOS, o ScreenCaptureKit ignora `setContentProtection` e a pílula pode aparecer na gravação.
- ARCH-16: observar o aviso do keychain (`EnableCookieEncryption`) no CI do macOS.
- CAP-15: workflow de build do FFmpeg LGPL para macOS (`.github/workflows/ffmpeg-build.yml` já existe).
