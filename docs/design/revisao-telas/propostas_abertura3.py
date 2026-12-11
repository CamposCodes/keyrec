"""Abertura: G · Em cadeia (proposta em refino). Página de revisão design-atual.html; pedido do Gabriel, 2026-12-09.

Desde 2026-12-09 final() é a DECISÃO (abertura vigente; "eu vou ficar com ela", Gabriel). A fonte passou a ser
docs/design/motion/abertura/abertura-idle.html, com MARCA §6 e DESIGN_SPEC 2.8 e 4.1; este arquivo é a página de revisão.
Até então era PROPOSTA, e section() (herói, corte curto antigo, seletor A/B) segue no arquivo só como histórico.
O conceito é dele: "as caps aparecendo, uma batendo na outra até chegar no C. Aí o C fica vermelho piscando, assim como
fica na pílula quando ela está sendo gravada." Usa a fileira k e y r e c com as keycaps de verdade (sprites white e red).

Refino de 2026-12-09:
- sem tecla fantasma: cada tecla nasce opaca, escondida atrás da que bate, e sai de trás dela (clip-path na face de
  contato), sem nenhum quadro de meia opacidade sobre outra tecla;
- sem rosa: o c vira vermelho num corte no fundo de um press (o translateY da .kc pressionada), sob blur de 2 px;
- corte curto e loop com deslocamentos pensados em px reais do cabeçalho do Idle (teclas de 20 px, vão de 3 px);
- movimento reduzido igual à pílula: c vermelho aceso e parado (animation:none).

O piscar é o [■] aceso da pílula, com os valores da fonte (bundle.css .kc.red.lit e @keyframes kr-breathe, linhas
179 a 183; prototype/index.html 908 a 910; tokens.json duration.pulse = 1600 ms).

Uso: importado por design_atual.py (section(), CSS, script()). Tudo preso a #abertura-escolhida, prefixo pc-.
"""

HERO = [
    (0.00, 'Palco vazio.'),
    (0.05, 'A <b>k</b> entra pela esquerda já em movimento: 490 px em 340 ms, ease-out cúbico cortado, então chega '
           'ainda rápida (cerca de ¼ da velocidade de entrada). Desfoque de movimento horizontal até 3 px.'),
    (0.34, '<b>Batida 1 · k → e.</b> A k para no contato, faz squash (<code>scaleX</code> .96, 60 ms) e recua '
           '10 px em spring. A e sai de trás dela, opaca desde o primeiro quadro e mais rápida do que a k chegou.'),
    (0.47, '<b>Batida 2 · e → y</b>, 130 ms depois.'),
    (0.59, '<b>Batida 3 · y → r</b>, 120 ms.'),
    (0.70, '<b>Batida 4 · r → e</b>, 110 ms. O intervalo encurta a cada batida.'),
    (0.80, '<b>Batida 5 · e → c</b>, 100 ms, a mais firme: o c sai mais rápido que todas e passa 18 px do lugar.'),
    (0.93, '<b>Press.</b> O c afunda 8 px em 70 ms (o <code>translateY(2px)</code> da <code>.kc</code> pressionada, ×4).'),
    (1.00, '<b>Fundo do press:</b> branco → vermelho num corte, escondido por um blur de 2 px por 60 ms. O c volta em '
           'spring já vermelho; a legenda chega 30 ms depois (follow-through).'),
    (1.30, 'O c <b>acende</b>: entra no <code>.kc.red.lit</code> em 120 ms.'),
    (1.42, 'Começa o <b>piscar da gravação</b>, o <code>kr-breathe</code>: 1,6 s por ciclo, vale aos 2,22 s.'),
    (2.30, 'Fim do herói. <b>A</b>: o piscar segue. <b>B</b>: três piscadas e o c fica vermelho liso aos 6,36 s.'),
]

BOOT = [
    (0.00, 'O Idle abre com o <b>c branco</b> (o ícone com o app fechado, MARCA §3).'),
    (0.00, 'Uma batida corre a fileira: cada tecla avança <b>2,5 px reais</b> e volta, 45 ms depois da anterior. '
           'O vão é de 3 px, então nenhuma encosta na seguinte.'),
    (0.23, 'O c recebe a batida: anda 4 px e afunda 2 px (o press da <code>.kc</code>).'),
    (0.29, 'No fundo do press, branco → <b>vermelho liso</b>, sob blur de 0,7 px. Ele não acende.'),
    (0.55, 'App aberto, c vermelho sem luz. Fim.'),
]

LOAD = ('A mesma batida, mais calma: a cada 1,4 s, cada tecla avança 2 px reais e volta, 80 ms depois da anterior; '
        'o c só absorve (1,5 px) e o resto do ciclo fica parado. O c fica vermelho liso e <b>nunca acende</b>: '
        'carregar não pode parecer gravar. Entra no cabeçalho do Primeiro modelo (download) e do Transcrevendo '
        '(aquecimento do Whisper).')

BOOT_WHY = ('Uma piscada dura 1,6 s e não cabe em 600 ms; piscar a cada abertura diria “gravando” várias vezes por dia. '
            'O corte curto fica com o gesto e com a troca que a MARCA já tem: c branco = fechado, c vermelho = aberto.')

TERMS = ('<b>transferência de momento</b> (a que bate para, a que recebe sai mais rápida) · <b>stagger por impacto</b> '
         '· <b>oclusão</b> (cada tecla sai de trás da anterior, com <code>clip-path</code> na face de contato) · '
         '<b>squash</b> e <b>recoil</b> · <b>aceleração do ritmo</b> (130 → 100 ms) · <b>press</b> · '
         '<b>blur bridge</b> na troca de sprite · <b>follow-through</b> · <b>pulse</b>')

BLINK = ('O <b>[■] aceso da pílula</b>, não um LED: a tecla <code>red</code> inteira acende. Valores da '
         '<code>.kc.red.lit</code> e do <code>kr-breathe</code> (bundle.css 179–183): aceso '
         '<code>brightness(1.35) saturate(1.4)</code> com halo de .24h e .55h; vale aos 50 % com '
         '<code>brightness(1) saturate(1.1)</code> e halo de 3 e 7 px; 1600 ms, ease-in-out, sem fim. A opacidade não '
         'muda. A tecla tem 128 px em vez de 30, então o halo cresce na mesma proporção.')

IDENTITY = ('Sprites <code>white</code> e <code>red</code>, legenda Sora 400 minúscula. Herói: o wordmark completo ×4 '
            '(teclas de 128 px). Cortes curtos: o wordmark compacto do cabeçalho (20 px, vão de 3 px).')

REDUCED = ('Igual à pílula: a fileira aparece parada e o c vermelho fica aceso, sem pulso '
           '(<code>animation:none</code>) e sem <code>transform</code>. O corte curto mostra o quadro final, com ▶ '
           'para tocar. O carregando não anda: só a opacidade das teclas brancas desce em onda, e o c não muda.')

