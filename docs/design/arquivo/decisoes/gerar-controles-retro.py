import base64, io, json, pathlib, sys
from PIL import Image, ImageDraw, ImageFont, ImageEnhance

S = pathlib.Path(sys.argv[1])
KC = pathlib.Path(sys.argv[2])
RET = S / 'retro'
F6 = str(S / 'fontdl/sora-600.ttf')


def uri(b, mime):
    return f'data:{mime};base64,' + base64.b64encode(b).decode()


def webp(p):
    return uri(pathlib.Path(p).read_bytes(), 'image/webp')


def png(im):
    b = io.BytesIO()
    im.save(b, 'PNG', optimize=True)
    return uri(b.getvalue(), 'image/png')


IMG = {p.stem: webp(p) for p in RET.glob('*.webp')}
IMG.update({f'cap-{n}': webp(KC / f'{n}.webp') for n in ('red', 'dark', 'white', 'orange')})


# ---------- tray, second round ----------
def text(d, xy, s, size, fill):
    d.text(xy, s, font=ImageFont.truetype(F6, size), fill=fill, anchor='mm', stroke_width=max(1, size // 40), stroke_fill=fill)


def tray(kind, lit):
    n = 512
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if kind in ('render', 'duo', 'button'):
        src = Image.open(RET / 'push-red.png' if kind == 'button' else KC / 'red.webp').convert('RGBA')
        if lit:
            a = src.getchannel('A')
            src = ImageEnhance.Brightness(src.convert('RGB')).enhance(1.45).convert('RGBA')
            src.putalpha(a)
    if kind == 'render':      # the real rendered keycap with the legend on its dish
        im.alpha_composite(src.resize((n, n), Image.LANCZOS))
        text(ImageDraw.Draw(im), (n / 2, n * .40), 'KR', 215, 'white')
    elif kind == 'button':    # the retro round push button
        s = src.copy()
        s.thumbnail((n, n), Image.LANCZOS)
        s = s.resize((n, int(n * s.height / s.width)), Image.LANCZOS)
        im.alpha_composite(s, (0, (n - s.height) // 2))
        text(ImageDraw.Draw(im), (n / 2, n * .45), 'KR', 190, 'white')
    elif kind == 'duo':       # two caps, K and R, stepped like a keyboard
        small = src.resize((330, 330), Image.LANCZOS)
        im.alpha_composite(small, (0, 8))
        text(ImageDraw.Draw(im), (165, 140), 'K', 190, 'white')
        im.alpha_composite(small, (182, 174))
        text(ImageDraw.Draw(im), (347, 306), 'R', 190, 'white')
    else:                     # flat side profile: trapezoid skirt and dished top
        body, face = ('#c8130c', '#ff4a38') if lit else ('#86100b', '#d0251c')
        d.polygon([(92, 40), (420, 40), (506, 440), (6, 440)], fill=body)
        d.rounded_rectangle([6, 380, 506, 486], radius=50, fill=body)
        d.rounded_rectangle([86, 28, 426, 356], radius=72, fill=face)
        text(d, (n / 2, 192), 'KR', 205, 'white')
    return im


TRAY = {f'{k}|{s}|{z}': png(tray(k, s == 'lit').resize((z, z), Image.LANCZOS))
        for k in ('render', 'flat', 'duo', 'button') for s in ('idle', 'lit') for z in (16, 22, 32, 128)}

PAGE = r'''<title>Controles retrô do KEYREC</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;500&family=DM+Mono:wght@400;500&display=swap">
<style>
/* layout: one section per component: renders, the screen it would live in, then choices. Fixed summary bar. Dark page; screens shown on the product's light and dark pop-ups. */
:root{color-scheme:dark;--bg:#0b0b0d;--card:#151518;--line:#2a2a30;--fg:#f2f2f4;--dim:#a1a1a8;--org:#ff7a1a;--sel:#5c8bff}
body{background:var(--bg);color:var(--fg);font:300 14px/1.55 "Sora",system-ui,sans-serif;padding-block:32px 200px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
main{max-width:1040px;margin:0 auto;display:flex;flex-direction:column;gap:64px}
h1{font-weight:500;font-size:26px;line-height:1.25;margin:0 0 8px}h2{font-weight:500;font-size:19px;margin:0 0 4px}h3{font:500 11px/16px "Sora",sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--dim);margin:20px 0 8px}
p{margin:0;max-width:72ch;color:var(--dim)}
.new{display:inline-block;font-size:11px;font-weight:500;color:var(--org);border:1px solid var(--org);border-radius:99px;padding:1px 8px;margin-left:8px;vertical-align:middle}
.row{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start}
.stage{display:flex;gap:28px;flex-wrap:wrap;align-items:center;justify-content:center;background:#202024;border-radius:14px;padding:24px;margin-top:14px}
.opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px}
label.o{display:flex;flex-direction:column;gap:8px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;cursor:pointer;min-width:0}
label.o:has(input:checked){border-color:var(--sel);box-shadow:0 0 0 1px var(--sel)}
label.o:has(input:focus-visible){outline:2px solid var(--sel);outline-offset:3px}
label.o input{position:absolute;opacity:0;pointer-events:none}
.o b{font-weight:500}.o small{color:var(--dim);font-size:12px;line-height:1.5}.o .pic{display:flex;justify-content:center;align-items:center;gap:14px;min-height:96px;background:#202024;border-radius:8px;flex-wrap:wrap;padding:8px}
.rec{color:var(--org);font-size:11px;font-weight:500}
.pop{width:320px;max-width:100%;box-sizing:border-box;border-radius:18px;background:#ecebe8;color:#1c1c1e;padding:16px;display:flex;flex-direction:column;gap:12px;font-size:13px}
.pop.d{background:#161618;color:#f2f2f4;box-shadow:0 0 0 .5px rgba(255,255,255,.14)}
.lb{font:500 10px/12px "Sora",sans-serif;letter-spacing:.14em;text-transform:uppercase;opacity:.65}
.ln{display:flex;align-items:center;gap:10px}.ln .g{flex:1;min-width:0}
.mono{font-family:"DM Mono",monospace}
.k{display:inline-grid;place-items:center;height:40px;min-width:40px;box-sizing:border-box;padding:0 10px 8px;background:center/100% 100% no-repeat;font:300 11px/1 "Sora",sans-serif;letter-spacing:.1em;color:#fff}
.cap{font:500 10px "Sora",sans-serif;letter-spacing:.14em;text-transform:uppercase;text-align:center;opacity:.7}
.knobs{display:flex;gap:28px;justify-content:center}.kn{display:flex;flex-direction:column;align-items:center;gap:6px}
.dial{position:relative;width:76px;height:76px;display:grid;place-items:center}.dial img{max-width:56px;transform:rotate(var(--a,0deg))}
.dial i{position:absolute;width:3px;height:3px;border-radius:2px;background:currentColor;opacity:.5;left:36.5px;top:36.5px;transform:rotate(var(--r)) translateY(-35px)}
.lcd{background:#120602;border:4px solid #050505;border-radius:10px;padding:10px 12px;color:#ff7a1a;font-family:"DM Mono",monospace;text-shadow:0 0 6px rgba(255,110,20,.7);background-image:linear-gradient(rgba(255,122,26,.09) 1px,transparent 1px),linear-gradient(90deg,rgba(255,122,26,.09) 1px,transparent 1px);background-size:6px 6px}
.lcd .tags{display:flex;justify-content:space-between;font-size:10px}.lcd .tags b{background:#ff7a1a;color:#120602;border-radius:3px;padding:0 6px;text-shadow:none;font-weight:500}
.lcd .big{font-size:30px;line-height:36px}.bars{display:flex;gap:3px;align-items:flex-end;height:34px}.bars i{flex:1;background:repeating-linear-gradient(0deg,#ff7a1a 0 3px,transparent 3px 5px);height:var(--h)}
.grille{height:46px;width:190px;max-width:100%;background:radial-gradient(circle,currentColor 2.2px,transparent 2.8px) 0 0/11px 11px;opacity:.55;margin:0 auto}
.plate{position:relative;border-radius:10px;border:1px solid rgba(0,0,0,.14);background:#f4f3f0;padding:14px 22px}
.plate::before,.plate::after{content:"";position:absolute;width:8px;height:8px;border-radius:50%;border:1.5px solid rgba(0,0,0,.3);top:8px;left:8px}.plate::after{left:auto;right:8px}
.facts{margin-top:6px;font-size:12px}
.dock{position:fixed;left:0;right:0;bottom:0;background:rgba(16,16,19,.97);border-top:1px solid var(--line);padding:12px max(16px,env(safe-area-inset-right,0px)) calc(12px + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));z-index:5}
.dock>div{max-width:1040px;margin:0 auto;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
#out{flex:1 1 300px;min-width:0;max-height:76px;overflow:auto;font:400 11.5px/1.6 "DM Mono",monospace;color:var(--dim);user-select:all}
button.b{font:500 13px "Sora",sans-serif;border:0;border-radius:8px;padding:10px 14px;background:var(--fg);color:#000;cursor:pointer}button.b.alt{background:var(--line);color:var(--fg)}
button.b:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
</style>
<main id="m"></main>
<div class="dock"><div><div id="out" aria-live="polite"></div><button type="button" class="b alt" id="sg">Marcar as recomendadas</button><button type="button" class="b" id="cp">Copiar escolhas</button></div></div>
<script>
const IMG=__IMG__, TRAY=__TRAY__;
const im=(n,w,extra='')=>`<img src="${IMG[n]}" alt="" style="width:${w}px;${extra}">`;
const key=(c,t,w)=>`<span class="k" style="background-image:url(${IMG['cap-'+c]});${w?'width:'+w+'px;':''}${c==='white'?'color:#1c1c1f;':''}">${t}</span>`;
const sw=on=>im(on?'switch-on':'switch-off',48);
const ticks=()=>[-135,-90,-45,0,45,90,135].map(a=>`<i style="--r:${a}deg"></i>`).join('');
const dial=(k,a,label,val)=>`<div class="kn"><div class="dial">${ticks()}${im(k,56,'--a:'+a+'deg;transform:rotate('+a+'deg)')}</div><span class="cap">${label}</span>${val?`<span class="mono" style="font-size:12px">${val}</span>`:''}</div>`;
const pop=(body,d)=>`<div class="pop ${d?'d':''}">${body}</div>`;
const lcd=(body)=>`<div class="lcd">${body}</div>`;
const bars=h=>`<div class="bars">${h.map(v=>`<i style="--h:${v}%"></i>`).join('')}</div>`;
const KN={A:['knob-cone-grey','knob-cone-white'],B:['knob-flat-orange','knob-flat-white'],C:['knob-ribbed','knob-ribbed']};
let one={}, many={};
const S=[
{id:'chave',t:'1. Chave deslizante laranja',w:'Substitui o interruptor verde atual. Não muda nenhuma função: é a troca mais segura.',stage:()=>im('switch-off',150)+im('switch-on',150),
 mock:()=>pop(`<span class="lb">Audio</span><div class="ln"><span class="g">MacBook Pro Mic</span>${sw(true)}</div><div class="ln"><span class="g">System Audio</span>${sw(false)}</div><span class="lb">General</span><div class="ln"><span class="g">Launch at login</span>${sw(true)}</div>`)+pop(`<span class="lb">Audio</span><div class="ln"><span class="g">MacBook Pro Mic</span>${sw(true)}</div><div class="ln"><span class="g">System Audio</span>${sw(false)}</div>`,1),
 where:[['A','Idle e Fontes','Microfone e áudio do sistema.',1],['B','Ajustes','Todas as opções liga/desliga.',1],['N','Não usar','Fica o interruptor atual.']]},
{id:'knob',t:'2. Knob giratório',nw:1,w:'Para controlar o ganho do microfone e do sistema. Ajuste de ganho não existe na spec hoje: escolher isto cria uma função nova no app.',stage:()=>['knob-cone-white','knob-cone-grey','knob-flat-white','knob-flat-orange','knob-flat-dark','knob-ribbed'].map(n=>im(n,92)).join(''),
 style:[['A','Cônico (Braun)','Ponto laranja marca a posição.',()=>im('knob-cone-grey',64)+im('knob-cone-white',64),1],['B','Disco com pino (mixer)','Cor identifica o canal.',()=>im('knob-flat-orange',64)+im('knob-flat-white',64)],['C','Serrilhado','Mais “instrumento”, bom para posições fixas.',()=>im('knob-ribbed',72)]],
 mock:()=>{const k=KN[one['knob-estilo']||'A'];return pop(`<span class="lb">Input gain</span><div class="knobs">${dial(k[0],-30,'Mic','-6 dB')}${dial(k[1],45,'System','+3 dB')}</div>`)+pop(`<span class="lb">Model</span><div class="knobs">${dial('knob-ribbed',-45,'tiny · base · small · medium · large','base · 142 MB')}</div>`,1)},
 where:[['A','Fontes: ganho','Mic e sistema, em 02 Sources. Função nova.',1],['B','Ajustes: modelo','Gira entre tiny e large. Mostra menos informação que a lista atual.'],['C','Ajustes: contagem','0, 3, 5 ou 10 segundos.'],['N','Não usar','']]},
{id:'fader',t:'3. Fader linear',w:'Controle deslizante com escala. Serve para valores contínuos ou de poucos passos.',stage:()=>im('fader',420,'max-width:100%'),
 mock:()=>pop(`<span class="lb">Countdown</span>${im('fader',288,'max-width:100%')}<div class="ln mono" style="font-size:11px;justify-content:space-between"><span>0</span><span>3</span><span>5</span><span>10 s</span></div>`)+pop(`<span class="lb">Playback</span>${im('fader',288,'max-width:100%')}<div class="ln mono" style="font-size:11px;justify-content:space-between"><span>00:07:52</span><span>00:12:47</span></div>`,1),
 where:[['A','Ajustes: contagem e qualidade','No lugar das listas.',1],['B','Concluído: posição do vídeo','Barra de reprodução na transcrição. Função nova.'],['C','Fontes: ganho','Alternativa ao knob.'],['N','Não usar','']]},
{id:'lcd',t:'4. Visor laranja',w:'Tela embutida no estilo do mixer: tempo, níveis e progresso num só lugar. Desenhado em CSS, nítido em qualquer tamanho.',stage:()=>`<div style="width:220px">${lcd(`<div class="tags"><b>MIC</b><b>SYS</b></div><div class="big">00:12:47</div>${bars([40,65,80,55,90,70,45,30,60,75,50,35])}<div class="tags"><span>REC</span><span>1080p</span></div>`)}</div>`,
 mock:()=>pop(lcd(`<div class="tags"><b>READY</b><span>Display 1</span></div>${bars([30,55,70,45,80,60,35,20,50,65,40,25])}`)+`<div class="ln">${key('red','rec',56)}<b class="g" style="font-weight:500">Start recording</b></div>`)+pop(lcd(`<div class="tags"><b>TRANSCRIBING</b><span>base · pt-BR</span></div><div class="big">64%</div>${bars([90,90,90,90,90,90,90,90,18,18,18,18])}`),1),
 where:[['A','Idle: medidores','Substitui as duas linhas de volume.',1],['B','Transcrevendo: progresso','No lugar da barra azul.',1],['C','Concluído: resumo','Duração, palavras e modelo.'],['N','Não usar','']]},
{id:'botao',t:'5. Botão redondo',w:'Botão grande de pedal. Chama muito a atenção, então só um por tela. O REC continua sendo a tecla que acende, como você escolheu.',stage:()=>im('push-orange',120)+im('push-red',120),
 mock:()=>pop(`<span class="lb">Export</span><div class="ln">${key('white','txt')}${key('white','srt')}${key('white','md')}<span class="g"></span><div class="kn">${im('push-orange',52)}<span class="cap">copy</span></div></div>`)+pop(`<b style="font-weight:500">Two quick permissions</b><div class="kn">${im('push-orange',64)}<span class="cap">continue</span></div>`,1),
 where:[['A','Concluído: copiar','No lugar da tecla laranja.',1],['B','Primeira execução: continuar','A única ação da tela.'],['N','Não usar','']]},
{id:'alavanca',t:'6. Alavanca',w:'Liga/desliga de metal. Mais teatral que a chave; funciona melhor para uma única opção importante.',stage:()=>im('lever-off',96)+im('lever-on',96),
 mock:()=>pop(`<div class="ln"><span class="g">Translate to English</span>${im('lever-off',34)}</div><div class="ln"><span class="g">Hide pop-up in capture</span>${im('lever-on',34)}</div>`),
 where:[['A','Ajustes: ocultar o pop-up','A opção que muda o que aparece no vídeo.'],['B','Ajustes: traduzir','Liga a tradução.'],['N','Não usar','A chave já cobre esses casos.',1]]},
{id:'detalhes',t:'7. Plaquetas e grade de furos',w:'Elementos de acabamento: placa com parafusos para cabeçalhos e a grade de alto-falante da Braun para estados de espera.',stage:()=>`<div class="plate" style="color:#1c1c1e;width:200px"><b style="font-weight:500;font-size:20px">KEYREC</b><br><span class="lb">2 ch recorder</span></div><div style="color:#d6d6d6;width:200px"><div class="grille"></div></div>`,
 mock:()=>pop(`<div class="plate"><b style="font-weight:500">Two quick permissions</b><br><span style="font-size:11px;opacity:.7">Nothing leaves your computer.</span></div>`)+pop(`<div class="grille"></div><div class="cap">listening</div>`,1),
 where:[['A','Primeira execução: cabeçalho','Placa no topo.'],['B','Transcrevendo: grade','Preenche o tempo de espera.',1],['N','Não usar','']]}];
const trayBar=(k,s)=>`<img src="${TRAY[k+'|'+s+'|128']}" alt="" style="width:64px"><div style="display:flex;flex-direction:column;gap:4px;font-size:10px"><span style="display:flex;gap:6px;align-items:center;background:#e9e9ec;color:#111;border-radius:5px;padding:3px 8px"><img src="${TRAY[k+'|'+s+'|32']}" alt="" style="width:18px">mac</span><span style="display:flex;gap:6px;align-items:center;background:#1f1f23;border-radius:5px;padding:4px 8px"><img src="${TRAY[k+'|'+s+'|16']}" alt="" style="width:16px">16 px</span><span style="display:flex;gap:6px;align-items:center;background:#000;border-radius:5px;padding:2px 8px"><img src="${TRAY[k+'|'+s+'|22']}" alt="" style="width:22px">linux</span></div>`;
const TR=[['A','Tecla 3D de verdade','O mesmo render das teclas do app, com KR.','render'],['B','Perfil de tecla','Vista de frente: saia em trapézio e topo. A silhueta mais reconhecível a 16 px.','flat',1],['C','Duas teclas, K e R','Escalonadas como num teclado.','duo'],['D','Botão redondo','Combina com os controles retrô. Deixa de ser uma tecla.','button']];
const card=(group,type,k,name,desc,pic,rec)=>{const on=type==='radio'?one[group]===k:(many[group]||[]).includes(k);return `<label class="o"><input type="${type}" id="${group}-${k}" name="${group}" value="${k}" ${on?'checked':''}>${pic?`<span class="pic">${pic}</span>`:''}<b>${name}</b>${desc?`<small>${desc}</small>`:''}${rec?'<span class="rec">recomendo</span>':''}</label>`};
const names=()=>[...S.flatMap(s=>(s.style?[s.id+'-estilo']:[]).concat([s.id])),'bandeja'];
function summary(){return 'Retrô: '+S.map(s=>{const w=(many[s.id]||[]).join('')||'?';return s.id+'='+(s.style?(one[s.id+'-estilo']||'?')+'/':'')+w}).join('  ')+'  bandeja='+(one.bandeja||'?')}
function render(){
 const f=document.activeElement&&document.activeElement.id;
 document.getElementById('m').innerHTML=`<header><h1>Controles retrô do KEYREC</h1><p>Knobs, chaves, faders e visor no mesmo estúdio de render das teclas, na paleta que o app já usa. Em cada componente, marque onde usar (pode marcar mais de um) e copie as escolhas na barra de baixo. Nada foi mudado no design system.</p></header>`+
 S.map(s=>`<section><h2>${s.t}${s.nw?'<span class="new">função nova</span>':''}</h2><p>${s.w}</p><div class="stage">${s.stage()}</div>${s.style?`<h3>Qual estilo</h3><div class="opts">${s.style.map(([k,n,d,pic,rec])=>card(s.id+'-estilo','radio',k,n,d,pic(),rec)).join('')}</div>`:''}<h3>Nas suas telas</h3><div class="row">${s.mock()}</div><h3>Onde usar</h3><div class="opts">${s.where.map(([k,n,d,rec])=>card(s.id,'checkbox',k,n,d,'',rec)).join('')}</div></section>`).join('')+
 `<section><h2>8. Ícone da bandeja, segunda rodada</h2><p>Quatro caminhos novos. Cada um aparece parado e gravando (aceso), ampliado e nos tamanhos reais.</p><div class="opts" style="margin-top:14px;grid-template-columns:repeat(auto-fit,minmax(min(440px,100%),1fr))">${TR.map(([k,n,d,id,rec])=>card('bandeja','radio',k,n,d,trayBar(id,'idle')+trayBar(id,'lit'),rec)).join('')}${card('bandeja','radio','N','Nenhum ainda','Descreva o que falta e eu desenho outros.','')}</div></section>`;
 document.getElementById('out').textContent=summary();
 if(f){const e=document.getElementById(f);if(e)e.focus({preventScroll:true})}
}
const save=()=>{try{localStorage.setItem('keyrec-retro',JSON.stringify({one,many}))}catch(e){}};
try{const v=JSON.parse(localStorage.getItem('keyrec-retro'));if(v){one=v.one||{};many=v.many||{}}}catch(e){}
document.addEventListener('change',e=>{const t=e.target;if(t.type==='radio')one[t.name]=t.value;else if(t.type==='checkbox'){let a=many[t.name]||[];a=t.checked?(t.value==='N'?['N']:a.filter(x=>x!=='N').concat(t.value)):a.filter(x=>x!==t.value);many[t.name]=a.sort()}else return;save();render()});
document.getElementById('sg').onclick=()=>{S.forEach(s=>{if(s.style)one[s.id+'-estilo']=s.style.find(x=>x[4])[0];many[s.id]=s.where.filter(x=>x[3]).map(x=>x[0])});one.bandeja='B';save();render()};
document.getElementById('cp').onclick=async e=>{const b=e.target,o=document.getElementById('out');try{await navigator.clipboard.writeText(o.textContent);b.textContent='Copiado'}catch(x){const r=document.createRange();r.selectNodeContents(o);getSelection().removeAllRanges();getSelection().addRange(r);b.textContent='Selecionado, use Ctrl+C'}setTimeout(()=>b.textContent='Copiar escolhas',2000)};
render();
</script>
'''
html = PAGE.replace('__IMG__', json.dumps(IMG)).replace('__TRAY__', json.dumps(TRAY))
(S / 'retro.html').write_text(html, encoding='utf-8')
(S / 'retro-shot.html').write_text('<!doctype html><meta charset="utf-8">' + html, encoding='utf-8')
print(len(html) // 1024, 'KB')
