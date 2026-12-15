"""O design atual em uma página: as telas da Jornada que têm teclas, já com o interruptor escolhido (versão 3, a alavanca de
lado com o pino de hoje e a fenda de luz), que desde 2026-12-06 é o screens.toggle de verdade. Gera design-atual.html ao lado.

Uso: python docs/design/revisao-telas/design_atual.py
Página de revisão para o Gabriel; a fonte continua sendo screens.py, jornada.py e a DESIGN_SPEC.
"""
import base64
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
GEN = HERE.parent / 'design-system' / 'gerador-fluxos'
sys.path.insert(0, str(GEN))
sys.path.insert(0, str(GEN.parent / 'gerador-hardware'))
import render  # noqa: E402
import jornada as J  # noqa: E402
from kit import CSS as KIT_CSS  # noqa: E402
import decisoes_fontes as DEC  # noqa: E402
import decisoes_modelo as DEC_MODELO  # noqa: E402
import decisoes_rodape as DEC_RODAPE  # noqa: E402
import decisoes_saida as DEC_SAIDA  # noqa: E402  (ponto 12, 2026-12-13)
# rodadas 1 e 2 da abertura (propostas_abertura.py e propostas_abertura2.py) saíram da página em 2026-12-09;
# os arquivos ficam no disco como histórico. A abertura decidida em 2026-12-09 é PC.final() (fonte:
# motion/abertura/abertura-idle.html); a G antiga, PC.section(), fica no arquivo sem renderizar. O filme
# "Teclado aceso" (abertura_fluxo.py) saiu da página no mesmo dia e fica no disco; a ordem das telas, que vinha
# com ele, mora agora aqui (FLOW_PRIMARY, FLOW_SECONDARY, flow_section()).
import propostas_abertura3 as PC  # noqa: E402
# a contagem 3, 2, 1 (tela 09) como player, logo depois da abertura (pedido do Gabriel, 2026-12-10)
import contagem as CG  # noqa: E402

# todas as telas da jornada, da bandeja ao Sobre (pedido do Gabriel, 2026-12-08)
NAMES = list(J.CARDS)

