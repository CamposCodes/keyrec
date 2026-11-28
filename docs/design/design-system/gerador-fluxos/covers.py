"""Report click badges that cover text outside the control they mark.  usage: covers.py [Name ...]"""
import json
import pathlib
import re
import sys

import render

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'out'

JS = r'''<script>
addEventListener('load',()=>setTimeout(()=>{document.fonts.ready.then(()=>{
  const out=[];
  const texts=[];
  const w=document.createTreeWalker(document.querySelector('.fx'),NodeFilter.SHOW_TEXT);
  let n;while((n=w.nextNode())){if(!n.textContent.trim())continue;const p=n.parentElement;
    if(p.closest('.fx-badge,script,style,.sr-only'))continue;
    const cs=getComputedStyle(p);if(cs.visibility==='hidden')continue;
    const rg=document.createRange();rg.selectNodeContents(n);
    for(const r of rg.getClientRects())texts.push({r,p,t:n.textContent.trim().slice(0,30)});}
  for(const b of document.querySelectorAll('.fx-badge')){
    const br=b.getBoundingClientRect(),own=b.parentElement;
    for(const {r,p,t} of texts){
      if(own.contains(p))continue;
      const ox=Math.min(br.right,r.right)-Math.max(br.left,r.left),oy=Math.min(br.bottom,r.bottom)-Math.max(br.top,r.top);
      if(ox>3&&oy>3){const cap=own.closest('figure,section');
        out.push(`badge ${b.textContent} covers "${t}" (${Math.round(ox)}x${Math.round(oy)}) near "${(cap&&cap.textContent.trim().slice(0,40))||''}"`);}
    }
    // badge cut by a clipping ancestor
    let a=b.parentElement;while(a&&a!==document.body){const cs=getComputedStyle(a);
      if(cs.overflow==='hidden'){const ar=a.getBoundingClientRect();
        if(br.right>ar.right+1||br.left<ar.left-1||br.top<ar.top-1||br.bottom>ar.bottom+1)out.push(`badge ${b.textContent} clipped by ${a.className}`);}
      a=a.parentElement;}
  }
  const pre=document.createElement('pre');pre.id='c';pre.textContent=JSON.stringify(out);document.body.appendChild(pre);
})},900));
</script>'''


def main(names):
    names = names or sorted(p.name for p in (ROOT / 'project' / 'components').iterdir() if p.name.startswith('Fluxo'))
    for name in names:
        html = (ROOT / 'project' / 'components' / name / 'preview.html').read_text(encoding='utf-8')
        src = OUT / f'{name}.covers.html'
        src.write_text(render.page('light', html + JS), encoding='utf-8')
        dom = render.edge(['--window-size=726,993', '--dump-dom', src.as_uri()], OUT / '_edge-profile').stdout.decode('utf-8', 'replace')
        m = re.search(r'<pre id="c">(.*?)</pre>', dom, re.S)
        res = json.loads(m.group(1).replace('&quot;', '"').replace('&amp;', '&').replace('&gt;', '>').replace('&lt;', '<')) if m else ['PROBE DID NOT RUN']
        print(f'== {name}: {len(res)}')
        for r in res:
            print('  ', r)


if __name__ == '__main__':
    main(sys.argv[1:])
