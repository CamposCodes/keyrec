"""Abertura, rodada 2: três ideias para escolher (página de revisão design-atual.html; pedido do Gabriel, 2026-12-09).

PROPOSTA, não decisão: nada aqui muda a fonte (MARCA §6, DESIGN_SPEC, motion/abertura, screens.py, app).
A rodada 1 (propostas_abertura.py) foi achada fraca: longa demais para toda inicialização, peças demais, pouca física e
pouco significado. A rodada 2 segue a regra de frequência (Apple: o launch parece instantâneo e não tem splash; Emil
Kowalski: o que se vê com frequência é mais curto e mais sutil, ou não anima). Cada ideia é UM objeto e UM gesto,
cortado três vezes:

  primeira vez        herói de até 2,4 s, uma vez só, depois da instalação e antes do Primeiro modelo; clique ou esc fecham
  toda inicialização  até 600 ms, no ícone da bandeja ou no Idle, sem tela cheia
  carregando          loop calmo de 1,2 a 1,6 s por ciclo para o aquecimento do Whisper e o download do modelo

  D · Um clique    a tecla c é apertada e o toque imprime k e y r e ao lado dela
  E · Sinal        a linha do medidor vira fala, a fala vira 12 barras, as barras viram teclas, as teclas viram keyrec
  F · Sintonia     o knob gira por detentes, a agulha trava na estação keyrec e a alavanca V3 liga

Sprites: os que a página já embute (--kc-white, --kc-red, --knob-crista, --alav-pino, --alav-base, --alav-base-on do
bundle.css), sem nenhum byte de imagem a mais. O palco fica em data-theme="dark" para a alavanca resolver para a base
escura. Só transform, opacity, clip-path e filter são animados. O LED do c nunca acende (MARCA §2).

Uso: importado por design_atual.py (section(), CSS, script()). Tudo preso a #propostas-abertura-2, prefixo pb-.
"""

