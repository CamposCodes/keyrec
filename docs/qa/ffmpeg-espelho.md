# Espelhar os arquivos do FFmpeg (prazo: 2026-12-11)

## Por que isso é urgente

O KEYREC usa um FFmpeg LGPL pronto, baixado de um release diário do projeto FFmpeg-Builds: `autobuild-2026-11-28-13-45`. Esse projeto apaga os releases diários antigos. Ele guarda só os 14 mais novos e o último de cada mês (campo `durability.risk` de `resources/ffmpeg/VERSION.json`). Pela conta do próprio arquivo, o nosso release some por volta de 2026-12-12. Depois disso, `npm run fetch:ffmpeg` não consegue mais baixar os arquivos e os workflows `ci.yml`, `release.yml` e `nightly.yml` falham no passo "Fetch the pinned ffmpeg".

O espelho é uma cópia exata dos mesmos arquivos num lugar que não expira. Faça até **2026-12-11**.

Conferido em 2026-12-05: o release `autobuild-2026-11-28-13-45` ainda existe no GitHub, com os dois zips de Windows (`gh release view autobuild-2026-11-28-13-45 --repo FFmpeg-Builds/FFmpeg-Builds`).

## Como o download funciona hoje

Tudo isto está em `scripts/fetch-ffmpeg.mjs` e em `resources/ffmpeg/VERSION.json`:

- O pin fica em `VERSION.json`. Para cada plataforma, `platforms.<alvo>` tem `asset` (nome do arquivo), `url`, `bytes` e `sha256` do arquivo compactado, além do SHA-256 de cada binário de dentro dele.
- O script tenta primeiro `platforms.<alvo>.url`. Se falhar, tenta cada endereço de `pin.mirrors`, montando a URL assim: `<endereço do espelho>` + `<asset>` (`new URL(platform.asset, base)`, perto da linha 1185).
- Qualquer arquivo baixado, venha de onde vier, só é aceito se o tamanho e o SHA-256 baterem com o pin. Por isso o espelho não precisa ser "confiável": um arquivo errado é recusado.
- Regras de `pin.mirrors` (`parsePin`, perto da linha 255): uma lista de textos, cada um começando com `https://` e **terminando com `/`**. Fora disso o script para com erro 2.
- `--download-only <pasta>` baixa e confere os arquivos, guarda numa pasta e não instala nada. É o modo feito para montar o espelho.
- `--source <pasta ou URL https>` troca a origem: em vez do pin e dos espelhos, usa só aquela pasta ou aquele endereço.
- O script baixa **sem login**: só manda o cabeçalho `user-agent`, sem token (perto da linha 1073).

## Quais arquivos espelhar

São quatro, os quatro alvos com `strategy: "prebuilt"`. Os dois de macOS são `build-from-source` e ficam de fora (CAP-15, fase 2). Para a v1 (só Windows), os críticos são os dois primeiros, mas espelhe os quatro: o `ci.yml` e o `release.yml` ainda baixam os de Linux.

| Alvo        | Onde ler o nome, o tamanho e o SHA-256                              |
| ----------- | ------------------------------------------------------------------- |
| win32-x64   | `VERSION.json` > `platforms.win32-x64.asset`, `.bytes`, `.sha256`   |
| win32-arm64 | `VERSION.json` > `platforms.win32-arm64.asset`, `.bytes`, `.sha256` |
| linux-x64   | `VERSION.json` > `platforms.linux-x64.asset`, `.bytes`, `.sha256`   |
| linux-arm64 | `VERSION.json` > `platforms.linux-arm64.asset`, `.bytes`, `.sha256` |

Não espelhe os `alternativeSharedBuild` (variantes "shared"): o app não usa.

Não copie checksums deste documento nem de outro lugar. O único valor que vale é o do `VERSION.json`, e o script confere sozinho.

## Problema antes de começar: o repositório é privado

O próprio `VERSION.json` (`durability.mitigation`) sugere publicar o espelho como release do `CamposCodes/keyrec` e pôr `https://github.com/CamposCodes/keyrec/releases/download/<tag>/` em `pin.mirrors`. Mas o repositório é **privado** (conferido em 2026-12-05 com `gh repo view CamposCodes/keyrec --json visibility`: `PRIVATE`). Arquivos de release de repositório privado só baixam com login, e o `fetch-ffmpeg.mjs` baixa sem token. Na prática:

