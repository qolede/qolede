// =================================================================================================
// 【追加 0.1074】点群と設計面 (LandXML の TIN) を比べる欄 (作者の依頼「CloudCompare のような機能を」の 4 本目、出来形のヒートマップ)
//   ・成果品の中の LandXML (根が LandXML の .xml) か、手元のファイルを選び、その中の面 (Surface) を 1 つ選ぶ
//   ・点ごとに「点の高さ − 面の高さ」を計算し、規格値 (±) で色を付ける (内は青〜緑〜赤、外は紺・赤紫、面の外は灰色)
//   ・集計: 数・平均・標準偏差・最大・最小・規格値の内の割合。升 (1 m など) ごとに平均した集計。ヒストグラム。CSV で保存
//   ・点群の x・y が面の (東, 北) と入れ替わっている (測量の X=北・Y=東) かは、面に入る点の数で自動で決める
// 画面の点群 (PointView) とは CompareHost でつなぐ。計算は少しずつ行い、画面を止めない。
// =================================================================================================
import { AppState } from '../../base/app-state';
import type { PointSet } from './point-read';
import { TinIndex, detectFlip, diffRgb, diffStats, diffStatsCsv, surfaceDiffRange, surfaceMesh } from './point-compare';
import type { DiffStats } from './point-compare';
import { readLandXmlSurfaces } from '../landxml/landxml-draw';
import type { LandXmlSurface } from '../landxml/landxml-draw';
import { fmtLen } from './point-measure';

export interface CompareHost {
  ps: PointSet;
  unit: string;
  /** 描いている点か (隠した分類など)。全部なら null */
  shown(): ((i: number) => boolean) | null;
  /** 差を点に渡す (null は比べるのをやめる) */
  apply(diff: Float32Array | null): void;
  /** 規格値・見せ方が変わった */
  changed(): void;
  /** 面を描く (null は消す) */
  mesh(m: { v: Float32Array; i: Uint32Array } | null): void;
  close(): void;
}

const TOLS = [0.01, 0.02, 0.03, 0.05, 0.1, 0.2, 0.5];
const CELLS = [0, 0.5, 1, 2, 5, 10];

export class ComparePanel {
  el: HTMLElement;
  tol = 0.05;
  show = 0;            // 0 すべて・1 面の外を隠す・2 規格値の外だけ
  cell = 1;
  drawMesh = true;
  diff: Float32Array | null = null;
  stats: DiffStats | null = null;
  title = '';
  idx: TinIndex | null = null;
  flip = false;
  surfaces: LandXmlSurface[] = [];
  private gen = 0;
  private src: HTMLSelectElement;
  private surfSel: HTMLSelectElement;
  private status: HTMLElement;
  private statsEl: HTMLElement;
  private hist: HTMLCanvasElement;
  private csvBtn: HTMLButtonElement;
  private cands: File[] = [];
  private k = -1;   // 選んだ面

