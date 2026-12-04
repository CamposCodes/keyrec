"""Página de revisão: todas as telas da Jornada, limpas (sem marcações de clique nem textos de fluxo),
cada uma em claro e escuro lado a lado, com um campo de avaliação por tela (salvo no db do artefato).

Saída: docs/design/revisao-telas/index.html (cópia local; o artefato publicado é cópia dela).
uso: python telas.py
"""
import html
import pathlib
import re

import kit
import render
import screens

# 1) sem marcações: hit() devolve só o conteúdo
screens.hit = lambda h, key, inner, *a, **k: inner

import jornada  # noqa: E402  (depois do patch)

jornada.hit = screens.hit
SHOTS, CUR = [], {}


def rec_head(kicker, title, intro, chips=()):
    CUR['title'] = title
    CUR['n'] = int(re.search(r'(\d+)', kicker).group(1))
    CUR['k'] = 0
    return ''


def rec_step(num, title, paras, screen, caption='', alt='', items=(), label=''):
    if screen and 'fx-nd' not in screen:
        CUR['k'] += 1
        SHOTS.append({'n': CUR['n'], 'card': CUR['title'], 'k': CUR['k'], 'title': title, 'caption': caption,
                      'html': screen, 'wide': 'width:576px' in screen})
    return ''


jornada.head = rec_head
jornada.step = rec_step
jornada.wide = lambda num, title, paras, screen, caption='', items=(), alt='': rec_step(num, title, paras, screen, caption)
jornada.nd = lambda *a, **k: ''
for name, (fn, _sub) in jornada.CARDS.items():
    fn()

# 2) CSS do design system com o tema preso a classes (o tema do visualizador não interfere)
css = render.tokens_css() + '\n' + render.CSS + '\n' + kit.CSS
css = css.replace('[data-theme="dark"]', '.th-dark').replace('[data-theme="light"]', '.th-light')
css = css.replace(':root, .th-light', '.th-light')

OUT = pathlib.Path(__file__).resolve().parents[2] / 'revisao-telas'
OUT.mkdir(exist_ok=True)

esc = html.escape
cards = {}
for s in SHOTS:
    cards.setdefault((s['n'], s['card']), []).append(s)

nav = ''.join(f'<a href="#t{n:02d}">{n:02d} {esc(t)}</a>' for (n, t) in cards)
body = ''
for (n, t), items in cards.items():
    rows = ''
    for s in items:
        sid = f'{n:02d}-{s["k"]}'
        cap = s['caption'] if s['caption'] and s['caption'].lower() != s['title'].lower() else ''
        sub = esc(s['title']) + (f' · <span>{esc(cap)}</span>' if cap else '')
        frame = lambda th: (f'<div class="fx th-{th} stage" style="width:auto;padding:0">'
                            f'<div class="fx-ui">{s["html"]}</div></div>')
        rows += (f'<article class="shot{" wide" if s["wide"] else ""}" id="s{sid}" data-id="{sid}">'
                 f'<header><b>{sid}</b><h3>{sub}</h3></header>'
                 f'<div class="pair" inert>{frame("light")}{frame("dark")}</div>'
                 '<div class="note"><div class="vote" role="group" aria-label="Avaliação">'
                 '<button type="button" data-v="ok">Aprovada</button><button type="button" data-v="ajustar">Ajustar</button></div>'
                 f'<textarea id="n{sid}" rows="2" placeholder="O que melhorar nesta tela?"></textarea>'
                 '<small class="st"></small></div></article>')
    body += f'<section id="t{n:02d}"><h2><span>{n:02d}</span>{esc(t)}</h2>{rows}</section>'