- A **cópia** fica guardada e protegida contra a exclusão upstream. Isso já resolve o risco de perder os arquivos.
- O endereço em `pin.mirrors` **não funciona sozinho** enquanto o repositório for privado: o download sem login recebe 404 e o script passa para o próximo endereço.

Escolha um caminho (decisão sua; anote em `docs/plan/00-decisions.md`):

- **Opção A, espelho privado + `--source`:** publique o release no `CamposCodes/keyrec` (passos 1 a 4). Nos workflows, antes do "Fetch the pinned ffmpeg", um passo baixa os arquivos com `gh release download <tag> --repo CamposCodes/keyrec --dir <pasta>`, e o fetch roda com `--source <pasta>`. Isso exige mudar `ci.yml`, `release.yml` e `nightly.yml`, que são do REC: peça como CHANGE REQUEST. Localmente, faça o mesmo à mão.
- **Opção B, espelho público:** publique os quatro arquivos num repositório **público** só para isso, sob a conta `CamposCodes` (a licença LGPL permite redistribuir; leve junto `licenses/ffmpeg/`). Aí o endereço em `pin.mirrors` funciona sem mudar nenhum workflow.
- **Opção C, trocar o pin:** antes de 2026-12-11, mude o pin para o último release de novembro (`autobuild-2026-11-30-*`), que o FFmpeg-Builds guarda por 24 meses, seguindo `durability.rePin` do `VERSION.json`. É trabalho de código e de testes (pin, `licenses/ffmpeg/NOTICE.txt`, fixture `tests/fixtures/ffmpeg/version.txt`, `docs/plan/deps-audit.md`), não só de espelho. Mesmo assim, vale espelhar.

Os passos abaixo valem para as três opções: guardar a cópia é sempre o primeiro passo.

## Passo a passo

Pré-requisitos: Node do projeto, `gh` logado numa conta que pode criar releases no `CamposCodes/keyrec` (`gh auth status`), cerca de 1 GB livre e internet.

### 1. Baixar e conferir os quatro arquivos

Na raiz do repositório:

```powershell
node scripts/fetch-ffmpeg.mjs --all --download-only C:\ffmpeg-espelho
```

- O script baixa de `platforms.<alvo>.url`, confere tamanho e SHA-256 contra o `VERSION.json` e guarda em `C:\ffmpeg-espelho`.
- Esperado: quatro arquivos, dois `.zip` (Windows) e dois `.tar.xz` (Linux), com os nomes iguais aos campos `asset`. Qualquer erro de checksum faz o script parar: não continue sem resolver.

Para conferir à mão: `Get-FileHash C:\ffmpeg-espelho\* -Algorithm SHA256` e compare com o `sha256` de cada alvo no `VERSION.json`.

### 2. Guardar o código-fonte correspondente

O `VERSION.json` pede anexar também um `git archive` do código do FFmpeg e dos scripts de build. Isso mantém barata a oferta de código-fonte do `licenses/ffmpeg/NOTICE.txt`. Os commits estão no `VERSION.json`:

- FFmpeg: `pin.sourceCommit` (repositório `https://github.com/FFmpeg/FFmpeg`).
- Scripts de build: `pin.buildScripts.commit` (repositório `pin.buildScripts.repository`).

Exemplo, numa pasta temporária fora do projeto:

```powershell
git clone --filter=blob:none https://github.com/FFmpeg/FFmpeg.git ffmpeg-src
git -C ffmpeg-src archive --format=tar.gz -o C:\ffmpeg-espelho\ffmpeg-source-<sourceCommit>.tar.gz <sourceCommit>
git clone https://github.com/FFmpeg-Builds/FFmpeg-Builds.git ffmpeg-builds
git -C ffmpeg-builds archive --format=tar.gz -o C:\ffmpeg-espelho\ffmpeg-builds-<buildScripts.commit>.tar.gz <buildScripts.commit>
```

Troque `<sourceCommit>` e `<buildScripts.commit>` pelos valores do `VERSION.json`.