HEAD = (
    '<header class="fx-head"><span class="kr-label">Abertura · proposta</span>'
    '<h2>Abertura: G · Em cadeia</h2>'
    '<p>Ideia do Gabriel: “as caps aparecendo, uma batendo na outra até chegar no C. Aí o C fica vermelho piscando, '
    'assim como fica na pílula quando ela está sendo gravada.” Três cortes: o <b>herói</b> roda uma vez, depois da '
    'instalação; <b>toda inicialização</b> ganha um corte de até 600 ms no cabeçalho do Idle; o <b>carregamento</b> '
    'usa um loop calmo do mesmo gesto.</p>'
    '<p class="pc-mean"><b>A decidir:</b> na MARCA §2, c vermelho piscando quer dizer “gravando”. A opção B pisca 3 '
    'vezes e assenta no vermelho liso (app aberto) antes do Primeiro modelo.</p>'
    '<div class="pc-opts">'
    '<fieldset class="pc-fim"><legend>Fim do herói</legend>'
    '<label><input type="radio" name="pc-fim" value="loop" checked> A · pisca sem parar (padrão)</label>'
    '<label><input type="radio" name="pc-fim" value="tres"> B · pisca 3 vezes e fica vermelho liso</label></fieldset>'
    '<label class="pc-sim"><input type="checkbox" id="pc-sim"> Simular movimento reduzido</label></div>'
    '</header>'
)

PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>'
PAUSE = ('<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/>'
         '<rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>')

ARIA = {
    'hero': 'Proposta G, primeira vez: a tecla k entra rápido pela esquerda e bate; a e sai de trás dela e bate na y, '
            'e assim por diante até o c, que recebe a batida mais forte, afunda como uma tecla pressionada, fica '
            'vermelho e começa a piscar como o botão de parar da pílula durante a gravação',
    'boot': 'Proposta G, toda inicialização: no cabeçalho do Idle, uma batida curta corre a fileira keyrec e o c '
            'afunda e passa de branco a vermelho, sem acender',
    'load': 'Proposta G, carregando: uma batida leve corre a fileira keyrec em onda, em loop, e o c continua vermelho '
            'sem acender',
}
CUTS = {
    'hero': ('Primeira vez', '2,30 s + piscar', 'uma vez, depois da instalação · clique ou esc fecham'),
    'boot': ('Toda inicialização', '0,55 s', 'cabeçalho do Idle, sem tela cheia'),
    'load': ('Carregando', '1,4 s por ciclo', 'loop · download e aquecimento do Whisper'),
}


def _t(x):
    return f'{x:.2f}'.replace('.', ',')


def _player(cut):
    title, length, sub = CUTS[cut]
    again = '<button type="button" class="pc-again">Ver de novo</button>' if cut == 'hero' else ''
    return (
        f'<div class="pc-player pc-{cut}" data-scene="g-{cut}">'
        f'<div class="pc-cut"><b>{title}</b><span class="pc-dur">{length}</span><span class="pc-sub">{sub}</span></div>'
        f'<div class="pc-stage" role="img" aria-label="{ARIA[cut]}"><div class="pc-world" data-theme="dark"></div></div>'
        '<div class="pc-ctl">'
        f'<button type="button" class="pc-play" aria-label="Pausar">{PAUSE}</button>{again}'
        '<button type="button" class="pc-rate" aria-pressed="false" title="Câmera lenta">¼×</button>'
        f'<input type="range" class="pc-seek" min="0" max="1" step="0.01" value="0" aria-label="Posição: G, {title}">'
        '<span class="pc-time">0,00 s</span></div>'
        '<p class="pc-rm" hidden></p></div>'
    )


def _beats(cut, rows):
    return ''.join(f'<li><button type="button" class="pc-at" data-p="g-{cut}" data-t="{t:.2f}" aria-label="Ir para {_t(t)} s">'
                   f'{_t(t)}</button><span>{txt}</span></li>' for t, txt in rows)


def section():
    body = (
        '<section class="dec-q pc-v">'
        f'{_player("hero")}'
        f'<h4>Primeira vez <span class="pc-hint">clique num tempo para parar ali</span></h4>'
        f'<ol class="pc-beats">{_beats("hero", HERO)}</ol>'
        '<dl class="pc-dl">'
        f'<dt>Movimento</dt><dd>{TERMS}</dd>'
        f'<dt>O piscar</dt><dd>{BLINK}</dd>'
        f'<dt>Identidade</dt><dd>{IDENTITY}</dd>'
        '</dl>'
        f'<div class="pc-pair">{_player("boot")}{_player("load")}</div>'
        '<div class="pc-notes"><div>'
        f'<h4>Toda inicialização</h4><ol class="pc-beats">{_beats("boot", BOOT)}</ol>'
        f'<p class="pc-load pc-why">{BOOT_WHY}</p></div><div>'
        f'<h4>Carregando</h4><p class="pc-load">{LOAD}</p>'
        f'<h4>Movimento reduzido</h4><p class="pc-load">{REDUCED}</p></div></div>'
        '</section>'
    )
    return f'<div class="card dec" id="abertura-escolhida"><div class="fx" lang="pt-BR">{HEAD}{body}</div></div>'


# ====================================================================================================================
# Versão final (escolha do Gabriel, 2026-12-09): o movimento do corte curto "Toda inicialização", idêntico, mas o c
# termina vermelho, acende e pisca como na pílula gravando, sem parar. section() acima (herói da cadeia grande, corte
# curto antigo e seletor A/B) fica no arquivo como histórico e não é mais renderizada; design_atual.py chama final().
# ====================================================================================================================
FINAL = [
    (0.00, 'O Idle abre com o <b>c branco</b>.'),
    (0.00, 'Uma batida corre a fileira: cada tecla avança 2,5 px reais e volta, 45 ms depois da anterior.'),
    (0.23, 'O c recebe a batida: anda 4 px e afunda 2 px.'),
    (0.29, 'No fundo do press, branco → <b>vermelho</b>, sob blur de 0,7 px.'),
    (0.46, 'Com o press assentado, o c <b>acende</b>: <code>.kc.red.lit</code> em 120 ms.'),
    (0.58, 'Começa o <b>piscar da gravação</b>, sem parar: <code>kr-breathe</code>, 1,6 s por ciclo.'),
    (1.38, 'Primeiro vale do piscar; o pico volta aos 2,18 s.'),
]
FINAL_BLINK = ('O piscar é o da pílula gravando, com os valores da fonte: <code>.kc.red.lit</code> e '
               '<code>@keyframes kr-breathe</code> (<code>bundle.css</code>, linhas 179 a 183). O halo cresce na '
               'proporção da tecla.')
FINAL_WHY = 'O c piscando é o sinal de “gravando” (MARCA §2), usado aqui de propósito.'
FINAL_LOAD = ('Mesma batida, mais calma, a cada 1,4 s. O c fica vermelho liso e <b>nunca acende</b>, porque '
              'carregar não pode parecer gravar.')
FINAL_RM = 'Movimento reduzido: fileira parada e c vermelho aceso fixo, sem pulso, como na pílula.'
ARIA['final'] = ('Abertura: no cabeçalho do Idle, uma batida calma corre a fileira keyrec, tecla a tecla, sem tremer; o c afunda, '
                 'fica vermelho, acende e pisca sem parar como o botão de parar da pílula durante a gravação')
CUTS['final'] = ('Abertura', '0,86 s + piscar', 'toda inicialização · cabeçalho do Idle')

