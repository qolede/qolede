// =================================================================================================
// 【追加 0.536】ボーリング交換用データ (BEDnnnn.XML) の柱状図 (BoringDraw): 深度を縦軸に、地層・N値・観察記事などを SVG で描く
//
// 地質・土質調査成果電子納品要領 R8.2 の「ボーリング交換用データ」(DTD は BED0500。旧版 BED0210 なども同じ要素名) を読む。
// TextView の「図」で使う (BED のときだけ出る)。ネットには繋がず、部品も増やさない。
//   ・欄: 標高・深度・地層 (記号の模様)・土質名・色調・相対密度/稠度・N値 (棒と数)・観察記事・試料。
//        岩盤のデータがあれば、コア採取率・RQD・岩級・硬軟・風化・割れ目も欄を足す。孔内水位は横線で示す。
//   ・拡大縮小: + − 0 (TextView から) とボタン。縦だけが伸び縮みする (欄の幅は一定)。
//   ・図はすべて textContent と属性で作る (中身を HTML として読まない)。
//   ・模様は土質名と記号から「礫・砂・シルト・粘土・有機質・岩・盛土」に大づかみに分けた略式で、JIS の記号そのままではない。
// =================================================================================================
import { BORING_DEPTH_M } from '../../../src/common/limits';   // 【追加 0.769】
import { noticeBox } from '../../../src/app/base/prelude';   // 【追加 0.1635】
import { takeResult, withKernels } from '../../../src/common/wasm/kernels';   // 【追加 0.10946】
const NS = 'http://www.w3.org/2000/svg';
// 【変更 0.10946】XML の読み (DOMParser の代わり)・様式の版・標題・地層 (版ごとの要素名)・模様の種類 (soilKind)・帯・判定表・N 値・試料・
//   孔内水位・岩盤の欄・削孔角度は rust/kernels の boring.rs (0.10945 までの TypeScript は tests/unit/ref/boring-draw-ts.ts)。ここは返った形で SVG を描くだけ
interface BoringBand { top: number; bottom: number; text: string; extra?: string }
interface BoringLayer extends BoringBand { sym: string; kind: string }
interface SptRow { depth: number; hits: number; pen: number; plot: number; label: string }
interface BoringSample { top: number; bottom: number; no: string }
interface BoringWater { date: string; depth: number | null; memo: string }
interface RockCol { label: string; bands: BoringBand[]; bar?: boolean }
export interface BoringModel {
  head: [string, string][];
  total: number; elev: number | null;
  layers: BoringLayer[]; colors: BoringBand[]; notes: BoringBand[]; dens: BoringBand[];
  spt: SptRow[]; samples: BoringSample[]; water: BoringWater[]; rock: RockCol[];
  cosA?: number;   // 【追加 0.695】孔に沿った深度 1 m あたりの鉛直の深さ (削孔角度の cos。鉛直下方が 0°)
}

/**
 * 【変更 0.10946】ボーリング交換用データ (BED) の XML の文字から柱状図に要る値を読む (rust/kernels の boring_read)。
 * BED の形でなければ null、XML として読めないときは undefined
 */
export function readBoring(text: string): BoringModel | null | undefined {
  return withKernels((k, put) => {
    const u16 = new Uint16Array(text.length);
    for (let i = 0; i < text.length; i++) u16[i] = text.charCodeAt(i);
    const w = put(new Uint8Array(u16.buffer));
    if (k.boring_read(w.ptr, text.length, BORING_DEPTH_M) !== 0) return undefined;
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as BoringModel | null;
  });
}

// ---- 描画 ----------------------------------------------------------------------------------
const PPM_MIN = 4, PPM_MAX = 240, PPM_DEF = 24;
const FONT = 12, LH = 15;
const PAT: Record<string, string> = { fill: '#d9c7a3', org: '#8a6d4b', gravel: '#e6d487', sand: '#f1e3a9', silt: '#cfd8b8', clay: '#aabfcf', rock: '#bdbdbd', other: '#e3e3e3' };

function el(name: string, attrs: Record<string, string | number> = {}, text?: string) {
  const e = document.createElementNS(NS, name);
  for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
  if (text !== undefined) e.textContent = text;
  return e;
}
// 全角を 2、半角を 1 と数えて、幅 (半角の数) で折り返す
function wrap(s: string, cols: number): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let cur = '', w = 0;
    for (const ch of Array.from(para)) {
      const cw = /[\u0000-ÿ｡-ﾟ]/.test(ch) ? 1 : 2;
      if (w + cw > cols) { out.push(cur); cur = ''; w = 0; }
      cur += ch; w += cw;
    }
    out.push(cur);
  }
  return out;
}

