# Roteiro manual da v1 no Windows

Duração: cerca de 1 hora (a gravação longa da seção 4 ocupa metade desse tempo; faça as seções 5 e 6 em outro momento se preferir).

Este roteiro testa a Release instalada num Windows de verdade, do jeito que um colaborador vai usar. Ele cobre o que os testes automáticos não conseguem: SmartScreen, áudio real, microfone de verdade, dois monitores, escala de tela, disco quase cheio e encerramento forçado.

O comportamento esperado vem do código e da documentação do projeto (`src/renderer/views/`, `locales/pt-BR/`, `docs/design/DESIGN_SPEC.md` §4 e §5, `docs/plan/05-test-strategy.md` §4, `docs/plan/02-capture.md`). Onde o código ainda não faz o que a spec pede, o passo diz isso com **Lacuna conhecida**: anote o que viu mesmo assim.

Como marcar: troque `[ ]` por `[x]` quando o resultado for o esperado. Se não for, deixe `[ ]` e escreva o que aconteceu na linha de baixo, com hora e, se der, um print.

## 0. Antes de começar

O que você precisa:

- Windows 10 ou 11, com uma conta de usuário comum (o instalador não pede administrador).
- Dois monitores, para a seção 6. Sem o segundo, pule a seção e anote.
- Um microfone que possa ser desconectado (USB ou fone com fio) e, se houver, um segundo microfone.
- Internet para baixar o instalador e o modelo de transcrição.
- Um pendrive vazio de 1 GB a 4 GB, ou um disco virtual (VHD) pequeno, para a seção 7.
- Acesso ao repositório privado `CamposCodes/keyrec` (sem acesso, a página de Releases não abre).

Onde ficam as coisas (dados de `electron-builder.yml` e `src/main/services/paths.ts`):

