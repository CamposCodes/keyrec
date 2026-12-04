"""Generate components/Fluxo*/{preview.html,README.md}, measure each in headless Edge (light and dark),
write the measured height into the @dsCard marker, and screenshot them.

usage: build.py [Name ...]   (no args = all cards)
"""
import json
import pathlib
import re
import sys

import render
from flows import (flow_abrir, flow_configurar, flow_erros, flow_fontes, flow_gravar, flow_opcoes,
                   flow_primeira_vez, flow_transcrever)
from kit import card
from mapa import flow_mapa

ROOT = pathlib.Path(__file__).resolve().parent.parent
PROJ = ROOT / 'project' / 'components'
OUT = ROOT / 'out'

CARDS = {
    'Fluxo0Mapa': (flow_mapa, 'Mapa geral: como as telas se ligam',
                   'Mapa geral dos sete processos do KEYREC, com miniaturas das telas reais ligadas por setas.\n\n'
                   'Comece por aqui; cada processo tem o seu cartão (Fluxo1Abrir a Fluxo7Erros; a configuração tem duas partes) com o passo a passo em tamanho real.'),
    'Fluxo1Abrir': (flow_abrir, 'Abrir o app: onde clicar e o que aparece',
                    'Como abrir o KEYREC pela bandeja ou atalho, qual tela vem primeiro e os pontos de clique do 01 Idle.\n\n'
                    'Cobre também esconder e mostrar o pop-up.'),
    'Fluxo2PrimeiraVez': (flow_primeira_vez, 'Primeira execução e permissões',
                          'Primeira execução no macOS: liberar Screen Recording e Microphone, reabrir e continuar.\n\n'
                          'No Windows e Linux a spec pula para a escolha do modelo, que ainda não foi desenhada.'),
    'Fluxo3Configurar': (flow_configurar, 'Configurar, parte 1: abrir, modelo e idioma',
                         'Configuração, parte 1 de 2: como abrir 08 Settings, escolher e baixar o modelo e o idioma.\n\n'
                         'A parte 2 (Fluxo3Opcoes) cobre atalhos, pasta e formato de saída, opções gerais e o Back.'),
    'Fluxo3Opcoes': (flow_opcoes, 'Configurar, parte 2: atalhos, saída e geral',
                     'Configuração, parte 2 de 2: trocar atalhos, pasta e formato de saída, opções gerais e concluir com Back.\n\n'
                     'Não há botão Salvar: cada escolha vale na hora e Back volta para a tela de origem.'),
    'Fluxo4Fontes': (flow_fontes, 'Escolher tela, janela, região e áudio',
                     'Como escolher o que gravar (tela, janela ou região) e as fontes de áudio, a partir do 01 Idle.\n\n'
                     'REC grava direto o que está no resumo do Idle.'),
    'Fluxo5Gravar': (flow_gravar, 'Gravar: iniciar, pausar, marcar e parar',
                     'O processo de gravação: abrir o pop-up, clicar em REC, contagem, pílula, pausa, marcador, mudo, descartar e parar.\n\n'
                     'Atalhos globais e o menu do ícone aparecem como caminhos alternativos.'),
    'Fluxo6Transcrever': (flow_transcrever, 'Transcrever, exportar e nova gravação',
                          'Depois de parar: salvar o vídeo, extrair o áudio, transcrever e o que fazer na tela 07 Concluído.\n\n'
                          'Buscar, exportar, copiar, abrir o vídeo ou a pasta e começar uma nova gravação.'),
    'Fluxo7Erros': (flow_erros, 'Erros e exceções',
                    'Erros e exceções: o que está desenhado vira tela; o restante está listado como não desenhado.\n\n'
                    'A lista traz o comportamento previsto nos planos de captura, transcrição e interface.'),
}


def attrs(subtitle, height):
    assert '--' not in subtitle
    return f'group="Fluxos" width=700 height={height} page subtitle="{subtitle}"'


def measure(name, html, theme):
    OUT.mkdir(parents=True, exist_ok=True)
    src = OUT / f'{name}-{theme}.probe.html'
    src.write_text(render.page(theme, html, probe=True), encoding='utf-8')
    dom = render.edge(['--window-size=726,993', '--dump-dom', src.as_uri()], OUT / f'_edge-profile-{__import__("os").getpid()}').stdout.decode('utf-8', 'replace')
    m = re.search(r'<pre id="probe-out"[^>]*>(.*?)</pre>', dom, re.S)
    if not m:
        raise SystemExit(f'{name} {theme}: probe did not run')
    txt = m.group(1).replace('&quot;', '"').replace('&gt;', '>').replace('&lt;', '<').replace('&amp;', '&')
    return json.loads(txt)


def shoot(name, html, theme, height):
    src = OUT / f'{name}-{theme}.html'
    src.write_text(render.page(theme, html), encoding='utf-8')
    png = OUT / f'{name}-{theme}.png'
    render.edge([f'--window-size=700,{height}', f'--screenshot={png}', src.as_uri()], OUT / f'_edge-profile-{__import__("os").getpid()}')
    return png


def main(names):
    for name in names or CARDS:
        fn, subtitle, readme = CARDS[name]
        body, css = fn()
        draft = card(attrs(subtitle, 1200), body, css)
        data = {t: measure(name, draft, t) for t in ('light', 'dark')}
        height = max(d['h'] for d in data.values())
        html = card(attrs(subtitle, height), body, css)
        d = PROJ / name
        d.mkdir(parents=True, exist_ok=True)
        (d / 'preview.html').write_text(html, encoding='utf-8', newline='\n')
        (d / 'README.md').write_text(readme + '\n', encoding='utf-8', newline='\n')
        size = (d / 'preview.html').stat().st_size
        print(f'{name}: height {height} (light {data["light"]["h"]}, dark {data["dark"]["h"]}), {size} bytes'
              + ('  !! over 4000' if height > 4000 else '') + ('  !! over 256 KB' if size > 256 * 1024 else ''))
        for t, dd in data.items():
            for s in dd['issues'][:20]:
                print(f'   [{t}] {s}')
        for t in ('light', 'dark'):
            shoot(name, html, t, height)


if __name__ == '__main__':
    main(sys.argv[1:])
