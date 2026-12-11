"""KEYREC hardware controls: crista knob (Knob) and knurled pin switch (PinSwitch).

One source for the design system (bundle.css + previews + flow cards) and the prototype.
Sprites: docs/design/keycaps/hw (rendered by keycaps/hw4.py). Behaviour copied from
docs/design/arquivo/decisoes/gerar-knobs.py (the decision page, now archived).

css(dark)      -> stylesheet with the sprites as data URIs; `dark` is the selector of the dark theme root
JS             -> classic script that defines window.KRhw and wires every live .knob / .pin
knob(...)      -> markup, painted at its value (works without JS; JS only adds interaction)
pin(...)       -> markup
"""
import base64
import io
import json
import math
import pathlib

from PIL import Image

HW = pathlib.Path(__file__).resolve().parents[2] / 'keycaps' / 'hw'
META = json.loads((HW / 'meta.json').read_text())['nk-crista']   # a0 -150, step 10, n 31


def _uri(b):
    return 'data:image/webp;base64,' + base64.b64encode(b).decode()


def sprites():
    fr = [Image.open(HW / f'nk-crista-{i}.webp').convert('RGBA') for i in range(META['n'])]
    w, h = fr[0].size
    sheet = Image.new('RGBA', (w * len(fr), h))
    for i, im in enumerate(fr):
        sheet.paste(im, (i * w, 0))
    buf = io.BytesIO()
    sheet.save(buf, 'WEBP', quality=86, method=6)
    out = {'knob': _uri(buf.getvalue())}
    for t in 'wd':
        for f in range(5):
            out[f'pin-{t}-{f}'] = _uri((HW / f'pin-{t}-{f}.webp').read_bytes())
    return out


