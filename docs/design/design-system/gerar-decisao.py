import base64, io, json, pathlib, sys
from PIL import Image, ImageDraw, ImageFont

S = pathlib.Path(sys.argv[1])
KC = pathlib.Path(sys.argv[2])
FONT = str(S / 'fontdl/sora-600.ttf')


def uri(data, mime):
    return f'data:{mime};base64,' + base64.b64encode(data).decode()


def png(im):
    b = io.BytesIO()
    im.save(b, 'PNG', optimize=True)
    return uri(b.getvalue(), 'image/png')


# ---------- tray icons, drawn large and reduced to the exact pixel size ----------
STATES = {'idle': ('#8e120c', '#c4201a', '#ffffff', None), 'lit': ('#ff2a1c', '#ff6a52', '#ffffff', '#ffd2c8'),
          'white': ('#e3231a', '#fff4f1', '#c4120a', None), 'paused': ('#a85a00', '#f09a12', '#ffffff', None)}


def tray(text, state, size):
    n = 512
    body, face, ink, rim = STATES[state]
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([8, 8, n - 8, n - 8], radius=108, fill=body)
    d.rounded_rectangle([40, 30, n - 40, n - 70], radius=82, fill=face, outline=rim, width=18 if rim else 0)
    size_pt = 300 if len(text) == 1 else 232
    font = ImageFont.truetype(FONT, size_pt)
    while d.textlength(text, font=font) > n - 110:
        size_pt -= 8
        font = ImageFont.truetype(FONT, size_pt)
    d.text((n / 2, (30 + n - 70) / 2), text, font=font, fill=ink, anchor='mm', stroke_width=5, stroke_fill=ink)
    return png(im.resize((size, size), Image.LANCZOS))


def template(text, ink):
    n = 512
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([24, 24, n - 24, n - 24], radius=100, outline=ink, width=40)
    font = ImageFont.truetype(FONT, 230 if len(text) > 1 else 300)
    d.text((n / 2, n / 2), text, font=font, fill=ink, anchor='mm', stroke_width=5, stroke_fill=ink)
    return png(im.resize((32, 32), Image.LANCZOS))


TRAY = {f'{t}|{s}|{z}': tray(t, s, z) for t in ('KR', 'kr', 'R') for s in STATES for z in (16, 22, 32, 128)}
for t in ('KR', 'kr', 'R'):
    TRAY[f'{t}|tplb|32'] = template(t, '#000000')
    TRAY[f'{t}|tplw|32'] = template(t, '#ffffff')
CAPS = {n: uri((KC / f'{n}.webp').read_bytes(), 'image/webp') for n in ('red', 'dark', 'amber')}
for n in ('resin', 'plastic', 'ember'):
    CAPS[n] = uri((S / f'lit/lit-{n}.webp').read_bytes(), 'image/webp')
CAPS['halo'] = CAPS['red']