# --------------------------------------------------------------------------------------------------------------------
# Texto (pt-BR). Batidas: (tempo em s, texto); o tempo vira um botão que leva o player certo até ali.
# --------------------------------------------------------------------------------------------------------------------
VARIANTS = [
    {
        'id': 'd', 'tag': 'D', 'name': 'Um clique', 'lens': ('1,60 s', '0,32 s', '1,4 s'),
        'concept': 'Uma tecla c, de perto, sob uma luz de cima: um clique e a palavra sai dela, como se a tecla tivesse '
                   'digitado keyrec.',
        'aria': {
            'hero': 'Proposta D, primeira vez: a tecla c vermelha sobe um pouco, afunda com um leve achatamento, volta '
                    'com mola e desliza para a direita enquanto as letras k e y r e surgem ao lado dela, formando keyrec',
            'boot': 'Proposta D, toda inicialização: o ícone da bandeja, ampliado, faz um clique de 0,32 s',
            'load': 'Proposta D, carregando: a tecla c afunda e volta bem devagar, como alguém prestes a apertar',
        },
        'hero': [
            (0.00, 'A tecla c entra do escuro em 320 ms: opacidade, 10 px de subida, <code>scale</code> .97 → 1 e '
                   'desfoque 6 → 0 px, com ease-out forte. A luz de cima acende junto.'),
            (0.38, 'Antecipação: a tecla sobe 5 px em 120 ms (ease-in-out) e a sombra de contato se abre.'),
            (0.50, 'Press em 90 ms (<code>duration.press</code>, ease-out forte): desce 14 px com squash '
                   '(<code>scaleY</code> .97, <code>scaleX</code> 1,012), a sombra aperta e a face sai um pouco da luz.'),
            (0.64, 'Release em spring (0,40 s, bounce 0,18): passa 2 px do repouso e assenta. Sem LED.'),
            (0.66, 'O impulso do release leva a tecla 150 px para a direita (440 ms, ease-in-out).'),
            (0.70, 'k e y r e saem da tecla com stagger de 35 ms: cada letra corre 26 px para longe dela em spring '
                   '(bounce 0,15), com desfoque 6 → 0 px. As duas últimas aparecem por baixo da tecla, que sai de cima delas.'),
            (1.25, 'Lockup parado: keyre em Sora leve e a tecla c, na mesma linha de base da legenda.'),
        ],
        'boot': [
            (0.00, 'O ícone aparece na bandeja já no press: desce 2 px em 90 ms com <code>scaleY</code> .97.'),
            (0.09, 'Release em spring (0,23 s, bounce 0,15) até o repouso. Tecla branca: app em segundo plano (MARCA §3).'),
            (0.32, 'Fim. Nada mais anima.'),
        ],
        'load': 'A tecla “respira” como um dedo pousado nela: afunda 1,5 px (na tecla real) e volta em 1,4 s por ciclo, '
                'com seno (não é movimento constante, então não é linear); a sombra aperta no fundo. No app: o c do '
                'wordmark no cabeçalho do Primeiro modelo durante o download e do Transcrevendo durante o aquecimento.',
        'why': [
            '<b>Frequência:</b> o herói tem 1,6 s e roda uma vez; toda inicialização é só um clique de 0,32 s no ícone; '
            'no resto do tempo nada anima.',
            '<b>Menos elementos:</b> uma tecla. As letras não “entram”: são o resultado do clique.',
            '<b>Física:</b> antecipação, press com squash, release em spring com bounce, follow-through no deslize e no '
            'assentamento das letras.',
            '<b>Significado:</b> teclar escreve; o produto transforma o que você fala em texto, e o c é a tecla do app.',
        ],
        'terms': 'antecipação · press com squash (.97) · release em spring (bounce 0,18) · follow-through · stagger (35 ms) · '
                 'blur bridge (6 → 0 px) · oclusão (as letras nascem por baixo da tecla) · respiração (seno) no loop',
        'identity': 'Sprite <code>red</code> da tecla c com a legenda em Sora leve; keyre em Sora leve; luz de cima sobre '
                    'o grafite <code>#151517</code>; o ícone da bandeja (<code>tray_svg</code> fechado) no corte curto.',
        'led': 'Nunca acende. O clique é o “enter” da palavra, não o REC.',
        'reduced': 'Herói e corte curto mostram o quadro final parado, com ▶ para tocar. Carregando: só a opacidade da '
                   'tecla pulsa (1 → .72 → 1).',
    },
    {
        'id': 'e', 'tag': 'E', 'name': 'Sinal', 'lens': ('2,20 s', '0,50 s', '1,4 s'), 'rec': True,
        'concept': 'Voz vira tecla vira texto: a linha do medidor em repouso escuta uma fala, quantiza nas 12 barras, as '
                   'barras viram teclas e as teclas dizem keyrec.',
        'aria': {
            'hero': 'Proposta E, primeira vez: uma linha fina vira forma de onda quando passa uma fala, a onda se quantiza '
                    'em 12 barras do medidor, as barras se juntam duas a duas em silhuetas de tecla e as teclas resolvem '
                    'nas letras k e y r e c, com o c vermelho',
            'boot': 'Proposta E, toda inicialização: as 12 barras do medidor do Idle, ampliadas, sobem em onda e assentam '
                    'em meio segundo',
            'load': 'Proposta E, carregando: uma onda de luz percorre as 12 barras do medidor em loop',
        },
        'hero': [
            (0.00, 'Escuro e uma linha de 2 px, o medidor em repouso, que se desenha do centro em 300 ms (ease-out forte).'),
            (0.22, 'Passa uma fala: a frente da voz corre da esquerda para a direita em movimento constante (linear) e '
                   'a linha vira 60 traços de forma de onda.'),
            (0.90, 'Quantização: cada cinco traços se juntam no centro do grupo (ease-in-out, 220 ms) e viram uma das '
                   '12 barras do medidor, nas cores dele (8 verdes, 3 âmbar, 1 vermelha), com blur bridge de 5 px.'),
            (1.20, 'Morph: as barras se juntam duas a duas e viram silhuetas de tecla (<code>clip-path</code> inset '
                   'com cantos de 20 px, ease-in-out, 350 ms); o par 11–12 vira o c e fica vermelho.'),
            (1.50, 'As silhuetas cruzam para as teclas de verdade (blur bridge 6 px, 250 ms).'),
            (1.58, 'As letras resolvem com stagger de 30 ms: k e y r e c, 8 px de subida e desfoque 6 → 0 px.'),
            (2.00, 'Quadro parado: a fileira keyrec com o c vermelho, sem LED.'),
        ],
        'boot': [
            (0.00, 'O Idle abre com as 12 barras do medidor baixas (8 % da altura).'),
            (0.00, 'Cada barra sobe em spring (0,28 s, bounce 0,15), 20 ms depois da anterior: uma onda única da '
                   'esquerda para a direita, com um lampejo de cor que passa e apaga.'),
            (0.50, 'Todas assentadas no repouso do medidor (cinza, apagado). Fim.'),
        ],
        'load': 'Uma onda de luz percorre as 12 barras da esquerda para a direita, 1,4 s por volta. A fase corre linear '
                '(é movimento constante); cada barra acende e cresce num cosseno elevado, então nenhuma muda de golpe. '
                'Cinza claro, não verde: carregar não é nível nem “tudo certo”. No app: o medidor do Idle enquanto o '
                'modelo aquece e a linha de progresso do Primeiro modelo.',
        'why': [
            '<b>Frequência:</b> 2,2 s uma vez; toda inicialização reusa o medidor que já está no Idle (0,5 s); o loop é o '
            'mesmo medidor, sem peça nova.',
            '<b>Menos elementos:</b> um objeto (o sinal) que muda de forma; nada entra de fora, a linha vira a palavra.',
            '<b>Física:</b> spring com bounce nas barras, blur bridge nos dois morphs, follow-through na subida das letras.',
            '<b>Significado:</b> é literalmente o produto em 2 s: voz (onda) → medidor (o que o app mostra gravando) → '
            'teclas (a marca) → texto (a transcrição).',
        ],
        'terms': 'desenho de linha (<code>scaleX</code>) · forma de onda · frente em movimento constante (linear) · '
                 'quantização · morph por <code>clip-path</code> · blur bridge · stagger (20 e 30 ms) · spring com '
                 'bounce 0,15 · onda em loop (cosseno elevado)',
        'identity': 'O medidor de 12 barras nas cores e proporções dele; os sprites <code>white</code> e <code>red</code> '
                    'da fileira keyrec com o c vermelho; grafite <code>#151517</code>; Sora nas legendas.',
        'led': 'Nunca acende. O vermelho da barra 12 é nível, e vira o c vermelho liso.',
        'reduced': 'Herói e corte curto mostram o quadro final parado, com ▶ para tocar. Carregando: as barras ficam '
                   'paradas e o medidor inteiro pulsa de opacidade.',
    },
    {
        'id': 'f', 'tag': 'F', 'name': 'Sintonia', 'lens': ('2,10 s', '0,25 s', '1,4 s'),
        'concept': 'Um rádio de mesa: o knob gira por detentes, a agulha procura no meio da estática e trava na estação '
                   'keyrec; a alavanca V3 liga.',
        'aria': {
            'hero': 'Proposta F, primeira vez: tudo começa desfocado e com estática; o knob gira três detentes, a agulha '
                    'corre o mostrador e trava na estação keyrec, que entra em foco com o c vermelho, e a alavanca liga',
            'boot': 'Proposta F, toda inicialização: a alavanca V3, ampliada, vira para ligado em 0,25 s',
            'load': 'Proposta F, carregando: a agulha procura a estação, indo e voltando em torno de keyrec com amplitude '
                    'que diminui',
        },
        'hero': [
            (0.00, 'O rádio aparece em 300 ms, desfocado (6 px) e com estática sobre o mostrador.'),
            (0.30, 'Detente 1: o knob carrega 3° contra a trava (80 ms) e salta 40° numa mola criticamente amortecida '
                   '(período 0,3 s, <code>hardware.knob.springPeriod</code>). A agulha segue com inércia (spring, bounce 0,2).'),
            (0.58, 'Detente 2. O foco melhora conforme a agulha se aproxima da estação; a estática cai junto.'),
            (0.86, 'Detente 3: a agulha passa um pouco da estação keyrec, volta e trava (follow-through). Foco total.'),
            (1.20, 'A estação acende: keyrec em DM Mono, o c vermelho, <code>scale</code> .98 → 1.'),
            (1.40, 'A alavanca carrega 4° (90 ms) e vira para ligado com a mola de 260 ms; a fenda verde acende 150 ms '
                   'depois (<code>hardware.pin</code>).'),
            (1.80, 'Quadro parado: rádio sintonizado e ligado.'),
        ],
        'boot': [
            (0.00, 'O Idle abre com a alavanca desligada.'),
            (0.00, 'Carga de 4° em 50 ms e a virada em spring (0,2 s, bounce 0,15); a fenda acende aos 150 ms em 100 ms.'),
            (0.25, 'Ligado. Fim.'),
        ],
        'load': 'A agulha procura a estação: vai e volta em torno de keyrec em seno (yoyo), 1,4 s por ida e volta, com a '
                'amplitude caindo de um ciclo para o outro (amortecimento) antes de recomeçar; o rótulo desfoca de leve '
                'quando ela se afasta. No app: um mostrador fino no Primeiro modelo durante o download.',
        'why': [
            '<b>Frequência:</b> 2,1 s uma vez; toda inicialização é só o snap da alavanca, que o Idle já tem (0,25 s).',
            '<b>Menos elementos:</b> o rádio é um objeto, mas tem três peças (mostrador, knob, alavanca): é a que mais '
            'se afasta da regra.',
            '<b>Física:</b> detentes com carga e mola crítica, agulha com inércia e follow-through, snap da alavanca '
            'com a mola da spec.',
            '<b>Significado:</b> sintonizar é encontrar o sinal: fala que vira foco. É a mais irreverente e retrô, mas '
            'diz “rádio”, não “gravar e transcrever”.',
        ],
        'terms': 'detentes (animação em passos) · antecipação contra a trava · mola criticamente amortecida · inércia e '
                 'follow-through da agulha · foco por distância (blur 6 → 0 px) · estática · snap com preload · yoyo '
                 'amortecido no loop',
        'identity': 'Knob crista (31 quadros de <code>knob-crista</code> em fusão) com os pontos de detente; alavanca V3 '
                    '(<code>alav-pino</code>, <code>alav-base</code> e <code>-on</code>); números do mostrador em DM Mono; '
                    'a estação keyrec com o c vermelho; grafite.',
        'led': 'O LED do c não existe aqui. A fenda verde é a luz de estado do pino, que a MARCA §2 separa do LED.',
        'reduced': 'Herói e corte curto mostram o quadro final parado, com ▶ para tocar. Carregando: a agulha fica na '
                   'estação e só a opacidade dela pulsa.',
    },
]