def css(dark='[data-theme="dark"]', reduced='@media (prefers-reduced-motion:reduce)'):
    s = sprites()
    light = ''.join(f'--pin{f}:url("{s[f"pin-w-{f}"]}");' for f in range(5))
    darkv = ''.join(f'--pin{f}:url("{s[f"pin-d-{f}"]}");' for f in range(5))
    pins = ''.join(f'.pin[data-f="{f}"]>i{{background-image:var(--pin{f})}}' for f in range(5))
    return (
        '/* ==== HARDWARE: Knob (crista) + PinSwitch (pino serrilhado) ==== */\n'
        f':root{{--knob-crista:url("{s["knob"]}");{light}}}\n'
        f'{dark}{{{darkv}}}\n'
        # pin switch
        '.pin{position:relative;flex:none;width:44px;height:44px;margin:-8px -10px;border:0;background:none;padding:0;cursor:pointer;touch-action:none;-webkit-tap-highlight-color:transparent;border-radius:12px}\n'
        '.pin.md{width:64px;height:64px;margin:-6px -12px}\n'
        '.pin>i{position:absolute;inset:0;background:var(--pin4) center/100% no-repeat;filter:drop-shadow(0 3px 3px rgba(0,0,0,.3));pointer-events:none}\n'
        f'{pins}\n'
        # v1.6.4: luz de estado, parte do componente (apagada desligado, acesa ligado)
        '.pin>i::after{content:"";position:absolute;top:18%;left:64%;box-sizing:border-box;width:7px;height:7px;border-radius:50%;border:1px solid color-mix(in srgb,var(--text-secondary) 80%,transparent);background:color-mix(in srgb,var(--text-secondary) 18%,transparent);transition:background-color var(--duration-instant) var(--ease-out-strong),border-color var(--duration-instant) var(--ease-out-strong),box-shadow var(--duration-instant) var(--ease-out-strong)}\n'
        '.pin.md>i::after{top:18%;left:66%;width:9px;height:9px}\n'
        '.pin.no-led>i::after{content:none}\n'
        '@media (prefers-reduced-motion:reduce){.pin>i::after{transition:none}}\n'
        '.pin[data-f="4"]>i::after{transition-duration:var(--duration-fast);border-color:color-mix(in srgb,var(--meter-low) 45%,var(--text-on-light,#2A2A2A));background:var(--meter-low);box-shadow:0 0 6px 1px var(--meter-low)}\n'
        '.pin:disabled>i::after{border-color:color-mix(in srgb,var(--text-secondary) 80%,transparent);background:color-mix(in srgb,var(--text-secondary) 18%,transparent);box-shadow:none}\n'
        '.pin:focus-visible{outline:2px solid var(--focus);outline-offset:-6px}\n'
        '.pin:disabled{opacity:.4;cursor:default}\n'
        # knob
        '.knob{position:relative;width:100%;height:var(--h,108px);color:var(--text-secondary)}\n'
        '.knob .dial{position:absolute;left:50%;top:54%;width:var(--d);height:var(--d);margin:calc(var(--d)/-2) 0 0 calc(var(--d)/-2);border-radius:50%;cursor:grab;touch-action:none;-webkit-tap-highlight-color:transparent;transition:transform 120ms cubic-bezier(.23,1,.32,1);filter:drop-shadow(0 4px 4px rgba(0,0,0,.32))}\n'
        '.knob .dial:active{cursor:grabbing;transform:scale(.97)}\n'
        '.knob .dial:focus-visible{outline:2px solid var(--focus);outline-offset:8px}\n'
        '.knob .f{position:absolute;inset:-14%;background-image:var(--knob-crista);background-repeat:no-repeat;background-size:3100% 100%;pointer-events:none}\n'
        f'{dark} .knob .dial{{filter:drop-shadow(0 0 .6px rgba(255,255,255,.42)) drop-shadow(0 4px 5px rgba(0,0,0,.55))}}\n'
        '.knob .tick{position:absolute;transform:translate(-50%,-50%);width:3px;height:3px;border-radius:50%;background:currentColor;opacity:.55;pointer-events:none}\n'
        '.knob .lab{position:absolute;border:0;background:none;padding:5px 3px;min-height:24px;font:400 11px/13px var(--font-ui);color:var(--text-secondary);cursor:pointer;white-space:nowrap}\n'
        '.knob .lab.on{color:var(--text-primary);font-weight:600}\n'
        '.knob .lab:focus-visible{outline:2px solid var(--focus);border-radius:4px}\n'
        '@media (hover:hover) and (pointer:fine){.knob .lab:hover{color:var(--text-primary);text-decoration:underline;text-underline-offset:3px}}\n'
        '.knob[data-static] .dial,.knob[data-static] .lab{cursor:default}\n'
        f'{reduced}{{.knob .dial{{transition:none}}}}\n'
        '.hw-unit{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0}\n'
        '.hw-eng{font:500 10px/12px var(--font-ui);letter-spacing:.16em;text-transform:uppercase;color:var(--text-secondary);text-align:center}\n'
        '.hw-sub{font-size:11px;line-height:14px;color:var(--text-secondary);text-align:center;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n'
        '.hw-ch{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:10px;justify-items:center;align-items:start}\n'
    )


def _sweep(n):
    return 200 if n == 4 else 140


def _angle(n, p):
    return -_sweep(n) / 2 + _sweep(n) * p / (n - 1)


def _frames(deg):
    f = max(0, min(META['n'] - 1, (deg - META['a0']) / META['step']))
    i = min(META['n'] - 2, math.floor(f))
    return i, f - i


def _esc(s):
    return s.replace('&', '&amp;').replace('"', '&quot;').replace('<', '&lt;')


