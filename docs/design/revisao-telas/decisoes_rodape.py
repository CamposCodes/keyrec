"""Fontes (Sources): o rodapé com REC e DONE. Decidido pelo Gabriel em 2026-12-09 (section() mostra o resultado).

Decisão: o respiro da opção C (16 px acima do rodapé, janela 360×428) e uma tecla só, DONE, nos dois estados; com a
área guardada não há REC em Fontes (DONE volta ao Idle com a área, e o REC do Idle grava). Aplicada na spec 4.2, em
MARCA 8, em screens.py, no protótipo e no app. section_escolha() é a comparação mostrada antes da decisão: depende da
marcação antiga de screens.sources() (420 px, REC e DONE) e não roda mais.

As três opções, como foram mostradas (só para a página de revisão design-atual.html). Cada opção sai
do próprio screens.sources() e só o rodapé (e a altura da janela) é trocado por texto, para o resto ficar idêntico à
tela real. As faixas magenta são guias de medida desenhadas sobre a tela; não fazem parte do design.

Medidas da tela de hoje (Chrome headless, 360×420, as mesmas nos dois temas):
- teclas `act` 88×36; rodapé de 368 a 404; 16 px até a borda de baixo e 16 até a direita (as caixas);
- a sombra da tecla (drop-shadow 0 3px 3px) vai até ~411: sobra ~9 px visíveis embaixo; o anel de foco (2 px a 3 px
  da tecla) termina em 409 e 349, dentro da janela;
- dos nomes dos dispositivos (fim em 360) ao rodapé: 8 px, o mesmo vão de dentro de um grupo (rótulo e grade);
- com a área guardada: legenda 16 a 152 (inglês e pt-BR têm a mesma largura, 136 px), REC 160 a 248, DONE 256 a 344,
  8 px entre eles; o REC não se alinha com nada acima (WINDOW vai de 136 a 224).
"""

import screens as S

FOOT = '<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:auto">'
DONE = '<button class="kc act" tabindex="-1"><span>DONE</span></button>'
REC = '<button class="kc red act" tabindex="-1"><span>REC</span></button>'
NOTE = '<p style="margin:0;flex:1;min-width:0;font-size:11px;line-height:14px;color:var(--text-secondary)">REC records this area.</p>'
# Done como texto (opção C): o link de texto do sistema (Back, Change area), com 28 px de alvo e 8 px de folga até o REC
DONE_TEXT = ('<span style="display:inline-flex;align-items:center;box-sizing:border-box;min-height:28px;padding:0 4px;margin-right:4px;'
             'font-size:12px;line-height:16px;font-weight:500;color:var(--text-secondary);text-decoration:underline;'
             'text-decoration-color:color-mix(in srgb,currentColor 45%,transparent);text-underline-offset:2px">Done</span>')

H0 = 420              # a janela antes da decisão
H1 = H0 + 8           # 428: os 8 px a mais acima do rodapé (a grade não tem folga: em 420 ela cabe uma fileira exata)


def _frame(h, height, foot_css):
    assert h.count(FOOT) == 1 and h.count(f'height:{H0}px;gap:8px') == 1, 'o rodapé de screens.sources() mudou'
    h = h.replace(f'height:{H0}px;gap:8px', f'height:{height}px;gap:8px', 1)
    return h.replace(FOOT, f'<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;{foot_css}">', 1)


def _guides(h, height, above):
    """Faixas de medida sobre a tela: o vão acima do rodapé, a margem de baixo e as laterais."""
    foot_top = height - 16 - 36
    band = 'position:absolute;pointer-events:none;background:rgba(236,0,140,.16);z-index:6'
    tag = ('position:absolute;pointer-events:none;z-index:7;font:500 9px/11px var(--font-mono);color:#fff;'
           'background:#C8007A;border-radius:3px;padding:0 3px')
    g = (f'<i style="{band};left:16px;right:16px;top:{foot_top - above}px;height:{above}px"></i>'
         f'<i style="{tag};left:4px;top:{foot_top - above + above / 2 - 5.5:.1f}px">{above}</i>'
         f'<i style="{band};left:16px;right:16px;top:{height - 16}px;height:16px"></i>'
         f'<i style="{tag};left:4px;top:{height - 13.5:.1f}px">16</i>'
         f'<i style="{band};left:0;width:16px;top:{foot_top}px;height:36px"></i>'
         f'<i style="{band};right:0;width:16px;top:{foot_top}px;height:36px"></i>')
    i = h.rindex('</div>')
    return h[:i] + g + h[i:]


def today(region):
    h = S.sources(mode='region', region_kept=True) if region else S.sources()
    return _guides(h, H0, 8)


