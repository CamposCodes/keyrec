"""Apply the hardware decisions to docs/design/prototype/index.html (run once on the pre-hardware file).

Pin switches replace the .tgl toggles inside the pop-up screens (the shell's "Reduce motion" switch stays a .tgl),
crista knobs for Countdown, Theme and Export format; Idle 360x236; Sources channels; Done format knob.
"""
import pathlib
import re
import sys

import hwkit
from hwkit import knob, pin

F = pathlib.Path(__file__).resolve().parents[2] / 'prototype' / 'index.html'
s = F.read_text(encoding='utf-8')
assert 'class="pin' not in s, 'already applied: restore the backup first'


def rep(a, b, n=1):
    global s
    c = s.count(a)
    assert c == n, (a[:90], c, n)
    s = s.replace(a, b)


def sub(pat, b, n=1):
    global s
    s, c = re.subn(pat, lambda m: b, s, flags=re.S)
    assert c == n, (pat[:90], c, n)


def cap(legend, cls='cap--wide cap--neutral', attrs=''):
    return (f'<button class="cap {cls}" type="button" {attrs}><span class="cap__skirt"><span class="cap__dish">'
            f'<span class="cap__legend">{legend}</span></span></span></button>')


# ---------------------------------------------------------------- CSS + script
CSS = hwkit.css(dark='[data-t="dark"]') + '''
/* hardware controls inside the prototype's own token names */
.knob,.pin,.hw-unit,.hw-eng,.hw-sub,.hw-ch{--text-secondary:var(--text-2);--text-primary:var(--text-1);--font-ui:var(--f-ui)}
[data-motion="reduced"] .knob .dial{transition:none}
.popup--idle{height:236px}
.s-idle .mrow{height:28px}
.s-idle .mrow .lbl{width:26px}
.s-idle .mrow .meter{margin-left:auto}
.s-src .thumb{height:64px}
.s-src .chan{margin-top:14px;flex:none}
.s-src .hw-sub{display:flex;align-items:center;gap:2px;font:400 11px/14px var(--f-ui);color:var(--text-2)}
.s-src .hw-sub .ic{width:12px;height:12px}
.s-done .tview{height:150px;flex:none;display:flex;flex-direction:column}
.s-done .lbl.exp{margin-top:10px}
.s-done .fmt{display:flex;justify-content:center;flex:none}
.s-done .fmt>div{width:170px}
.s-done .exprow{justify-content:center}
.s-done .links{justify-content:center;margin-top:auto}
.s-set .knobs{margin-top:6px}
.s-set .fld .pin{margin-right:-10px}
'''
rep('</head>', f'<style>\n{CSS}</style>\n<script>{hwkit.JS}</script>\n</head>')

# ---------------------------------------------------------------- 01 Idle: pin at the left, meter at the right
for lbl, aria, dev, now, lit in (('MIC', 'Microphone', 'MacBook Pro Mic', 42, 5), ('SYS', 'System audio', 'System Audio', 17, 2)):
    bars = ''.join('<i class="on"></i>' if i < lit else '<i></i>' for i in range(12))
    meter = (f'<span class="meter m12" role="meter" aria-label="{aria} level" aria-valuemin="0" aria-valuemax="100" aria-valuenow="{now}">{bars}</span>')
    old = (f'<div class="mrow"><span class="lbl">{lbl}</span>{meter}<span class="dev">{dev}</span>'
           f'<button type="button" class="tgl tgl--rec" role="switch" aria-checked="true" aria-label="{aria}"><i></i></button></div>')
    rep(old, f'<div class="mrow">{pin(True, aria)}<span class="lbl">{lbl}</span><span class="dev">{dev}</span>{meter}</div>')
rep('<b>01 Idle</b><span class="dim">360 × 220</span>', '<b>01 Idle</b><span class="dim">360 × 236</span>')
rep('var SIZES = { idle: [360, 220],', 'var SIZES = { idle: [360, 236],')

# ---------------------------------------------------------------- 02 Sources: channel columns
CHEV = '<svg class="ic" aria-hidden="true" focusable="false"><use href="#i-chevron-down"/></svg>'


