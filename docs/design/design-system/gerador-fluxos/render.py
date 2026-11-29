"""Render design-system previews the way the Design System page does, in light and dark.

Builds a tokens.css like the page compiles it (color/shadow per theme, other families on :root,
--font-<key>, and one .<style> class per type style), injects it plus bundle.css into <head>, puts the
preview.html inside <body>, sets <html data-theme>, then screenshots the full height with headless Edge.

usage: render.py <out_dir> <preview.html> [<preview.html> ...] [--width N] [--probe]
"""
import json
import pathlib
import re
import subprocess
import sys

EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
HERE = pathlib.Path(__file__).resolve().parent
REF = HERE.parent / 'project'

TOK = json.loads((REF / 'tokens.json').read_text(encoding='utf-8'))
CSS = (REF / 'components' / 'bundle.css').read_text(encoding='utf-8')


def tokens_css():
    themes = [t['id'] for t in TOK['color']['themes']]
    first = themes[0]

    def val(v, th):
        return v.get(th, v[first]) if isinstance(v, dict) else v

    blocks = []
    for th in themes:
        sel = f':root, [data-theme="{th}"]' if th == first else f'[data-theme="{th}"]'
        decl = ''.join(f"--{x['name']}:{val(x['value'], th)};"
                       for fam in ('color', 'shadow') for x in TOK[fam]['tokens'])
        blocks.append(f'{sel}{{{decl}}}')
    other = ''.join(f"--{x['name']}:{x['value']};"
                    for fam in ('spacing', 'radius', 'duration', 'easing') for x in TOK[fam]['tokens'])
    other += ''.join(f'--font-{k}:{v};' for k, v in TOK['type']['families'].items())
    blocks.append(f':root{{{other}}}')
    for g in TOK['type']['groups']:
        for s in g['styles']:
            blocks.append(
                f".{s['name']}{{font-family:var(--font-{s.get('family', g['family'])});font-size:{s['fontSize']};"
                f"line-height:{s['lineHeight']};font-weight:{s['fontWeight']};letter-spacing:{s.get('letterSpacing', '0')}}}")
    return '\n'.join(blocks)


PROBE = r'''<script>
addEventListener('load',()=>setTimeout(()=>{document.fonts.ready.then(()=>{
  const de=document.documentElement,b=document.body;
  const out={iw:de.clientWidth,h:Math.ceil(Math.max(b.getBoundingClientRect().bottom, b.scrollHeight)),w:de.scrollWidth,issues:[]};
  // measure overflow with the annotation rings and badges hidden (they are meant to stick out)
  const hide=document.createElement('style');hide.textContent='.fx-badge,.fx-hit::after{display:none!important}';
  document.head.appendChild(hide);
  // clipped or overflowing boxes
  for(const e of document.querySelectorAll('body *')){
    if(e.closest('svg,.sr-only,script,style,.fx-clip-ok'))continue;
    const cs=getComputedStyle(e);
    if(cs.display==='none'||cs.visibility==='hidden')continue;
    if(e.matches('.progress,.progress *,.meter,.meter *,.kc,.kc>span,.toast,.pill .meter,.fx-lg-mark'))continue;
    if(e.clientWidth>0&&e.scrollWidth>e.clientWidth+1&&cs.overflowX!=='auto'&&cs.textOverflow!=='ellipsis')
      out.issues.push('overflow-x '+e.tagName+'.'+e.className+' '+e.scrollWidth+'>'+e.clientWidth+' "'+e.textContent.trim().slice(0,40)+'"');
    if(e.clientHeight>0&&e.scrollHeight>e.clientHeight+1&&cs.overflowY==='hidden')
      out.issues.push('clip-y '+e.tagName+'.'+e.className+' '+e.scrollHeight+'>'+e.clientHeight);
    const r=e.getBoundingClientRect();
    if(r.width>0&&(r.right>de.clientWidth+1||r.left<-1))out.issues.push('outside page '+e.tagName+'.'+e.className+' '+Math.round(r.left)+'..'+Math.round(r.right));
    const box=e.parentElement&&e.parentElement.closest('.popup,.pill,.menu,.toast,.fx-box');
    if(box){const br=box.getBoundingClientRect();
      if(r.width>0&&(r.right>br.right+1||r.bottom>br.bottom+1)&&!e.closest('.fx-badge,.fx-mark'))
        out.issues.push('escapes '+box.className.split(' ')[0]+': '+e.tagName+'.'+e.className+' "'+e.textContent.trim().slice(0,30)+'"');}
  }
  hide.remove();
  // annotation badges that cover text or other badges
  const badges=[...document.querySelectorAll('.fx-badge')];
  for(let i=0;i<badges.length;i++){const a=badges[i].getBoundingClientRect();
    for(let j=i+1;j<badges.length;j++){const c=badges[j].getBoundingClientRect();
      if(a.left<c.right&&c.left<a.right&&a.top<c.bottom&&c.top<a.bottom)out.issues.push('badge overlap '+badges[i].textContent+' / '+badges[j].textContent);}}
  // map labels and chips must not cover each other or a thumbnail
  const hitbox=(a,c)=>a.left<c.right-1&&c.left<a.right-1&&a.top<c.bottom-1&&c.top<a.bottom-1;
  const tags=[...document.querySelectorAll('.fx-el,.fx-abs')],nodes=[...document.querySelectorAll('.fx-node')];
  tags.forEach((t,i)=>{const a=t.getBoundingClientRect();
    tags.slice(i+1).forEach(u=>{if(hitbox(a,u.getBoundingClientRect()))out.issues.push('map label overlap: '+t.textContent+' / '+u.textContent);});
    nodes.forEach(n=>{if(hitbox(a,n.getBoundingClientRect()))out.issues.push('map label on node: '+t.textContent+' / '+n.firstChild.textContent);});});
  // two screens/blocks of a step must not overlap
  for(const col of document.querySelectorAll('.fx-ui')){const kids=[...col.children];
    for(let i=1;i<kids.length;i++){const p=kids[i-1].getBoundingClientRect(),q=kids[i].getBoundingClientRect();
      if(q.top<p.bottom-1)out.issues.push('stack overlap in '+(col.getAttribute('aria-label')||''));}}
  const pre=document.createElement('pre');pre.id='probe-out';pre.textContent=JSON.stringify(out);pre.style.display='none';b.appendChild(pre);
})},900));
</script>'''


