"""One-off: split flow 1 into "abrir" and "primeira execução", then renumber cross-references."""
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
p = HERE / 'flows.py'
s = p.read_text(encoding='utf-8')

start = s.index("# ====================================================================== 1. abrir")
end = s.index("# ====================================================================== 2. configurar")
new_open = (HERE / 'new_open.txt').read_text(encoding='utf-8')
s = s[:start] + new_open + s[end:]

rep = [
    ("# ====================================================================== 2. configurar", "# ====================================================================== 3. configurar"),
    ("b = head('Fluxo 2 · Configuração'", "b = head('Fluxo 3 · Configuração'"),
    ("# ====================================================================== 3. fontes", "# ====================================================================== 4. fontes"),
    ("b = head('Fluxo 3 · Fonte de captura'", "b = head('Fluxo 4 · Fonte de captura'"),
    ("['O resumo mostra a escolha. A gravação continua no Fluxo 4.']", "['O resumo mostra a escolha. A gravação continua no Fluxo 5.']"),
    ("# ====================================================================== 4. gravar", "# ====================================================================== 5. gravar"),
    ("b = head('Fluxo 4 · Gravação'", "b = head('Fluxo 5 · Gravação'"),
    ("('Termina:', '06 Transcrevendo (Fluxo 5)')", "('Termina:', '06 Transcrevendo (Fluxo 6)')"),
    ("(para trocar, Fluxo 3)", "(para trocar, Fluxo 4)"),
    ("['A transcrição começa sozinha. Continue no <b>Fluxo 5</b>.']", "['A transcrição começa sozinha. Continue no <b>Fluxo 6</b>.']"),
    ("# ====================================================================== 5. transcrever", "# ====================================================================== 6. transcrever"),
    ("b = head('Fluxo 5 · Transcrição e conclusão'", "b = head('Fluxo 6 · Transcrição e conclusão'"),
    ("[('Começa:', '■ parar (Fluxo 4)'), ('Termina:', 'NEW REC ou pop-up escondido')]",
     "[('Começa:', '■ parar (Fluxo 5)'), ('Termina:', 'NEW REC ou pop-up escondido')]"),
    ("o Back volta para cá (Fluxo 2).", "o Back volta para cá (Fluxo 3)."),
    ("['Recomece pelo Fluxo 4.']", "['Recomece pelo Fluxo 5.']"),
    ("# ====================================================================== 6. erros", "# ====================================================================== 7. erros"),
    ("b = head('Fluxo 6 · Erros e exceções'", "b = head('Fluxo 7 · Erros e exceções'"),
    ("alt='Na próxima abertura o app volta a 09 Permissões (Fluxo 1).", "alt='Na próxima abertura o app volta a 09 Permissões (Fluxo 2)."),
]
for a, b in rep:
    assert s.count(a) == 1, (a, s.count(a))
    s = s.replace(a, b)
p.write_text(s, encoding='utf-8', newline='\n')

m = HERE / 'mapa.py'
t = m.read_text(encoding='utf-8')
i0 = t.index("    index = [")
i1 = t.index("    rows = ''.join", i0)
new_index = """    index = [
        ('Fluxo 1', 'Abrir o app', 'bandeja, atalho, qual tela abre, mostrar e esconder'),
        ('Fluxo 2', 'Primeira execução', 'permissões no macOS; Windows e Linux'),
        ('Fluxo 3', 'Configuração', 'modelo, idioma, atalhos, saída, opções gerais'),
        ('Fluxo 4', 'Fonte de captura', 'tela, janela, região, microfone, áudio do sistema'),
        ('Fluxo 5', 'Gravação', 'contagem, pílula, pausa, marcador, mudo, descartar, parar'),
        ('Fluxo 6', 'Transcrição e conclusão', 'progresso, busca, exportar, copiar, abrir, nova gravação'),
        ('Fluxo 7', 'Erros e exceções', 'o que está desenhado e a lista do que não está'),
    ]
"""
t = t[:i0] + new_index + t[i1:]
for a, b in [("Visão geral dos seis processos.", "Visão geral dos sete processos."),
             ("os cartões Fluxo 1 a 6 mostram", "os cartões Fluxo 1 a 7 mostram"),
             ("<h3>Os seis fluxos</h3>", "<h3>Os sete fluxos</h3>")]:
    assert t.count(a) == 1, (a, t.count(a))
    t = t.replace(a, b)
m.write_text(t, encoding='utf-8', newline='\n')

b_ = HERE / 'build.py'
u = b_.read_text(encoding='utf-8')
a0 = u.index("CARDS = {")
a1 = u.index("def attrs(")
u = u[:a0] + (HERE / 'new_cards.txt').read_text(encoding='utf-8') + u[a1:]
old_imp = "from flows import flow_abrir, flow_configurar, flow_erros, flow_fontes, flow_gravar, flow_transcrever"
assert old_imp in u
u = u.replace(old_imp, "from flows import (flow_abrir, flow_configurar, flow_erros, flow_fontes, flow_gravar, flow_primeira_vez,\n                   flow_transcrever)")
b_.write_text(u, encoding='utf-8', newline='\n')

k = HERE / 'kit.py'
v = k.read_text(encoding='utf-8')
for a, b in [(".fx-go>span{grid-column:1;grid-row:1;justify-self:end;text-align:right;",
              ".fx-go>span{grid-column:1;grid-row:1;justify-self:end;text-align:right;text-wrap:balance;"),
             (".fx-text p{margin-top:8px;color:var(--fx-ink2)}", ".fx-text p{margin-top:8px;color:var(--fx-ink2);text-wrap:pretty}"),
             (".fx-cap{align-self:center;", ".fx-cap{align-self:center;text-wrap:balance;")]:
    assert v.count(a) == 1, a
    v = v.replace(a, b)
k.write_text(v, encoding='utf-8', newline='\n')
print('ok')
