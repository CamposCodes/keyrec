# Abertura KEYREC (Motion)

A cópia local do filme de abertura, que é a fonte. O filme publicado em https://claude.ai/artifact/KkukaKAxrK3nrrFyFxQyHo é só uma cópia, e o roteiro está em `docs/design/MARCA.md` §6.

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
