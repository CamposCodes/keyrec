"""Proposta: três interruptores do zero (pedido do Gabriel, 2026-12-06). Gera proposta-interruptor.html ao lado.

Uso: python docs/design/revisao-telas/proposta_interruptor.py
Proposta para o Gabriel escolher; nada aqui é decisão até entrar no DESIGN_SPEC e no MARCA.md.

Estruturas tiradas de três componentes do Uiverse (MIT; código em github.com/uiverse-io/galaxy, Toggle-switches/):
  1. Pradeepsaranbishnoi/honest-penguin-58: uma peça retangular numa placa, com uma lâmpada ao lado que acende.
  2. r7chardgh/dry-rabbit-69: um rocker de duas metades; a metade apertada fica embaixo e a sua legenda acende.
  3. njesenberger/brave-firefox-90: uma alavanca vista de lado sobre uma base, cuja janela acende quando liga
     (no KEYREC: o pino do PinSwitch de hoje, visto de lado, e uma fenda de luz discreta na base).
O estilo é o do KEYREC: as teclas de PBT path-traced do sistema (o mesmo nine-slice das teclas screen, window e
region), o poço rebaixado das telas (surface-sunken), o verde do LED como "ligado", Sora minúscula nas legendas, e a
alavanca renderizada no mesmo pipeline das teclas e dos knobs (docs/design/keycaps/hw7.py).
"""
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
GEN = HERE.parent / 'design-system' / 'gerador-fluxos'
sys.path.insert(0, str(GEN))
sys.path.insert(0, str(GEN.parent / 'gerador-hardware'))
import render  # noqa: E402
import screens  # noqa: E402
import hwkit  # noqa: E402

HW = '../keycaps/hw'
META = json.loads((HERE.parent / 'keycaps' / 'hw' / 'alav-meta.json').read_text())
PBOX = json.loads((HERE.parent / 'keycaps' / 'hw' / 'parede-meta.json').read_text())['box']   # a placa dentro do sprite do interruptor