# --------------------------------------------------------------------------------------------------------------------
# Rodada de 2026-12-10, "mais lenta" (pedido do Gabriel: "os keycaps batem muito rápido um no outro. Eu quero que isso
# seja um pouco mais lento. Essa questão deles meio que darem uma tremida."). A tremida vinha do conjunto: stagger de
# 45 ms, ida de 50 ms, volta com bounce 0,15 e squash. A proposta dobra o stagger, dobra a ida (ease-out forte, chega
# com velocidade zero), volta com amortecimento crítico (bounce 0: nenhuma tecla passa do lugar) e tira o squash. As
# distâncias ficam (2,5 e 4 px reais, press de 2 px). Aprovada pelo Gabriel em 2026-12-10: virou a vigente (v27, spec
# 1.6.6). A cena final da página é mkSlow(); a comparação "Atual × Mais lenta" (_cmp_player, mkFinal) fica no arquivo,
# sem renderizar.
# --------------------------------------------------------------------------------------------------------------------
SLOW = [
    (0.00, 'O Idle abre com o <b>c branco</b>. A batida começa na <b>k</b>: ela avança 2,5 px reais em 100 ms '
           '(ease-out forte, chega sem velocidade) e volta em 420 ms, sem passar do lugar.'),
    (0.09, 'A <b>e</b> parte 90 ms depois; <b>y</b> aos 0,18 s, <b>r</b> aos 0,27 s, <b>e</b> aos 0,36 s. Uma tecla '
           'de cada vez, sem squash.'),
    (0.45, 'O <b>c</b> recebe a batida: anda 4 px e afunda 2 px em 100 ms; volta sem rebote (anda em 450 ms, o '
           'press em 360 ms).'),
    (0.55, 'No fundo do press, branco → <b>vermelho</b>, sob blur de 0,7 px (±30 ms).'),
    (0.74, 'Com o press quase de volta, o c <b>acende</b>: <code>.kc.red.lit</code> em 120 ms.'),
    (0.86, 'Começa o <b>piscar da gravação</b>, sem parar: <code>kr-breathe</code>, 1,6 s por ciclo.'),
    (1.66, 'Primeiro vale do piscar; o pico volta aos 2,46 s.'),
]
SLOW_VALUES = ('<b>Valores:</b> k e y r e partem a 0,00 / 0,09 / 0,18 / 0,27 / 0,36 s · cada tecla avança 2,5 px em '
               '100 ms, ease-out forte <code>cubic-bezier(.23,1,.32,1)</code>, e volta em spring de 0,42 s, bounce 0 · '
               'sem squash · c: batida aos 0,45 s, anda 4 px em 100 ms e volta em 0,45 s bounce 0, afunda 2 px em '
               '100 ms e volta em 0,36 s bounce 0 · troca aos 0,55 s · acende de 0,74 a 0,86 s · pisca a partir de '
               '0,86 s, <code>kr-breathe</code> de 1,6 s.')
CUTS['slow'] = ('Mais lenta (proposta)', '0,86 s + piscar', '')
ARIA['slow'] = ('Abertura mais lenta, a proposta: a batida passa de tecla em tecla com 90 ms entre elas, cada tecla '
                'avança e volta sem tremer; o c afunda, fica vermelho, acende e pisca')
CUTS['cur'] = ('Atual', '0,58 s + piscar', '')
ARIA['cur'] = ARIA['final']


def _final_player():
    title, length, sub = CUTS['final']
    return (
        '<div class="pc-player pc-hero pc-final" data-scene="g-final">'
        f'<div class="pc-cut"><b>{title}</b><span class="pc-dur">{length}</span><span class="pc-sub">{sub}</span></div>'
        f'<div class="pc-stage" role="img" aria-label="{ARIA["final"]}"><div class="pc-world" data-theme="dark"></div></div>'
        '<div class="pc-ctl">'
        f'<button type="button" class="pc-play" aria-label="Pausar">{PAUSE}</button>'
        '<button type="button" class="pc-again">Ver de novo</button>'
        '<button type="button" class="pc-rate" aria-pressed="false" title="Câmera lenta">¼×</button>'
        '<input type="range" class="pc-seek" min="0" max="1" step="0.01" value="0" aria-label="Posição: abertura">'
        '<span class="pc-time">0,00 s</span></div>'
        '<div class="pc-realrow"><div class="pc-real" role="img" aria-label="O mesmo movimento no tamanho real do '
        'cabeçalho do Idle"><div class="pc-world" data-theme="dark"></div></div>'
        '<span><b>Tamanho real</b> · cabeçalho do Idle, teclas de 20 px, no mesmo instante do palco grande</span></div>'
        '<p class="pc-rm" hidden></p></div>'
    )


def _cmp_row(key, cls):
    title, length, _ = CUTS[key]
    return (f'<div class="pc-cmphead"><span class="pc-tag {cls}">{title}</span><span class="pc-dur">{length}</span></div>'
            f'<div class="pc-stage pc-crop" role="img" aria-label="{ARIA[key]}"><div class="pc-world" data-theme="dark" data-sc="{key}"></div></div>')


def _cmp_player():
    reals = ''.join(
        f'<div class="pc-realcell"><div class="pc-real" role="img" aria-label="{CUTS[k][0]}, no tamanho real do cabeçalho do Idle">'
        f'<div class="pc-world" data-theme="dark" data-sc="{k}" data-real></div></div><span><b>{CUTS[k][0]}</b> · real</span></div>'
        for k in ('cur', 'slow'))
    return (
        '<div class="pc-cmp" data-scene="g-cmp">'
        '<div class="pc-cut"><b>Atual × mais lenta</b><span class="pc-sub">mesmo relógio nos quatro quadros · palco ampliado em cima, '
        'tamanho real embaixo</span></div>'
        f'{_cmp_row("cur", "")}{_cmp_row("slow", "new")}'
        '<div class="pc-ctl">'
        f'<button type="button" class="pc-play" aria-label="Pausar">{PAUSE}</button>'
        '<button type="button" class="pc-again">Ver de novo</button>'
        '<button type="button" class="pc-rate" aria-pressed="false" title="Câmera lenta">¼×</button>'
        '<input type="range" class="pc-seek" min="0" max="1" step="0.01" value="0" aria-label="Posição: abertura, atual e mais lenta">'
        '<span class="pc-time">0,00 s</span></div>'
        f'<div class="pc-realpair">{reals}</div>'
        '<p class="pc-rm" hidden></p></div>'
    )


