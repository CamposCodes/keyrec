# Teste de atualização manual N-1 → N (PKG-06, PKG-08)

A atualização do KEYREC é manual, por Release (docs/plan/00-decisions.md, 2026-12-04). O repositório `CamposCodes/keyrec` é privado. Os colaboradores baixam o instalador da versão nova na página da Release e instalam por cima da versão que já têm. O atualizador automático fica adiado até o produto sair para mais pessoas e o repositório poder ser público. O código existe, mas fica desligado sem a flag de build `MAIN_VITE_KEYREC_AUTO_UPDATE=1` (`src/main/modules/updater.ts`).

A v1 é só Windows. macOS e Linux são fase 2: o `release.yml` da v1 só gera os instaladores de Windows, então a seção 8 só vale quando a fase 2 os trouxer de volta.

Este roteiro prova:

- O instalador de N, posto por cima de um N-1 instalado, funciona.
- As gravações, as configurações e os modelos continuam lá.
- O app não tenta se atualizar sozinho.

Não há assinatura de código. As builds são exatamente as que um colaborador recebe.

## Pré-requisitos

- [ ] A Release de N-1 e a de N estão **publicadas** (não rascunho) em github.com/CamposCodes/keyrec/releases.
- [ ] Acesso de leitura ao repositório privado: só quem tem acesso vê a página de Releases.
- [ ] Uma máquina ou VM com Windows 10/11.
- [ ] Logs do app: `%APPDATA%\KEYREC\logs`.

## 1. Instalar N-1

1. Baixe da Release `v0.1.0` o instalador certo para o seu PC. Há um por arquitetura:
   - `KEYREC-0.1.0-win-x64-setup.exe` para PC comum (Intel/AMD).
   - `KEYREC-0.1.0-win-arm64-setup.exe` para PC com processador ARM.
   - Em dúvida, veja em Configurações > Sistema > Sobre o tipo de sistema. [ ]
2. Baixe também o `SHA256SUMS` da mesma Release. No PowerShell, rode `Get-FileHash .\KEYREC-0.1.0-win-x64-setup.exe -Algorithm SHA256` e compare o hash com a linha desse arquivo no `SHA256SUMS` (o nome do arquivo está na linha). Esperado: os dois são iguais, sem diferença de letras. [ ]
3. O navegador pode avisar que o arquivo "não é baixado com frequência" ou "pode ser perigoso". Isso é esperado, porque o instalador não é assinado. Escolha manter o arquivo. [ ]
4. Rode o `setup.exe`. O SmartScreen avisa "O Windows protegeu o computador". Escolha **Mais informações** e depois **Executar assim mesmo**. Esperado: a instalação termina sem pedir administrador (instalação por usuário, em um clique). [ ]
5. Confira a pasta de instalação `%LOCALAPPDATA%\Programs\KEYREC` e o atalho **KEYREC** no menu Iniciar. [ ]
6. Abra o app e prepare o estado a conferir depois:
   - Faça uma gravação curta. [ ]
   - Mude uma configuração (por exemplo, o tema). [ ]
   - Ligue "Abrir ao iniciar a sessão". [ ]
   - Mude um atalho global para um valor diferente do padrão. [ ]
   - Baixe um modelo de transcrição. [ ]
7. Anote tudo isso. Deixe o app aberto por 1 minuto e feche. Esperado: nenhuma checagem de atualização nem acesso a `github.com` (veja a seção 7). [ ]

## 2. Preparar N

1. Num commit em `main`, a versão é `0.1.1` e o ci.yml está verde. [ ]
2. A tag `v0.1.1` foi enviada e a Release `v0.1.1` está publicada com os instaladores e o `SHA256SUMS`. [ ]

## 3. Instalar N por cima de N-1

1. Baixe `KEYREC-0.1.1-win-<arch>-setup.exe` (a mesma arquitetura do passo 1.1) e confira com `Get-FileHash` contra o `SHA256SUMS` da `v0.1.1`. [ ]
2. O aviso do navegador e o SmartScreen aparecem de novo, porque N também não é assinado. Repita o caminho do passo 1.3 e 1.4. Esperado: o aviso reaparece e a instalação segue normalmente. [ ]
3. Com o app fechado, rode o instalador. Esperado: ele substitui a instalação por usuário, sem desinstalar antes (o `appId` `com.keyrec.app` é o mesmo). [ ]
4. Abra o app. Esperado:
   - Em Configurações > Sobre, a versão é `0.1.1`. [ ]
   - A pasta de instalação continua `%LOCALAPPDATA%\Programs\KEYREC` e há um só atalho **KEYREC** no menu Iniciar. [ ]
   - A gravação do passo 1.6 continua na biblioteca e abre. [ ]
   - A configuração mudada (tema) continua igual. [ ]
   - "Abrir ao iniciar a sessão" continua ligado e os atalhos globais continuam os mesmos. [ ]
   - O modelo de transcrição baixado continua marcado como baixado, sem baixar de novo. Os modelos ficam em `%APPDATA%\KEYREC\models` ou na pasta escolhida em `transcription.modelsDir` (`src/main/models/store.ts`). [ ]
   - O log não mostra checagem de atualização. [ ]

## 4. Instalar por cima com uma gravação em andamento