page = f'''<title>Telas KEYREC</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;500;600&family=DM+Mono:wght@300;400;500&display=swap">
<style>
/* VOICE work: uma mesa de revisão, silenciosa, as telas são o assunto
   IDEA a prancha de provas de um estúdio: cada tela em claro e escuro, lado a lado, com a ficha de revisão embaixo
   PICTURE as próprias telas, em tamanho real
   COLOUR fundo neutro quente (o Studio Grey e o Night Board da marca), tinta escura, vermelho rec só para "Ajustar"
   TYPE Sora para tudo, DM Mono nos números
   LAYOUT barra fixa com o índice; cada tela: título, par claro | escuro, ficha; no celular o par empilha */
{css}
:root{{color-scheme:light dark;--pg:light-dark(#E7E6E2,#121214);--pg2:light-dark(#F4F3F0,#1B1B1E);--ink:light-dark(#1C1C1E,#F2F2F4);--mute:light-dark(#55555C,#A4A4AC);--line:light-dark(rgba(0,0,0,.12),rgba(255,255,255,.12));--rec:light-dark(#C4231A,#FF6055);--ok:light-dark(#1E7B3A,#5BD37A)}}
:root[data-theme=light]{{color-scheme:light}}:root[data-theme=dark]{{color-scheme:dark}}
*{{box-sizing:border-box;min-width:0}}
body{{margin:0;background:var(--pg);color:var(--ink);font:15px/1.5 Sora,system-ui,sans-serif;overflow-x:clip}}
.top{{position:sticky;top:env(safe-area-inset-top,0px);z-index:9;background:var(--pg);border-bottom:1px solid var(--line);padding:12px max(5vw,16px,env(safe-area-inset-right,0px)) 10px max(5vw,16px,env(safe-area-inset-left,0px))}}
.top h1{{margin:0;font:500 22px/1.2 Sora,sans-serif;letter-spacing:-.02em;display:flex;flex-wrap:wrap;gap:6px 16px;align-items:baseline}}
.top h1 small{{font:400 13px/1.4 "DM Mono",monospace;color:var(--mute)}}
.bar{{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;align-items:center}}
.bar nav{{display:flex;gap:6px;overflow-x:auto;scrollbar-width:thin;flex:1 1 420px;padding-bottom:2px}}
.bar nav a{{flex:none;color:var(--ink);text-decoration:none;font-size:13px;padding:3px 10px;border:1px solid var(--line);border-radius:999px;white-space:nowrap}}
.filt{{display:flex;gap:4px}}
.filt button,.vote button{{font:500 13px/1 Sora,sans-serif;color:var(--ink);background:var(--pg2);border:1px solid var(--line);border-radius:8px;padding:8px 12px;cursor:pointer;min-height:36px}}
.filt button[aria-pressed=true]{{background:var(--ink);color:var(--pg)}}
main{{padding:8px max(5vw,16px,env(safe-area-inset-right,0px)) 64px max(5vw,16px,env(safe-area-inset-left,0px))}}
section{{margin-top:28px}}
section>h2{{display:flex;gap:10px;align-items:baseline;margin:0 0 12px;font:500 20px/1.2 Sora,sans-serif;letter-spacing:-.01em}}
section>h2 span{{font:400 14px/1 "DM Mono",monospace;color:var(--mute)}}
.shot{{background:var(--pg2);border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:14px}}
.shot>header{{display:flex;gap:10px;align-items:baseline;margin-bottom:10px}}
.shot>header b{{font:500 13px/1 "DM Mono",monospace;color:var(--mute);flex:none}}
.shot h3{{margin:0;font:500 15px/1.35 Sora,sans-serif}} .shot h3 span{{font-weight:400;color:var(--mute)}}
.pair{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}}
.shot.wide .pair{{grid-template-columns:minmax(0,1fr)}}
.stage{{display:flex;justify-content:center;align-items:flex-start;padding:28px 12px!important;border-radius:10px;overflow-x:auto}}
.stage.th-light{{background:#D6D6D4}} .stage.th-dark{{background:#0B0B0C}}
.stage .fx-ui{{gap:12px}}
.note{{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 10px;align-items:start;margin-top:12px}}
.vote{{display:flex;gap:6px}}
.vote button[aria-pressed=true][data-v=ok]{{background:var(--ok);border-color:var(--ok);color:#fff}}
.vote button[aria-pressed=true][data-v=ajustar]{{background:var(--rec);border-color:var(--rec);color:#fff}}
textarea{{width:100%;font:16px/1.45 Sora,sans-serif;color:var(--ink);background:var(--pg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;resize:vertical}}
.st{{grid-column:2;color:var(--mute);font-size:12px;min-height:16px}}
.shot.is-ok{{border-color:color-mix(in srgb,var(--ok) 55%,transparent)}} .shot.is-ajustar{{border-color:color-mix(in srgb,var(--rec) 60%,transparent)}}
.hide{{display:none}}
@media(max-width:820px){{.pair{{grid-template-columns:minmax(0,1fr)}}.note{{grid-template-columns:minmax(0,1fr)}}.st{{grid-column:1}}}}
</style>
<div class="top"><h1>Telas do KEYREC <small id="sum">{len(SHOTS)} telas · v19 (rodada 2)</small></h1>
<div class="bar"><nav aria-label="Telas">{nav}</nav>
<div class="filt" role="group" aria-label="Filtro"><button type="button" data-f="all" aria-pressed="true">Todas</button><button type="button" data-f="todo" aria-pressed="false">Sem avaliação</button><button type="button" data-f="ajustar" aria-pressed="false">Ajustar</button></div></div></div>
<main>{body}</main>
<script>
{{
const COL='notas-v19';const shots=[...document.querySelectorAll('.shot')], state={{}}, sum=document.getElementById('sum'), total=shots.length;
let db=null, filter='all';
function paint(el){{const s=state[el.dataset.id]||{{}};
  el.classList.toggle('is-ok',s.status==='ok');el.classList.toggle('is-ajustar',s.status==='ajustar');
  el.querySelectorAll('.vote button').forEach(b=>b.setAttribute('aria-pressed',String(s.status===b.dataset.v)));
  const ta=el.querySelector('textarea');if(document.activeElement!==ta)ta.value=s.texto||'';
  el.classList.toggle('hide',filter==='todo'?!!s.status:filter==='ajustar'?s.status!=='ajustar':false);}}
function count(){{const v=Object.values(state);sum.textContent=total+' telas · '+v.filter(s=>s.status==='ok').length+' aprovadas · '+v.filter(s=>s.status==='ajustar').length+' para ajustar';}}
function msg(el,t){{el.querySelector('.st').textContent=t;}}
async function save(el,patch){{const id=el.dataset.id;state[id]=Object.assign({{}},state[id],patch);paint(el);count();
  if(!db){{msg(el,'Não foi possível salvar aqui: as notas só ficam salvas na página publicada.');return;}}
  try{{await db.doc(COL+'/'+id).set(Object.assign({{tela:id,titulo:el.querySelector('h3').textContent}},state[id]));msg(el,'Salvo.');}}
  catch(e){{msg(el,'Não salvou ('+(e&&e.code||'erro')+'). Tente de novo.');}}}}
shots.forEach(el=>{{
  el.querySelectorAll('.vote button').forEach(b=>b.addEventListener('click',()=>{{const cur=(state[el.dataset.id]||{{}}).status;save(el,{{status:cur===b.dataset.v?'':b.dataset.v}});}}));
  const ta=el.querySelector('textarea');let t;
  ta.addEventListener('input',()=>{{msg(el,'Digitando…');clearTimeout(t);t=setTimeout(()=>save(el,{{texto:ta.value}}),700);}});
}});
document.querySelectorAll('.filt button').forEach(b=>b.addEventListener('click',()=>{{filter=b.dataset.f;
  document.querySelectorAll('.filt button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));shots.forEach(paint);}}));
(async()=>{{try{{db=window.claude&&await window.claude.use('db');}}catch(e){{db=null;}}
  if(!db)return;
  db.collection(COL).onSnapshot(snap=>{{snap.docs.forEach(d=>{{const x=d.data()||{{}};state[d.id]={{status:typeof x.status==='string'?x.status:'',texto:typeof x.texto==='string'?x.texto:''}};}});
    shots.forEach(paint);count();}},()=>{{}});}})();
}}
</script>
'''
(OUT / 'index.html').write_text(page, encoding='utf-8', newline='\n')
print(len(SHOTS), 'telas,', len(cards), 'grupos,', round(len(page) / 1024), 'KB ->', OUT / 'index.html')