CSS = r'''
:root{--ease-out-strong:cubic-bezier(0.23,1,0.32,1)}
/* ===== comum aos três: um <button role="switch">, foco, desativado ===== */
.sw{position:relative;display:inline-flex;align-items:center;flex:none;box-sizing:border-box;border:0;margin:0;padding:0;background:none;
 font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;vertical-align:middle;user-select:none}
.sw:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.sw:disabled{opacity:.4;cursor:default}
/* a luz de estado: a mesma receita da luz do pino (v1.6.4). Apagada: lente text-secondary 18 % com aro a 80 %. Acesa: verde do LED, aro escuro, brilho */
.sw .lamp{display:block;flex:none;box-sizing:border-box;width:var(--l);height:var(--l);border-radius:50%;
 border:1px solid color-mix(in srgb,var(--text-secondary) 80%,transparent);background:color-mix(in srgb,var(--text-secondary) 18%,transparent);
 transition:background-color var(--duration-instant) var(--ease-out-strong),border-color var(--duration-instant) var(--ease-out-strong),box-shadow var(--duration-instant) var(--ease-out-strong)}
.sw[aria-checked="true"]:not(:disabled) .lamp{border-color:color-mix(in srgb,var(--meter-low) 45%,var(--text-on-light,#2A2A2A));background:var(--meter-low);
 box-shadow:0 0 6px 1px var(--meter-low);transition-duration:var(--duration-fast)}
/* a tecla: o sprite das teclas do sistema. Travada = 2 px abaixo, sombra curta, brilho .93 (o "active" das teclas) */
.sw .kc{min-width:0;cursor:inherit;transition:transform var(--duration-release) var(--ease-spring),filter var(--duration-fast) var(--ease-out)}
.sw .kc.down{transform:translateY(2px);filter:brightness(.93) drop-shadow(0 1px 1px rgba(0,0,0,.35));transition-duration:90ms;transition-timing-function:var(--ease-out-strong)}
.sw:disabled .kc{filter:drop-shadow(0 3px 3px rgba(0,0,0,.28))}
.sw:disabled .kc.down{filter:brightness(.93) drop-shadow(0 1px 1px rgba(0,0,0,.35))}

/* ===== 1 · interruptor de parede (estrutura do honest-penguin: placa e tecla basculante) =====
   placa e tecla no PBT das teclas, sem lâmpada ao lado nem moldura; a luz é uma linha sob a ponta levantada da tecla.
   Cinco quadros path-traced (keycaps/hw8.py), ±16°: 0 = em cima para fora (desligado), 4 = em cima apertado (ligado), 4l = ligado com a linha acesa */
.sw1{--s:%S1%px;width:calc(var(--s)*%PW%);height:calc(var(--s)*%PH%);border-radius:calc(var(--s)*.1);
 --p0:url(%HW%/parede-w-0.webp);--p1:url(%HW%/parede-w-1.webp);--p2:url(%HW%/parede-w-2.webp);--p3:url(%HW%/parede-w-3.webp);
 --p4:url(%HW%/parede-w-4.webp);--pl:url(%HW%/parede-w-4l.webp)}
[data-theme="dark"] .sw1{--p0:url(%HW%/parede-d-0.webp);--p1:url(%HW%/parede-d-1.webp);--p2:url(%HW%/parede-d-2.webp);--p3:url(%HW%/parede-d-3.webp);
 --p4:url(%HW%/parede-d-4.webp);--pl:url(%HW%/parede-d-4l.webp)}
.sw1.md{--s:%S2%px}
.sw1 .pl{position:absolute;inset:0;filter:drop-shadow(0 3px 3px rgba(0,0,0,.28))}
[data-theme="dark"] .sw1 .pl{filter:drop-shadow(0 0 .6px rgba(255,255,255,.3)) drop-shadow(0 3px 4px rgba(0,0,0,.5))}
.sw1 .f{position:absolute;left:calc(var(--s)*-%PX0%);top:calc(var(--s)*-%PY0%);width:var(--s);height:var(--s);opacity:0;
 background-position:center;background-size:100% 100%;background-repeat:no-repeat}
.sw1 .f0{background-image:var(--p0)}.sw1 .f1{background-image:var(--p1)}.sw1 .f2{background-image:var(--p2)}
.sw1 .f3{background-image:var(--p3)}.sw1 .f4{background-image:var(--p4)}.sw1 .lit{background-image:var(--pl);transition:opacity 60ms var(--ease-out-strong)}
.sw1[data-f="0"] .f0,.sw1[data-f="1"] .f1,.sw1[data-f="2"] .f2,.sw1[data-f="3"] .f3,.sw1[data-f="4"] .f4{opacity:1}
.sw1[data-f="4"][aria-checked="true"]:not(:disabled) .lit{opacity:1;transition-duration:120ms}
.sw1:focus-visible{outline-offset:3px}

/* ===== 2 · rocker o | i (estrutura do dry-rabbit: duas metades, a apertada fica embaixo e acende) ===== */
.sw2{--kh:20px;--w:22px;--l:4px;height:28px;gap:2px;padding:0 3px;border-radius:9px;background:var(--surface-sunken);box-shadow:var(--shadow-well)}
.sw2.md{--kh:30px;--w:32px;--l:5px;height:40px;gap:3px;padding:0 4px;border-radius:12px}
.sw2 .kc{--h:var(--kh);width:var(--w);padding:0 0 calc(var(--h)*.2);font-size:9px;font-weight:400;letter-spacing:0}
.sw2.md .kc{font-size:11px;font-weight:300}
.sw2 .lamp{position:absolute;z-index:2;top:15%;right:17%}
/* a lâmpada fica na face da tecla, mais clara que o poço, e a tecla travada escurece tudo para .93: o aro aceso desce
   para 40 % de verde para segurar 3:1 sobre ela (45 % daria 2,99:1) */
.sw2[aria-checked="true"]:not(:disabled) .lamp{border-color:color-mix(in srgb,var(--meter-low) 40%,var(--text-on-light,#2A2A2A))}

/* ===== 3 · alavanca de lado (estrutura do brave-firefox: alavanca sobre uma base que acende; o pino é o do PinSwitch) ===== */
.sw3{--s:40px;width:calc(var(--s)*.91);height:calc(var(--s)*.75);touch-action:none;border-radius:calc(var(--s)*.12);
 --base:url(%HW%/alav-base-w.webp);--base-on:url(%HW%/alav-base-w-on.webp)}
[data-theme="dark"] .sw3{--base:url(%HW%/alav-base-d.webp);--base-on:url(%HW%/alav-base-d-on.webp)}
.sw3.md{--s:64px}
.sw3>i{position:absolute;left:calc(var(--s)*-.045);top:calc(var(--s)*-%TOP%);width:var(--s);height:var(--s);pointer-events:none;background-position:center;background-size:100% 100%;background-repeat:no-repeat}
.sw3 .arm{transform-origin:50% %PIVOT%;transform:rotate(-26deg);filter:drop-shadow(0 2px 2px rgba(0,0,0,.22));
 transition:transform 260ms var(--ease-spring)}
.sw3 .arm>i{position:absolute;inset:0;background-position:center;background-size:100% 100%;background-repeat:no-repeat}
.sw3 .grip{background-image:url(%HW%/alav-pino.webp)}
.sw3 .base{background-image:var(--base);filter:drop-shadow(0 3px 3px rgba(0,0,0,.28))}
[data-theme="dark"] .sw3 .base{filter:drop-shadow(0 0 .6px rgba(255,255,255,.3)) drop-shadow(0 3px 4px rgba(0,0,0,.5))}
/* a fenda acende quando a alavanca assenta (quase no fim da mola) e apaga assim que ela sai */
.sw3 .glow{background-image:var(--base-on);opacity:0;transition:opacity var(--duration-instant) var(--ease-out-strong)}
.sw3[aria-checked="true"] .arm{transform:rotate(26deg)}
.sw3[aria-checked="true"]:not(:disabled) .glow{opacity:1;transition:opacity var(--duration-fast) var(--ease-out-strong) 150ms}
.sw3.grab{cursor:grabbing}
.sw3:focus-visible{outline-offset:3px}

/* teclado e movimento reduzido: troca na hora, sem caminho */
.sw.instant *,.sw.instant *::after{transition:none!important}
@media (prefers-reduced-motion:reduce){.sw *,.sw .kc,.sw .lamp{transition:none!important}}
@media (forced-colors:active){
 .sw .lamp{border-color:CanvasText;background:Canvas;box-shadow:none}
 .sw[aria-checked="true"]:not(:disabled) .lamp{background:Highlight;border-color:Highlight}
 .sw2{border:1px solid CanvasText}.sw1{outline:1px solid CanvasText}}
'''.replace('%HW%', HW).replace('%PIVOT%', f'{META["pivot"][1] * 100:.2f}%') \
   .replace('%TOP%', f'{META["top"][1]:.3f}') \
   .replace('%PW%', f'{PBOX[2] - PBOX[0]:.4f}').replace('%PH%', f'{PBOX[3] - PBOX[1]:.4f}') \
   .replace('%PX0%', f'{PBOX[0]:.4f}').replace('%S1%', f'{24 / (PBOX[3] - PBOX[1]):.2f}').replace('%S2%', f'{34 / (PBOX[3] - PBOX[1]):.2f}').replace('%PY0%', f'{PBOX[1]:.4f}')

