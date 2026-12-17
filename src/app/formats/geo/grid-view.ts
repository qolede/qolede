// =================================================================================================
// 【追加 0.958】グリッドデータの段彩の図と 3D (GridView)。読み取りは formats/geo/grid-read.ts
//   ・段彩: 高さを色 (低い緑 → 黄 → 茶 → 高い白) で塗り、北西の光の陰影 (起伏) を重ねる。等高線 (升の境で値の段が変わる所) も描ける。
//     ドラッグで移動、ホイール・指の広げ縮めで拡大縮小。指した升の座標と高さを出す。色の帯 (凡例) に高さの範囲。
//   ・3D: 升の中心を頂点にした三角形の面を Gl3d (formats/landxml/landxml-gl。LandXML の面と同じ部品) で描く。多い升は間引く。高さの倍率を選べる。
//   ・地図に重ねる: formats/geo/geo-overlay の kind 'grid' (操作盤の「地図」)。段彩の画像を 3 隅で置く。
//   ・経緯度の格子は、升の東西・南北の長さ (m) を格子の真ん中の緯度で見積もって、図の縦横比と陰影・3D に使う。
//   ・どこへも送らない (地図の背景の画像を除く)。中身は textContent で作る。
// =================================================================================================
import { FormatError, errorKind, failText } from '../../../common/errors';
import { GRID_3D_CELLS, GRID_FILE_BYTES, GRID_VIEW_PX } from '../../../common/limits';
import { WheelZoomDir } from '../../base/view-prefs';
import { Busy } from '../../base/busy';
import { Reopen } from '../../shell/unsupported';
import { detectEncodingAndReadText } from '../../delivery/file-kinds';
import { Gl3d } from '../landxml/landxml-gl';
import type { GlTin, Scene } from '../landxml/landxml-gl';
import { PanelPlace } from '../../shell/panel-place';
import { GridRead, XyzGrid } from './grid-read';
import type { GridData, GridKind } from './grid-read';
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ
import { streamBytes } from '../../../common/reader-context';   // 【追加 0.1632】
import { htmlButton } from '../../../common/html';   // 【追加 0.1733】
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
import { yieldToMain } from '../../../common/yield-main';   // 【追加 0.3756】K9

