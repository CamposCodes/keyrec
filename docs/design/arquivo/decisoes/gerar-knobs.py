import base64, json, pathlib, re, sys

S = pathlib.Path(sys.argv[1])
P = S / 'v13/project'
css = (P / 'components/bundle.css').read_text(encoding='utf-8')
t = json.loads((P / 'tokens.json').read_text(encoding='utf-8'))
meta = json.loads((S / 'hw/meta.json').read_text())
css = re.sub(r'@import url\([^)]*\);', '', css)


def tokens(th):
    out = [f"--{x['name']}:{x['value'].get(th, x['value']['light']) if isinstance(x['value'], dict) else x['value']};"
           for k in ('color', 'spacing', 'radius', 'shadow', 'duration', 'easing') for x in t[k]['tokens']]
    return ''.join(out) + ''.join(f'--font-{k}:{v};' for k, v in t['type']['families'].items())


IMG = {f.stem: 'data:image/webp;base64,' + base64.b64encode(f.read_bytes()).decode() for f in (S / 'hw').glob('*.webp') if not f.stem.startswith('nk-')}
# new knobs: one horizontal sprite per style (frames every meta.step degrees), decoded once by the browser
import io
from PIL import Image
for key, m in meta.items():
    if not key.startswith('nk-'):
        continue
    fr = [Image.open(S / 'hw' / f'{key}-{i}.png') for i in range(m['n'])]
    w, h = fr[0].size
    sheet = Image.new('RGBA', (w * len(fr), h))
    for i, im in enumerate(fr):
        sheet.paste(im, (i * w, 0))
    buf = io.BytesIO()
    sheet.save(buf, 'WEBP', quality=86, method=6)
    IMG[key] = 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()
noise = ("url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='120'%3E%3Cfilter id='n'%3E"
         "%3CfeTurbulence type='fractalNoise' baseFrequency='.012 .85' numOctaves='3' stitchTiles='stitch'/%3E"
         "%3CfeColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 .9 0'/%3E%3C/filter%3E"
         "%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")")
LIGHT_HW = '--plate:#cfcdc8;--plate-hi:#e6e4df;--plate-edge:rgba(0,0,0,.22);--screw:#b9b7b2;'
DARK_HW = '--plate:#222327;--plate-hi:#303136;--plate-edge:rgba(255,255,255,.12);--screw:#55565c;'

