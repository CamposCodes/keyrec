# Espelho dos arquivos do FFmpeg: resolvido pela opção C (2026-12-05)

## Situação

O pin antigo (`autobuild-2026-11-28-13-45`, `n9.1-6-gb2efecda3d`) era um release diário do FFmpeg-Builds, que seria apagado por volta de 2026-12-12. O prazo de 2026-12-11 para espelhar deixou de existir: em 2026-12-05 o decisor do projeto escolheu a **opção C** (trocar o pin), e ela foi feita na tarefa REL-WIN.

- Pin novo: release `autobuild-2026-11-30-12-45` do FFmpeg-Builds (antigo BtbN/FFmpeg-Builds; o GitHub redireciona as URLs antigas), FFmpeg 9.1, `n9.1-7-gb19b76de55`, variante `lgpl` estática.
- É o último release de novembro de 2026. O `util/prunetags.sh` do FFmpeg-Builds guarda o último release de cada um dos últimos 24 meses, então este fica até por volta de 2028-11 (campo `durability` de `resources/ffmpeg/VERSION.json`).
- `pin.mirrors` fica vazio. Não há espelho do KEYREC e nenhum workflow mudou por causa disso.
- Os SHA-256 dos arquivos compactados vieram só do `checksums.sha256` anexado ao release (o próprio arquivo bate com o digest que o GitHub mostra para ele). Os tamanhos são os do GitHub. Os SHA-256 dos binários de dentro foram tirados dos arquivos extraídos, depois que o arquivo compactado bateu com o checksum oficial.
- A linha de configure dos quatro builds é igual à do pin antigo, menos `--extra-version` (20261128 virou 20261130): `--enable-version3`, sem `--enable-gpl` e sem `--enable-nonfree`. O código-fonte tem um commit a mais no branch release/9.1 (`avcodec/libx265: set has_b_frames`), que não entra neste build, porque o libx265 está desligado.

## Antes de 2028-10: trocar o pin de novo

O release fica guardado 24 meses, não para sempre. Antes de por volta de 2028-10, ou antes disso se sair um 9.1.x ou uma correção de segurança, troque o pin para o **último release de um mês** (nunca um diário), seguindo `durability.rePin` do `VERSION.json`:

1. Ler o `checksums.sha256` do release novo (`gh release download <tag> --repo BtbN/FFmpeg-Builds -p checksums.sha256`) e copiar dele os SHA-256. Nunca calcular o checksum à mão como fonte.
2. Atualizar `VERSION.json` (pin e `platforms`), `licenses/ffmpeg/NOTICE.txt`, `tests/fixtures/ffmpeg/version.txt` com a entrada dele em `tests/fixtures/catalog.json`, `tests/unit/stubs/ffprobe-stub.test.ts` e `docs/plan/deps-audit.md`, seção 8.3.
3. Conferir: `npm run fetch:ffmpeg -- --target win32-x64 --force`, `npm run fetch:ffmpeg -- --smoke`, `npm run fetch:ffmpeg -- --target win32-arm64 --out <pasta temporária>` e os testes de `scripts/fetch-ffmpeg.test.ts` e de `tests/unit/stubs/`.

## Como o download funciona

Tudo isto está em `scripts/fetch-ffmpeg.mjs` e em `resources/ffmpeg/VERSION.json`:

- Para cada plataforma, `platforms.<alvo>` tem `asset` (nome do arquivo), `url`, `bytes` e `sha256` do arquivo compactado, além do tamanho e do SHA-256 de cada binário de dentro dele e da linha de configure que o binário tem de trazer.
- O script tenta primeiro `platforms.<alvo>.url` e depois cada endereço de `pin.mirrors` (`<endereço>` + `<asset>`). Um arquivo só é aceito se o tamanho e o SHA-256 baterem com o pin, venha de onde vier, por isso um espelho não precisa ser confiável.
- `pin.mirrors` é uma lista de URLs `https://` que **terminam com `/`**. Fora disso o script para com erro 2.
- `--download-only <pasta>` baixa e confere os arquivos compactados e não instala nada. `--source <pasta ou URL https>` usa só aquela origem. `--out <pasta>` instala noutra pasta, e assim dá para conferir um alvo que não é o desta máquina (o win32-arm64, por exemplo) sem mexer em `resources/bin`.
- O script baixa **sem login** (só manda `user-agent`).

## Se um dia quiser um espelho

Não é preciso agora. Se for preciso (por exemplo, se o FFmpeg-Builds mudar a regra de limpeza):

1. `node scripts/fetch-ffmpeg.mjs --all --download-only C:\ffmpeg-espelho` baixa e confere os quatro arquivos `prebuilt`.
2. Publique os arquivos num release cuja tag **não** comece com `v` (o `release.yml` dispara em tags `v*`), com `--latest=false`. Junte um `git archive` de `pin.sourceCommit` e de `pin.buildScripts.commit`, que deixam barata a oferta de código-fonte do `licenses/ffmpeg/NOTICE.txt`.
3. O repositório `CamposCodes/keyrec` é privado, e o script baixa sem token: um espelho ali não funciona em `pin.mirrors`. Use um repositório público (a LGPL permite redistribuir; leve `licenses/ffmpeg/` junto), ou baixe com `gh release download` e passe `--source <pasta>`.
4. Ponha o endereço em `pin.mirrors` (com a barra no fim) e rode `npx vitest run scripts/fetch-ffmpeg.test.ts`.