  constructor(parent: HTMLElement, private host: CompareHost) {
    const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) => {
      const e = document.createElement(tag);
      if (text !== undefined) e.textContent = text;
      if (cls) e.className = cls;
      return e;
    };
    const el = mk('div', undefined, 'pv-panel pv-cmp');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', '設計面と比べる');
    const head = mk('div', undefined, 'pv-panel-head');
    const close = mk('button', '閉じる', 'pv-panel-close'); close.type = 'button';
    close.title = '比べるのをやめる (色は元に戻す)';
    close.addEventListener('click', () => this.host.close());
    head.append(mk('span', '設計面と比べる (出来形)'), close);
    el.appendChild(head);
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.host.close(); } else if (e.key.startsWith('Arrow')) e.stopPropagation(); });

    const s1 = mk('div', undefined, 'pv-sec');
    s1.appendChild(mk('div', '設計面 (LandXML の面)', 'pv-sec-title'));
    const src = mk('select'); src.title = '比べる LandXML のファイル'; src.setAttribute('aria-label', '比べる LandXML のファイル');
    this.src = src;
    const pick = mk('button', 'ファイルを選ぶ…'); pick.type = 'button'; pick.title = '手元の LandXML (.xml) を選ぶ';
    const fin = mk('input'); fin.type = 'file'; fin.accept = '.xml,.XML'; fin.hidden = true;
    pick.addEventListener('click', () => fin.click());
    fin.addEventListener('change', () => { const f = fin.files && fin.files[0]; if (f) { this.addCand(f, true); void this.load(f); } });
    const r1 = mk('div', undefined, 'pv-row'); r1.append(src, pick, fin);
    const surfSel = mk('select'); surfSel.title = '比べる面'; surfSel.setAttribute('aria-label', '比べる面'); surfSel.hidden = true;
    this.surfSel = surfSel;
    surfSel.addEventListener('change', () => this.useSurface(Number(surfSel.value)));
    const status = mk('div', '', 'pv-cmp-status'); status.setAttribute('role', 'status');
    this.status = status;
    s1.append(r1, surfSel, status);
    el.appendChild(s1);
    src.addEventListener('change', () => { const f = this.cands[Number(src.value)]; if (f) void this.load(f); });

    const s2 = mk('div', undefined, 'pv-sec');
    s2.appendChild(mk('div', '見せ方', 'pv-sec-title'));
    const tolSel = mk('select'); tolSel.title = '規格値 (± の幅。内は青〜緑〜赤、外は紺・赤紫)'; tolSel.setAttribute('aria-label', '規格値');
    for (const t of TOLS) { const o = mk('option', '規格値 ±' + Math.round(t * 1000) + ' mm'); o.value = String(t); if (t === this.tol) o.selected = true; tolSel.appendChild(o); }
    tolSel.addEventListener('change', () => { this.tol = Number(tolSel.value); this.refresh(); this.host.changed(); });
    const cellSel = mk('select'); cellSel.title = '平面の升ごとに差を平均して数える (出来形の面管理の升)'; cellSel.setAttribute('aria-label', '集計の升');
    for (const c of CELLS) { const o = mk('option', c ? '升 ' + c + ' m' : '升なし'); o.value = String(c); if (c === this.cell) o.selected = true; cellSel.appendChild(o); }
    cellSel.addEventListener('change', () => { this.cell = Number(cellSel.value); this.refresh(); });
    const showSel = mk('select'); showSel.title = '描く点'; showSel.setAttribute('aria-label', '描く点');
    for (const [v, t] of [['0', 'すべての点'], ['1', '面の外を隠す'], ['2', '規格値の外だけ']]) { const o = mk('option', t); o.value = v; showSel.appendChild(o); }
    showSel.addEventListener('change', () => { this.show = Number(showSel.value); this.host.changed(); });
    const ml = mk('label', undefined, 'pv-row');
    const mc = mk('input'); mc.type = 'checkbox'; mc.checked = this.drawMesh;
    mc.addEventListener('change', () => { this.drawMesh = mc.checked; this.pushMesh(); });
    ml.append(mc, document.createTextNode('設計面を薄く描く'));
    const r2 = mk('div', undefined, 'pv-row'); r2.append(tolSel, cellSel);
    s2.append(r2, showSel, ml);
    el.appendChild(s2);

    const s3 = mk('div', undefined, 'pv-sec');
    const t3 = mk('div', undefined, 'pv-sec-title pv-row');
    const csv = mk('button', 'CSV'); csv.type = 'button'; csv.title = '集計とヒストグラムを CSV で保存する'; csv.disabled = true;
    csv.addEventListener('click', () => this.saveCsv());
    this.csvBtn = csv;
    t3.append(mk('span', '差 (点 − 面) の集計'), csv);
    const statsEl = mk('div', '', 'pv-cmp-stats');
    this.statsEl = statsEl;
    const hist = mk('canvas', undefined, 'pv-cmp-hist'); hist.setAttribute('aria-hidden', 'true'); hist.hidden = true;
    this.hist = hist;
    s3.append(t3, statsEl, hist);
    el.appendChild(s3);
    parent.appendChild(el);
    this.el = el;
    void this.findCands();
  }

  /** 成果品の中の LandXML を探して選択欄に並べる。1 つだけならそれを読む */
  private async findCands() {
    const my = this.gen;
    const files: File[] = [];
    let sniffed = 0;
    for (const r of AppState.files) {
      const f = r.file;
      if (!f || !/\.xml$/i.test(f.name)) continue;
      if (f.xmlRoot && f.xmlRoot !== '#large') { if (f.xmlRoot === 'LandXML') files.push(f); continue; }
      if (sniffed++ > 400) continue;   // 根が分からない XML は頭だけ読む (多すぎるときは打ち切る)
      try { if (/<LandXML[\s>]/.test(await f.slice(0, 4096).text())) files.push(f); } catch { /* 読めないものは除く */ }
      if (my !== this.gen) return;
    }
    for (const f of files) this.addCand(f, false);
    if (!this.cands.length) { this.status.textContent = '成果品の中に LandXML が見つかりません。「ファイルを選ぶ…」で選んでください'; this.syncSrc(); return; }
    this.syncSrc();
    if (this.cands.length === 1 && !this.idx) { this.src.value = '0'; void this.load(this.cands[0]); }
    else if (!this.idx) this.status.textContent = '比べる LandXML を選んでください';
  }
  private addCand(f: File, select: boolean) {
    let k = this.cands.indexOf(f);
    if (k < 0) { this.cands.push(f); k = this.cands.length - 1; }
    this.syncSrc();
    if (select) this.src.value = String(k);
  }
  private syncSrc() {
    const cur = this.src.value;
    this.src.textContent = '';
    const o0 = document.createElement('option'); o0.value = ''; o0.textContent = this.cands.length ? 'LandXML を選ぶ' : '(LandXML なし)';
    this.src.appendChild(o0);
    this.cands.forEach((f, k) => {
      const o = document.createElement('option'); o.value = String(k);
      o.textContent = (f as File & { customPath?: string }).customPath || f.name;
      this.src.appendChild(o);
    });
    this.src.value = cur;
  }

  /** LandXML を読み、面を選ぶ */
  async load(f: File) {
    const my = ++this.gen;
    const alive = () => my === this.gen;
    this.k = -1;
    this.surfSel.hidden = true;
    this.status.textContent = f.name + ' を読んでいます';
    let list: LandXmlSurface[] | null;
    try {
      list = await readLandXmlSurfaces(f, alive, fr => { if (alive()) this.status.textContent = f.name + ' を読んでいます ' + Math.round(fr * 100) + '%'; });
    } catch (e) {
      if (alive()) this.status.textContent = f.name + ' を読めません: ' + (e instanceof Error ? e.message : String(e));
      return;
    }
    if (!alive() || !list) return;
    if (!list.length) { this.status.textContent = f.name + ' には面 (Surface の三角形) がありません'; return; }
    this.surfaces = list;
    this.title = f.name;
    this.surfSel.textContent = '';
    list.forEach((s, k) => {
      const o = document.createElement('option'); o.value = String(k);
      o.textContent = s.name + ' (三角形 ' + (s.tri.length / 3).toLocaleString() + ')';
      this.surfSel.appendChild(o);
    });
    this.surfSel.hidden = list.length < 2;
    // 面が複数なら「計画」「設計」の名のものを先に (無ければ最初)
    let k0 = list.findIndex(s => /計画|設計|design|final|plan/i.test(s.name));
    if (k0 < 0) k0 = 0;
    this.surfSel.value = String(k0);
    await this.useSurface(k0);
  }
  /** 選んだ面との差を計算する */
  async useSurface(k: number) {
    const s = this.surfaces[k];
    if (!s) return;
    const my = ++this.gen;
    const alive = () => my === this.gen;
    this.k = k;
    const ps = this.host.ps;
    const name = this.title + ' ・ ' + s.name;
    this.status.textContent = name + ' と比べています';
    await new Promise(r => setTimeout(r, 0));
    if (!alive()) return;
    const idx = new TinIndex(s.pts, s.tri);
    const fl = detectFlip(ps.pos, ps.n, ps.org, idx);
    if (!fl.hits) {
      this.status.textContent = name + ' は点群と重なりません (座標系か場所が違うようです)';
      this.idx = null; this.diff = null; this.stats = null; this.host.apply(null); this.host.mesh(null); this.refresh();
      return;
    }
    const out = new Float32Array(ps.n);
    const STEP = 1 << 18;
    for (let i = 0; i < ps.n; i += STEP) {
      surfaceDiffRange(ps.pos, ps.org, idx, fl.flip, out, i, Math.min(ps.n, i + STEP));
      if (i + STEP < ps.n) {
        this.status.textContent = name + ' と比べています ' + Math.round(i / ps.n * 100) + '%';
        await new Promise(r => setTimeout(r, 0));
        if (!alive()) return;
      }
    }
    this.idx = idx; this.flip = fl.flip; this.diff = out;
    this.title = name;
    this.status.textContent = name + (fl.flip ? ' (点群の X を北・Y を東として重ねました)' : '');
    this.host.apply(out);
    this.pushMesh();
    this.refresh();
  }
  private pushMesh() {
    const s = this.surfaces[this.k];
    this.host.mesh(this.drawMesh && s && this.idx ? surfaceMesh(s.pts, s.tri, this.host.ps.org, this.flip) : null);
  }
  /** 原点からの差の (x, y) での面の高さ (原点からの差)。面の外・比べていなければ NaN */
  zAt(x: number, y: number): number {
    const idx = this.idx, o = this.host.ps.org;
    if (!idx) return NaN;
    const X = x + o[0], Y = y + o[1];
    return (this.flip ? idx.zAt(Y, X) : idx.zAt(X, Y)) - o[2];
  }

  /** 集計とヒストグラムを描き直す (規格値・升・見せる分類が変わったとき) */
  refresh() {
    const d = this.diff, ps = this.host.ps, U = ' ' + this.host.unit;
    this.statsEl.textContent = '';
    this.hist.hidden = !d;
    this.csvBtn.disabled = !d;
    if (!d) { this.stats = null; return; }
    const st = diffStats(d, ps.n, this.tol, this.cell, ps.pos, this.host.shown());
    this.stats = st;
    const sg = (v: number) => { const r = Math.round(v * 1000) / 1000; return (r > 0 ? '+' : r < 0 ? '−' : '') + fmtLen(Math.abs(r), 3); };
    const pc = (a: number, b: number) => b ? (Math.round(a / b * 1000) / 10).toLocaleString() + ' %' : '—';
    const lines = [
      '比べた点 ' + st.n.toLocaleString() + (st.outside ? ' ・ 面の外 ' + st.outside.toLocaleString() : ''),
      st.n ? '平均 ' + sg(st.mean) + U + ' ・ 標準偏差 ' + fmtLen(st.sd, 3) + U : '面の上の点がありません',
      st.n ? '最小 ' + sg(st.min) + ' ・ 最大 ' + sg(st.max) + U : '',
      st.n ? '規格値 ±' + Math.round(this.tol * 1000) + ' mm の内 ' + pc(st.within, st.n) + ' (' + st.within.toLocaleString() + ' 点)' : ''
    ];
    if (st.cells && st.cells.n) lines.push('升 ' + st.cells.size + ' m の平均: ' + st.cells.n.toLocaleString() + ' 升 ・ 規格値の内 ' + pc(st.cells.within, st.cells.n) + ' ・ ' + sg(st.cells.min) + ' 〜 ' + sg(st.cells.max) + U);
    for (const l of lines) if (l) { const e = document.createElement('div'); e.textContent = l; this.statsEl.appendChild(e); }
    this.drawHist(st);
  }
  private drawHist(st: DiffStats) {
    const cv = this.hist, dpr = window.devicePixelRatio || 1, W = 272, H = 74;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const c = cv.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const b = st.hist.bins, B = b.length, top = 4, bot = H - 16, bw = (W - 8) / B;
    let mx = 1;
    for (let k = 0; k < B; k++) if (b[k] > mx) mx = b[k];
    const w = (st.hist.hi - st.hist.lo) / B;
    for (let k = 0; k < B; k++) {
      const h = b[k] / mx * (bot - top);
      const [r, g, bl] = diffRgb(st.hist.lo + (k + 0.5) * w, st.tol);
      c.fillStyle = 'rgb(' + r + ',' + g + ',' + bl + ')';
      c.fillRect(4 + k * bw, bot - h, Math.max(1, bw - 1), h);
    }
    const ink = getComputedStyle(this.el).color || '#ccc';
    c.strokeStyle = ink; c.fillStyle = ink; c.lineWidth = 1; c.font = '10px sans-serif'; c.textBaseline = 'top';
    const xOf = (v: number) => 4 + (v - st.hist.lo) / (st.hist.hi - st.hist.lo) * (W - 8);
    for (const [v, t] of [[-st.tol, '−' + Math.round(st.tol * 1000)], [0, '0'], [st.tol, '+' + Math.round(st.tol * 1000)]] as [number, string][]) {
      const x = Math.round(xOf(v)) + 0.5;
      c.beginPath(); c.moveTo(x, top); c.lineTo(x, bot + 2); c.stroke();
      c.textAlign = 'center'; c.fillText(t, x, bot + 3);
    }
    c.textAlign = 'right'; c.fillText('mm', W - 2, bot + 3);
  }
  private saveCsv() {
    if (!this.stats) return;
    const blob = new Blob(['﻿' + diffStatsCsv(this.stats, this.host.unit, this.title)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '設計面との差の集計.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  dispose() {
    this.gen++;
    this.el.remove();
    this.diff = null; this.idx = null; this.surfaces = []; this.stats = null;
  }
}
