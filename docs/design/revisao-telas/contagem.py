"""Contagem 3, 2, 1 (tela 09) como player, para o Gabriel avaliar a animação. Página design-atual.html; pedido de 2026-12-10.

Fonte de verdade (design, não o app):
- Partículas no lugar do anel e da onda: aprovado em 2026-12-10 pelo Gabriel (DESIGN_SPEC §4.3 e §2.8, v1.6.7; design v28).
  O texto abaixo sobre o anel fica como histórico.
- DESIGN_SPEC §4.3: tecla lg neutra com o número de 28 px dentro de um anel de 88 px; por batida (1 s) a tecla afunda 2 px
  e volta em 450 ms, o número assenta de 1,25 para 1, o anel enche do topo em sentido horário (linear, 1 s), uma onda de
  2 px sai e some (scale 1 → 1,45, opacidade ,45 → 0, 1 s ease-out); no último segundo anel e onda em --rec-dot; a janela
  se esconde nos últimos 200 ms. Movimento reduzido: nada se move, número e anel parado a dois terços.
- Vibração (v1.6.6, 2026-12-10, Gabriel): a cada número a tecla treme 320 ms (kr-cd-shake: translate X e rotate
  individuais, 9 quadros-chave, linear), junto do press. Sem vibração no reduzido.
- bundle.css, seção COUNTDOWN (.cd, .cd-ring, .cd-live e @keyframes kr-cd-*): os quadros-chave exatos, que a §4.3 aponta
  como a implementação ("It is CSS only (.cd-live in bundle.css)"). Daqui saem os tempos e as curvas.
- ScreenCountdown/preview.html e Jornada09Contagem/preview.html: a marcação (.cd, svg r=42, kc lg is-pressed, esc).

O player desenha os mesmos elementos do design system (.popup, .cd, .cd-ring, .kc.lg.is-pressed, .kc.sm) com os tokens
da página; só o tempo é dirigido por JS, puro em t, para poder pausar, ir a um instante e tocar a ¼×.

Uso: importado por design_atual.py (section(), CSS, script()). Tudo preso a #contagem, prefixo cg-.
"""

PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>'
PAUSE = ('<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/>'
         '<rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>')

# a tela 09 como no ScreenCountdown/preview.html, sem a classe cd-live (o JS faz o papel dela)
SCREEN = (
    '<div class="popup cg-pop" style="height:220px;align-items:center;justify-content:center">'
    '<div class="cd"><svg class="cd-ring" viewBox="0 0 88 88" aria-hidden="true"><circle class="track" cx="44" cy="44" r="42"/>'
    '<circle class="arc" cx="44" cy="44" r="42"/></svg>'
    '<i class="cg-fx" aria-hidden="true">' + '<i></i>' * 16 + '</i>'
    '<button class="kc lg is-pressed" tabindex="-1" role="timer" aria-label="Recording starts in 3" style="transition:none;animation:none;position:relative;z-index:1">'
    '<span style="font-size:28px"><b>3</b><b>2</b><b>1</b></span></button><i class="cg-rip" aria-hidden="true"></i></div>'
    '<div style="display:flex;align-items:center;gap:12px;color:var(--text-secondary)">Recording starts…'
    '<span style="display:flex;align-items:center;gap:8px"><button class="kc sm" tabindex="-1"><span>esc</span></button>'
    '<span style="font-size:11px;line-height:14px;color:var(--text-secondary)">cancel</span></span></div></div>'
    '<div class="cg-gone" hidden><b>Janela escondida</b><span>últimos 200 ms: o pop-up não entra na gravação</span></div>'
)