HEAD = (
    '<header class="fx-head"><span class="kr-label">Abertura · rodada 2</span>'
    '<h2>Abertura: rodada 2, três ideias para escolher</h2>'
    '<p><b>Regra de frequência.</b> O app abre na bandeja e é aberto várias vezes por dia, então a abertura não pode '
    'durar 4 s toda vez. Seguindo a Apple (o launch parece instantâneo, sem splash de marca; o momento de marca é raro, '
    'como o “hello” do setup do Mac) e o Emil Kowalski (o que se vê sempre é mais curto e mais sutil, ou não anima), '
    'cada ideia é um objeto e um gesto, em três cortes: o <b>herói</b> de até 2,4 s roda <b>uma vez</b>, depois da '
    'instalação e antes do Primeiro modelo, e fecha com clique ou esc; <b>toda inicialização</b> ganha só um corte de '
    'até 600 ms no ícone da bandeja ou no Idle, sem tela cheia; o <b>carregamento</b> (aquecimento do Whisper, download '
    'do modelo) usa um loop calmo derivado do mesmo gesto.</p>'
    '<p>Varredura feita só na fonte de design (MARCA, DESIGN_SPEC §2.8, <code>tokens.json</code>, <code>keycaps/</code>, '
    '<code>design-system/project/</code> e <code>motion/abertura/</code>). Entradas com ease-out forte '
    '<code>cubic-bezier(.23,1,.32,1)</code>, o que se move na tela com ease-in-out <code>cubic-bezier(.77,0,.175,1)</code>, '
    'nunca ease-in; press com squash de .97, nunca <code>scale(0)</code>; springs com bounce de 0,15 a 0,2; desfoque '
    'de até 6 px só como ponte. O LED do c não acende em nenhuma.</p>'
    '<p class="dec-pick"><b>Recomendação: E, “Sinal”.</b> É a única que conta o produto inteiro sem legenda: voz vira '
    'medidor, medidor vira tecla, tecla vira texto. E tem o melhor corte de toda inicialização, porque reusa o medidor '
    'que o Idle já mostra: não acrescenta nada à tela, só faz o que já existe acordar. D é a mais elegante e a mais '
    'barata de fazer, mas diz “teclado”, não “voz para texto”; F é a mais divertida, mas precisa de três peças e de um '
    'mostrador que o app não tem.</p>'
    '<label class="pb-sim"><input type="checkbox" id="pb-sim"> Simular movimento reduzido</label>'
    '</header>'
)

FOOT = (
    '<section class="pb-next"><h3>Se uma for escolhida</h3><ul>'
    '<li><b>MARCA §6</b> passa a descrever os três cortes da escolhida; o “Teclado aceso” vira só filme de marca.</li>'
    '<li><b>DESIGN_SPEC §2.8</b>: o herói entra como exceção declarada ao limite de 400 ms, por rodar uma vez só; o '
    'corte de toda inicialização cabe no limite (D 320 ms, F 250 ms) ou quase (E 500 ms, por ser stagger de 12); o loop '
    'de carregamento entra ao lado de <code>duration.pulse</code>.</li>'
    '<li><b><code>docs/design/motion/abertura/</code></b> ganha as três cenas no formato do <code>scene-teclas.js</code> '
    '(<code>render(t)</code> puro), e esta página passa a tocar a fonte.</li>'
    '<li><b>App</b>: o herói numa janela sem moldura na primeira execução, pulável com clique ou esc, que entrega para o '
    'Primeiro modelo; o corte curto no ícone (D) ou no Idle (E, F); o loop onde hoje há espera. Movimento reduzido como '
    'descrito em cada proposta.</li>'
    '</ul></section>'
)

PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>'
PAUSE = ('<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/>'
         '<rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>')

CUTS = {
    'hero': ('Primeira vez', 'uma vez, depois da instalação · clique ou esc fecham'),
    'boot': ('Toda inicialização', ''),
    'load': ('Carregando', 'loop'),
}


def _t(x):
    return f'{x:.2f}'.replace('.', ',')


def _player(v, cut, length):
    key = f'{v["id"]}-{cut}'
    title, sub = CUTS[cut]
    if cut == 'boot':
        sub = 'no ícone da bandeja' if v['id'] == 'd' else 'no Idle, sem tela cheia'
    if cut == 'load':
        sub = 'loop · aquecimento do Whisper e download'
    again = '<button type="button" class="pb-again">Ver de novo</button>' if cut == 'hero' else ''
    unit = ' por ciclo' if cut == 'load' else ''
    return (
        f'<div class="pb-player pb-{cut}" data-scene="{key}">'
        f'<div class="pb-cut"><b>{title}</b><span class="pb-dur">{length}{unit}</span><span class="pb-sub">{sub}</span></div>'
        f'<div class="pb-stage" role="img" aria-label="{v["aria"][cut]}"><div class="pb-world" data-theme="dark"></div></div>'
        '<div class="pb-ctl">'
        f'<button type="button" class="pb-play" aria-label="Pausar">{PAUSE}</button>{again}'
        '<button type="button" class="pb-rate" aria-pressed="false" title="Câmera lenta">¼×</button>'
        f'<input type="range" class="pb-seek" min="0" max="1" step="0.01" value="0" aria-label="Posição: {v["tag"]}, {title}">'
        '<span class="pb-time">0,00 s</span></div>'
        '<p class="pb-rm" hidden></p></div>'
    )


def _beats(v, cut):
    key = f'{v["id"]}-{cut}'
    return ''.join(f'<li><button type="button" class="pb-at" data-p="{key}" data-t="{t:.2f}" aria-label="Ir para {_t(t)} s">'
                   f'{_t(t)}</button><span>{txt}</span></li>' for t, txt in v[cut])


def _variant(v):
    badge = '<span class="dec-rec">recomendada</span>' if v.get('rec') else ''
    rec = ' is-rec' if v.get('rec') else ''
    hero, boot, load = v['lens']
    why = ''.join(f'<li>{x}</li>' for x in v['why'])
    return (
        f'<section class="dec-q pb-v{rec}" id="pb-{v["id"]}">'
        f'<h3><b class="pb-tag">{v["tag"]}</b> {v["name"]}{badge}<span class="pb-len">{hero} · {boot} · {load}</span></h3>'
        f'<p class="dec-why">{v["concept"]}</p>'
        f'{_player(v, "hero", hero)}'
        f'<div class="pb-pair">{_player(v, "boot", boot)}{_player(v, "load", load)}</div>'
        '<div class="pb-notes"><div>'
        f'<h4>Primeira vez · linha do tempo</h4><ol class="pb-beats">{_beats(v, "hero")}</ol>'
        f'<h4>Toda inicialização</h4><ol class="pb-beats">{_beats(v, "boot")}</ol>'
        f'<h4>Carregando</h4><p class="pb-load">{v["load"]}</p></div>'
        '<dl class="pb-dl">'
        f'<dt>Por que resolve</dt><dd><ul>{why}</ul></dd>'
        f'<dt>Movimento</dt><dd>{v["terms"]}</dd>'
        f'<dt>Identidade</dt><dd>{v["identity"]}</dd>'
        f'<dt>LED</dt><dd>{v["led"]}</dd>'
        f'<dt>Movimento reduzido</dt><dd>{v["reduced"]}</dd>'
        '</dl></div></section>'
    )