# Comportamento. Resposta no pointerdown (a tecla desce na hora); o estado muda no pointerup. Teclado: troca na hora.
# Alavanca: arrasto 1:1 com captura, elástico nas pontas, projeção da velocidade na soltura (como o knob).
JS = r'''
(function(){
var rm=matchMedia('(prefers-reduced-motion: reduce)');
function instant(el){el.classList.add('instant');requestAnimationFrame(function(){requestAnimationFrame(function(){el.classList.remove('instant')})})}
function set(el,on){el.setAttribute('aria-checked',on?'true':'false');paint(el)}
function paint(el){
 var on=el.getAttribute('aria-checked')==='true',d=el.dataset.down;
 if(el.classList.contains('sw1'))walk(el,d==='1'?2:(on?4:0));
 if(el.classList.contains('sw2')){
  var o=el.querySelector('.o'),i=el.querySelector('.i');
  var di=d?d==='i':on; o.classList.toggle('down',!di); i.classList.toggle('down',di)}
}
// o interruptor de parede: no toque a ponta levantada desce até nivelar (quadro do meio); na soltura estala para o outro lado,
// 24 ms por quadro; teclado e movimento reduzido trocam na hora
function walk(el,t){clearInterval(el._w);var f=+el.dataset.f;
 if(el.classList.contains('instant')||rm.matches||isNaN(f)){el.dataset.f=t;return}
 function step(){if(f===t){clearInterval(el._w);return}f+=f<t?1:-1;el.dataset.f=f}step();el._w=setInterval(step,24)}
function inside(el,e,pad){var r=el.getBoundingClientRect();return e.clientX>r.left-pad&&e.clientX<r.right+pad&&e.clientY>r.top-pad&&e.clientY<r.bottom+pad}
document.querySelectorAll('.sw').forEach(function(el){
 paint(el);
 el.addEventListener('click',function(e){if(el.disabled||e.detail!==0)return;instant(el);set(el,el.getAttribute('aria-checked')!=='true')});
 if(el.classList.contains('sw3'))return lever(el);
 el.addEventListener('pointerdown',function(e){
  if(el.disabled||e.button!==0)return;el.setPointerCapture(e.pointerId);
  el.dataset.down=el.classList.contains('sw2')?(e.clientX<el.getBoundingClientRect().left+el.offsetWidth/2?'o':'i'):'1';paint(el)});
 el.addEventListener('pointermove',function(e){
  if(!el.dataset.down||!el.classList.contains('sw2'))return;
  var h=e.clientX<el.getBoundingClientRect().left+el.offsetWidth/2?'o':'i';if(h!==el.dataset.down){el.dataset.down=h;paint(el)}});
 function end(e,commit){
  if(!el.dataset.down)return;var d=el.dataset.down;delete el.dataset.down;
  if(commit&&inside(el,e,10)){
   if(el.classList.contains('sw2'))set(el,d==='i');else set(el,el.getAttribute('aria-checked')!=='true')}
  paint(el)}
 el.addEventListener('pointerup',function(e){end(e,true)});
 el.addEventListener('pointercancel',function(e){end(e,false)});
});
function lever(el){
 var ROD=%ROD%,arm=el.querySelector('.arm'),A=26,st=null;
 function angle(){var m=getComputedStyle(arm).transform;if(!m||m==='none')return 0;var v=m.split('(')[1].split(')')[0].split(',');return Math.atan2(+v[1],+v[0])*180/Math.PI}
 function put(a,ms){var t=ms?'transform '+ms+'ms var(--ease-out-strong)':'none';arm.style.transition=t;
  arm.style.transform='rotate('+a+'deg)'}
 function free(){arm.style.transition=arm.style.transform=''}
 function band(a){var o=Math.abs(a)-A;if(o<=0)return a;return Math.sign(a)*(A+o*.55/(1+.55*o/A))}
 el.addEventListener('pointerdown',function(e){
  if(el.disabled||e.button!==0)return;el.setPointerCapture(e.pointerId);
  var a0=angle(),on=el.getAttribute('aria-checked')==='true';
  // 1:1: o meio do serrilhado acompanha o ponteiro na horizontal (graus por px = 1 rad / distância do pivô em px)
  st={x:e.clientX,a0:a0,drag:false,hist:[[e.timeStamp,a0]],k:57.2958/(ROD*el.offsetHeight/.75)};
  if(!rm.matches)put(a0+(on?-4:4),90)});                 // a alavanca cede um pouco na direção do toque
 el.addEventListener('pointermove',function(e){
  if(!st)return;var dx=e.clientX-st.x;
  // passados 3 px o arrasto começa de onde a alavanca está, sem salto
  if(!st.drag){if(Math.abs(dx)<3)return;st.drag=true;el.classList.add('grab');st.x=e.clientX;st.a0=angle();dx=0}
  var a=band(st.a0+dx*st.k);put(a,0);st.hist.push([e.timeStamp,a]);if(st.hist.length>5)st.hist.shift()});
 function end(e,commit){
  if(!st)return;var s=st;st=null;el.classList.remove('grab');
  if(!commit){free();return}
  var on=el.getAttribute('aria-checked')==='true';
  if(!s.drag){if(inside(el,e,10))on=!on}
  else{var h=s.hist,a=h[h.length-1][1],dt=(h[h.length-1][0]-h[0][0])/1000||1,v=(a-h[0][1])/dt;
   var proj=a+(v/1000)*.99/(1-.99);on=proj>0}
  if(rm.matches)instant(el);
  free();set(el,on)}
 el.addEventListener('pointerup',function(e){end(e,true)});
 el.addEventListener('pointercancel',function(e){end(e,false)});
}
})();
'''
JS = JS.replace('%ROD%', f'{META["pivot"][1] - META["grip"][1]:.4f}')   # do pivô ao meio do serrilhado, em fração do sprite


