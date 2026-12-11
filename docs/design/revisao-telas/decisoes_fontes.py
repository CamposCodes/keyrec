"""Decisões em aberto em Fontes (Sources), lado a lado, para o Gabriel escolher (pedido de 2026-12-08).

Só para a página de revisão design-atual.html: nada aqui muda screens.py, a spec ou o app. As variantes saem do próprio
screens.sources() e são trocadas por texto, para ficarem idênticas às telas reais em tudo que não está em decisão.
"""

import screens as S
from kit import shot

MODE_START = '<div style="display:flex;flex-direction:column;gap:6px"><span class="kr-label" id="src-mode">'
THUMBS_START = '<div style="display:flex;flex-direction:column;gap:8px"><span class="kr-label">'
CH_START = '<div class="hw-ch"'
NOTE = '<p style="margin:0;flex:1;min-width:0;font-size:11px;line-height:14px;color:var(--text-secondary)">Area selected. REC records it.</p>'


def _blocks(h):
    t = h.index(THUMBS_START)
    m = h.index(MODE_START)
    c = h.index(CH_START)
    return t, m, c


def mode_first(h):
    """O modo antes das miniaturas (como o app e o protótipo estão hoje)."""
    t, m, c = _blocks(h)
    return h[:t] + h[m:c] + h[t:m] + h[c:]


def thumbs_h(h, px):
    # 20 px a mais nas miniaturas não cabem nos 400 da janela: ela cresce o mesmo tanto, para mostrar o custo real
    h = h.replace('width:148px;height:64px', f'width:148px;height:{px}px')
    return h.replace(f'height:{S.SRC_H}px', f'height:{S.SRC_H + px - 64}px', 1)


def thumbs_gap(h, css):
    t, m, _ = _blocks(h)
    block = h[t:m].replace('<div style="display:flex;gap:16px">', f'<div style="display:flex;{css}">', 1)
    return h[:t] + block + h[m:]


def _crop_tile(name, size, selected, w=148, ht=64, rect=(22, 20, 50, 56)):
    """Miniatura do monitor com a área recortada: fora dela um véu, dentro a borda branca do overlay (spec 4.2:
    1 px branco com linha externa preta de 0,5) e o tamanho num chip em DM Mono."""
    x, y, rw, rh = rect
    edge = 'outline:2px solid var(--focus);outline-offset:2px;' if selected else 'box-shadow:inset 0 0 0 1px var(--border-hairline);'
    wins = ('<i style="position:absolute;left:8%;top:14%;width:46%;height:52%;border-radius:2px;background:var(--border-hairline)"></i>'
            '<i style="position:absolute;left:40%;top:36%;width:50%;height:50%;border-radius:2px;background:var(--border-hairline)"></i>')
    crop = (f'<i style="position:absolute;left:{x}%;top:{y}%;width:{rw}%;height:{rh}%;box-sizing:border-box;'
            'border:1px solid #fff;box-shadow:0 0 0 .5px rgba(0,0,0,.7),0 0 0 999px rgba(0,0,0,.42)"></i>') if size else ''
    chip = (f'<span style="position:absolute;left:calc({x}% + 3px);top:calc({y}% + 3px);font:400 9px/12px var(--font-mono);'
            f'color:#fff;background:rgba(0,0,0,.62);border-radius:3px;padding:0 3px">{size}</span>') if size else ''
    box = (f'<div style="position:relative;width:{w}px;height:{ht}px;box-sizing:border-box;border-radius:6px;overflow:hidden;'
           f'background:var(--surface-sunken);{edge}">{wins}{crop}{chip}</div>')
    color = 'var(--text-primary);font-weight:500' if selected else 'var(--text-secondary)'
    return (f'<div style="display:flex;flex-direction:column;gap:6px">{box}'
            f'<span style="font-size:11px;line-height:14px;color:{color}">{name}</span></div>')


def region_in_tile(h):
    """Proposta 1: a área aparece na miniatura do monitor em que foi recortada; o outro monitor fica como está."""
    t, m, _ = _blocks(h)
    tiles = _crop_tile('Display 1 · area', '1280 × 720', True) + _crop_tile('Display 2', '', False)
    block = (f'{THUMBS_START}Region</span><div style="display:flex;gap:16px">{tiles}</div></div>')
    return h[:t] + block + h[m:].replace(NOTE, '<p style="margin:0;flex:1;min-width:0;font-size:11px;line-height:14px;color:var(--text-secondary)">REC records this area.</p>')


def region_large(h):
    """Proposta 2: um preview grande da área no lugar da grade, com o tamanho e "Change area" para refazer o recorte."""
    t, m, _ = _blocks(h)
    big = _crop_tile('', '1280 × 720', False, w=328, ht=88, rect=(24, 16, 46, 64))
    big = big.replace('<span style="font-size:11px;line-height:14px;color:var(--text-secondary)"></span>', '')
    link = ('<span style="font-size:12px;line-height:16px;font-weight:500;color:var(--text-secondary);'
            'text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 45%,transparent);text-underline-offset:2px">Change area</span>')
    label = (f'<div style="display:flex;align-items:baseline;justify-content:space-between"><span class="kr-label">Region · Display 1</span>{link}</div>')
    block = f'<div style="display:flex;flex-direction:column;gap:8px">{label}{big}</div>'
    return h[:t] + block + h[m:].replace(NOTE, '<p style="margin:0;flex:1;min-width:0;font-size:11px;line-height:14px;color:var(--text-secondary)">REC records this area.</p>')