def section():
    body = ''.join(_variant(v) for v in VARIANTS)
    return f'<div class="card dec" id="propostas-abertura-2"><div class="fx" lang="pt-BR">{HEAD}{body}{FOOT}</div></div>'


S = '#propostas-abertura-2'
CSS = r'''
S .pb-v{margin-top:40px}
S h3 .pb-tag{display:inline-grid;place-items:center;min-width:22px;height:20px;padding:0 6px;margin-right:4px;border-radius:5px;background:#2F6BFF;color:#fff;font:600 12px/20px Sora,sans-serif;vertical-align:1px}
S h3 .pb-len{float:right;font:400 12px/22px "DM Mono",monospace;font-variant-numeric:tabular-nums;color:var(--fx-ink2)}
S .pb-sim{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;line-height:18px;margin-top:4px;cursor:pointer}
S .pb-sim input{accent-color:#2F6BFF;width:16px;height:16px;margin:0}
S .pb-player{min-width:0}
S .pb-pair{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px}
S .pb-cut{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 6px;font-size:12.5px;line-height:18px}
S .pb-cut b{font-weight:600}
S .pb-cut .pb-dur{font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;color:var(--fx-ink2)}
S .pb-cut .pb-sub{flex-basis:100%;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S .pb-hero .pb-cut .pb-sub{flex-basis:auto;margin-left:auto}
S .pb-stage{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#151517;isolation:isolate;contain:paint}
S .pb-small .pb-stage,S .pb-boot .pb-stage,S .pb-load .pb-stage{border-radius:10px}
S .pb-world{position:absolute;left:0;top:0;width:1280px;height:720px;transform-origin:0 0;color:#F2F2F4;font-family:Sora,sans-serif;background:transparent}
S .pb-world::after{content:"";position:absolute;inset:0;background:radial-gradient(95% 90% at 50% 50%,transparent 55%,rgba(0,0,0,.45));pointer-events:none;z-index:9}
S .pb-world>*{position:absolute;left:0;top:0;z-index:2}
S .pb-zoom{left:40px!important;top:30px!important;font:400 34px/40px "DM Mono",monospace;color:#7C7C84;letter-spacing:.02em;z-index:8!important}
S .pb-cap,S .pb-sh,S .pb-l,S .pb-bar,S .pb-sl,S .pb-needle,S .pb-arm,S .pb-ticon{will-change:transform,opacity}
S .pb-cap .pb-face{position:absolute;inset:0;background-size:100% 100%;background-repeat:no-repeat;filter:drop-shadow(0 6px 7px rgba(0,0,0,.42))}
S .pb-cap.white .pb-face{background-image:var(--kc-white)}
S .pb-cap.red .pb-face{background-image:var(--kc-red)}
S .pb-cap span{position:absolute;left:0;right:0;top:0;bottom:22%;display:grid;place-items:center;font-family:Sora,sans-serif;font-weight:300;line-height:1;color:#1c1c1f}
S .pb-cap.red span{color:#fff}
S .pb-sh{border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.66),transparent)}
S .pb-spot{border-radius:50%;background:radial-gradient(closest-side,rgba(255,250,240,.13),rgba(255,250,240,.04) 60%,transparent);z-index:1!important}
S .pb-word{display:flex;font-family:Sora,sans-serif;font-weight:300;line-height:1;color:#F2F2F4;white-space:nowrap}
S .pb-word .pb-l{display:inline-block}
S .pb-line{height:2px;border-radius:1px;background:rgba(242,242,244,.62);transform-origin:50% 50%}
S .pb-sl{width:6px;height:200px;border-radius:3px;background:#E9E9EC}
S .pb-bar{width:112px;height:220px}
S .pb-bar i{position:absolute;inset:0}
S .pb-mb{border-radius:3px}
S .pb-mb i{position:absolute;inset:0;border-radius:inherit}
S .pb-mb .off{background:#2A2A2E;box-shadow:inset 0 0 0 2px rgba(255,255,255,.07)}
S .pb-task{width:1280px;height:288px;background:#1E1E21;box-shadow:inset 0 3px 0 rgba(255,255,255,.08)}
S .pb-task .chev{position:absolute;left:250px;top:96px;width:96px;height:96px}
S .pb-task .pb-ticon{position:absolute;left:480px;top:96px;width:96px;height:96px;transform-origin:50% 100%}
S .pb-task .clock{position:absolute;left:700px;top:0;height:288px;display:flex;align-items:center;font:400 76px/1 "DM Mono",monospace;font-variant-numeric:tabular-nums;color:#F2F2F4}
S .pb-lev i{position:absolute;inset:0;background-size:100% 100%;background-repeat:no-repeat}
S .pb-lev .base{background-image:var(--alav-base);filter:drop-shadow(0 0 1.2px rgba(255,255,255,.3)) drop-shadow(0 7px 9px rgba(0,0,0,.5))}
S .pb-lev .glow{background-image:var(--alav-base-on);opacity:0}
S .pb-lev .arm{background-image:var(--alav-pino);transform-origin:50% 69.49%;filter:drop-shadow(0 4px 4px rgba(0,0,0,.24))}
S .pb-radio{width:1280px;height:720px}
S .pb-radio>*{position:absolute;left:0;top:0}
S .pb-dial{border-radius:20px;background:#1B1B1E;box-shadow:inset 0 0 0 2px rgba(255,255,255,.07),inset 0 10px 24px rgba(0,0,0,.45);overflow:hidden}
S .pb-dial .ticks{position:absolute;left:0;right:0;bottom:0;height:46px;background:repeating-linear-gradient(90deg,rgba(161,161,168,.42) 0 2px,transparent 2px 22px);-webkit-mask:linear-gradient(transparent 0 40%,#000 40%);mask:linear-gradient(transparent 0 40%,#000 40%)}
S .pb-dial .lab{position:absolute;font:400 30px/1 "DM Mono",monospace;color:#77777E;transform:translateX(-50%);white-space:nowrap}
S .pb-dial .st{font-size:44px;color:#F2F2F4;letter-spacing:.06em}
S .pb-dial .st em{font-style:normal;color:#FF3B30}
S .pb-dial .noise{position:absolute;left:-160px;top:-160px;right:-160px;bottom:-160px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .9 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");opacity:0;mix-blend-mode:screen}
S .pb-needle{position:absolute;top:106px;width:4px;margin-left:-2px;border-radius:2px;background:#FFB43C;box-shadow:0 0 8px rgba(255,180,60,.65),0 0 22px rgba(255,180,60,.25)}
S .pb-knob{filter:drop-shadow(0 0 1.4px rgba(255,255,255,.42)) drop-shadow(0 9px 11px rgba(0,0,0,.55))}
S .pb-knob i{position:absolute;inset:-14%;background-image:var(--knob-crista);background-repeat:no-repeat;background-size:3100% 100%;opacity:0}
S .pb-dot{position:absolute;width:9px;height:9px;margin:-4.5px 0 0 -4.5px;border-radius:50%;background:#A1A1A8;opacity:.5}
S .pb-ctl{display:flex;align-items:center;gap:8px;margin-top:8px}
S .pb-ctl button{display:inline-grid;place-items:center;font:500 13px/18px Sora,sans-serif;border:0;border-radius:8px;padding:8px 12px;min-height:36px;cursor:pointer;background:rgba(0,0,0,.08);color:inherit;transition:transform 120ms cubic-bezier(.23,1,.32,1)}
S .pb-ctl .pb-play{width:40px;padding:0}
S .pb-ctl .pb-play svg{width:16px;height:16px}
S .pb-ctl .pb-rate{font:400 12px/18px "DM Mono",monospace;padding:8px 9px}
S .pb-ctl .pb-rate[aria-pressed="true"]{background:#2F6BFF;color:#fff}
html.dk S .pb-ctl button:not([aria-pressed="true"]){background:rgba(255,255,255,.1)}
S .pb-ctl button:active{transform:scale(.97)}
S .pb-ctl button:focus-visible,S .pb-ctl input:focus-visible,S .pb-at:focus-visible,S .pb-sim input:focus-visible{outline:2px solid #2F6BFF;outline-offset:2px}
S .pb-seek{flex:1;min-width:0;accent-color:#FF3B30}
S .pb-time{font:400 12px/16px "DM Mono",monospace;font-variant-numeric:tabular-nums;min-width:48px;text-align:right}
S .pb-rm{margin:6px 0 0;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S .pb-notes{display:grid;grid-template-columns:1.15fr 1fr;gap:28px;margin-top:20px}
S h4{font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;margin:16px 0 8px;color:var(--fx-ink2)}
S .pb-notes>div>h4:first-child{margin-top:0}
S .pb-beats{list-style:none;margin:0;padding:0;display:grid;gap:5px}
S .pb-beats li{display:grid;grid-template-columns:44px 1fr;gap:8px;font-size:12.5px;line-height:18px}
S .pb-load{margin:0;font-size:12.5px;line-height:18px}
S .pb-at{justify-self:start;align-self:start;border:0;background:none;padding:0 4px;margin-left:-4px;border-radius:4px;color:inherit;font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;opacity:.62;cursor:pointer;text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 35%,transparent);text-underline-offset:3px}
S .pb-at:hover{opacity:1}
S .pb-dl{margin:0;display:grid;gap:3px;font-size:12.5px;line-height:18px}
S .pb-dl dt{font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--fx-ink2);margin-top:12px}
S .pb-dl dt:first-child{margin-top:0}
S .pb-dl dd{margin:0}
S .pb-dl ul{margin:2px 0 0;padding-left:16px;display:grid;gap:4px}
S code{font:400 11.5px/16px "DM Mono",monospace}
S .pb-next{margin-top:40px;padding-top:20px;box-shadow:inset 0 1px 0 color-mix(in srgb,currentColor 12%,transparent)}
S .pb-next ul{margin:6px 0 0;padding-left:18px;display:grid;gap:6px;font-size:13px;line-height:20px;max-width:74ch}
@media (prefers-reduced-motion:reduce){S .pb-ctl button{transition:none}}
'''.replace('S ', S + ' ').replace('S{', S + '{')

