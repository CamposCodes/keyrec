# Design system KEYREC (fonte local)

Esta pasta é a fonte de verdade do design system, e a versão vigente é a indicada em `../versoes/ATUAL.md`. As regras de marca ficam em `../MARCA.md` e a spec em `../DESIGN_SPEC.md` (v1.6.7).

Cópia publicada (tipo "Design System", privada): https://claude.ai/artifact/RyqHsvZcas95KTSAwAyWyy. Ela pode estar atrás da fonte local; hoje está na v18, antes dos ajustes da revisão das telas. O artefato antigo `SDPRBkfdYomHnxsKMaM8iD` não é mais usado.

## O que há aqui

- `project/`: o conteúdo do design system: README, tokens, `bundle.css`, componentes e previews, as seções Jornada (20 telas na ordem de uso) e Fluxos, o índice e os assets (Logos, Icons).
- `gerador-fluxos/`: os geradores. Toda tela sai deles; nunca edite um `preview.html` gerado à mão.
  - `screens.py`: o markup das telas, com as classes do design system.
  - `jornada.py`: os cartões Jornada. Uso: `python jornada.py [Nome ...]`.
  - `build.py`, `flows.py`, `mapa.py` e `kit.py`: os cartões Fluxo.
  - `marca.py` e `logos.py`: os cartões Wordmark, TrayIcon e AppIcon e os arquivos em `assets/Logos/`.
  - `telas.py`: a página de revisão `../revisao-telas/index.html`, publicada em https://claude.ai/artifact/FB8ncSDb9czDWr87erYiA2.
  - `render.py`, `sheet.py` e `covers.py`: utilitários para renderizar e conferir.
- `gerador-hardware/hwkit.py`: o knob crista e a chave de pino (PinSwitch).
- `out/`, `out-jornada/`, `out-marca/`: as capturas PNG geradas. Ficam fora do git e entram nas versões.
- Teclas 3D (script e sprites): `../keycaps/`.
- Histórico de decisões e referências, que **não** servem de referência atual: `../arquivo/`.

## Como manter em dia

1. Edite a fonte (`screens.py`, `bundle.css`, `MARCA.md`, `DESIGN_SPEC.md`). Ícones do app e da bandeja: edite `../icones/icones.py`, rode-o e depois `build/icons/generate-icons.cjs` e `build/tray/generate-tray-icons.cjs` com o Electron do projeto (os cartões e `assets/Logos/` leem esses arquivos).
2. Rode `python jornada.py`, `python build.py`, `python marca.py`, `python logos.py` e `python telas.py`, sem `-I`, de dentro de `gerador-fluxos/`.
3. Tire o snapshot: `python ../versionar.py <N> "<nota>"`.
4. Republique a cópia com a ferramenta Artifact:
   - `url` = o link acima e `root` = esta pasta;
   - envie só os arquivos `project/...` alterados, e o índice `project/design-system.json` por último;
   - as imagens são uploads separados, referenciados por id no índice.
