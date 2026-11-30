"""Tira um snapshot versionado de todo o material de design do KEYREC em docs/design/versoes/vN/.

A fonte de verdade é sempre docs/design/ (MARCA.md). Cada versão guarda uma cópia completa e
independente de conta ou ferramenta:

  vN/
    MARCA.md, DESIGN_SPEC.md, tokens.json          decisões, spec e tokens
    design-system/                                 project/ inteiro (README, componentes, bundle.css, assets)
    site/index.html                                o design system navegável offline (todos os cartões, claro/escuro)
    telas/                                         capturas PNG das telas (Jornada e Fluxos), claro e escuro
    prototipo/index.html                           protótipo HTML
    figma-plugin/                                  plugin KEYREC Sync (gera o Figma a partir desta versão)
    keycaps/                                       sprites das teclas usados pela marca
    motion/                                        filmes (abertura), módulos exportados
    MANIFEST.sha256                                hash de cada arquivo

Também atualiza versoes/CHANGELOG.md e versoes/ATUAL.md (aponta a versão vigente).

uso: python versionar.py <N> "<nota do que mudou>"      ex.: python versionar.py 18 "Marca fechada e seção Jornada"
"""
import datetime
import hashlib
import html
import json
import pathlib
import re
import shutil
import sys

D = pathlib.Path(__file__).resolve().parent            # docs/design
DS = D / 'design-system'
VERS = D / 'versoes'
sys.path.insert(0, str(DS / 'gerador-fluxos'))
import render  # noqa: E402  (tokens_css: o mesmo CSS que a página do design system compila)


def copy(src, dst):
    if not src.exists():
        print(f'  (ausente) {src.relative_to(D)}')
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.is_dir():
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns('__pycache__', '_edge-profile', '*.probe.html'))
    else:
        shutil.copy2(src, dst)


def card_attrs(text):
    m = re.match(r'\s*<!--\s*@dsCard\b([^\r\n]*?)-->', text)
    if not m:
        return {}
    return {k: v1 or v2 for k, v1, v2 in re.findall(r'([A-Za-z]+)=(?:"([^"]*)"|([^\s"]+))', m.group(1))}


def build_site(dst):
    """Um site estático: cada cartão vira uma página que carrega tokens.css e bundle.css;
    index.html lista os grupos e mostra os cartões em iframes, com troca de tema."""
    site = dst / 'site'
    (site / 'cards').mkdir(parents=True)
    (site / 'tokens.css').write_text(render.tokens_css(), encoding='utf-8')
    shutil.copy2(DS / 'project' / 'components' / 'bundle.css', site / 'bundle.css')
    groups = {}
    for p in sorted((DS / 'project' / 'components').glob('*/preview.html')):
        name = p.parent.name
        body = p.read_text(encoding='utf-8')
        a = card_attrs(body)
        groups.setdefault(a.get('group', 'Geral'), []).append((name, a))
        page = ('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
                '<link rel="preconnect" href="https://fonts.googleapis.com">'
                '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;500;600&family=DM+Mono:wght@300;400;500&display=swap">'
                '<link rel="stylesheet" href="../tokens.css"><link rel="stylesheet" href="../bundle.css">'
                '<style>html,body{margin:0;background:var(--surface-canvas,transparent)}</style>'
                '<script>const t=new URLSearchParams(location.search).get("theme")||"light";'
                'document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t</script>'
                f'</head><body>{body}</body></html>')
        (site / 'cards' / f'{name}.html').write_text(page, encoding='utf-8')
    order = ['Jornada', 'Fluxos', 'Screens']
    keys = sorted(groups, key=lambda g: (order.index(g) if g in order else 99, g))
    nav, sections = '', ''
    for g in keys:
        gid = re.sub(r'\W+', '-', g.lower())
        nav += f'<a href="#{gid}">{html.escape(g)} <small>{len(groups[g])}</small></a>'
        items = ''
        for name, a in groups[g]:
            w, h = a.get('width', '760'), a.get('height', '400')
            sub = html.escape(a.get('subtitle', ''))
            items += (f'<figure><figcaption><b>{name}</b> {sub}</figcaption>'
                      f'<iframe loading="lazy" data-src="cards/{name}.html" width="{w}" height="{h}" title="{name}"></iframe></figure>')
        sections += f'<section id="{gid}"><h2>{html.escape(g)}</h2>{items}</section>'
    ver = dst.name
    index = f'''<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>KEYREC design system {ver}</title>
<style>
:root{{--bg:#ECEBE8;--ink:#1C1C1E;--mute:#5A5A60;--line:rgba(0,0,0,.12)}}
:root[data-theme="dark"]{{--bg:#151517;--ink:#F2F2F4;--mute:#A0A0A8;--line:rgba(255,255,255,.14)}}
body{{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,sans-serif}}
header{{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:12px 16px;background:var(--bg);border-bottom:1px solid var(--line)}}
header h1{{font-size:16px;margin:0 12px 0 0}} nav{{display:flex;flex-wrap:wrap;gap:8px}}
nav a{{color:var(--ink);text-decoration:none;padding:2px 10px;border:1px solid var(--line);border-radius:999px}} nav small{{color:var(--mute)}}
button{{margin-left:auto;font:inherit;color:var(--ink);background:none;border:1px solid var(--line);border-radius:8px;padding:4px 10px;cursor:pointer}}
main{{padding:8px 16px 48px}} h2{{margin:32px 0 8px}}
figure{{margin:0 0 24px;max-width:100%;overflow-x:auto}} figcaption{{color:var(--mute);margin-bottom:6px}} figcaption b{{color:var(--ink)}}
iframe{{display:block;border:1px solid var(--line);border-radius:12px;background:transparent;max-width:none}}
</style></head><body>
<header><h1>KEYREC · design system {ver}</h1><nav>{nav}</nav><button id="t" type="button">Tema: claro</button></header>
<main>{sections}</main>
<script>
let theme='light';
function apply(){{document.documentElement.dataset.theme=theme;document.getElementById('t').textContent='Tema: '+(theme==='dark'?'escuro':'claro');
 document.querySelectorAll('iframe').forEach(f=>{{f.src=f.dataset.src+'?theme='+theme}})}}
document.getElementById('t').onclick=()=>{{theme=theme==='dark'?'light':'dark';apply()}};apply();
</script></body></html>'''
    (site / 'index.html').write_text(index, encoding='utf-8')
    return sum(len(v) for v in groups.values())