| O quê                | Onde                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| Programa instalado   | `%LOCALAPPDATA%\Programs\KEYREC` (instalação por usuário, um clique)                                      |
| Gravações (padrão)   | `Vídeos\KEYREC\AAAA-MM\KEYREC_AAAA-MM-DD_HH-MM-SS\`                                                       |
| Logs                 | `%APPDATA%\KEYREC\logs`                                                                                   |
| Arquivos da gravação | `video.webm` (ou `video.mp4`), `manifest.json`; durante a gravação, `video.part.webm` e `audio.part.webm` |

Atalhos padrão (DESIGN_SPEC §5, `src/shared/settingsSchema.ts`):

| Ação                     | Atalho                        |
| ------------------------ | ----------------------------- |
| Gravar / Parar           | Ctrl+Shift+R                  |
| Pausar / Retomar         | Ctrl+Shift+P                  |
| Marcador                 | Ctrl+Shift+M                  |
| Silenciar mic            | Ctrl+Shift+U                  |
| Mostrar / Esconder       | Ctrl+Shift+K                  |
| Cancelar contagem/região | Esc (só com o KEYREC em foco) |

Ficha do teste (preencha):

- Versão da Release: \_\_\_\_\_\_
- Windows (versão e build): \_\_\_\_\_\_
- CPU / memória / placa de vídeo: \_\_\_\_\_\_
- Monitores (resolução e escala de cada um): \_\_\_\_\_\_
- Microfone(s): \_\_\_\_\_\_
- Data e quem testou: \_\_\_\_\_\_

## 1. Instalação (5 min)

1. Abra `github.com/CamposCodes/keyrec/releases`, já logado na conta com acesso.
   - [ ] A Release da versão está **publicada** (não aparece como rascunho) e traz `KEYREC-<versão>-win-x64-setup.exe`, `KEYREC-<versão>-win-arm64-setup.exe` e `SHA256SUMS`.
   - [ ] As notas da Release têm a seção "Unsigned builds", que explica o SmartScreen (**More info**, depois **Run anyway**), e a seção "Updating", que diz para instalar por cima (texto gerado por `scripts/verify-signatures.notes.ts`).
2. Baixe o instalador do seu processador (x64 na maioria dos PCs; arm64 só em Windows ARM) e o `SHA256SUMS`.
   - Se o navegador avisar que o arquivo "não é baixado com frequência", escolha manter o arquivo. Isso acontece com programas sem assinatura.
3. No PowerShell, na pasta do download: `Get-FileHash .\KEYREC-<versão>-win-x64-setup.exe -Algorithm SHA256`.
   - [ ] O hash é igual à linha desse arquivo no `SHA256SUMS`.
4. Dê dois cliques no instalador.
   - [ ] Aparece a tela azul "O Windows protegeu o computador" (SmartScreen). Isso é esperado: o app não tem assinatura de código (decisão de 2026-12-04).
   - [ ] Clicando em **Mais informações**, aparece o botão **Executar assim mesmo**, e o editor aparece como "Editor desconhecido".
5. Clique em **Executar assim mesmo**.
   - [ ] A instalação termina sem pedir senha de administrador e sem perguntar a pasta (instalador de um clique, por usuário).
   - [ ] O KEYREC aparece no menu Iniciar.
   - [ ] A pasta `%LOCALAPPDATA%\Programs\KEYREC` existe.
6. Abra o KEYREC pelo menu Iniciar.
   - [ ] O ícone do KEYREC (uma tecla "c") aparece na bandeja, perto do relógio. Talvez esteja escondido na setinha "^"; arraste para a barra se quiser.
   - [ ] O pop-up abre acima da bandeja, com 360 px de largura, as teclas K E Y R E C no topo e a tecla vermelha **rec** com "Começar a gravar" e a dica `Ctrl+Shift+R`.
   - [ ] No Windows não aparece a tela de permissões do Mac ("Duas permissões rápidas").
   - [ ] Na primeira vez, sem nenhum modelo baixado, abre a tela **Escolha um modelo de transcrição** (360×368, Jornada 04, DESIGN_SPEC §4.9): o knob tiny · base · small parado em **base**, "142 MB" e "Recomendado", a descrição "Equilíbrio entre rapidez e precisão." e no rodapé "Baixa 142 MB uma vez." com a tecla **Continuar**.
   - [ ] Gire o knob: tiny mostra 75 MB e "O mais rápido. Bom para fala clara."; small mostra 466 MB e "Mais preciso, um pouco mais lento.". Volte para base.
   - [ ] Aperte **Continuar**. Aparece a barra de progresso "Baixando base · X de 142 MB" com o ✕, e as teclas K E Y R E C do topo fazem a onda de carregamento (DESIGN_SPEC §2.8). Aperte o ✕ no meio: o download para e a tela volta à escolha. Aperte **Continuar** de novo: o download continua de onde parou.
   - [ ] Ao terminar, o app vai sozinho para o Idle e mostra o aviso "Tudo pronto" (boas-vindas). Em Ajustes > Modelo, `base` está marcado como o modelo em uso.
   - [ ] Se o disco tiver menos espaço que o modelo mais 10 %, a tela mostra a luz âmbar "Precisa de X. Só Y livres em C:." e **Continuar** fica desligado; tiny pode caber (rodapé "Libere espaço ou gire para tiny (75 MB)."). Anote se aconteceu.
7. Abra o KEYREC de novo pelo menu Iniciar, com ele já aberto (FR-11).
   - [ ] Não abre um segundo pop-up nem um segundo ícone na bandeja: o pop-up que já existia aparece.

## 2. Configurações e modelo de transcrição (8 min)

1. No Idle, clique na engrenagem (**Ajustes**).
   - [ ] Abre a tela Ajustes com as seções Modelo, Idioma, Atalhos, Saída, Geral, Biblioteca e Sobre, com rolagem.
2. **Sobre**:
   - [ ] Mostra "KEYREC <versão>" igual à versão da Release.
   - [ ] Mostra o texto de atualização manual ("O KEYREC se atualiza à mão: baixe a versão mais nova no GitHub e instale por cima desta.").
   - [ ] **Baixar nova versão** abre o navegador numa página do `github.com` (o app só abre links do github.com).
3. **Modelo**: a lista mostra os modelos com tamanho (tiny 75 MB, base 142 MB, small 466 MB, medium 1,5 GB, large-v3 2,9 GB) e uma nota (rápido, equilibrado, melhor, ótimo, máximo). O `base`, baixado na primeira abertura, já tem a tecla verde **OK** e está marcado.
   - [ ] Aperte **Baixar** no `tiny`. Aparece a barra de progresso com um botão para cancelar.
   - [ ] Cancele no meio. Aperte **Baixar** de novo: o download continua de onde parou (o arquivo parcial fica, `src/main/models/downloader.ts`).
   - [ ] Ao terminar, o `tiny` também mostra a tecla verde **OK**. O modelo em uso continua `base`.
4. **Idioma**: o padrão é "Detectar".
   - [ ] O menu tem busca ("Buscar idiomas") e a lista "Todos os idiomas". Deixe em Detectar.
5. **Saída**:
   - [ ] Mostra a pasta `...\Vídeos\KEYREC`. **Trocar** abre a escolha de pasta do Windows. Escolha uma pasta sua e confira que o caminho muda. Depois volte para a pasta padrão.
6. **Geral**:
   - [ ] Gire o knob **Contagem** (desl., 3 s, 5 s, 10 s) para 5 s e o knob **Tema** (Auto, Claro, Escuro) para Escuro. O pop-up muda de tema na hora.
7. Feche o KEYREC pelo menu da bandeja (**Sair do KEYREC**) e abra de novo (ST-01).
   - [ ] Tema Escuro e Contagem 5 s continuam lá. Volte a Contagem para 3 s e o Tema para Auto.

## 3. Primeira gravação curta: tela inteira, pausa e transcrição (8 min)

1. No Idle, clique na linha da fonte (TELA · Tela 1) para abrir **Fontes**.
   - [ ] Abre a tela Fontes (360×428) com o rótulo MODO e as teclas TELA, JANELA e ÁREA, depois as miniaturas das telas (148×84, nome embaixo), as colunas MIC e SISTEMA com chave e medidor, e a tecla **Pronto**.
   - [ ] Fale no microfone: o medidor do MIC se mexe. Toque um som no PC: o medidor do SISTEMA se mexe.
   - [ ] **Esc** nesta tela volta para o Idle (SM-06). Abra Fontes de novo.
2. Escolha TELA e a sua tela principal, deixe MIC e SISTEMA ligados e aperte **Pronto**.
   - [ ] Volta para o Idle, que mostra a tela escolhida na linha da fonte.
3. Aperte **rec**.
   - [ ] Aparece a contagem com a tecla do número afundando a cada segundo, "A gravação começa…" e "ESC cancelar".
4. Aperte **Esc** durante a contagem (SM-11).
   - [ ] A contagem para e o app volta para o Idle. Nenhuma pasta nova de gravação fica em `Vídeos\KEYREC\AAAA-MM`.
5. Aperte **rec** de novo e espere a contagem.
   - [ ] O pop-up vira a pílula (280×48) no alto, no centro da tela: pausa à esquerda, `⋯`, o tempo, o medidor, o microfone e o botão de parar aceso à direita.
   - [ ] O ícone da bandeja fica vermelho com o LED piscando, e a dica do ícone diz "KEYREC: gravando".
6. Fale por uns 20 segundos e toque um áudio no PC. Depois aperte a pausa na pílula (SM-14).
   - [ ] A luz do botão de parar apaga, o tempo pisca e para de contar, o medidor fica vazio e a tecla da esquerda vira ▶.
   - [ ] A dica da bandeja diz "KEYREC: pausado".
7. Espere 10 segundos e aperte ▶ (SM-15).
   - [ ] O tempo continua de onde parou (não soma os 10 segundos da pausa) e a luz acende de novo.
8. Fale mais uns 20 segundos e aperte parar.
   - [ ] O pop-up mostra o processamento (360×200) com as etapas, nesta ordem: "Salvando o vídeo", "Extraindo o áudio", "Carregando o modelo", "Transcrevendo" (com porcentagem e "~X restantes") e "Gravando a transcrição".
   - [ ] O ícone da bandeja mostra o arco girando e a dica diz "KEYREC: transcrevendo".
9. Ao terminar:
   - [ ] Abre a tela **Pronto** (360×480): "Pronto · duração · N palavras", a transcrição com horários, o knob de exportação (SRT, VTT, TXT, MD) e as teclas **Salvar**, **Copiar** e **Nova**, mais "Abrir vídeo" e "Mostrar na pasta".
   - [ ] O texto transcrito corresponde ao que você falou (anote a qualidade e o idioma detectado).
   - [ ] **Abrir vídeo** toca o vídeo no player do Windows. A pausa de 10 s não aparece no vídeo, e dá para ouvir o microfone e o som do PC.
   - [ ] A pílula não aparece no vídeo (ela é excluída da captura, DESIGN_SPEC §4.4).
10. Exportação:
    - [ ] Gire o knob para SRT e aperte **Salvar**. Aparece o aviso "Transcrição salva em .srt" / "Na pasta da gravação.".
    - [ ] **Mostrar na pasta** abre o Explorador na pasta da gravação, com o vídeo e o `.srt`. O `.srt` abre no Bloco de Notas com horários e texto.
    - [ ] Repita com TXT. **Copiar** mostra "N palavras copiadas" e o texto colado no Bloco de Notas é a transcrição.
11. Refazer com outro idioma:
    - [ ] O menu de idioma da tela Pronto tem "Refazer como…". Escolha outro idioma: a transcrição roda de novo e a tela Pronto volta com o resultado novo.
12. Troca de modelo:
    - [ ] Em Ajustes > Modelo, escolha `tiny`, grave 15 segundos e pare. A legenda do processamento mostra o modelo `tiny`, e a transcrição sai (provavelmente mais rápida e pior). Volte para `base`.
13. Aperte **Nova** (SM-32).
    - [ ] Volta para o Idle.

## 4. Gravação longa com áudio do sistema e microfone (35 min)

1. Abra um vídeo longo com fala (por exemplo, uma palestra) no navegador, com volume audível. Deixe o KEYREC em TELA, MIC e SISTEMA ligados.
2. Abra o Gerenciador de Tarefas e anote a memória dos processos do KEYREC: \_\_\_\_\_\_ MB.
3. Comece a gravar e deixe rodando por **30 minutos ou mais**. Fale no microfone de vez em quando, por cima do vídeo.
   - [ ] Aos 5 minutos, o tempo da pílula bate com o relógio do Windows.
   - [ ] Durante a gravação, a pasta da sessão em `Vídeos\KEYREC\AAAA-MM\` tem `video.part.webm` crescendo.
   - [ ] Aperte **Ctrl+Shift+M** (marcador) algumas vezes. Nada quebra.
4. Por volta dos 15 minutos, teste o microfone (seção 4a abaixo) e volte.
5. Aos 30 minutos, anote a memória: \_\_\_\_\_\_ MB.
   - [ ] A memória não cresceu sem parar (anote os dois números de qualquer jeito).
   - [ ] O PC não travou e o vídeo do navegador não engasgou por causa da gravação.
6. Pare a gravação.
   - [ ] O processamento termina sem erro. Anote quanto tempo levou: \_\_\_\_\_\_.
   - [ ] A tela Pronto mostra a duração certa (cerca de 30 min) e um número de palavras coerente.
   - [ ] O vídeo abre e dá para pular para o meio e para o fim (o arquivo final é pesquisável, não só o `.part`).
   - [ ] No final do vídeo, dá para ouvir o som do PC e a sua voz. Anote o tamanho do arquivo: \_\_\_\_\_\_.
   - [ ] A transcrição tem trechos do vídeo e da sua fala.

### 4a. Microfone: troca e desconexão durante a gravação

A spec diz: microfone removido, a gravação continua e o app mostra um aviso (`docs/plan/02-capture.md`, "Mic removed: continue recording and show a warning").

1. Com a gravação rodando, desconecte o microfone (tire o cabo ou o USB).
   - [ ] A gravação **continua**: a pílula segue contando e o vídeo e o som do PC continuam sendo gravados.
   - [ ] Logo abaixo da pílula aparece o aviso "Microfone desconectado", com o ícone do microfone riscado, dizendo que a gravação continua com o áudio do sistema (FR-13, Jornada 12). Ele some sozinho depois de uns 4 segundos e a pílula volta ao tamanho normal. Anote se o aviso apareceu cortado, longe da pílula ou dentro de uma caixa de vidro maior que ele.
2. Reconecte o microfone.
   - [ ] Anote se a voz volta a ser gravada na mesma sessão ou não. Durante a gravação, a pílula não troca de microfone (o menu `⋯` só silencia, seção 9).
3. Depois desta gravação, com dois microfones ligados, troque o microfone em **Fontes** (menu do dispositivo abaixo do medidor do MIC) e faça uma gravação curta.
   - [ ] O medidor reage ao microfone novo e a voz gravada sai dele.

## 5. Atalhos globais e bandeja (6 min)

1. Esconda o pop-up (clique fora dele, ou **Ctrl+Shift+K**). Deixe outro programa em foco, por exemplo o Bloco de Notas.
   - [ ] **Ctrl+Shift+K** mostra e esconde o pop-up mesmo com outro app em foco.
2. Com outro app em foco, aperte **Ctrl+Shift+R**.
   - [ ] Começa a contagem e depois a gravação, sem precisar abrir o pop-up.
   - [ ] **Ctrl+Shift+P** pausa e retoma. **Ctrl+Shift+R** para.
3. Bandeja, com o app parado:
   - [ ] Clique esquerdo no ícone abre o pop-up, outro clique esconde. Ícone branco com o pop-up escondido, vermelho com ele aberto (DESIGN_SPEC §5).
   - [ ] Clique direito abre o menu: Iniciar gravação, Pausar (desabilitado fora de gravação), Recentes, Abrir última transcrição, Ajustes…, Sair do KEYREC.
   - [ ] **Recentes** lista até 5 gravações. Clicar numa abre a gravação.
   - [ ] **Abrir última transcrição** abre a tela Pronto da última gravação.
4. Bandeja, gravando:
   - [ ] Pelo menu, **Iniciar gravação** começa a gravar. O mesmo item vira **Parar gravação**, e **Pausar** vira **Retomar** quando pausado.
   - [ ] **Ajustes…** fica desabilitado durante a gravação (SM-31: Ajustes bloqueado em gravação e pausa).
5. Atalho em conflito:
   - [ ] Em Ajustes > Atalhos, clique em "Gravar / Parar" e aperte uma combinação que já é de outra ação (por exemplo Ctrl+Shift+P). Aparece "Já é o atalho de Pausar / Retomar. Escolha outra combinação."
   - [ ] Aperte uma combinação sem Ctrl nem Alt (por exemplo só "R"). Aparece "Inclua Ctrl, Alt ou ⌘ na combinação."
   - [ ] Troque para Ctrl+Shift+Y. Aparece "Atalho atualizado" e o novo atalho funciona fora do app. Feche e abra o KEYREC: continua Ctrl+Shift+Y. Volte para Ctrl+Shift+R.
6. Abrir ao iniciar a sessão:
   - [ ] Ligue "Abrir ao iniciar a sessão" em Ajustes > Geral, saia da conta do Windows e entre de novo. O KEYREC abre sozinho, só na bandeja, sem mostrar o pop-up (`src/main/modules/login-item.ts` usa `--hidden`). Depois desligue.

## 6. Dois monitores, escalas 100/125/150% e região (8 min)

Para cada escala, mude em Configurações do Windows > Sistema > Tela > Escala, com o KEYREC aberto. Comece com o monitor principal em 100% e o segundo em 150%, se der; depois troque.

| Monitor | Resolução | Escala testada |
| ------- | --------- | -------------- |
| 1       |           |                |
| 2       |           |                |

1. Arraste o pop-up para o segundo monitor e feche/abra pela bandeja.
   - [ ] O pop-up reaparece no segundo monitor (a posição é lembrada por monitor, DESIGN_SPEC §5).
   - [ ] Em 125% e 150%, o pop-up fica nítido, sem texto cortado nem borrado.
2. Em Fontes, escolha TELA e a miniatura do **segundo** monitor. Grave 10 s e pare.
   - [ ] O vídeo mostra o segundo monitor inteiro, sem bordas pretas e sem cortes.
3. Em Fontes, aperte **ÁREA**.
   - [ ] O pop-up some e aparece uma camada com mira em **todos** os monitores (uma por monitor, SM-07).
   - [ ] Ao arrastar, a caixa tem borda branca fina e o tamanho aparece num selo no canto de cima à esquerda.
   - [ ] **Esc** fecha as camadas e volta para Fontes, sem gravar (SM-09).
4. Aperte ÁREA de novo, marque uma área no monitor com escala de 150% e aperte **Enter**.
   - [ ] O app volta para **Fontes** com a área guardada e não começa a gravar sozinho (SM-08, Jornada 08): a miniatura do monitor mostra a área com o tamanho, e o rodapé diz que a área fica guardada para a próxima gravação.
   - [ ] Aperte **Pronto**. O Idle mostra a área na linha da fonte.
5. Grave 10 s da área e pare.
   - [ ] O vídeo mostra só a área marcada, sem a borda da seleção.
   - [ ] Nas propriedades do arquivo (Explorador > botão direito > Propriedades > Detalhes), largura e altura são números pares e batem com a área em pixels reais. Exemplo: uma área de 400×300 em 150% vira cerca de 600×450.
6. Repita os passos 4 e 5 com o outro monitor e com a escala de 125%.
   - [ ] Mesmo resultado nas três escalas (100, 125, 150%).

## 7. Disco quase cheio (8 min)

Regras do código (`src/main/capture/disk-guard.ts`): abaixo de 500 MiB livres, o app não começa a gravar. Durante a gravação, ele confere o espaço a cada 10 segundos e, abaixo de 200 MiB, para e finaliza sozinho.

Preparação: use um pendrive pequeno ou crie um disco virtual (Gerenciamento de Disco > Ação > Criar VHD, 1 GB, formatado em NTFS). Em Ajustes > Saída, aponte a pasta de saída para esse disco. Para encher, copie arquivos grandes para ele até sobrar o espaço de cada passo.

1. Deixe **menos de 500 MB** livres (por exemplo, 400 MB) e aperte **rec**.
   - [ ] A gravação não começa. O Idle fica coberto por um véu, a tecla **rec** fica desligada com "Sem espaço", e só o ✕ continua ativo (DESIGN_SPEC §4.1).
   - [ ] Abaixo do painel aparece o aviso "Não dá para gravar" / "Menos de 500 MB livres neste disco. Libere espaço e o KEYREC se desbloqueia sozinho.".
   - [ ] Libere espaço até passar de 500 MB: o véu some sozinho, sem reabrir o app.
2. Libere espaço até ficar com cerca de **600 MB** livres e grave em TELA a 1080p ou mais (a gravação vai ocupar espaço aos poucos). Para acelerar, copie outro arquivo grande para o disco durante a gravação, até passar abaixo de 200 MB.
   - [ ] Em até uns 10 segundos depois de passar abaixo de 200 MB, a gravação para sozinha e é finalizada.
   - [ ] O vídeo do que foi gravado até ali fica salvo na pasta e abre.
   - [ ] Antes da parada, quando sobram menos de 10 minutos de gravação no disco, aparece logo abaixo da pílula o aviso "Pouco espaço em disco", com o ícone do disco e os minutos que restam (SM-27, Jornada 12).
   - [ ] Na parada, o painel seguinte mostra o aviso "Gravação parada" (o disco está quase cheio; o que foi gravado está salvo), também com o ícone do disco.
3. Volte a pasta de saída para `Vídeos\KEYREC` e apague o disco virtual.

## 8. Recuperação depois de encerrar à força (5 min)

1. Comece uma gravação e grave **pelo menos 1 minuto**. Anote a duração no momento do passo 2: \_\_\_\_\_\_.
2. Abra o Gerenciador de Tarefas, ache o KEYREC e use **Finalizar tarefa** (ou, no PowerShell, `taskkill /F /IM KEYREC.exe`).
   - [ ] O app some, inclusive da bandeja.
   - [ ] A pasta da sessão ficou com `video.part.webm` e `manifest.json`.
3. Abra o KEYREC de novo.
   - [ ] Aparece o aviso "Gravação recuperada" / "O KEYREC fechou durante uma gravação de {duração}. O vídeo está na biblioteca.", com o texto **Descartar** e a tecla azul **Recuperar**, sem ✕ (Jornada 06). Ele fica até você escolher.
   - [ ] A duração recuperada é, no mínimo, a anotada no passo 1 menos 2 segundos (FR-05).
   - [ ] **Recuperar** leva à tela Pronto dessa gravação, e o vídeo toca.
   - [ ] A gravação aparece na Biblioteca.
4. Repita com a gravação **pausada** na hora de encerrar, e desta vez aperte **Descartar**.
   - [ ] A recuperação acontece do mesmo jeito, e **Descartar** manda a gravação recuperada para a Lixeira do Windows (FR-06): ela sai da Biblioteca e dá para restaurar pela Lixeira.

## 9. Biblioteca (5 min)

A biblioteca fica em Ajustes > Biblioteca. O cabeçalho mostra "Gravações", o número e o tamanho total.

1. Abra a Biblioteca.
   - [ ] As gravações aparecem agrupadas em Hoje, Esta semana e Antes, com duração e palavras ou "Não transcrita".
   - [ ] O número e o tamanho total do cabeçalho batem com as gravações (o total vem da biblioteca inteira, não só das linhas na tela).
2. Busca:
   - [ ] Digite uma palavra que você falou numa gravação. A lista mostra a gravação que tem essa palavra.
   - [ ] Uma palavra que não existe mostra "Nenhuma transcrição tem “...”."
3. No menu de ações de uma linha (`⋯`):
   - [ ] **Abrir transcrição** abre a tela Pronto daquela gravação. Dali, exporte em VTT com **Salvar**: o `.vtt` aparece na pasta da gravação.
   - [ ] **Copiar transcrição** mostra "N palavras copiadas", e o texto colado é o da gravação.
   - [ ] **Abrir vídeo** e **Mostrar na pasta** funcionam.
   - [ ] **Transcrever de novo** pede o idioma primeiro e depois mostra "Transcrevendo de novo…".
   - [ ] **Mover para a Lixeira** tira a gravação da lista, e a pasta dela vai para a Lixeira do Windows (dá para restaurar de lá).
4. Arquivo sumido:
   - [ ] Feche o KEYREC, mova o vídeo de uma gravação para outra pasta e abra o KEYREC. A linha mostra "Arquivo sumiu" e abrir o vídeo dá uma mensagem de erro, sem travar o app.
5. Menu `⋯` da pílula, durante uma gravação (DESIGN_SPEC §4.4, Jornadas 10 e 11):
   - [ ] O `⋯` abre o menu, só com palavras: Silenciar mic (Ctrl+Shift+U), Silenciar sistema, Adicionar marcador (Ctrl+Shift+M), Manter controles abertos e Descartar….
   - [ ] **Silenciar mic** corta a voz no vídeo a partir dali; o ícone do microfone da pílula fica riscado. Reative. **Ctrl+Shift+U** faz o mesmo com outro app em foco.
   - [ ] **Adicionar marcador** mostra "Marcador adicionado em {tempo}".
   - [ ] **Manter controles abertos** alarga a pílula para 392×48 com os botões de silenciar e marcador à vista; "Recolher controles" volta a 280×48.
   - [ ] **Descartar…** mostra abaixo da pílula "Descartar esta gravação?" com "Continuar gravando" e a tecla **DESCARTAR**, que precisa ser segurada. Esc mantém a gravação. Segurando até o fim, aparece "Gravação descartada" / "Nada foi salvo." e nenhuma pasta nova fica em `Vídeos\KEYREC`.

## 10. Troca de idioma (3 min)

1. Em Ajustes > Geral > **Idioma do app**, escolha English.
   - [ ] O pop-up muda para inglês na hora, sem reiniciar (por exemplo, "Settings", "Start recording").
   - [ ] O menu da bandeja (clique direito) também fica em inglês ("Start recording", "Quit KEYREC") (I18N-01, TR-05).
   - [ ] Nenhum texto aparece como chave crua, do tipo `settings.title` ou `capture.idle.start`.
   - [ ] Nenhum texto aparece cortado com "…", exceto nomes de dispositivo e caminhos de pasta (regra do DESIGN_SPEC §4.3).
2. Percorra Idle, Fontes, Ajustes e a tela Pronto de uma gravação em inglês.
   - [ ] Datas e durações seguem o formato do inglês.
3. Volte para Português (Brasil). Depois teste a opção que segue o idioma do sistema.
   - [ ] Com o Windows em português, o app fica em português.

## 11. Encerramento

- [ ] **Sair do KEYREC** pela bandeja fecha o app e tira o ícone da bandeja. Nenhum processo `KEYREC`, `ffmpeg` ou `whisper-cli` fica no Gerenciador de Tarefas.
- [ ] Copie a pasta `%APPDATA%\KEYREC\logs` e anexe ao relatório se algo falhou.

Resultado geral (marque um):

- [ ] Tudo passou.
- [ ] Passou com lacunas conhecidas (liste os passos).
- [ ] Falhou (liste os passos e anexe os logs).

Uma falha na seção 3 (gravar, transcrever, abrir o vídeo) ou na seção 8 (recuperação) bloqueia a Release.
