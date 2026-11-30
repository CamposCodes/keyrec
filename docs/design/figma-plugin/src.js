// KEYREC Sync: brings the Figma file in line with the KEYREC artifact (design system v17, DESIGN_SPEC v1.4).
// TOKENS, SPRITES (keycaps) and HW_SPRITES (pin and crista knob frames) are injected above by build.py.
// Steps: a) fonts, keycaps, b) toast/menu, c) legacy screen fixes, d) prototype, e) cover/tokens,
//        f) controls (PinSwitch + Knob, replaces Toggle), g) screens v1.4 (Idle, Sources, Done, Settings).
// Safe to re-run: every step is idempotent, old layers are hidden (never deleted), Ctrl+Z undoes a run.
// NOT executed in Figma yet (written without access to the file): run it on a duplicate first.

const LOG = [];
const log = (s) => { LOG.push(s); figma.ui.postMessage({ log: LOG.join('\n') }); };

// ---------- helpers ----------
function color(v) {
  if (!v) return { r: 1, g: 0, b: 1, a: 1 };
  v = String(v).trim();
  let m = v.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (m) {
    const n = parseInt(m[1], 16);
    return { r: (n >> 16 & 255) / 255, g: (n >> 8 & 255) / 255, b: (n & 255) / 255, a: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  }
  m = v.match(/rgba?\(([^)]+)\)/i);
  if (m) {
    const p = m[1].split(',').map(Number);
    return { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: p.length > 3 ? p[3] : 1 };
  }
  return { r: 1, g: 0, b: 1, a: 1 };
}
function solid(v, opacity) {
  const c = color(v);
  return [{ type: 'SOLID', color: { r: c.r, g: c.g, b: c.b }, opacity: (opacity == null ? 1 : opacity) * c.a }];
}
function shadow(v, x, y, blur, spread) {
  const c = color(v);
  return { type: 'DROP_SHADOW', color: c, offset: { x, y }, radius: blur, spread: spread || 0, visible: true, blendMode: 'NORMAL' };
}
const T = (theme, key) => TOKENS[theme][key];
const P = (key) => TOKENS.primitive[key];
const SHADOW_MENU = [shadow('rgba(0,0,0,0.10)', 0, 0, 0, 0.5), shadow('rgba(0,0,0,0.16)', 0, 8, 24, 0)];
const TONES = { info: P('blue/focus'), success: P('success/light'), warning: P('amber/warning'), error: P('red/500'), rec: P('red/500'), danger: P('red/500') };

function themeOf(node) {
  const vals = node.variantProperties ? Object.values(node.variantProperties).join(' ') : node.name;
  return /dark|escuro|night/i.test(vals) ? 'dark' : 'light';
}
function propsText(node) {
  return (node.variantProperties ? Object.values(node.variantProperties).join(' ') : node.name).toLowerCase();
}
function findSet(name) {
  return figma.root.findOne((n) => n.type === 'COMPONENT_SET' && n.name === name);
}

// ---------- fonts ----------
const SORA = { 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold' };
const MONO = { 300: 'Light', 400: 'Regular', 500: 'Medium' };
function weightOf(style) {
  const s = style.toLowerCase().replace(/\s|italic/g, '');
  if (/thin|extralight|ultralight|light/.test(s)) return 300;
  if (/semibold|demibold|bold|black|heavy|extrabold/.test(s)) return 600;
  if (/medium/.test(s)) return 500;
  return 400;
}
function mapFont(f) {
  const fam = f.family.toLowerCase();
  const w = weightOf(f.style);
  if (/mono|jetbrains/.test(fam)) return { family: 'DM Mono', style: MONO[Math.min(w, 500)] };
  if (/inter|sf pro|helvetica|sora|roboto|segoe/.test(fam)) return { family: 'Sora', style: SORA[w] };
  return null;
}
async function loadTargets() {
  for (const [family, styles] of [['Sora', SORA], ['DM Mono', MONO]]) {
    for (const s of Object.values(styles)) {
      try { await figma.loadFontAsync({ family, style: s }); }
      catch (e) { throw new Error(family + ' ' + s + ' indisponível (' + (e && e.message ? e.message : String(e)) + ')'); }
    }
  }
}
const loaded = new Set();
async function loadFont(f) {
  const k = f.family + '|' + f.style;
  if (loaded.has(k)) return true;
  // limite de 4s: fonte antiga ausente não pode travar o plugin
  const espera = new Promise((resolve) => setTimeout(() => resolve('timeout'), 4000));
  try {
    const r = await Promise.race([figma.loadFontAsync(f).then(() => 'ok'), espera]);
    loaded.add(k); // marca mesmo com timeout, para não tentar de novo a cada texto
    return r === 'ok';
  } catch (e) { loaded.add(k); return false; }
}

async function stepFonts() {
  let styles = 0, nodes = 0, skipped = 0;
  for (const st of await figma.getLocalTextStylesAsync()) {
    const to = mapFont(st.fontName);
    if (!to) continue;
    await loadFont(st.fontName);
    st.fontName = to;
    if (/timer/i.test(st.name)) st.letterSpacing = { unit: 'PERCENT', value: -3 };
    if (/keycap/i.test(st.name)) { st.fontName = { family: 'Sora', style: 'Light' }; st.letterSpacing = { unit: 'PERCENT', value: 10 }; st.textCase = 'LOWER'; }
    styles++;
  }
  const texts = figma.root.findAllWithCriteria({ types: ['TEXT'] });
  log(`a) ${texts.length} textos para verificar…`);
  let visto = 0;
  for (const t of texts) {
    if (++visto % 200 === 0) { log(`a) …${visto}/${texts.length}`); await new Promise((r) => setTimeout(r, 0)); }
    if (t.hasMissingFont) { skipped++; continue; }
    const segs = t.getStyledTextSegments(['fontName']);
    let changed = false;
    for (const s of segs) {
      const to = mapFont(s.fontName);
      if (!to || (to.family === s.fontName.family && to.style === s.fontName.style)) continue;
      await loadFont(s.fontName);
      t.setRangeFontName(s.start, s.end, to);
      changed = true;
    }
    if (changed) nodes++;
  }
  log(`a) Fontes: ${styles} estilos e ${nodes} textos trocados para Sora/DM Mono` + (skipped ? ` (${skipped} com fonte ausente pulados)` : ''));
}

// ---------- keycaps ----------
const IMG = {};
function img(name, part) {
  const k = name + part;
  if (!IMG[k]) IMG[k] = figma.createImage(figma.base64Decode(SPRITES[name][part])).hash;
  return [{ type: 'IMAGE', scaleMode: 'CROP', imageHash: IMG[k], imageTransform: [[1, 0, 0], [0, 1, 0]] }];
}
const INK = { white: '#1C1C1F', dark: '#ECEBE8', red: '#FFFFFF', blue: '#FFFFFF', orange: '#FFFFFF', green: '#111A06', amber: '#231600' };
const GLOW = { red: 'rgba(255,50,35,0.45)', blue: 'rgba(40,80,255,0.55)', orange: 'rgba(255,115,0,0.45)', green: 'rgba(150,255,60,0.45)' };
function capColor(txt, theme) {
  for (const c of ['red', 'blue', 'orange', 'green', 'amber']) if (txt.includes(c)) return c;
  if (/glass/.test(txt)) return 'blue';
  if (/rec|danger|stop/.test(txt)) return 'red';
  if (/\blight\b/.test(txt) && theme === 'dark' && /color|cor/.test(txt) === false) return 'white';
  return theme === 'dark' ? 'dark' : 'white';
}
function buildCap(parent, name, w, h, state, theme) {
  const old = parent.findChild((n) => n.name === 'kr-cap');
  if (old) old.remove();
  const s = Math.round(h * 0.2917);
  const cap = figma.createFrame();
  cap.name = 'kr-cap';
  cap.fills = [];
  cap.clipsContent = false;
  cap.layoutMode = 'HORIZONTAL';
  cap.itemSpacing = 0;
  cap.primaryAxisSizingMode = 'FIXED';
  cap.counterAxisSizingMode = 'FIXED';
  cap.resize(Math.max(w, h), h);
  for (const part of ['l', 'm', 'r']) {
    const r = figma.createRectangle();
    r.name = part;
    r.resize(part === 'm' ? Math.max(1, w - 2 * s) : s, h);
    r.fills = img(name, part);
    cap.appendChild(r);
    r.layoutAlign = 'STRETCH';
    if (part === 'm') r.layoutGrow = 1;
  }
  const glow = theme === 'dark' && GLOW[name];
  const fx = state === 'pressed' ? [shadow('rgba(0,0,0,0.35)', 0, 1, 1)] : state === 'hover' ? [shadow('rgba(0,0,0,0.30)', 0, 5, 4)] : [shadow('rgba(0,0,0,0.28)', 0, 3, 3)];
  if (glow) fx.push(shadow(glow, 0, 0, state === 'pressed' ? 5 : 10));
  cap.effects = fx;
  parent.insertChild(0, cap);
  if (parent.layoutMode && parent.layoutMode !== 'NONE') cap.layoutPositioning = 'ABSOLUTE';
  cap.x = 0;
  cap.y = state === 'pressed' ? 2 : state === 'hover' ? -1 : 0;
  cap.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };
  return cap;
}
async function styleLegends(root, ink) {
  for (const t of root.findAllWithCriteria({ types: ['TEXT'] })) {
    if (t.hasMissingFont) continue;
    const f = t.fontName === figma.mixed ? { family: 'Sora', style: 'Light' } : t.fontName;
    await loadFont(f);
    if (!t.textStyleId) {
      t.fontName = { family: 'Sora', style: t.fontSize > 12 ? 'Regular' : 'Light' };
      t.letterSpacing = { unit: 'PERCENT', value: 10 };
    }
    t.textCase = 'LOWER';
    if (ink) t.fills = solid(ink);
  }
}
async function stepCaps() {
  const set = findSet('Keycap');
  if (!set) return log('Teclas: componente "Keycap" não encontrado');
  let n = 0;
  for (const v of set.children) {
    if (v.type !== 'COMPONENT') continue;
    const txt = propsText(v);
    const theme = themeOf(v);
    const name = capColor(txt, theme);
    const state = /pressed|active/.test(txt) ? 'pressed' : /hover/.test(txt) ? 'hover' : /disabled/.test(txt) ? 'disabled' : 'rest';
    for (const c of v.children) {
      if (c.name === 'kr-cap' || c.type === 'TEXT' || /led|dot|label|legend|icon/i.test(c.name)) continue;
      c.visible = false;
    }
    v.fills = [];
    v.strokes = [];
    v.effects = [];
    v.clipsContent = false;
    buildCap(v, name, v.width, v.height, state, theme);
    v.opacity = state === 'disabled' ? 0.45 : 1;
    await styleLegends(v, INK[name]);
    n++;
  }
  // Legends on every Keycap instance in the file (overrides keep old uppercase text otherwise).
  let inst = 0;
  for (const i of figma.root.findAllWithCriteria({ types: ['INSTANCE'] })) {
    const mc = await i.getMainComponentAsync();
    if (mc && mc.parent && mc.parent.id === set.id) { await styleLegends(i, null); inst++; }
  }
  log(`Teclas: ${n} variantes com sprites renderizados (9-slice em 3 partes), legendas minúsculas em ${inst} instâncias`);
}