# --------------------------------------------------------------------------------------------------------------------
# Nove cenas. Cada uma é { dur, pre, loop, build(world), render(t, reduzido) }; render é puro em t.
# --------------------------------------------------------------------------------------------------------------------
JS = r'''
(function(){
var host=document.getElementById('propostas-abertura-2');if(!host)return;
var W=1280,H=720;
function clamp(x){return x<0?0:x>1?1:x}
function seg(t,a,b){return clamp((t-a)/(b-a))}
function lerp(a,b,k){return a+(b-a)*k}
function bez(x1,y1,x2,y2){return function(x){if(x<=0)return 0;if(x>=1)return 1;var t=x;
  for(var i=0;i<12;i++){var u=1-t,cx=3*x1*t*u*u+3*x2*t*t*u+t*t*t-x,d=3*x1*u*u+6*(x2-x1)*t*u+3*(1-x2)*t*t;if(Math.abs(cx)<1e-5||Math.abs(d)<1e-6)break;t=clamp(t-cx/d)}
  var v=1-t;return 3*y1*t*v*v+3*y2*t*t*v+t*t*t}}
/* o pedido: ease-out forte nas entradas, ease-in-out no que se move; nunca ease-in */
var OUT=bez(.23,1,.32,1),INOUT=bez(.77,0,.175,1);
/* spring por duração e bounce (como o SwiftUI): amortecimento 1−bounce, ω = 2π/duração */
function spr(u,d,b){if(u<=0)return 0;var w=2*Math.PI/d,z=1-b;if(z>=1)return 1-(1+w*u)*Math.exp(-w*u);
  var wd=w*Math.sqrt(1-z*z);return 1-Math.exp(-z*w*u)*(Math.cos(wd*u)+z*w/wd*Math.sin(wd*u))}
/* knob: mola criticamente amortecida, período 0,3 s (hardware.knob.springPeriod) */
function crit(u){if(u<=0)return 0;var w=2*Math.PI/0.3;return 1-(1+w*u)*Math.exp(-w*u)}
function el(cls,parent,css){var d=document.createElement('div');d.className=cls;if(css)d.style.cssText=css;parent.appendChild(d);return d}
function tf(e,s){e.style.transform=s}
function tr(x,y){return 'translate('+x.toFixed(2)+'px,'+y.toFixed(2)+'px)'}
function op(e,v){e.style.opacity=clamp(v).toFixed(3)}
function blur(e,px){e.style.filter=px>0.05?'blur('+px.toFixed(2)+'px)':'none'}
function zoom(w,txt){var z=el('pb-zoom',w);z.textContent=txt;return z}
/* tecla: sombra de contato + sprite + legenda em Sora leve; origem do squash embaixo */
function cap(w,letter,tone,size){
  var sh=el('pb-sh',w,'width:'+(size*1.3)+'px;height:'+(size*.5)+'px;margin:'+(-size*.25)+'px 0 0 '+(-size*.65)+'px');
  var c=el('pb-cap '+tone,w,'width:'+size+'px;height:'+size+'px;margin:'+(-size/2)+'px 0 0 '+(-size/2)+'px;transform-origin:50% 92%');
  el('pb-face',c);var s=document.createElement('span');s.textContent=letter;s.style.fontSize=(size*.41)+'px';c.appendChild(s);
  return {el:c,sh:sh,span:s,size:size};
}
/* posição da tecla: d = profundidade (px, + desce), sx/sy = squash; a sombra aperta quando a tecla desce */
function capAt(c,x,y,d,o,sx,sy,sc){sx=sx||1;sy=sy||1;sc=sc||1;
  tf(c.el,tr(x,y+d)+' scale('+(sx*sc).toFixed(4)+','+(sy*sc).toFixed(4)+')');op(c.el,o);
  var k=1-d/(c.size*.6);tf(c.sh,tr(x,y+c.size*.44)+' scale('+(sc*k).toFixed(4)+','+(sc*(0.8+0.2*k)).toFixed(4)+')');op(c.sh,o*clamp(.75+d*.012))}
function noise(i){var x=Math.sin(i*127.1+311.7)*43758.5453;return x-Math.floor(x)}

/* ======================= D · Um clique ======================= */
var DK=240,DY=372;
var Dh={dur:1.6,pre:.25,
build:function(w){
  this.spot=el('pb-spot',w,'width:760px;height:600px');
  this.word=el('pb-word',w,'font-size:'+(DK*.41)+'px');
  this.ls='keyre'.split('').map(function(ch){var s=document.createElement('span');s.className='pb-l';s.textContent=ch;this.word.appendChild(s);return s},this);
  this.c=cap(w,'c','red',DK);this.c.el.style.zIndex=3;this.c.sh.style.zIndex=2;
  this.wt=0;var self=this;if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){self.wt=0});
},
render:function(t,rd){
  if(!this.wt)this.wt=this.word.offsetWidth;
  var gap=DK*.2,total=this.wt+gap+DK,left=W/2-total/2,xF=left+this.wt+gap+DK/2;
  var ent=OUT(seg(t,0,.32)),y=DY+10*(1-ent);
  /* antecipação: sobe 5 px; press: desce 14 px com squash; release: spring com bounce */
  var d=0,sx=1,sy=1;
  if(t<.50){d=-5*INOUT(seg(t,.38,.50))}
  else if(t<.64){var p=OUT(seg(t,.50,.59));d=lerp(-5,14,p);sy=1-.03*p;sx=1+.012*p}
  else{var r=spr(t-.64,.40,.18);d=14*(1-r);sy=1-.03*(1-r);sx=1+.012*(1-r)}
  var x=lerp(W/2,xF,INOUT(seg(t,.66,1.10)));
  capAt(this.c,x,y,d,ent,sx,sy,.97+.03*ent);
  /* a face sai um pouco da luz quando afunda */
  var dim=1-clamp(d/14)*.07;this.c.el.style.filter=(ent<1?'blur('+(6*(1-ent)).toFixed(2)+'px) ':'')+'brightness('+dim.toFixed(3)+')';
  tf(this.spot,tr(x-380,DY-430));op(this.spot,OUT(seg(t,0,.45)));
  var fs=DK*.41;tf(this.word,tr(left,DY-DK*.11-fs/2));
  for(var i=0;i<5;i++){var ti=.70+.035*i,u=t-ti,dx=26*(1-spr(u,.40,.15));
    tf(this.ls[i],'translateX('+(u<0?26:dx).toFixed(2)+'px)');op(this.ls[i],OUT(seg(t,ti,ti+.18)));blur(this.ls[i],6*(1-OUT(seg(t,ti,ti+.28))))}
}};
var Db={dur:.32,pre:.45,
build:function(w){
  zoom(w,'bandeja · ×6');
  this.bar=el('pb-task',w);tf(this.bar,tr(0,216));
  this.bar.innerHTML='<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14.5l5-5 5 5" fill="none" stroke="#A1A1A8" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>'+
   '<svg class="pb-ticon" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13.5" rx="3" fill="#B4B2AC" stroke="rgba(0,0,0,.5)" stroke-width=".75"/><rect x="2.5" y="2" width="11" height="10.5" rx="2.5" fill="#F4F3F0"/><text x="7.6" y="10" text-anchor="middle" font-family="Sora, sans-serif" font-weight="400" font-size="7" fill="#3A3A3E">c</text></svg>'+
   '<span class="clock">19:46</span>';
  this.ic=this.bar.querySelector('.pb-ticon');
},
render:function(t,rd,raw){
  var vis=raw<0?0:1,d,sy;
  if(t<.09){var p=OUT(seg(t,0,.09));d=12*p;sy=1-.03*p}else{var r=spr(t-.09,.23,.15);d=12*(1-r);sy=1-.03*(1-r)}
  if(raw<0){d=0;sy=1}
  this.ic.style.transform='translateY('+d.toFixed(2)+'px) scaleY('+sy.toFixed(4)+')';this.ic.style.opacity=vis;
}};
var Dl={dur:1.4,loop:true,
build:function(w){this.spot=el('pb-spot',w,'width:760px;height:600px');tf(this.spot,tr(260,DY-430));this.c=cap(w,'c','red',DK)},
render:function(t,rd){
  var ph=(t%1.4)/1.4,b=.5-.5*Math.cos(2*Math.PI*ph);
  if(rd){capAt(this.c,W/2,DY,0,1-.28*b);this.c.el.style.filter='none';return}
  var d=4.5*b;capAt(this.c,W/2,DY,d,1,1+.004*b,1-.01*b);this.c.el.style.filter='brightness('+(1-.04*b).toFixed(3)+')';
}};

/* ======================= E · Sinal ======================= */
var EX0=270,EW=740,EY=360,NS=60,KS=112;
function exS(i){return EX0+EW*(i+.5)/NS}
function exB(b){return EX0+EW*(b+.5)/12}
function exK(j){return EX0+EW*(2*j+1)/12}
var MCOL=function(b){return b<8?'#9BE15D':b<11?'#FFB43C':'#FF3B30'};
/* altura de cada traço na fala: frente que corre (linear), perfil de frase e sílabas */
function speech(i,t){var x=(i+.5)/NS,f=(t-.22)/.62*1.15,act=clamp((f-x)/.16);act=act*act*(3-2*act);
  var prof=.3+.7*Math.pow(Math.sin(Math.PI*x),.6),fl=.42+.58*Math.abs(Math.sin(i*2.37+t*17+Math.sin(i*1.3)*2.4));
  return 2+176*act*prof*fl}
var Eh={dur:2.2,pre:.25,
build:function(w){
  this.line=el('pb-line',w,'width:'+EW+'px');
  this.sl=[];for(var i=0;i<NS;i++)this.sl.push(el('pb-sl',w));
  this.bars=[];for(var b=0;b<12;b++){var e=el('pb-bar',w);var m=document.createElement('i');m.style.background=MCOL(b);
    var k=document.createElement('i');k.style.background=b>=10?'#E0352B':'#E6E5E1';k.style.opacity=0;e.appendChild(m);e.appendChild(k);this.bars.push({el:e,m:m,k:k})}
  this.caps='keyrec'.split('').map(function(ch,j){return cap(w,ch,j===5?'red':'white',KS)});
  /* alturas no início da quantização, em degraus de 16 px */
  this.hq=[];for(var b2=0;b2<12;b2++){var s=0;for(var q=0;q<5;q++)s+=speech(b2*5+q,.90);this.hq.push(Math.max(24,Math.round(s/5/16)*16))}
},
render:function(t,rd){
  var ln=OUT(seg(t,0,.30));tf(this.line,tr(EX0,EY-1)+' scaleX('+Math.max(ln,.001).toFixed(4)+')');op(this.line,(t<0?0:1)*(1-seg(t,.30,.60)));
  var qm=INOUT(seg(t,.90,1.12));
  for(var i=0;i<NS;i++){var g=Math.floor(i/5),x=lerp(exS(i),exB(g),qm),h=speech(i,Math.min(t,.90));
    tf(this.sl[i],tr(x-3,EY-100)+' scaleY('+(h/200).toFixed(4)+')');op(this.sl[i],(t<.22?0:1)*(1-seg(t,.92,1.12))*.92);blur(this.sl[i],5*seg(t,.92,1.12))}
  var mo=INOUT(seg(t,1.20,1.55)),kc=seg(t,1.28,1.50),ap=OUT(seg(t,.92,1.12));
  for(var b=0;b<12;b++){var B=this.bars[b],j=Math.floor(b/2),cxb=lerp(exB(b),exK(j),mo),
      w=lerp(34,KS,mo),h=lerp(this.hq[b],KS,mo),r=lerp(6,20,mo);
    tf(B.el,tr(cxb-56,EY-110));
    B.el.style.clipPath='inset('+((220-h)/2).toFixed(2)+'px '+((112-w)/2).toFixed(2)+'px round '+r.toFixed(2)+'px)';
    op(B.el,ap*(1-seg(t,1.52,1.74)));blur(B.el,5*(1-ap)+6*seg(t,1.52,1.74));op(B.k,kc)}
  for(var c=0;c<6;c++){var C=this.caps[c],a=OUT(seg(t,1.50,1.76));capAt(C,exK(c),EY,0,a);blur(C.el,6*(1-a));
    var tl=1.58+.03*c,u=OUT(seg(t,tl,tl+.28));C.span.style.opacity=u.toFixed(3);C.span.style.transform='translateY('+(8*(1-u)).toFixed(2)+'px)';blur(C.span,6*(1-u))}
}};
/* o medidor do Idle, ampliado 12×: barras de 3×16 px com 2 px de vão viram 36×192 com 24 */
var MB=36,MG=24,MH=192,MX=W/2-(12*MB+11*MG)/2,MY=380;
function meter(w){var bs=[];for(var b=0;b<12;b++){var e=el('pb-mb',w,'width:'+MB+'px;height:'+MH+'px;transform-origin:50% 100%');
  var o=document.createElement('i');o.className='off';var l=document.createElement('i');l.style.opacity=0;e.appendChild(o);e.appendChild(l);bs.push({el:e,lit:l})}return bs}
var Eb={dur:.5,pre:.4,
build:function(w){zoom(w,'Idle · medidor ×12');this.bs=meter(w);this.bs.forEach(function(B,b){B.lit.style.background=MCOL(b)})},
render:function(t,rd,raw){
  for(var b=0;b<12;b++){var tb=.02*b,u=t-tb,s=raw<0?.08:lerp(.08,1,spr(u,.28,.15)),fl=u<0?0:Math.sin(Math.PI*clamp(u/.3))*.9;
    if(raw<0)fl=0;tf(this.bs[b].el,tr(MX+b*(MB+MG),MY-MH/2)+' scaleY('+s.toFixed(4)+')');op(this.bs[b].lit,fl)}
}};
var El={dur:1.4,loop:true,
build:function(w){zoom(w,'Idle · medidor ×12');this.bs=meter(w);this.bs.forEach(function(B){B.lit.style.background='#E4E4E8'})},
render:function(t,rd){
  var ph=(t%1.4)/1.4;
  for(var b=0;b<12;b++){var B=this.bs[b];
    if(rd){tf(B.el,tr(MX+b*(MB+MG),MY-MH/2)+' scaleY(.6)');op(B.lit,.55*(.5-.5*Math.cos(2*Math.PI*ph)));continue}
    var dph=((ph-b/12)%1+1)%1,dist=Math.min(dph,1-dph),k=dist<.2?.5+.5*Math.cos(Math.PI*dist/.2):0;
    tf(B.el,tr(MX+b*(MB+MG),MY-MH/2)+' scaleY('+(.42+.58*k).toFixed(4)+')');op(B.lit,.85*k)}
}};

/* ======================= F · Sintonia ======================= */
/* mostrador: 880×190; a estação keyrec em x = 600 dentro dele */
var FD={x:200,y:120,w:880,h:200},FST=600,FSTOPS=[90,260,430,FST],FCL=[.30,.58,.86];
function radio(w,o){
  o=o||{};var R=el('pb-radio',w),d=el('pb-dial',R,'width:'+FD.w+'px;height:'+FD.h+'px');tf(d,tr(FD.x,FD.y));
  d.innerHTML='<div class="ticks"></div><div class="noise"></div>';
  var labs=[[90,'88'],[200,'92'],[310,'96'],[420,'100'],[790,'106']].map(function(a){var l=el('lab',d,'left:'+a[0]+'px;top:62px');l.textContent=a[1];return l});
  var st=el('lab st',d,'left:'+FST+'px;top:52px');st.innerHTML='keyre<em>c</em>';
  var nd=el('pb-needle',d,'height:'+(FD.h-110)+'px');
  var r={R:R,dial:d,noise:d.querySelector('.noise'),labs:labs,st:st,nd:nd};
  if(o.knob){var D=190,kx=430,ky=530;r.kg=el('pb-kg',R);tf(r.kg,tr(kx,ky));
    r.knob=el('pb-knob',r.kg,'width:'+D+'px;height:'+D+'px;margin:'+(-D/2)+'px 0 0 '+(-D/2)+'px');
    r.fr=[];for(var i=0;i<31;i++){var f=document.createElement('i');f.style.backgroundPosition=(i*100/30)+'% 0';r.knob.appendChild(f);r.fr.push(f)}
    [-100,-60,-20,20].forEach(function(a){var rr=D*.64,rad=a*Math.PI/180;el('pb-dot',r.kg,'left:'+(Math.sin(rad)*rr)+'px;top:'+(-Math.cos(rad)*rr)+'px')})}
  if(o.lever){r.lev=lever(R,180,770,440)}
  return r;
}
function lever(parent,L,x,y){var lv=el('pb-lev',parent,'width:'+L+'px;height:'+L+'px');tf(lv,tr(x,y));
  lv.innerHTML='<i class="base"></i><i class="glow"></i><i class="arm"></i>';return {el:lv,glow:lv.querySelector('.glow'),arm:lv.querySelector('.arm')}}
function knobAngle(r,a){var f=(a+150)/10,i0=Math.floor(f),wt=f-i0;for(var i=0;i<31;i++)r.fr[i].style.opacity=i===i0?'1':i===i0+1?wt.toFixed(3):'0'}
function focus(r,x,maxB,t){var k=clamp(Math.abs(x-FST)/340);var b=maxB*Math.pow(k,.8);
  r.labs.forEach(function(l){blur(l,b)});blur(r.st,b);op(r.noise,.34*k);
  var j=Math.floor(t*16);tf(r.noise,tr(Math.round(noise(j)*160-80),Math.round(noise(j+7)*160-80)));return k}
var Fh={dur:2.1,pre:.25,
build:function(w){this.r=radio(w,{knob:true,lever:true})},
render:function(t,rd){
  var r=this.r,ent=OUT(seg(t,0,.30));op(r.R,ent);
  /* knob: carga de 3° (80 ms) antes de cada detente e mola crítica de 40° */
  var a=-100;for(var j=0;j<3;j++){var c=FCL[j];if(t<c-.08)break;var pre=-3*OUT(seg(t,c-.08,c));if(t<c){a+=pre;break}a=-100+40*j+pre+(40-pre)*crit(t-c)}
  knobAngle(r,a);
  /* agulha: segue com inércia (spring, bounce 0,2) e passa um pouco da estação antes de travar */
  var x=FSTOPS[0];for(var k=0;k<3;k++){if(t>=FCL[k])x+=(FSTOPS[k+1]-FSTOPS[k])*spr(t-FCL[k]-.02,.40,.2)}
  r.nd.style.transform='translateX('+x.toFixed(2)+'px)';
  var fk=focus(r,x,6,t);blur(r.R,2.5*fk);
  var lk=OUT(seg(t,1.20,1.40));op(r.st,.62+.38*lk);r.st.style.transform='translateX(-50%) scale('+(.98+.02*lk).toFixed(4)+')';
  op(r.nd,1);
  var ang=-26+4*OUT(seg(t,1.40,1.49));if(t>=1.49)ang=lerp(-22,26,spr(t-1.49,.30,.12));
  r.lev.arm.style.transform='rotate('+ang.toFixed(2)+'deg)';op(r.lev.glow,OUT(seg(t,1.64,1.78)));
}};
var Fb={dur:.25,pre:.45,
build:function(w){zoom(w,'Idle · alavanca ×6');this.lv=lever(w,420,430,110)},
render:function(t,rd,raw){
  var a=-26+4*OUT(seg(t,0,.05));if(t>=.05)a=lerp(-22,26,spr(t-.05,.20,.15));if(raw<0)a=-26;
  this.lv.arm.style.transform='rotate('+a.toFixed(2)+'deg)';op(this.lv.glow,raw<0?0:OUT(seg(t,.15,.25)));
}};
var Fl={dur:2.8,loop:true,cycle:1.4,
build:function(w){zoom(w,'mostrador');this.r=radio(w);tf(this.r.R,'translate(0px,130px)')},
render:function(t,rd){
  var r=this.r,u=t%2.8;
  if(rd){r.nd.style.transform='translateX('+FST+'px)';op(r.nd,.55+.45*(.5+.5*Math.cos(2*Math.PI*u/1.4)));focus(r,FST,0,0);return}
  /* yoyo amortecido: 140 px no primeiro ciclo, 70 no segundo; troca na passagem pelo centro */
  var amp=u<1.4?140:70,x=FST+amp*Math.sin(2*Math.PI*u/1.4);
  r.nd.style.transform='translateX('+x.toFixed(2)+'px)';op(r.nd,1);focus(r,x,3,t);
}};

/* ======================= players ======================= */
var SC={'d-hero':Dh,'d-boot':Db,'d-load':Dl,'e-hero':Eh,'e-boot':Eb,'e-load':El,'f-hero':Fh,'f-boot':Fb,'f-load':Fl};
var mq=matchMedia('(prefers-reduced-motion: reduce)'),sim=document.getElementById('pb-sim'),HOLD={hero:1.4,boot:1.1};
var PLAY='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>',
  PAUSE='<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/><rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>';
var players={};
function reduced(){return mq.matches||(sim&&sim.checked)}
host.querySelectorAll('.pb-player').forEach(function(root){
  var key=root.dataset.scene,sc=SC[key],cut=key.split('-')[1],box=root.querySelector('.pb-stage'),world=root.querySelector('.pb-world'),
    seek=root.querySelector('.pb-seek'),lab=root.querySelector('.pb-time'),play=root.querySelector('.pb-play'),
    again=root.querySelector('.pb-again'),rate=root.querySelector('.pb-rate'),rm=root.querySelector('.pb-rm');
  sc.build(world);seek.max=sc.dur;
  var p={t:0,on:true,seen:false,last:null,rate:1,sc:sc,loop:!!sc.loop};
  function fit(){world.style.transform='scale('+(box.clientWidth/W)+')'}
  new ResizeObserver(fit).observe(box);fit();
  p.draw=function(){var rd=reduced(),raw=p.t,k=p.loop?((p.t%sc.dur)+sc.dur)%sc.dur:Math.max(0,Math.min(p.t,sc.dur));
    sc.render(k,rd&&p.loop,raw);seek.value=k.toFixed(2);lab.textContent=k.toFixed(2).replace('.',',')+' s'};
  function setOn(v){p.on=v;play.innerHTML=v?PAUSE:PLAY;play.setAttribute('aria-label',v?'Pausar':'Tocar');p.last=null;if(v&&!p.loop)rm.hidden=true}
  p.setOn=setOn;
  play.addEventListener('click',function(){if(!p.on&&!p.loop&&p.t>=sc.dur)p.t=-(sc.pre||0);setOn(!p.on)});
  if(again)again.addEventListener('click',function(){p.t=-(sc.pre||0);setOn(true);p.draw()});
  rate.addEventListener('click',function(){p.rate=p.rate===1?.25:1;rate.setAttribute('aria-pressed',p.rate<1?'true':'false')});
  seek.addEventListener('input',function(){p.t=parseFloat(seek.value);setOn(false);p.draw()});
  new IntersectionObserver(function(en){p.seen=en[0].isIntersecting}).observe(box);
  p.step=function(ts){if(p.on&&p.seen&&!document.hidden){if(p.last!==null){p.t+=(ts-p.last)/1000*p.rate;
      if(!p.loop&&p.t>sc.dur+HOLD[cut])p.t=-(sc.pre||0)}p.last=ts;p.draw()}else p.last=null};
  p.reset=function(){var rd=reduced();
    if(rd&&!p.loop){p.t=sc.dur;setOn(false);rm.textContent='Movimento reduzido: quadro final parado. Toque ▶ para ver a animação.';rm.hidden=false}
    else if(rd&&p.loop){p.t=0;setOn(true);rm.textContent='Movimento reduzido: só um pulso de opacidade.';rm.hidden=false}
    else{p.t=-(sc.pre||0);setOn(true);rm.hidden=true}
    p.draw()};
  p.reset();players[key]=p;
});
root_beats();
function root_beats(){host.querySelectorAll('.pb-at').forEach(function(b){b.addEventListener('click',function(){var p=players[b.dataset.p];if(!p)return;
  p.t=parseFloat(b.dataset.t)+.001;p.setOn(false);p.draw()})})}
if(sim)sim.addEventListener('change',function(){Object.keys(players).forEach(function(k){players[k].reset()})});
mq.addEventListener&&mq.addEventListener('change',function(){Object.keys(players).forEach(function(k){players[k].reset()})});
function tick(ts){for(var k in players)players[k].step(ts);requestAnimationFrame(tick)}
requestAnimationFrame(tick);
/* com a Sora carregada, a largura de keyre muda: redesenha também os players parados */
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){Dh.wt=0;for(var k in players)players[k].draw()});
/* gancho para conferência (Chrome headless): pausa um player num instante */
host.pbSeek=function(key,t){var p=players[key];p.t=t;p.setOn(false);p.draw()};
})();
'''


def script():
    return '<script>' + JS + '</script>'
