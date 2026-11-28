"""Layout kit for the flow cards: shared CSS and the step / arrow / branch / not-designed blocks.

Every card is laid out at a fixed 700px (the dsCard `width`), so the page only scales it down on
narrow screens and nothing reflows. All of its own classes are prefixed `fx-` so they cannot
collide with bundle.css or with the type-style classes the page generates in tokens.css.
"""
from screens import ic

CSS = """
.fx{--fx-mark:#C4231A;--fx-on-mark:#FFFFFF;--fx-ink:#1C1C1E;--fx-ink2:#3F3F45;--fx-line:#56565E;--fx-soft:rgba(255,255,255,.45);--fx-edge:rgba(0,0,0,.14);
 width:700px;box-sizing:border-box;padding:24px 20px 28px;color:var(--text-primary);font:400 12.5px/18px var(--font-ui)}
[data-theme="dark"] .fx{--fx-mark:#FF6055;--fx-on-mark:#1A0302;--fx-ink:#F2F2F4;--fx-ink2:#B4B4BB;--fx-line:#8E8E96;--fx-soft:rgba(255,255,255,.05);--fx-edge:rgba(255,255,255,.16)}
.fx h2,.fx h3,.fx h4,.fx p,.fx ul,.fx ol,.fx figure{margin:0}
.fx-head{margin-bottom:22px}
.fx-head h2{font:500 22px/28px var(--font-display);letter-spacing:-.22px;margin:6px 0 4px}
.fx-head p{max-width:600px;color:var(--fx-ink2);font-size:13px;line-height:19px}
.fx-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.fx-chip{display:inline-flex;gap:6px;padding:3px 10px;border-radius:999px;background:var(--surface-raised);box-shadow:0 0 0 .5px var(--fx-edge);font-size:11.5px;line-height:16px}
.fx-chip b{font-weight:600}
.fx-step{display:grid;grid-template-columns:244px 396px;column-gap:20px;align-items:start}
.fx-text{padding-top:2px;min-width:0}
.fx-text h3{display:flex;align-items:flex-start;gap:8px;font:500 14px/20px var(--font-ui)}
.fx-text p{margin-top:8px;color:var(--fx-ink2);text-wrap:pretty}
.fx-text p b,.fx-note b,.fx-nd b{color:var(--fx-ink);font-weight:600}
.fx-alt{margin-top:10px!important;padding-top:8px;border-top:1px solid var(--fx-edge);font-size:11.5px;line-height:17px}
.fx-text ol{list-style:none;padding:0;margin-top:8px;display:flex;flex-direction:column;gap:5px;color:var(--fx-ink2)}
.fx-text ol li{display:flex;gap:8px}
.fx-num,.fx-tag{display:inline-grid;place-items:center;flex:none;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:999px;
 background:var(--fx-mark);color:var(--fx-on-mark);font:600 11px/1 var(--font-ui)}
.fx-tag{min-width:18px;height:18px;padding:0 4px}
.fx k,.fx-k{font:400 11.5px/16px var(--font-mono);padding:0 4px;border-radius:4px;background:var(--surface-raised);box-shadow:0 0 0 .5px var(--fx-edge);color:var(--fx-ink);white-space:nowrap}
.fx-shot{display:flex;flex-direction:column;align-items:center;gap:12px;min-width:0}
.fx-cap{align-self:center;text-wrap:balance;font:500 10px/12px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--fx-ink2);text-align:center}
.fx-ui{display:flex;flex-direction:column;align-items:center;gap:12px}
.fx-ui button,.fx-ui a{cursor:default}
.fx-wide{display:flex;flex-direction:column;gap:14px}
.fx-wide .fx-shot{align-items:center}
.fx-go{display:grid;grid-template-columns:244px 396px;column-gap:20px;align-items:center;margin:10px 0}
.fx-go>span{grid-column:1;grid-row:1;justify-self:end;text-align:right;text-wrap:balance;color:var(--fx-ink2);font-size:11.5px;line-height:16px;max-width:236px}
.fx-go>svg{grid-column:2;grid-row:1;justify-self:center;display:block}
.fx-go>span b{color:var(--fx-ink);font-weight:600}
.fx-fork{margin:24px -8px 0;padding:14px 16px 18px;border-radius:16px;background:var(--fx-soft);box-shadow:0 0 0 1px var(--fx-edge)}
.fx-fork>h3{font:500 13px/18px var(--font-ui);margin-bottom:14px}
.fx-fork .fx-step,.fx-fork .fx-go{grid-template-columns:224px 396px;column-gap:16px}
.fx-branch+.fx-branch{margin-top:20px;padding-top:18px;border-top:1px dashed var(--fx-line)}
.fx-branch>h4{display:flex;align-items:center;gap:8px;font:600 11px/16px var(--font-ui);letter-spacing:1.2px;text-transform:uppercase;margin-bottom:12px;color:var(--fx-ink)}
.fx-backrow{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:12px}
.fx-back{display:inline-flex;align-items:center;gap:6px;padding:3px 10px 3px 8px;border-radius:999px;border:1px solid var(--fx-line);font-size:11.5px;line-height:16px;white-space:nowrap}
.fx-back .ic{width:13px;height:13px}
.fx-nd{width:360px;box-sizing:border-box;padding:12px 14px 12px;border:1.5px dashed var(--fx-line);border-radius:12px;text-align:left}
.fx-nd>span{display:inline-block;font:600 10px/14px var(--font-ui);letter-spacing:1.4px;text-transform:uppercase;color:var(--fx-mark)}
.fx-nd>strong{display:block;margin-top:4px;font-weight:600;font-size:12.5px}
.fx-nd>p{margin-top:4px;color:var(--fx-ink2)}
.fx-nd>small{display:block;margin-top:6px;font:400 10.5px/14px var(--font-mono);color:var(--fx-ink2)}
.fx-nd.full{width:100%}
.fx-inl{display:inline-block;width:13px;height:13px;vertical-align:-2px}
.fx-note{margin-top:14px;padding:10px 12px;border-radius:10px;background:var(--surface-raised);box-shadow:0 0 0 .5px var(--fx-edge);color:var(--fx-ink2);font-size:12px;line-height:17px}
.fx-sep{height:1px;background:var(--fx-edge);margin:26px 0 22px}
.fx-h{font:500 15px/20px var(--font-display)!important;margin:0 0 14px!important}
.fx .fx-src{margin-top:22px;font:400 10.5px/15px var(--font-mono);color:var(--fx-ink2)}
.fx-bar{display:flex;align-items:center;gap:12px;box-sizing:border-box;height:28px;padding:0 10px;border-radius:8px;background:var(--surface-raised);
 box-shadow:0 0 0 .5px var(--fx-edge);color:var(--text-primary);font:500 12px/18px var(--font-ui);white-space:nowrap}
.fx-dock{display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.fx-dock.pill-under{align-items:center;gap:12px}
.fx-hit{position:relative;display:inline-flex;flex:none;vertical-align:top}
.fx-hit.blk{display:block;flex:initial}
.fx-hit::after{content:"";position:absolute;inset:calc(var(--g) * -1);border:2px solid var(--fx-mark);border-radius:var(--r);pointer-events:none;z-index:3}
.fx-badge{position:absolute;z-index:4;display:block;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:999px;background:var(--fx-mark);color:var(--fx-on-mark);
 font:600 11px/18px var(--font-ui);font-style:normal;text-align:center;letter-spacing:0;text-transform:none;white-space:nowrap;box-shadow:0 0 0 1.5px var(--surface-popup-solid)}
.fx-badge.tr{top:calc(var(--g) * -1 - 9px);right:calc(var(--g) * -1 - 9px)}
.fx-badge.tl{top:calc(var(--g) * -1 - 9px);left:calc(var(--g) * -1 - 9px)}
.fx-badge.br{bottom:calc(var(--g) * -1 - 9px);right:calc(var(--g) * -1 - 9px)}
.fx-badge.bl{bottom:calc(var(--g) * -1 - 9px);left:calc(var(--g) * -1 - 9px)}
.fx-badge.l{top:50%;margin-top:-9px;right:calc(100% + var(--g) + 2px)}
.fx-badge.r{top:50%;margin-top:-9px;left:calc(100% + var(--g) + 2px)}
.fx-badge.t{left:50%;margin-left:-9px;bottom:calc(100% + var(--g) - 5px)}
.fx-badge.b{left:50%;margin-left:-9px;top:calc(100% + var(--g) - 5px)}
"""

