"""Abertura e ordem das telas, para a página de revisão design-atual.html (pedido do Gabriel, 2026-12-09).

A abertura é o filme de marca "Teclado aceso" (docs/design/MARCA.md §6), tocado a partir da fonte local
docs/design/motion/abertura/modules: a cena (scene-teclas.js), as teclas (shared.js) e o estilo (base.css) rodam aqui com
um kit mínimo (seg, lerp, eo, palco, assets), com os sprites reais de docs/design/keycaps (white.webp e red.webp).
O som (score.js) depende do sintetizador do artefato de filmes e não toca aqui.
"""
import base64
import json
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
MOTION = HERE.parent / 'motion' / 'abertura' / 'modules'
KEYCAPS = HERE.parent / 'keycaps'


def _mod(name):
    return json.loads((MOTION / f'{name}.json').read_text(encoding='utf-8'))['text']


def _sprite(name):
    return 'data:image/webp;base64,' + base64.b64encode((KEYCAPS / name).read_bytes()).decode()


# Caminho principal no Windows (v1), na ordem em que o usuário encontra as telas; depois as secundárias.
PRIMARY = [
    ('jornada01bandeja', '01', 'Ícone na bandeja', 'o app abre na bandeja; o clique abre o painel'),
    ('jornada04primeiromodelo', '04', 'Primeiro modelo', 'primeira execução no Windows: baixar o modelo de transcrição'),
    ('jornada05idle', '05', 'Idle', 'a tela de onde se grava: fonte, entradas e REC'),
    ('jornada07sources', '07', 'Fontes', 'escolher tela, janela ou região e o áudio; DONE volta ao Idle'),
    ('jornada08regiao', '08', 'Recorte da região', 'só no modo REGION'),
    ('jornada09contagem', '09', 'Contagem', '3, 2, 1 depois do REC'),
    ('jornada10gravando', '10', 'Pílula de gravação', 'gravando: tempo, medidor, pausa e parar'),
    ('jornada13pausado', '13', 'Pílula pausada', 'quando pausa'),
    ('jornada14transcrevendo', '14', 'Transcrevendo', 'depois de parar'),
    ('jornada15concluido', '15', 'Transcrição pronta', 'o resultado'),
]
SECONDARY = [
    ('jornada02menuicone', '02', 'Menu do ícone', 'clique direito na bandeja'),
    ('jornada06idleavisos', '06', 'Avisos no Idle', 'disco cheio, microfone, bloqueios'),
    ('jornada11descartar', '11', 'Descartar', 'confirmação ao descartar a gravação'),
    ('jornada12gravandoavisos', '12', 'Avisos durante a gravação', 'alertas sob a pílula'),
    ('jornada16concluidofalha', '16', 'Concluído sem transcrição', 'quando a transcrição falha'),
    ('jornada17settings', '17', 'Settings', 'modelo, idioma, atalhos, opções'),
    ('jornada18settingsajustes', '18', 'Listas de Settings', 'menus de idioma, formato e qualidade'),
    ('jornada19biblioteca', '19', 'Biblioteca', 'gravações anteriores'),
    ('jornada20sobre', '20', 'Sobre', 'versão e atualização manual'),
    ('jornada03permissoes', '03', 'Permissões', 'só no macOS (segunda fase)'),
]


def _list(items):
    return ''.join(f'<li><a href="#{a}"><b>{n}</b> {t}</a><span>{d}</span></li>' for a, n, t, d in items)


def _scoped(css):
    # as classes do filme (.cap, .layer, .edge...) ficam presas ao palco, para não tocar nas telas da página
    out = []
    for rule in css.strip().splitlines():
        sel, _, body = rule.partition('{')
        sel = ','.join(x.strip() if x.strip().startswith('#stage') else '#stage ' + x.strip() for x in sel.split(','))
        out.append(sel + '{' + body)
    return '\n'.join(out)


def section():
    film = f'''
<div class="ab-stage" id="ab-stage" role="img" aria-label="Abertura: as teclas k e y r e c acendem em onda, o c vermelho é clicado e o LED acende nele">
  <div id="stage"></div>
</div>
<div class="ab-ctl">
  <button type="button" id="ab-play" aria-label="Pausar">❚❚</button>
  <button type="button" id="ab-again">Ver de novo</button>
  <input type="range" id="ab-seek" min="0" max="5" step="0.01" value="0" aria-label="Posição no filme">
  <span class="ab-t" id="ab-t">0,00 s</span>
</div>'''
    head = ('<header class="fx-head"><span class="kr-label">Abertura e fluxo</span><h2>O que o usuário vê primeiro</h2>'
            '<p>A abertura “Teclado aceso” (5 s, MARCA §6) é o filme de marca: está registrada na fonte '
            '(<code>docs/design/motion/abertura/</code>) e toca aqui a partir dela, sem o som. '
            'Hoje ela <b>não roda no app</b>: o KEYREC abre direto na bandeja, sem tela de abertura, e nem a spec nem a jornada a põem no fluxo. '
            'O link antigo do filme publicado não existe mais; a cópia local é a única.</p></header>')
    order = (f'<div class="ab-flow"><div><h3>Caminho principal (Windows, v1)</h3><ol>{_list(PRIMARY)}</ol></div>'
             f'<div><h3>Telas secundárias</h3><ol>{_list(SECONDARY)}</ol></div></div>')
    return f'<div class="card dec" id="abertura"><div class="fx" lang="pt-BR">{head}{film}{order}</div></div>'