// ---- 色・陰影 (DOM に触れない。試験から呼ぶ) ----
const STOPS: [number, number, number, number][] = [
  [0.00, 46, 120, 70], [0.20, 110, 170, 85], [0.40, 200, 210, 120], [0.60, 225, 190, 110], [0.80, 170, 120, 80], [1.00, 245, 242, 238]
];
function rampColor(t: number): [number, number, number] {
  if (!(t > 0)) t = 0; else if (t > 1) t = 1;
  for (let i = 1; i < STOPS.length; i++) {
    const b = STOPS[i];
    if (t <= b[0]) {
      const a = STOPS[i - 1], k = (t - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
    }
  }
  const l = STOPS[STOPS.length - 1];
  return [l[1], l[2], l[3]];
}
/** 升の東西・南北の長さ (m)。経緯度は格子の真ん中の緯度で見積もる */
export function cellMeters(g: GridData): [number, number] {
  const ax = Math.hypot(g.aff.a, g.aff.d), ay = Math.hypot(g.aff.b, g.aff.e);
  if (g.crs.kind !== 'geo') return [ax, ay];
  const lat = (g.aff.f + g.aff.e * g.ny / 2) * Math.PI / 180;
  return [ax * 111320 * Math.cos(lat), ay * 110574];
}
/** 等高線の間隔のきりのよい値 (範囲を 15〜40 ほどに分ける) */
export function niceStep(range: number): number {
  if (!(range > 0)) return 1;
  const raw = range / 25, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
export interface ShadeOpts { lo: number; hi: number; shade: boolean; contour: number; stride: number }
/** 段彩の画像 (RGBA)。stride 升に 1 画素。値なしは透明 */
export function gridShade(g: GridData, o: ShadeOpts): { w: number; h: number; rgba: Uint8ClampedArray } {
  const s = Math.max(1, Math.floor(o.stride));
  const w = Math.ceil(g.nx / s), h = Math.ceil(g.ny / s);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const { nx, z } = g;
  // 間引いた格子 (s 個に 1 つ) の (u, v) の高さ (端は最後の格子)
  const at = (u: number, v: number) => z[Math.min(g.ny - 1, v * s) * nx + Math.min(nx - 1, u * s)];
  const span = o.hi - o.lo || 1;
  const [mx, my] = cellMeters(g);
  const ex = 2 * mx * s, ey = 2 * my * s;
  // 光: 北西から、高さ 45°
  const lx = -Math.SQRT1_2 * Math.SQRT1_2, ly = Math.SQRT1_2 * Math.SQRT1_2, lz = Math.SQRT1_2;
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      const c = at(u, v), p = (v * w + u) * 4;
      if (c !== c) continue;
      let [r, gg, b] = rampColor((c - o.lo) / span);
      if (o.shade) {
        let zl = at(Math.max(0, u - 1), v), zr = at(Math.min(w - 1, u + 1), v), zu = at(u, Math.max(0, v - 1)), zd = at(u, Math.min(h - 1, v + 1));
        if (zl !== zl) zl = c; if (zr !== zr) zr = c; if (zu !== zu) zu = c; if (zd !== zd) zd = c;
        // 法線 (東 x・北 y・上 z)。v は南へ増える
        const nxv = -(zr - zl) / ex, nyv = (zd - zu) / ey;   // 画面の y は南向き。北 (zu) が高いと北向きの面 (光の当たらない側)
        const k = (nxv * lx + nyv * ly + lz) / Math.sqrt(nxv * nxv + nyv * nyv + 1);
        const f = 0.45 + 0.65 * Math.max(0, k);
        r *= f; gg *= f; b *= f;
      }
      if (o.contour > 0) {
        const band = Math.floor(c / o.contour);
        const cr = u + 1 < w ? at(u + 1, v) : c, cd = v + 1 < h ? at(u, v + 1) : c;
        if ((cr === cr && Math.floor(cr / o.contour) !== band) || (cd === cd && Math.floor(cd / o.contour) !== band)) { r *= 0.45; gg *= 0.4; b *= 0.35; }
      }
      rgba[p] = r; rgba[p + 1] = gg; rgba[p + 2] = b; rgba[p + 3] = 255;
    }
  }
  return { w, h, rgba };
}
/** 座標 (x 東, y 北) の升の値 (外・値なしは null。回転の無い格子) */
export function gridSample(g: GridData, x: number, y: number): number | null {
  const u = Math.floor((x - g.aff.c) / g.aff.a), v = Math.floor((y - g.aff.f) / g.aff.e);
  if (!(u >= 0 && v >= 0 && u < g.nx && v < g.ny)) return null;
  const c = g.z[v * g.nx + u];
  return c === c ? c : null;
}
/** 3D の面 (升の中心を頂点に、4 隅の値がそろう升を 2 つの三角形に)。頂点は (東 m, -(北 m), 高さ - 最低) */
export function gridMesh(g: GridData, stride: number): { tin: GlTin; w: number; h: number } {
  const s = Math.max(1, Math.floor(stride));
  const w = Math.ceil(g.nx / s), h = Math.ceil(g.ny / s);
  const [mx, my] = cellMeters(g);
  const pos = new Float32Array(w * h * 3);
  const zb = g.zmin === g.zmin ? g.zmin : 0;
  const val = (u: number, v: number) => g.z[Math.min(g.ny - 1, v * s) * g.nx + Math.min(g.nx - 1, u * s)];
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const p = (v * w + u) * 3, c = val(u, v);
    pos[p] = (u * s + 0.5) * mx; pos[p + 1] = (v * s + 0.5) * my; pos[p + 2] = c === c ? c - zb : 0;
  }
  const idx: number[] = [];
  let tris = 0;
  const ok = (u: number, v: number) => { const c = val(u, v); return c === c; };
  const out = new Uint32Array(Math.max(0, (w - 1) * (h - 1) * 6));
  for (let v = 0; v + 1 < h; v++) for (let u = 0; u + 1 < w; u++) {
    const a = v * w + u, b = a + 1, c = a + w, d = c + 1;
    const oa = ok(u, v), ob = ok(u + 1, v), oc = ok(u, v + 1), od = ok(u + 1, v + 1);
    if (oa && ob && oc) { out[tris * 3] = a; out[tris * 3 + 1] = b; out[tris * 3 + 2] = c; tris++; }
    if (ob && od && oc) { out[tris * 3] = b; out[tris * 3 + 1] = d; out[tris * 3 + 2] = c; tris++; }
  }
  void idx;
  const zr = g.zmax === g.zmax ? Math.max(g.zmax - zb, 1e-6) : 1;
  return { tin: { pos, idx: out.subarray(0, tris * 3), zmin: 0, zmax: zr, nPts: w * h, nTri: tris }, w, h };
}