def knob(label, values, index=0, size=52, static=False, kid='', h=None):
    n = len(values)
    i, t = _frames(_angle(n, index))
    last = META['n'] - 1
    fa = f'<i class="f" style="background-position:{i / last * 100:.4f}% 0"></i>'
    fb = f'<i class="f" style="background-position:{(i + 1) / last * 100:.4f}% 0;opacity:{t:.3f}"></i>'
    if static:
        dial_attr = 'aria-hidden="true"'
    else:
        dial_attr = (f'tabindex="0" role="slider" aria-label="{_esc(label)}" aria-valuemin="0" aria-valuemax="{n - 1}" '
                     f'aria-valuenow="{index}" aria-valuetext="{_esc(values[index])}"')
    around = ''
    for j, v in enumerate(values):
        a = math.radians(_angle(n, j))
        s, c = math.sin(a), math.cos(a)
        tx = '-50%' if abs(s) < .2 else ('-100%' if s < 0 else '0')
        ty = '-92%' if c > .6 else ('0' if c < -.4 else '-50%')
        on = ' on' if j == index else ''
        around += (f'<span class="tick" style="left:calc(50% + {s * (size / 2 + 7):.1f}px);top:calc(54% + {-c * (size / 2 + 7):.1f}px)"></span>'
                   f'<button type="button" class="lab{on}" tabindex="-1" data-i="{j}" style="left:calc(50% + {s * (size / 2 + 11):.1f}px);'
                   f'top:calc(54% + {-c * (size / 2 + 11):.1f}px);transform:translate({tx},{ty})">{v}</button>')
    st = ' data-static' if static else ''
    k = f' data-knob="{kid}"' if kid else ''
    vals = _esc('|'.join(values))
    return (f'<div class="knob"{k}{st} data-values="{vals}" data-index="{index}" style="--h:{h or size + 56}px">'
            f'{around}<div class="dial" {dial_attr} style="--d:{size}px">{fa}{fb}</div></div>')


def pin(on, label, md=False, static=False, disabled=False, pid='', led=True):
    """led=False: sem a luz de estado (padrão: com luz, DESIGN_SPEC 3.5)."""
    c = 'pin md' if md else 'pin'
    c += '' if led else ' no-led'
    extra = ' tabindex="-1" data-static' if static else ''
    extra += ' disabled' if disabled else ''
    extra += f' data-pin="{pid}"' if pid else ''
    return (f'<button type="button" class="{c}" role="switch" aria-checked="{"true" if on else "false"}" '
            f'aria-label="{_esc(label)}" data-f="{4 if on else 0}"{extra}><i></i></button>')


