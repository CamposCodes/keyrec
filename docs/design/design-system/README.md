# Cópia local do design system KEYREC

Artefato publicado (cópia, tipo "Design System", privado): https://claude.ai/artifact/RyqHsvZcas95KTSAwAyWyy, com a v18. O antigo https://claude.ai/artifact/SDPRBkfdYomHnxsKMaM8iD ficou congelado na v17 e não é acessível desta conta.
Fonte de verdade: esta pasta. Versão vigente: `../versoes/ATUAL.md`.

Cópia salva: versão 17, em 2026-11-28, com as decisões de hardware: knob de crista (Knob), chave de pino serrilhado (PinSwitch), telas Idle, Sources, Settings e Concluído e os cartões de fluxo atualizados; o Toggle saiu. Geradores: `gerador-hardware/` (hwkit.py, apply_ds.py) e `gerador-fluxos/`. Backup do antes: `docs-backup-antes-hardware/`.
v18 (2026-11-30): marca fechada (`../MARCA.md`), seção **Jornada** com 20 telas (`gerador-fluxos/jornada.py`), cartões de marca Wordmark, TrayIcon e AppIcon (`gerador-fluxos/marca.py`) e logos (`gerador-fluxos/logos.py`). O grupo de assets "Figma" (capturas antigas) ficou só local e saiu do índice. Para republicar: Artifact com `url` acima, `root` = esta pasta, só os arquivos alterados; o índice por último.
Os arquivos que a própria página gera (`api/`, `manifest.json`, `tokens.css`) não estão copiados.

## O que há aqui

- `project/`: todos os arquivos de conteúdo do artefato (README, tokens, `bundle.css`, componentes, previews, índice) e as imagens em `project/assets/`, com os nomes originais.
- `comparacao-de-fontes.html`: a página das seis opções de fonte (https://claude.ai/artifact/LQJmqNkhkaUVVKR22uh8zS). A opção escolhida foi a C (Sora + DM Mono).
- `SHA256.txt`: hashes dos arquivos, para conferir a cópia.
- Teclas 3D (script e sprites): `../keycaps/`.

## Como manter em dia

Depois de publicar qualquer mudança no artefato, baixe os arquivos alterados para `project/` e atualize a versão acima.

Para republicar a partir daqui, use a ferramenta Artifact com o URL acima, esta pasta como `root` e os arquivos `project/...` alterados. Leia o artefato antes. As imagens são uploads separados, referenciados por id em `project/design-system.json`.