UNDO = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>'


def arrow_svg(h=34):
    return (f'<svg width="14" height="{h}" viewBox="0 0 14 {h}" aria-hidden="true">'
            f'<path d="M7 0V{h - 3}" stroke="var(--fx-line)" stroke-width="2" fill="none"/>'
            f'<path d="M1.5 {h - 9}L7 {h - 2}L12.5 {h - 9}" stroke="var(--fx-line)" stroke-width="2" fill="none" '
            'stroke-linecap="round" stroke-linejoin="round"/></svg>')


def head(kicker, title, intro, chips=()):
    c = ''.join(f'<span class="fx-chip"><b>{k}</b>{v}</span>' for k, v in chips)
    return (f'<header class="fx-head"><span class="kr-label">{kicker}</span><h2>{title}</h2><p>{intro}</p>'
            + (f'<div class="fx-chips">{c}</div>' if c else '') + '</header>')


def shot(inner, caption='', label=''):
    cap = f'<figcaption class="fx-cap">{caption}</figcaption>' if caption else ''
    aria = f' role="img" aria-label="{label or caption}"'
    return f'<figure class="fx-shot">{cap}<div class="fx-ui" inert{aria}>{inner}</div></figure>'


def text(num, title, paras=(), alt='', items=()):
    n = f'<span class="fx-num">{num}</span>' if num != '' else ''
    ps = ''.join(f'<p>{p}</p>' for p in paras)
    lis = ''
    if items:
        lis = '<ol>' + ''.join(f'<li><span class="fx-tag">{k}</span><span>{v}</span></li>' for k, v in items) + '</ol>'
    a = f'<p class="fx-alt">{alt}</p>' if alt else ''
    return f'<div class="fx-text"><h3>{n}<span>{title}</span></h3>{ps}{lis}{a}</div>'


