"""Abertura: 3 propostas para escolher (página de revisão design-atual.html; pedido do Gabriel, 2026-12-09).

PROPOSTA, não decisão: nada aqui muda a fonte (MARCA §6, DESIGN_SPEC, motion/abertura, screens.py, app). Cada proposta é
uma animação de abertura de 2,5 a 5 s que termina num quadro parado e entrega para a interface:

  A · Chave geral              a alavanca V3 liga, a fenda acende e a luz corre sob a fileira k e y r e c
  B · Teste de lâmpadas        o knob crista gira três detents, o medidor de 12 barras sobe e o pico vira o c
  C · Da fileira para a bandeja (recomendada) as teclas são digitadas e o c voa até a área de notificação

Os sprites são os que a página já embute (variáveis --kc-white, --kc-red, --knob-crista, --alav-pino, --alav-base e
--alav-base-on do bundle.css): nenhum byte de imagem a mais. O palco fica em data-theme="dark", para as variáveis da
alavanca resolverem para a base escura do Night Board em qualquer tema da página. Só transform e opacity são animados.
Os tempos usam os tokens de docs/design/tokens.json (duration, easing, spring, hardware.pin, hardware.knob).

Uso: importado por design_atual.py (section(), CSS, script()).
"""

# --------------------------------------------------------------------------------------------------------------------
# Texto das propostas (pt-BR). As batidas são (tempo em s, texto); o tempo vira um botão que leva o player até ali.
# --------------------------------------------------------------------------------------------------------------------
VARIANTS = [
    {
        'id': 'a', 'tag': 'A', 'name': 'Chave geral', 'dur': 3.4,
        'aria': 'Proposta A: a alavanca liga, a fenda verde acende e um fio de luz corre sob as teclas k e y r e c, '
                'acendendo uma a uma até o c vermelho',
        'concept': 'O KEYREC liga como um equipamento. A alavanca V3 é a chave geral: vira com a mola da spec, a fenda '
                   'acende verde e a luz corre por um trilho sob a fileira, acendendo k e y r e c em cascata até o c. '
                   'Termina no conjunto chave ligada + wordmark.',
        'beats': [
            (0.00, 'Escuro: a alavanca desligada (−26°) e as seis teclas apagadas, a 14 %.'),
            (0.30, 'Antecipação: 4° de carga para o outro lado em 90 ms (<code>hardware.pin.preload</code>, '
                   '<code>easing.outStrong</code>), como o dedo empurrando.'),
            (0.42, 'A alavanca vira para +26° em 260 ms com <code>easing.spring</code>: um sobrepasso de ~2° e assenta.'),
            (0.57, 'A fenda acende em 140 ms, 150 ms depois da virada (<code>hardware.pin.lightDelay</code>).'),
            (0.80, 'Um fio de luz verde sai da fenda e corre sob a fileira em 0,9 s (desenho de linha por scaleX).'),
            (0.95, 'Cascata: cada tecla acende quando o fio passa por baixo (14 → 100 % e sobe 8 px em 220 ms).'),
            (1.48, 'O c recebe a luz por último e assenta com <code>spring.keycap</code>. Vermelho, sem LED.'),
            (1.95, 'O fio se apaga em 400 ms; fica só a fenda, que é o estado “ligado”.'),
            (2.40, 'Repouso: chave ligada + k e y r e c, pronto para a interface.'),
        ],
        'elements': 'Alavanca V3 (<code>alav-pino</code>, <code>alav-base-d</code> e <code>-on</code>) com a fenda verde '
                    '(<code>meter-low</code>); fileira k e y r e c (sprites <code>white</code> e <code>red</code>); '
                    'Night Board <code>#151517</code>.',
        'terms': 'antecipação (preload) · mola com sobrepasso e assentamento · atraso de luz · desenho de linha · cascata '
                 'guiada pela curva (o fio acelera e desacelera, as teclas acompanham) · follow-through no c · glow fade',
        'led': 'O c não acende: ligar não é gravar (MARCA §2). O verde é a luz de estado do pino, que a MARCA já separa '
               'do LED da marca.',
        'light': 'Com a base branca (<code>alav-base-w-on</code>) o fio verde perde contraste sobre o cinza claro: a '
                 'versão clara pede o fio mais grosso e sem halo.',
        'reduced': 'A alavanca já ligada e a fileira acesa num fade de 200 ms, sem o fio.',
    },
    {
        'id': 'b', 'tag': 'B', 'name': 'Teste de lâmpadas', 'dur': 3.9,
        'aria': 'Proposta B: o knob crista gira três detents e a cada clique quatro barras do medidor acendem até o '
                'vermelho; o medidor cai, o pico vermelho vira o c e a fileira k e y r e c sobe com a tagline',
        'concept': 'Equipamento de áudio, ao ligar, testa os indicadores. O knob crista gira três detents e cada clique '
                   'sobe quatro barras do medidor de 12, até o vermelho. O medidor cai como um VU de verdade, o pico '
                   'vermelho segura e vira o c, e a fileira sobe no lugar das barras com a tagline.',
        'beats': [
            (0.00, 'O instrumento aparece em 300 ms: knob em “off” (−100°), quatro pontos de detent, medidor vazio.'),
            (0.33, 'Carga contra o detent (+3° em 120 ms) e o salto para −33° numa mola criticamente amortecida '
                   '(período 0,3 s, <code>hardware.knob.springPeriod</code>).'),
            (0.57, 'Barras 1–4 acendem em degraus de 30 ms (animação em passos; o ataque do medidor é instantâneo).'),
            (1.00, 'Segundo detent (+33°) e as barras 5–8.'),
            (1.55, 'Terceiro detent (+100°): barras 9–11 âmbar e a 12 vermelha. O medidor no topo.'),
            (2.10, 'Queda da direita para a esquerda em 300 ms (o release do medidor); a 12 segura o pico.'),
            (2.20, 'O knob sai em 220 ms com <code>easing.in</code>: sair é mais rápido que entrar.'),
            (2.22, 'As barras se espalham até as posições das teclas e somem; o pico vermelho viaja até o lugar do c.'),
            (2.44, 'A fileira sobe em cascata (50 ms entre teclas, <code>spring.window</code>); o c entra onde o pico estava.'),
            (3.00, 'A tagline “Transcription &amp; Recording” aparece (fade e 8 px).'),
            (3.45, 'Repouso: o wordmark completo.'),
        ],
        'elements': 'Knob crista (31 quadros de <code>nk-crista</code>, dois a dois em fusão) com os pontos de detent; '
                    'medidor de 12 barras nas cores e regras do LevelMeter (ataque, release de 300 ms, pico de 800 ms); '
                    'fileira k e y r e c; a tagline, que a MARCA §5 só permite na abertura.',
        'terms': 'animação em passos (detents e barras) · antecipação contra o detent · mola criticamente amortecida · '
                 'fusão de quadros do sprite · release e peak hold · elemento compartilhado (o pico vira o c) · stagger · '
                 'easing assimétrico (saída com <code>easing.in</code>)',
        'led': 'Nenhum LED. O vermelho da barra 12 é nível, não o LED da marca.',
        'light': 'O knob é PBT escuro nos dois temas e o medidor tem trilho claro: lê bem no cinza claro; só a sombra do '
                 'knob troca para a do tema claro.',
        'reduced': 'Knob e medidor em repouso cruzam para o wordmark num fade de 200 ms, sem giro nem barras.',
    },
    {
        'id': 'c', 'tag': 'C', 'name': 'Da fileira para a bandeja', 'dur': 4.3, 'rec': True,
        'aria': 'Proposta C: as teclas k e y r e c são digitadas uma a uma, o c por último com mais peso; a palavra se '
                'dobra no c, que encolhe e voa até a área de notificação da barra de tarefas e vira a tecla branca da bandeja',
        'concept': 'As teclas são digitadas uma a uma, em ritmo de mão: cada uma surge afundada e volta com a mola da '
                   'tecla; o c entra por último, com mais peso. A palavra se dobra no c, que encolhe e voa até a área de '
                   'notificação, onde vira a tecla branca da bandeja: é ali que o KEYREC fica.',
        'beats': [
            (0.30, 'k e y r e digitadas em ritmo irregular (0,30 · 0,46 · 0,58 · 0,78 · 0,90 s): cada tecla surge '
                   'afundada 7 px e volta com <code>spring.keycap</code> (700 / 30 / 1); a sombra aperta e solta.'),
            (0.90, 'Pausa de 400 ms: a antecipação antes da última tecla.'),
            (1.30, 'O c é pressionado com peso: afunda 11 px, segura 120 ms e volta com a mola. Sem LED.'),
            (1.85, 'Respiro: a palavra inteira.'),
            (2.00, 'A barra de tarefas entra por baixo (300 ms, <code>easing.out</code>).'),
            (2.05, 'k e y r e se dobram no c, da direita para a esquerda (240 ms, <code>easing.in</code>, 40 ms entre teclas).'),
            (2.30, 'Transição de elemento compartilhado: o c encolhe para 38 % e voa em arco até a área de notificação '
                   '(750 ms, ease-in-out).'),
            (3.05, 'Ao pousar, o c vira a tecla branca em 220 ms (app em segundo plano, pop-up fechado: MARCA §3) e '
                   'assenta 2 px.'),
            (3.30, 'Repouso: a barra de tarefas com a tecla da bandeja e a hora. A abertura acabou onde o app vive.'),
        ],
        'elements': 'Fileira k e y r e c com a profundidade de clique e a mola da tecla (DESIGN_SPEC §1.2, §2.8); o c '
                    'vermelho; o ícone da bandeja no estado fechado (tecla branca, sem LED); a barra de tarefas do '
                    'Windows (v1); a hora em DM Mono.',
        'terms': 'stagger em ritmo humano (irregular) · profundidade de clique · mola de retorno · antecipação (pausa) · '
                 'transição de elemento compartilhado · movimento em arco · troca de estado por crossfade · saída mais '
                 'rápida que a entrada',
        'led': 'O c afunda sem acender: é o “enter” da palavra, não o REC. A regra do LED vale inteira, sem a exceção '
               'demonstrativa.',
        'light': 'Barra de tarefas clara do Windows; a tecla branca da bandeja ganha o contorno escuro do '
                 '<code>tray_svg</code> para não sumir no claro.',
        'reduced': 'Direto no quadro da bandeja, com a tecla branca entrando num fade de 200 ms; sem digitação nem voo.',
    },
]