// 土質の模様 (礫・砂・粘土などの塗り) の SVG の pattern を作る
function defs(): SVGElement {
  const d = el('defs');
  const mk = (id: string, fill: string, body: (p: SVGElement) => void, size = 10) => {
    const p = el('pattern', { id: 'bd-' + id, width: size, height: size, patternUnits: 'userSpaceOnUse' });
    p.appendChild(el('rect', { width: size, height: size, fill }));
    body(p);
    d.appendChild(p);
  };
  // 模様の中の小さな点
  const dot = (x: number, y: number, r = 0.9) => el('circle', { cx: x, cy: y, r, fill: '#555' });
  mk('sand', PAT.sand, p => { p.append(dot(2, 3), dot(7, 2), dot(5, 7), dot(9, 8)); });
  mk('gravel', PAT.gravel, p => { p.append(el('circle', { cx: 4, cy: 4, r: 2.6, fill: 'none', stroke: '#555', 'stroke-width': 0.8 }), dot(9, 9, 1)); });
  mk('silt', PAT.silt, p => { p.append(el('path', { d: 'M0 3H10M0 8H10', stroke: '#667', 'stroke-width': 0.7 }), dot(5, 5.5, 0.7)); });
  mk('clay', PAT.clay, p => { p.append(el('path', { d: 'M0 2.5H10M0 5H10M0 7.5H10', stroke: '#456', 'stroke-width': 0.7 })); });
  mk('org', PAT.org, p => { p.append(el('path', { d: 'M0 10L10 0', stroke: '#2e2418', 'stroke-width': 0.9 })); });
  mk('fill', PAT.fill, p => { p.append(el('path', { d: 'M0 0L10 10M10 0L0 10', stroke: '#7a6845', 'stroke-width': 0.6 })); });
  mk('rock', PAT.rock, p => { p.append(el('path', { d: 'M0 10L5 0L10 10', fill: 'none', stroke: '#555', 'stroke-width': 0.7 })); });
  mk('other', PAT.other, () => {});
  return d;
}