### 3. Escolher o nome da tag

O `VERSION.json` sugere `ffmpeg-<describe sem o "n">-<buildExtraVersion>`, que hoje dá `ffmpeg-9.1-6-gb2efecda3d-20261128`. Monte a partir de `pin.describe` e `pin.buildExtraVersion`, para o nome continuar certo se o pin mudar.

Cuidado: essa tag não pode começar com `v`, para o `release.yml` (que dispara em tags `v*`) não confundir com uma versão do app.

### 4. Publicar o release do espelho

```powershell
gh release create <tag> --repo CamposCodes/keyrec --latest=false --title "ffmpeg <ffmpegVersion> LGPL build mirror" --notes "Cópia exata dos arquivos de <pin.releaseUrl>. SHA-256 em resources/ffmpeg/VERSION.json." C:\ffmpeg-espelho\*
```

- `<ffmpegVersion>` e `<pin.releaseUrl>` vêm do `VERSION.json`.
- Confira na página do release que os quatro arquivos e os dois `.tar.gz` de fonte estão lá, com os mesmos tamanhos de `platforms.<alvo>.bytes`.
- O `--latest=false` impede que o espelho apareça como "Latest" na página de Releases: ele não é uma versão do app.

Na opção B, troque `--repo CamposCodes/keyrec` pelo repositório público.

### 5. Testar o espelho antes de mexer no pin

Simule a origem nova, sem tocar no `VERSION.json`:

- Opção A (privado):
  ```powershell
  gh release download <tag> --repo CamposCodes/keyrec --dir C:\ffmpeg-teste --pattern "ffmpeg-n*"
  node scripts/fetch-ffmpeg.mjs --all --download-only C:\ffmpeg-teste2 --source C:\ffmpeg-teste
  ```
- Opção B (público):
  ```powershell
  node scripts/fetch-ffmpeg.mjs --all --download-only C:\ffmpeg-teste2 --source https://github.com/<conta>/<repo>/releases/download/<tag>/
  ```

Esperado: o script aceita os quatro arquivos, sem erro de checksum.

### 6. Preencher `pin.mirrors` (opção B; na opção A, só se o repositório ficar público um dia)

Em `resources/ffmpeg/VERSION.json`, troque `"mirrors": []` por:

```json
"mirrors": ["https://github.com/<conta>/<repo>/releases/download/<tag>/"]
```

- A barra no fim é obrigatória.
- Rode `node scripts/fetch-ffmpeg.mjs --all --force` e os testes do script (`npx vitest run scripts/fetch-ffmpeg.test.ts`). Os testes de `pin.mirrors` usam um pin de exemplo, não o arquivo real, então não devem quebrar.
- Para provar o espelho, rode com `--pin` apontando para uma cópia do `VERSION.json` em que as `url` foram trocadas por um endereço `https://` que não existe (precisa ser https, senão o script recusa antes de tentar): o script tem que cair no espelho e aceitar os arquivos.
- `VERSION.json` é um arquivo do REC (CAP-02). Faça a mudança junto com ele, ou peça como CHANGE REQUEST.

Na opção A, não preencha `mirrors` com o endereço privado: ele só faria cada download tentar e falhar mais uma vez. Registre o endereço do release privado num campo de texto do `durability` (por exemplo uma nota), para ninguém perder a cópia.

### 7. Registrar

- [ ] Release do espelho publicado (tag e repositório): \_\_\_\_\_\_
- [ ] Quatro arquivos com os tamanhos do `VERSION.json` e os dois arquivos de fonte anexados.
- [ ] Teste do passo 5 passou.
- [ ] Opção escolhida (A, B ou C) anotada em `docs/plan/00-decisions.md`.
- [ ] `pin.mirrors` preenchido (opção B), ou CHANGE REQUEST dos workflows aberto (opção A), ou novo pin feito (opção C).
- [ ] `docs/plan/ANDAMENTO.md` atualizado: tirar o espelhamento das pendências.

## Depois do prazo

Se 2026-12-11 passar sem espelho e o release diário sumir, os arquivos com esses SHA-256 não existem mais em lugar nenhum. A única saída é a opção C (novo pin), com todo o trabalho de testes e licença que ela pede.