def sw(kind, on, label='Switch', md=False, disabled=False, focus=False):
    c = f'sw sw{kind}' + (' md' if md else '')
    attrs = (f'type="button" class="{c}" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{label}"'
             + (' disabled' if disabled else '') + (' style="outline:2px solid var(--focus);outline-offset:2px"' if focus else ''))
    if kind == 1:
        inner = '<span class="pl">' + ''.join(f'<i class="f f{i}"></i>' for i in range(5)) + '<i class="f lit"></i></span>'
        attrs += f' data-f="{4 if on else 0}"'
    elif kind == 2:
        inner = (f'<span class="kc o{"" if on else " down"}"><span>o</span></span>'
                 f'<span class="kc i{" down" if on else ""}"><span>i</span><i class="lamp"></i></span>')
    else:
        inner = '<i class="arm"><i class="grip"></i></i><i class="base"></i><i class="glow"></i>'
    return f'<button {attrs}>{inner}</button>'


KINDS = {
    1: ('Interruptor de parede', 'honest-penguin-58',
        'O interruptor de luz de casa: uma placa com uma tecla grande que bascula, a estrutura da referência. '
        'Placa e tecla são do PBT das teclas (branco no claro, escuro no escuro), a tecla um pouco mais brilhante, como plástico moldado. '
        'Sem lâmpada ao lado e sem moldura em volta da tecla: a luz é uma linha fina na placa, logo abaixo da ponta de baixo, '
        'que acende no verde do LED quando essa ponta se levanta, como luz escapando pela sombra da tecla. '
        'A tecla bascula 16° para cada lado, o dobro da primeira versão, então ligado e desligado se leem de longe. '
        'Ligado é a parte de cima apertada, como na maioria das casas. Ao tocar, a ponta levantada já desce até nivelar; '
        'ao soltar, a tecla estala para o outro lado e a linha acende quando ela assenta. Renderizado no mesmo pipeline das teclas (keycaps/hw8.py).'),
    2: ('Rocker o | i', 'dry-rabbit-69',
        'Da referência ficou a estrutura: um rocker de duas metades, em que a metade apertada fica embaixo e a sua legenda acende. '
        'No KEYREC as metades são duas teclas do sistema dentro do poço, com as legendas o e i (os símbolos de desligado e ligado das chaves de força). '
        'A metade apertada desce 2 px e a outra sobe, como uma gangorra; o i ligado acende o LED verde no canto, como a tecla de modo escolhida. '
        'Dá para apertar a metade que se quer ou arrastar de um lado para o outro.'),
    3: ('Alavanca de lado', 'brave-firefox-90',
        'Da referência ficou a estrutura: uma alavanca vista de lado, presa numa base em pílula que acende quando liga. '
        'A alavanca é o pino do PinSwitch de hoje, o mesmo serrilhado de alumínio, agora visto de lado; a base é de PBT das teclas '
        '(branca no claro, escura no escuro). A luz é uma fenda fina rente à base, com um aro preto finíssimo em volta e sem vidro aparente: apagada é um sulco '
        'do mesmo plástico, acesa é um fio de verde do LED com um halo curto. '
        'Renderizada no mesmo pipeline das teclas e dos knobs; o pino gira com a mola do sistema e dá para arrastar.'),
}