html = r'''<title>Decisões do KEYREC</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;500;600&family=DM+Mono:wght@300;400;500&display=swap">
<style>
/* layout: one column of decisions, each a row of option cards; a fixed summary bar at the bottom. Single dark theme: the lit keys need it. */
:root{color-scheme:dark;--bg:#0b0b0d;--card:#151518;--line:#2a2a30;--fg:#f2f2f4;--dim:#a1a1a8;--red:#ff4033;--sel:#5c8bff}
body{background:var(--bg);color:var(--fg);font:300 14px/1.55 "Sora",system-ui,sans-serif;padding-block:32px 190px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
main{max-width:1040px;margin:0 auto;display:flex;flex-direction:column;gap:56px}
h1{font-weight:500;font-size:26px;line-height:1.25;margin:0 0 8px}h2{font-weight:500;font-size:18px;margin:0 0 4px}
p{margin:0;max-width:68ch;color:var(--dim)}
fieldset{border:0;margin:0;padding:0;min-width:0}legend{padding:0}
.opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px;margin-top:16px}
label.opt{display:flex;flex-direction:column;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;cursor:pointer;min-width:0}
label.opt:has(input:checked){border-color:var(--sel);box-shadow:0 0 0 1px var(--sel)}
label.opt:has(input:focus-visible){outline:2px solid var(--sel);outline-offset:3px}
label.opt input{position:absolute;opacity:0;pointer-events:none}
.name{display:flex;gap:8px;align-items:center;font-weight:500;flex-wrap:wrap}
.id{display:inline-grid;place-items:center;min-width:22px;height:22px;border-radius:6px;background:#fff;color:#000;font-size:12px}
.rec{font-size:11px;font-weight:500;color:var(--red);border:1px solid var(--red);border-radius:99px;padding:1px 8px}
.opt small{color:var(--dim);font-size:12px;line-height:1.5}
.stage{display:flex;align-items:center;justify-content:center;gap:12px;min-height:120px;border-radius:10px;background:#000;padding:12px;flex-wrap:wrap}
.k{position:relative;display:inline-grid;place-items:center;width:var(--s,40px);height:var(--s,40px);flex:none;background:center/100% 100% no-repeat;font:300 calc(var(--s,40px)*.26)/1 "Sora",sans-serif;letter-spacing:.1em;color:#fff;padding-bottom:calc(var(--s,40px)*.2);box-sizing:border-box}
.k.on{filter:drop-shadow(0 0 var(--g1,10px) rgba(255,40,24,.85)) drop-shadow(0 0 var(--g2,26px) rgba(255,40,24,.5))}
.k.halo.on{filter:brightness(1.35) saturate(1.4) drop-shadow(0 0 var(--g1,10px) #ff2818) drop-shadow(0 0 var(--g2,26px) rgba(255,40,24,.65))}
.k.ember{color:#3d0200;font-weight:600;text-shadow:0 0 4px #ffd9b0,0 0 8px #ffb27a}
.k.pausedamber{filter:drop-shadow(0 0 10px rgba(255,170,30,.75))}
@keyframes breathe{50%{filter:brightness(.82) drop-shadow(0 0 4px rgba(255,40,24,.5))}}
.pulse{animation:breathe 1.6s ease-in-out infinite}.pulse.slow{animation-duration:3.2s}
@media (prefers-reduced-motion:reduce){.pulse{animation:none}}
.pill{width:248px;max-width:100%;height:48px;box-sizing:border-box;border-radius:99px;background:#18181b;box-shadow:0 0 0 .5px rgba(255,255,255,.14);display:flex;align-items:center;gap:6px;padding:0 8px 0 12px;font:400 13px "DM Mono",monospace}
.pill .k{--s:30px;--g1:7px;--g2:16px;font-size:10px}
.pill .sp{flex:1}.meter{display:flex;gap:2px;height:16px}.meter i{width:3px;border-radius:2px;background:#9be15d}.meter i:nth-child(n+6){background:#3a3a40}
.dots{color:var(--dim);letter-spacing:1px;padding:0 4px}
.bars{display:flex;flex-direction:column;gap:6px;width:100%}
.bar{display:flex;align-items:center;justify-content:flex-end;gap:10px;height:28px;border-radius:6px;padding:0 10px;font:400 11px "Sora",sans-serif}
.bar span{margin-right:auto;font-size:10px;opacity:.7}
.bar.mac{background:#e9e9ec;color:#111}.bar.macd{background:#26262b;color:#eee}.bar.win{background:#1f1f23;color:#eee;height:40px}.bar.lin{background:#000;color:#eee;border:1px solid #222}
.zoom{image-rendering:auto;width:72px;height:72px}
.facts{border-collapse:collapse;width:100%;font-size:13px}.facts td,.facts th{border-top:1px solid var(--line);padding:10px 12px 10px 0;text-align:left;vertical-align:top}.facts th{font-weight:500}.facts td{color:var(--dim)}
.scroll{overflow-x:auto}
.dock{position:fixed;left:0;right:0;bottom:0;background:rgba(16,16,19,.96);border-top:1px solid var(--line);padding:12px max(16px,env(safe-area-inset-right,0px)) calc(12px + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));z-index:5}
.dock>div{max-width:1040px;margin:0 auto;display:flex;gap:16px;align-items:center;flex-wrap:wrap}
#out{flex:1 1 260px;min-width:0;font:400 12px/1.6 "DM Mono",monospace;color:var(--dim);user-select:all;overflow-wrap:anywhere}
button{font:500 13px "Sora",sans-serif;border:0;border-radius:8px;padding:10px 14px;background:var(--fg);color:#000;cursor:pointer}button.alt{background:var(--line);color:var(--fg)}
button:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
</style>
<main>
<header><h1>Decisões do KEYREC: luz de gravação e ícone da bandeja</h1>
<p>Escolha uma opção em cada ponto. A barra de baixo junta as letras; copie e me mande. Nada foi mudado no design system ainda.</p></header>
<div id="decisions"></div>
<section><h2>O que cada sistema permite na bandeja</h2>
<p>Hoje a spec pede um contorno monocromático com “C”. O projeto ainda não tem código de bandeja, então trocar agora não custa retrabalho no app. A tabela vem do que conheço dessas plataformas; não testei em Mac nem em Linux.</p>
<div class="scroll"><table class="facts"><tr><th>Sistema</th><th>Tecla vermelha “KR”?</th><th>Ressalvas</th></tr>
<tr><th>Windows</th><td>Sim. É um ícone colorido normal na área de notificação.</td><td>Precisa de ICO com 16, 20, 24 e 32 px. A 16 px duas letras ficam no limite. O Windows pode esconder o ícone no menu de ocultos.</td></tr>
<tr><th>macOS</th><td>Sim, se o ícone não for marcado como “template”.</td><td>A Apple recomenda ícones monocromáticos na barra de menus. Um ícone colorido é aceito, mas destoa dos vizinhos e não se adapta sozinho ao fundo.</td></tr>
<tr><th>Linux</th><td>Sim, em PNG.</td><td>No GNOME o ícone só aparece com a extensão AppIndicator. O clique no ícone não é confiável; o menu é o caminho.</td></tr></table></div></section>
</main>
<div class="dock"><div><div id="out" aria-live="polite"></div><button type="button" id="suggest" class="alt">Marcar as recomendadas</button><button type="button" id="copy">Copiar escolhas</button></div></div>
<script>
const CAPS=__CAPS__, TRAY=__TRAY__;
const cap=(kind,text='',cls='',s=56)=>`<span class="k ${kind==='halo'?'halo':''} ${kind==='ember'?'ember':''} ${cls}" style="--s:${s}px;background-image:url(${CAPS[kind]})">${text}</span>`;
let pick={};
const lit=()=>({A:'resin',B:'plastic',C:'ember',D:'halo'}[pick.luz]||'ember');
const letters=()=>({A:'KR',B:'kr',C:'R'}[pick.letras]||'KR');
const img=(t,s,z,css)=>`<img alt="${t} ${s}" src="${TRAY[t+'|'+s+'|'+z]}" style="width:${css}px;height:${css}px">`;
const pill=(inner)=>`<div class="pill">${inner}</div>`;
const meter='<span class="meter">'+'<i></i>'.repeat(8)+'</span>', time='<span>00:12:47</span>';
const bars=(state,mono)=>{const t=letters();return `<div class="bars">
<div class="bar mac"><span>macOS claro</span>${img(t,mono?'tplb':state,32,18)}19:46</div>
<div class="bar macd"><span>macOS escuro</span>${img(t,mono?'tplw':state,32,18)}19:46</div>
<div class="bar win"><span>Windows 16 px</span>${img(t,state,16,16)}19:46</div>
<div class="bar lin"><span>Linux 22 px</span>${img(t,state,22,22)}19:46</div></div>`};

const D=[
{id:'luz',title:'1. Como a tecla de gravar acende',why:'A bolinha sai; a tecla inteira vira a luz. As três primeiras são renders 3D novos.',rec:'C',opts:[
 ['A','Resina acesa','Vidro vermelho iluminado por baixo. Mostra o encaixe, como o “r” azul.',()=>cap('red')+cap('resin','','on',64)],
 ['B','Plástico aceso','A tecla fosca inteira emite luz. A mais uniforme e a mais legível com texto.',()=>cap('red')+cap('plastic','','on',64)],
 ['C','Brasa','Ponto de luz quente dentro da tecla. A própria tecla lê como o sinal de gravação.',()=>cap('red')+cap('ember','','on',64)],
 ['D','Halo','A tecla atual mais clara, com brilho ao redor. A mais simples de implementar.',()=>cap('red')+cap('halo','','on',64)]]},
{id:'forca',title:'2. Força e movimento do brilho',why:'Vale durante a gravação. Com “reduzir movimento” ligado no sistema, nada pulsa.',rec:'B',opts:[
 ['A','Contido, parado','Visível sem chamar atenção em gravações longas.',()=>`<span style="--g1:6px;--g2:12px">${cap(lit(),'','on',56)}</span>`],
 ['B','Forte, respirando','Brilho grande que respira a cada 1,6 s. Mostra que está gravando agora.',()=>`<span style="--g1:16px;--g2:38px">${cap(lit(),'','on pulse',56)}</span>`],
 ['C','Forte, parado','O máximo de luz, sem nada se mexendo.',()=>`<span style="--g1:16px;--g2:38px">${cap(lit(),'','on',56)}</span>`]]},
{id:'legenda',title:'3. O que está escrito na tecla de gravar',why:'No início (apagada) e gravando (acesa).',rec:'B',opts:[
 ['A','“rec” sempre','Mais claro para quem usa pela primeira vez.',()=>cap('red','rec','',56)+cap(lit(),'rec','on',56)],
 ['B','“rec”, depois ■','Parada diz o que faz; acesa mostra que o clique para a gravação.',()=>cap('red','rec','',56)+cap(lit(),'■','on',56)],
 ['C','Sem nada','A tecla é a própria bolinha de gravar. Precisa de dica ao passar o mouse e de rótulo para leitor de tela.',()=>cap('red','','',56)+cap(lit(),'','on',56)]]},
{id:'pill',title:'4. A pílula durante a gravação',why:'Hoje há uma bolinha à esquerda do tempo e outra dentro da tecla de parar. As duas saem.',rec:'B',opts:[
 ['A','Só a tecla de parar acesa','Mesma ordem de hoje, sem a bolinha. Sobra espaço para o medidor.',()=>pill(time+meter+'<span class="sp"></span>'+cap('dark','ii','',30)+cap(lit(),'■','on',30)+'<span class="dots">⋯</span>')],
 ['B','Acesa à esquerda, e ela para','A tecla acesa ocupa o lugar da bolinha e é o botão de parar. Um sinal só.',()=>pill(cap(lit(),'■','on',30)+time+meter+'<span class="sp"></span>'+cap('dark','ii','',30)+'<span class="dots">⋯</span>')],
 ['C','Luz que só indica','Tecla acesa sem função à esquerda; parar continua à direita, apagada. Duas teclas vermelhas.',()=>pill(cap(lit(),'','on',30)+time+meter+'<span class="sp"></span>'+cap('dark','ii','',30)+cap('red','■','',30)+'<span class="dots">⋯</span>')]]},
{id:'pausa',title:'5. Quando está pausado',why:'Precisa ser diferente de gravando sem depender só da cor.',rec:'A',opts:[
 ['A','A luz apaga','A tecla volta ao vermelho comum e o tempo pisca. O mais claro: sem luz, sem gravação.',()=>pill(cap('red','■','',30)+'<span class="pulse slow" style="color:#a1a1a8">00:12:47</span><span class="sp"></span>'+cap('dark','▶','',30))],
 ['B','Acende âmbar','Muda a cor da luz. Indica “em espera” sem apagar.',()=>pill(cap('amber','ii','pausedamber',30)+'<span style="color:#a1a1a8">00:12:47</span><span class="sp"></span>'+cap('dark','▶','',30))],
 ['C','Respira devagar','Continua vermelha, pulsando no dobro do tempo. Pode parecer que ainda grava.',()=>pill(cap(lit(),'■','on pulse slow',30)+'<span style="color:#a1a1a8">00:12:47</span><span class="sp"></span>'+cap('dark','▶','',30))]]},
{id:'letras',title:'6. Letras do ícone da bandeja',why:'Tecla vermelha. À esquerda ampliado; embaixo no tamanho real de 16 px.',rec:'A',opts:['KR','kr','R'].map((t,i)=>['ABC'[i],t==='R'?'Só “R”':'“'+t+'”',
 {KR:'Maiúsculas, o que você pediu. Lê melhor em tamanho pequeno.',kr:'Minúsculas como nas teclas. Mais delicado, perde força a 16 px.',R:'Uma letra só, a mais nítida. Deixa de dizer “KeyRec”.'}[t],
 ()=>`<img class="zoom" alt="${t}" src="${TRAY[t+'|idle|128']}">${img(t,'idle',16,16)}${img(t,'idle',22,22)}${img(t,'idle',32,32)}`])},
{id:'bandeja',title:'7. O ícone enquanto grava',why:'Parado, a tecla é vermelho escuro. Esta escolha é o que muda quando grava.',rec:'A',opts:[
 ['A','Acende','Vermelho vivo com borda quente, igual à tecla do app. Pausado fica âmbar.',()=>bars('lit')],
 ['B','Inverte','Face branca com letras vermelhas. Contraste máximo com o estado parado.',()=>bars('white')],
 ['C','Acende e mostra o tempo','Como a A, com o tempo ao lado no macOS. Nos outros sistemas o tempo fica na dica do ícone.',()=>bars('lit').replaceAll('19:46','<b style="font:400 11px \'DM Mono\'">12:47</b>')]]},
{id:'mac',title:'8. Ícone parado no macOS',why:'No Windows e no Linux a tecla é vermelha nos dois estados.',rec:'A',opts:[
 ['A','Vermelho também','Marca igual nos três sistemas, como você pediu.',()=>bars('idle')],
 ['B','Monocromático parado, vermelho gravando','Segue o padrão da Apple e faz o vermelho significar “gravando”.',()=>bars('idle',true)]]}];

function render(){
 document.getElementById('decisions').style.cssText='display:flex;flex-direction:column;gap:48px';
 const active=document.activeElement&&document.activeElement.id;
 document.getElementById('decisions').innerHTML=D.map(d=>`<fieldset><legend><h2>${d.title}</h2></legend><p>${d.why}</p><div class="opts">${d.opts.map(([k,n,desc,view])=>`<label class="opt"><input type="radio" id="${d.id}-${k}" name="${d.id}" value="${k}" ${pick[d.id]===k?'checked':''}><span class="stage">${view()}</span><span class="name"><span class="id">${k}</span>${n}${d.rec===k?'<span class="rec">recomendo</span>':''}</span><small>${desc}</small></label>`).join('')}</div></fieldset>`).join('');
 if(active){const e=document.getElementById(active);if(e)e.focus({preventScroll:true})}
 document.getElementById('out').textContent='Escolhas: '+D.map((d,i)=>(i+1)+'='+(pick[d.id]||'?')).join('  ');
}
const save=()=>{try{localStorage.setItem('keyrec-decisao',JSON.stringify(pick))}catch(e){}};
try{pick=JSON.parse(localStorage.getItem('keyrec-decisao'))||{}}catch(e){}
document.addEventListener('change',e=>{if(e.target.type==='radio'){pick[e.target.name]=e.target.value;save();render()}});
document.getElementById('suggest').onclick=()=>{D.forEach(d=>pick[d.id]=d.rec);save();render()};
document.getElementById('copy').onclick=async e=>{const b=e.target,o=document.getElementById('out');try{await navigator.clipboard.writeText(o.textContent);b.textContent='Copiado'}catch(x){const r=document.createRange();r.selectNodeContents(o);getSelection().removeAllRanges();getSelection().addRange(r);b.textContent='Selecionado, use Ctrl+C'}setTimeout(()=>b.textContent='Copiar escolhas',2000)};
render();
</script>
'''
html = html.replace('__CAPS__', json.dumps(CAPS)).replace('__TRAY__', json.dumps(TRAY))
(S / 'decisao.html').write_text(html, encoding='utf-8')
(S / 'decisao-shot.html').write_text('<!doctype html><meta charset="utf-8">' + html, encoding='utf-8')
print(len(html) // 1024, 'KB')