HEAD = (
    '<header class="fx-head"><h2>Abertura: rodada 1 (anterior), 3 propostas</h2>'
    '<p>Varredura da identidade feita só na fonte de design (MARCA, DESIGN_SPEC §1–3, <code>tokens.json</code>, os '
    'sprites de <code>keycaps/</code> e <code>keycaps/hw/</code> e as telas da v25). O que só o KEYREC tem: a fileira k e '
    'y r e c de teclas PBT renderizadas, com o c vermelho e sem LED fora da gravação; o fundo Night Board '
    '<code>#151517</code>; Sora leve nas legendas e DM Mono nos números; o pino serrilhado de alumínio da alavanca V3, '
    'com a fenda de luz verde; o knob crista de PBT escuro, que anda por detents; o medidor de 12 barras (8 verdes, 3 '
    'âmbar, 1 vermelha) com ataque instantâneo e pico de 800 ms; a tecla que afunda e volta com mola amortecida. As três '
    'usam só isso, com os sprites reais e os tokens de movimento, animando só transform e opacity, e terminam num '
    'quadro parado que entrega para a interface. São propostas: a fonte (MARCA §6, <code>motion/abertura/</code>) segue '
    'com o “Teclado aceso”.</p>'
    '<p class="dec-pick"><b>Recomendação: C, “Da fileira para a bandeja”.</b> É a única que termina onde o app de fato '
    'abre: o KEYREC vai direto para a bandeja (MARCA §6, Jornada 01), e o c que voa e vira a tecla branca ensina onde o '
    'app mora, numa transição de elemento compartilhado. Usa o gesto que dá nome ao produto (teclar), não precisa da '
    'exceção do LED e entrega o controle em 3,3 s. A é a mais elegante como filme de marca; B é a mais “equipamento”, '
    'mas termina num logotipo que o usuário não usa.</p></header>'
)