PAGE_CSS = r'''
@font-face{font-family:Sora;src:url(../../../src/renderer/assets/fonts/sora-latin-wght-normal.woff2)}
@font-face{font-family:"DM Mono";src:url(../../../src/renderer/assets/fonts/dm-mono-latin-400-normal.woff2)}
html{background:#d9d8d5;color-scheme:light}body{margin:0;padding:44px 48px 72px;font-family:Sora,sans-serif;color:#1c1c1e;max-width:1180px}
::selection{background:color-mix(in srgb,#2F6BFF 24%,transparent)}
h1{font:500 24px/30px Sora,sans-serif;margin:0 0 10px;letter-spacing:-.015em}
h2{font:500 17px/22px Sora,sans-serif;margin:0 0 8px;letter-spacing:-.005em}
h3,h2.sub{font:500 13px/18px Sora,sans-serif;margin:28px 0 10px;color:#45454a;letter-spacing:0}
p{margin:0}p.lede{font-size:14px;line-height:22px;color:#45454a;max-width:68ch}
p.note{font-size:13px;line-height:20px;color:#45454a;max-width:72ch;margin:0 0 18px}
.src{font:400 12px/16px "DM Mono",monospace;color:#5e5e63}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.stage{border-radius:14px;padding:20px 22px;background:var(--surface-popup-solid);color:var(--text-primary);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.stage .cap{font:400 11px/14px "DM Mono",monospace;color:var(--text-secondary);margin-bottom:14px}
table.spec{border-collapse:collapse}
table.spec th{font:400 11px/14px "DM Mono",monospace;color:var(--text-secondary);text-align:center;padding:0 16px 12px;font-weight:400}
table.spec td{text-align:center;padding:12px 16px;height:56px}
table.spec td.r{text-align:left;padding-left:0;font:400 11px/14px "DM Mono",monospace;color:var(--text-secondary)}
.zoom{display:flex;gap:72px;align-items:flex-end;justify-content:center;padding:6px 0 4px}
.zoom .z{display:block;zoom:3}
.zoom figure{margin:0;display:grid;justify-items:center;gap:12px}
.zoom figcaption{font:400 12px/16px "DM Mono",monospace;color:var(--text-secondary)}
.ctx{display:grid;grid-template-columns:repeat(2,max-content);gap:16px;align-items:start}
.ctx .stage{padding:16px}
.lineup{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
.lineup .stage{display:grid;justify-items:center;align-content:start;gap:14px;padding:18px 16px 22px}
.lineup .row{display:flex;gap:26px;align-items:center;min-height:56px}
.lineup .lbl{font:500 13px/18px Sora,sans-serif}
.variant{margin-top:72px}
.variant .head{display:flex;align-items:baseline;gap:14px;margin-bottom:6px}
table.t{border-collapse:collapse;font-size:13px;line-height:20px;width:100%;margin-top:8px}
table.t th,table.t td{text-align:left;vertical-align:top;padding:10px 14px 10px 0;border-top:1px solid rgba(0,0,0,.1)}
table.t th{font-weight:500;width:200px}
table.t code{font:400 12px "DM Mono",monospace}
section.common{margin-top:72px}
.stage{overflow-x:auto}
@media (max-width:760px){
 body{padding:28px 16px 48px}h1{font-size:22px;line-height:28px}
 .pair{grid-template-columns:minmax(0,1fr)}.lineup{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
 .lineup .row{gap:16px}.lineup .stage{padding:14px 10px 18px}
 .ctx{grid-template-columns:minmax(0,1fr)}.zoom{gap:28px}.zoom .z{zoom:2}
 table.spec th,table.spec td{padding-left:8px;padding-right:8px}
 table.t th{width:auto;display:block;padding-bottom:0}table.t td{display:block;padding-top:4px}
 .variant,section.common{margin-top:48px}.variant .head{flex-wrap:wrap;gap:4px 12px}}
'''