def chan(eng, aria, dev, now, lit):
    bars = ''.join('<i class="on"></i>' if i < lit else '<i></i>' for i in range(12))
    return (f'<div class="hw-unit"><span class="hw-eng">{eng}</span>{pin(True, aria, md=True)}'
            f'<span class="meter m12" role="meter" aria-label="{aria} level" aria-valuemin="0" aria-valuemax="100" aria-valuenow="{now}">{bars}</span>'
            f'<span class="hw-sub">{dev}{CHEV}</span></div>')


sub(r'<div class="lbl audio">Audio</div>\s*<div class="srow">.*?</div>\s*<div class="srow">.*?</div>\n',
    f'<div class="hw-ch chan" role="group" aria-label="Audio">{chan("Mic", "Microphone", "MacBook Pro Mic", 33, 4)}{chan("System", "System audio", "System Audio", 17, 2)}</div>\n')

# ---------------------------------------------------------------- 07 Done: format knob, SAVE / COPY / NEW REC
sub(r'<div class="exprow">.*?</div>\s*<div class="links">(.*?)</div>\s*<div class="newrow">.*?</div>\n',
    'PLACEHOLDER_EXPORT')
fmt = knob('Export format', ['TXT', 'SRT', 'VTT', 'MD'], 0, 56, kid='format')
newrec = ('<button class="cap cap--wide cap--red" type="button" aria-label="New recording" data-go="idle"><span class="cap__skirt"><span class="cap__dish">'
          '<span class="cap__legend">New Rec</span></span><i class="cap__dot"></i></span></button>')
copy = ('<button class="cap cap--wide cap--orange" type="button" aria-label="Copy transcript" data-act="copy"><span class="cap__skirt"><span class="cap__dish">'
        '<span class="cap__legend"><svg class="ic" aria-hidden="true" focusable="false"><use href="#i-copy"/></svg>Copy</span></span></span></button>')
links = ('<div class="links">\n              <button type="button" class="lnk" data-act="open-video"><svg class="ic ic--fill" aria-hidden="true" focusable="false"><use href="#i-play"/></svg>Open video</button>\n'
         '              <button type="button" class="lnk" data-act="show-folder"><svg class="ic" aria-hidden="true" focusable="false"><use href="#i-folder"/></svg>Show in folder</button>\n            </div>\n')
save = cap('Save', attrs='aria-label="Save in the format on the knob" data-act="export"')
rep('PLACEHOLDER_EXPORT',
    f'<div class="fmt"><div>{fmt}</div></div>\n            <div class="exprow">{save}{copy}{newrec}</div>\n            ' + links)

# ---------------------------------------------------------------- 08 Settings: translate pin, general pins + knobs
sub(r'<div class="chkrow"><span class="chk">.*?</span><span>Translate to English</span></div>',
    f'<div class="fld"><span>Translate to English</span>{pin(False, "Translate to English")}</div>')
sub(r'<div class="fld"><span>Launch at login</span>.*?aria-label="Hide pop-up in capture"><i></i></button></div></div>',
    f'<div class="fld"><span>Launch at login</span>{pin(True, "Launch at login")}</div>'
    f'<div class="fld"><span>Hide pop-up in capture</span>{pin(True, "Hide pop-up in capture")}</div>'
    '<div class="hw-ch knobs">'
    f'<div class="hw-unit"><span class="hw-eng">Countdown</span>{knob("Countdown", ["off", "3 s", "5 s", "10 s"], 1, kid="countdown")}</div>'
    f'<div class="hw-unit"><span class="hw-eng">Theme</span>{knob("Theme", ["Auto", "Light", "Dark"], 0, kid="theme")}</div></div></div>')