// 柱状図を SVG で描く (標高・深度・地層・土質名・色調・相対密度・N 値・観察記事・試料の列)。ppm は 1 m あたりの px
export function buildSvg(m: BoringModel, ppm: number): SVGSVGElement {
  const cols: { key: string; label: string; w: number }[] = [
    { key: 'elev', label: '標高 (m)', w: 56 }, { key: 'depth', label: '深度 (m)', w: 52 }, { key: 'sym', label: '地層', w: 64 },
    { key: 'name', label: '土質名', w: 150 }, { key: 'color', label: '色調', w: 64 }, { key: 'dens', label: '相対密度・稠度', w: 96 },
    { key: 'spt', label: 'N値 (標準貫入試験)', w: 190 }, { key: 'note', label: '観察記事', w: 250 }, { key: 'samp', label: '試料', w: 56 }
  ];
  for (const r of m.rock) cols.push({ key: 'rock:' + r.label, label: r.label, w: r.bar ? 80 : 46 });
  const x0: Record<string, number> = {};
  let x = 0;
  for (const c of cols) { x0[c.key] = x; x += c.w; }
  // 【変更 0.695】地表より高い孔内水位 (負の値) があれば、地表の上にその分の場所を取る (0.680 のレビューの孔内水位)。
  // 観察記事が下へずれて図の外に出るなら、その分だけ図を伸ばす (0.653 のレビューの X19)
  const above = Math.max(0, ...m.water.map(w => (w.depth !== null && w.depth < 0 ? -w.depth : 0)));
  const W = x, HEAD = 36, TOP = HEAD + (above > 0 ? above * ppm + 16 : 0);
  let notesEnd = 0;
  {
    let fl = 0;
    const cols0 = Math.floor((250 - 8) / 6.5);
    for (const n of m.notes) { const y1 = Math.max(TOP + n.top * ppm, fl); fl = y1 + wrap(n.text, cols0).length * LH + 2; }
    notesEnd = fl;
  }
  const H = Math.max(TOP + m.total * ppm + 8, notesEnd + 8);
  const cosA = m.cosA ?? 1;
  const yd = (d: number) => TOP + d * ppm;
  const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, xmlns: NS, role: 'img', 'aria-label': 'ボーリング柱状図', 'font-size': FONT, 'font-family': 'sans-serif' }) as SVGSVGElement;
  svg.appendChild(defs());
  const cw = (k: string) => cols.find(c => c.key === k)!.w;
  const line = (xa: number, ya: number, xb: number, yb: number, stroke = '#999', sw = 0.6) => svg.appendChild(el('line', { x1: xa, y1: ya, x2: xb, y2: yb, stroke, 'stroke-width': sw }));
  const text = (s: string, xx: number, yy: number, o: Record<string, string | number> = {}) => svg.appendChild(el('text', { x: xx, y: yy, fill: '#222', ...o }, s));

  // 見出しと縦の罫線
  svg.appendChild(el('rect', { x: 0, y: 0, width: W, height: HEAD, fill: '#eef1f5' }));
  for (const c of cols) {
    const lines = wrap(c.label, Math.max(4, Math.floor(c.w / 6.5)));
    lines.slice(0, 2).forEach((s, i) => text(s, x0[c.key] + c.w / 2, 14 + i * 13, { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 'bold' }));
    line(x0[c.key], 0, x0[c.key], H, '#888', 0.8);
  }
  line(W, 0, W, H, '#888', 0.8);
  if (above > 0) line(0, HEAD, W, HEAD, '#555', 1);   // 【追加 0.695】見出しの下 (地表の上の場所との境)
  line(0, TOP, W, TOP, '#555', 1);
  line(0, H - 8, W, H - 8, '#555', 1);

  // 深度の目盛り (1 m ごと。細かく拡大したら 0.5 m・0.1 m)
  const step = ppm >= 120 ? 0.1 : ppm >= 60 ? 0.5 : ppm >= 12 ? 1 : 5;
  const dec = step < 1 ? 1 : 0;
  for (let d = 0, i = 0; d <= m.total + 1e-9; i++, d = Math.round(i * step * 10) / 10) {
    const y = yd(d);
    line(x0.depth + cw('depth') - 6, y, x0.depth + cw('depth'), y, '#555', 0.8);
    text(d.toFixed(dec), x0.depth + cw('depth') - 8, y + 4, { 'text-anchor': 'end', 'font-size': 11 });
    if (m.elev !== null) text((m.elev - d * cosA).toFixed(2), x0.elev + cw('elev') - 4, y + 4, { 'text-anchor': 'end', 'font-size': 11 });   // 【変更 0.695】角度の鉛直の成分
    if (d > 0) line(x0.sym, y, W, y, '#ddd', 0.4);
  }

  // 地層 (模様と記号) と土質名
  for (const l of m.layers) {
    const y1 = yd(l.top), y2 = yd(l.bottom);
    svg.appendChild(el('rect', { x: x0.sym, y: y1, width: cw('sym'), height: Math.max(0.5, y2 - y1), fill: `url(#bd-${l.kind})`, stroke: '#333', 'stroke-width': 0.8 }));
    if (y2 - y1 >= 13 && l.sym) {
      const w = l.sym.length * 7 + 6, cx = x0.sym + cw('sym') / 2, cy = (y1 + y2) / 2;
      svg.appendChild(el('rect', { x: cx - w / 2, y: cy - 8, width: w, height: 15, fill: '#fff', opacity: 0.85, rx: 2 }));
      text(l.sym, cx, cy + 4, { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 'bold' });
    }
    line(x0.name, y2, x0.name + cw('name'), y2, '#555', 0.8);
    const ls = wrap(l.text, Math.floor((cw('name') - 8) / 6.5));
    const room = Math.max(1, Math.floor((y2 - y1 - 4) / LH));
    ls.slice(0, room).forEach((s, i) => text(s, x0.name + 4, y1 + 13 + i * LH));
    if (ls.length > room) text('…', x0.name + cw('name') - 12, y1 + 13 + (room - 1) * LH);
    // 下端深度の値 (深度の欄の外側ではなく、地層の境で読めるように地層の欄の右端に小さく)
    text(l.bottom.toFixed(2), x0.name - 3, y2 - 2, { 'text-anchor': 'end', 'font-size': 9, fill: '#555' });
  }

  // 帯の欄 (色調・相対密度稠度・岩盤の区分)
  const bandCol = (key: string, bs: BoringBand[], o: { bar?: boolean } = {}) => {
    const wd = cw(key), xx = x0[key];
    for (const b of bs) {
      const y1 = yd(b.top), y2 = yd(b.bottom), h = y2 - y1;
      if (o.bar) {
        const v = Math.max(0, Math.min(100, parseFloat(b.text) || 0));
        svg.appendChild(el('rect', { x: xx + 2, y: y1 + 1, width: Math.max(0, (wd - 4) * v / 100), height: Math.max(0.5, h - 2), fill: '#9bb8d8', stroke: '#456', 'stroke-width': 0.5 }));
        if (h >= 12) text(b.text, xx + wd / 2, (y1 + y2) / 2 + 4, { 'text-anchor': 'middle', 'font-size': 10 });
      } else {
        line(xx, y2, xx + wd, y2, '#999', 0.6);
        const ls = wrap(b.text, Math.max(2, Math.floor((wd - 6) / 6.5)));
        const room = Math.max(1, Math.floor((h - 2) / LH));
        ls.slice(0, room).forEach((s, i) => text(s, xx + 3, y1 + 12 + i * LH, { 'font-size': 11 }));
      }
    }
  };
  bandCol('color', m.colors);
  bandCol('dens', m.dens);
  for (const r of m.rock) bandCol('rock:' + r.label, r.bands, { bar: r.bar });

  // N値: 0〜50 の目盛り。棒の先に値を書く
  const nx = (v: number) => x0.spt + 14 + Math.min(50, v) / 50 * (cw('spt') - 54);
  for (const v of [0, 10, 20, 30, 40, 50]) {
    line(nx(v), TOP, nx(v), H - 8, '#e4e4e4', 0.5);
    text(String(v), nx(v), TOP - 2, { 'text-anchor': 'middle', 'font-size': 9, fill: '#555' });
  }
  const pts: string[] = [];
  for (const s of m.spt) {
    const y = yd(s.depth + 0.15), x = nx(s.plot);
    svg.appendChild(el('circle', { cx: x, cy: y, r: 3, fill: '#1f5fa8' }));
    text(s.label, x + 6, y + 4, { 'font-size': 10 });
    pts.push(`${x},${y}`);
  }
  if (pts.length > 1) svg.appendChild(el('polyline', { points: pts.join(' '), fill: 'none', stroke: '#1f5fa8', 'stroke-width': 1 }));

  // 観察記事: 前の記事の下端より上にならないよう、重なるときは下へずらす
  let floor = 0;
  for (const n of m.notes) {
    const y1 = Math.max(yd(n.top), floor), ls = wrap(n.text, Math.floor((cw('note') - 8) / 6.5));
    ls.forEach((s, i) => text(s, x0.note + 4, y1 + 12 + i * LH, { 'font-size': 11 }));
    floor = y1 + ls.length * LH + 2;
    line(x0.note, yd(n.bottom), x0.note + cw('note'), yd(n.bottom), '#bbb', 0.5);
  }

  // 試料採取
  for (const s of m.samples) {
    const y1 = yd(s.top), y2 = yd(s.bottom);
    svg.appendChild(el('rect', { x: x0.samp + 6, y: y1, width: 12, height: Math.max(2, y2 - y1), fill: '#e8a54b', stroke: '#8a5a12', 'stroke-width': 0.6 }));
    text(s.no, x0.samp + 22, (y1 + y2) / 2 + 4, { 'font-size': 10 });
  }

  // 孔内水位: 横線と三角の印 (水位があるものだけ。日付ごとに最後のものを実線にする)
  // 【変更 0.695】同じ水位を別の日に測ったものは 1 本の線にし、測定日を並べる (0.680 のレビューの水位のラベルの重なり)
  const ws0 = m.water.filter(w => w.depth !== null);
  const ws: BoringWater[] = [];
  for (const w of ws0) {
    const same = ws.find(x => x.depth === w.depth);
    if (same) { if (w.date) same.date = same.date ? same.date + '、' + w.date : w.date; }
    else ws.push({ ...w });
  }
  ws.forEach((w, i) => {
    const y = yd(w.depth as number), last = i === ws.length - 1;
    line(x0.sym, y, x0.spt, y, '#1c7ed6', last ? 1.4 : 0.8);
    svg.appendChild(el('path', { d: `M${x0.sym + 3} ${y - 9}l8 0l-4 8z`, fill: '#1c7ed6' }));
    const gl = (w.depth as number) < 0 ? 'GL+' + (-(w.depth as number)).toFixed(2) + ' m' : (w.depth as number).toFixed(2) + ' m';   // 【追加 0.695】地表より高い水位
    const label = gl + (w.date ? ' (' + w.date + ')' : '');
    svg.appendChild(el('rect', { x: x0.dens + 1, y: y - 14, width: label.length * 5.6 + 4, height: 12, fill: '#fff', opacity: 0.85 }));
    text(label, x0.dens + 3, y - 4, { 'font-size': 10, fill: '#1c7ed6' });
  });
  return svg;
}