COLS = [('desligado', dict(on=False)), ('ligado', dict(on=True)), ('desativado', dict(on=True, disabled=True)),
        ('foco', dict(on=True, focus=True))]


def themed(theme, inner, cap):
    return f'<div class="stage" data-theme="{theme}"><div class="cap">{cap}</div>{inner}</div>'


def spec(kind):
    head = '<tr><th></th>' + ''.join(f'<th>{n}</th>' for n, _ in COLS) + '</tr>'
    rows = ''.join(f'<tr><td class="r">{lab}</td>' + ''.join(f'<td>{sw(kind, md=md, **kw)}</td>' for _, kw in COLS) + '</tr>'
                   for lab, md in (('sm', False), ('md', True)))
    return f'<table class="spec">{head}{rows}</table>'


def zoom(kind):
    return '<div class="zoom">' + ''.join(
        f'<figure><span class="z">{sw(kind, md=True, **kw)}</span><figcaption>{n}</figcaption></figure>' for n, kw in COLS[:2]) + '</div>'


def with_kind(kind, fn, *a, **kw):
    old = screens.toggle
    screens.toggle = lambda on=True, disabled=False, label='Switch', md=False: sw(kind, on, label, md=md, disabled=disabled)
    try:
        return fn(*a, **kw)
    finally:
        screens.toggle = old