# ---------------------------------------------------------------- Parts: pins and knob instead of the Toggle row
rep('<p>LevelMeter, Toggle, ProgressBar, KeyCombo, TranscriptSegment</p>', '<p>LevelMeter, PinSwitch, Knob, ProgressBar, KeyCombo, TranscriptSegment</p>')
sub(r'<div class="pg"><span class="lbl">Toggle · off · on · on \(rec\) · disabled</span>\s*<div class="pr">.*?</div></div>',
    '<div class="pg"><span class="lbl">PinSwitch · off · on · disabled · md</span><div class="pr" style="gap:22px;align-items:center">'
    f'{pin(False, "Example off")}{pin(True, "Example on")}{pin(False, "Unavailable", disabled=True)}{pin(True, "Example md", md=True)}</div></div>'
    '<div class="pg"><span class="lbl">Knob · crista · drag, arrows, or click a value</span><div class="pr"><div style="width:170px">'
    f'{knob("Example knob", ["off", "3 s", "5 s", "10 s"], 1)}</div></div></div>')

# ---------------------------------------------------------------- JS: wire clones, mute sync, theme / countdown / format knobs
rep("      lp.appendChild(el); L.screens[s] = el;\n    });\n",
    "      lp.appendChild(el); L.screens[s] = el;\n    });\n    if (window.KRhw) KRhw.wire(lp);\n")
rep("    $$('.tgl', lp).forEach(function (t) { if (re.test(t.getAttribute('aria-label') || '')) t.setAttribute('aria-checked', String(!v)); });",
    "    $$('.pin', lp).forEach(function (t) { if (re.test(t.getAttribute('aria-label') || '') && (t.getAttribute('aria-checked') === 'true') === v) KRhw.setPin(t, !v, true, true); });")
rep("    if (t.classList.contains('tgl')) {",
    "    if (t.classList.contains('tgl')) {   /* only the shell switch is still a .tgl; pins speak through pinchange */")
rep("  var A = L.acts;\n",
    "  var A = L.acts;\n"
    "  lp.addEventListener('pinchange', function (e) {\n"
    "    var lbl = e.target.getAttribute('aria-label') || '';\n"
    "    if (/^Microphone$/.test(lbl)) L.setMute('mic', !e.detail.on); else if (/^System audio$/.test(lbl)) L.setMute('sys', !e.detail.on);\n"
    "  });\n"
    "  lp.addEventListener('knobchange', function (e) {\n"
    "    var id = e.target.getAttribute('data-knob'), i = e.detail.index;\n"
    "    if (id === 'theme') KR.setTheme(i === 0 ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : (i === 1 ? 'light' : 'dark'));\n"
    "    if (id === 'countdown') L.cdSecs = [0, 3, 5, 10][i];\n"
    "  });\n")
rep("  A.export = function (btn) { var f = btn.getAttribute('data-fmt');",
    "  A.export = function (btn) { var k = $('.knob[data-knob=\"format\"]', lp), f = btn.getAttribute('data-fmt') || (k ? k.getAttribute('data-values').split('|')[+k.getAttribute('data-index') || 0] : 'TXT');")
rep("""  function startCountdown() {
    stopCountdown(); setDigit(3, true);
    cd.timers = [setTimeout(function () { setDigit(2); }, 1000), setTimeout(function () { setDigit(1); }, 2000),
      setTimeout(function () { lp.classList.add('is-hidden'); }, 2800),                          /* hides in the last 200ms so it is not captured */
      setTimeout(finishCountdown, 3000)];
  }""", """  function startCountdown() {
    stopCountdown(); var n = L.cdSecs == null ? 3 : L.cdSecs;                                     /* Settings › Countdown knob: off, 3, 5, 10 s */
    if (!n) { cd.timers = [setTimeout(finishCountdown, 0)]; return; }
    setDigit(n, true);
    for (var i = 1; i < n; i++) (function (i) { cd.timers.push(setTimeout(function () { setDigit(n - i); }, i * 1000)); })(i);
    cd.timers.push(setTimeout(function () { lp.classList.add('is-hidden'); }, n * 1000 - 200));    /* hides in the last 200ms so it is not captured */
    cd.timers.push(setTimeout(finishCountdown, n * 1000));
  }""")
F.write_text(s, encoding='utf-8', newline='\n')
print('ok', len(s) // 1024, 'KB')