// -------------------------------------------------------------------------------------------------
// 読み込み (ファイルごとに覚える。地図の重ね描きと同じものを使う)
// -------------------------------------------------------------------------------------------------
interface GridCacheEntry { p: Promise<GridData>; alive: () => boolean; done: boolean }
const cache = new WeakMap<Blob, Map<string, GridCacheEntry>>();
/** 文字のグリッドを流し読みする (X・Y・Z) */
async function readXyz(file: Blob, swap: boolean, alive: () => boolean, progress?: (f: number) => void): Promise<GridData> {
  const c = new XyzGrid();
  c.swap = swap;
  const dec = new TextDecoder('utf-8');
  let got = 0, last = 0;
  // 【変更 0.1632】片ずつ読む繰り返しは common/reader-context の streamBytes (0.1631 までは同じ繰り返しをここに書いていた)
  const ok = await streamBytes(file, async value => {
    if (!alive()) return false;
    got += value.length;
    c.push(dec.decode(value, { stream: true }), false);
    if (got - last > 8 << 20) { last = got; if (progress) progress(got / (file.size || 1)); await yieldToMain(); }
  });
  if (!ok) throw new FormatError('止めました');
  c.push(dec.decode(), true);
  const g = c.finish();
  if (!g) throw new FormatError(c.why || '点が等間隔の格子に並んでいません');
  return g;
}
// 格子のファイルを読む (同じファイル・同じ読み方は 1 度だけ。読み途中のものは待つ)
export async function readGridFile(file: File, kind: GridKind, opts: { swap?: boolean; alive?: () => boolean; progress?: (f: number) => void } = {}): Promise<GridData> {
  const key = kind + (opts.swap ? ':swap' : '');
  let m = cache.get(file);
  if (!m) cache.set(file, m = new Map());
  let ent = m.get(key);
  // 【修正 0.964】読み途中のものを最初に頼んだ側がやめていたら (alive が偽)、その読み取りは「止めました」で終わるので、新しく読み直す。
  // 0.963 は後から頼んだ側にも「止めました」を返した (0.963 のレビュー G-14)
  if (ent && !ent.done && !ent.alive()) ent = undefined;
  if (!ent) {
    const alive = opts.alive || (() => true);
    const e: GridCacheEntry = { p: null as unknown as Promise<GridData>, alive, done: false };
    e.p = (async () => {
      if (kind === 'xyz') return readXyz(file, !!opts.swap, alive, opts.progress);
      if (file.size > GRID_FILE_BYTES) throw new FormatError('大きすぎます (' + mbText(file.size) + '。' + mbText(GRID_FILE_BYTES) + ' まで)');
      const text = await detectEncodingAndReadText(file);
      return GridRead.parse(text, kind);
    })();
    ent = e;
    m.set(key, e);
    e.p.then(() => { e.done = true; }, () => { if (m!.get(key) === e) m!.delete(key); });   // 失敗は覚えない (読み直せるように)
  }
  return ent.p;
}
/** ファイルの頭からグリッドデータの種類を見る (地図の候補探しにも使う) */
export async function sniffGridFile(file: Blob, name: string): Promise<GridKind | null> {
  const ext = (/\.([^.]+)$/.exec(name) || ['', ''])[1].toLowerCase();
  if (!['xml', 'gml', 'asc', 'grd', 'txt', 'csv', 'tsv', 'tab', 'xyz', 'dat'].includes(ext)) return null;
  const u8 = new Uint8Array(await file.slice(0, ext === 'xml' || ext === 'gml' ? 65536 : 16384).arrayBuffer());
  return GridRead.sniff(ext, new TextDecoder('utf-8').decode(u8));
}