BEATS = [
    (0.00, '<b>3</b>. A tecla começa a afundar e a <b>vibrar</b>, o número entra em 1,25× e 12 <b>partículas</b> saem das bordas da tecla (aprovado em 2026-12-10).'),
    (0.04, 'Vibração: primeiro pico, −2,5 px e −2° (<code>kr-cd-shake</code>, 9 quadros-chave em 320 ms, linear).'),
    (0.12, 'Fundo da batida: a tecla está 2 px abaixo (<code>kr-cd-tap</code> 12 %).'),
    (0.15, 'Partículas a meio caminho: já passaram da metade da distância e começam a apagar e encolher.'),
    (0.30, 'O número assentou em 1× (<code>kr-cd-digit</code> 10 % de 3 s).'),
    (0.32, 'A vibração termina: a tecla volta a 0 px e 0°, ainda subindo do press.'),
    (0.45, 'A tecla voltou ao lugar (45 %) e fica parada até a próxima batida. As últimas partículas somem até 0,68 s.'),
    (1.00, '<b>2</b>. O 3 sai num corte e a mesma batida recomeça: a tecla vibra de novo e sai uma nova explosão, com outro sorteio fixo de ângulos e cores.'),
    (2.00, '<b>1</b>. O último segundo: a mesma vibração; 16 partículas, todas em <code>--rec-dot</code>, avisando que vai gravar.'),
    (2.80, 'A janela se esconde (últimos 200 ms), para não aparecer na gravação.'),
    (3.00, 'Começa a gravar: a pílula entra (tela 10). O player segura 0,7 s e recomeça.'),
]

# valor · de onde veio
SOURCES = [
    ('Números', '3, 2, 1 (padrão; Settings: off, 3, 5, 10 s)', 'DESIGN_SPEC §4.3 e §3.10 · Jornada 09'),
    ('Tecla', '<code>kc lg is-pressed</code>, 56 px, sprite neutro do tema; legenda 28 px', 'ScreenCountdown/preview.html · bundle.css .kc'),
    ('Fonte do número', 'Sora 300 (<code>--font-keycap</code>), como toda legenda de tecla', 'bundle.css .kc · tokens.json font.family.keycap'),
    ('Batida', '1 s por número; a sequência dura a contagem', 'DESIGN_SPEC §4.3 · bundle.css (animações de 1 s e 3 s)'),
    ('Tecla afunda', '0 → 2 px em 120 ms, volta em 330 ms (até 450 ms), curva <code>ease</code> em cada trecho', 'bundle.css @keyframes kr-cd-tap'),
    ('Vibração', 'a cada número (0, 1 e 2 s), junto do press: 320 ms, linear, 9 quadros-chave iguais; <code>translate</code> X 0, −2,5, 2,5, −2, 2, −1,2, 1,2, −0,5, 0 px e <code>rotate</code> 0, −2, 2, −1,5, 1,5, −0,8, 0,8, −0,3, 0°, no centro; compõe com o <code>transform</code> do press; o 1 vibra igual', 'bundle.css @keyframes kr-cd-shake · DESIGN_SPEC §4.3 (v1.6.6, 2026-12-10)'),
    ('Número', 'escala 1,25 → 1 em 300 ms, <code>ease</code>; sai num corte na batida seguinte', 'bundle.css @keyframes kr-cd-digit'),
    ('Partículas <i>(aprovado em 2026-12-10)</i>', '12 por número (16 no 1), saem das bordas da tecla junto da vibração, com atraso de 0 a 30 ms cada; 2 a 4 px reais, metade quadradinhos de canto 0,5 px (girados), metade redondas; ângulos espalhados em volta com desvio sorteado; percorrem 18 a 34 px com <code>cubic-bezier(.23, 1, .32, 1)</code> mais um arco de gravidade de 3 a 7 px para baixo (quadrático); duram 450 a 650 ms; opacidade 1 até 35 % e depois 1 → 0 em <code>ease-out</code>; escala 1 → 0,6; só <code>transform</code> e <code>opacity</code>; atrás da tecla. Sorteio com semente fixa por número e partícula (mulberry32), então o seek mostra sempre o mesmo quadro', 'pedido e aprovação 2026-12-10, DESIGN_SPEC §4.3 v1.6.7 (Gabriel: “partículas coloridas quando o keycap vibra”)'),
    ('Cores das partículas <i>(aprovado em 2026-12-10)</i>', '3 e 2: <code>--meter-low</code> #9BE15D, <code>--meter-mid</code> #FFB43C, <code>--meter-high</code> #FF3B30 e <code>--focus</code> (#2F6BFF claro, #5C8BFF escuro), sorteadas; 1: todas <code>--rec-dot</code> #FF2D20', 'tokens.json meter.low/mid/high e color.blue.focus · bundle.css --rec-dot'),
    ('Antes: anel 1 s', '88 px, traço de 2 px, <code>--focus</code> sobre <code>--border-hairline</code>, enchia do topo em 1 s, linear; com a onda (aro de 2 px, 1 → 1,45, ,45 → 0, 1 s <code>ease-out</code>). Aprovado em 2026-12-10: anel e onda saíram: as partículas fazem o papel da batida', 'bundle.css .cd-ring, kr-cd-ring e kr-cd-ripple'),
    ('Último segundo', 'partículas todas em <code>--rec-dot</code> e mais numerosas (16) no 1; antes: anel e onda em <code>--rec-dot</code>', 'bundle.css kr-cd-last-stroke e kr-cd-last-border'),
    ('Janela some', 'nos últimos 200 ms (2,80 s), salvo “Show pop-up in recording”', 'DESIGN_SPEC §4.3 · prototype/index.html'),
    ('Movimento reduzido', 'tecla parada, sem partículas nem vibração; o número troca por cruzamento de 120 ms linear', 'DESIGN_SPEC §4.3 e §5 (o cruzamento é inferido, ver nota)'),
]

