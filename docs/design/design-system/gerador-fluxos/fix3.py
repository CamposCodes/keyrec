"""One-off: wording corrections after checking every sentence against the sources."""
import pathlib

p = pathlib.Path(__file__).resolve().parent / 'flows.py'
s = p.read_text(encoding='utf-8')
pairs = [
    # flow 1: there are more than four click targets on Idle
    ("b += step('3', 'A partir do Idle', ['Os quatro pontos de clique da tela inicial.'],",
     "b += step('3', 'A partir do Idle', ['Onde clicar na tela inicial. Os interruptores MIC e SYS também funcionam aqui.'],"),
    # flow 2
    ("""              '09 · Permissões · falta reabrir',
              alt='A ordem é livre: dá para reabrir antes de liberar o microfone. Nesse caso CONTINUE segue desativado.')""",
     """              '09 · Permissões · falta reabrir',
              alt='A ordem é livre: dá para reabrir antes de liberar o microfone; nesse caso CONTINUE segue desativado. '
                  'Pelo plano 04, com tudo liberado o app poderia abrir direto no Idle; o protótipo volta a esta tela.')"""),
    ("'A lista reduzida, com “base” recomendado, e o botão para confirmar.', 'DESIGN_SPEC §4.9'),",
     "'A lista reduzida, com “base” recomendado, e como se confirma a escolha.', 'DESIGN_SPEC §4.9'),"),
    # flow 4
    ("alt='Divergência: o plano 04 faz o REC abrir a escolha de fonte. A spec e o protótipo gravam direto o que está no resumo.')",
     "alt='Divergência: no plano 04 o REC abre a escolha de fonte (salvo com “lembrar fonte”). A spec e o protótipo gravam direto o que está no resumo.')"),
    # flow 5
    ("alt='Nos últimos 200 ms o pop-up some, para não aparecer no vídeo. A duração se ajusta em Settings › Countdown.')",
     "alt='Nos últimos 200 ms o pop-up some, para não aparecer no vídeo (a menos que “Hide pop-up in capture” esteja desligado). '\n                  'A duração se ajusta em Settings › Countdown.')"),
    # flow 6
    ("export = step('C', 'Exportar', ['Salva direto na pasta de saída e mostra o aviso. <b>Show</b> abre a pasta (janela do sistema).'],\n                  toast('success', 'Saved as SRT', 'meeting-2026-11-27.srt', 'Show'), 'Aviso (some em 4 s)')",
     "export = step('C', 'Exportar', ['Salva direto na pasta de saída e mostra o aviso, com um atalho <b>Show</b>.'],\n                  toast('success', 'Saved as SRT', 'meeting-2026-11-27.srt', 'Show'), 'Aviso (some em 4 s)',\n                  alt='O que o Show abre não está definido.')"),
    ("['O vídeo e a pasta abrem fora do app. Os avisos ao lado aparecem só no protótipo; a spec não os pede.'],",
     "['O vídeo e a pasta abrem no programa do sistema (plano 04 §4.3). Os avisos ao lado aparecem só no protótipo; a spec não os pede.'],"),
    # flow 7
    ("alt='Na próxima abertura o app volta a 09 Permissões (Fluxo 2). O diálogo com link direto do plano 02 não está desenhado.')",
     "alt='No macOS, na próxima abertura o app volta a 09 Permissões (Fluxo 2). O diálogo com link direto do plano 02 não está desenhado.')"),
    ("('Pouco espaço antes de gravar', 'Avisa abaixo de 2 GB (ou cerca de 10 min); bloqueia abaixo de 500 MB.', '02 §8'),",
     "('Pouco espaço antes de gravar', 'Avisa abaixo de 2 GB ou de uns 10 min de gravação (o que for maior); bloqueia abaixo de 500 MB.', '02 §8'),"),
    ("('Microfone removido gravando', 'Continua gravando e mostra um aviso.', '02 §4'),",
     "('Disco lento demais', 'Avisa; se a fila de gravação passar de 256 MB, pausa sozinho.', '02 §5'),\n        ('Microfone removido gravando', 'Continua gravando e mostra um aviso.', '02 §4'),\n        ('Microfone sem sinal', 'Dica de “sem sinal” depois de 5 s quase em silêncio.', '02 §7'),"),
    ("('Idioma detectado com pouca certeza', 'Faixa “Detected PT (42%). Re-run as…”.', '03 §3.2'),",
     "('Idioma detectado com menos de 50%', 'Faixa que não bloqueia: “Detected PT (42%). Re-run as…”.', '03 §3.2'),"),
    ("('Download sem espaço ou arquivo corrompido', 'Apaga o arquivo e mostra um erro.', '03 §4'),",
     "('Sem espaço para baixar um modelo', 'Confere antes de começar (tamanho do modelo mais 10%).', '03 §4'),\n        ('Modelo baixado corrompido', 'Apaga o arquivo e mostra um erro.', '03 §4'),"),
]
for a, b in pairs:
    assert s.count(a) == 1, (a[:90], s.count(a))
    s = s.replace(a, b)
p.write_text(s, encoding='utf-8', newline='\n')
print('ok')