def ctx(kind):
    wrap = lambda th, h, c: f'<div class="stage" data-theme="{th}"><div class="cap">{c}</div><div class="fx-ui">{h}</div></div>'
    return ('<div class="ctx">'
            + wrap('light', with_kind(kind, screens.idle, sys_on=False), 'Idle · claro')
            + wrap('dark', with_kind(kind, screens.idle, sys_on=False), 'Idle · escuro')
            + wrap('light', with_kind(kind, screens.sources), 'Fontes · claro')
            + wrap('dark', with_kind(kind, screens.sources), 'Fontes · escuro')
            + wrap('light', with_kind(kind, screens.settings), 'Configurações · claro')
            + wrap('dark', with_kind(kind, screens.settings), 'Configurações · escuro') + '</div>')


def lineup(theme):
    today = (f'<div class="stage" data-theme="{theme}"><span class="lbl">Hoje · pino</span>'
             f'<div class="row">{hwkit.pin(False, "Switch", md=True, static=True)}{hwkit.pin(True, "Switch", md=True, static=True)}</div></div>')
    cells = ''.join(f'<div class="stage" data-theme="{theme}"><span class="lbl">{k} · {name}</span>'
                    f'<div class="row">{sw(k, False, md=True)}{sw(k, True, md=True)}</div></div>' for k, (name, _, _) in KINDS.items())
    return f'<div class="lineup">{today}{cells}</div>'


COMMON = [
    ('Material', 'As teclas são o sprite path-traced das teclas do sistema, com o mesmo nine-slice das teclas screen, window e region. '
                 'A alavanca é nova, mas sai do mesmo render, com a mesma câmera, as mesmas luzes e o mesmo pós: base no PBT das teclas, '
                 'e o pino do PinSwitch de hoje. Nenhuma cor nova.'),
    ('Ligado é verde', 'Os três acendem o verde do LED (<code>--meter-low</code>), o mesmo das teclas travadas, do pino e da faixa verde dos medidores. '
                       'Na 1 é uma linha fina sob a ponta de baixo da tecla, que só aparece quando ela se levanta. '
                       'Na 2 é o LED de 4 px no canto da tecla i. Na 3 é a fenda fina da base, mais discreta que as outras. Laranja continua sendo ação e vermelho continua sendo REC.'),
    ('Movimento', 'A tecla da 1 desce até nivelar no toque e, na soltura, estala para o outro lado em menos de 50 ms, sem mola, como um interruptor de verdade; a linha acende em 120 ms e apaga em 60 ms. Na 2, o das teclas: apertar desce 2 px em 90 ms (<code>easing.outStrong</code>) e soltar volta com a mola curta do sistema '
                  '(200 ms, <code>easing.spring</code>). A resposta vem no toque, não na soltura. A alavanca gira com a mesma mola em 260 ms '
                  'e cede 4° quando é tocada; arrastada, segue o dedo 1:1, resiste nas pontas e, na soltura, a velocidade escolhe o lado, como no knob. '
                  'A luz acende quando a peça assenta (140 ms) e apaga assim que ela sai (80 ms).'),
    ('Teclado e acessibilidade', 'Cada um é um único <code>&lt;button role="switch"&gt;</code> com <code>aria-checked</code>. Espaço e Enter trocam na hora, sem animação. '
                                 'Movimento reduzido: troca na hora. O estado nunca depende só da cor: a ponta da tecla apertada, a metade apertada '
                                 'e o lado da alavanca carregam o estado junto com a luz. Desativado: opacidade .4 e luz apagada.'),
    ('Tamanho', 'Como combinado, as peças podem crescer além do pino: sm 18×24 (1, em pé como um interruptor de parede), 52×28 (2) e 36×30 (3); md 26×34, 75×40 e 58×48. '
                'Cabem nas linhas de 32 px do Idle e de 36 px das Configurações; o nome do dispositivo encurta com reticências.'),
    ('API', 'A mesma do PinSwitch: <code>v-model</code>, <code>label</code>, <code>size</code> sm ou md, <code>disabled</code> e <code>led</code>.'),
]