DIVERGE = (
    '<b>Onde as fontes não batem.</b> '
    '(1) Assentar do número: a §4.3 diz 100 ms, a §2.8 diz 300 ms com <code>easing.spring</code> e opacidade 0 → 1 e uma '
    'saída de 160 ms para cima; o player segue o <code>bundle.css</code> (300 ms, <code>ease</code>, sem fade, saída em '
    'corte), que a §4.3 aponta como a implementação. '
    '(2) Movimento reduzido: o preview do design system mostra só o 3 parado; a §5 pede “Countdown digits cross-fade '
    'only”. Uma contagem que não muda de número não informa nada, então o player troca o número com o cruzamento de 120 ms '
    'linear da §5 (inferido) e deixa tecla, anel e onda parados. '
    '(3) O protótipo é anterior à v1.6: sem anel nem onda, press de 150 ms. '
    '(4) Decidido em 2026-12-11: o app segue o design, número em Sora 300 e assentar de 300 ms <code>ease</code>; '
    'a opção “Número em DM Mono”, no topo, fica só como comparação histórica.'
)

ARIA = ('Contagem antes de gravar: dentro de um anel fino, a tecla grande mostra 3, 2 e 1, afundando uma vez por segundo; '
        'a cada batida a tecla vibra e solta partículas coloridas; no último segundo elas são vermelhas')


def _t(x):
    return f'{x:.2f}'.replace('.', ',')


def section():
    head = ('<header class="fx-head"><span class="kr-label">Contagem · tela 09 · para avaliar</span>'
            '<h2>Contagem 3, 2, 1</h2>'
            '<p>A contagem depois do REC, animada com os valores da fonte de design: DESIGN_SPEC §4.3 e os quadros-chave '
            '<code>kr-cd-*</code> do <code>bundle.css</code> (o mesmo CSS do preview ScreenCountdown). Mesma tecla, '
            'mesmo sprite, mesmo anel e mesmas curvas; aqui só o relógio é seu.</p>'
            '<div class="cg-opts"><label><input type="checkbox" id="cg-sim"> Simular movimento reduzido</label>'
            '<label><input type="checkbox" id="cg-mono"> Número em DM Mono (antes, no app)</label></div></header>')
    player = (
        '<div class="cg-player">'
        '<div class="cg-cut"><b>Contagem</b><span class="cg-dur">3,00 s + 0,7 s parado</span>'
        '<span class="cg-sub">palco 1,75× · tema da página</span></div>'
        f'<div class="cg-stage" role="img" aria-label="{ARIA}"><div class="cg-zoom">{SCREEN}</div></div>'
        '<div class="cg-ctl">'
        f'<button type="button" class="cg-play" aria-label="Pausar">{PAUSE}</button>'
        '<button type="button" class="cg-again">Ver de novo</button>'
        '<button type="button" class="cg-rate" aria-pressed="false" title="Câmera lenta">¼×</button>'
        '<input type="range" class="cg-seek" min="0" max="3.7" step="0.01" value="0" aria-label="Posição: contagem">'
        '<span class="cg-time">0,00 s</span></div>'
        '<div class="cg-realrow"><div class="cg-real" role="img" aria-label="A mesma contagem no tamanho real, 360 por 220">'
        f'{SCREEN}</div><span><b>Tamanho real</b> · 360×220, no mesmo instante do palco</span></div>'
        '<p class="cg-rm" hidden></p></div>'
    )
    beats = ''.join(f'<li><button type="button" class="cg-at" data-t="{t:.2f}" aria-label="Ir para {_t(t)} s">{_t(t)}</button>'
                    f'<span>{txt}</span></li>' for t, txt in BEATS)
    rows = ''.join(f'<tr><th scope="row">{a}</th><td>{b}</td><td>{c}</td></tr>' for a, b, c in SOURCES)
    body = (
        f'<section class="cg-v">{player}'
        f'<h4>Linha do tempo <span class="cg-hint">clique num tempo para parar ali</span></h4><ol class="cg-beats">{beats}</ol>'
        f'<h4>De onde veio cada valor</h4><table class="cg-src"><thead><tr><th>O quê</th><th>Valor</th><th>Fonte</th></tr></thead>'
        f'<tbody>{rows}</tbody></table>'
        f'<p class="cg-note">{DIVERGE}</p></section>'
    )
    return f'<div class="card dec" id="contagem"><div class="fx" lang="pt-BR">{head}{body}</div></div>'