def final():
    head = ('<header class="fx-head"><span class="kr-label">Abertura · decidida em 2026-12-09</span>'
            '<h2>Abertura</h2>'
            '<p>Decidida pelo Gabriel em 2026-12-09: a cada inicialização, no cabeçalho do Idle, uma batida corre a '
            'fileira do wordmark e o c termina vermelho, aceso e piscando como na gravação. Ela substitui o filme '
            '“Teclado aceso”, que fica como histórico. Fonte: <code>docs/design/motion/abertura/abertura-idle.html</code> '
            '(MARCA §6, DESIGN_SPEC 2.8 e 4.1).</p>'
            '<p class="pc-load pc-mean"><b>Atualizada em 2026-12-10 (v27):</b> o Gabriel aprovou a versão <b>mais '
            'lenta</b>, sem a tremida. Mesmo gesto e mesmas distâncias; a batida passa de tecla em tecla a cada 90 ms e '
            'nenhuma tecla passa do lugar na volta.</p>'
            '<label class="pc-sim"><input type="checkbox" id="pc-sim"> Simular movimento reduzido</label></header>')
    body = (
        '<section class="dec-q pc-v">'
        f'{_final_player()}'
        f'<h4>Linha do tempo <span class="pc-hint">clique num tempo para parar ali</span></h4>'
        f'<ol class="pc-beats">{_beats("final", SLOW)}</ol>'
        f'<p class="pc-load pc-src">{SLOW_VALUES}</p>'
        f'<p class="pc-load pc-src">{FINAL_BLINK}</p>'
        f'<p class="pc-load pc-mean">{FINAL_WHY}</p>'
        '<div class="pc-second">'
        f'{_player("load")}'
        f'<div><h4>Carregando · secundário</h4><p class="pc-load">{FINAL_LOAD}</p>'
        f'<h4>Movimento reduzido</h4><p class="pc-load">{FINAL_RM}</p></div></div>'
        '</section>'
    )
    return f'<div class="card dec" id="abertura-escolhida"><div class="fx" lang="pt-BR">{head}{body}</div></div>'


S = '#abertura-escolhida'
CSS = r'''
S .pc-mean{margin-top:10px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,#FF3B30 8%,transparent);box-shadow:inset 3px 0 0 #FF3B30}
S .pc-opts{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px 28px;margin-top:14px}
S .pc-fim{border:0;margin:0;padding:0;display:grid;gap:4px}
S .pc-fim legend{padding:0;margin-bottom:6px;font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--fx-ink2)}
S .pc-fim label,S .pc-sim{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:12.5px;line-height:18px}
S .pc-fim input,S .pc-sim input{accent-color:#2F6BFF;width:16px;height:16px;margin:0}
S .pc-v{margin-top:24px}
S .pc-player{min-width:0;display:flex;flex-direction:column}
S .pc-pair{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:32px;align-items:start}
S .pc-cut{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 8px;font-size:12.5px;line-height:18px}
S .pc-cut b{font-weight:600}
S .pc-cut .pc-dur{font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;color:var(--fx-ink2)}
S .pc-cut .pc-sub{flex-basis:100%;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S .pc-hero .pc-cut .pc-sub{flex-basis:auto;margin-left:auto}
S .pc-stage{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#151517;isolation:isolate;contain:paint}
S .pc-boot .pc-stage,S .pc-load .pc-stage{border-radius:10px}
S .pc-world{position:absolute;left:0;top:0;width:1280px;height:720px;transform-origin:0 0;color:#F2F2F4;font-family:Sora,sans-serif;background:transparent}
S .pc-world::after{content:"";position:absolute;inset:0;background:radial-gradient(95% 90% at 50% 50%,transparent 55%,rgba(0,0,0,.45));pointer-events:none;z-index:20}
S .pc-world>*{position:absolute;left:0;top:0}
S .pc-zoom{left:40px!important;top:32px!important;font:400 40px/48px "DM Mono",monospace;color:#8A8A92;letter-spacing:.02em;z-index:21}
S .pc-cap{will-change:transform,filter}
S .fx-head .pc-sim{margin-top:6px}
S .pc-realrow{display:flex;align-items:center;gap:14px;margin-top:12px;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S .pc-realrow b{font-weight:600;color:var(--fx-ink,inherit)}
S .pc-real{position:relative;flex:none;width:213.33px;height:120px;border-radius:8px;overflow:hidden;background:#151517;isolation:isolate;contain:paint}
S .pc-real .pc-world::after{display:none}
S .pc-load.pc-src{margin-top:14px;color:var(--fx-ink2);max-width:none}
S .pc-mean.pc-load{max-width:none;margin-top:12px}
S .pc-second{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:32px;align-items:start}
S .pc-second h4:first-child{margin-top:4px}
S .pc-face{position:absolute;inset:0;background-size:100% 100%;background-repeat:no-repeat}
S .pc-face.w{background-image:var(--kc-white);filter:drop-shadow(0 6px 7px rgba(0,0,0,.42))}
S .pc-face.r{background-image:var(--kc-red);opacity:0}
S .pc-cap span{position:absolute;left:0;right:0;top:0;bottom:22%;display:grid;place-items:center;font-family:Sora,sans-serif;font-weight:400;line-height:1;letter-spacing:.1em;text-transform:lowercase;color:#1c1c1f}
S .pc-ctl{display:flex;align-items:center;gap:8px;margin-top:8px}
S .pc-ctl button{display:inline-grid;place-items:center;font:500 13px/18px Sora,sans-serif;border:0;border-radius:8px;padding:8px 12px;min-height:36px;cursor:pointer;background:rgba(0,0,0,.08);color:inherit;transition:transform 120ms cubic-bezier(.23,1,.32,1)}
S .pc-ctl .pc-play{width:40px;padding:0}
S .pc-ctl .pc-play svg{width:16px;height:16px}
S .pc-ctl .pc-rate{font:400 12px/18px "DM Mono",monospace;padding:8px 9px}
S .pc-ctl .pc-rate[aria-pressed="true"]{background:#2F6BFF;color:#fff}
html.dk S .pc-ctl button:not([aria-pressed="true"]){background:rgba(255,255,255,.1)}
S .pc-ctl button:active{transform:scale(.97)}
S .pc-ctl button:focus-visible,S .pc-ctl input:focus-visible,S .pc-at:focus-visible,S .pc-sim input:focus-visible,S .pc-fim input:focus-visible{outline:2px solid #2F6BFF;outline-offset:2px}
S .pc-seek{flex:1;min-width:0;accent-color:#FF3B30}
S .pc-time{font:400 12px/16px "DM Mono",monospace;font-variant-numeric:tabular-nums;min-width:48px;text-align:right}
S .pc-rm{margin:6px 0 0;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S h4{font:500 10px/12px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;margin:24px 0 10px;color:var(--fx-ink2)}
S h4 .pc-hint{letter-spacing:0;text-transform:none;font-size:11px;margin-left:6px;opacity:.8}
S .pc-notes{display:grid;grid-template-columns:1fr 1fr;gap:16px 24px}
S .pc-beats{list-style:none;margin:0;padding:0;display:grid;gap:6px}
S .pc-beats li{display:grid;grid-template-columns:40px 1fr;gap:8px;font-size:12.5px;line-height:18px}
S .pc-load{margin:0;font-size:12.5px;line-height:18px;max-width:62ch}
S .pc-why{margin-top:12px;color:var(--fx-ink2)}
S .pc-at{justify-self:start;align-self:start;border:0;background:none;padding:0 4px;margin-left:-4px;border-radius:4px;color:inherit;font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;opacity:.62;cursor:pointer;text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 35%,transparent);text-underline-offset:3px}
S .pc-at:hover{opacity:1}
S .pc-dl{margin:24px 0 0;display:grid;grid-template-columns:104px 1fr;gap:10px 16px;font-size:12.5px;line-height:18px}
S .pc-dl dt{font:500 10px/18px Sora,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--fx-ink2)}
S .pc-dl dd{margin:0;max-width:78ch}
S code{font:400 11.5px/16px "DM Mono",monospace}
S .pc-cmp{display:flex;flex-direction:column;min-width:0}
S .pc-cmphead{display:flex;align-items:baseline;gap:8px;margin:10px 0 6px;font-size:12.5px;line-height:18px}
S .pc-cmphead .pc-dur{font:400 12px/18px "DM Mono",monospace;font-variant-numeric:tabular-nums;color:var(--fx-ink2)}
S .pc-tag{display:inline-block;padding:1px 8px;border-radius:999px;font-weight:600;font-size:11.5px;background:var(--surface-raised);box-shadow:0 0 0 .5px var(--fx-edge)}
S .pc-tag.new{background:#2F6BFF;color:#fff;box-shadow:none}
S .pc-stage.pc-crop{aspect-ratio:940/280}
S .pc-crop .pc-world::after{display:none}
S .pc-crop .pc-zoom{font-size:24px;line-height:28px}
S .pc-realpair{display:flex;gap:24px;margin-top:12px;flex-wrap:wrap}
S .pc-realcell{display:flex;align-items:center;gap:12px;font-size:12px;line-height:16px;color:var(--fx-ink2)}
S .pc-realcell b{font-weight:600;color:var(--fx-ink,inherit)}
@media (prefers-reduced-motion:reduce){S .pc-ctl button{transition:none}}
'''.replace('S ', S + ' ').replace('S{', S + '{')

