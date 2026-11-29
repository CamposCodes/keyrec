# Fluxos

Mapa de fluxo do KEYREC, tela a tela: onde clicar, qual tela abre e para onde se volta. Os cartões ficam em **Components**, no grupo **Fluxos**, com telas montadas com as mesmas classes do design system, nos tamanhos da DESIGN_SPEC. Os textos das telas seguem em inglês, como no app; as anotações estão em português.

Fontes: `docs/design/DESIGN_SPEC.md` v1.2 (vence quando houver divergência), protótipo `docs/design/prototype/index.html` (modo Live) e `docs/plan/`.

## Os cartões

| Processo | Cartão | Cobre |
|---|---|---|
| Visão geral | Fluxo0Mapa | como as telas e os processos se ligam, atalhos |
| 1. Abrir o app | Fluxo1Abrir | bandeja, atalho, qual tela abre, pontos de clique do Idle |
| 2. Primeira execução | Fluxo2PrimeiraVez | permissões no macOS; Windows e Linux |
| 3. Configuração | Fluxo3Configurar e Fluxo3Opcoes | modelo, idioma, atalhos, saída, opções gerais |
| 4. Fonte de captura | Fluxo4Fontes | tela, janela, região, microfone, áudio do sistema |
| 5. Gravação | Fluxo5Gravar | contagem, pílula, pausa, mudo, marcador, descartar, parar |
| 6. Transcrição e conclusão | Fluxo6Transcrever | progresso, busca, exportar, copiar, abrir, nova gravação |
| 7. Erros e exceções | Fluxo7Erros | o que está desenhado e o que só existe nos planos |

Como ler: anel vermelho com selo é o clique (o número é o passo; a letra é uma opção na mesma tela); seta é a transição; etiqueta com a seta de retorno é uma volta; caixa tracejada é **não desenhado**.

## Não desenhado

Nada disto tem tela na spec ou no protótipo. Precisa de desenho ou de decisão antes de ser implementado.

- Instalação e a primeira abertura fora do app.
- Menu do ícone na bandeja (os itens estão definidos, o visual não), a tela aberta por “Open last transcript” e o ícone de “transcrevendo”.
- Escolha do modelo na primeira execução (Windows e Linux) e o caminho Wayland (portal e recorte em imagem parada).
- Listas abertas: idioma, formato, qualidade e dispositivo de microfone. Tema e contagem agora são knobs (valores à vista).
- Seletor de pasta (é o do sistema) e troca do atalho de mostrar/esconder.
- Alças para redimensionar a região.
- Indicação de uma única fonte muda na pílula; confirmação ao descartar.
- O que o “Show” do aviso de exportação abre; o player ao clicar num trecho.
- Explicação ao lado do áudio do sistema indisponível.
- Abas de Settings, Biblioteca, Sobre/atualizações e idioma da interface (plano 04).
- Erros dos planos (disco, codificador, ffmpeg, microfone removido ou sem sinal, suspensão, recuperação após queda, falha de transcrição, idioma incerto, download de modelo): tabela no Fluxo7Erros.

## Divergências entre as fontes

| Assunto | Uma fonte | Outra fonte | No mapa |
|---|---|---|---|
| Clique em REC | spec e protótipo: vai direto à contagem | plano 04: abre a escolha de fonte (salvo “lembrar fonte”) | spec |
| CANCEL na transcrição | protótipo: volta ao Idle | plano 04: Concluído sem transcrição | protótipo (a spec não diz) |
| Depois do relaunch | protótipo: Permissões com CONTINUE ativo | plano 04: sem pendência, iria ao Idle | protótipo |
| ALLOW do microfone | spec: abre os Ajustes do Sistema | planos 01 e 02: pedido nativo do macOS | spec |
| Primeira vez no Windows/Linux | spec: escolha do modelo | plano 04: checklist por sistema | spec |
| Some com clique fora | spec: todo painel menos Settings, Transcrevendo e Concluído | backlog: Permissões também não some | spec |
| Menu do ícone | spec: Start/Stop, Pause, Open last transcript, Settings, Quit | plano 04: inclui recentes, pasta, atualizações, idioma | spec |
| Atalhos | spec: Marker ⌘⇧M, Esc local | plano 04: sem Marker, com Cancel por atalho | spec |
| Settings | spec: tela única que rola | plano 04: abas e Biblioteca | spec |
| Formato de saída | spec: seletor MP4 | plano 02: WebM por padrão, “Export MP4” à parte | spec |
| Contagem | spec v1.4: knob off · 3 · 5 · 10 s, em 3 s | plano 04: 0 a 10 s | spec (valores do plano 02) |
| Concluído | spec: sem apagar nem recolher sozinho | plano 04: apagar e recolher depois de N s | spec |
| Opção de pop-up no vídeo | spec 4.3: “Show pop-up in recording” | spec 4.8: “Hide pop-up in capture” | nome de 4.8 |

## Hardware (decisão de 2026-11-28)

Knob de crista e chave de pino serrilhado entraram nas telas: 01 Idle em linhas compactas (pinos pequenos, 360×236), 02 Sources com teclas e dois canais, 08 Settings com pinos e os knobs de Countdown e Theme, 07 Concluído com o knob de formato antes de SAVE, COPY e NEW REC. 03 Contagem não muda. Os cartões de fluxo e de componentes já mostram isso (componentes Knob e PinSwitch; Toggle saiu).

## Cartões antigos que diferem da spec

No mapa vale a spec:

- **ScreenSettings**: faltam Format, Quality e, no download, o percentual e o ✕.
- **ScreenPermissions**: mostra RELAUNCH e CONTINUE juntos; a spec diz “Relaunch KEYREC” e o protótipo troca um pelo outro.
- **ScreenProcessing**: traz a frase sob a marca; na spec 4.6 e no protótipo há só as teclas.
- **Toast** de exportação: tom info; a spec pede aviso de sucesso com “Show”.
- Alturas: ScreenProcessing e ScreenPermissions não fixam os tamanhos da seção 4.
- Ícones: o protótipo usa engrenagem e ícones nas teclas de captura e no menu; o design system não. O mapa segue o design system.