PAGE = r'''<title>Knobs do KEYREC</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@300..600&family=DM+Mono:wght@300;400;500&display=swap">
<style>
/* layout: hardware pickers first, then each existing control screen with its layout options side by side, each option a radio. Fixed summary bar. */
:root{__LIGHT__}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){__DARK__color-scheme:dark}}
:root[data-theme="dark"]{__DARK__color-scheme:dark}
__CSS__
body{background:var(--bg-canvas);color:var(--text-primary);font:300 14px/1.55 var(--font-ui);padding-block:32px 170px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
::selection{background:var(--focus);color:#fff}
main{max-width:1160px;margin:0 auto;display:flex;flex-direction:column;gap:64px}
h1{font-weight:500;font-size:26px;line-height:1.2;letter-spacing:-.02em;margin:0 0 8px;text-wrap:balance}h2{font-weight:500;font-size:19px;letter-spacing:-.01em;margin:0 0 6px}
p{margin:0;max-width:70ch;text-wrap:pretty}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),360px));gap:32px 24px;margin-top:20px;align-items:start}
.col{display:flex;flex-direction:column;gap:10px;min-width:0}
.col .popup{width:100%;gap:12px}
.pick{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--border-hairline);background:var(--surface-raised);border-radius:var(--radius-md);padding:10px 12px;cursor:pointer}
.pick:has(input:checked){border-color:var(--focus);box-shadow:0 0 0 1px var(--focus)}
.pick:has(input:focus-visible){outline:2px solid var(--focus);outline-offset:3px}
.pick input{margin:3px 0 0;accent-color:var(--focus);flex:none}
.pick b{font-weight:500;display:block}.pick small{display:block;font-size:12px;line-height:1.5;color:var(--text-secondary)}.pick em{font-style:normal;font-size:11px;font-weight:500;color:var(--info)}
.opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));gap:8px;margin-top:8px}
.opts .pick{flex-wrap:wrap}.opts .demo{flex:1 1 100%;display:flex;justify-content:center;align-items:center;gap:20px;min-height:104px;border-radius:var(--radius-sm)}
fieldset{border:0;padding:0;margin:0;min-width:0}legend{padding:0;font-weight:500;margin-top:20px}
.ln{display:flex;align-items:center;gap:8px}.ln .g{flex:1;min-width:0}
.sel{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:var(--radius-sm);background:var(--surface-sunken);white-space:nowrap}
.sel svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.75}
.mono{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.flat{display:flex;flex-direction:column;gap:12px}
.eng{font:500 10px/12px var(--font-ui);letter-spacing:.16em;text-transform:uppercase;color:var(--text-secondary);text-align:center}
.sub{font-size:11px;line-height:14px;color:var(--text-secondary);text-align:center;font-weight:400}
.ch{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:10px;justify-items:center;align-items:end}
.unit{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0}
/* ---- toggle lever ---- */
.tg{position:relative;width:64px;height:64px;border:0;background:none;padding:0;cursor:pointer;touch-action:none;-webkit-tap-highlight-color:transparent}
.tg img{width:100%;height:100%;display:block;pointer-events:none;filter:drop-shadow(0 3px 3px rgba(0,0,0,.3));-webkit-user-drag:none}
.tg:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:12px}
.tg.sm{width:44px;height:44px}
/* ---- slide: PBT track, aluminium thumb moved by the pointer ---- */
.sw{position:relative;width:var(--s);height:var(--s);border:0;background:none;padding:0;cursor:grab;touch-action:none;-webkit-tap-highlight-color:transparent}
.sw:active{cursor:grabbing}.sw:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:12px}
.sw img{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;-webkit-user-drag:none;filter:drop-shadow(0 2px 2px rgba(0,0,0,.25))}
.sw .th{transition:transform 220ms cubic-bezier(.23,1,.32,1);filter:drop-shadow(0 3px 3px rgba(0,0,0,.35))}
.sw.drag .th,.sw.now .th{transition:none}
.kc.latch{min-width:52px}
@media (prefers-reduced-motion:reduce){.sw .th{transition:none}}
.beads{display:flex;align-items:center;gap:6px}
.bead{width:7px;height:7px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff9,transparent 40%),#16331c;box-shadow:0 0 0 1px rgba(0,0,0,.35)}
.bead.on{background:radial-gradient(circle at 35% 30%,#fff,transparent 45%),var(--meter-low)}
.noleds .beads{display:none}
/* ---- knob ---- */
.knob{position:relative;width:100%;height:var(--h,132px)}
.dial{position:absolute;left:50%;top:54%;width:var(--d);height:var(--d);margin:calc(var(--d)/-2) 0 0 calc(var(--d)/-2);border-radius:50%;cursor:grab;touch-action:none;-webkit-tap-highlight-color:transparent;transition:transform 120ms cubic-bezier(.23,1,.32,1);filter:drop-shadow(0 4px 4px rgba(0,0,0,.32))}
.dial:active{cursor:grabbing;transform:scale(.97)}
.dial:focus-visible{outline:2px solid var(--focus);outline-offset:8px}
.dial img{display:block;width:100%;height:100%;pointer-events:none;-webkit-user-drag:none}
.turn{position:absolute;width:0;height:0;pointer-events:none}
.turn i{position:absolute;left:-1.5px;width:3px;border-radius:2px;background:var(--ink)}
.tick{position:absolute;transform:translate(-50%,-50%);width:3px;height:3px;border-radius:50%;background:currentColor;opacity:.55;pointer-events:none}
.lab{position:absolute;border:0;background:none;padding:5px 3px;min-height:24px;font:400 10.5px/12px var(--font-ui);color:var(--text-secondary);cursor:pointer;white-space:nowrap}
.lab.on{color:var(--text-primary);font-weight:600}
.lab:focus-visible{outline:2px solid var(--focus);border-radius:4px}
@media (hover:hover) and (pointer:fine){.lab:hover{color:var(--text-primary);text-decoration:underline;text-underline-offset:3px}}
@media (prefers-reduced-motion:reduce){.dial{transition:none}}
/* frame-rendered knobs: the body itself turns (two nearest path-traced frames, cross-faded) */
.dial .f{position:absolute;inset:-14%;background-repeat:no-repeat;background-size:var(--n) 100%;pointer-events:none}
/* dark theme: a hairline rim light so dark bodies separate from the dark plate */
:root[data-theme="dark"] .dial,:root[data-theme="dark"] .nd{filter:drop-shadow(0 0 .6px rgba(255,255,255,.42)) drop-shadow(0 4px 5px rgba(0,0,0,.55))}
.novo .pick{flex-direction:column;gap:6px}
.novo .pick .top{display:flex;gap:8px;align-items:flex-start;width:100%}
.novo .opts .demo{display:block;flex:none;position:relative;width:100%;min-height:150px}
.novo .badge{display:inline-block;margin-left:6px;vertical-align:1px;font:500 11px/1 var(--font-ui);color:var(--info);padding:4px 6px;border-radius:var(--radius-sm);background:var(--surface-sunken);white-space:nowrap}
.keep{margin-top:10px;display:flex;gap:8px;align-items:center;font-size:13px;color:var(--text-secondary);cursor:pointer}
.keep input{accent-color:var(--focus)}
.btn{font:500 13px var(--font-ui);border:0;border-radius:var(--radius-sm);padding:10px 14px;background:var(--text-primary);color:var(--surface-popup-solid);cursor:pointer}
.btn.alt{background:var(--surface-sunken);color:var(--text-primary)}.btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}.btn:active{transform:scale(.97)}
.dock{position:fixed;left:0;right:0;bottom:0;background:var(--surface-raised);box-shadow:var(--shadow-menu);padding:12px max(16px,env(safe-area-inset-right,0px)) calc(12px + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));z-index:9}
.dock>div{max-width:1160px;margin:0 auto;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
#out{flex:1 1 260px;min-width:0;font:400 12px/1.6 var(--font-mono);color:var(--text-secondary);user-select:all;overflow-wrap:anywhere}
</style>
<main id="m"></main>
<div class="dock"><div><div id="out" aria-live="polite"></div><button type="button" class="btn alt" id="theme">Claro / escuro</button><button type="button" class="btn" id="cp">Copiar escolhas</button></div></div>
<script>
const IMG=__IMG__, META=__META__;
const root=document.documentElement;
if(!root.dataset.theme)root.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEF={knob:'C',chave:'B',led:'B'};
const pick={...DEF,idle:'B',fontes:'B',ajustes:'B',regressiva:'B',exportar:'A'};

const KNOB={A:'alu',B:'topo',C:'saia'};
const NOVO=[['P','poco','Poço','Barra escura atravessando um poço vermelho num anel de PBT claro. Pega firme, leitura de longe.'],
 ['L','lamina','Lâmina','Lâmina fina de alumínio sobre disco escuro, ponto vermelho na ponta. Gesto de liga e desliga.'],
 ['F','faceta','Faceta','Disco baixo em dois degraus; um corte plano no topo é o ponteiro. Sem peça saliente.'],
 ['A','aba','Aba','Disco de PBT claro rente a um anel escuro, com uma aba arredondada e ponto vermelho. Lê bem nos dois temas.'],
 ['C','crista','Crista','Knob de crista em PBT escuro, linha clara no topo. A posição se lê pela silhueta.']];
const RECO='A';
try{const v=JSON.parse(localStorage.getItem('keyrec-hw2')||'{}').novo;if(v)pick.novo=v}catch(e){}
const style=()=>{const n=NOVO.find(o=>o[0]===pick.novo);return n?'nk-'+n[1]:KNOB[pick.knob]};
const isFr=st=>st.startsWith('nk-');
function setAngle(e,deg){const st=e.dataset.style;
 if(!isFr(st)){e.querySelector('.turn').style.transform=`scaleY(${META[st].k}) rotate(${deg}deg)`;return}
 const m=META[st],f=Math.max(0,Math.min(m.n-1,(deg-m.a0)/m.step)),i=Math.min(m.n-2,Math.floor(f)),t=f-i,[a,b]=e.querySelectorAll('.f');
 a.style.backgroundPosition=`${i/(m.n-1)*100}% 0`;b.style.backgroundPosition=`${(i+1)/(m.n-1)*100}% 0`;b.style.opacity=t.toFixed(3)}

/* ---------- knob ---------- */
const K={countdown:{label:'Countdown',values:['off','3 s','5 s','10 s'],index:1},quality:{label:'Video quality',values:['Low','Med','High'],index:2},
 theme:{label:'Theme',values:['Auto','Light','Dark'],index:0},capture:{label:'Capture source',values:['Screen','Window','Region'],index:0},format:{label:'Export format',values:['TXT','SRT','VTT','MD'],index:0}};
const sweep=n=>n===4?200:140, angle=(n,p)=>-sweep(n)/2+sweep(n)*p/(n-1);
const state={};
function knob(id,size=64,opt={}){
 const k=K[id],n=k.values.length,st=opt.style||style(),m=META[st];let body;
 if(isFr(st))body=`<i class="f" style="background-image:url(${IMG[st]});--n:${m.n*100}%"></i><i class="f" style="background-image:url(${IMG[st]});--n:${m.n*100}%;opacity:0"></i>`;
 else{const cx=m.x*size,cy=m.y*size,r=m.r*size,ink=st==='saia'?'#f4f4f6':'#17171a';
  body=`<img alt="" src="${IMG['knob-'+st]}"><span class="turn" style="left:${cx}px;top:${cy}px;--ink:${ink}"><i style="height:${r*.6}px;top:${-r+3}px"></i></span>`}
 const dial=`<div class="dial" ${opt.static?'data-static':'tabindex="0" role="slider"'} aria-label="${k.label}" aria-valuemin="0" aria-valuemax="${n-1}" style="--d:${size}px">${body}</div>`;
 const around=opt.static?'':k.values.map((v,i)=>{const a=angle(n,i)*Math.PI/180,s=Math.sin(a),c=Math.cos(a);
  const tx=Math.abs(s)<.2?'-50%':s<0?'-100%':'0',ty=c>.6?'-92%':c<-.4?'0':'-50%';
  return `<span class="tick" style="left:calc(50% + ${s*(size/2+7)}px);top:calc(54% + ${-c*(size/2+7)}px)"></span><button type="button" class="lab" tabindex="-1" data-i="${i}" style="left:calc(50% + ${s*(size/2+11)}px);top:calc(54% + ${-c*(size/2+11)}px);transform:translate(${tx},${ty})">${v}</button>`}).join('');
 return `<div class="knob" data-knob="${id}" data-style="${st}" style="--h:${opt.h||size+56}px">${around}${dial}</div>`;
}
function paint(el){const id=el.dataset.knob,n=K[id].values.length,s=state[id],i=Math.max(0,Math.min(n-1,Math.round(s.pos)));
 document.querySelectorAll(`.knob[data-knob="${id}"]`).forEach(e=>{const d=e.querySelector('.dial');if(d.hasAttribute('data-static'))return;
  setAngle(e,angle(n,s.pos));
  d.setAttribute('aria-valuenow',i);d.setAttribute('aria-valuetext',K[id].values[i]);
  e.querySelectorAll('.lab').forEach(b=>b.classList.toggle('on',+b.dataset.i===i))})}
function spring(el,target,v0=0){const s=state[el.dataset.knob];cancelAnimationFrame(s.raf);s.index=target;
 if(reduced){s.pos=target;return paint(el)}
 const w=2*Math.PI/.3;let v=v0,last=performance.now();
 const step=now=>{const dt=Math.min(.032,(now-last)/1000);last=now;v+=(-w*w*(s.pos-target)-2*w*v)*dt;s.pos+=v*dt;paint(el);
  if(Math.abs(s.pos-target)>.002||Math.abs(v)>.02)s.raf=requestAnimationFrame(step);else{s.pos=target;paint(el)}};
 s.raf=requestAnimationFrame(step)}
const rubber=o=>(o*.55)/(1+.55*Math.abs(o));
function wireKnob(el){const id=el.dataset.knob,n=K[id].values.length,dial=el.querySelector('.dial');
 if(dial.hasAttribute('data-static'))return;
 state[id]=state[id]||{pos:K[id].index,index:K[id].index};paint(el);let g=null;
 dial.addEventListener('pointerdown',e=>{cancelAnimationFrame(state[id].raf);dial.setPointerCapture(e.pointerId);g={x:e.clientX,y:e.clientY,p:state[id].pos,moved:false,hist:[[performance.now(),state[id].pos]]}});
 dial.addEventListener('pointermove',e=>{if(!g)return;const d=((e.clientX-g.x)-(e.clientY-g.y))/36;if(Math.abs(d)*36>4)g.moved=true;if(!g.moved)return;
  let p=g.p+d;if(p<0)p=rubber(p);if(p>n-1)p=n-1+rubber(p-(n-1));state[id].pos=p;g.hist.push([performance.now(),p]);if(g.hist.length>5)g.hist.shift();paint(el)});
 const end=()=>{if(!g)return;const d=g;g=null;if(!d.moved)return spring(el,(Math.round(state[id].pos)+1)%n);
  const [t0,p0]=d.hist[0],[t1,p1]=d.hist[d.hist.length-1],v=t1>t0&&performance.now()-t1<80?(p1-p0)/((t1-t0)/1000):0;
  spring(el,Math.max(0,Math.min(n-1,Math.round(state[id].pos+(v/1000)*99))),v)};
 dial.addEventListener('pointerup',end);dial.addEventListener('pointercancel',end);
 dial.addEventListener('keydown',e=>{const step={ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1}[e.key];if(!step)return;e.preventDefault();cancelAnimationFrame(state[id].raf);state[id].index=state[id].pos=Math.max(0,Math.min(n-1,state[id].index+step));paint(el)});
 el.querySelectorAll('.lab').forEach(b=>b.addEventListener('click',()=>spring(el,+b.dataset.i)))}

/* ---------- on/off: latching keycap, knurled pin (5 frames) or slide ---------- */
const on={mic:true,sys:true,login:true,hide:true,translate:false};
const tone=()=>root.dataset.theme==='dark'?'d':'w';
const frame=f=>IMG[`pin-${tone()}-${f}`];
const travel=size=>META.slide.travel*size;
const thumbAt=(v,t)=>`translateY(${v?-t:t}px)`;
function lever(id,label,small,kind){kind=kind||pick.chave;const size=small?44:64,a=`role="switch" aria-checked="${on[id]}" aria-label="${label}" data-tg="${id}" data-kind="${kind}"`;
 if(kind==='A')return `<button type="button" class="kc sm latch ${on[id]?'is-pressed':''}" ${a}><span>${on[id]?'on':'off'}</span></button>`;
 if(kind==='B')return `<button type="button" class="tg ${small?'sm':''}" ${a}><img alt="" src="${frame(on[id]?4:0)}"></button>`;
 const t=travel(size);return `<button type="button" class="sw" ${a} data-t="${t}" style="--s:${size}px"><img alt="" src="${IMG['track-'+tone()]}"><img alt="" class="th" src="${IMG.thumb}" style="transform:${thumbAt(on[id],t)}"></button>`}
const beads=id=>`<span class="beads"><span class="bead ${on[id]?'on':''}" data-bead="${id}"></span></span>`;
function setToggle(id,value,animate){const from=on[id]?4:0,to=value?4:0;on[id]=value;
 document.querySelectorAll(`[data-bead="${id}"]`).forEach(b=>b.classList.toggle('on',value));
 document.querySelectorAll(`[data-tg="${id}"]`).forEach(b=>{b.setAttribute('aria-checked',value);const k=b.dataset.kind;
  if(k==='A'){b.classList.toggle('is-pressed',value);b.querySelector('span').textContent=value?'on':'off';return}
  if(k==='C'){b.classList.toggle('now',!animate);b.querySelector('.th').style.transform=thumbAt(value,+b.dataset.t);if(!animate)requestAnimationFrame(()=>b.classList.remove('now'));return}
  const img=b.querySelector('img');
  if(!animate||reduced||from===to){img.src=frame(to);return}
  const dir=to>from?1:-1;let f=from;const tick=()=>{f+=dir;img.src=frame(f);if(f!==to)setTimeout(tick,30)};tick()})}
function wireToggle(b){const id=b.dataset.tg,k=b.dataset.kind;
 if(k==='A'){b.addEventListener('click',e=>setToggle(id,!on[id],e.detail!==0));return}
 b.addEventListener('click',e=>{if(e.detail===0)setToggle(id,!on[id],false)});
 if(k==='B'){let y=null,flicked=false;
  b.addEventListener('pointerdown',e=>{b.setPointerCapture(e.pointerId);y=e.clientY;flicked=false});
  b.addEventListener('pointermove',e=>{if(y===null)return;const d=y-e.clientY;if(Math.abs(d)<10)return;flicked=true;const v=d>0;if(v!==on[id])setToggle(id,v,true)});
  b.addEventListener('pointerup',()=>{if(y===null)return;y=null;if(!flicked)setToggle(id,!on[id],true)});
  b.addEventListener('pointercancel',()=>y=null);return}
 /* slide: the thumb follows the finger 1:1, rubber-bands past the ends, and settles where the release velocity projects it */
 const th=b.querySelector('.th'),t=+b.dataset.t;let g=null;
 b.addEventListener('pointerdown',e=>{b.setPointerCapture(e.pointerId);g={y:e.clientY,base:on[id]?-t:t,p:on[id]?-t:t,moved:false,hist:[[performance.now(),on[id]?-t:t]]};b.classList.add('drag')});
 b.addEventListener('pointermove',e=>{if(!g)return;const d=e.clientY-g.y;if(Math.abs(d)>3)g.moved=true;if(!g.moved)return;
  let p=g.base+d;if(p<-t)p=-t+(p+t)*.25;if(p>t)p=t+(p-t)*.25;g.p=p;th.style.transform=`translateY(${p}px)`;g.hist.push([performance.now(),p]);if(g.hist.length>5)g.hist.shift()});
 const end=()=>{if(!g)return;const d=g;g=null;b.classList.remove('drag');if(!d.moved)return setToggle(id,!on[id],true);
  const [t0,p0]=d.hist[0],[t1,p1]=d.hist[d.hist.length-1],v=t1>t0&&performance.now()-t1<80?(p1-p0)/(t1-t0):0;
  setToggle(id,d.p+v*120<0,true)};
 b.addEventListener('pointerup',end);b.addEventListener('pointercancel',end)}

/* ---------- screen pieces ---------- */
const chev='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const sel=v=>`<span class="sel">${v} ${chev}</span>`;
const pop=b=>`<div class="popup ${pick.led==='B'?'noleds':''}">${b}</div>`;
const plate=b=>`<div class="flat">${b}</div>`;
const lb=x=>`<span class="kr-label">${x}</span>`, eng=x=>`<span class="eng">${x}</span>`;
const row=(a,b)=>`<div class="ln"><span class="g">${a}</span>${b}</div>`;
const cap=(t,c='sm',extra='')=>`<button type="button" class="kc ${c}" tabindex="-1" ${extra}><span>${t}</span></button>`;
const ic=d=>`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const gear=ic('<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>'), X=ic('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'), backI=ic('<path d="m15 18-6-6 6-6"/>');
const meter=n=>`<div class="meter" role="meter" aria-label="level" aria-valuenow="${n}" aria-valuemin="0" aria-valuemax="12">${Array.from({length:12},(_,i)=>`<b class="${i<n?'l':''}"></b>`).join('')}</div>`;
const wm=`<div class="wordmark"><div class="caps">${['k','e','y','r','e','c'].map((c,i)=>cap(c,'sm '+(i===3?'blue':i===5?'red':''))).join('')}</div></div>`;
const head=`<div class="hdr">${wm}<div style="display:flex;gap:4px;color:var(--text-secondary)">${gear}${X}</div></div>`;
const title=t=>`<div class="ln" style="min-height:28px"><span style="color:var(--focus);display:flex;align-items:center">${backI}Back</span><b style="font:500 15px/20px var(--font-display)">${t}</b></div>`;
const rec=`<div class="ln" style="gap:12px">${cap('rec','lg red')}<b class="g" style="font:500 15px/20px var(--font-display)">Start recording</b>${cap('⌘')}${cap('⇧')}${cap('r')}</div>`;
const source=row('<b style="font-weight:500">Screen · Display 1</b>',ic('<path d="m6 9 6 6 6-6"/>'));
const channel=(id,name,dev,n)=>`<div class="unit">${eng(name)}${lever(id,dev)}${beads(id)}${meter(n)}<span class="sub">${dev}</span></div>`;
const thumbs=`<div class="ln">${[1,2].map(i=>`<div style="flex:1"><div style="height:64px;border-radius:6px;background:var(--surface-sunken);${i===1?'outline:2px solid var(--focus)':''}"></div><span style="font-size:11px">Display ${i}</span></div>`).join('')}</div>`;
const unitKnob=(id,label,size)=>`<div class="unit" style="width:100%">${eng(label)}${knob(id,size||62)}</div>`;
const unitTg=(id,label)=>`<div class="unit">${lever(id,label)}${beads(id)}<span class="sub">${label}</span></div>`;
const models=`${lb('Model')}<div><div class="model"><span class="r on"></span><span class="n">base</span><span class="s">142 MB</span><span class="d">balanced</span><span class="ok">✓</span></div><div class="model"><span class="r"></span><span class="n">small</span><span class="s">466 MB</span><span class="d">better</span>${cap('get')}</div></div>`;
const output=row('<span class="mono" style="font-size:12px;color:var(--text-secondary)">~/Movies/KEYREC</span>',cap('change'));
const atualToggle=v=>`<button type="button" class="toggle" role="switch" aria-checked="${v}" tabindex="-1" aria-label="toggle"></button>`;

const S=[
{id:'idle',t:'1. Tela inicial (01 Idle)',why:'É a tela mais usada. O que muda é como microfone e áudio do sistema são ligados; o REC continua sendo a tecla vermelha.',opts:[
 ['A','Dois canais','Uma coluna por fonte: chave, luz, nível e aparelho. Mais alta que os 220 px da spec.',()=>pop(head+plate(`<div class="ch">${channel('mic','Mic','MacBook Pro Mic',6)}${channel('sys','System','System Audio',3)}</div>`)+source+rec),1],
 ['B','Linhas compactas','Mesmo layout de hoje, com chaves pequenas no lugar dos interruptores.',()=>pop(head+source+plate(`<div class="ln">${lever('mic','Microphone',1)}${eng('Mic')}<span class="g"></span>${meter(6)}</div><div class="ln">${lever('sys','System audio',1)}${eng('Sys')}<span class="g"></span>${meter(3)}</div>`)+rec)],
 ['C','Como está hoje','',()=>pop(head+source+row(lb('Mic'),meter(6)+atualToggle(true))+row(lb('Sys'),meter(3)+atualToggle(true))+rec)]]},
{id:'fontes',t:'2. Fontes (02 Sources)',why:'Escolher o que gravar e quais áudios entram.',opts:[
 ['A','Knob de captura','Um knob escolhe tela, janela ou região; as chaves ligam os áudios.',()=>pop(title('Sources')+plate(`<div class="ch" style="grid-auto-columns:minmax(0,1.5fr) 1fr 1fr">${unitKnob('capture','Capture',58)}${unitTg('mic','Mic')}${unitTg('sys','System')}</div>`)+thumbs+row('MacBook Pro Mic',sel('input'))+`<div class="ln" style="justify-content:flex-end">${cap('done','')}</div>`)],
 ['B','Teclas e canais','As três teclas ficam, porque resolvem em um clique. Os áudios viram dois canais.',()=>pop(title('Sources')+`<div class="ln">${cap('screen','','aria-pressed="true"')}${cap('window','')}${cap('region','')}</div>`+thumbs+plate(`<div class="ch">${channel('mic','Mic','MacBook Pro Mic',6)}${channel('sys','System','System Audio',3)}</div>`)+`<div class="ln" style="justify-content:flex-end">${cap('done','')}</div>`),1],
 ['C','Como está hoje','',()=>pop(title('Sources')+`<div class="ln">${cap('screen','','aria-pressed="true"')}${cap('window','')}${cap('region','')}</div>`+thumbs+row('MacBook Pro Mic',meter(6)+atualToggle(true))+row('System Audio',meter(3)+atualToggle(true))+`<div class="ln" style="justify-content:flex-end">${cap('done','')}</div>`)]]},
{id:'ajustes',t:'3. Ajustes (08 Settings)',why:'Aqui o hardware rende mais. A tela continua rolando; atalhos e lista de modelos não mudam.',opts:[
 ['A','Painel de controle','Reorganizado: knobs para valores, chaves para liga e desliga, agrupados por assunto.',()=>pop(title('Settings')+models+plate(`<div class="ch">${unitKnob('countdown','Countdown')}${unitKnob('quality','Quality')}</div>`)+plate(`<div class="ch">${unitTg('login','Launch at login')}${unitTg('hide','Hide in capture')}${unitTg('translate','Translate')}</div>`)+plate(`<div class="ch" style="grid-auto-columns:1fr 1fr">${unitKnob('theme','Theme')}<div class="unit">${eng('Format')}${sel('MP4')}${eng('Language')}${sel('Auto')}</div></div>`)+output),1],
 ['B','Lista com hardware','A ordem de hoje, em linhas, com os controles novos à direita.',()=>pop(title('Settings')+models+row('Translate to English',lever('translate','Translate',1))+output+`${lb('General')}`+row('Launch at login',lever('login','Launch at login',1))+row('Hide pop-up in capture',lever('hide','Hide pop-up in capture',1))+plate(`<div class="ch">${unitKnob('countdown','Countdown',52)}${unitKnob('theme','Theme',52)}</div>`))],
 ['C','Como está hoje','',()=>pop(title('Settings')+models+row('Translate to English',atualToggle(false))+output+row('Format',sel('MP4'))+row('Quality',sel('High'))+`${lb('General')}`+row('Launch at login',atualToggle(true))+row('Hide pop-up in capture',atualToggle(true))+row('Countdown',sel('3s'))+row('Theme',sel('System')))]]},
{id:'regressiva',t:'4. Contagem regressiva (03)',why:'Um knob que volta sozinho até zero mostra quanto falta.',opts:[
 ['A','Knob timer','O ponteiro anda um passo por segundo.',()=>pop(plate(`<div class="unit" style="gap:2px"><div class="timerk">${knob('countdown',104,{static:true,h:130})}</div><b class="mono count" style="font-weight:400;font-size:22px">3</b></div>`)+`<div class="ln" style="justify-content:center">Recording starts… ${cap('esc')}</div><div class="ln" style="justify-content:center"><button type="button" class="btn alt" data-replay>Ver de novo</button></div>`),1],
 ['B','Como está hoje','Tecla com o número.',()=>pop(`<div class="unit" style="padding:16px 0;gap:16px">${cap('3','lg')}<div class="ln">Recording starts… ${cap('esc')}</div></div>`)]]},
{id:'exportar',t:'5. Exportar (07 Concluído)',why:'Hoje cada tecla salva o arquivo em um clique.',opts:[
 ['A','Knob de formato','Girar para escolher e apertar “save”. Um passo a mais.',()=>pop(lb('Export')+plate(knob('format',66))+`<div class="ln" style="justify-content:center">${cap('save','')}${cap('copy','orange')}${cap('new rec','red')}</div>`)],
 ['B','Como está hoje','',()=>pop(lb('Export')+`<div class="ln">${cap('txt','')}${cap('srt','')}${cap('vtt','')}${cap('md','')}<span class="g"></span>${cap('copy','orange')}</div><div class="ln" style="justify-content:flex-end">${cap('new rec','red')}</div>`),1]]}];

const radio=(name,k,html)=>`<label class="pick"><span style="min-width:0;flex:1">${html}</span></label>`;
const hwCard=(name,k,title,desc,demo,rec)=>`<label class="pick"><span class="demo">${demo}</span><span style="flex:1;min-width:0"><b>${title}</b><small>${desc}</small></span></label>`;
const demoKnob=st=>{const m=META[KNOB[st]],s=84;return `<span style="position:relative;width:${s}px;height:${s}px;filter:drop-shadow(0 4px 4px rgba(0,0,0,.3))"><img alt="" src="${IMG['knob-'+KNOB[st]]}" style="width:100%"><span class="turn" style="left:${m.x*s}px;top:${m.y*s}px;transform:scaleY(${m.k}) rotate(-30deg);--ink:${st==='C'?'#f4f4f6':'#17171a'}"><i style="height:${m.r*s*.6}px;top:${-m.r*s+3}px"></i></span></span>`};
const demoLever=k=>{on.demo=false;const a=lever('demo','desligado',0,k);on.demo=true;const b=lever('demo','ligado',0,k);return (a+b).replace(/data-tg="demo"/g,'tabindex="-1" aria-hidden="true"')};
const summary0=()=>'Hardware: knob='+pick.knob+' chave='+pick.chave+' led='+pick.led+'  |  '+S.map(s=>s.id+'='+(pick[s.id]||'?')).join(' ')+'  |  Knob: novo='+(pick.novo||'?');
NOVO.forEach(o=>K['n'+o[0]]={label:'Countdown, '+o[2],values:['off','3 s','5 s','10 s'],index:1});
const novoCard=([k,st,name,desc])=>`<label class="pick"><span class="top"><input type="radio" name="novo" value="${k}" ${pick.novo===k?'checked':''}><span style="flex:1;min-width:0"><b>${name}${k===RECO?'<span class="badge">recomendo</span>':''}</b><small>${desc}</small></span></span><span class="demo">${knob('n'+k,84,{style:'nk-'+st,h:150})}</span></label>`;
const novoSec=()=>`<section class="novo"><h2>Novas opções de knob</h2><p>Cinco knobs a partir das suas referências, nas peças do teclado: PBT claro ou escuro, alumínio e o vermelho da tecla REC. Gire cada um. O que você marcar entra nas telas abaixo (Ajustes e Exportar).</p><div class="opts">${NOVO.map(novoCard).join('')}</div><label class="keep"><input type="radio" name="novo" value="atual" ${pick.novo==='atual'?'checked':''}>Manter o knob preto decidido</label></section>`;

let timer;
function countdown(){clearInterval(timer);let left=3;const els=[...document.querySelectorAll('.timerk')];if(!els.length)return;
 const show=()=>els.forEach(el=>{const e=el.querySelector('.knob'),turn=e.querySelector('.turn');if(turn)turn.style.transition=reduced?'none':'transform 240ms cubic-bezier(.23,1,.32,1)';setAngle(e,left*45);el.parentNode.querySelector('.count').textContent=left||'rec'});
 show();timer=setInterval(()=>{left--;show();if(left<=0)clearInterval(timer)},1000)}

function render(){
 const focus=document.activeElement&&document.activeElement.id;
 document.getElementById('m').innerHTML=`<header><h1>Knobs e chaves do KEYREC: decidido, com novas opções de knob</h1><p>As suas escolhas aplicadas nas telas, com os dois ajustes: o knob preto agora é só o knob, sem a saia de metal, e a chave desligada deita bem mais para baixo. Arraste o knob, empurre ou clique na chave.</p></header><section><h2>As peças</h2><div class="opts">${hwCard('knob','C','Knob preto','Só o botão, com sombra suave. Sem base de metal.',demoKnob('C'),0)}${hwCard('chave','B','Pino serrilhado','Desligado deita para baixo; ligado fica de pé, inclinado para cima. Sem luz ao lado.',demoLever('B'),0)}</div></section>`+novoSec()+
 S.map(s=>{const [k,n,d,view]=s.opts.find(o=>o[0]===pick[s.id]);return `<section><h2>${s.t}</h2><p><b>${n}.</b> ${d||''}</p><div class="cols"><div class="col">${view()}</div></div></section>`}).join('')+
 `<section><h2>O que não muda</h2><p>A pílula de gravação e a pausa ficam como você aprovou. O app não tem ajuste de ganho, então não há knob de volume.</p></section>`;
 document.querySelectorAll('.knob[data-knob]').forEach(wireKnob);
 document.querySelectorAll('[data-tg]').forEach(wireToggle);
 document.querySelectorAll('[data-replay]').forEach(b=>b.onclick=countdown);
 countdown();
 document.getElementById('out').textContent=summary0();
 if(focus){const e=document.getElementById(focus);if(e)e.focus({preventScroll:true})}
}
const keep=()=>{const y=scrollY;render();scrollTo(0,y)};
const save=()=>{try{localStorage.setItem('keyrec-hw2',JSON.stringify(pick))}catch(e){}};
document.addEventListener('change',e=>{if(e.target.type!=='radio')return;pick[e.target.name]=e.target.value;save();if(e.target.name in DEF||e.target.name==='novo')keep();else document.getElementById('out').textContent=summary0()});
document.getElementById('theme').onclick=()=>{root.dataset.theme=root.dataset.theme==='dark'?'light':'dark';keep()};
document.getElementById('cp').onclick=async e=>{const b=e.target,o=document.getElementById('out');try{await navigator.clipboard.writeText(o.textContent);b.textContent='Copiado'}catch(x){const r=document.createRange();r.selectNodeContents(o);getSelection().removeAllRanges();getSelection().addRange(r);b.textContent='Selecionado, use Ctrl+C'}setTimeout(()=>b.textContent='Copiar escolhas',2000)};
render();
</script>
'''
light, dark = tokens('light'), tokens('dark')
html = (PAGE.replace('__LIGHT__', light).replace('__DARK__', dark).replace('__CSS__', css).replace('__NOISE__', noise)
        .replace('__IMG__', json.dumps(IMG)).replace('__META__', json.dumps(meta)))
(S / 'knobs.html').write_text(html, encoding='utf-8')
for th in ('light', 'dark'):
    (S / f'knobs-{th}.html').write_text(f'<!doctype html><html data-theme="{th}"><meta charset="utf-8"><body>' + html, encoding='utf-8')
print(len(html) // 1024, 'KB')