# --------------------------------------------------------------------------------------------------------------------
# Três cenas. Cada uma é { dur, pre, build(world), render(t, reduzido, bruto) }; render é puro em t.
# --------------------------------------------------------------------------------------------------------------------
JS = r'''
(function(){
var host=document.getElementById('abertura-escolhida');if(!host)return;
var W=1280,NS='http://www.w3.org/2000/svg';
function clamp(x){return x<0?0:x>1?1:x}
function seg(t,a,b){return clamp((t-a)/(b-a))}
function lerp(a,b,k){return a+(b-a)*k}
function bez(x1,y1,x2,y2){return function(x){if(x<=0)return 0;if(x>=1)return 1;var t=x;
  for(var i=0;i<12;i++){var u=1-t,cx=3*x1*t*u*u+3*x2*t*t*u+t*t*t-x,d=3*x1*u*u+6*(x2-x1)*t*u+3*(1-x2)*t*t;if(Math.abs(cx)<1e-5||Math.abs(d)<1e-6)break;t=clamp(t-cx/d)}
  var v=1-t;return 3*y1*t*v*v+3*y2*t*t*v+t*t*t}}
/* ease-out forte (press) e o ease-in-out do CSS (o do kr-breathe) */
var OUT=bez(.23,1,.32,1),EIO=bez(.42,0,.58,1);
/* ease-out cúbico cortado no ponto a: começa no máximo e ainda tem (1−a)² da velocidade inicial quando bate */
function cub(a){var n=1-Math.pow(1-a,3);return function(u){u=clamp(u);return(1-Math.pow(1-u*a,3))/n}}
/* spring por duração e bounce (como o SwiftUI): amortecimento 1−bounce, ω = 2π/duração */
function spr(u,d,b){if(u<=0)return 0;var w=2*Math.PI/d,z=1-b;if(z>=1)return 1-(1+w*u)*Math.exp(-w*u);
  var wd=w*Math.sqrt(1-z*z);return 1-Math.exp(-z*w*u)*(Math.cos(wd*u)+z*w/wd*Math.sin(wd*u))}
/* empurrão: sai no máximo, chega a A em rise (ease-out cúbico inteiro) e volta em spring */
var C3=cub(1);
function push(u,rise,A,sd,sb){return u<=0?0:u<rise?A*C3(u/rise):A*(1-spr(u-rise,sd,sb))}
/* press: desce em ease-out forte, volta em spring */
function press(u,down,sd,sb){return u<=0?0:u<down?OUT(u/down):1-spr(u-down,sd,sb)}
function el(cls,parent,css){var d=document.createElement('div');d.className=cls;if(css)d.style.cssText=css;parent.appendChild(d);return d}
function op(e,v){e.style.opacity=clamp(v).toFixed(3)}
/* tecla: dois sprites (white embaixo, red por cima) e a legenda em Sora 400 */
function cap(w,ch,size,fs){
  var c=el('pc-cap',w,'width:'+size+'px;height:'+size+'px;margin:'+(-size/2)+'px 0 0 '+(-size/2)+'px');
  var fw=el('pc-face w',c),fr=el('pc-face r',c),s=document.createElement('span');s.textContent=ch;s.style.fontSize=fs+'px';c.appendChild(s);
  return {el:c,fw:fw,fr:fr,span:s,size:size};
}
function place(c,x,y,sx,sy){c.el.style.transform='translate('+x.toFixed(2)+'px,'+y.toFixed(2)+'px) scale('+(sx||1).toFixed(4)+','+(sy||1).toFixed(4)+')'}
/* recorte na face de contato: esconde o que estiver à esquerda de edge (x do mundo); sem meia opacidade */
function clipL(c,left,edge){var L=edge-left;c.el.style.clipPath=L>0?'inset(-40px -40px -40px '+L.toFixed(2)+'px)':'none'}
/* vermelho: troca de sprite num corte (r = 0 ou 1) e a legenda de #1c1c1f para #fff */
function redden(c,r){c.fr.style.opacity=r?'1':'0';c.fw.style.opacity=r?'0':'1';c.span.style.color=r?'#fff':'#1c1c1f'}
/* sombra da face branca: no press ela encolhe como na .kc pressionada (0 6px 7px → 0 1px 1px) */
function shade(c,P){c.fw.style.filter='brightness('+(1-.07*P).toFixed(3)+') drop-shadow(0 '+(c.size*(6-5*P)/128).toFixed(2)+'px '+(c.size*(7-6*P)/128).toFixed(2)+'px rgba(0,0,0,.42))'}
/* o [■] aceso da pílula: .kc.red.lit (L = quanto está aceso) e kr-breathe (e = 0 no aceso, 1 no vale, aos 50 %).
   Na pílula a tecla tem 30 px (.pill .kc.sm); os 3 e 7 px do vale crescem com a tecla, como o .24h e o .55h.
   P é o press (sombra que encolhe e brilho .93), só antes de acender. */
function lit(c,L,e,P){var h=c.size,f=function(x){return x.toFixed(3)};P=P||0;
  c.fr.style.filter='brightness('+f(lerp(1,lerp(1.35,1,e),L)*(1-.07*P))+') saturate('+f(lerp(1,lerp(1.4,1.1,e),L))+') '+
   'drop-shadow(0 '+f(h*(6-5*P)/128)+'px '+f(h*(7-6*P)/128)+'px rgba(0,0,0,'+f(.42*(1-L))+')) '+
   'drop-shadow(0 0 '+f(lerp(.24*h,3*h/30,e))+'px rgba(255,40,24,'+f(lerp(1,.7,e)*L)+')) '+
   'drop-shadow(0 0 '+f(lerp(.55*h,7*h/30,e))+'px rgba(255,40,24,'+f(lerp(.65,.3,e)*L)+'))'}
/* 1600 ms (duration.pulse), ease-in-out em cada metade, como a animação CSS de dois trechos */
var PER=1.6;
function breath(u){var ph=((u%PER)+PER)%PER/PER;return ph<.5?EIO(ph*2):1-EIO((ph-.5)*2)}
function zoom(w){return el('pc-zoom',w)}
/* desfoque de movimento só na horizontal: um feGaussianBlur por tecla */
function mblur(w,n){var s=document.createElementNS(NS,'svg');s.setAttribute('width','0');s.setAttribute('height','0');s.setAttribute('aria-hidden','true');
  var d=document.createElementNS(NS,'defs');s.appendChild(d);var out=[];
  for(var i=0;i<n;i++){var f=document.createElementNS(NS,'filter');f.setAttribute('id','pc-mb'+i);f.setAttribute('x','-20%');f.setAttribute('y','-10%');
    f.setAttribute('width','140%');f.setAttribute('height','120%');f.setAttribute('color-interpolation-filters','sRGB');
    var g=document.createElementNS(NS,'feGaussianBlur');g.setAttribute('stdDeviation','0 0');f.appendChild(g);d.appendChild(f);out.push(g)}
  w.appendChild(s);return out}

/* ======================= herói: a cadeia ======================= */
/* wordmark completo ×4: sm 32 → 128 px, vão 4 → 16, legenda 10 → 40 */
var K=128,GAP=16,PIT=K+GAP,RY=360,FS=40,R=14;
function slot(i){return W/2-(6*K+5*GAP)/2+K/2+PIT*i}
/* batidas: 130, 120, 110, 100 ms, a cadeia acelera. IMP[i] = quando a tecla i bate na i+1 */
var IMP=[.34,.47,.59,.70,.80];
var X0=-200,O=10,OC=18,KIN=cub(.5),CIN=cub(.45),CC=cub(.7),TC=.13;
var PD=.93,PB=1.00,PDN=.07;          /* press do c: começa, fundo (troca de sprite) */
var L0=1.30,L1=1.42,N3=3;
/* centro x da tecla i no instante t (antes de nascer: onde vai nascer) */
function gx(i,t){var s=slot(i),t0,t1;
  if(i===0){if(t<IMP[0])return lerp(X0,s+O,KIN(t/IMP[0]));return s+O*(1-spr(t-IMP[0],.34,.2))}
  t0=IMP[i-1];var from=slot(i-1)+O;
  if(i===5){if(t<t0+TC)return lerp(from,s+OC,CC(Math.max(0,t-t0)/TC));return s+OC*(1-spr(t-t0-TC,.42,.22))}
  t1=IMP[i];if(t<t1)return lerp(from,s+O,CIN(Math.max(0,t-t0)/(t1-t0)));return s+O*(1-spr(t-t1,.34,.2))}
var Gh={dur:2.3,pre:.25,free:true,seekMax:6.6,mode:'loop',
build:function(w){
  this.mb=mblur(w,6);
  this.caps='keyrec'.split('').map(function(ch,i){var c=cap(w,ch,K,FS);c.el.style.zIndex=10-i;c.el.style.transformOrigin=i<5?'100% 55%':'50% 70%';return c});
},
render:function(t,rd){
  var cs=this.caps,c=cs[5],i;
  if(rd){
    for(i=0;i<6;i++){place(cs[i],slot(i),RY);op(cs[i].el,1);cs[i].el.style.filter='none';cs[i].el.style.clipPath='none';cs[i].span.style.transform='none';shade(cs[i],0)}
    redden(c,1);lit(c,1,0);return}
  var xs=[];for(i=0;i<6;i++)xs.push(gx(i,t));
  for(i=0;i<6;i++){var C=cs[i],x=xs[i],sx=1,sy=1,ty=0,born=i===0||t>=IMP[i-1];
    /* nasce opaca, inteira atrás da que bate: nunca há meia opacidade */
    C.el.style.opacity=born?'1':'0';
    if(i>0&&born)clipL(C,x-K/2,xs[i-1]+K/2-R);else C.el.style.clipPath='none';
    if(i<5){var u=t-IMP[i];if(u>=0&&u<.06){var q=Math.sin(Math.PI*u/.06);sx=1-.04*q;sy=1+.015*q}shade(C,0)}
    var P=0;
    if(i===5){P=press(t-PD,PDN,.36,.25);ty=8*P;sx=sy=1-.03*P;shade(C,P)}
    place(C,x,RY+ty,sx,sy);
    var v=(x-gx(i,t-.008))/.008,b=born?Math.min(i===0?3:2.5,Math.abs(v)*.0012):0;
    this.mb[i].setAttribute('stdDeviation',b.toFixed(2)+' 0');
    var fl=b>.05?'url(#pc-mb'+i+')':'';
    if(i===5){
      /* troca no fundo do press: corte de sprite, escondido por um blur de até 2 px em 60 ms */
      redden(C,t>=PB?1:0);var br=2*Math.max(0,1-Math.abs(t-PB)/.03);if(br>.05)fl+=(fl?' ':'')+'blur('+br.toFixed(2)+'px)';
      /* follow-through: a legenda do c chega 30 ms depois da tecla */
      var lag=t>IMP[4]?Math.max(-8,Math.min(8,gx(5,t-.03)-x)):0;C.span.style.transform='translateX('+lag.toFixed(2)+'px)';
      var L=seg(t,L0,L1);if(this.mode==='tres')L*=1-seg(t,L1+N3*PER,L1+N3*PER+.14);
      lit(C,L,t>L1?breath(t-L1):0,P)}
    C.el.style.filter=fl||'none'}
}};

/* ======================= toda inicialização: a batida em px reais ======================= */
/* wordmark compacto do cabeçalho ×6: 20 → 120 px, vão 3 → 18, legenda 8 → 48. 1 px real = 6 px aqui. */
var BK=120,BG=18,BFS=48,BY=380,ZF=6;
function bslot(i){return W/2-(6*BK+5*BG)/2+BK/2+(BK+BG)*i}
function header(w,sc){sc.zel=zoom(w);sc.zf=ZF;return 'keyrec'.split('').map(function(ch,i){var c=cap(w,ch,BK,BFS);c.el.style.zIndex=10-i;c.el.style.transformOrigin=i<5?'100% 55%':'50% 70%';return c})}
var BL=.045,BC=5*BL,BPD=BC,BPB=BC+.06;
var Gb={dur:.55,pre:.45,
build:function(w){this.caps=header(w,this)},
render:function(t,rd,raw){var cs=this.caps,i;
  for(i=0;i<5;i++){var u=raw<0?-1:t-BL*i,dx=push(u,.05,15,.26,.15),q=u>=.04&&u<.09?Math.sin(Math.PI*(u-.04)/.05):0;
    place(cs[i],bslot(i)+dx,BY,1-.03*q,1+.01*q);shade(cs[i],0)}
  var c=cs[5],uc=raw<0?-1:t-BC,cx=push(uc,.06,24,.3,.2),P=raw<0?0:press(t-BPD,.06,.26,.2),r=raw>=0&&t>=BPB;
  place(c,bslot(5)+cx,BY+12*P,1-.03*P,1-.03*P);redden(c,r);shade(c,P);lit(c,0,0,P);
  var br=raw<0?0:4*Math.max(0,1-Math.abs(t-BPB)/.03);c.el.style.filter=br>.05?'blur('+br.toFixed(2)+'px)':'none';
}};

/* ======================= carregando: a batida em onda, sem acender ======================= */
var Gl={dur:1.4,loop:true,
build:function(w){this.caps=header(w,this);redden(this.caps[5],1);lit(this.caps[5],0,0)},
render:function(t,rd){var cs=this.caps,ph=t%1.4;
  for(var i=0;i<6;i++){var u=ph-.08*i;
    if(rd){place(cs[i],bslot(i),BY);op(cs[i].el,i<5?1-.35*(u>0&&u<.45?Math.sin(Math.PI*u/.45):0):1);continue}
    var dx=i<5?push(u,.09,12,.5,.1):push(u,.09,9,.5,.1),q=u>=.08&&u<.14?Math.sin(Math.PI*(u-.08)/.06):0;
    place(cs[i],bslot(i)+dx,BY,1-.015*q,1+.005*q);op(cs[i].el,1)}
}};

/* ======================= versão final: o corte curto, idêntico, e o c acende e pisca sem parar ======================= */
/* o movimento é o render do Gb, sem nenhuma mudança; só o fim muda: com o press assentado (0,46 s) o c acende em 120 ms
   (a transição de filter da .kc) e entra no kr-breathe de 1,6 s, como o [■] da pílula gravando */
var FL0=.46,FL1=.58;
function mkFinal(){return {dur:FL1,pre:.45,free:true,seekMax:3.8,
build:function(w){this.caps=header(w,this)},
render:function(t,rd,raw){var cs=this.caps,c=cs[5],i;
  if(rd){for(i=0;i<6;i++){place(cs[i],bslot(i),BY);shade(cs[i],0);cs[i].el.style.filter='none'}redden(c,1);lit(c,1,0);return}
  Gb.render.call(this,t,rd,raw);
  var P=raw<0?0:press(t-BPD,.06,.26,.2),L=raw<0?0:seg(t,FL0,FL1);
  lit(c,L,t>FL1?breath(t-FL1):0,P)}}}

/* ======================= mais lenta (proposta de 2026-12-10): a mesma batida, calma e sem tremer ======================= */
/* stagger 90 ms; ida de 100 ms em ease-out forte (chega com velocidade zero, então a volta parte do repouso); volta em
   spring de 0,42 s com bounce 0 (amortecimento crítico: 1 − (1 + ωu)·e^(−ωu), monotônica, nunca passa do lugar); sem
   squash. O c: batida aos 0,45 s (a sexta da fileira), anda 4 px (100 ms + 0,45 s, bounce 0) e afunda 2 px (press de
   100 ms em ease-out forte + 0,36 s, bounce 0); troca no fundo do press (0,55 s); acende de 0,74 a 0,86 s; pisca daí. */
var SL=.09,SRI=.10,SBK=.42,SC0=5*SL,SCR=.10,SCB=.45,SPN=.10,SPB=SC0+SPN,SPK=.36,SL0=.74,SL1=.86;
function pushO(u,rise,A,sd){return u<=0?0:u<rise?A*OUT(u/rise):A*(1-spr(u-rise,sd,0))}
/* deslocamentos em px reais: [k e y r e] avanço, c avanço, c press (para a tabela de conferência) */
function slowX(t){var a=[],i;for(i=0;i<5;i++)a.push(pushO(t-SL*i,SRI,2.5,SBK));a.push(pushO(t-SC0,SCR,4,SCB));a.push(2*press(t-SC0,SPN,SPK,0));return a}
function curX(t){var a=[],i;for(i=0;i<5;i++)a.push(push(t-BL*i,.05,2.5,.26,.15));a.push(push(t-BC,.06,4,.3,.2));a.push(2*press(t-BPD,.06,.26,.2));return a}
function mkSlow(){return {dur:SL1,pre:.45,free:true,seekMax:3.8,
build:function(w){this.caps=header(w,this)},
render:function(t,rd,raw){var cs=this.caps,c=cs[5],i;
  if(rd){for(i=0;i<6;i++){place(cs[i],bslot(i),BY);shade(cs[i],0);cs[i].el.style.filter='none'}redden(c,1);lit(c,1,0);return}
  for(i=0;i<5;i++){var u=raw<0?-1:t-SL*i;place(cs[i],bslot(i)+pushO(u,SRI,15,SBK),BY);shade(cs[i],0);cs[i].el.style.filter='none'}
  var uc=raw<0?-1:t-SC0,cx=pushO(uc,SCR,24,SCB),P=raw<0?0:press(t-SC0,SPN,SPK,0),r=raw>=0&&t>=SPB;
  place(c,bslot(5)+cx,BY+12*P,1-.03*P,1-.03*P);redden(c,r);shade(c,P);
  var br=raw<0?0:4*Math.max(0,1-Math.abs(t-SPB)/.03);c.el.style.filter=br>.05?'blur('+br.toFixed(2)+'px)':'none';
  var L=raw<0?0:seg(t,SL0,SL1);lit(c,L,t>SL1?breath(t-SL1):0,P)}}}

/* ======================= players ======================= */
var SC={'g-hero':Gh,'g-boot':Gb,'g-load':Gl,'g-final':mkSlow()},HOLD={boot:1.1};
var mq=matchMedia('(prefers-reduced-motion: reduce)'),sim=document.getElementById('pc-sim');
var PLAY='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/></svg>',
  PAUSE='<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/><rect x="9.4" y="3.2" width="2.6" height="9.6" rx=".8" fill="currentColor"/></svg>';
var players={};
function reduced(){return mq.matches||(sim&&sim.checked)}
host.querySelectorAll('.pc-player').forEach(function(root){
  var key=root.dataset.scene,sc=SC[key],cutn=key.split('-')[1],box=root.querySelector('.pc-stage'),world=root.querySelector('.pc-world'),
    seek=root.querySelector('.pc-seek'),lab=root.querySelector('.pc-time'),play=root.querySelector('.pc-play'),
    again=root.querySelector('.pc-again'),rate=root.querySelector('.pc-rate'),rm=root.querySelector('.pc-rm');
  sc.build(world);seek.max=sc.seekMax||sc.dur;
  /* tamanho real (teclas de 20 px): uma segunda cena igual, desenhada no mesmo instante do palco grande */
  var rw=root.querySelector('.pc-real .pc-world'),msc=null;
  if(rw){msc=mkSlow();msc.build(rw);msc.zel.style.display='none';rw.style.transform='scale('+(1/ZF)+')'}
  var p={t:0,on:true,seen:false,last:null,rate:1,sc:sc,loop:!!sc.loop};
  /* a etiqueta diz quanto o palco está ampliado em relação ao cabeçalho de verdade (teclas de 20 px) */
  function fit(){var k=box.clientWidth/W;world.style.transform='scale('+k+')';
    if(sc.zel)sc.zel.textContent='Idle · cabeçalho · '+(k*sc.zf).toFixed(1).replace('.',',')+'× o real'}
  new ResizeObserver(fit).observe(box);fit();
  p.draw=function(){var rd=reduced(),raw=p.t,k=p.loop?((p.t%sc.dur)+sc.dur)%sc.dur:sc.free?Math.max(0,p.t):Math.max(0,Math.min(p.t,sc.dur));
    sc.render(k,rd,raw);if(msc)msc.render(k,rd,raw);seek.value=Math.min(k,+seek.max).toFixed(2);lab.textContent=k.toFixed(2).replace('.',',')+' s'};
  function setOn(v){p.on=v;play.innerHTML=v?PAUSE:PLAY;play.setAttribute('aria-label',v?'Pausar':'Tocar');p.last=null;if(v&&!p.loop&&!(sc.free&&reduced()))rm.hidden=true}
  p.setOn=setOn;
  play.addEventListener('click',function(){if(!p.on&&!p.loop&&!sc.free&&p.t>=sc.dur)p.t=-(sc.pre||0);setOn(!p.on)});
  if(again)again.addEventListener('click',function(){p.t=reduced()?0:-(sc.pre||0);setOn(true);p.draw()});
  rate.addEventListener('click',function(){p.rate=p.rate===1?.25:1;rate.setAttribute('aria-pressed',p.rate<1?'true':'false')});
  seek.addEventListener('input',function(){p.t=parseFloat(seek.value);setOn(false);p.draw()});
  new IntersectionObserver(function(en){p.seen=en[0].isIntersecting}).observe(box);
  p.step=function(ts){if(p.on&&p.seen&&!document.hidden){if(p.last!==null){p.t+=(ts-p.last)/1000*p.rate;
      if(!p.loop&&!sc.free&&p.t>sc.dur+HOLD[cutn])p.t=-(sc.pre||0)}p.last=ts;p.draw()}else p.last=null};
  p.reset=function(){var rd=reduced();
    if(rd&&sc.free){p.t=0;setOn(false);rm.textContent='Movimento reduzido: fileira parada e c aceso, sem pulso, como o [■] da pílula.';rm.hidden=false}
    else if(rd&&!p.loop){p.t=sc.dur;setOn(false);rm.textContent='Movimento reduzido: quadro final parado. Toque ▶ para ver a animação.';rm.hidden=false}
    else if(rd&&p.loop){p.t=0;setOn(true);rm.textContent='Movimento reduzido: as teclas não andam; só a opacidade das brancas desce em onda.';rm.hidden=false}
    else{p.t=-(sc.pre||0);setOn(true);rm.hidden=true}
    p.draw()};
  p.reset();players[key]=p;
});
/* comparação: atual e mais lenta, palco recortado na fileira e tamanho real, quatro cenas num relógio só */
host.querySelectorAll('.pc-cmp').forEach(function(root){
  var key=root.dataset.scene,MK={cur:mkFinal,slow:mkSlow},CW=940,CX=(W-CW)/2,CY=250,
    seek=root.querySelector('.pc-seek'),lab=root.querySelector('.pc-time'),play=root.querySelector('.pc-play'),
    again=root.querySelector('.pc-again'),rate=root.querySelector('.pc-rate'),rm=root.querySelector('.pc-rm');
  var scs=[].map.call(root.querySelectorAll('.pc-world'),function(w){var s=MK[w.dataset.sc]();s.build(w);s.w=w;s.real=w.hasAttribute('data-real');
    if(s.real){s.zel.style.display='none';w.style.transform='scale('+(1/ZF)+')'}
    else{s.box=w.parentNode;s.zel.style.setProperty('left',(CX+14)+'px','important');s.zel.style.setProperty('top',(CY+8)+'px','important')}return s});
  seek.max=3.8;
  function fit(){scs.forEach(function(s){if(s.real)return;var k=s.box.clientWidth/CW;
    s.w.style.transform='scale('+k+') translate('+(-CX)+'px,'+(-CY)+'px)';s.zel.textContent=(k*ZF).toFixed(1).replace('.',',')+'× o real'})}
  scs.forEach(function(s){if(!s.real)new ResizeObserver(fit).observe(s.box)});fit();
  var p={t:0,on:true,seen:false,last:null,rate:1,loop:false};
  p.draw=function(){var rd=reduced(),raw=p.t,k=Math.max(0,p.t);scs.forEach(function(s){s.render(k,rd,raw)});
    seek.value=Math.min(k,3.8).toFixed(2);lab.textContent=k.toFixed(2).replace('.',',')+' s'};
  function setOn(v){p.on=v;play.innerHTML=v?PAUSE:PLAY;play.setAttribute('aria-label',v?'Pausar':'Tocar');p.last=null}
  p.setOn=setOn;
  play.addEventListener('click',function(){setOn(!p.on)});
  again.addEventListener('click',function(){p.t=reduced()?0:-.45;setOn(true);p.draw()});
  rate.addEventListener('click',function(){p.rate=p.rate===1?.25:1;rate.setAttribute('aria-pressed',p.rate<1?'true':'false')});
  seek.addEventListener('input',function(){p.t=parseFloat(seek.value);setOn(false);p.draw()});
  new IntersectionObserver(function(en){p.seen=en.some(function(e){return e.isIntersecting})}).observe(root);
  p.step=function(ts){if(p.on&&p.seen&&!document.hidden){if(p.last!==null)p.t+=(ts-p.last)/1000*p.rate;p.last=ts;p.draw()}else p.last=null};
  p.reset=function(){if(reduced()){p.t=0;setOn(false);rm.textContent='Movimento reduzido: nas duas, fileira parada e c aceso, sem pulso, como o [■] da pílula.';rm.hidden=false}
    else{p.t=-.45;setOn(true);rm.hidden=true}p.draw()};
  p.reset();players[key]=p;
});
host.querySelectorAll('.pc-at').forEach(function(b){b.addEventListener('click',function(){var p=players[b.dataset.p];if(!p)return;
  p.t=parseFloat(b.dataset.t)+.001;p.setOn(false);p.draw()})});
host.querySelectorAll('input[name="pc-fim"]').forEach(function(r){r.addEventListener('change',function(){if(r.checked&&players['g-hero']){Gh.mode=r.value;players['g-hero'].draw()}})});
if(sim)sim.addEventListener('change',function(){Object.keys(players).forEach(function(k){players[k].reset()})});
mq.addEventListener&&mq.addEventListener('change',function(){Object.keys(players).forEach(function(k){players[k].reset()})});
function tick(ts){for(var k in players)players[k].step(ts);requestAnimationFrame(tick)}
requestAnimationFrame(tick);
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){for(var k in players)players[k].draw()});
/* ganchos para conferência (Chrome headless): pausa um player num instante; troca o fim do herói; posições do herói */
host.pcSeek=function(key,t){var p=players[key];p.t=t;p.setOn(false);p.draw()};
host.pcMode=function(m){Gh.mode=m;if(players['g-hero'])players['g-hero'].draw()};
host.pcSlowX=slowX;host.pcCurX=curX;
host.pcX=function(t){var a=[];for(var i=0;i<6;i++)a.push(gx(i,t));return a};
})();
'''


def script():
    return '<script>' + JS + '</script>'