# Ordem das telas (vinha de abertura_fluxo.py, junto do filme): caminho principal no Windows (v1), na ordem em que o
# usuário encontra as telas; depois as secundárias.
FLOW_PRIMARY = [
    ('jornada01bandeja', '01', 'Ícone na bandeja', 'o app abre na bandeja; o clique abre o painel'),
    ('jornada04primeiromodelo', '04', 'Primeiro modelo', 'primeira execução no Windows: baixar o modelo de transcrição'),
    ('jornada05idle', '05', 'Idle', 'a tela de onde se grava: fonte, entradas e REC; a abertura roda no cabeçalho dela'),
    ('jornada07sources', '07', 'Fontes', 'escolher tela, janela ou região e o áudio; DONE volta ao Idle'),
    ('jornada08regiao', '08', 'Recorte da região', 'só no modo REGION'),
    ('jornada09contagem', '09', 'Contagem', '3, 2, 1 depois do REC'),
    ('jornada10gravando', '10', 'Pílula de gravação', 'gravando: tempo, medidor, pausa e parar'),
    ('jornada13pausado', '13', 'Pílula pausada', 'quando pausa'),
    ('jornada14transcrevendo', '14', 'Transcrevendo', 'depois de parar'),
    ('jornada15concluido', '15', 'Transcrição pronta', 'o resultado'),
]
FLOW_SECONDARY = [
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


def _flow_list(items):
    return ''.join(f'<li><a href="#{a}"><b>{n}</b> {t}</a><span>{d}</span></li>' for a, n, t, d in items)


def flow_section():
    head = ('<header class="fx-head"><span class="kr-label">Fluxo</span><h2>Ordem das telas</h2>'
            '<p>O caminho principal no Windows (v1), na ordem em que o usuário encontra as telas, e depois as '
            'secundárias. Cada item leva ao cartão da tela, mais abaixo.</p></header>')
    order = (f'<div class="ab-flow"><div><h3>Caminho principal (Windows, v1)</h3><ol>{_flow_list(FLOW_PRIMARY)}</ol></div>'
             f'<div><h3>Telas secundárias</h3><ol>{_flow_list(FLOW_SECONDARY)}</ol></div></div>')
    return f'<div class="card dec" id="fluxo"><div class="fx" lang="pt-BR">{head}{order}</div></div>'


FLOW_CSS = r'''
.ab-flow{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:24px}
.ab-flow h3{font:500 15px/20px Sora,sans-serif;margin:0 0 8px}
.ab-flow ol{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.ab-flow li{display:grid;gap:1px;font-size:13px;line-height:18px}
.ab-flow li a{color:inherit;text-decoration:none}.ab-flow li a:hover{text-decoration:underline}
.ab-flow li b{font:400 12px/18px "DM Mono",monospace;opacity:.6;margin-right:6px}
.ab-flow li span{font-size:12px;line-height:16px;opacity:.68;padding-left:28px}
'''
FONTS = HERE.parents[2] / 'src' / 'renderer' / 'assets' / 'fonts'


def font_url(name):
    # embutida, para a página abrir sozinha (artefato ou arquivo copiado)
    return 'data:font/woff2;base64,' + base64.b64encode((FONTS / name).read_bytes()).decode()

PAGE_CSS = r'''
html,html body{background:#d9d8d5}
html.dk,html.dk body{background:#0e0e10}
body{margin:0;padding:40px 24px 72px;font-family:Sora,sans-serif;color:#1c1c1e}
html.dk body{color:#ececee}
::selection{background:color-mix(in srgb,#2F6BFF 24%,transparent)}
.top{max-width:740px;margin:0 auto 28px}
h1{font:500 24px/30px Sora,sans-serif;margin:0 0 10px;letter-spacing:-.015em}
.top p{font-size:14px;line-height:22px;margin:0 0 18px;color:#45454a;max-width:64ch}
html.dk .top p{color:#a8a8ae}
.seg{display:inline-flex;gap:4px;padding:3px;border-radius:10px;background:rgba(0,0,0,.06)}
html.dk .seg{background:rgba(255,255,255,.08)}
.seg button{font:500 13px/18px Sora,sans-serif;border:0;border-radius:7px;padding:7px 14px;background:none;color:inherit;cursor:pointer}
.seg button[aria-pressed="true"]{background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.12)}
html.dk .seg button[aria-pressed="true"]{background:#2a2a2e}
.seg button:focus-visible{outline:2px solid #2F6BFF;outline-offset:2px}
nav{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:18px;font-size:12px;line-height:18px}
nav a{color:inherit;opacity:.72;text-decoration:none}nav a:hover{opacity:1;text-decoration:underline}
.cards{display:grid;gap:28px;justify-content:center}
@media (max-width:740px){body{padding:28px 12px 48px}.cards{justify-content:start}h1{font-size:22px;line-height:28px}}
.card{width:700px;border-radius:16px;overflow:hidden;scroll-margin-top:16px}
'''

JS = r'''
(function(){
var root=document.documentElement,wrap=document.getElementById('cards'),bs=document.querySelectorAll('.seg button');
function theme(t){root.setAttribute('data-theme',t);root.setAttribute('data-mode',t);root.style.colorScheme=t;root.classList.toggle('dk',t==='dark');
 bs.forEach(function(b){b.setAttribute('aria-pressed',b.dataset.t===t?'true':'false')})}
bs.forEach(function(b){b.addEventListener('click',function(){theme(b.dataset.t)})});
theme('light');
function fit(){var k=Math.min(1,(document.documentElement.clientWidth-24)/820);wrap.style.zoom=k<1?k:''}
addEventListener('resize',fit);fit();
})();
'''


def build():
    # a alavanca vem do próprio screens.toggle e do bundle.css (seção "pino: alavanca de lado V3")
    cards = [DEC_SAIDA.section(), PC.final(), CG.section(), flow_section(), DEC_RODAPE.section(), DEC.section(), DEC_MODELO.section()]
    links = ['<a href="#decisoes-saida"><b>Output (ponto 12, decidido: B)</b></a>', '<a href="#abertura-escolhida"><b>Abertura</b></a>', '<a href="#contagem"><b>Contagem 3, 2, 1</b></a>', '<a href="#fluxo"><b>Ordem das telas</b></a>', '<a href="#decisoes-rodape"><b>Decidido: rodapé de Fontes</b></a>', '<a href="#decisoes"><b>Decisões em Fontes</b></a>', '<a href="#decisoes-modelo"><b>Decisão em Modelos</b></a>']
    for name in NAMES:
        fn, subtitle = J.CARDS[name]
        anchor = name.lower()
        cards.append(f'<div class="card" id="{anchor}"><div class="fx" lang="pt-BR">{fn()}</div></div>')
        num, rest = subtitle.split(':', 1)
        links.append(f'<a href="#{anchor}">{num.split()[-1]} {rest.strip().split(",")[0]}</a>')
    head = ('<div class="top"><h1>KEYREC · design atual</h1>'
            '<p>Todas as telas da jornada como estão hoje no design system (v26, spec 1.6.5): a abertura no cabeçalho do Idle (decidida em 2026-12-09), alavanca V3, pílula com 16 px nas pontas (280×48), '
            'Fontes em 360×428 com o modo antes das miniaturas de 84 px, o preview da região na miniatura e só DONE no rodapé, keycap OK verde no modelo baixado e alertas com a luz ao lado do ícone.</p>'
            '<div class="seg" role="group" aria-label="Tema"><button type="button" data-t="light" aria-pressed="true">Claro</button>'
            '<button type="button" data-t="dark" aria-pressed="false">Escuro</button></div>'
            f'<nav aria-label="Telas">{"".join(links)}</nav></div>')
    return ('<!doctype html><html lang="pt-BR" data-theme="light" data-mode="light"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1"><title>KEYREC · design atual</title>'
            '<meta name="claude:search" content="Página de revisão com todas as telas de um app de gravação de tela em estilo teclado mecânico, '
            'da bandeja ao Sobre. Cada tela aparece como cartão com anotações, com troca entre tema claro e escuro e links para cada tela.">'
            f'<style>{render.tokens_css()}</style><style>{render.CSS}</style><style>{KIT_CSS}{J.CSS}</style>'
            f'<style>@font-face{{font-family:Sora;src:url({font_url("sora-latin-wght-normal.woff2")})}}'
            f'@font-face{{font-family:"DM Mono";src:url({font_url("dm-mono-latin-400-normal.woff2")})}}{PAGE_CSS}{DEC.CSS}{DEC_RODAPE.CSS}{FLOW_CSS}{PC.CSS}{CG.CSS}</style></head>'
            f'<body>{head}<div class="cards" id="cards">{"".join(cards)}</div>'
            f'<script>{JS}</script>{PC.script()}{CG.script()}</body></html>')


if __name__ == '__main__':
    out = HERE / 'design-atual.html'
    out.write_text(build(), encoding='utf-8')
    print(out, f'{out.stat().st_size // 1024} KB')