FOOT = (
    '<section class="pa-next"><h3>Se uma for escolhida</h3><ul>'
    '<li><b>MARCA §6</b> passa a descrever a escolhida; o “Teclado aceso” fica como filme de marca ou sai.</li>'
    '<li><b><code>docs/design/motion/abertura/</code></b> ganha a cena no mesmo formato do <code>scene-teclas.js</code> '
    '(<code>render(t)</code> puro, sprites por nome), e a página toca a fonte em vez da cópia daqui.</li>'
    '<li><b>DESIGN_SPEC</b>: a abertura entra em §4 como tela (hoje não existe) e em §2.8 como exceção declarada ao '
    'limite de 400 ms do princípio 5, por rodar uma vez só; com movimento reduzido, o fallback descrito em cada proposta.</li>'
    '<li><b>App</b>: uma janela sem moldura na primeira execução (depois do instalador, antes do Primeiro modelo), '
    'pulável com clique ou esc, que fecha sozinha e entrega para a bandeja (C) ou para o Idle (A, B). Em C, na primeira execução o c pousa e fica vermelho (pop-up aberto, MARCA §3), porque o painel do Primeiro modelo abre ancorado nele; o branco, que a prévia mostra, é o estado do app em segundo plano. Abrir em toda '
    'execução não é recomendado: o app abre direto na bandeja e ali o melhor é não animar.</li>'
    '</ul></section>'
)

PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>'
PAUSE = ('<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/>'
         '<rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>')


def _t(x):
    return f'{x:.2f}'.replace('.', ',')


def _variant(v):
    beats = ''.join(f'<li><button type="button" class="pa-at" data-t="{t:.2f}" aria-label="Ir para {_t(t)} s">{_t(t)}</button>'
                    f'<span>{txt}</span></li>' for t, txt in v['beats'])
    badge = '<span class="dec-rec">recomendada</span>' if v.get('rec') else ''
    rec = ' is-rec' if v.get('rec') else ''
    return (
        f'<section class="dec-q pa-v{rec}" data-scene="{v["id"]}" data-dur="{v["dur"]}">'
        f'<h3><b class="pa-tag">{v["tag"]}</b> {v["name"]}{badge}<span class="pa-len">{_t(v["dur"])} s</span></h3>'
        f'<p class="dec-why">{v["concept"]}</p>'
        f'<div class="pa-stage" role="img" aria-label="{v["aria"]}"><div class="pa-world" data-theme="dark"></div></div>'
        '<div class="pa-ctl">'
        f'<button type="button" class="pa-play" aria-label="Pausar">{PAUSE}</button>'
        '<button type="button" class="pa-again">Ver de novo</button>'
        f'<input type="range" class="pa-seek" min="0" max="{v["dur"]}" step="0.01" value="0" aria-label="Posição na proposta {v["tag"]}">'
        '<span class="pa-time">0,00 s</span></div>'
        '<p class="pa-rm" hidden>Movimento reduzido: mostrando o quadro final. Toque para ver a animação.</p>'
        '<div class="pa-notes">'
        f'<div><h4>Batidas</h4><ol class="pa-beats">{beats}</ol></div>'
        '<dl class="pa-dl">'
        f'<dt>Elementos da marca</dt><dd>{v["elements"]}</dd>'
        f'<dt>Movimento</dt><dd>{v["terms"]}</dd>'
        f'<dt>LED</dt><dd>{v["led"]}</dd>'
        f'<dt>Tema claro</dt><dd>{v["light"]}</dd>'
        f'<dt>Movimento reduzido</dt><dd>{v["reduced"]}</dd>'
        '</dl></div></section>'
    )