export const BoringDraw = {
  host: null as HTMLElement | null,
  scroll: null as HTMLElement | null,
  model: null as BoringModel | null,
  ppm: PPM_DEF,
  // BED かの判定 (先頭の一部を見る。DOCTYPE の BEDnnnn.DTD か、ボーリング情報の根)
  isBed(head: string) { return /SYSTEM\s+"BED\d+\.DTD"/i.test(head) || /<ボーリング情報[\s>][^]*<標題情報/.test(head); },
  // BED の XML を読んで柱状図を出す。読めない所の知らせを返す
  show(host: HTMLElement, text: string): string[] {
    BoringDraw.dispose();
    host.textContent = '';
    host.classList.add('md-map');
    BoringDraw.host = host;
    const msg = (title: string, body: string) => { noticeBox(host, title, body); };   // 【変更 0.1635】中身は base/prelude の noticeBox
    let m: BoringModel | null | undefined = null;
    try { m = readBoring(text); } catch (e: any) { msg('柱状図にできません', '読み取りに失敗しました。' + (e && e.message ? ' (' + e.message + ')' : '')); return []; }
    if (m === undefined) { msg('柱状図にできません', 'XML として読み取れませんでした。「文字」で中身を確かめてください。'); return []; }
    if (!m) { msg('柱状図にできません', 'ボーリング交換用データ (BED) の形ではありませんでした。「整形」で木の形に戻して確かめてください。'); return []; }
    // 【追加 0.769】深さが有限で、上限 (BORING_DEPTH_M) までのときだけ描く。0.766 までは確かめず、とても大きな深さで目盛りを作り続けて
    // 長く固まった (0.701 のレビューの柱状図深度上限)
    if (!Number.isFinite(m.total) || m.total > BORING_DEPTH_M) {
      msg('柱状図にできません', '深さ ' + (Number.isFinite(m.total) ? m.total.toLocaleString('ja-JP') + ' m' : '(数でない値)') + ' は柱状図に描ける深さ (' + BORING_DEPTH_M.toLocaleString('ja-JP') + ' m まで) を超えています。「整形」で値を確かめてください。');
      return [];
    }
    BoringDraw.model = m;
    const wrapEl = document.createElement('div');
    wrapEl.className = 'bd-wrap';
    const head = document.createElement('div');
    head.className = 'bd-head';
    for (const [k, v] of m.head) {
      const row = document.createElement('div');
      const kk = document.createElement('b');
      kk.textContent = k;
      row.append(kk, document.createTextNode(' ' + v));
      head.appendChild(row);
    }
    const bar = document.createElement('div');
    bar.className = 'bd-bar';
    for (const [label, f] of [['縦を縮める', 1 / 1.25], ['縦を伸ばす', 1.25]] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', () => BoringDraw.zoomBy(f));
      bar.appendChild(b);
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '標準に戻す';
    reset.addEventListener('click', () => BoringDraw.fit());
    bar.appendChild(reset);
    const sheet = document.createElement('div');
    sheet.className = 'bd-sheet';
    BoringDraw.scroll = sheet;
    wrapEl.append(head, bar, sheet);
    host.appendChild(wrapEl);
    BoringDraw.ppm = PPM_DEF;
    BoringDraw.redraw();
    const notes: string[] = [];
    if (!m.layers.length) notes.push('地層 (工学的地質区分名現場土質名) が入っていません');
    return notes;
  },
  redraw() {
    const m = BoringDraw.model, s = BoringDraw.scroll;
    if (!m || !s) return;
    s.textContent = '';
    s.appendChild(buildSvg(m, BoringDraw.ppm));
  },
  zoomBy(f: number) {
    BoringDraw.ppm = Math.max(PPM_MIN, Math.min(PPM_MAX, BoringDraw.ppm * f));
    BoringDraw.redraw();
  },
  fit() {
    BoringDraw.ppm = PPM_DEF;
    BoringDraw.redraw();
  },
  dispose() {
    if (BoringDraw.host) BoringDraw.host.classList.remove('md-map');
    BoringDraw.host = null;
    BoringDraw.scroll = null;
    BoringDraw.model = null;
  }
};