def page(theme, html, probe=False, width=None):
    head = (f'<meta charset="utf-8"><style>html{{overflow:hidden}}</style><style>{tokens_css()}</style><style>{CSS}</style>')
    wrap = f'<style>body{{width:{width}px}}</style>' if width else ''
    return (f'<!doctype html><html data-theme="{theme}" data-mode="{theme}" style="color-scheme:{theme}">'
            f'<head>{head}</head><body>{wrap}{html}{PROBE if probe else ""}</body></html>')


def edge(args, profile):
    base = [EDGE, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
            f'--user-data-dir={profile}', '--virtual-time-budget=15000']
    return subprocess.run(base + args, capture_output=True, timeout=180)


def main(argv):
    width = 760
    probe_only = False
    files = []
    out_dir = pathlib.Path(argv[0]).resolve()
    i = 1
    while i < len(argv):
        a = argv[i]
        if a == '--width':
            width = int(argv[i + 1]); i += 2; continue
        if a == '--probe':
            probe_only = True; i += 1; continue
        files.append(pathlib.Path(a).resolve()); i += 1
    out_dir.mkdir(parents=True, exist_ok=True)
    profile = out_dir / '_edge-profile'
    for f in files:
        name = f.parent.name if f.name == 'preview.html' else f.stem
        html = f.read_text(encoding='utf-8')
        m = re.match(r'\s*<!--\s*@dsCard\b([^\r\n]*?)-->', html)
        attrs = {k: v1 or v2 for k, v1, v2 in re.findall(r'([A-Za-z]+)=(?:"([^"]*)"|([^\s"]+))', m.group(1))} if m else {}
        w = int(attrs.get('width') or width)
        for theme in ('light', 'dark'):
            src = out_dir / f'{name}-{theme}.html'
            src.write_text(page(theme, html, probe=True), encoding='utf-8')
            # --dump-dom reports a viewport 26px narrower than the window; compensate so layout matches the screenshot
            dom = edge([f'--window-size={w + 26},993', '--dump-dom', src.as_uri()], profile).stdout.decode('utf-8', 'replace')
            pm = re.search(r'<pre id="probe-out"[^>]*>(.*?)</pre>', dom, re.S)
            data = json.loads(pm.group(1).replace('&quot;', '"').replace('&gt;', '>').replace('&lt;', '<').replace('&amp;', '&')) if pm else None
            if not data:
                print(f'{name} {theme}: PROBE DID NOT RUN'); continue
            h = data['h']
            print(f"{name} {theme}: width {w} content-height {h} viewport {data['iw']} declared {attrs.get('height')} scrollW {data['w']} issues {len(data['issues'])}")
            for s in data['issues'][:25]:
                print('    ', s)
            if not probe_only:
                shot = out_dir / f'{name}-{theme}.png'
                src2 = out_dir / f'{name}-{theme}.shot.html'
                src2.write_text(page(theme, html, probe=False), encoding='utf-8')
                edge([f'--window-size={w},{max(h, 120)}', f'--screenshot={shot}', src2.as_uri()], profile)


if __name__ == '__main__':
    main(sys.argv[1:])