def option(letter, region):
    h = S.sources(mode='region', region_kept=True) if region else S.sources()
    h = _frame(h, H1, 'margin-top:8px')   # 8 do vão da janela + 8 = 16, o vão entre seções (spec 2.5)
    if region and letter == 'B':
        h = h.replace(REC + DONE, DONE + REC, 1)
    if region and letter == 'C':
        h = h.replace(REC + DONE, DONE_TEXT + REC, 1)
    return _guides(h, H1, 16)


def _col(label, html, meas):
    return (f'<div class="dec-col"><p class="dec-tag">{label}</p>'
            f'<figure class="fx-shot"><div class="fx-ui" inert role="img" aria-label="{label}">{html}</div></figure>'
            f'<p class="dec-meas">{meas}</p></div>')


def _row(tag, title, why, normal, region, rec=False):
    badge = '<span class="dec-rec">recomendada</span>' if rec else ''
    t = f'<b>{tag}</b> ' if tag else ''
    return (f'<section class="dec-q{" is-rec" if rec else ""}"><h3>{t}{title}{badge}</h3><p class="dec-why">{why}</p>'
            f'<div class="dec-row">{_col("Só DONE", *normal)}{_col("Área guardada: legenda, REC, DONE", *region)}</div></section>')


def section_escolha():
    """A comparação de 2026-12-09, antes da decisão. Não roda mais com o screens.py atual."""
    m_today_n = 'Janela 360×420 · canais → DONE <b>8</b> · embaixo <b>16</b> (sombra até ~9) · direita <b>16</b>'
    m_today_r = ('Canais → rodapé <b>8</b> · REC 160–248, não alinha com nada · DONE 256–344 na ponta · REC↔DONE <b>8</b> · '
                 'legenda→REC <b>8</b>')
    m_common_n = 'Janela 360×<b>428</b> · canais → DONE <b>16</b> · embaixo <b>16</b> · direita <b>16</b> · DONE 256–344 (sob REGION)'
    rows = [
        _row('', 'Hoje', 'Na caixa o rodapé já tem 16 px embaixo e 16 nas laterais. O que falta é o respiro de cima: '
             '8 px dos nomes dos dispositivos até as teclas, o mesmo vão de dentro de um grupo, então o rodapé parece '
             'pendurado no canal SYSTEM. E com a área guardada a tecla vermelha, a ação para a qual esse estado existe, '
             'fica no meio, enquanto a ponta direita (a da ação primária, spec 3.1 e MARCA 8) é do DONE.',
             (today(False), m_today_n), (today(True), m_today_r)),
        _row('A', 'Só o respiro', 'Mesma ordem de hoje. O rodapé ganha o vão de seção (16 px) acima e a janela cresce '
             '8 px, para 360×428: a grade não tem folga (em 420 cabe exatamente uma fileira), então os 8 px não podem '
             'sair dela. Resolve o espaço; mantém o DONE na ponta e o REC no meio.',
             (option('A', False), m_common_n),
             (option('A', True), 'Canais → rodapé <b>16</b> · legenda 16–152 · REC 160–248 · DONE 256–344 · REC↔DONE <b>8</b> · embaixo <b>16</b>')),
        _row('B', 'Respiro e REC na ponta', 'O mesmo respiro de A (16 px acima, 360×428) e, com a área guardada, REC e DONE '
             'trocam de lugar: REC vai para a ponta direita, sob REGION, onde fica a ação primária de todo rodapé e onde '
             'o REC está no Idle, a tela de onde se vem e para onde se volta. DONE, a ação de voltar, fica antes dele, '
             'como a alternativa neutra que vem primeiro nas decisões (spec 1.6.1). Sem área guardada, nada muda: DONE '
             'é a única ação e fica na ponta.',
             (option('B', False), m_common_n),
             (option('B', True), 'Canais → rodapé <b>16</b> · legenda 16–152 · DONE 160–248 · REC <b>256–344</b> (sob REGION) · '
              'DONE↔REC <b>8</b> · embaixo <b>16</b>'), rec=True),
        _row('C', 'Respiro e uma tecla só', 'O respiro de A e, com a área guardada, DONE vira texto (como a alternativa nos '
             'alertas, spec 3.7) e o REC fica sozinho na ponta. A tela volta a ter 4 teclas, como pede a spec 1. O custo: '
             'DONE muda de forma entre os dois estados, e a legenda e o “Done” ficam dois textos cinza lado a lado.',
             (option('C', False), m_common_n),
             (option('C', True), 'Canais → rodapé <b>16</b> · legenda 16–152 · “Done” texto, alvo 28 px · REC <b>256–344</b> · '
              'Done→REC <b>8</b> · embaixo <b>16</b>')),
    ]
    head = ('<header class="fx-head"><h2>Fontes: rodapé com REC e DONE — escolha</h2>'
            '<p><b>Diagnóstico.</b> Embaixo e nas laterais as teclas já têm 16 px até a borda (a sombra da tecla ocupa ~7 '
            'deles, sobra ~9 visíveis; o anel de foco fica 11 px dentro da janela). Os dois problemas são outros: (1) '
            'dos nomes dos dispositivos ao rodapé há só 8 px, o vão de dentro de um grupo, contra 16 entre seções (spec 2.5) '
            'e 24 sobre o CONTINUE das Permissões (4.9); (2) com a área guardada, o REC vermelho fica no meio (160–248, '
            'sem alinhar com nada) e o DONE neutro na ponta direita, o lugar da ação primária (spec 3.1, MARCA 8). '
            'A legenda em pt-BR (“REC grava esta área.”) tem a mesma largura da inglesa: cabe nas três opções.</p>'
            '<p class="dec-pick"><b>Recomendação: B.</b> O respiro de 16 px separa o rodapé dos canais, e a tecla vermelha '
            'fica onde o REC sempre está: na ponta direita, como no Idle. É a menor mudança que cumpre as duas regras do '
            'sistema. As faixas magenta são guias de medida, não fazem parte do design.</p></header>')
    return f'<div class="card dec" id="decisoes-rodape"><div class="fx" lang="pt-BR">{head}{"".join(rows)}</div></div>'