CSS = r'''
.ab-stage{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#151517;margin-top:18px}
.ab-stage #stage{position:absolute;left:0;top:0;width:1920px;height:1080px;transform-origin:0 0}
.ab-ctl{display:flex;align-items:center;gap:10px;margin-top:10px}
.ab-ctl button{font:500 13px/18px Sora,sans-serif;border:0;border-radius:8px;padding:8px 14px;min-height:36px;cursor:pointer;background:rgba(0,0,0,.08);color:inherit}
html.dk .ab-ctl button{background:rgba(255,255,255,.1)}
.ab-ctl button:focus-visible,.ab-ctl input:focus-visible{outline:2px solid #2F6BFF;outline-offset:2px}
.ab-ctl input{flex:1;accent-color:#FF3B30}
.ab-t{font:400 12px/16px "DM Mono",monospace;min-width:56px;text-align:right}
.ab-flow{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:24px}
.ab-flow h3{font:500 15px/20px Sora,sans-serif;margin:0 0 8px}
.ab-flow ol{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.ab-flow li{display:grid;gap:1px;font-size:13px;line-height:18px}
.ab-flow li a{color:inherit;text-decoration:none}.ab-flow li a:hover{text-decoration:underline}
.ab-flow li b{font:400 12px/18px "DM Mono",monospace;opacity:.6;margin-right:6px}
.ab-flow li span{font-size:12px;line-height:16px;opacity:.68;padding-left:28px}
'''


def script():
    """O filme: kit mínimo + os módulos da fonte, sem alteração. Pausa fora da tela e respeita movimento reduzido."""
    assets = json.dumps({'cap-white.webp': _sprite('white.webp'), 'cap-red.webp': _sprite('red.webp')})
    return ('<style>' + _scoped(_mod('base.css')) + '</style><script>(function(){'
            'var host=document.getElementById("stage");if(!host)return;'
            'var A=' + assets + ';'
            'var clamp=function(x){return x<0?0:x>1?1:x};'
            'var kit={stage:host,assets:{url:function(n){return A[n]}},'
            'seg:function(t,a,b){return clamp((t-a)/(b-a))},lerp:function(a,b,k){return a+(b-a)*k},'
            'eo:function(k){return 1-Math.pow(1-k,3)},'
            'h:function(s){var d=document.createElement("div");d.innerHTML=s;return d.firstElementChild},'
            'scene:function(id,o){kit._s=o}};'
            + _mod('shared.js') + '\n' + _mod('scene-teclas.js') +
            '\nvar S=kit._s;S.init(kit);'
            'var box=document.getElementById("ab-stage"),seek=document.getElementById("ab-seek"),lab=document.getElementById("ab-t"),'
            'play=document.getElementById("ab-play"),again=document.getElementById("ab-again");'
            'function fit(){host.style.transform="scale("+(box.clientWidth/1920)+")"}'
            'new ResizeObserver(fit).observe(box);fit();'
            'var DUR=5,HOLD=1.5,t=0,on=true,last=null,seen=true;'
            'var reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;'
            'function draw(){var k=Math.min(t,DUR);S.render(k);seek.value=k.toFixed(2);lab.textContent=k.toFixed(2).replace(".",",")+" s"}'
            'function setOn(v){on=v;play.textContent=v?"❚❚":"▶";play.setAttribute("aria-label",v?"Pausar":"Tocar");last=null}'
            'function tick(ts){if(on&&seen){if(last!==null){t+=(ts-last)/1000;if(t>DUR+HOLD)t=0}last=ts;draw()}else last=null;requestAnimationFrame(tick)}'
            'play.addEventListener("click",function(){setOn(!on)});'
            'again.addEventListener("click",function(){t=0;setOn(true);draw()});'
            'seek.addEventListener("input",function(){t=parseFloat(seek.value);setOn(false);draw()});'
            'new IntersectionObserver(function(e){seen=e[0].isIntersecting}).observe(box);'
            'if(reduce){t=DUR;setOn(false)}draw();requestAnimationFrame(tick);'
            '})();</script>')