def step(num, title, paras, screen, caption='', alt='', items=(), label=''):
    return f'<section class="fx-step">{text(num, title, paras, alt, items)}{shot(screen, caption, label)}</section>'


def side_step(num, title, paras, right_html, alt='', items=()):
    """A step whose right column is free-form (a not-designed box, several shots...)."""
    return (f'<section class="fx-step">{text(num, title, paras, alt, items)}'
            f'<div class="fx-shot">{right_html}</div></section>')


def go(label, h=34):
    return f'<div class="fx-go"><span>{label}</span>{arrow_svg(h)}</div>'


def back(*labels):
    chips = ''.join(f'<span class="fx-back">{UNDO}{t}</span>' for t in labels)
    return f'<div class="fx-backrow">{chips}</div>'


def fork(title, branches):
    body = ''.join(f'<section class="fx-branch"><h4>{name}</h4>{inner}</section>' for name, inner in branches)
    return f'<section class="fx-fork"><h3>{title}</h3>{body}</section>'


def nd(title, desc, source='', full=False):
    s = f'<small>{source}</small>' if source else ''
    cls = 'fx-nd full' if full else 'fx-nd'
    return f'<div class="{cls}"><span>Não desenhado</span><strong>{title}</strong><p>{desc}</p>{s}</div>'


def note(html):
    return f'<div class="fx-note">{html}</div>'


def sources(txt):
    return f'<p class="fx-src">Fontes: {txt}</p>'


def card(marker_attrs, body, extra_css=''):
    return (f'<!-- @dsCard {marker_attrs} -->\n<style>{CSS}{extra_css}</style>\n'
            f'<div class="fx" lang="pt-BR">{body}</div>\n')