// -------------------------------------------------------------------------------------------------
const fmt = (v: number, d = 2) => v.toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d });
export const GridView = {
  gen: 0,
  host: null as HTMLElement | null,
  g: null as GridData | null,
  file: null as File | null,
  kind: 'jpgis' as GridKind,
  mode: '2d' as '2d' | '3d',
  shade: true,
  contour: -1,             // -1 自動・0 なし・ほかは間隔 (m)
  swap: false,
  vex: 1,
  // 2D
  canvas: null as HTMLCanvasElement | null,
  img: null as HTMLCanvasElement | null,
  stride: 1,
  aspect: 1,               // 画素の横 / 縦 (m)
  k: 1, ox: 0, oy: 0,
  moved: false,            // 利用者が動かした (大きさが変わっても全体に合わせ直さない)
  raf: 0,
  ro: null as ResizeObserver | null,
  gl: null as Gl3d | null,
  view3: null as HTMLElement | null,
  readout: null as HTMLElement | null,
  legend: null as HTMLElement | null,
  info: null as HTMLElement | null,
  hint: null as HTMLElement | null,
  tools: null as HTMLElement | null,
  onBack: null as (() => void) | null,

  /** host に段彩の図を作って file を読む。back を渡すと「点群」に戻るボタンを出す */
  async show(host: HTMLElement, file: File, kind: GridKind, alive: () => boolean = () => true, back?: () => void): Promise<GridData | null> {
    GridView.dispose();
    const my = ++GridView.gen;
    const live = () => GridView.gen === my && alive();
    GridView.file = file; GridView.kind = kind; GridView.onBack = back || null;
    host.textContent = '';
    host.classList.add('pv-host');
    GridView.host = host;
    const wrap = document.createElement('div');
    wrap.className = 'pv-wrap gv-wrap';
    host.appendChild(wrap);
    const busy = Busy.show(wrap, 'グリッドデータを読み込んでいます', { cancel: () => { GridView.gen++; Busy.stopped(wrap, 'グリッドデータの読み込み', Reopen.run ? Reopen.button() : null); } });
    try {
      const g = await readGridFile(file, kind, { swap: GridView.swap, alive: live, progress: f => busy.set(f, '') });
      if (!live()) return null;
      busy.done();
      wrap.textContent = '';
      GridView.build(wrap, g);
      return g;
    } catch (e) {
      if (!live()) return null;
      busy.done();
      wrap.textContent = '';
      const box = document.createElement('div');
      box.className = 'pv-msg';
      const h = document.createElement('div');
      h.className = 'pv-msg-title';
      h.textContent = 'グリッドデータを表示できません';
      const p = document.createElement('div');
      p.textContent = failText('このグリッドデータ', e);
      box.append(h, p);
      if (back) { const b = document.createElement('button'); b.type = 'button'; b.textContent = '点群で見る'; b.addEventListener('click', back); box.appendChild(b); }
      if (Reopen.run && errorKind(e) !== 'format') box.appendChild(Reopen.button());
      wrap.appendChild(box);
      return null;
    }
  },

  /** 【追加 0.1077】作った格子 (点群から作ったものなど) をそのまま出す。back を渡すと「点群」に戻るボタンを出す */
  showData(host: HTMLElement, g: GridData, back?: () => void) {
    GridView.dispose();
    GridView.gen++;
    GridView.file = null; GridView.kind = 'jpgis'; GridView.onBack = back || null;
    host.textContent = '';
    host.classList.add('pv-host');
    GridView.host = host;
    const wrap = document.createElement('div');
    wrap.className = 'pv-wrap gv-wrap';
    host.appendChild(wrap);
    GridView.build(wrap, g);
  },

  // 格子の表示 (段彩の図・凡例・道具の帯・3D の場所) を作る
  build(wrap: HTMLElement, g: GridData) {
    const G = GridView;
    G.g = g;
    const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, title?: string) => {
      const e = document.createElement(tag);
      if (text !== undefined) e.textContent = text;
      if (title) e.title = title;
      return e;
    };
    const btn = htmlButton;   // 【変更 0.1733】common/html の htmlButton (0.1732 までは mk で作る写し)
    const canvas = mk('canvas'); canvas.className = 'pv-canvas gv-canvas';
    canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'グリッドデータの段彩の図');
    wrap.appendChild(canvas);
    G.canvas = canvas;
    const view3 = mk('div'); view3.className = 'gv-3d'; view3.hidden = true; wrap.appendChild(view3); G.view3 = view3;

    const tools = mk('div'); tools.className = 'pv-tools';
    const b2 = btn('段彩', '高さを色と陰影で見る (真上から)', () => G.setMode('2d'));
    const b3 = btn('3D', '面を斜めから見る (ドラッグで回転)', () => G.setMode('3d'));
    b2.dataset.gv = '2d'; b3.dataset.gv = '3d';
    const sh = mk('label', undefined, '起伏の陰影 (北西の光)');
    const shc = mk('input'); shc.type = 'checkbox'; shc.checked = G.shade;
    shc.addEventListener('change', () => { G.shade = shc.checked; G.paint(); });
    sh.append(shc, document.createTextNode('陰影'));
    const ct = mk('select', undefined, '等高線の間隔');
    const auto = niceStep((g.zmax - g.zmin) || 0);
    for (const [v, t] of [['-1', '等高線 自動 (' + auto + ' m)'], ['0', '等高線なし'], ...[0.5, 1, 2, 5, 10, 20, 50, 100].map(x => [String(x), '等高線 ' + x + ' m'])]) { const o = mk('option', t); o.value = v; ct.appendChild(o); }
    ct.value = String(G.contour);
    ct.addEventListener('change', () => { G.contour = Number(ct.value); G.paint(); });
    const vx = mk('select', undefined, '3D の高さの倍率'); vx.hidden = true;
    for (const v of [1, 1.5, 2, 3, 5, 10]) { const o = mk('option', '高さ ×' + v); o.value = String(v); if (v === G.vex) o.selected = true; vx.appendChild(o); }
    vx.addEventListener('change', () => { G.vex = Number(vx.value); if (G.gl) G.gl.setVex(G.vex); });
    tools.append(b2, b3, btn('全体', '全体を見る (0)', () => G.fit()), sh, ct, vx);
    if (G.kind === 'xyz') {
      const sw = mk('label', undefined, '測量の座標 (1 列目が X 北・2 列目が Y 東) のときは入れ替える');
      const swc = mk('input'); swc.type = 'checkbox'; swc.checked = G.swap;
      swc.addEventListener('change', () => { G.swap = swc.checked; if (G.host && G.file) void G.show(G.host, G.file, G.kind, undefined, G.onBack || undefined); });
      sw.append(swc, document.createTextNode('X↔Y'));
      tools.appendChild(sw);
    }
    if (G.onBack) tools.appendChild(btn('点群', '点群の 3D で見る', () => G.onBack && G.onBack()));
    wrap.appendChild(tools);
    G.tools = tools;
    PanelPlace.attach('pv', tools);

    const legend = mk('div'); legend.className = 'gv-legend'; wrap.appendChild(legend); G.legend = legend;
    const readout = mk('div'); readout.className = 'gv-readout'; readout.setAttribute('aria-live', 'off'); readout.hidden = true; wrap.appendChild(readout); G.readout = readout;
    const info = mk('div'); info.className = 'pv-info'; info.setAttribute('role', 'status'); G.info = info;
    const [mx, my] = cellMeters(g);
    const geo = g.crs.kind === 'geo';
    const cell = geo ? fmt(Math.abs(g.aff.a) * 3600, 3) + '″ × ' + fmt(Math.abs(g.aff.e) * 3600, 3) + '″ (約 ' + fmt(mx, 1) + ' m × ' + fmt(my, 1) + ' m)' : fmt(mx, 3) + ' m × ' + fmt(my, 3) + ' m';
    const lines = [
      g.format + ' ・ ' + g.nx.toLocaleString('ja-JP') + ' 列 × ' + g.ny.toLocaleString('ja-JP') + ' 行 ・ 升 ' + cell,
      '高さ ' + (g.valid ? fmt(g.zmin) + ' 〜 ' + fmt(g.zmax) + ' m' : '(値なし)') + ' ・ 値のある升 ' + g.valid.toLocaleString('ja-JP') + ' / ' + (g.nx * g.ny).toLocaleString('ja-JP'),
      '座標系: ' + g.crs.label
    ].concat(g.meta.filter(m => m[0] === '種類' || m[0] === '値の種別').map(m => m[0] + ': ' + m[1])).concat(g.notes);
    if (g.aff.b || g.aff.d) lines.push('升が東西・南北に対して回っています。図は回さずに描いています (地図には正しい向きで重ねます)');
    for (const l of lines) info.appendChild(mk('div', l));
    wrap.appendChild(info);
    const hint = mk('div', 'ドラッグで移動 ・ ホイールで拡大縮小 ・ 0 で全体 ・ 地図に重ねるには右下の操作盤の「地図」');
    hint.className = 'pv-hint'; wrap.appendChild(hint); G.hint = hint;

    G.paint();
    G.fit();
    G.bind(canvas);
    // 画面の大きさが決まってから (変わったときも、動かしていなければ) 全体に合わせる
    G.moved = false;
    G.ro = new ResizeObserver(() => { if (G.mode !== '2d') return; if (!G.moved) G.fit(); else G.schedule(); });
    G.ro.observe(wrap);
    G.setMode(G.mode);
  },
  contourStep(): number {
    const g = GridView.g;
    if (!g) return 0;
    return GridView.contour < 0 ? niceStep(g.zmax - g.zmin) : GridView.contour;
  },
  /** 段彩の画像を作り直す (陰影・等高線を変えたとき) */
  paint() {
    const G = GridView, g = G.g;
    if (!g) return;
    G.stride = Math.max(1, Math.ceil(Math.max(g.nx, g.ny) / GRID_VIEW_PX));
    const step = G.contourStep();
    const im = gridShade(g, { lo: g.zmin, hi: g.zmax, shade: G.shade, contour: step, stride: G.stride });
    const c = G.img || document.createElement('canvas');
    c.width = im.w; c.height = im.h;
    c.getContext('2d')!.putImageData(new ImageData(im.rgba as unknown as Uint8ClampedArray<ArrayBuffer>, im.w, im.h), 0, 0);
    G.img = c;
    const [mx, my] = cellMeters(g);
    G.aspect = mx / my || 1;
    G.renderLegend(step);
    G.schedule();
  },
  // 凡例 (色の帯と高さの数、等高線の間隔) を書き直す
  renderLegend(step: number) {
    const G = GridView, g = G.g, el = G.legend;
    if (!g || !el) return;
    el.textContent = '';
    const bar = document.createElement('canvas');
    bar.width = 16; bar.height = 140; bar.className = 'gv-bar';
    const cx = bar.getContext('2d');
    if (cx) for (let y = 0; y < 140; y++) { const [r, gg, b] = rampColor(1 - y / 139); cx.fillStyle = 'rgb(' + (r | 0) + ',' + (gg | 0) + ',' + (b | 0) + ')'; cx.fillRect(0, y, 16, 1); }
    const lab = document.createElement('div');
    lab.className = 'gv-labs';
    const hi = document.createElement('div'), mid = document.createElement('div'), lo = document.createElement('div');
    hi.textContent = g.valid ? fmt(g.zmax, 1) + ' m' : '';
    mid.textContent = g.valid ? fmt((g.zmax + g.zmin) / 2, 1) : '';
    lo.textContent = g.valid ? fmt(g.zmin, 1) + ' m' : '';
    lab.append(hi, mid, lo);
    const row = document.createElement('div'); row.className = 'gv-legrow'; row.append(bar, lab);
    el.appendChild(row);
    if (step > 0) { const s = document.createElement('div'); s.textContent = '等高線 ' + step + ' m ごと'; el.appendChild(s); }
  },
  // 2D と 3D を切り替える
  setMode(m: '2d' | '3d') {
    const G = GridView;
    G.mode = m;
    if (G.tools) {
      G.tools.querySelectorAll<HTMLElement>('[data-gv]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.gv === m)));
      const sels = G.tools.querySelectorAll('select');
      const vx = sels[sels.length - 1] as HTMLSelectElement | undefined;
      if (vx) vx.hidden = m !== '3d';
    }
    if (G.canvas) G.canvas.hidden = m !== '2d';
    if (G.legend) G.legend.hidden = m !== '2d';   // 3D の面の色は別の並び (formats/landxml/landxml-gl) なので、凡例は段彩だけ
    if (G.readout) G.readout.hidden = true;
    if (G.hint) G.hint.textContent = m === '2d' ? 'ドラッグで移動 ・ ホイールで拡大縮小 ・ 0 で全体 ・ 地図に重ねるには右下の操作盤の「地図」' : 'ドラッグで回転 ・ Shift+ドラッグで移動 ・ ホイールで拡大縮小';
    if (G.view3) G.view3.hidden = m !== '3d';
    if (m === '3d' && !G.gl) G.build3d();
    if (m === '2d') { if (!G.moved) G.fit(); else G.schedule(); } else if (G.gl) { G.gl.measure(); G.gl.schedule(); }
  },
  // 格子から三角形の網を作り 3D で出す (格子が多ければ間引く)
  build3d() {
    const G = GridView, g = G.g, view = G.view3;
    if (!g || !view) return;
    const s = Math.max(1, Math.ceil(Math.sqrt(g.nx * g.ny / GRID_3D_CELLS)));
    const { tin } = gridMesh(g, s);
    const [mx, my] = cellMeters(g);
    const zr = tin.zmax;
    const scene: Scene = { org: [0, 0], zBase: 0, tins: [tin], zr: [0, zr], box: { w: g.nx * mx, h: g.ny * my, z0: 0, z1: zr, x0: 0, y0: -g.ny * my }, lines: [], cg: [], zone: null, datum: '', csText: '' };
    const info = document.createElement('div');
    try {
      const gl = new Gl3d(view, scene, info);
      if (!gl.ok) { gl.dispose(); view.textContent = GlNote.unavailable('3D', gl.err); return; }   // 【変更 0.1017】
      gl.setVex(G.vex);
      G.gl = gl;
      if (s > 1 && G.info) { const d = document.createElement('div'); d.textContent = '3D は ' + s + ' 升に 1 つに間引いて描いています'; G.info.appendChild(d); }
    } catch (e) {
      view.textContent = failText('3D', e, '描画');
    }
  },

  // ---- 2D の表示 ----
  fit() {
    const G = GridView;
    if (G.mode === '3d') { if (G.gl) G.gl.fit(); return; }
    const c = G.canvas, im = G.img;
    if (!c || !im) return;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    G.moved = false;
    const iw = im.width * G.aspect, ih = im.height;
    G.k = Math.min((W - 40) / iw, (H - 40) / ih);
    if (!(G.k > 0)) G.k = 1;
    G.ox = (W - iw * G.k) / 2; G.oy = (H - ih * G.k) / 2;
    G.schedule();
  },
  zoomBy(f: number, cx?: number, cy?: number) {
    const G = GridView;
    if (G.mode === '3d') { if (G.gl) G.gl.zoomBy(f); return; }
    const c = G.canvas;
    if (!c) return;
    const x = cx ?? c.clientWidth / 2, y = cy ?? c.clientHeight / 2;
    G.moved = true;
    const nk = Math.min(4000, Math.max(1e-4, G.k * f));
    const r = nk / G.k;
    G.ox = x - (x - G.ox) * r; G.oy = y - (y - G.oy) * r; G.k = nk;
    G.schedule();
  },
  schedule() {
    const G = GridView;
    if (G.raf) return;
    G.raf = requestAnimationFrame(() => { G.raf = 0; G.draw(); });
  },
  // 段彩の図を、今の倍率と位置で canvas に描く
  draw() {
    const G = GridView, c = G.canvas, im = G.img;
    if (!c || !im || G.mode !== '2d') return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const cx = c.getContext('2d');
    if (!cx) return;
    cx.setTransform(1, 0, 0, 1, 0, 0);
    const bg = getComputedStyle(c).getPropertyValue('--view-panel').trim() || '#1e1e1e';
    cx.fillStyle = bg; cx.fillRect(0, 0, c.width, c.height);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.imageSmoothingEnabled = G.k * dpr < 2;
    cx.drawImage(im, G.ox, G.oy, im.width * G.k * G.aspect, im.height * G.k);
  },
  /** 画面の位置 → 升 (列, 行) */
  cellAt(x: number, y: number): [number, number] | null {
    const G = GridView, g = G.g;
    if (!g) return null;
    const u = Math.floor((x - G.ox) / (G.k * G.aspect) * G.stride), v = Math.floor((y - G.oy) / G.k * G.stride);
    return u >= 0 && v >= 0 && u < g.nx && v < g.ny ? [u, v] : null;
  },
  showReadout(x: number, y: number) {
    const G = GridView, g = G.g, el = G.readout;
    if (!g || !el) return;
    const cl = G.cellAt(x, y);
    if (!cl) { el.hidden = true; return; }
    const [u, v] = cl;
    const val = g.z[v * g.nx + u];
    const px = g.aff.a * (u + 0.5) + g.aff.b * (v + 0.5) + g.aff.c, py = g.aff.d * (u + 0.5) + g.aff.e * (v + 0.5) + g.aff.f;
    const pos = g.crs.kind === 'geo' ? '緯度 ' + py.toFixed(6) + ' ・ 経度 ' + px.toFixed(6) : 'X (北) ' + fmt(py, 3) + ' ・ Y (東) ' + fmt(px, 3);
    el.textContent = pos + ' ・ 高さ ' + (val === val ? fmt(val) + ' m' : '値なし') + ' (列 ' + (u + 1) + '・行 ' + (v + 1) + ')';
    el.hidden = false;
  },
  // 図を動かす・拡大縮小する (マウス・ホイール・2 本指) の受け口をつなぐ
  bind(c: HTMLCanvasElement) {
    const G = GridView;
    const down = new Map<number, [number, number]>();
    let pinch = 0;
    const local = (e: { clientX: number; clientY: number }) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('wheel', e => { e.preventDefault(); if (!e.deltaY) return; const [x, y] = local(e); G.zoomBy(WheelZoomDir.isZoomIn(e.deltaY) ? 1.25 : 1 / 1.25, x, y); }, { passive: false });
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); down.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
    c.addEventListener('pointermove', e => {
      const p = down.get(e.pointerId);
      if (!p) { const [x, y] = local(e); G.showReadout(x, y); return; }
      const dx = e.clientX - p[0], dy = e.clientY - p[1];
      down.set(e.pointerId, [e.clientX, e.clientY]);
      if (down.size === 1) { G.ox += dx; G.oy += dy; G.moved = true; G.schedule(); }
      else if (down.size === 2) {
        const [a, b] = Array.from(down.values());
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const r = c.getBoundingClientRect();
        if (pinch > 0 && d > 0) G.zoomBy(d / pinch, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
        pinch = d;
        G.ox += dx / 2; G.oy += dy / 2; G.schedule();
      }
    });
    const up = (e: PointerEvent) => { down.delete(e.pointerId); pinch = 0; if (e.pointerType !== 'mouse') { const [x, y] = local(e); G.showReadout(x, y); } };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { if (!down.size && G.readout) G.readout.hidden = true; });
  },
  dispose() {
    const G = GridView;
    G.gen++;
    if (G.raf) cancelAnimationFrame(G.raf);
    G.raf = 0;
    if (G.ro) { G.ro.disconnect(); G.ro = null; }
    if (G.gl) { G.gl.dispose(); G.gl = null; }
    if (G.host) G.host.classList.remove('pv-host');
    G.host = null; G.g = null; G.canvas = null; G.img = null; G.view3 = null; G.readout = null; G.legend = null; G.info = null; G.hint = null; G.tools = null;
  }
};
