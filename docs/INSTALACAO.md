# Instalar o KEYREC no Windows (colaboradores)

O KEYREC v1 funciona só no Windows 10 e 11, em PCs x64 ou ARM64. O repositório é privado. Para baixar, você precisa de uma conta do GitHub com acesso a ele.

## 1. Baixar

1. Entre no GitHub e abra https://github.com/CamposCodes/keyrec/releases.
2. Na versão mais nova (por exemplo, **KEYREC 0.1.0**), baixe o instalador do seu PC:
   - `KEYREC-<versão>-win-x64-setup.exe`: quase todos os PCs, com Intel ou AMD.
   - `KEYREC-<versão>-win-arm64-setup.exe`: PCs com processador ARM, como Snapdragon e Surface Pro X. Se não souber qual é o seu, abra **Configurações > Sistema > Sobre** e veja **Tipo de sistema**.
3. A release `whisper-v…` não é o app. Ela guarda só o programa de transcrição, que já vem dentro do instalador.

## 2. Instalar

O instalador **não tem assinatura de código**. Essa decisão é da v1 (`docs/plan/00-decisions.md`), e por isso o Windows mostra avisos:

1. **No navegador**, o Edge ou o Chrome podem dizer que o arquivo "não é baixado com frequência". Escolha **Manter** (no Edge, abra o menu **…** e depois **Manter mesmo assim**).
2. **No SmartScreen**, ao abrir o `setup.exe`, aparece "O Windows protegeu o computador". Clique em **Mais informações** e depois em **Executar assim mesmo**.
3. A instalação é de um clique, só para o seu usuário, e não pede senha de administrador. Ela vai para `%LOCALAPPDATA%\Programs\KEYREC` e cria o atalho **KEYREC** no menu Iniciar.

## 3. Se o antivírus reclamar

O app traz dois programas auxiliares sem assinatura:

- `ffmpeg.exe` e `ffprobe.exe`: convertem e exportam vídeo. É o build oficial LGPL, com SHA-256 fixado em `resources/ffmpeg/VERSION.json`.
- `whisper-cli.exe` e as DLLs `ggml-*.dll`: transcrevem o áudio. São compilados pelo workflow `whisper-build` do próprio repositório, com SHA-256 em `resources/whisper/binaries.json`.

Algum antivírus pode bloquear ou mandar para a quarentena um desses arquivos, por heurística: o programa é novo e não tem assinatura. Se isso acontecer:

1. Confira que o arquivo veio da página de Releases acima. O app confere o `whisper-cli` pelo SHA-256 do `MANIFEST.json` antes de usá-lo (`src/main/transcription/binary.ts`).
2. No Windows Defender, abra **Segurança do Windows > Proteção contra vírus e ameaças > Histórico de proteção**, escolha o item e clique em **Restaurar** ou **Permitir no dispositivo**. Em outro antivírus, crie uma exceção para a pasta `%LOCALAPPDATA%\Programs\KEYREC`.
3. Se um binário sumir, reinstale o KEYREC por cima. Suas gravações e configurações continuam.

Sem o `ffmpeg`, a gravação continua, mas a exportação não funciona. Sem o `whisper-cli`, a transcrição fica indisponível.

## 4. Primeiro uso

- A primeira transcrição baixa o modelo escolhido (por exemplo, `base`). Isso precisa de internet uma vez; depois funciona offline.
- Configurações, biblioteca e modelos ficam em `%APPDATA%\KEYREC`. Os logs ficam em `%APPDATA%\KEYREC\logs`. As gravações vão para a pasta de saída (por padrão, `Vídeos\KEYREC`).

## 5. Atualizar (manual, por Release)

O KEYREC **não se atualiza sozinho** na v1 (`MAIN_VITE_KEYREC_AUTO_UPDATE` desligado, sem token no app). Para atualizar:

1. Feche o KEYREC, inclusive o ícone na bandeja: botão direito e depois **Sair**.
2. Baixe o instalador da versão nova na página de Releases.
3. Rode o instalador por cima da versão instalada, passando de novo pelo SmartScreen, como no passo 2. Não precisa desinstalar antes, e as gravações, as configurações e os modelos ficam.
4. Confira a versão em **Configurações > Sobre**.

O roteiro completo dessa atualização, para QA, está em `docs/qa/update-n-1.md`.

## 6. Desinstalar

Abra **Configurações > Aplicativos > Aplicativos instalados**, procure **KEYREC** e escolha **Desinstalar**. Os dados em `%APPDATA%\KEYREC` e as gravações não são apagados. Se quiser, apague essas pastas à mão.