def section():
    """Decidido em 2026-12-09: o resultado nos dois estados, com as guias de medida."""
    h = S.SRC_H   # 428
    normal = _guides(S.sources(), h, 16)
    region = _guides(S.sources(mode='region', region_kept=True), h, 16)
    m_n = 'Janela 360×<b>428</b> · canais → DONE <b>16</b> · embaixo <b>16</b> · direita <b>16</b> · DONE 256–344 (sob REGION)'
    m_r = ('Canais → rodapé <b>16</b> · legenda à esquerda, uma linha (en e pt-BR) · só DONE 256–344 · embaixo <b>16</b> · '
           'sem REC: grava pelo Idle')
    row = (f'<section class="dec-q"><h3>Como ficou</h3><p class="dec-why">O respiro da opção C e uma tecla só. DONE é a mesma '
           'tecla neutra nos dois estados, na ponta direita. Com a área guardada, DONE volta ao Idle com ela (a linha da fonte '
           'mostra a área) e a gravação começa pelo REC do Idle, como em toda fonte. Fontes volta a ter 4 teclas (spec 1).</p>'
           f'<div class="dec-row">{_col("Só DONE", normal, m_n)}{_col("Área guardada: legenda e DONE", region, m_r)}</div></section>')
    head = ('<header class="fx-head"><span class="kr-label">Decisões</span><h2>Fontes: rodapé — decidido em 2026-12-09</h2>'
            '<p><b>Escolha do Gabriel:</b> 16 px entre os canais e o rodapé (o vão de seção, spec 2.5), 16 embaixo e à direita, '
            'janela 360×428 (grade, cabeçalho, modo e canais no mesmo lugar); só DONE nos dois estados, sem REC em Fontes. '
            'Legenda: “Area kept for your next recording.” / “Área guardada para a próxima gravação.”. Aplicado na spec 4.2, em MARCA 8, '
            'na Jornada 07, no protótipo e no app. As faixas magenta são guias de medida, não fazem parte do design.</p></header>')
    return f'<div class="card dec" id="decisoes-rodape"><div class="fx" lang="pt-BR">{head}{row}</div></div>'


CSS = r'''
.dec .dec-meas{font:400 11px/16px "DM Mono",ui-monospace,monospace;margin:10px 0 0;opacity:.82;text-align:center;text-wrap:balance}
.dec .dec-meas b{font-weight:500;opacity:1}
.dec .dec-pick{margin-top:10px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,#2F6BFF 9%,transparent);max-width:none}
.dec .dec-rec{display:inline-block;margin-left:8px;padding:1px 7px;border-radius:999px;background:#2F6BFF;color:#fff;font:600 10px/16px Sora,sans-serif;letter-spacing:.04em;vertical-align:2px}
.dec .dec-q.is-rec{padding:14px 14px 18px;margin-left:-14px;margin-right:-14px;border-radius:14px;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,#2F6BFF 55%,transparent)}
.dec .dec-col .fx-shot{align-items:center}
'''