JS = r'''(function(){
var R=document.documentElement;
function reduced(){return R.getAttribute('data-motion')==='reduced'||matchMedia('(prefers-reduced-motion: reduce)').matches}
var A0=-150,STEP=10,N=31;
function sweep(n){return n===4?200:140}
function ang(n,p){return -sweep(n)/2+sweep(n)*p/(n-1)}
function paint(k){var n=k._v.length,s=k._s,f=Math.max(0,Math.min(N-1,(ang(n,s.pos)-A0)/STEP)),i=Math.min(N-2,Math.floor(f)),t=f-i,L=k.querySelectorAll('.f');
 L[0].style.backgroundPosition=(i/(N-1)*100)+'% 0';L[1].style.backgroundPosition=((i+1)/(N-1)*100)+'% 0';L[1].style.opacity=t.toFixed(3);
 var idx=Math.max(0,Math.min(n-1,Math.round(s.pos))),d=k.querySelector('.dial');d.setAttribute('aria-valuenow',idx);d.setAttribute('aria-valuetext',k._v[idx]);
 k.querySelectorAll('.lab').forEach(function(b){b.classList.toggle('on',+b.getAttribute('data-i')===idx)})}
function emit(k){var s=k._s;if(s.sent===s.index)return;s.sent=s.index;k.setAttribute('data-index',s.index);
 k.dispatchEvent(new CustomEvent('knobchange',{bubbles:true,detail:{index:s.index,value:k._v[s.index]}}))}
function spring(k,target,v0){var s=k._s;cancelAnimationFrame(s.raf);s.index=target;emit(k);
 if(reduced()){s.pos=target;return paint(k)}
 var w=2*Math.PI/.3,v=v0||0,last=performance.now();
 function step(now){var dt=Math.min(.032,(now-last)/1000);last=now;v+=(-w*w*(s.pos-target)-2*w*v)*dt;s.pos+=v*dt;paint(k);
  if(Math.abs(s.pos-target)>.002||Math.abs(v)>.02)s.raf=requestAnimationFrame(step);else{s.pos=target;paint(k)}}
 s.raf=requestAnimationFrame(step)}
function setKnob(k,i,animate){if(!k._s)return;i=Math.max(0,Math.min(k._v.length-1,i));if(animate)return spring(k,i);cancelAnimationFrame(k._s.raf);k._s.index=k._s.pos=i;paint(k);emit(k)}
function rubber(o){return (o*.55)/(1+.55*Math.abs(o))}
function wireKnob(k){if(k._s||k.hasAttribute('data-static'))return;k._v=k.getAttribute('data-values').split('|');var n=k._v.length,d=k.querySelector('.dial'),g=null,i0=+k.getAttribute('data-index')||0;
 k._s={pos:i0,index:i0,sent:i0};paint(k);
 d.addEventListener('pointerdown',function(e){if(g)return;cancelAnimationFrame(k._s.raf);d.setPointerCapture(e.pointerId);g={id:e.pointerId,x:e.clientX,y:e.clientY,p:k._s.pos,moved:false,hist:[[performance.now(),k._s.pos]]}});
 d.addEventListener('pointermove',function(e){if(!g||e.pointerId!==g.id)return;var dd=((e.clientX-g.x)-(e.clientY-g.y))/36;if(Math.abs(dd)*36>4)g.moved=true;if(!g.moved)return;
  var p=g.p+dd;if(p<0)p=rubber(p);if(p>n-1)p=n-1+rubber(p-(n-1));k._s.pos=p;g.hist.push([performance.now(),p]);if(g.hist.length>5)g.hist.shift();paint(k)});
 function end(){if(!g)return;var q=g;g=null;if(!q.moved)return spring(k,(Math.round(k._s.pos)+1)%n);
  var a=q.hist[0],b=q.hist[q.hist.length-1],v=b[0]>a[0]&&performance.now()-b[0]<80?(b[1]-a[1])/((b[0]-a[0])/1000):0;
  spring(k,Math.max(0,Math.min(n-1,Math.round(k._s.pos+(v/1000)*99))),v)}
 d.addEventListener('pointerup',end);d.addEventListener('pointercancel',end);
 d.addEventListener('keydown',function(e){var st={ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1}[e.key];if(e.key==='Home')st=-99;if(e.key==='End')st=99;if(!st)return;e.preventDefault();setKnob(k,k._s.index+st,false)});
 k.querySelectorAll('.lab').forEach(function(b){b.addEventListener('click',function(){spring(k,+b.getAttribute('data-i'))})})}
function setPin(b,v,animate,quiet){var to=v?4:0,from=+b.getAttribute('data-f');b.setAttribute('aria-checked',String(!!v));clearTimeout(b._t);
 if(!animate||reduced()||from===to)b.setAttribute('data-f',to);
 else{var dir=to>from?1:-1,f=from;(function tick(){f+=dir;b.setAttribute('data-f',f);if(f!==to)b._t=setTimeout(tick,30)})()}
 if(!quiet)b.dispatchEvent(new CustomEvent('pinchange',{bubbles:true,detail:{on:!!v}}))}
function wirePin(b){if(b._w||b.hasAttribute('data-static'))return;b._w=1;var y=null,fl=false,on=function(){return b.getAttribute('aria-checked')==='true'};
 b.addEventListener('click',function(e){if(e.detail===0)setPin(b,!on(),false)});
 b.addEventListener('pointerdown',function(e){if(b.disabled||y!==null)return;b.setPointerCapture(e.pointerId);y=e.clientY;fl=false});
 b.addEventListener('pointermove',function(e){if(y===null)return;var d=y-e.clientY;if(Math.abs(d)<10)return;fl=true;var v=d>0;if(v!==on())setPin(b,v,true)});
 b.addEventListener('pointerup',function(){if(y===null)return;y=null;if(!fl)setPin(b,!on(),true)});
 b.addEventListener('pointercancel',function(){y=null})}
function wire(root){root=root||document;root.querySelectorAll('.knob[data-values]').forEach(wireKnob);root.querySelectorAll('.pin').forEach(wirePin)}
window.KRhw={wire:wire,setPin:setPin,setKnob:setKnob};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){wire()});else wire();
})();'''
