import pathlib

HERE = pathlib.Path(__file__).resolve().parent


def edit(path, pairs):
    p = HERE / path
    s = p.read_text(encoding='utf-8')
    for a, b in pairs:
        assert s.count(a) == 1, (path, a[:90], s.count(a))
        s = s.replace(a, b)
    p.write_text(s, encoding='utf-8', newline='\n')


edit('screens.py', [
    ("box = hit(h, f'thumb{i}', box, r=9, g=6 if i == sel else 3, pos='br')",
     "box = hit(h, f'thumb{i}', box, r=9, g=3, pos='br')"),
    ("        caps += hit(h, m, cap, r=12, g=3)\n",
     "        caps += hit(h, m, cap, r=12, g=3, pos='l' if m == 'screen' else 'tr')\n"),
])
edit('flows.py', [
    # highlight the unselected window thumbnail (no blue outline to collide with) and carry it to the summary
    ("sources({'thumb0': 'B'}, mode='window'), '02 · Sources · janelas')",
     "sources({'thumb1': 'B'}, mode='window'), '02 · Sources · janelas')"),
    ("idle({'rec': '5'}, source=('Window', 'Safari')), '01 · Idle',",
     "idle({'rec': '5'}, source=('Window', 'Terminal')), '01 · Idle',"),
])
print('ok')
