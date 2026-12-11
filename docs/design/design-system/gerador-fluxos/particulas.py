"""Partículas da contagem 3, 2, 1 (tela 09), aprovadas pelo Gabriel em 2026-12-10 no lugar do anel e da onda.

Porta exata, em Python, do sorteio e do movimento de ../../revisao-telas/contagem.py (a referência) e de DESIGN_SPEC §4.3:
- mulberry32 com semente 9137 + (3 − número) · 7919; 12 partículas no 3 e no 2, 16 no 1 (todas --rec-dot no 1).
- Por partícula, nesta ordem de sorteio: ângulo, distância, gravidade, duração, atraso, tamanho, giro e (fora do 1) cor.
- Movimento puro em u (segundos desde o início do número), só transform e opacity, atrás da tecla.

Usado por screens.countdown() para o quadro parado (posições pré-calculadas, inline) e exportado em JS (JS) para o preview
vivo do ScreenCountdown e para o protótipo. Movimento reduzido: sem partículas (bundle.css esconde .cd-fx).
"""
import math

M32 = 0xFFFFFFFF
FCOL = ['var(--meter-low)', 'var(--meter-mid)', 'var(--meter-high)', 'var(--focus)']
EDGE, R0MAX = 29, 34  # a borda da tecla de 56 px (com a parede) fica a ~29 px do centro


def _imul(a, b):
    return (a * b) & M32


def rng(seed):
    """mulberry32, igual ao JS (inteiros de 32 bits)."""
    a = seed & M32

    def nxt():
        nonlocal a
        a = (a + 0x6D2B79F5) & M32
        t = _imul(a ^ (a >> 15), 1 | a)
        t = ((t + _imul(t ^ (t >> 7), 61 | t)) & M32) ^ t
        return ((t ^ (t >> 14)) & M32) / 4294967296
    return nxt


def bez(x1, y1, x2, y2):
    def f(x):
        if x <= 0:
            return 0.0
        if x >= 1:
            return 1.0
        t = x
        for _ in range(12):
            u = 1 - t
            cx = 3 * x1 * t * u * u + 3 * x2 * t * t * u + t * t * t - x
            d = 3 * x1 * u * u + 6 * (x2 - x1) * t * u + 3 * (1 - x2) * t * t
            if abs(cx) < 1e-5 or abs(d) < 1e-6:
                break
            t = min(1.0, max(0.0, t - cx / d))
        v = 1 - t
        return 3 * y1 * t * v * v + 3 * y2 * t * t * v + t * t * t
    return f


POUT, EOUT = bez(.23, 1, .32, 1), bez(0, 0, .58, 1)


def burst(digit):
    """As partículas de um número (3, 2 ou 1; outros números seguem a mesma fórmula da semente)."""
    last = digit == 1
    cnt = 16 if last else 12
    R = rng(9137 + (3 - digit) * 7919)
    off = R() * 6.283
    out = []
    for i in range(cnt):
        a = off + (i + .15 + R() * .7) / cnt * 6.283
        c, s = math.cos(a), math.sin(a)
        edge = EDGE / max(abs(c), abs(s))
        q = dict(c=c, s=s, r0=min(edge, R0MAX), d=18 + R() * 16, g=3 + R() * 4, dur=.45 + R() * .2, dl=R() * .03,
                 sz=2 + R() * 2, sq=i % 2 == 0, rot=(R() - .5) * 120)
        q['col'] = 'var(--rec-dot)' if last else FCOL[math.floor(R() * 4)]
        out.append(q)
    return out


def state(q, u):
    """(x, y, giro, escala, opacidade) da partícula em u segundos; None fora da vida dela."""
    k = (u - q['dl']) / q['dur']
    if k <= 0 or k >= 1:
        return None
    m = POUT(k)
    r = q['r0'] + q['d'] * m
    x, y = q['c'] * r, q['s'] * r + q['g'] * k * k
    o = 1 if k < .35 else 1 - EOUT((k - .35) / .65)
    sc = (1 - .4 * m) * q['sz'] / 3
    rot = q['rot'] * (.3 + m) if q['sq'] else 0
    return x, y, rot, sc, o


def still(digit=3, u=.15):
    """O quadro parado: as partículas de `digit` em u segundos, com posições pré-calculadas (inline)."""
    items = []
    for q in burst(digit):
        st = state(q, u)
        if st is None:
            items.append('<i></i>')
            continue
        x, y, rot, sc, o = st
        items.append(f'<i style="background:{q["col"]};border-radius:{".5px" if q["sq"] else "50%"};opacity:{o:.3f};'
                     f'transform:translate({x:.2f}px,{y:.2f}px) rotate({rot:.1f}deg) scale({sc:.3f})"></i>')
    return '<i class="cd-fx" aria-hidden="true">' + ''.join(items) + '</i>'


# O mesmo algoritmo em JS, para o preview vivo e o protótipo (cópia de contagem.py, com a semente por número).
JS = r'''
function krRng(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function krBez(x1,y1,x2,y2){return function(x){if(x<=0)return 0;if(x>=1)return 1;var t=x;
  for(var i=0;i<12;i++){var u=1-t,cx=3*x1*t*u*u+3*x2*t*t*u+t*t*t-x,d=3*x1*u*u+6*(x2-x1)*t*u+3*(1-x2)*t*t;if(Math.abs(cx)<1e-5||Math.abs(d)<1e-6)break;t=Math.min(1,Math.max(0,t-cx/d))}
  var v=1-t;return 3*y1*t*v*v+3*y2*t*t*v+t*t*t}}
var KR_POUT=krBez(.23,1,.32,1),KR_EOUT=krBez(0,0,.58,1),KR_FCOL=['var(--meter-low)','var(--meter-mid)','var(--meter-high)','var(--focus)'];
function krBurst(d){var last=d===1,cnt=last?16:12,R=krRng(9137+(3-d)*7919),off=R()*6.283,L=[];for(var i=0;i<cnt;i++){
  var a=off+(i+.15+R()*.7)/cnt*6.283,c=Math.cos(a),s=Math.sin(a),edge=29/Math.max(Math.abs(c),Math.abs(s));
  L.push({c:c,s:s,r0:Math.min(edge,34),d:18+R()*16,g:3+R()*4,dur:.45+R()*.2,del:R()*.03,sz:2+R()*2,sq:i%2===0,rot:(R()-.5)*120,
    col:last?'var(--rec-dot)':KR_FCOL[Math.floor(R()*4)]})}return L}
/* pinta as partículas de um número em u segundos nos <i> de .cd-fx */
function krParticles(els,L,u){for(var i=0;i<els.length;i++){var e=els[i],q=L[i];
  var k=q?(u-q.del)/q.dur:0;if(!q||k<=0||k>=1){e.style.opacity='0';continue}
  var m=KR_POUT(k),r=q.r0+q.d*m,x=q.c*r,y=q.s*r+q.g*k*k,o=k<.35?1:1-KR_EOUT((k-.35)/.65),sc=(1-.4*m)*q.sz/3;
  e.style.background=q.col;e.style.borderRadius=q.sq?'.5px':'50%';e.style.opacity=o.toFixed(3);
  e.style.transform='translate('+x.toFixed(2)+'px,'+y.toFixed(2)+'px) rotate('+(q.sq?q.rot*(.3+m):0).toFixed(1)+'deg) scale('+sc.toFixed(3)+')'}}
'''

if __name__ == '__main__':
    for dgt in (3, 2, 1):
        b = burst(dgt)
        print(dgt, len(b), [round(q['d'], 3) for q in b[:3]], b[0]['col'])
