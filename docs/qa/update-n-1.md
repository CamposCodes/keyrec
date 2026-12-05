# Teste de atualização manual N-1 → N (PKG-06, PKG-08)

A atualização do KEYREC é manual, por Release (docs/plan/00-decisions.md, 2026-12-04). O repositório `CamposCodes/keyrec` é privado. Os colaboradores baixam o instalador da versão nova na página da Release e instalam por cima da versão que já têm. O auto-update fica adiado até o produto sair para mais pessoas e o repositório poder ser público. O código existe, mas fica desligado sem a flag de build `MAIN_VITE_KEYREC_AUTO_UPDATE=1`.

Este roteiro prova três coisas:

- O instalador de N, posto por cima de um N-1 instalado, funciona.
- As gravações e as configurações continuam lá.
- O app não tenta se atualizar sozinho.

Não há assinatura de código, então as builds são exatamente as que um colaborador recebe.

## Pré-requisitos

- Acesso de leitura ao repositório privado: só quem tem acesso vê a página de Releases.
- Uma máquina ou VM por sistema: Windows 10/11, macOS e uma distro Linux (AppImage; deb ou rpm se for testar esses pacotes).
- Logs do app, em `app.getPath('logs')`:
  - Windows: `%APPDATA%\KEYREC\logs`
  - Linux: `~/.config/KEYREC/logs`
  - macOS: `~/Library/Logs/KEYREC`

## 1. Publicar e instalar N-1

1. Em `main`, com `"version": "0.1.0"` no package.json e o ci.yml verde, crie a tag `v0.1.0` e faça push.
2. Espere o workflow Release terminar. Em github.com/CamposCodes/keyrec/releases, confira que a release `v0.1.0` está **publicada** (não rascunho) e traz os instaladores: `KEYREC-0.1.0-win-*-setup.exe`, `KEYREC-0.1.0-mac-*.dmg`, `KEYREC-0.1.0-linux-*.AppImage`, `.deb`, `.rpm` e `SHA256SUMS`.
3. Baixe o instalador do seu sistema e confira o checksum com o `SHA256SUMS`:
   - Linux: `sha256sum --check --ignore-missing SHA256SUMS`
   - macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`
   - Windows: `Get-FileHash <arquivo> -Algorithm SHA256`
4. Instale:
   - Windows: rode o `setup.exe`. No SmartScreen, escolha **Mais informações** e depois **Executar assim mesmo**.
   - macOS: abra o .dmg, arraste o app para Aplicativos e libere em **Ajustes do Sistema > Privacidade e Segurança > Abrir Mesmo Assim**.
   - Linux: `chmod +x` no AppImage e rode o arquivo, ou instale o deb ou o rpm (`sudo apt install ./keyrec_0.1.0_amd64.deb`, `sudo dnf install ./keyrec-0.1.0.x86_64.rpm`).
5. Abra o app, faça uma gravação curta e mude uma configuração (por exemplo, o tema). Anote os dois.
6. Deixe o app aberto por 1 minuto. O log `updater` não deve mostrar checagem nenhuma: nenhum `Checking for update` e nenhum acesso a `github.com`. Feche o app.

## 2. Publicar N

1. Num commit em `main`, mude a versão para `0.1.1` e espere o ci.yml ficar verde.
2. Crie a tag `v0.1.1`, faça push e espere a release `v0.1.1` ser publicada com os instaladores.

## 3. Instalar N por cima de N-1

1. Baixe o instalador da `0.1.1` e confira o checksum como no passo 1.3.
2. Com o app fechado, instale por cima:
   - Windows: rode o `setup.exe` da 0.1.1. Ele substitui a instalação per-user sem desinstalar antes.
   - macOS: arraste o app novo para Aplicativos e escolha **Substituir**. Libere de novo em Privacidade e Segurança se o macOS pedir.
   - Linux AppImage: troque o arquivo antigo pelo novo. deb/rpm: `sudo apt install ./keyrec_0.1.1_amd64.deb` ou `sudo dnf upgrade ./keyrec-0.1.1.x86_64.rpm`.
3. Abra o app. Esperado:
   - Em Configurações > Sobre, a versão é `0.1.1`.
   - A gravação do passo 1.5 continua na biblioteca e abre.
   - A configuração mudada no passo 1.5 continua igual.
   - O log não mostra checagem de atualização.
4. Repita com o app aberto durante a instalação. No Windows, o instalador pode pedir para fechar o KEYREC. Esperado: depois de fechar, a instalação termina sem erro e o passo 3.3 vale igual.

## 4. Pre-release (opcional)

1. Publique `0.1.2-beta.1` com a tag `v0.1.2-beta.1`. O workflow a publica como pre-release, que não vira "Latest" na página.
2. Instale por cima da `0.1.1` como no passo 3. A versão em Sobre é `0.1.2-beta.1`.

## Resultado

Anote, por sistema: versão N-1, versão N, o tipo de pacote, se cada passo passou e o que o log mostrou. Uma falha no passo 3.3 bloqueia a release: perder gravações ou configurações, ou o app ainda mostrar a versão antiga.

## Quando o auto-update for ligado (futuro)

Exige repositório público, porque o app não leva token, e uma build com `MAIN_VITE_KEYREC_AUTO_UPDATE=1`. Aí o roteiro passa a cobrir:

- Checagem automática 30 s depois de abrir e a cada 6 h.
- Recusa de instalar durante uma gravação (o log mostra `Install refused: a recording session is active`).
- Canal beta.
- Arquivo adulterado. Aponte `resources/app-update.yml` para um feed `generic` local com o `sha512` trocado no `latest.yml`; o esperado é `ERR_CHECKSUM_MISMATCH` e nada instalado.

No macOS, sem assinatura, o app continuaria só avisando.