1. Com N-1 aberto, comece uma gravação e deixe rodando. [ ]
2. Rode o instalador de N. Esperado: o instalador pede para fechar o KEYREC ou o fecha, e a instalação termina sem erro. [ ]
   - A confirmar: como o NSIS do electron-builder fecha o app aberto não está descrito no código do projeto. Veja `electron-builder.yml` (`nsis`) e anote o que acontece de fato.
3. O app não tem bloqueio de saída durante a gravação. O bloqueio que existe (`isRecordingSessionActive` em `src/main/modules/updater.ts`) vale só para o atualizador automático, que está desligado. Fechar o app à força deixa a sessão num estado não terminado. [ ]
4. Abra N. Esperado: na abertura, antes de gravar, a recuperação de falhas (`src/main/capture/recovery.ts`) procura sessões não terminadas, recupera os arquivos `.part` com o ffmpeg, marca a sessão como `recovered` e põe a gravação na biblioteca. Confira que a gravação interrompida aparece e abre, mesmo que o final esteja cortado. [ ]
   - A confirmar: o texto exato do aviso de recuperação ao usuário. Veja `src/main/capture/recovery-notice.ts`.

## 5. Downgrade manual (N-1 por cima de N)

Não é um caminho suportado, mas deve ser seguro. Instale `KEYREC-0.1.0-win-<arch>-setup.exe` por cima da N.

1. Abra o app. Esperado: abre normalmente e mostra a versão `0.1.0`. [ ]
2. Configurações (`src/main/services/settings.ts`, `settings-load.ts`):
   - Se N não mudou o `schemaVersion` das configurações, nada acontece e o arquivo é lido como está. [ ]
   - Se o `config.json` for de um schema mais novo, o app não migra. Mantém só as configurações que conhece, descarta o resto, grava o arquivo e guarda uma cópia do arquivo novo ao lado, como `config.v<N>-<data>.json` (nunca apagada). O log traz o aviso `The settings file is from a newer KEYREC, so only the settings this version knows were kept`. [ ]
3. Biblioteca (`src/main/services/library/database.ts`, `migrations.ts`): se N tiver migrações do banco que N-1 não tem, o banco não é aberto nem apagado. O erro é `STO_E_DB_OPEN` ("made by a newer version") e a biblioteca fica fechada, mas as gravações continuam como arquivos no disco. Se N não adicionou migração, abre normal. [ ]
   - A confirmar: o que a interface mostra ao usuário nesse erro. Veja `src/main/services/library/database.ts`.
4. Reinstale N por cima para voltar ao normal e confira que a biblioteca abre. [ ]

## 6. Desinstalação

1. Desinstale o KEYREC em Configurações do Windows > Aplicativos. Esperado: o app e o atalho do menu Iniciar somem. [ ]
2. Como `deleteAppDataOnUninstall` é `false` (`electron-builder.yml`), os dados ficam em `%APPDATA%\KEYREC`: configurações (`config.json`), biblioteca e modelos. As gravações (arquivos na pasta de saída) também ficam. Confira que continuam lá. [ ]
3. Reinstale. Esperado: configurações e biblioteca voltam como estavam. [ ]

## 7. O atualizador está desligado

1. Abra o log do app em `%APPDATA%\KEYREC\logs`, arquivo de log do módulo `updater`. [ ]
2. Esperado: nenhuma linha `Checking for update` e nenhum acesso a `github.com`. [ ]
3. Em Configurações, o estado de atualização é `disabled`. [ ]
4. A confirmar: com o atualizador desligado, o código não escreve nenhuma linha de log dessa situação. `src/main/modules/updater.ts` só cria o serviço no estado `disabled` e retorna, sem `log.info`; `src/main/services/updater.ts` também não registra nada. Não há linha exata para procurar: a prova é a ausência de qualquer linha de checagem. Se a equipe quiser uma linha explícita, é preciso acrescentá-la no código.

## Resultado

Anote: versão N-1, versão N, a arquitetura (x64 ou arm64), se cada passo passou e o que o log mostrou. Uma falha no passo 3.4 bloqueia a release: perder gravações, configurações ou modelos, ou o app ainda mostrar a versão antiga.

## 8. macOS e Linux (fase 2)

Não fazem parte da v1: as Releases da v1 não têm `.dmg`, AppImage, deb nem rpm (o `release.yml` só monta Windows). Quando a fase 2 os trouxer de volta:

- macOS: abra o `.dmg`, arraste o app para Aplicativos e libere em **Ajustes do Sistema > Privacidade e Segurança > Abrir Mesmo Assim**. Logs em `~/Library/Logs/KEYREC`. No macOS o modo de instalação é manual.
- Linux: AppImage (`chmod +x`), deb (`sudo apt install ./keyrec_0.1.1_amd64.deb`) ou rpm (`sudo dnf upgrade ./keyrec-0.1.1.x86_64.rpm`). Logs em `~/.config/KEYREC/logs`. Confira com `sha256sum --check --ignore-missing SHA256SUMS`.
- Repita os passos 3, 6 e 7 no sistema escolhido.

## Quando o atualizador automático for ligado (futuro)

Não construir nem ligar agora (PKG-06 é futuro). Exige repositório público, porque o app não leva token, e uma build com `MAIN_VITE_KEYREC_AUTO_UPDATE=1`. Aí o roteiro passa a cobrir:

- Checagem automática 30 s depois de abrir e a cada 6 h.
- Recusa de instalar durante uma gravação.
- Canal beta.
- Arquivo adulterado: o esperado é `ERR_CHECKSUM_MISMATCH` e nada instalado.