S = '#contagem'
CSS = r'''
S .cg-opts{display:flex;flex-wrap:wrap;gap:8px 24px;margin-top:12px}
S .cg-opts label{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:12.5px;line-height:18px}
S .cg-opts input{accent-color:#2F6BFF;width:16px;height:16px;margin:0}
S .cg-v{margin-top:24px}
S .cg-player{display:flex;flex-direction:column;min-width:0}
S .cg-cut{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 8px;font-size:12.5px;line-height:18px}
S .cg-cut b{font-weight:600}
S .cg-dur{font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;color:var(--fx-ink2)}
S .cg-sub{margin-left:auto;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S .cg-stage{position:relative;height:420px;border-radius:12px;overflow:hidden;background:#d9d8d5;display:grid;place-items:center;isolation:isolate;contain:paint}
html.dk S .cg-stage,html.dk S .cg-real{background:#0e0e10}
S .cg-zoom{position:relative;width:360px;height:220px;transform:scale(1.75);transform-origin:50% 50%}
S .cg-real{position:relative;flex:none;width:392px;height:252px;border-radius:8px;background:#d9d8d5;overflow:hidden;isolation:isolate}
S .cg-pop{position:absolute;left:0;top:0;margin:0}
S .cg-real .cg-pop{left:16px;top:16px}
S .cg-real .cg-gone{inset:16px}
S .cd-ring{visibility:hidden}
S .cg-fx{position:absolute;left:50%;top:50%;width:0;height:0;z-index:0;pointer-events:none}
S .cg-fx>i{position:absolute;left:0;top:0;width:3px;height:3px;margin:-1.5px 0 0 -1.5px;opacity:0;will-change:transform,opacity}
S .cg-rip{display:none;position:absolute;inset:0;border-radius:50%;border:2px solid var(--focus);opacity:0;pointer-events:none}
S .cg-mono .cd .kc>span>b{font-family:var(--font-mono)}
S .cg-gone{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;border:1.5px dashed var(--fx-line);border-radius:18px;
 color:var(--fx-ink2);font-size:11px;line-height:14px;text-align:center;padding:0 24px}
S .cg-gone[hidden]{display:none}
S .cg-gone b{font-weight:600;color:var(--fx-ink)}
S .cg-ctl{display:flex;align-items:center;gap:8px;margin-top:8px}
S .cg-ctl button{display:inline-grid;place-items:center;font:500 13px/18px Sora,sans-serif;border:0;border-radius:8px;padding:8px 12px;min-height:36px;cursor:pointer;background:rgba(0,0,0,.08);color:inherit;transition:transform 120ms cubic-bezier(.23,1,.32,1)}
S .cg-ctl .cg-play{width:40px;padding:0}
S .cg-ctl .cg-play svg{width:16px;height:16px}
S .cg-ctl .cg-rate{font:400 12px/18px "DM Mono",monospace;padding:8px 9px}
S .cg-ctl .cg-rate[aria-pressed="true"]{background:#2F6BFF;color:#fff}
html.dk S .cg-ctl button:not([aria-pressed="true"]){background:rgba(255,255,255,.1)}
S .cg-ctl button:active{transform:scale(.97)}
S .cg-ctl button:focus-visible,S .cg-ctl input:focus-visible,S .cg-at:focus-visible,S .cg-opts input:focus-visible{outline:2px solid #2F6BFF;outline-offset:2px}
S .cg-seek{flex:1;min-width:0;accent-color:#FF3B30}
S .cg-time{font:400 12px/16px "DM Mono",monospace;font-variant-numeric:tabular-nums;min-width:48px;text-align:right}
S .cg-realrow{display:flex;align-items:center;gap:14px;margin-top:12px;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S .cg-realrow b{font-weight:600;color:var(--fx-ink)}
S .cg-rm{margin:6px 0 0;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S h4{font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;margin:24px 0 10px;color:var(--fx-ink2)}
S h4 .cg-hint{letter-spacing:0;text-transform:none;font-size:11px;margin-left:6px;opacity:.8}
S .cg-beats{list-style:none;margin:0;padding:0;display:grid;gap:6px}
S .cg-beats li{display:grid;grid-template-columns:40px 1fr;gap:8px;font-size:12.5px;line-height:18px}
S .cg-at{justify-self:start;align-self:start;border:0;background:none;padding:0 4px;margin-left:-4px;border-radius:4px;color:inherit;font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;opacity:.62;cursor:pointer;text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 35%,transparent);text-underline-offset:3px}
S .cg-at:hover{opacity:1}
S .cg-src{width:100%;border-collapse:collapse;font-size:12px;line-height:17px}
S .cg-src th,S .cg-src td{text-align:left;vertical-align:top;padding:6px 8px 6px 0;border-top:1px solid var(--fx-edge)}
S .cg-src thead th{font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--fx-ink2);border-top:0}
S .cg-src tbody th{font-weight:600;white-space:nowrap}
S .cg-src td:last-child{color:var(--fx-ink2);font-size:11.5px;width:34%}
S .cg-note{margin:16px 0 0;padding:10px 12px;border-radius:10px;background:var(--surface-raised);box-shadow:0 0 0 .5px var(--fx-edge);font-size:12px;line-height:17px;color:var(--fx-ink2)}
S .cg-note b{color:var(--fx-ink);font-weight:600}
S code{font:400 11.5px/16px "DM Mono",monospace}
@media (prefers-reduced-motion:reduce){S .cg-ctl button{transition:none}}
'''.replace('S ', S + ' ').replace('S{', S + '{')