def section():
    body = ''.join(_variant(v) for v in VARIANTS)
    return f'<div class="card dec" id="propostas-abertura"><div class="fx" lang="pt-BR">{HEAD}{body}{FOOT}</div></div>'


# Tudo preso a #propostas-abertura e com o prefixo pa-: a página tem .kc, .pin, .cap, .knob, .meter do design system.
CSS = r'''
#propostas-abertura .pa-v{margin-top:36px}
#propostas-abertura .pa-v.is-rec{margin-top:28px}
#propostas-abertura h3 .pa-tag{display:inline-grid;place-items:center;min-width:22px;height:20px;padding:0 6px;margin-right:4px;border-radius:5px;background:#2F6BFF;color:#fff;font:600 12px/20px Sora,sans-serif;vertical-align:1px}
#propostas-abertura h3 .pa-len{float:right;font:400 12px/22px "DM Mono",monospace;font-variant-numeric:tabular-nums;color:var(--fx-ink2)}
#propostas-abertura .pa-stage{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#151517;isolation:isolate;contain:paint}
#propostas-abertura .pa-world{position:absolute;left:0;top:0;width:1280px;height:720px;transform-origin:0 0;color:#F2F2F4;font-family:Sora,sans-serif;background:transparent}
#propostas-abertura .pa-world::before{content:"";position:absolute;left:190px;top:40px;width:900px;height:640px;border-radius:50%;background:radial-gradient(closest-side,rgba(242,242,244,.075),transparent);pointer-events:none}
#propostas-abertura .pa-world::after{content:"";position:absolute;inset:0;background:radial-gradient(90% 85% at 50% 50%,transparent 52%,rgba(0,0,0,.42));pointer-events:none;z-index:1}
#propostas-abertura .pa-world>*{position:absolute;left:0;top:0;z-index:2}
#propostas-abertura .pa-cap,#propostas-abertura .pa-sh,#propostas-abertura .pa-lever,#propostas-abertura .pa-knob,
#propostas-abertura .pa-bar,#propostas-abertura .pa-spark,#propostas-abertura .pa-rail,#propostas-abertura .pa-tagline,
#propostas-abertura .pa-task{will-change:transform,opacity}
#propostas-abertura .pa-layer,#propostas-abertura .pa-face{position:absolute;inset:0}
#propostas-abertura .pa-face{background-size:100% 100%;background-repeat:no-repeat;filter:drop-shadow(0 6px 7px rgba(0,0,0,.42))}
#propostas-abertura .pa-white .pa-face{background-image:var(--kc-white)}
#propostas-abertura .pa-red .pa-face{background-image:var(--kc-red)}
#propostas-abertura .pa-layer span{position:absolute;left:0;right:0;top:0;bottom:22%;display:grid;place-items:center;font-family:Sora,sans-serif;font-weight:300;line-height:1;letter-spacing:.1em;text-indent:.1em;color:#1c1c1f}
#propostas-abertura .pa-red span{color:#fff}
#propostas-abertura .pa-sh{border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.62),transparent)}
#propostas-abertura .pa-lever i{position:absolute;inset:0;background-size:100% 100%;background-repeat:no-repeat}
#propostas-abertura .pa-lever .base{background-image:var(--alav-base);filter:drop-shadow(0 0 1.2px rgba(255,255,255,.3)) drop-shadow(0 7px 9px rgba(0,0,0,.5))}
#propostas-abertura .pa-lever .glow{background-image:var(--alav-base-on);opacity:0}
#propostas-abertura .pa-lever .arm{background-image:var(--alav-pino);transform-origin:50% 69.49%;filter:drop-shadow(0 4px 4px rgba(0,0,0,.24))}
#propostas-abertura .pa-rail{height:3px;border-radius:2px;transform-origin:0 50%;background:#9BE15D;box-shadow:0 0 6px rgba(155,225,93,.75),0 0 18px rgba(155,225,93,.35)}
#propostas-abertura .pa-spark{width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:radial-gradient(closest-side,#F4FFE8 0,#C9F29E 22%,rgba(155,225,93,.55) 45%,transparent)}
#propostas-abertura .pa-knob{filter:drop-shadow(0 0 1.4px rgba(255,255,255,.42)) drop-shadow(0 9px 11px rgba(0,0,0,.55))}
#propostas-abertura .pa-knob i{position:absolute;inset:-14%;background-image:var(--knob-crista);background-repeat:no-repeat;background-size:3100% 100%;opacity:0}
#propostas-abertura .pa-dot{position:absolute;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;background:#A1A1A8;opacity:.55}
#propostas-abertura .pa-bar{border-radius:8px;background:rgba(255,255,255,.06);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.08)}
#propostas-abertura .pa-bar i{position:absolute;inset:0;border-radius:inherit;opacity:0}
#propostas-abertura .pa-tagline{width:1280px;text-align:center;font:500 30px/36px Sora,sans-serif;letter-spacing:.24em;text-indent:.24em;text-transform:uppercase;color:#A1A1A8}
#propostas-abertura .pa-task{width:1280px;height:80px;background:#1E1E21;box-shadow:inset 0 1px 0 rgba(255,255,255,.08)}
#propostas-abertura .pa-task svg{position:absolute;left:1020px;top:24px;width:32px;height:32px}
#propostas-abertura .pa-clock{position:absolute;left:1138px;top:0;height:80px;display:flex;align-items:center;font:400 27px/1 "DM Mono",monospace;font-variant-numeric:tabular-nums;color:#F2F2F4;letter-spacing:.01em}
#propostas-abertura .pa-ctl{display:flex;align-items:center;gap:10px;margin-top:10px}
#propostas-abertura .pa-ctl button{display:inline-grid;place-items:center;font:500 13px/18px Sora,sans-serif;border:0;border-radius:8px;padding:8px 14px;min-height:36px;cursor:pointer;background:rgba(0,0,0,.08);color:inherit;transition:transform 120ms cubic-bezier(.23,1,.32,1)}
#propostas-abertura .pa-ctl .pa-play{width:44px;padding:0}
#propostas-abertura .pa-ctl .pa-play svg{width:16px;height:16px}
html.dk #propostas-abertura .pa-ctl button{background:rgba(255,255,255,.1)}
#propostas-abertura .pa-ctl button:active{transform:scale(.97)}
#propostas-abertura .pa-ctl button:focus-visible,#propostas-abertura .pa-ctl input:focus-visible,#propostas-abertura .pa-at:focus-visible{outline:2px solid #2F6BFF;outline-offset:2px}
#propostas-abertura .pa-seek{flex:1;accent-color:#FF3B30}
#propostas-abertura .pa-time{font:400 12px/16px "DM Mono",monospace;font-variant-numeric:tabular-nums;min-width:56px;text-align:right}
#propostas-abertura .pa-rm{margin:8px 0 0;font-size:12px;line-height:16px;color:var(--fx-ink2)}
#propostas-abertura .pa-notes{display:grid;grid-template-columns:1.2fr 1fr;gap:28px;margin-top:18px}
#propostas-abertura h4{font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;margin:0 0 8px;color:var(--fx-ink2)}
#propostas-abertura .pa-beats{list-style:none;margin:0;padding:0;display:grid;gap:5px}
#propostas-abertura .pa-beats li{display:grid;grid-template-columns:48px 1fr;gap:8px;font-size:12.5px;line-height:18px}
#propostas-abertura .pa-at{justify-self:start;align-self:start;border:0;background:none;padding:0 4px;margin-left:-4px;border-radius:4px;color:inherit;font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;opacity:.62;cursor:pointer;text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 35%,transparent);text-underline-offset:3px}
#propostas-abertura .pa-at:hover{opacity:1}
#propostas-abertura .pa-dl{margin:0;display:grid;gap:3px;font-size:12.5px;line-height:18px}
#propostas-abertura .pa-dl dt{font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--fx-ink2);margin-top:10px}
#propostas-abertura .pa-dl dt:first-child{margin-top:0}
#propostas-abertura .pa-dl dd{margin:0}
#propostas-abertura code{font:400 11.5px/16px "DM Mono",monospace}
#propostas-abertura .pa-next{margin-top:36px;padding-top:20px;box-shadow:inset 0 1px 0 color-mix(in srgb,currentColor 12%,transparent)}
#propostas-abertura .pa-next ul{margin:6px 0 0;padding-left:18px;display:grid;gap:6px;font-size:13px;line-height:20px;max-width:74ch}
@media (prefers-reduced-motion:reduce){#propostas-abertura .pa-ctl button{transition:none}}
'''