// ---------- toast & menu ----------
function autoText(t) {
  t.textAutoResize = 'HEIGHT';
  t.layoutAlign = 'STRETCH';
}
async function stepToast() {
  const set = findSet('Toast');
  if (!set) return log('Toast: componente não encontrado');
  for (const v of set.children) {
    if (v.type !== 'COMPONENT') continue;
    const theme = themeOf(v), txt = propsText(v);
    const tone = TONES[Object.keys(TONES).find((k) => txt.includes(k)) || 'info'];
    const texts = v.findAllWithCriteria({ types: ['TEXT'] }).sort((a, b) => a.y - b.y || b.fontSize - a.fontSize);
    const title = texts[0] ? texts[0].characters : 'Saved to Movies/KEYREC';
    const body = texts[1] ? texts[1].characters : '';
    const icon = v.findOne((n) => n.type === 'INSTANCE' && n.width <= 20);
    for (const c of [...v.children]) if (c !== icon) c.remove();
    v.layoutMode = 'HORIZONTAL';
    v.primaryAxisSizingMode = 'FIXED';
    v.counterAxisSizingMode = 'AUTO';
    v.counterAxisAlignItems = 'MIN';
    v.itemSpacing = 10;
    v.paddingTop = v.paddingBottom = v.paddingRight = 12; v.paddingLeft = 16;
    v.resize(280, v.height);
    v.cornerRadius = 10;
    v.fills = solid(T(theme, 'surface/raised'));
    v.effects = SHADOW_MENU;
    v.clipsContent = true;
    if (icon) {
      for (const vec of icon.findAll((n) => 'strokes' in n && n.strokes.length)) vec.strokes = solid(tone);
    }
    const col = figma.createFrame();
    col.name = 'text'; col.fills = [];
    col.layoutMode = 'VERTICAL'; col.itemSpacing = 2;
    col.primaryAxisSizingMode = 'AUTO';
    v.appendChild(col); col.layoutGrow = 1;
    const t1 = figma.createText(); t1.fontName = { family: 'Sora', style: 'Medium' }; t1.characters = title;
    t1.fontSize = 13; t1.lineHeight = { unit: 'PIXELS', value: 18 }; t1.fills = solid(T(theme, 'text/primary'));
    col.appendChild(t1); autoText(t1);
    if (body) {
      const t2 = figma.createText(); t2.fontName = { family: 'Sora', style: 'Regular' }; t2.characters = body;
      t2.fontSize = 11; t2.lineHeight = { unit: 'PIXELS', value: 14 }; t2.fills = solid(T(theme, 'text/secondary'));
      col.appendChild(t2); autoText(t2);
    }
    const bar = figma.createRectangle(); bar.name = 'tone'; bar.fills = solid(tone, 0.9);
    v.appendChild(bar); bar.layoutPositioning = 'ABSOLUTE';
    bar.x = 0; bar.y = 0; bar.resize(3, v.height); bar.constraints = { horizontal: 'MIN', vertical: 'STRETCH' };
  }
  log(`b) Toast: ${set.children.length} variantes refeitas (280px, padding 12/12/12/16, texto em auto-altura, faixa de tom 3px)`);
}
async function stepMenu() {
  const items = findSet('MenuItem');
  if (items) {
    for (const v of items.children) {
      if (v.type !== 'COMPONENT') continue;
      const theme = themeOf(v), txt = propsText(v);
      const hover = /hover|highlight|selected/.test(txt), dis = /disabled/.test(txt);
      v.layoutMode = 'HORIZONTAL';
      v.primaryAxisAlignItems = 'SPACE_BETWEEN';
      v.counterAxisAlignItems = 'CENTER';
      v.primaryAxisSizingMode = 'FIXED'; v.counterAxisSizingMode = 'FIXED';
      v.itemSpacing = 8; v.paddingLeft = v.paddingRight = 8; v.paddingTop = v.paddingBottom = 0;
      v.resize(192, 26);
      v.cornerRadius = 6;
      v.fills = hover ? solid(P('blue/focus')) : [];
      const texts = v.findAllWithCriteria({ types: ['TEXT'] }).sort((a, b) => a.x - b.x);
      texts.forEach((t, i) => {
        const kbd = i > 0 || /⌘|⇧|⌥|⌃/.test(t.characters);
        t.fontName = kbd ? { family: 'DM Mono', style: 'Regular' } : { family: 'Sora', style: 'Regular' };
        t.fontSize = kbd ? 12 : 13;
        t.lineHeight = { unit: 'PIXELS', value: 18 };
        t.textAutoResize = 'WIDTH_AND_HEIGHT';
        t.fills = solid(hover ? '#FFFFFF' : dis || kbd ? T(theme, 'text/tertiary') : T(theme, 'text/primary'));
      });
    }
  }
  const set = findSet('Menu');
  if (!set) return log('Menu: componente não encontrado');
  for (const v of set.children) {
    if (v.type !== 'COMPONENT') continue;
    const theme = themeOf(v);
    v.layoutMode = 'VERTICAL';
    v.primaryAxisSizingMode = 'AUTO'; v.counterAxisSizingMode = 'FIXED';
    v.itemSpacing = 0; v.paddingTop = v.paddingBottom = v.paddingLeft = v.paddingRight = 4;
    v.resize(200, v.height);
    v.cornerRadius = 10;
    v.fills = solid(T(theme, 'surface/raised'));
    v.effects = SHADOW_MENU;
    v.clipsContent = false;
    for (const c of [...v.children]) {
      if (c.type === 'INSTANCE' || c.type === 'FRAME') { c.layoutAlign = 'STRETCH'; continue; }
      if (c.type === 'LINE' || c.type === 'RECTANGLE' || /sep|divider/i.test(c.name)) {
        const idx = v.children.indexOf(c);
        const wrap = figma.createFrame(); wrap.name = 'sep'; wrap.fills = [];
        wrap.layoutMode = 'VERTICAL'; wrap.paddingTop = wrap.paddingBottom = 4;
        wrap.primaryAxisSizingMode = 'AUTO';
        const line = figma.createRectangle(); line.resize(192, 1);
        line.fills = solid(theme === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)');
        wrap.appendChild(line); line.layoutAlign = 'STRETCH';
        v.insertChild(idx, wrap); wrap.layoutAlign = 'STRETCH';
        c.remove();
      }
    }
  }
  log('b) Menu: itens 26px com padding 8, atalho em DM Mono, menu 200px com padding 4 e altura automática');
}