def manifest(dst):
    lines = []
    for f in sorted(dst.rglob('*')):
        if f.is_file() and f.name != 'MANIFEST.sha256':
            lines.append(f'{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.relative_to(dst).as_posix()}')
    (dst / 'MANIFEST.sha256').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return len(lines)


def main(argv):
    if len(argv) < 2 or not argv[0].isdigit():
        raise SystemExit(__doc__)
    n, note = int(argv[0]), argv[1]
    today = datetime.date.today().isoformat()
    dst = VERS / f'v{n}'
    if dst.exists():
        raise SystemExit(f'{dst} já existe: versões são imutáveis, use o próximo número.')
    print(f'snapshot v{n} -> {dst}')
    for f in ('MARCA.md', 'DESIGN_SPEC.md', 'tokens.json'):
        copy(D / f, dst / f)
    copy(DS / 'project', dst / 'design-system' / 'project')
    copy(DS / 'README.md', dst / 'design-system' / 'README.md')
    copy(D / 'prototype' / 'index.html', dst / 'prototipo' / 'index.html')
    copy(D / 'motion', dst / 'motion')
    for f in ('manifest.json', 'code.js', 'ui.html', 'README.md'):
        copy(D / 'figma-plugin' / f, dst / 'figma-plugin' / f)
    for f in sorted((D / 'keycaps').glob('*.webp')):
        copy(f, dst / 'keycaps' / f.name)
    shots = 0
    for folder in ('out-jornada', 'out', 'out-marca'):
        for f in sorted((DS / folder).glob('*.png')):
            copy(f, dst / 'telas' / f.name)
            shots += 1
    cards = build_site(dst)
    files = manifest(dst)
    size = sum(f.stat().st_size for f in dst.rglob('*') if f.is_file())
    print(f'  {cards} cartões no site, {shots} capturas, {files} arquivos, {size / 1e6:.1f} MB')

    VERS.mkdir(exist_ok=True)
    cl = VERS / 'CHANGELOG.md'
    old = cl.read_text(encoding='utf-8') if cl.exists() else '# Changelog do design do KEYREC\n\nA versão mais nova fica no topo. Versões são imutáveis.\n'
    head, _, rest = old.partition('\n## ')
    entry = f'\n## v{n} · {today}\n\n{note}\n\nPasta: `versoes/v{n}/` · site offline: `versoes/v{n}/site/index.html`\n'
    cl.write_text(head.rstrip() + '\n' + entry + ('\n## ' + rest if rest else ''), encoding='utf-8', newline='\n')
    (VERS / 'ATUAL.md').write_text(
        f'# Versão atual do design: v{n}\n\nData: {today}. {note}\n\n'
        '- Fonte de verdade (sempre a mais nova): `docs/design/` (`MARCA.md`, `DESIGN_SPEC.md`, `tokens.json`, `design-system/project/`).\n'
        f'- Snapshot congelado desta versão: `docs/design/versoes/v{n}/`.\n'
        f'- Design system offline: `docs/design/versoes/v{n}/site/index.html` (abrir no navegador).\n'
        f'- Telas em PNG: `docs/design/versoes/v{n}/telas/`.\n'
        '- Cópias externas (podem estar atrás desta versão): artefato do design system e Figma; os links ficam em `CLAUDE.md`.\n\n'
        'Histórico: `CHANGELOG.md`.\n', encoding='utf-8', newline='\n')
    print('  CHANGELOG.md e ATUAL.md atualizados')


if __name__ == '__main__':
    main(sys.argv[1:])
