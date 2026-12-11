# Abertura KEYREC (Motion)

## Abertura vigente: a batida na fileira do Idle (2026-12-09)

Decisão do Gabriel, 2026-12-09: "Essa abertura final desenvolvida, eu quero que ela seja a abertura inicial do programa. E eu vou ficar com ela. Pode remover as demais e atualizar o design."

**Fonte:** `abertura-idle.html`, uma página autocontida (HTML, CSS e JS) com as funções puras da cena (`KR_ABERTURA.boot` e `KR_ABERTURA.load`), o palco ×6 e o tamanho real. Use `#t=0.3` na URL para parar num instante. Os sprites vêm de `../../keycaps/` (white e red). As regras ficam em `docs/design/MARCA.md` §6 e em `docs/design/DESIGN_SPEC.md` §2.8 e §4.1. A revisão que levou a ela está em `revisao-telas/propostas_abertura3.py` (`final()`).

**Onde:** no cabeçalho do Idle, na fileira do wordmark compacto (teclas de 20 px, vão de 3 px), a cada inicialização do app. Não há tela cheia.

| Tempo  | O que acontece                                                                                                                                                                                                                         |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0,00 s | O Idle abre com o c branco (face neutra). Uma batida corre a fileira: k e y r e avançam 2,5 px e voltam, 45 ms uma depois da outra (empurrão de 50 ms em ease-out cúbico, volta em mola de 260 ms com bounce 0,15, squash de 50 ms). |
| 0,23 s | O c recebe a batida: anda 4 px (60 ms, mola de 300 ms, bounce 0,20) e afunda 2 px, o press da `.kc` (60 ms em `cubic-bezier(.23,1,.32,1)`, volta em mola de 260 ms, bounce 0,20).                                                    |
| 0,29 s | No fundo do press, o sprite troca de white para red num corte, sob um blur de até 0,7 px (±30 ms).                                                                                                                                    |
| 0,46 s | O c acende: `.kc.red.lit`, em 120 ms.                                                                                                                                                                                                  |
| 0,58 s | Entra o `kr-breathe` de 1,6 s, sem fim: o mesmo piscar da pílula gravando (`bundle.css` linhas 179 a 183, `prototype/index.html` linhas 908 a 910).                                                                                    |

- **Movimento reduzido:** a fileira fica parada e o c vermelho fica aceso fixo, sem pulso, como na pílula.
- **Carregando** (download e aquecimento do Whisper, no cabeçalho do Primeiro modelo e do Transcrevendo): o loop derivado. A cada 1,4 s, cada tecla avança 2 px e volta, 80 ms depois da anterior; o c só absorve 1,5 px. O c fica vermelho liso e nunca acende, porque carregar não pode parecer gravar. Com movimento reduzido, as teclas não andam; só a opacidade das brancas desce em onda.
- **Ressalva:** o c vermelho piscando é o sinal de "gravando" (MARCA §2). Usá-lo na abertura foi escolha do Gabriel.

## Histórico: o filme "Teclado aceso" (substituído em 2026-12-09)

O filme de marca abaixo deixou de ser a abertura em 2026-12-09, quando a batida na fileira do Idle o substituiu. Os arquivos ficam aqui como referência e não tocam mais na página de revisão. O filme publicado em https://claude.ai/artifact/KkukaKAxrK3nrrFyFxQyHo não existe mais, então esta pasta é a única cópia. O player que o tocava é `revisao-telas/abertura_fluxo.py`, que fica no disco.

**Roteiro, "Teclado aceso", 5 s, 1920×1080 a 60 fps:**

1. A fileira k e y r e c já está no fundo Night Board, com as teclas apagadas.
2. As teclas acendem em onda, da esquerda para a direita, a partir de 0,25 s, com 0,28 s entre uma e outra.
3. O c vermelho é clicado entre 2,30 e 2,50 s: desce 9 px, segura um instante e volta com uma mola amortecida.
4. Quando o c volta, a 2,52 s, o LED acende **no próprio c**. Ele sobe rápido e depois respira.
5. Não há brilho de fundo nem anel.

**Arquivos:** os documentos do filme, exportados como JSON com o campo `text`:

- `modules/scene-teclas.js`: a cena;
- `modules/score.js`: o som;
- `modules/shared.js`: as teclas;
- `modules/base.css`: o estilo;
- `modules/scenes.json`: palco, paleta e fontes;
- `film/`: os metadados.

As imagens das teclas são os sprites `docs/design/keycaps/` (white e red, 192 px).

**Para republicar:** grave cada JSON de volta no documento de mesmo nome da coleção `modules` do artefato, com a ferramenta ArtifactData usando `file_path`. Se o filme mudar no artefato, exporte de novo para cá.