JS = r'''
(function(){
var host=document.getElementById('contagem');if(!host)return;
function clamp(x){return x<0?0:x>1?1:x}
function bez(x1,y1,x2,y2){return function(x){if(x<=0)return 0;if(x>=1)return 1;var t=x;
  for(var i=0;i<12;i++){var u=1-t,cx=3*x1*t*u*u+3*x2*t*t*u+t*t*t-x,d=3*x1*u*u+6*(x2-x1)*t*u+3*(1-x2)*t*t;if(Math.abs(cx)<1e-5||Math.abs(d)<1e-6)break;t=clamp(t-cx/d)}
  var v=1-t;return 3*y1*t*v*v+3*y2*t*t*v+t*t*t}}
/* as curvas do CSS: ease (padrão de @keyframes sem timing-function) e ease-out (a onda) */
var EASE=bez(.25,.1,.25,1),EOUT=bez(0,0,.58,1);
/* kr-cd-shake: 9 quadros-chave em 320 ms, linear entre eles (px reais da tecla de 56 px, graus) */
var SHX=[0,-2.5,2.5,-2,2,-1.2,1.2,-.5,0],SHR=[0,-2,2,-1.5,1.5,-.8,.8,-.3,0],SHD=.32;
function shake(u,a){if(u<=0||u>=SHD)return 0;var k=u/SHD*8,j=Math.floor(k);return a[j]+(a[j+1]-a[j])*(k-j)}
/* partículas (aprovado em 2026-12-10): semente fixa por número e partícula, mulberry32 */
function rng(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
var POUT=bez(.23,1,.32,1),FCOL=['var(--meter-low)','var(--meter-mid)','var(--meter-high)','var(--focus)'];
var PF=[[],[],[]];(function(){for(var b=0;b<3;b++){var cnt=b===2?16:12,R=rng(9137+b*7919),off=R()*6.283;for(var i=0;i<cnt;i++){
  var a=off+(i+.15+R()*.7)/cnt*6.283,c=Math.cos(a),s=Math.sin(a),edge=29/Math.max(Math.abs(c),Math.abs(s));
  PF[b].push({c:c,s:s,r0:Math.min(edge,34),d:18+R()*16,g:3+R()*4,dur:.45+R()*.2,del:R()*.03,sz:2+R()*2,sq:i%2===0,rot:(R()-.5)*120,
    col:b===2?'var(--rec-dot)':FCOL[Math.floor(R()*4)]})}}})();
function particles(v,n,u,live){var L=PF[n],i;for(i=0;i<v.fx.length;i++){var e=v.fx[i],q=L[i];
  if(!q||!live){e.style.opacity='0';continue}
  var k=(u-q.del)/q.dur;if(k<=0||k>=1){e.style.opacity='0';continue}
  var m=POUT(k),r=q.r0+q.d*m,x=q.c*r,y=q.s*r+q.g*k*k,o=k<.35?1:1-EOUT((k-.35)/.65),sc=(1-.4*m)*q.sz/3;
  e.style.background=q.col;e.style.borderRadius=q.sq?'.5px':'50%';e.style.opacity=o.toFixed(3);
  e.style.transform='translate('+x.toFixed(2)+'px,'+y.toFixed(2)+'px) rotate('+(q.sq?q.rot*(.3+m):0).toFixed(1)+'deg) scale('+sc.toFixed(3)+')'}}
var N=3,END=3,HOLD=.7,TOT=END+HOLD,HIDE=END-.2,C=264,RM_RING=88,XF=.12;
/* uma tela 09: guarda os nós que o tempo move */
function bind(root){return {root:root,pop:root.querySelector('.cg-pop'),kc:root.querySelector('.cd .kc'),bs:root.querySelectorAll('.cd .kc>span>b'),
  arc:root.querySelector('.cd-ring .arc'),fx:root.querySelectorAll('.cg-fx>i'),rip:root.querySelector('.cg-rip'),gone:root.querySelector('.cg-gone')}}
/* render puro em t (0 … TOT). rd = movimento reduzido */
function render(v,t,rd){
  var n=Math.min(N-1,Math.max(0,Math.floor(t))),u=t-n,i,y=0,last=t>=N-1,col=last&&!rd?'var(--rec-dot)':'var(--focus)';
  var hidden=t>=HIDE;
  v.pop.style.visibility=hidden?'hidden':'visible';v.gone.hidden=!hidden;
  v.kc.setAttribute('aria-label','Recording starts in '+(N-n));
  if(rd){
    /* §4.3: nada se move, anel parado a dois terços; §5: o número só cruza (120 ms linear, inferido) */
    v.kc.style.transform='translateY(0)';v.kc.style.translate='0px';v.kc.style.rotate='0deg';v.arc.style.strokeDashoffset=RM_RING;v.arc.style.stroke='var(--focus)';v.rip.style.opacity='0';for(i=0;i<v.fx.length;i++)v.fx[i].style.opacity='0';
    for(i=0;i<N;i++){var o=0;if(i===n)o=n>0?clamp(u/XF):1;else if(i===n-1)o=1-clamp(u/XF);v.bs[i].style.opacity=o.toFixed(3);v.bs[i].style.transform='none'}
    return}
  /* kr-cd-tap: 0 → 2 px até 12 %, volta até 45 %, ease em cada trecho */
  if(u<.12)y=2*EASE(u/.12);else if(u<.45)y=2*(1-EASE((u-.12)/.33));
  v.kc.style.transform='translateY('+y.toFixed(3)+'px)';
  /* kr-cd-shake: translate e rotate individuais, por cima do press, a cada número */
  var on3=t<END;v.kc.style.transformOrigin='50% 50%';
  v.kc.style.translate=(on3?shake(u,SHX):0).toFixed(3)+'px';v.kc.style.rotate=(on3?shake(u,SHR):0).toFixed(3)+'deg';
  /* kr-cd-digit: só o número da batida aparece; 1,25 → 1 nos primeiros 300 ms (10 % de 3 s), ease; sai num corte */
  for(i=0;i<N;i++){var on=i===n&&t<END,s=on&&u<.3?1.25-.25*EASE(u/.3):1;v.bs[i].style.opacity=on?'1':'0';v.bs[i].style.transform='scale('+s.toFixed(4)+')'}
  if(t>=END){v.bs[N-1].style.opacity='1'}
  /* kr-cd-ring: o anel enche do topo em 1 s, linear */
  v.arc.style.strokeDashoffset=(t>=END?0:C*(1-u)).toFixed(2);v.arc.style.stroke=col;
  /* aprovado em 2026-12-10: partículas a cada vibração, puras em t */
  particles(v,n,u,t<END);
  /* kr-cd-ripple (antes; escondida desde a aprovação de 2026-12-10): aro de 2 px, 1 → 1,45, ,45 → 0, 1 s ease-out */
  var p=EOUT(clamp(u));v.rip.style.borderColor=col;v.rip.style.opacity=t>=END?'0':(.45*(1-p)).toFixed(3);v.rip.style.transform='scale('+(1+.45*p).toFixed(4)+')';
}
var views=[].map.call(host.querySelectorAll('.cg-stage,.cg-real'),bind);
var seek=host.querySelector('.cg-seek'),lab=host.querySelector('.cg-time'),play=host.querySelector('.cg-play'),again=host.querySelector('.cg-again'),
  rate=host.querySelector('.cg-rate'),rm=host.querySelector('.cg-rm'),sim=document.getElementById('cg-sim'),mono=document.getElementById('cg-mono'),
  box=host.querySelector('.cg-stage');
var PLAY='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>',
  PAUSE='<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/><rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>';
var mq=matchMedia('(prefers-reduced-motion: reduce)');
function reduced(){return mq.matches||(sim&&sim.checked)}
var p={t:0,on:true,seen:false,last:null,rate:1};
function draw(){var rd=reduced();views.forEach(function(v){render(v,p.t,rd)});seek.value=p.t.toFixed(2);lab.textContent=p.t.toFixed(2).replace('.',',')+' s'}
function setOn(v){p.on=v;play.innerHTML=v?PAUSE:PLAY;play.setAttribute('aria-label',v?'Pausar':'Tocar');p.last=null}
play.addEventListener('click',function(){setOn(!p.on)});
again.addEventListener('click',function(){p.t=0;setOn(true);draw()});
rate.addEventListener('click',function(){p.rate=p.rate===1?.25:1;rate.setAttribute('aria-pressed',p.rate<1?'true':'false')});
seek.addEventListener('input',function(){p.t=parseFloat(seek.value);setOn(false);draw()});
host.querySelectorAll('.cg-at').forEach(function(b){b.addEventListener('click',function(){p.t=Math.min(TOT,parseFloat(b.dataset.t)+.001);setOn(false);draw()})});
function reset(){var rd=reduced();p.t=0;setOn(true);
  rm.hidden=!rd;if(rd)rm.textContent='Movimento reduzido: tecla parada e sem partículas; o número troca num cruzamento de 120 ms.';draw()}
if(sim)sim.addEventListener('change',reset);
mq.addEventListener&&mq.addEventListener('change',reset);
if(mono)mono.addEventListener('change',function(){host.classList.toggle('cg-mono',mono.checked)});
new IntersectionObserver(function(en){p.seen=en[0].isIntersecting}).observe(box);
function tick(ts){if(p.on&&p.seen&&!document.hidden){if(p.last!==null){p.t+=(ts-p.last)/1000*p.rate;if(p.t>TOT)p.t%=TOT}p.last=ts;draw()}else p.last=null;requestAnimationFrame(tick)}
reset();requestAnimationFrame(tick);
/* gancho para conferência (Chrome headless): para num instante */
host.cgSeek=function(t,rd){if(sim&&rd!==undefined)sim.checked=!!rd;p.t=t;setOn(false);draw()};
})();
'''


def script():
    return '<script>' + JS + '</script>'
