// KEYREC Sync: brings the Figma file in line with the KEYREC artifact (DESIGN_SPEC v1.2).
// TOKENS and SPRITES are injected above by build.py. Safe to re-run: every step is idempotent.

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
  for (const s of Object.values(SORA)) await figma.loadFontAsync({ family: 'Sora', style: s });
  for (const s of Object.values(MONO)) await figma.loadFontAsync({ family: 'DM Mono', style: s });
}
const loaded = new Set();
async function loadFont(f) {
  const k = f.family + '|' + f.style;
  if (loaded.has(k)) return true;
  try { await figma.loadFontAsync(f); loaded.add(k); return true; } catch (e) { return false; }
}

async function stepFonts() {
  let styles = 0, nodes = 0, skipped = 0;
  for (const st of await figma.getLocalTextStylesAsync()) {
    const to = mapFont(st.fontName);
    if (!to) continue;
    await loadFont(st.fontName);
    st.fontName = to;
    if (/timer/i.test(st.name)) st.letterSpacing = { unit: 'PERCENT', value: -3 };
    if (/keycap/i.test(st.name)) { st.fontName = { family: 'Sora', style: st.fontSize >= 14 && false ? 'Regular' : 'Light' }; st.letterSpacing = { unit: 'PERCENT', value: 10 }; st.textCase = 'LOWER'; }
    styles++;
  }
  const texts = figma.root.findAllWithCriteria({ types: ['TEXT'] });
  for (const t of texts) {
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
function screensPage() {
  return figma.root.children.find((p) => /screens|telas|02/i.test(p.name)) || figma.root.children[2];
}
async function stepScreens() {
  const page = screensPage();
  await page.loadAsync();
  let n = 0, txt = 0;
  for (const f of page.children) {
    if (f.type !== 'FRAME' && f.type !== 'COMPONENT') continue;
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
  log(`c) Telas: ${n} quadros em auto-altura (exceto Settings), raio 18, ${txt} textos destravados`);
}

// ---------- prototype ----------
function lum(f) {
  const p = Array.isArray(f.fills) && f.fills.find((x) => x.type === 'SOLID');
  return p ? 0.2126 * p.color.r + 0.7152 * p.color.g + 0.0722 * p.color.b : 1;
}
async function stepProto() {
  const page = screensPage();
  await page.loadAsync();
  const frames = page.children.filter((f) => (f.type === 'FRAME') && /^\s*\d{2}/.test(f.name));
  const groups = { light: [], dark: [] };
  for (const f of frames) {
    const dark = /dark|escuro/i.test(f.name) || lum(f) < 0.35;
    groups[dark ? 'dark' : 'light'].push(f);
  }
  const ease = { type: 'CUSTOM_CUBIC_BEZIER', easingFunctionCubicBezier: { x1: 0.23, y1: 1, x2: 0.32, y2: 1 } };
  const starts = [];
  let links = 0;
  for (const [k, list] of Object.entries(groups)) {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.x - b.x);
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
  log(`d) Protótipo: ${links} ligações (clique avança, smart animate 200ms, ease-out forte), fluxos ${starts.map((s) => s.name).join(' e ')}`);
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
  text(cover, 'v1.2 · Sora + DM Mono · teclas renderizadas · Studio Grey e Night Board', 16, 'Regular', '#5E5E63');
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
  log('e) Capa e quadro de tokens criados na página de capa (cores claro/escuro, primitivas, tipografia, espaço, raios, sprites)');
}

// ---------- run ----------
figma.showUI(__html__, { width: 320, height: 380 });
figma.ui.onmessage = async (msg) => {
  if (msg.type !== 'run') return;
  const o = msg.opts;
  try {
    await figma.loadAllPagesAsync();
    await loadTargets();
  } catch (e) {
    return log('Erro ao carregar fontes Sora/DM Mono: ' + e.message);
  }
  const steps = [['fonts', stepFonts], ['caps', stepCaps], ['toastmenu', stepToast], ['toastmenu', stepMenu], ['screens', stepScreens], ['proto', stepProto], ['cover', stepCover]];
  for (const [k, fn] of steps) {
    if (!o[k]) continue;
    try { await fn(); } catch (e) { log(`ERRO em ${fn.name}: ${e.message}`); }
  }
  log('Concluído. Ctrl+Z desfaz em blocos; confira as páginas.');
  figma.notify('KEYREC Sync concluído');
};
