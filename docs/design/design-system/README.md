# Cópia local do design system KEYREC

Artefato publicado: https://claude.ai/artifact/SDPRBkfdYomHnxsKMaM8iD (tipo "Design System", privado)

Cópia salva: versão 17, em 2026-11-28, com as decisões de hardware: knob de crista (Knob), chave de pino serrilhado (PinSwitch), telas Idle, Sources, Settings e Concluído e os cartões de fluxo atualizados; o Toggle saiu. Geradores: `gerador-hardware/` (hwkit.py, apply_ds.py) e `gerador-fluxos/`. Backup do antes: `docs-backup-antes-hardware/`.
Os arquivos que a própria página gera (`api/`, `manifest.json`, `tokens.css`) não estão copiados.

## O que há aqui

- `project/`: todos os arquivos de conteúdo do artefato (README, tokens, `bundle.css`, componentes, previews, índice) e as imagens em `project/assets/`, com os nomes originais.
- `comparacao-de-fontes.html`: a página das seis opções de fonte (https://claude.ai/artifact/LQJmqNkhkaUVVKR22uh8zS). A opção escolhida foi a C (Sora + DM Mono).
- `SHA256.txt`: hashes dos arquivos, para conferir a cópia.
- Teclas 3D (script e sprites): `../keycaps/`.

## Como manter em dia

Depois de publicar qualquer mudança no artefato, baixe os arquivos alterados para `project/` e atualize a versão acima.

Para republicar a partir daqui, use a ferramenta Artifact com o URL acima, esta pasta como `root` e os arquivos `project/...` alterados. Leia o artefato antes. As imagens são uploads separados, referenciados por id em `project/design-system.json`.