OPEN = [
    ('Versão 1', 'O sentido: ligado com a parte de cima apertada, o mais comum no Brasil. Dá para inverter sem novo render, trocando a ordem dos quadros. '
                 'A linha de luz é renderizada, como a fenda da 3, e não usa a receita CSS da luz do pino.'),
    ('Versão 2', 'Nas Configurações, o rocker de duas teclas fica perto dos atalhos (⌘ ⇧ r), que também são teclas. O poço em volta e o LED separam os dois, '
                 'mas vale olhar se "o i" não lê como um atalho.'),
    ('Versão 3', 'A alavanca é a única peça vista de lado num sistema visto de cima; as teclas e os knobs têm a mesma luz, então o conjunto fecha, '
                 'mas é a que mais muda o desenho das linhas.'),
    ('As três', 'A prop <code>led</code>: na 2 ela pode esconder o LED; na 1 e na 3 a luz faz parte da peça (a linha sob a tecla e a fenda da base) e fica sempre. '
                'As baselines do Playwright que mudam (app-views, hardware pin-*, composite) só serão listadas depois da escolha.'),
]


def build():
    rows = lambda items: ''.join(f'<tr><th>{a}</th><td>{b}</td></tr>' for a, b in items)
    html = ('<h1>Três interruptores</h1>'
            '<p class="lede">Feitos do zero a partir da estrutura de três componentes que você mandou, e desenhados com o material, a luz e o movimento '
            'do KEYREC: a tecla de PBT, o verde do LED como ligado e a mola curta das teclas. Todos funcionam nesta página: clique, arraste a alavanca '
            'ou use Tab e Espaço.</p>'
            '<h2 class="sub">Os três ao lado do pino de hoje</h2>' + lineup('light') + '<div style="height:16px"></div>' + lineup('dark'))
    for k, (name, src, text) in KINDS.items():
        html += (f'<section class="variant"><div class="head"><h2>Versão {k} · {name}</h2><span class="src">estrutura: {src}</span></div>'
                 f'<p class="note">{text}</p>'
                 f'<div class="pair">{themed("light", spec(k), "estados · claro")}{themed("dark", spec(k), "estados · escuro")}</div>'
                 f'<div class="pair" style="margin-top:16px">{themed("light", zoom(k), "ampliado 3× · claro")}{themed("dark", zoom(k), "ampliado 3× · escuro")}</div>'
                 f'<h3>Nas telas</h3>{ctx(k)}</section>')
    html += f'<section class="common"><h2>O que os três têm em comum</h2><table class="t">{rows(COMMON)}</table></section>'
    html += f'<section class="common"><h2>Em aberto</h2><table class="t">{rows(OPEN)}</table></section>'
    return ('<!doctype html><html lang="pt-BR" data-theme="light"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1"><title>KEYREC · Três interruptores</title>'
            f'<style>{render.tokens_css()}</style><style>{render.CSS}</style><style>{CSS}</style><style>{PAGE_CSS}</style>'
            f'</head><body>{html}<script>{JS}</script></body></html>')


if __name__ == '__main__':
    out = HERE / 'proposta-interruptor.html'
    out.write_text(build(), encoding='utf-8')
    print(out, f'{out.stat().st_size // 1024} KB')