// ---------- screens ----------
// Screens pages: "Screens"/"Telas" by name (spec 7.1 has one per theme: 03 Screens-Light, 04 Screens-Dark); else the old fallback.
function screensPages() {
  const m = figma.root.children.filter((p) => /screens|telas/i.test(p.name));
  return m.length ? m : [figma.root.children.find((p) => /02/.test(p.name)) || figma.root.children[2]];
}
function screensPage() { return screensPages()[0]; }
function screensPageFor(theme) {
  const all = screensPages();
  return all.find((p) => (theme === 'dark' ? /dark|escuro/i : /light|claro/i).test(p.name)) || all[0];
}
async function stepScreens() {
  const page = screensPage();
  await page.loadAsync();
  let n = 0, txt = 0;
  for (const f of page.children) {
    if (f.type !== 'FRAME' && f.type !== 'COMPONENT') continue;
    if (!f.visible || f.getPluginData('kr') === 'v14') continue; // hidden legacy or v1.4 frames: not touched
    const theme = /dark|escuro/i.test(f.name) || (f.y > 0 && f.name.includes('·D')) ? 'dark' : null;
    if (f.layoutMode && f.layoutMode !== 'NONE' && !/settings|configura/i.test(f.name)) {
      if (f.layoutMode === 'VERTICAL') f.primaryAxisSizingMode = 'AUTO'; else f.counterAxisSizingMode = 'AUTO';
    }
    if (f.width >= 300 && f.width <= 420) { f.cornerRadius = 18; }
    for (const t of f.findAllWithCriteria({ types: ['TEXT'] })) {
      if (t.textAutoResize === 'NONE' && t.parent && t.parent.layoutMode && t.parent.layoutMode !== 'NONE') {
        if (t.hasMissingFont) continue;
        await loadFont(t.fontName === figma.mixed ? { family: 'Sora', style: 'Regular' } : t.fontName);
        t.textAutoResize = 'HEIGHT'; txt++;
      }
    }
    n++;
  }
  log(`c) Telas (antigas visíveis): ${n} quadros em auto-altura (exceto Settings), raio 18, ${txt} textos destravados`);
}

// ---------- prototype ----------
function lum(f) {
  const p = Array.isArray(f.fills) && f.fills.find((x) => x.type === 'SOLID');
  return p ? 0.2126 * p.color.r + 0.7152 * p.color.g + 0.0722 * p.color.b : 1;
}
async function stepProto() {
  const pages = screensPages();
  let links = 0;
  const names = [];
  for (const page of pages) { await page.loadAsync(); const r = await protoPage(page); links += r.links; names.push(...r.names); }
  log(`d) Protótipo: ${links} ligações (clique avança, smart animate 200ms, ease-out forte), fluxos ${names.join(' e ')}`);
}
async function protoPage(page) {
  const numOf = (f) => parseInt((/(\d{2})/.exec(f.name) || [0, '99'])[1], 10);
  const frames = page.children.filter((f) => f.type === 'FRAME' && f.visible && /^\s*(Screen\/(Light|Dark)\/)?\d{2}/.test(f.name));
  const groups = { light: [], dark: [] };
  for (const f of frames) {
    const dark = /dark|escuro/i.test(f.name) || lum(f) < 0.35;
    groups[dark ? 'dark' : 'light'].push(f);
  }
  const ease = { type: 'CUSTOM_CUBIC_BEZIER', easingFunctionCubicBezier: { x1: 0.23, y1: 1, x2: 0.32, y2: 1 } };
  const starts = [];
  let links = 0;
  for (const [k, list] of Object.entries(groups)) {
    list.sort((a, b) => numOf(a) - numOf(b) || a.x - b.x);
    for (let i = 0; i < list.length; i++) {
      const next = list[(i + 1) % list.length];
      if (next === list[i]) continue;
      await list[i].setReactionsAsync([{
        trigger: { type: 'ON_CLICK' },
        actions: [{ type: 'NODE', destinationId: next.id, navigation: 'NAVIGATE', transition: { type: 'SMART_ANIMATE', easing: ease, duration: 0.2 }, preserveScrollPosition: false, resetVideoPosition: false }],
      }]);
      links++;
    }
    if (list[0]) starts.push({ nodeId: list[0].id, name: k === 'light' ? 'KEYREC — Claro' : 'KEYREC — Escuro' });
  }
  page.flowStartingPoints = starts;
  return { links, names: starts.map((s) => s.name) };
}