# --------------------------------------------------------------------------------------------------------------------
# Os três players. Cada cena é { dur, build(world), render(t) }; render é puro em t (dá para buscar qualquer instante).
# --------------------------------------------------------------------------------------------------------------------
JS = r'''
(function(){
var host=document.getElementById('propostas-abertura');if(!host)return;
var W=1280,H=720;
/* ---------- utilidades ---------- */
function clamp(x){return x<0?0:x>1?1:x}
function seg(t,a,b){return clamp((t-a)/(b-a))}
function lerp(a,b,k){return a+(b-a)*k}
function bez(x1,y1,x2,y2){return function(x){if(x<=0)return 0;if(x>=1)return 1;var t=x;
  for(var i=0;i<10;i++){var u=1-t,cx=3*x1*t*u*u+3*x2*t*t*u+t*t*t-x,d=3*x1*u*u+6*(x2-x1)*t*u+3*(1-x2)*t*t;if(Math.abs(cx)<1e-5||Math.abs(d)<1e-6)break;t=clamp(t-cx/d)}
  var v=1-t;return 3*y1*t*v*v+3*y2*t*t*v+t*t*t}}
/* tokens.json: easing.* */
var E={press:bez(.3,0,.5,1),spring:bez(.34,1.2,.64,1),out:bez(.22,1,.36,1),outStrong:bez(.23,1,.32,1),'in':bez(.55,0,1,.45),
  inOut:bez(.77,0,.175,1),rail:bez(.45,0,.25,1)};
/* resposta ao degrau de uma mola (tokens.json spring.*: rigidez, amortecimento, massa); u em segundos */
function spring(u,k,c,m){if(u<=0)return 0;m=m||1;var w=Math.sqrt(k/m),z=c/(2*Math.sqrt(k*m));
  if(z<1){var wd=w*Math.sqrt(1-z*z);return 1-Math.exp(-z*w*u)*(Math.cos(wd*u)+z*w/wd*Math.sin(wd*u))}
  return 1-(1+w*u)*Math.exp(-w*u)}
/* mola criticamente amortecida com período 0,3 s (hardware.knob.springPeriod) */
function crit(u){if(u<=0)return 0;var w=2*Math.PI/0.3;return 1-(1+w*u)*Math.exp(-w*u)}
function el(cls,parent,css){var d=document.createElement('div');d.className=cls;if(css)d.style.cssText=css;parent.appendChild(d);return d}
function put(e,x,y,s,r){e.style.transform='translate('+x.toFixed(2)+'px,'+y.toFixed(2)+'px)'+(s!==undefined&&s!==1?' scale('+s.toFixed(4)+')':'')+(r?' rotate('+r.toFixed(2)+'deg)':'')}
function op(e,v){e.style.opacity=clamp(v).toFixed(3)}
/* uma tecla: sombra de contato + camadas de sprite (uma por tom) com a legenda em Sora leve */
function cap(world,letter,tones,size){
  var sh=el('pa-sh',world,'width:'+(size*1.3)+'px;height:'+(size*1.3)+'px;margin:'+(-size*.65)+'px 0 0 '+(-size*.65)+'px');
  var r=el('pa-cap',world,'width:'+size+'px;height:'+size+'px;margin:'+(-size/2)+'px 0 0 '+(-size/2)+'px');
  var layers=tones.map(function(tn){var l=el('pa-layer pa-'+tn,r);el('pa-face',l);var s=document.createElement('span');s.textContent=letter;s.style.fontSize=(size*.41)+'px';l.appendChild(s);return l});
  return {el:r,sh:sh,layers:layers,size:size};
}
/* posição da tecla com profundidade de clique d (px): a sombra aperta quando a tecla desce */
function capAt(c,x,y,d,o,s){s=s===undefined?1:s;put(c.el,x,y+d,s);op(c.el,o);put(c.sh,x,y+c.size*.12,s*(1-d/48));op(c.sh,o*(0.85-d*0.03))}
var CAP=112,PITCH=126,LET='keyrec'.split('');
function cx(i){return W/2+(i-2.5)*PITCH}

/* ================= A · Chave geral ================= */
var A={dur:3.4,
build:function(w){
  /* conjunto centrado: base (0,909·L) + 34 de vão + fileira (742); o braço ligado (+26°) não passa da base */
  var L=190,self=this;this.L=L;this.ox=103.5;this.cy=340;
  this.lx=640-(0.909*L+34+742)/2+0.4545*L-L/2;this.ly=this.cy+CAP/2+12-0.762*L;
  this.lev=el('pa-lever',w,'width:'+L+'px;height:'+L+'px');
  this.lev.innerHTML='<i class="base"></i><i class="glow"></i><i class="arm"></i>';
  this.glow=this.lev.querySelector('.glow');this.arm=this.lev.querySelector('.arm');
  put(this.lev,this.lx,this.ly);
  this.ry=this.ly+0.762*L;                     /* altura da fenda (alav-meta.json: base de 0,650 a 0,874) */
  this.x0=this.lx+L/2+0.40*L;                  /* o fio sai da ponta direita da base */
  this.x1=cx(5)+this.ox+CAP/2-4;this.len=this.x1-this.x0;
  this.rail=el('pa-rail',w,'width:'+this.len+'px');put(this.rail,this.x0,this.ry-1.5);
  this.caps=LET.map(function(ch,i){return cap(w,ch,[i===5?'red':'white'],CAP)});
  this.spark=el('pa-spark',w);
  /* quando o fio passa sob o centro de cada tecla (inverte a curva do fio) */
  this.ti=this.caps.map(function(_,i){var k=(cx(i)+self.ox-self.x0)/self.len,lo=0,hi=1;for(var n=0;n<30;n++){var m=(lo+hi)/2;if(E.rail(m)<k)lo=m;else hi=m}return 0.80+0.9*lo});
},
render:function(t){
  /* alavanca: carga de 4° (preload, 90 ms outStrong) e a virada de 260 ms com easing.spring */
  var a=-26+4*E.outStrong(seg(t,.30,.39));
  if(t>=.42)a=lerp(-22,26,E.spring(seg(t,.42,.68)));
  this.arm.style.transform='rotate('+a.toFixed(2)+'deg)';
  op(this.glow,E.outStrong(seg(t,.57,.71)));     /* a fenda: 140 ms depois de 150 ms */
  /* o fio de luz: desenho de linha por scaleX; a faísca na ponta */
  var k=E.rail(seg(t,.80,1.70));
  this.rail.style.transform='translate('+this.x0+'px,'+(this.ry-1.5)+'px) scaleX('+Math.max(k,.0001).toFixed(4)+')';
  op(this.rail,(t<.80?0:1)*(1-E.out(seg(t,1.95,2.35))));
  put(this.spark,this.x0+this.len*k,this.ry);
  op(this.spark,seg(t,.80,.88)*(1-seg(t,1.62,1.86))*.95);
  for(var i=0;i<6;i++){var ti=this.ti[i],u=E.out(seg(t,ti,ti+.22)),y=this.cy,d;
    if(i<5)d=8*(1-u);else d=t<ti?8:8*(1-spring(t-ti,700,30,1));      /* o c assenta com spring.keycap */
    capAt(this.caps[i],cx(i)+this.ox,y,d,.14+.86*u);
  }
}};

/* ================= B · Teste de lâmpadas ================= */
var B={dur:3.9,
build:function(w){
  var D=180,self=this;this.D=D;this.kx=450;this.ky=330;
  this.grp=el('pa-kgrp',w);
  this.knob=el('pa-knob',this.grp,'width:'+D+'px;height:'+D+'px;margin:'+(-D/2)+'px 0 0 '+(-D/2)+'px');
  this.fr=[];for(var i=0;i<31;i++){var f=document.createElement('i');f.style.backgroundPosition=(i*100/30)+'% 0';this.knob.appendChild(f);this.fr.push(f)}
  this.det=[-100,-100/3,100/3,100];             /* 4 valores em 200° (DESIGN_SPEC 3.10) */
  this.det.forEach(function(a){var r=D*.66,rad=a*Math.PI/180;el('pa-dot',self.grp,'left:'+(Math.sin(rad)*r)+'px;top:'+(-Math.cos(rad)*r)+'px')});
  put(this.grp,this.kx,this.ky);
  this.BW=15;this.BG=10;this.BH=120;var mw=12*this.BW+11*this.BG;this.mx=920-mw;
  var col=function(b){return b<8?'#9BE15D':b<11?'#FFB43C':'#FF3B30'};   /* meter-low / mid / high */
  this.bars=[];for(var b=0;b<12;b++){var e=el('pa-bar',w,'width:'+this.BW+'px;height:'+this.BH+'px');var li=document.createElement('i');li.style.background=col(b);e.appendChild(li);this.bars.push({el:e,lit:li,x:this.mx+b*(this.BW+this.BG)})}
  this.caps=LET.map(function(ch,i){return cap(w,ch,[i===5?'red':'white'],CAP)});
  this.tag=el('pa-tagline',w);this.tag.textContent='Transcription & Recording';
  this.clicks=[.45,1.00,1.55];
},
angle:function(t){var a=this.det[0];
  for(var j=0;j<3;j++){var c=this.clicks[j];if(t<c-.12)break;var pre=3*E.out(seg(t,c-.12,c));
    if(t<c){a=this.det[j]+pre;break}a=this.det[j]+pre+(this.det[j+1]-this.det[j]-pre)*crit(t-c)}
  return a},
render:function(t){
  var intro=E.out(seg(t,0,.3)),ex=E['in'](seg(t,2.2,2.42));
  /* o corpo gira por fusão dos dois quadros mais próximos (quadro i = −150° + 10°·i) */
  var a=this.angle(t),f=(a+150)/10,i0=Math.floor(f),wt=f-i0;
  for(var i=0;i<31;i++)this.fr[i].style.opacity=i===i0?'1':i===i0+1?wt.toFixed(3):'0';
  this.grp.style.transform='translate('+(this.kx-20*ex).toFixed(2)+'px,'+this.ky+'px) scale('+(1-.04*ex).toFixed(4)+')';
  op(this.grp,intro*(1-ex));
  for(var b=0;b<12;b++){var g=Math.floor(b/4),on=this.clicks[g]+.12+(b%4)*.03,
      off=b<11?2.10+(10-b)*.027:2.56,             /* release da direita para a esquerda; a 12 segura o pico 800 ms */
      lit=t>=on?(b<11?1-seg(t,off,off+.08):1-seg(t,2.56,2.70)):0;
    var bar=this.bars[b],j=Math.floor(b/2),tx=cx(j)+(b%2?7:-7)-this.BW/2,
      sp=E.inOut(seg(t,2.22,2.50)),x=lerp(bar.x,b===11?cx(5)-this.BW/2:tx,sp);
    put(bar.el,x,this.ky-this.BH/2);
    op(bar.el,intro*(b===11?1-seg(t,2.56,2.72):1-seg(t,2.30,2.50)));
    op(bar.lit,lit);
  }
  for(var c=0;c<6;c++){var tc=2.44+c*.05,u=E.out(seg(t,tc,tc+.32)),d=18*(1-spring(t-tc,380,34,1));
    capAt(this.caps[c],cx(c),this.ky,t<tc?18:d,u)}
  var tg=E.out(seg(t,3.0,3.45));put(this.tag,0,436+8*(1-tg));op(this.tag,tg);
}};

/* ================= C · Da fileira para a bandeja ================= */
var C={dur:4.3,
build:function(w){
  this.task=el('pa-task',w);
  this.task.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14.5l5-5 5 5" fill="none" stroke="#A1A1A8" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="pa-clock">19:46</span>';
  this.caps=LET.map(function(ch,i){return cap(w,ch,i===5?['red','white']:['white'],CAP)});
  this.caps[5].layers[1].style.opacity='0';
  this.T=[.30,.46,.58,.78,.90,1.30];            /* ritmo de mão: irregular, com pausa antes do c */
  this.y=322;this.tx=1092;this.ty=680;this.ts=42/CAP;
},
typed:function(t,t0,depth,hold){                 /* surge afundada e volta com spring.keycap */
  if(t<t0)return{o:0,d:depth};var u=t-t0,d;
  if(u<.06)d=depth*(.55+.45*E.press(u/.06));else if(u<.06+hold)d=depth;else d=depth*(1-spring(u-.06-hold,700,30,1));
  return{o:clamp(u/.06),d:d}},
render:function(t){
  var tb=E.out(seg(t,2.0,2.3));put(this.task,0,H-80+24*(1-tb));op(this.task,tb);
  var xc=cx(5);
  for(var i=0;i<5;i++){var s=this.typed(t,this.T[i],7,.03),tf=2.05+(4-i)*.04,e=E['in'](seg(t,tf,tf+.24));
    capAt(this.caps[i],lerp(cx(i),xc,e*.8),this.y,s.d,s.o*(1-e),1-.1*e)}
  var c=this.caps[5],s5=this.typed(t,this.T[5],11,.12);
  var u=seg(t,2.30,3.05),e=E.inOut(u),ey=E.inOut(seg(t,2.40,3.05)),
    x=lerp(xc,this.tx,e),y=lerp(this.y,this.ty,ey),sc=lerp(1,this.ts,e);
  var seat=t>3.05?2*Math.exp(-(t-3.05)*16)*Math.sin((t-3.05)*30):0;   /* assenta 2 px ao pousar */
  put(c.el,x,y+s5.d+seat,sc);op(c.el,s5.o);
  put(c.sh,x,y+CAP*.12*sc,sc*(1-s5.d/48));op(c.sh,s5.o*(.85-s5.d*.03)*(1-seg(t,2.30,2.6)));
  var wv=E.out(seg(t,3.05,3.27));op(c.layers[1],wv);op(c.layers[0],1-wv*.999);
}};

/* ================= players ================= */
var SC={a:A,b:B,c:C},reduce=matchMedia('(prefers-reduced-motion: reduce)').matches,HOLD=1.2,players=[];
var PLAY='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>',
  PAUSE='<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/><rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>';
host.querySelectorAll('.pa-v').forEach(function(root){
  var sc=SC[root.dataset.scene],box=root.querySelector('.pa-stage'),world=root.querySelector('.pa-world'),
    seek=root.querySelector('.pa-seek'),lab=root.querySelector('.pa-time'),play=root.querySelector('.pa-play'),
    again=root.querySelector('.pa-again'),rm=root.querySelector('.pa-rm');
  sc.build(world);
  var p={t:0,on:true,seen:false,last:null};
  function fit(){world.style.transform='scale('+(box.clientWidth/W)+')'}
  new ResizeObserver(fit).observe(box);fit();
  function draw(){var k=Math.min(p.t,sc.dur);sc.render(k);seek.value=k.toFixed(2);lab.textContent=k.toFixed(2).replace('.',',')+' s'}
  function setOn(v){p.on=v;play.innerHTML=v?PAUSE:PLAY;play.setAttribute('aria-label',v?'Pausar':'Tocar');p.last=null;if(v)rm.hidden=true}
  play.addEventListener('click',function(){if(!p.on&&p.t>=sc.dur)p.t=0;setOn(!p.on)});
  again.addEventListener('click',function(){p.t=0;setOn(true);draw()});
  seek.addEventListener('input',function(){p.t=parseFloat(seek.value);setOn(false);draw()});
  root.querySelectorAll('.pa-at').forEach(function(b){b.addEventListener('click',function(){p.t=parseFloat(b.dataset.t)+.001;setOn(false);draw()})});
  new IntersectionObserver(function(en){p.seen=en[0].isIntersecting}).observe(box);
  p.step=function(ts){if(p.on&&p.seen&&!document.hidden){if(p.last!==null){p.t+=(ts-p.last)/1000;if(p.t>sc.dur+HOLD)p.t=0}p.last=ts;draw()}else p.last=null};
  if(reduce){p.t=sc.dur;setOn(false);rm.hidden=false}
  draw();players.push(p);
});
function tick(ts){players.forEach(function(p){p.step(ts)});requestAnimationFrame(tick)}
requestAnimationFrame(tick);
/* gancho para conferência (Chrome headless): busca um instante em todas as propostas */
host.paSeek=function(id,t){var r=host.querySelector('.pa-v[data-scene="'+id+'"]');var s=r.querySelector('.pa-seek');s.value=t;s.dispatchEvent(new Event('input'))};
})();
'''


def script():
    return '<script>' + JS + '</script>'