def _pair(title, why, a, b):
    def col(tag, label, html, cap):
        return (f'<div class="dec-col"><p class="dec-tag"><b>{tag}</b> {label}</p>'
                f'{shot(html, cap)}</div>')
    return (f'<section class="dec-q"><h3>{title}</h3><p class="dec-why">{why}</p>'
            f'<div class="dec-row">{col(*a)}{col(*b)}</div></section>')


def section():
    """Decididas em 2026-12-08 (A, B, B e P1) e aplicadas na spec 4.2, nos cartões, no protótipo e no app. As funções
    de comparação acima dependem da marcação antiga de screens.sources() e não servem mais; fica o resultado."""
    head = ('<header class="fx-head"><span class="kr-label">Decisões</span><h2>Fontes: decididas em 2026-12-08</h2>'
            '<p>1 A (modo antes) · 2 B (miniaturas 148×84, janela 360×420) · 3 B (grade alinhada, space-between) · '
            '4 P1 (a área na miniatura do monitor). Aplicadas na spec 4.2, na Jornada 07, no protótipo e no app. '
            'Desde 2026-12-09 a janela tem 360×428 e o rodapé só o DONE (decisoes_rodape.py).</p></header>')
    q = _pair('Como ficou', 'A grade rola sozinha quando há mais janelas ou telas do que cabem.',
              ('A·B·B', 'SCREEN', S.sources(sel=1), 'Sources · 360×428'),
              ('P1', 'REGION com a área guardada', S.sources(mode='region', region_kept=True), 'região · na miniatura'))
    return f'<div class="card dec" id="decisoes"><div class="fx" lang="pt-BR">{head}{q}</div></div>'


def section_aberta():
    """As decisões em aberto, como foram mostradas ao Gabriel (antes de 2026-12-08). Não roda mais com o screens.py atual."""
    base = S.sources()
    qs = [
        _pair('1 · Ordem: modo ou miniaturas primeiro',
              'A spec 4.2 e os cartões põem as miniaturas antes do modo; o app e o protótipo põem o modo antes.',
              ('A', 'modo antes (app e protótipo hoje)', mode_first(base), 'Sources · modo antes'),
              ('B', 'miniaturas antes (spec 4.2 hoje)', base, 'Sources · miniaturas antes')),
        _pair('2 · Altura das miniaturas',
              'A spec e o app usam 148×64; o protótipo usa 148×84, que mostra mais da tela. Com 84, Fontes não cabe nos 400 px: a janela vai a 420 (ou outro espaço da tela encolhe 20 px).',
              ('A', '64 px (spec e app)', base, 'miniaturas 148×64'),
              ('B', '84 px (protótipo), janela 360×420', thumbs_h(base, 84), 'miniaturas 148×84 · 360×420')),
        _pair('3 · Grade alinhada com as teclas de modo',
              'As teclas de modo vão de 16 a 344 px (space-between). A grade do app tem 8 px entre as colunas e termina em 312 px; '
              'alinhada, a segunda miniatura encosta na margem direita, como REGION.',
              ('A', 'como está no app (8 px entre as colunas)', thumbs_gap(base, 'gap:8px'), 'grade com 8 px'),
              ('B', 'alinhada (space-between, 16 a 344 px)', thumbs_gap(base, 'justify-content:space-between'), 'grade alinhada')),
    ]
    region = S.sources(mode='region', region_kept=True)
    qs.append(_pair('4 · Proposta: preview da região',
                    'Hoje a região guardada é só a legenda “Area selected. REC records it.”. Proposta desenhada (não está na spec nem no app): '
                    'a área aparece como preview, com a borda branca do recorte, o resto sob um véu e o tamanho em DM Mono. '
                    'REC e DONE continuam no rodapé.',
                    ('P1', 'na miniatura do monitor (a grade fica)', region_in_tile(region), 'região · na miniatura'),
                    ('P2', 'preview grande + “Change area”', region_large(region), 'região · preview grande')))
    head = ('<header class="fx-head"><span class="kr-label">Decisões</span><h2>Fontes: pontos para escolher</h2>'
            '<p>Cada par mostra as duas opções na mesma tela, com o resto idêntico. A e B são o que existe hoje em lugares diferentes; '
            'P1 e P2 são propostas. Nada disso mudou a spec ou o app.</p></header>')
    return f'<div class="card dec" id="decisoes"><div class="fx" lang="pt-BR">{head}{"".join(qs)}</div></div>'


CSS = r'''
.card.dec,.dec .fx{width:820px}
.dec .dec-q{margin-top:28px}
.dec h3{font:500 16px/22px Sora,sans-serif;margin:0 0 4px}
.dec .dec-why{font-size:13px;line-height:20px;margin:0 0 12px;opacity:.78;max-width:72ch}
.dec .dec-row{display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:start}
.dec .dec-tag{font-size:12px;line-height:16px;margin:0 0 8px}
.dec .dec-tag b{display:inline-block;min-width:22px;padding:1px 6px;margin-right:4px;border-radius:5px;background:#2F6BFF;color:#fff;font-weight:600;text-align:center}
.dec .fx-shot{margin:0}
'''