// ---------- cover & tokens ----------
function text(parent, s, size, style, fill, family) {
  const t = figma.createText();
  t.fontName = { family: family || 'Sora', style: style || 'Regular' };
  t.characters = String(s);
  t.fontSize = size;
  t.fills = solid(fill || '#1C1C1E');
  parent.appendChild(t);
  return t;
}
function stack(parent, dir, gap, name) {
  const f = figma.createFrame();
  f.name = name || 'stack'; f.fills = [];
  f.layoutMode = dir; f.itemSpacing = gap;
  f.primaryAxisSizingMode = 'AUTO'; f.counterAxisSizingMode = 'AUTO';
  if (parent) parent.appendChild(f);
  return f;
}
async function stepCover() {
  const page = figma.root.children.find((p) => /cover|capa|00/i.test(p.name)) || figma.root.children[0];
  await page.loadAsync();
  for (const c of [...page.children]) if (/^KR /.test(c.name)) c.remove();

  // Cover
  const cover = figma.createFrame();
  cover.name = 'KR Cover'; cover.resize(1440, 900); cover.fills = solid(P('grey/canvas'));
  cover.layoutMode = 'VERTICAL'; cover.primaryAxisAlignItems = 'CENTER'; cover.counterAxisAlignItems = 'CENTER'; cover.itemSpacing = 28;
  cover.primaryAxisSizingMode = 'FIXED'; cover.counterAxisSizingMode = 'FIXED';
  page.appendChild(cover);
  const wm = findSet('Wordmark');
  if (wm) { const i = wm.defaultVariant.createInstance(); cover.appendChild(i); i.rescale(3); }
  text(cover, 'KEYREC — Design System & Pop-up', 44, 'SemiBold', '#1C1C1E').letterSpacing = { unit: 'PERCENT', value: -2 };
  text(cover, 'v1.4 · Sora + DM Mono · teclas renderizadas · pino serrilhado e knob de crista · Studio Grey e Night Board', 16, 'Regular', '#5E5E63');
  text(cover, 'Fonte de verdade: artefato do design system, DESIGN_SPEC.md e tokens.json', 12, 'Regular', '#5E5E63', 'DM Mono');

  // Tokens
  const board = figma.createFrame();
  board.name = 'KR Tokens'; board.fills = solid('#F7F6F3');
  board.layoutMode = 'VERTICAL'; board.itemSpacing = 48;
  board.paddingTop = board.paddingBottom = board.paddingLeft = board.paddingRight = 64;
  board.primaryAxisSizingMode = 'AUTO'; board.counterAxisSizingMode = 'AUTO';
  page.appendChild(board); board.x = 0; board.y = 980;
  text(board, 'Tokens', 32, 'SemiBold');

  for (const theme of ['light', 'dark']) {
    const sec = stack(board, 'VERTICAL', 16, 'colors-' + theme);
    text(sec, theme === 'light' ? 'Cores — Studio Grey (claro)' : 'Cores — Night Board (escuro)', 18, 'Medium');
    const row = stack(sec, 'HORIZONTAL', 16, 'swatches');
    row.layoutWrap = 'WRAP'; row.counterAxisSpacing = 16; row.primaryAxisSizingMode = 'FIXED'; row.resize(1312, 100);
    for (const [k, v] of Object.entries(TOKENS[theme])) {
      const card = stack(row, 'VERTICAL', 6, k);
      const sw = figma.createRectangle(); sw.resize(148, 72); sw.cornerRadius = 10;
      sw.fills = [...solid(theme === 'dark' ? '#121214' : '#D6D6D6'), ...solid(v)];
      sw.strokes = solid('rgba(0,0,0,0.08)'); sw.strokeWeight = 1;
      card.appendChild(sw);
      text(card, k, 11, 'Medium');
      text(card, v, 10, 'Regular', '#5E5E63', 'DM Mono');
    }
  }
  {
    const sec = stack(board, 'VERTICAL', 16, 'semantic');
    text(sec, 'Primitivas', 18, 'Medium');
    const row = stack(sec, 'HORIZONTAL', 12, 'swatches');
    row.layoutWrap = 'WRAP'; row.counterAxisSpacing = 12; row.primaryAxisSizingMode = 'FIXED'; row.resize(1312, 100);
    for (const [k, v] of Object.entries(TOKENS.primitive)) {
      const card = stack(row, 'VERTICAL', 4, k);
      const sw = figma.createRectangle(); sw.resize(96, 48); sw.cornerRadius = 8; sw.fills = solid(v);
      sw.strokes = solid('rgba(0,0,0,0.08)'); sw.strokeWeight = 1;
      card.appendChild(sw);
      text(card, k, 10, 'Medium');
      text(card, v, 9, 'Regular', '#5E5E63', 'DM Mono');
    }
  }
  {
    const sec = stack(board, 'VERTICAL', 14, 'type');
    text(sec, 'Tipografia', 18, 'Medium');
    for (const [k, v] of Object.entries(TOKENS.type)) {
      const fam = Array.isArray(v.fontFamily) ? v.fontFamily[0] : String(v.fontFamily).split(',')[0].replace(/["']/g, '');
      const mono = /mono/i.test(fam);
      const style = (mono ? MONO : SORA)[Math.min(v.fontWeight, mono ? 500 : 600)] || 'Regular';
      const r = stack(sec, 'HORIZONTAL', 24, k); r.counterAxisAlignItems = 'CENTER';
      const lab = text(r, k, 11, 'Regular', '#5E5E63', 'DM Mono'); lab.resize(120, lab.height); lab.textAutoResize = 'HEIGHT';
      const sample = k.toLowerCase().includes('timer') ? '00:12:47' : k.toLowerCase().includes('keycap') ? 'rec' : k === 'label' ? 'SOURCES' : 'Transcription & Recording';
      const t = text(r, sample, v.fontSize.value, style, '#1C1C1E', mono ? 'DM Mono' : 'Sora');
      t.lineHeight = { unit: 'PERCENT', value: Math.round(v.lineHeight * 100) };
      t.letterSpacing = { unit: 'PIXELS', value: v.letterSpacing.value };
      text(r, `${fam} ${v.fontWeight} · ${v.fontSize.value}px / ${Math.round(v.fontSize.value * v.lineHeight)}px · ${v.letterSpacing.value}px`, 11, 'Regular', '#5E5E63', 'DM Mono');
    }
  }
  {
    const sec = stack(board, 'VERTICAL', 12, 'space');
    text(sec, 'Espaço (escala de 4pt)', 18, 'Medium');
    for (const [k, v] of Object.entries(TOKENS.space)) {
      const r = stack(sec, 'HORIZONTAL', 16, 'space-' + k); r.counterAxisAlignItems = 'CENTER';
      const lab = text(r, `space-${k} · ${v}px`, 11, 'Regular', '#5E5E63', 'DM Mono'); lab.resize(120, lab.height); lab.textAutoResize = 'HEIGHT';
      const b = figma.createRectangle(); b.resize(Math.max(1, v * 4), 12); b.cornerRadius = 2; b.fills = solid(P('blue/focus')); r.appendChild(b);
    }
  }
  {
    const sec = stack(board, 'VERTICAL', 16, 'radius');
    text(sec, 'Raios', 18, 'Medium');
    const row = stack(sec, 'HORIZONTAL', 24, 'radii');
    for (const [k, v] of Object.entries(TOKENS.radius)) {
      const card = stack(row, 'VERTICAL', 6, k);
      const r = figma.createRectangle(); r.resize(80, 56); r.cornerRadius = Math.min(v, 28);
      r.fills = solid('#ECEBE8'); r.strokes = solid('rgba(0,0,0,0.15)'); r.strokeWeight = 1; card.appendChild(r);
      text(card, `${k} · ${v}`, 10, 'Regular', '#5E5E63', 'DM Mono');
    }
  }
  {
    const sec = stack(board, 'VERTICAL', 16, 'keycaps');
    text(sec, 'Teclas renderizadas (sprites)', 18, 'Medium');
    const row = stack(sec, 'HORIZONTAL', 16, 'caps'); row.counterAxisAlignItems = 'MAX';
    for (const name of Object.keys(SPRITES)) {
      const card = stack(row, 'VERTICAL', 8, name); card.counterAxisAlignItems = 'CENTER';
      const holder = figma.createFrame(); holder.name = name; holder.fills = []; holder.resize(96, 56); holder.clipsContent = false;
      card.appendChild(holder);
      buildCap(holder, name, 96, 56, 'rest', name === 'dark' ? 'dark' : 'light');
      text(card, name, 10, 'Regular', '#5E5E63', 'DM Mono');
    }
  }
  {
    const sec = stack(board, 'VERTICAL', 16, 'hardware');
    text(sec, 'Hardware (v1.4): PinSwitch e Knob de crista', 18, 'Medium');
    const row = stack(sec, 'HORIZONTAL', 24, 'sprites'); row.counterAxisAlignItems = 'MAX';
    const tile = (parent, sprite, size, dark, label) => {
      const card = stack(parent, 'VERTICAL', 8, label); card.counterAxisAlignItems = 'CENTER';
      const t = figma.createFrame(); t.name = 'tile'; t.resize(size + 40, size + 40); t.cornerRadius = 12; t.clipsContent = false;
      t.fills = solid(dark ? '#161618' : '#ECEBE8'); card.appendChild(t);
      const k = sprite.startsWith('nk') ? 1.28 : 1;
      hwRect(t, label, sprite, 20 - (size * (k - 1)) / 2, 20 - (size * (k - 1)) / 2, size * k, size * k,
        sprite.startsWith('nk') ? (dark ? [shadow('rgba(255,255,255,0.42)', 0, 0, 0.6), shadow('rgba(0,0,0,0.55)', 0, 4, 5)] : [shadow('rgba(0,0,0,0.32)', 0, 4, 4)]) : [shadow('rgba(0,0,0,0.3)', 0, 3, 3)]);
      text(card, label, 10, 'Regular', '#5E5E63', 'DM Mono');
    };
    const pins = stack(row, 'HORIZONTAL', 12, 'pins');
    for (const [t, d] of [['w', false], ['d', true]]) for (const f of [0, 4]) tile(pins, `pin-${t}-${f}`, TOKENS.size.pinSm, d, `pin-${t}-${f} (${f ? 'on' : 'off'}, ${d ? 'escuro' : 'claro'})`);
    const knobs = stack(row, 'HORIZONTAL', 12, 'knobs');
    for (const d of [false, true]) for (const f of [8, 15, 22]) tile(knobs, 'nk-crista-' + f, TOKENS.size.knob, d, `nk-crista-${f} (${-150 + 10 * f}°)`);
    const lines = [
      `size.pinSm ${TOKENS.size.pinSm} (caixa 24x28) · size.pinMd ${TOKENS.size.pinMd} (caixa 40x52) · pino: 5 frames por tema, 30 ms cada, flick 10 px`,
      `size.knob ${TOKENS.size.knob} (Settings) · size.knobLg ${TOKENS.size.knobLg} (Export) · caixa = tamanho + 56 de altura · size.idleHeight ${TOKENS.size.idleHeight}`,
      `knob: 31 frames, de ${HW['knob/angleStart']}° a ${-HW['knob/angleStart']}° em passos de ${HW['knob/angleStep']}° · 3 valores = ${HW['knob/sweep3']}°, 4 valores = ${HW['knob/sweep4']}°`,
      `knob: ${HW['knob/dragPerDetent'].value}px por detent · mola ${HW['knob/springPeriod'].value} ms · elástico ${HW['knob/rubberBand']}`,
      `sombra do knob (claro): ${HW['knob/shadowLight']}`, `sombra do knob (escuro, com brilho fino): ${HW['knob/shadowDark']}`, `sombra do pino: ${HW['pin/shadow']}`,
    ];
    for (const l of lines) text(sec, l, 11, 'Regular', '#5E5E63', 'DM Mono');
  }
  log('e) Capa (v1.4) e quadro de tokens criados na página de capa (cores claro/escuro, primitivas, tipografia, espaço, raios, sprites, hardware: pino e knob)');
}

// ---------- hardware controls: PinSwitch + Knob (spec v1.4, 3.5 and 3.10) ----------
const HW = TOKENS.hardware;
const HWIMG = {};
function hwFill(name) {
  if (!HWIMG[name]) HWIMG[name] = figma.createImage(figma.base64Decode(HW_SPRITES[name])).hash;
  return [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: HWIMG[name] }];
}
function hwRect(parent, name, sprite, x, y, w, h, fx) {
  const r = figma.createRectangle();
  r.name = name; r.resize(w, h); r.fills = hwFill(sprite); r.effects = fx || [];
  parent.appendChild(r); r.x = x; r.y = y;
  return r;
}
function clearNode(n) { for (const c of [...n.children]) c.remove(); }
function pageOf(n) { let p = n; while (p && p.type !== 'PAGE') p = p.parent; return p; }

// Pin: layout box 24x28 (sm) / 40x52 (md); the sprite (44 / 64) hangs out by the negative margins (-10,-8) / (-12,-6).
const PIN = { sm: { w: 24, h: 28, s: TOKENS.size.pinSm, x: -10, y: -8 }, md: { w: 40, h: 52, s: TOKENS.size.pinMd, x: -12, y: -6 } };
const pinName = (on, size, theme, dis) => `On=${on}, Size=${size}, Theme=${theme}, Disabled=${dis}`;
function pinSpecs() {
  const out = [];
  ['light', 'dark'].forEach((theme, ti) => ['sm', 'md'].forEach((size, si) => [true, false].forEach((on, oi) => [false, true].forEach((dis, di) => {
    const g = PIN[size];
    out.push({
      name: pinName(on, size, theme, dis), w: g.w, h: g.h, col: si * 2 + oi, row: ti * 2 + di,
      build(c) {
        hwRect(c, 'pin', `pin-${theme === 'dark' ? 'd' : 'w'}-${on ? 4 : 0}`, g.x, g.y, g.s, g.s, [shadow('rgba(0,0,0,0.3)', 0, 3, 3)]);
        c.opacity = dis ? 0.4 : 1;
      },
    });
  }))));
  return out;
}

// Knob: box = (160|170) x (size+56); dial centre at 54% of the height; 3px dots + labels at the detents.
const KNOB_FRAMES = { 3: [8, 15, 22], 4: [5, 12, 18, 25] };
const knobName = (n, i, size, theme) => `Values=${n}, Value=${i}, Size=${size}, Theme=${theme}`;
const KNOB_LABELS = { 3: ['Auto', 'Light', 'Dark'], 4: ['TXT', 'SRT', 'VTT', 'MD'] };
function knobAngle(n, i) {
  const sw = n === 4 ? HW['knob/sweep4'] : HW['knob/sweep3'];
  return -sw / 2 + (sw * i) / (n - 1);
}
function knobBox(size) { return { W: size === 56 ? 170 : 160, H: size + 56 }; }
function placeKnobLabel(t, size, ang) {
  const { W, H } = knobBox(size);
  const R = size / 2 + 11, rad = (ang * Math.PI) / 180, s = Math.sin(rad), c = Math.cos(rad);
  const ax = s < -0.3 ? 1 : s > 0.3 ? 0 : 0.5, ay = c > 0.5 ? 0.92 : 0.5;
  // Caixa de largura fixa com alinhamento no lado do ponto de ancoragem: trocar o texto
  // numa instância não exige mover o nó (x/y não podem ser sobrescritos em instâncias).
  const BOX = 40;
  t.textAutoResize = 'HEIGHT';
  t.resize(BOX, t.height);
  t.textAlignHorizontal = ax === 1 ? 'RIGHT' : ax === 0 ? 'LEFT' : 'CENTER';
  t.x = Math.round((W / 2 + R * s - BOX * ax) * 10) / 10;
  t.y = Math.round((H * 0.54 - R * c - t.height * ay) * 10) / 10;
}
function knobSpecs() {
  const out = [];
  ['light', 'dark'].forEach((theme, ti) => [52, 56].forEach((size, si) => [3, 4].forEach((n, ni) => {
    for (let i = 0; i < n; i++) {
      const { W, H } = knobBox(size);
      out.push({
        name: knobName(n, i, size, theme), w: W, h: H, col: i, row: ni * 4 + ti * 2 + si,
        build(c) {
          const cx = W / 2, cy = H * 0.54, R = size / 2 + 7;
          for (let k = 0; k < n; k++) {
            const a = knobAngle(n, k), rad = (a * Math.PI) / 180;
            const dot = figma.createEllipse(); dot.name = 'tick-' + k; dot.resize(3, 3);
            dot.fills = solid(T(theme, 'text/secondary'), 0.55);
            c.appendChild(dot); dot.x = cx + R * Math.sin(rad) - 1.5; dot.y = cy - R * Math.cos(rad) - 1.5;
            const t = figma.createText(); t.name = 'lab-' + k;
            t.fontName = { family: 'Sora', style: k === i ? 'SemiBold' : 'Regular' };
            t.characters = KNOB_LABELS[n][k]; t.fontSize = 11; t.lineHeight = { unit: 'PIXELS', value: 13 };
            t.fills = solid(T(theme, k === i ? 'text/primary' : 'text/secondary'));
            t.textAutoResize = 'WIDTH_AND_HEIGHT';
            c.appendChild(t); placeKnobLabel(t, size, a);
          }
          const d = size * 1.28; // sprite is the dial + 14% on each side
          const fx = theme === 'dark'
            ? [shadow('rgba(255,255,255,0.42)', 0, 0, 0.6), shadow('rgba(0,0,0,0.55)', 0, 4, 5)]
            : [shadow('rgba(0,0,0,0.32)', 0, 4, 4)];
          hwRect(c, 'dial', 'nk-crista-' + KNOB_FRAMES[n][i], cx - d / 2, cy - d / 2, d, d, fx);
        },
      });
    }
  })));
  return out;
}

// Creates the component set, or updates its variants in place (instances in the file stay linked).
function upsertSet(name, specs, where) {
  let set = findSet(name);
  const cw = Math.max(...specs.map((s) => s.w)) + 56, ch = Math.max(...specs.map((s) => s.h)) + 56;
  const fresh = [];
  let made = 0, kept = 0;
  for (const sp of specs) {
    let comp = set && set.children.find((c) => c.type === 'COMPONENT' && c.name === sp.name);
    if (comp) { kept++; clearNode(comp); }
    else {
      comp = figma.createComponent(); comp.name = sp.name; made++;
      where.page.appendChild(comp);
      if (set) set.appendChild(comp); else fresh.push(comp);
      comp.x = sp.col * cw; comp.y = sp.row * ch;
    }
    comp.fills = []; comp.strokes = []; comp.effects = []; comp.clipsContent = false;
    comp.resize(sp.w, sp.h);
    sp.build(comp);
  }
  if (!set) {
    set = figma.combineAsVariants(fresh, where.page);
    set.name = name; set.fills = [];
    set.x = where.x; set.y = where.y;
  }
  set.setPluginData('kr', 'v14');
  return { set, made, kept };
}
async function stepControls() {
  const old = findSet('Toggle');
  let page, x, y;
  if (old) { page = pageOf(old); x = old.x; y = old.y; }
  else {
    page = figma.root.children.find((p) => /component|02/i.test(p.name)) || figma.root.children[1];
    await page.loadAsync();
    const sets = page.children.filter((c) => c.getPluginData('kr') !== 'v14');
    x = sets.length ? Math.max(...sets.map((c) => c.x + c.width)) + 120 : 0; y = 0;
  }
  const pin = upsertSet('PinSwitch', pinSpecs(), { page, x, y });
  const knob = upsertSet('Knob', knobSpecs(), { page, x: pin.set.x + pin.set.width + 120, y: pin.set.y });
  if (old && old.visible) old.visible = false;
  log(`f) Controles: PinSwitch (${pin.made} novas, ${pin.kept} atualizadas; pino serrilhado on/off x claro/escuro x sm/md x disabled, sprites pin-w/d-0 e 4) e Knob de crista (${knob.made} novas, ${knob.kept} atualizadas; 3 ou 4 valores x 52/56 x tema; frames 5, 8, 12, 15, 18, 22 e 25 de 31, varredura -150..150 em passos de 10 graus, brilho fino na borda no escuro); Toggle antigo ${old ? 'ocultado, não apagado' : 'não encontrado'}`);
}

// ---------- screens v1.4: Idle, Sources, Done, Settings ----------
function tx(parent, s, theme, o) {
  o = o || {};
  const t = figma.createText();
  t.fontName = { family: o.family || 'Sora', style: o.style || 'Light' };
  t.characters = String(s);
  t.fontSize = o.size || 13;
  t.lineHeight = { unit: 'PIXELS', value: o.lh || Math.round((o.size || 13) * 1.4) };
  t.fills = solid(o.fill || T(theme, o.tone || 'text/primary'));
  if (o.ls != null) t.letterSpacing = { unit: 'PIXELS', value: o.ls };
  if (o.upper) t.textCase = 'UPPER';
  if (o.lower) t.textCase = 'LOWER';
  parent.appendChild(t);
  if (o.grow) { t.layoutGrow = 1; t.textAutoResize = 'HEIGHT'; } else t.textAutoResize = 'WIDTH_AND_HEIGHT';
  return t;
}
const sectionLabel = (p, theme, s) => tx(p, s, theme, { size: 10, lh: 12, style: 'Medium', ls: 1.4, upper: true, tone: 'text/secondary' });
function box(parent, dir, gap, name, o) {
  o = o || {};
  const f = figma.createFrame();
  f.name = name; f.fills = []; f.clipsContent = false;
  f.layoutMode = dir; f.itemSpacing = gap;
  f.primaryAxisSizingMode = 'AUTO'; f.counterAxisSizingMode = 'AUTO';
  if (o.align) f.counterAxisAlignItems = o.align;
  if (o.main) f.primaryAxisAlignItems = o.main;
  parent.appendChild(f);
  if (o.fill) f.layoutAlign = 'STRETCH';
  if (o.grow) f.layoutGrow = 1;
  return f;
}
function fixed(f, w, h) {
  f.primaryAxisSizingMode = 'FIXED'; f.counterAxisSizingMode = 'FIXED';
  f.resize(w, h);
}
const spacer = (p) => { const s = box(p, 'HORIZONTAL', 0, 'spacer'); s.layoutGrow = 1; return s; };
function vec(parent, data, color, weight) {
  const v = figma.createVector();
  v.vectorPaths = [{ windingRule: 'NONE', data }];
  v.fills = []; v.strokes = solid(color); v.strokeWeight = weight || 1.75; v.strokeCap = 'ROUND'; v.strokeJoin = 'ROUND';
  parent.appendChild(v);
  return v;
}
function icon(parent, kind, theme, tone) {
  const col = kind === 'back' ? T(theme, 'focus') : T(theme, tone || 'text/secondary');
  const b = box(parent, 'HORIZONTAL', 0, 'icon-' + kind, { align: 'CENTER', main: 'CENTER' });
  const D = { close: 'M 0 0 L 10 10 M 10 0 L 0 10', back: 'M 6 0 L 0 6 L 6 12', down: 'M 0 0 L 4 4 L 8 0', check: 'M 0 5 L 4 9 L 12 0' };
  if (kind === 'gear') {
    fixed(b, 28, 28); b.cornerRadius = 6;
    const r = figma.createEllipse(); r.resize(14, 14); r.fills = []; r.strokes = solid(col); r.strokeWeight = 1.75; b.appendChild(r);
    const h = figma.createEllipse(); h.resize(4, 4); h.fills = solid(col); b.appendChild(h); h.layoutPositioning = 'ABSOLUTE'; h.x = 12; h.y = 12;
  } else if (kind === 'close') { fixed(b, 28, 28); b.cornerRadius = 6; vec(b, D.close, col); }
  else { fixed(b, kind === 'back' ? 14 : 12, kind === 'back' ? 16 : 12); vec(b, D[kind], col, kind === 'check' ? 2 : 1.75); }
  return b;
}
const CAP_SIZE = { sm: 32, md: 40, lg: 56, wide: 40 };
// Keycap drawn from the same rendered 3-part sprite as the Keycap component (buildCap), not an instance.
function cap(parent, label, theme, o) {
  o = o || {};
  const size = o.size || 'wide';
  const h = CAP_SIZE[size];
  const sprite = ['red', 'blue', 'orange', 'green', 'amber'].includes(o.color) ? o.color : (theme === 'dark' ? 'dark' : 'white');
  const holder = figma.createFrame();
  holder.name = 'key ' + label; holder.fills = []; holder.clipsContent = false;
  parent.appendChild(holder);
  const t = figma.createText();
  t.fontName = { family: 'Sora', style: size === 'lg' ? 'Regular' : 'Light' };
  t.characters = label; t.fontSize = size === 'lg' ? 14 : size === 'sm' ? 10 : 11;
  t.letterSpacing = { unit: 'PERCENT', value: 10 }; t.textCase = 'LOWER';
  t.fills = solid(INK[sprite]); t.textAutoResize = 'WIDTH_AND_HEIGHT';
  const w = size === 'wide' ? Math.max(64, Math.ceil(t.width) + 28) : h;
  holder.resize(w, h);
  buildCap(holder, sprite, w, h, o.led === 'on' ? 'pressed' : 'rest', theme);
  holder.appendChild(t);
  t.x = Math.round((w - t.width) / 2); t.y = Math.round((h - t.height) / 2 - h * 0.04);
  if (o.led) {
    const d = figma.createEllipse(); d.name = 'led'; d.resize(4, 4);
    d.fills = solid(o.led === 'rec' ? '#FFC2BB' : T(theme, 'success'));
    d.effects = [shadow(o.led === 'rec' ? '#FF2D20' : T(theme, 'success'), 0, 0, 4)];
    holder.appendChild(d); d.x = w * 0.8 - 2; d.y = h * 0.14;
  }
  return holder;
}
function pinInst(parent, on, size, theme) {
  const set = findSet('PinSwitch');
  const comp = set && set.children.find((c) => c.name === pinName(on, size, theme, false));
  if (!comp) throw new Error('PinSwitch ausente; rode o passo f)');
  const i = comp.createInstance(); i.name = 'PinSwitch'; parent.appendChild(i);
  return i;
}
function knobInst(parent, labels, index, size, theme) {
  const n = labels.length;
  const set = findSet('Knob');
  const comp = set && set.children.find((c) => c.name === knobName(n, index, size, theme));
  if (!comp) throw new Error('Knob ausente; rode o passo f)');
  const inst = comp.createInstance(); inst.name = 'Knob'; parent.appendChild(inst);
  labels.forEach((s, k) => {
    const t = inst.findOne((x) => x.name === 'lab-' + k);
    if (t && t.characters !== s) t.characters = s; // posição já vem do componente (caixa alinhada)
  });
  return inst;
}
function meter(parent, lit, theme) {
  const m = box(parent, 'HORIZONTAL', 2, 'LevelMeter', { align: 'MAX' });
  fixed(m, 38, 16);
  for (let i = 0; i < 8; i++) {
    const b = figma.createRectangle(); b.name = 'bar'; b.resize(3, 16); b.cornerRadius = 1.5;
    b.fills = i < lit ? solid(T(theme, 'success')) : [...solid(T(theme, 'surface/sunken')), ...solid(T(theme, 'border/hairline'))];
    m.appendChild(b);
  }
  return m;
}
function wordmark(parent, theme) {
  const wm = findSet('Wordmark');
  const comp = wm && wm.children.find((c) => c.type === 'COMPONENT' && themeOf(c) === theme && /true/.test(propsText(c)));
  if (comp) { const i = comp.createInstance(); parent.appendChild(i); return i; }
  const col = box(parent, 'VERTICAL', 0, 'Wordmark');
  const row = box(col, 'HORIZONTAL', 4, 'caps');
  'KEYREC'.split('').forEach((ch, k) => cap(row, ch, theme, { size: 'sm', color: k === 3 ? 'blue' : k === 5 ? 'red' : null, led: k === 5 ? 'rec' : null }));
  tx(col, 'Transcription & Recording', theme, { size: 10, lh: 12, style: 'Medium', ls: 2.4, upper: true, tone: 'text/secondary' });
  return col;
}
const SHADOW_POPUP = {
  light: [shadow('rgba(0,0,0,0.12)', 0, 0, 0, 0.5), shadow('rgba(0,0,0,0.18)', 0, 12, 32, 0), shadow('rgba(0,0,0,0.08)', 0, 2, 6, 0)],
  dark: [shadow('rgba(255,255,255,0.10)', 0, 0, 0, 0.5), shadow('rgba(0,0,0,0.6)', 0, 16, 40, 0)],
};
// Presentation frame 600x700 (bg canvas) holding one Popup at its spec size (spec 7.4).
function popup(theme, name, h, gap, at) {
  const pres = figma.createFrame();
  pres.name = name; pres.resize(600, Math.max(700, h + 120)); pres.clipsContent = true;
  pres.fills = solid(T(theme, 'bg/canvas')); pres.setPluginData('kr', 'v14');
  const p = figma.createFrame();
  p.name = 'Popup';
  p.layoutMode = 'VERTICAL'; p.primaryAxisSizingMode = 'FIXED'; p.counterAxisSizingMode = 'FIXED';
  p.itemSpacing = gap; p.paddingTop = p.paddingBottom = p.paddingLeft = p.paddingRight = TOKENS.space['6'];
  p.resize(TOKENS.size.popupWidth, h);
  p.cornerRadius = TOKENS.radius.popup; p.clipsContent = true;
  p.fills = solid(T(theme, 'surface/popupSolid'));
  p.effects = SHADOW_POPUP[theme];
  pres.appendChild(p); p.x = (600 - TOKENS.size.popupWidth) / 2; p.y = Math.round((pres.height - h) / 2);
  screensPageFor(theme).appendChild(pres); pres.x = at.x; pres.y = at.y;
  return p;
}
function header(p, theme) {
  const h = box(p, 'HORIZONTAL', 12, 'Header', { fill: true, align: 'CENTER' });
  fixed(h, 328, TOKENS.size.headerHeight); h.layoutAlign = 'STRETCH';
  return h;
}
function backHeader(p, theme, title) {
  const h = header(p, theme);
  const b = box(h, 'HORIZONTAL', 2, 'Back', { align: 'CENTER' });
  icon(b, 'back', theme);
  tx(b, 'Back', theme, { size: 13, tone: 'focus' });
  tx(h, title, theme, { size: 15, lh: 20, style: 'Medium' });
  return h;
}
const section = (p, theme, name, gap) => box(p, 'VERTICAL', gap == null ? 6 : gap, name, { fill: true });
const frameName = (theme, s) => `Screen/${theme === 'dark' ? 'Dark' : 'Light'}/${s}`;

function buildIdle(theme, at) {
  const p = popup(theme, frameName(theme, '01 Idle'), TOKENS.size.idleHeight, 8, at);
  const h = header(p, theme); h.primaryAxisAlignItems = 'SPACE_BETWEEN';
  wordmark(h, theme);
  const ic = box(h, 'HORIZONTAL', 4, 'actions'); icon(ic, 'gear', theme); icon(ic, 'close', theme);
  const src = section(p, theme, 'sources', 6);
  const sum = box(src, 'HORIZONTAL', 6, 'source-summary', { fill: true, align: 'CENTER' });
  tx(sum, 'Screen · Display 1', theme, { size: 13, style: 'Medium', grow: true });
  icon(sum, 'down', theme);
  [['Mic', 'MacBook Pro Mic', 6], ['Sys', 'System Audio', 3]].forEach(([lab, dev, lit]) => {
    const r = box(src, 'HORIZONTAL', 8, 'row-' + lab.toLowerCase(), { fill: true, align: 'CENTER' });
    pinInst(r, true, 'sm', theme);
    const l = tx(r, lab, theme, { size: 10, lh: 12, style: 'Medium', ls: 1.4, upper: true, tone: 'text/secondary' });
    l.textAutoResize = 'NONE'; l.resize(28, 12);
    tx(r, dev, theme, { size: 13, tone: 'text/secondary', grow: true });
    meter(r, lit, theme);
  });
  const rec = box(p, 'HORIZONTAL', 12, 'rec', { fill: true, align: 'CENTER' });
  cap(rec, 'rec', theme, { size: 'lg', color: 'red' });
  tx(rec, 'Start recording', theme, { size: 15, lh: 20, style: 'Medium', grow: true });
  tx(rec, '⌘⇧R', theme, { size: 12, lh: 18, family: 'DM Mono', style: 'Regular', tone: 'text/tertiary' });
  return p;
}
function buildSources(theme, at) {
  const p = popup(theme, frameName(theme, '02 Sources'), 400, 8, at);
  backHeader(p, theme, 'Sources');
  const sec = section(p, theme, 'capture', 6);
  sectionLabel(sec, theme, 'Capture');
  const row = box(sec, 'HORIZONTAL', 8, 'caps');
  cap(row, 'SCREEN', theme, { led: 'on' }); cap(row, 'WINDOW', theme); cap(row, 'REGION', theme);
  const th = box(sec, 'HORIZONTAL', 8, 'thumbnails');
  ['Display 1', 'Display 2'].forEach((d, k) => {
    const c = box(th, 'VERTICAL', 4, d);
    const r = figma.createRectangle(); r.name = 'thumb'; r.resize(148, 64); r.cornerRadius = TOKENS.radius.sm;
    r.fills = [...solid(T(theme, 'surface/popupSolid')), ...solid(T(theme, 'surface/sunken')), ...solid(T(theme, 'border/hairline'), 0.6)];
    if (k === 0) { r.strokes = solid(T(theme, 'focus')); r.strokeWeight = 2; r.strokeAlign = 'OUTSIDE'; }
    c.appendChild(r);
    tx(c, d, theme, { size: 11, tone: k === 0 ? 'text/primary' : 'text/secondary', style: 'Regular' });
  });
  const ch = box(p, 'HORIZONTAL', 10, 'channels', { fill: true, align: 'MIN' });
  ch.paddingTop = 2;
  [['Mic', 'MacBook Pro Mic', 6], ['System', 'System Audio', 3]].forEach(([lab, dev, lit]) => {
    const u = box(ch, 'VERTICAL', 6, 'channel-' + lab.toLowerCase(), { align: 'CENTER', grow: true });
    tx(u, lab, theme, { size: 10, lh: 12, style: 'Medium', ls: 1.6, upper: true, tone: 'text/secondary' });
    pinInst(u, true, 'md', theme);
    meter(u, lit, theme);
    const s = box(u, 'HORIZONTAL', 2, 'device', { align: 'CENTER' });
    tx(s, dev, theme, { size: 11, lh: 14, style: 'Regular', tone: 'text/secondary' });
    icon(s, 'down', theme);
  });
  spacer(p);
  const d = box(p, 'HORIZONTAL', 0, 'done', { fill: true, main: 'MAX' });
  cap(d, 'DONE', theme);
  return p;
}
function buildDone(theme, at) {
  const p = popup(theme, frameName(theme, '07 Done'), 480, 8, at);
  const h = header(p, theme); h.primaryAxisAlignItems = 'SPACE_BETWEEN';
  const l = box(h, 'HORIZONTAL', 6, 'status', { align: 'CENTER' });
  icon(l, 'check', theme, 'success');
  tx(l, 'Ready', theme, { size: 15, lh: 20, style: 'Medium' });
  tx(l, '12:47 · 1,842 words', theme, { size: 11, lh: 14, style: 'Regular', tone: 'text/secondary' });
  const ic = box(h, 'HORIZONTAL', 4, 'actions'); icon(ic, 'gear', theme); icon(ic, 'close', theme);
  const well = box(p, 'VERTICAL', 6, 'TranscriptView', { fill: true });
  fixed(well, 328, 150); well.layoutAlign = 'STRETCH';
  well.paddingTop = well.paddingBottom = well.paddingLeft = well.paddingRight = TOKENS.space['5'];
  well.cornerRadius = TOKENS.radius.sm; well.clipsContent = true;
  well.fills = [...solid(T(theme, 'surface/popupSolid')), ...solid(T(theme, 'surface/sunken'))];
  const se = box(well, 'HORIZONTAL', 6, 'search', { fill: true, align: 'CENTER' });
  fixed(se, 304, 28); se.layoutAlign = 'STRETCH';
  se.paddingLeft = se.paddingRight = TOKENS.space['4']; se.cornerRadius = TOKENS.radius.sm; se.fills = solid(T(theme, 'surface/raised'));
  tx(se, 'Search transcript', theme, { size: 13, tone: 'text/tertiary' });
  [['00:00:02', 'Bom dia a todos, vamos começar pela revisão do roadmap.', 0], ['00:00:09', 'O primeiro ponto é o lançamento do app de gravação.', 1],
    ['00:00:21', 'A transcrição roda local com o whisper, nada sai da máquina.', 0], ['00:00:34', 'Precisamos fechar o design do pop-up até sexta.', 0]].forEach(([ts, s, act]) => {
    const r = box(well, 'HORIZONTAL', 12, 'segment', { fill: true });
    r.paddingTop = r.paddingBottom = 2; r.paddingLeft = r.paddingRight = 4; r.cornerRadius = TOKENS.radius.xs;
    if (act) r.fills = solid('#2F6BFF', 0.08);
    const t = tx(r, ts, theme, { size: 12, lh: 20, family: 'DM Mono', style: 'Regular', tone: 'text/tertiary' });
    t.textAutoResize = 'NONE'; t.resize(64, 20);
    tx(r, s, theme, { size: 13, lh: 20, grow: true });
  });
  const ex = section(p, theme, 'export', 2);
  sectionLabel(ex, theme, 'Export');
  const kw = box(ex, 'HORIZONTAL', 0, 'knob-row', { fill: true, main: 'CENTER' });
  knobInst(kw, ['TXT', 'SRT', 'VTT', 'MD'], 0, TOKENS.size.knobLg, theme);
  const caps = box(p, 'HORIZONTAL', 8, 'actions-row', { fill: true, main: 'CENTER', align: 'MAX' });
  cap(caps, 'SAVE', theme); cap(caps, 'COPY', theme, { color: 'orange' }); cap(caps, 'NEW REC', theme, { color: 'red' });
  spacer(p);
  const lk = box(p, 'HORIZONTAL', 16, 'links', { fill: true, main: 'CENTER' });
  tx(lk, 'Open video', theme, { size: 13, tone: 'focus' }); tx(lk, 'Show in folder', theme, { size: 13, tone: 'focus' });
  return p;
}
function buildSettings(theme, at) {
  const p = popup(theme, frameName(theme, '08 Settings'), 520, 12, at);
  p.overflowDirection = 'VERTICAL';
  backHeader(p, theme, 'Settings');
  const row = (par, name) => box(par, 'HORIZONTAL', 8, name, { fill: true, align: 'CENTER' });
  const model = section(p, theme, 'model', 0);
  sectionLabel(model, theme, 'Model');
  [['tiny', '75 MB', 'fastest', 'ok', 0], ['base', '142 MB', 'balanced', 'ok', 1], ['small', '466 MB', 'better', 'get', 0], ['medium', '1.5 GB', 'best', 'progress', 0], ['large-v3', '2.9 GB', 'max', 'get', 0]].forEach(([n, sz, d, st, on]) => {
    const r = row(model, 'ModelRow ' + n);
    fixed(r, 328, 32); r.layoutAlign = 'STRETCH';
    const rad = figma.createEllipse(); rad.name = 'radio'; rad.resize(14, 14); rad.fills = [];
    rad.strokes = solid(T(theme, on ? 'focus' : 'text/tertiary')); rad.strokeWeight = on ? 4 : 1.5; rad.strokeAlign = 'INSIDE'; r.appendChild(rad);
    const a = tx(r, n, theme, { size: 13, style: 'Medium' }); a.textAutoResize = 'NONE'; a.resize(72, 18);
    const b = tx(r, sz, theme, { size: 12, lh: 16, family: 'DM Mono', style: 'Regular', tone: 'text/secondary' }); b.textAutoResize = 'NONE'; b.resize(60, 16);
    tx(r, d, theme, { size: 11, lh: 14, style: 'Regular', tone: 'text/tertiary', grow: true });
    if (st === 'ok') icon(r, 'check', theme, 'success');
    else if (st === 'get') cap(r, 'GET', theme, { size: 'sm' });
    else {
      const w = box(r, 'HORIZONTAL', 0, 'ProgressBar'); fixed(w, 48, 4); w.clipsContent = true; w.cornerRadius = 999;
      w.fills = [...solid(T(theme, 'surface/sunken')), ...solid(T(theme, 'border/hairline'))];
      const f = figma.createRectangle(); f.name = 'fill'; f.resize(Math.round(48 * 0.61), 4); f.fills = solid(T(theme, 'focus')); w.appendChild(f);
    }
  });
  const lang = row(p, 'language');
  sectionLabel(lang, theme, 'Language').layoutGrow = 1;
  const sel = box(lang, 'HORIZONTAL', 6, 'Select', { align: 'CENTER' });
  fixed(sel, 160, 28);
  sel.paddingLeft = sel.paddingRight = 8; sel.cornerRadius = TOKENS.radius.sm; sel.fills = solid(T(theme, 'surface/sunken'));
  tx(sel, 'Auto-detect', theme, { size: 13, grow: true }); icon(sel, 'down', theme);
  const tr = row(p, 'translate'); fixed(tr, 328, 28); tr.layoutAlign = 'STRETCH';
  tx(tr, 'Translate to English', theme, { size: 13, grow: true });
  pinInst(tr, false, 'sm', theme);
  const hk = section(p, theme, 'hotkeys', 6);
  sectionLabel(hk, theme, 'Hotkeys');
  [['Start / Stop', 'R'], ['Pause / Resume', 'P'], ['Marker', 'M']].forEach(([n, k]) => {
    const r = row(hk, 'hotkey ' + n);
    tx(r, n, theme, { size: 13, grow: true });
    const c = box(r, 'HORIZONTAL', 4, 'KeyCombo');
    ['⌘', '⇧', k].forEach((s) => cap(c, s, theme, { size: 'sm' }));
  });
  const out = section(p, theme, 'output', 6);
  sectionLabel(out, theme, 'Output');
  const orow = row(out, 'folder');
  tx(orow, '~/Movies/KEYREC', theme, { size: 12, lh: 18, family: 'DM Mono', style: 'Regular', tone: 'text/secondary', grow: true });
  cap(orow, 'CHANGE', theme);
  const gen = section(p, theme, 'general', 6);
  sectionLabel(gen, theme, 'General');
  ['Launch at login', 'Hide pop-up in capture'].forEach((n) => {
    const r = row(gen, n); fixed(r, 328, 28); r.layoutAlign = 'STRETCH';
    tx(r, n, theme, { size: 13, grow: true });
    pinInst(r, true, 'sm', theme);
  });
  const ks = box(gen, 'HORIZONTAL', 10, 'knobs', { fill: true, align: 'MIN' });
  [['Countdown', ['off', '3 s', '5 s', '10 s'], 1], ['Theme', ['Auto', 'Light', 'Dark'], 0]].forEach(([n, labs, idx]) => {
    const u = box(ks, 'VERTICAL', 6, 'unit-' + n.toLowerCase(), { align: 'CENTER', grow: true });
    tx(u, n, theme, { size: 10, lh: 12, style: 'Medium', ls: 1.6, upper: true, tone: 'text/secondary' });
    knobInst(u, labs, idx, TOKENS.size.knob, theme);
  });
  return p;
}
const NEW_SCREENS = [['01', buildIdle], ['02', buildSources], ['07', buildDone], ['08', buildSettings]];
const SCREEN_RE = /^\s*(?:Screen\/(?:Light|Dark)\/)?(\d{2}b?)\b/;
function isDarkFrame(f) { return /dark|escuro/i.test(f.name) || lum(f) < 0.35; }
async function stepScreens14() {
  for (const pg of screensPages()) await pg.loadAsync();
  if (!findSet('PinSwitch') || !findSet('Knob')) await stepControls();
  for (const pg of screensPages()) for (const c of [...pg.children]) if (c.getPluginData('kr') === 'v14') c.remove();
  let made = 0, hid = 0;
  for (const theme of ['light', 'dark']) {
    const page = screensPageFor(theme);
    const legacy = page.children.filter((f) => (f.type === 'FRAME' || f.type === 'COMPONENT') && SCREEN_RE.test(f.name));
    const bottom = page.children.length ? Math.max(...page.children.map((c) => c.y + c.height)) : 0;
    NEW_SCREENS.forEach(([num, build], k) => {
      const olds = legacy.filter((f) => SCREEN_RE.exec(f.name)[1] === num && (isDarkFrame(f) ? 'dark' : 'light') === theme);
      const o = olds[0];
      const at = o ? { x: o.x + o.width / 2 - 300, y: o.y + o.height / 2 - Math.max(700, o.height) / 2 } : { x: k * 680, y: bottom + 120 };
      for (const f of olds) if (f.visible) { f.visible = false; hid++; }
      build(theme, at); made++;
    });
  }
  log(`g) Telas v1.4: ${made} telas novas (Idle 360x236, Sources 360x400, Done 360x480, Settings 360x520 com rolagem, claro e escuro) em quadros 600x700; ${hid} quadros antigos ocultados, não apagados; Countdown, Gravando, Pausado, Processando e Permissões ficam como estavam`);
}

// ---------- run ----------
figma.showUI(__html__, { width: 340, height: 440 });
figma.ui.onmessage = async (msg) => {
  if (msg.type !== 'run') return;
  const o = msg.opts;
  try {
    await figma.loadAllPagesAsync();
    await loadTargets();
  } catch (e) {
    return log('Erro ao carregar fontes Sora/DM Mono: ' + e.message);
  }
  const steps = [['fonts', stepFonts], ['caps', stepCaps], ['toastmenu', stepToast], ['toastmenu', stepMenu], ['controls', stepControls], ['screens', stepScreens], ['screens14', stepScreens14], ['proto', stepProto], ['cover', stepCover]];
  for (const [k, fn] of steps) {
    if (!o[k]) continue;
    log(`→ ${fn.name}…`);
    try { await fn(); } catch (e) { log(`ERRO em ${fn.name}: ${e && e.message ? e.message : String(e)}`); }
  }
  log('Concluído. Ctrl+Z desfaz em blocos; confira as páginas.');
  figma.notify('KEYREC Sync concluído');
};
