// =================================================================================================
// 【追加 0.1074】点群と設計面 (LandXML の TIN) を比べる欄 (作者の依頼「CloudCompare のような機能を」の 4 本目、出来形のヒートマップ)
//   ・成果品の中の LandXML (根が LandXML の .xml) か、手元のファイルを選び、その中の面 (Surface) を 1 つ選ぶ
//   ・点ごとに「点の高さ − 面の高さ」を計算し、規格値 (±) で色を付ける (内は青〜緑〜赤、外は紺・赤紫、面の外は灰色)
//   ・集計: 数・平均・標準偏差・最大・最小・規格値の内の割合。升 (1 m など) ごとに平均した集計。ヒストグラム。CSV で保存
//   ・点群の x・y が面の (東, 北) と入れ替わっている (測量の X=北・Y=東) かは、面に入る点の数で自動で決める
//   ・【追加 0.1075】相手に別の点群 (前の測量など) も選べる。点ごとに「点の高さ − 相手の点群の升の高さの平均」(高さの差)
//   ・【追加 0.1142】相手が点群のときは、比べ方に「最も近い点との距離 (3D、C2C)」も選べる (壁・構造物など、真上から見て重なる所)
//   ・【追加 0.1075】土量: 升ごとに今の点群の平均と相手 (面・点群) の高さの差から、盛土・切土の体積と面積
// 画面の点群 (PointView) とは CompareHost でつなぐ。計算は少しずつ行い、画面を止めない。
// =================================================================================================
import { downloadBlob } from '../../../common/dispose';
import { AppState } from '../../base/app-state';
import { PointRead } from './point-read';
import type { PointSet } from './point-read';
import { HeightGrid, NearIndex, TinIndex, autoCell, c2cRun, cellOrder, cloudDiffRun, detectFlip, diffRgb, diffStats, diffStatsCsv, isNoDiff, surfaceDiffRun, surfaceMesh, volumeBetween } from './point-compare';
import type { DiffStats, Volume } from './point-compare';
import { readLandXmlSurfaces } from '../landxml/landxml-draw';
import type { LandXmlSurface } from '../landxml/landxml-draw';
import { fmtPointLen } from './point-measure';
import { htmlEl } from '../../../common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { yieldToMain } from '../../../common/yield-main';   // 【追加 0.3756】K9

export interface CompareHost {   // 比べる欄が、点群の表示から受け取るもの
  ps: PointSet;
  file: File | null;   // 【追加 0.1075】今の点群のファイル (相手の候補から除く)
  unit: string;
  /* 描いている点か (隠した分類など)。全部なら null */
  shown(): ((i: number) => boolean) | null;
  /* 【追加 0.1075】隠した分類 (相手の点群にも当てる) */
  hidden(): ReadonlySet<number>;
  /* 差を点に渡す (null は比べるのをやめる) */
  apply(diff: Float32Array | null): void;
  /* 規格値・見せ方が変わった */
  changed(): void;
  /* 面を描く (null は消す) */
  mesh(m: { v: Float32Array; i: Uint32Array } | null): void;
  close(): void;
}

const TOLS = [0.01, 0.02, 0.03, 0.05, 0.1, 0.2, 0.5];
const CELLS = [0, 0.5, 1, 2, 5, 10];

// 点群を設計面 (LandXML) や別の点群と比べる欄 (規格値・色分け・升の大きさ・ヒストグラム・土量)
export class ComparePanel {
  el: HTMLElement;
  tol = 0.05;
  show = 0;            // 0 すべて・1 面の外を隠す・2 規格値の外だけ
  cell = 1;
  drawMesh = true;
  diff: Float32Array | null = null;
  stats: DiffStats | null = null;
  vol: Volume | null = null;
  ref: PointSet | null = null;        // 【追加 0.1075】相手の点群
  refGrid: HeightGrid | null = null;
  private refKey = '';                // 相手の升を作ったときの隠した分類
  method: 'z' | 'c2c' = 'z';          // 【追加 0.1142】相手が点群のときの比べ方
  private methodSel: HTMLSelectElement | null = null;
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
  private cands: { f: File; kind: 'landxml' | 'points' }[] = [];
  private k = -1;   // 選んだ面
  private meshRow: HTMLElement;

  private host: CompareHost;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(parent: HTMLElement, host: CompareHost) { this.host = host;
    const el = htmlEl('div', 'pv-panel pv-cmp');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', '比べる');
    const head = htmlEl('div', 'pv-panel-head');
    const close = htmlEl('button', 'pv-panel-close', '閉じる'); close.type = 'button';
    close.title = '比べるのをやめる (色は元に戻す)';
    close.addEventListener('click', () => this.host.close());
    head.append(htmlEl('span', undefined, '比べる (設計面・別の点群)'), close);
    el.appendChild(head);
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.host.close(); } else if (e.key.startsWith('Arrow')) e.stopPropagation(); });

    const s1 = htmlEl('div', 'pv-sec');
    s1.appendChild(htmlEl('div', 'pv-sec-title', '比べる相手 (LandXML の面・点群)'));
    const src = htmlEl('select'); src.title = '比べる相手のファイル (設計面の LandXML か、前の測量などの点群)'; src.setAttribute('aria-label', '比べる相手のファイル');
    this.src = src;
    const pick = htmlEl('button', undefined, 'ファイルを選ぶ…'); pick.type = 'button'; pick.title = '手元の LandXML (.xml) か点群 (LAS・LAZ・PLY など) を選ぶ';
    const fin = htmlEl('input'); fin.type = 'file'; fin.accept = '.xml,.las,.laz,.ply,.pcd,.ptx,.e57,.xyz,.pts,.txt,.csv'; fin.hidden = true;
    pick.addEventListener('click', () => fin.click());
    fin.addEventListener('change', () => { const f = fin.files && fin.files[0]; if (f) { const k = /\.xml$/i.test(f.name) ? 'landxml' : 'points'; this.addCand(f, k, true); void this.load(this.cands[Number(this.src.value)]); } });
    const r1 = htmlEl('div', 'pv-row'); r1.append(src, pick, fin);
    const surfSel = htmlEl('select'); surfSel.title = '比べる面'; surfSel.setAttribute('aria-label', '比べる面'); surfSel.hidden = true;
    this.surfSel = surfSel;
    surfSel.addEventListener('change', () => this.useSurface(Number(surfSel.value)));
    const status = htmlEl('div', 'pv-cmp-status', ''); status.setAttribute('role', 'status');
    this.status = status;
    // 【追加 0.1142】相手が点群のときの比べ方
    const methodSel = htmlEl('select'); methodSel.title = '相手の点群との比べ方'; methodSel.setAttribute('aria-label', '比べ方'); methodSel.hidden = true;
    for (const [v, t] of [['z', '高さの差 (真上から、土量も)'], ['c2c', '最も近い点との距離 (3D)']]) { const o = htmlEl('option', undefined, t); o.value = v; methodSel.appendChild(o); }
    methodSel.addEventListener('change', () => { this.method = methodSel.value as 'z' | 'c2c'; void this.useCloud(); });
    this.methodSel = methodSel;
    s1.append(r1, surfSel, methodSel, status);
    el.appendChild(s1);
    src.addEventListener('change', () => { const c = this.cands[Number(src.value)]; if (c) void this.load(c); });

    const s2 = htmlEl('div', 'pv-sec');
    s2.appendChild(htmlEl('div', 'pv-sec-title', '見せ方'));
    const tolSel = htmlEl('select'); tolSel.title = '規格値 (± の幅。内は青〜緑〜赤、外は紺・赤紫)'; tolSel.setAttribute('aria-label', '規格値');
    for (const t of TOLS) { const o = htmlEl('option', undefined, '規格値 ±' + Math.round(t * 1000) + ' mm'); o.value = String(t); if (t === this.tol) o.selected = true; tolSel.appendChild(o); }
    tolSel.addEventListener('change', () => { this.tol = Number(tolSel.value); this.refresh(); this.host.changed(); });
    const cellSel = htmlEl('select'); cellSel.title = '平面の升ごとに差を平均して数える (出来形の面管理の升)'; cellSel.setAttribute('aria-label', '集計の升');
    for (const c of CELLS) { const o = htmlEl('option', undefined, c ? '升 ' + c + ' m' : '升なし'); o.value = String(c); if (c === this.cell) o.selected = true; cellSel.appendChild(o); }
    cellSel.addEventListener('change', () => { this.cell = Number(cellSel.value); this.refresh(); });
    const showSel = htmlEl('select'); showSel.title = '描く点'; showSel.setAttribute('aria-label', '描く点');
    for (const [v, t] of [['0', 'すべての点'], ['1', '相手の無い点を隠す'], ['2', '規格値の外だけ']]) { const o = htmlEl('option', undefined, t); o.value = v; showSel.appendChild(o); }
    showSel.addEventListener('change', () => { this.show = Number(showSel.value); this.host.changed(); });
    const ml = htmlEl('label', 'pv-row');
    const mc = htmlEl('input'); mc.type = 'checkbox'; mc.checked = this.drawMesh;
    mc.addEventListener('change', () => { this.drawMesh = mc.checked; this.pushMesh(); });
    ml.append(mc, document.createTextNode('設計面を薄く描く'));
    this.meshRow = ml;
    const r2 = htmlEl('div', 'pv-row'); r2.append(tolSel, cellSel);
    s2.append(r2, showSel, ml);
    el.appendChild(s2);

    const s3 = htmlEl('div', 'pv-sec');
    const t3 = htmlEl('div', 'pv-sec-title pv-row');
    const csv = htmlEl('button', undefined, 'CSV'); csv.type = 'button'; csv.title = '集計とヒストグラムを CSV で保存する'; csv.disabled = true;
    csv.addEventListener('click', () => this.saveCsv());
    this.csvBtn = csv;
    t3.append(htmlEl('span', undefined, '差 (点 − 相手) の集計・土量'), csv);
    const statsEl = htmlEl('div', 'pv-cmp-stats', '');
    this.statsEl = statsEl;
    const hist = htmlEl('canvas', 'pv-cmp-hist'); hist.setAttribute('aria-hidden', 'true'); hist.hidden = true;
    this.hist = hist;
    s3.append(t3, statsEl, hist);
    el.appendChild(s3);
    parent.appendChild(el);
    this.el = el;
    void this.findCands();
  }

  /* 成果品の中の LandXML と、ほかの点群を探して選択欄に並べる。LandXML が 1 つだけならそれを読む */
  private async findCands() {
    const my = this.gen;
    const xmls: File[] = [], clouds: File[] = [];
    let sniffed = 0;
    for (const r of AppState.files) {
      const f = r.file;
      if (!f) continue;
      if (r.type === 'points') { if (f !== this.host.file) clouds.push(f); continue; }   // 【追加 0.1075】
      if (!/\.xml$/i.test(f.name)) continue;
      if (f.xmlRoot && f.xmlRoot !== '#large') { if (f.xmlRoot === 'LandXML') xmls.push(f); continue; }
      if (sniffed++ > 400) continue;   // 根が分からない XML は頭だけ読む (多すぎるときは打ち切る)
      try { if (/<LandXML[\s>]/.test(await f.slice(0, 4096).text())) xmls.push(f); } catch { /* 読めないものは除く */ }
      if (!this.el.parentNode) return;   // 欄を閉じた
    }
    for (const f of xmls) this.addCand(f, 'landxml', false);
    for (const f of clouds) this.addCand(f, 'points', false);
    if (!this.cands.length) { this.status.textContent = '成果品の中に LandXML もほかの点群も見つかりません。「ファイルを選ぶ…」で選んでください'; this.syncSrc(); return; }
    this.syncSrc();
    if (my !== this.gen) return;   // 調べている間に相手を選んだ (一覧だけ足す)
    if (xmls.length === 1 && !this.diff) { this.src.value = '0'; void this.load(this.cands[0]); }
    else if (!this.diff) this.status.textContent = '比べる相手を選んでください';
  }
  private addCand(f: File, kind: 'landxml' | 'points', select: boolean) {   // 比べる相手の候補を足す
    let k = this.cands.findIndex(c => c.f === f);
    if (k < 0) { this.cands.push({ f, kind }); k = this.cands.length - 1; }
    this.syncSrc();
    if (select) this.src.value = String(k);
  }
  // 比べる相手の選び欄を、今ある候補で作り直す
  private syncSrc() {
    const cur = this.src.value;
    this.src.textContent = '';
    const o0 = document.createElement('option'); o0.value = ''; o0.textContent = this.cands.length ? '相手を選ぶ' : '(相手なし)';
    this.src.appendChild(o0);
    for (const [kind, label] of [['landxml', '設計面 (LandXML)'], ['points', '点群']] as const) {
      if (!this.cands.some(c => c.kind === kind)) continue;
      const g = document.createElement('optgroup'); g.label = label;
      this.cands.forEach((c, k) => {
        if (c.kind !== kind) return;
        const o = document.createElement('option'); o.value = String(k);
        o.textContent = (c.f as File & { customPath?: string }).customPath || c.f.name;
        g.appendChild(o);
      });
      this.src.appendChild(g);
    }
    this.src.value = cur;
  }

  /* 相手を読む (LandXML は面を選ぶ、点群は升の高さを作る) */
  async load(c: { f: File; kind: 'landxml' | 'points' }) {
    if (c.kind === 'points') return this.loadCloud(c.f);
    const f = c.f;
    const my = ++this.gen;
    const alive = () => my === this.gen;   // この比べ合わせがまだ続いているか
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
    this.ref = null; this.refGrid = null;
    if (this.methodSel) this.methodSel.hidden = true;
    this.surfaces = list;
    this.title = f.name;
    this.surfSel.textContent = '';
    list.forEach((s, k) => {
      const o = document.createElement('option'); o.value = String(k);
      o.textContent = s.name + ' (三角形 ' + (s.tri.length / 3).toLocaleString('ja-JP') + ')';
      this.surfSel.appendChild(o);
    });
    this.surfSel.hidden = list.length < 2;
    // 面が複数なら「計画」「設計」の名のものを先に (無ければ最初)
    let k0 = list.findIndex(s => /計画|設計|design|final|plan/i.test(s.name));
    if (k0 < 0) k0 = 0;
    this.surfSel.value = String(k0);
    await this.useSurface(k0);
  }
  /* 選んだ面との差を計算する */
  async useSurface(k: number) {
    const s = this.surfaces[k];
    if (!s) return;
    const my = ++this.gen;
    const alive = () => my === this.gen;   // この比べ合わせがまだ続いているか
    this.k = k;
    const ps = this.host.ps;
    const name = this.title + ' ・ ' + s.name;
    this.status.textContent = name + ' と比べています';
    await yieldToMain();
    if (!alive()) return;
    const idx = new TinIndex(s.pts, s.tri);
    const fl = detectFlip(ps.pos, ps.n, ps.org, idx);
    if (!fl.hits) {
      this.status.textContent = name + ' は点群と重なりません (座標系か場所が違うようです)';
      this.idx = null; this.refGrid = null; this.diff = null; this.stats = null; this.host.apply(null); this.host.mesh(null); this.refresh();
      return;
    }
    const out = new Float32Array(ps.n);
    const order = cellOrder(ps.pos, ps.n, idx.cell, fl.flip);   // 【追加 0.1501】点を升の順に回す (結果は同じで、500 万点で 4.5 → 0.3 秒ほど)
    const STEP = 1 << 18, run = surfaceDiffRun(ps.pos, ps.org, idx, fl.flip, out, order);
    for (let i = 0; i < ps.n; i += STEP) {
      run.step(i, Math.min(ps.n, i + STEP));
      if (i + STEP < ps.n) {
        this.status.textContent = name + ' と比べています ' + Math.round(i / ps.n * 100) + '%';
        await yieldToMain();
        if (!alive()) { run.close(); return; }
      }
    }
    run.finish();
    this.idx = idx; this.flip = fl.flip; this.diff = out; this.refGrid = null; this.ref = null;
    this.title = name;
    this.status.textContent = name + (fl.flip ? ' (点群の X を北・Y を東として重ねました)' : '');
    this.host.apply(out);
    this.pushMesh();
    this.refresh();
  }
  private pushMesh() {   // 比べる面を 3D に出す・消す
    const s = this.surfaces[this.k];
    this.host.mesh(this.drawMesh && s && this.idx ? surfaceMesh(s.pts, s.tri, this.host.ps.org, this.flip) : null);
  }
  /* 原点からの差の (x, y) での面の高さ (原点からの差)。面の外・比べていなければ NaN */
  zAt(x: number, y: number): number {
    const o = this.host.ps.org;
    return this.zWorld(x + o[0], y + o[1]) - o[2];
  }
  /* 世界座標の (x, y) での相手の高さ (面か、相手の点群の升の平均) */
  zWorld(X: number, Y: number): number {
    if (this.refGrid) return this.refGrid.zSmooth(X, Y);
    const idx = this.idx;
    if (!idx) return NaN;
    return this.flip ? idx.zAt(Y, X) : idx.zAt(X, Y);
  }

  // ---- 【追加 0.1075】相手が点群 ----
  private hiddenKey() { return Array.from(this.host.hidden()).sort((a, b) => a - b).join(','); }
  // 比べる相手の点群を読む (読み途中に替えたら前のものは捨てる)
  async loadCloud(f: File) {
    const my = ++this.gen;
    const alive = () => my === this.gen;   // この比べ合わせがまだ続いているか
    this.k = -1; this.surfSel.hidden = true; this.surfaces = []; this.idx = null;
    if (this.methodSel) this.methodSel.hidden = false;
    this.host.mesh(null);
    this.status.textContent = f.name + ' を読んでいます';
    let ps: PointSet | null;
    try {
      ps = await PointRead.read(f, { alive, progress: fr => { if (alive()) this.status.textContent = f.name + ' を読んでいます ' + Math.round(fr * 100) + '%'; } });
    } catch (e) {
      if (alive()) this.status.textContent = f.name + ' を読めません: ' + (e instanceof Error ? e.message : String(e));
      return;
    }
    if (!alive()) return;
    if (!ps || !ps.n) { this.status.textContent = f.name + ' に点がありません'; return; }
    this.ref = ps;
    this.title = f.name;
    await this.useCloud();
  }
  /* 相手の点群を升に分け (隠した分類は除く)、点ごとの高さの差を計算する */
  async useCloud() {
    const ref = this.ref;
    if (!ref) return;
    const my = ++this.gen;
    // この比べ合わせが古くなっていないか (後から始め直していないか)
    const alive = () => my === this.gen;
    const ps = this.host.ps, hid = this.host.hidden(), cls = ref.cls;
    this.refKey = this.hiddenKey();
    const name = this.title;
    this.status.textContent = name + ' と比べています';
    await yieldToMain();
    if (!alive()) return;
    const shown = hid.size ? (i: number) => !hid.has(cls ? cls[i] : 0) : null;
    if (this.methodSel) { this.methodSel.hidden = false; this.methodSel.value = this.method; }
    const c2c = this.method === 'c2c', cell0 = autoCell(ref.min, ref.max, ref.n);
    const grid = c2c ? null : new HeightGrid(ref.pos, ref.n, ref.org, cell0, shown);
    const near = c2c ? new NearIndex(ref.pos, ref.n, ref.org, cell0, shown) : null;
    const maxDist = Math.max(1, cell0 * 10);   // これより遠い点は「相手の無い点」
    const out = new Float32Array(ps.n);
    // 【追加 0.1501】C2C は点を升の順に回す (結果は同じで、相手の升を続けて読むので速い)
    const order = near ? cellOrder(ps.pos, ps.n, near.cell) : undefined;
    const STEP = c2c ? 1 << 16 : 1 << 18;
    const run = near ? c2cRun(ps.pos, ps.org, near, maxDist, out, order) : cloudDiffRun(ps.pos, ps.org, grid as HeightGrid, out);
    for (let i = 0; i < ps.n; i += STEP) {
      run.step(i, Math.min(ps.n, i + STEP));
      if (i + STEP < ps.n) {
        this.status.textContent = name + ' と比べています ' + Math.round(i / ps.n * 100) + '%';
        await yieldToMain();
        if (!alive()) { run.close(); return; }
      }
    }
    run.finish();
    let hits = 0;
    for (let i = 0; i < ps.n && !hits; i++) if (!isNoDiff(out[i])) hits++;
    if (!hits) {
      this.status.textContent = name + ' は点群と重なりません (座標系か場所が違うようです)';
      this.refGrid = null; this.diff = null; this.host.apply(null); this.refresh();
      return;
    }
    this.refGrid = grid; this.diff = out;
    this.status.textContent = name + (grid ? ' (点群。升 ' + grid.cell + ' m の高さの平均と比べる' : ' (点群。最も近い点との距離、上が正。' + maxDist + ' m より遠い点は相手なし') + (hid.size ? '、隠した分類は相手でも除く' : '') + ')';
    this.host.apply(out);
    this.refresh();
  }

  /* 集計とヒストグラムを描き直す (規格値・升・見せる分類が変わったとき) */
  refresh() {
    const d = this.diff, ps = this.host.ps, U = ' ' + this.host.unit;
    this.statsEl.textContent = '';
    this.hist.hidden = !d;
    this.csvBtn.disabled = !d;
    this.meshRow.hidden = !!this.ref;   // 相手が点群のときは描く面が無い
    if (!d) { this.stats = null; this.vol = null; return; }
    // 【追加 0.1075】相手が点群で、隠す分類が変わったら、相手の升から作り直す
    if (this.ref && this.refKey !== this.hiddenKey()) { void this.useCloud(); return; }
    const shown = this.host.shown();
    const st = diffStats(d, ps.n, this.tol, this.cell, ps.pos, shown);
    this.stats = st;
    // 【変更 0.1142】最も近い点との距離では土量を出さない (高さの差でないため)
    const vol = this.ref && this.method === 'c2c' ? null : volumeBetween(ps.pos, ps.n, ps.org, this.cell || 1, shown, d);
    this.vol = vol;
    const sg = (v: number) => { const r = Math.round(v * 1000) / 1000; return (r > 0 ? '+' : r < 0 ? '−' : '') + fmtPointLen(Math.abs(r), 3); };   // 差を符号つきの長さの文字に
    const pc = (a: number, b: number) => b ? (Math.round(a / b * 1000) / 10).toLocaleString('ja-JP') + ' %' : '—';   // 割合を % の文字に
    const lines = [
      '比べた点 ' + st.n.toLocaleString('ja-JP') + (st.outside ? ' ・ ' + (this.ref ? '相手の無い点 ' : '面の外 ') + st.outside.toLocaleString('ja-JP') : ''),
      st.n ? '平均 ' + sg(st.mean) + U + ' ・ 標準偏差 ' + fmtPointLen(st.sd, 3) + U : '面の上の点がありません',
      st.n ? '最小 ' + sg(st.min) + ' ・ 最大 ' + sg(st.max) + U : '',
      st.n ? '規格値 ±' + Math.round(this.tol * 1000) + ' mm の内 ' + pc(st.within, st.n) + ' (' + st.within.toLocaleString('ja-JP') + ' 点)' : ''
    ];
    if (st.cells?.n) lines.push('升 ' + st.cells.size + ' m の平均: ' + st.cells.n.toLocaleString('ja-JP') + ' 升 ・ 規格値の内 ' + pc(st.cells.within, st.cells.n) + ' ・ ' + sg(st.cells.min) + ' 〜 ' + sg(st.cells.max) + U);
    if (vol?.cells) {
      const m3 = (v: number) => v.toLocaleString('ja-JP', { maximumFractionDigits: v < 100 ? 2 : 1 }) + ' m³';   // 体積を m³ の文字に
      lines.push('土量 (升 ' + vol.cell + ' m、' + vol.area.toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + ' m²): 盛土 ' + m3(vol.fill) + ' ・ 切土 ' + m3(vol.cut) + ' ・ 差し引き ' + (vol.fill - vol.cut >= 0 ? '+' : '−') + m3(Math.abs(vol.fill - vol.cut)));
    }
    for (const l of lines) if (l) { const e = document.createElement('div'); e.textContent = l; this.statsEl.appendChild(e); }
    this.drawHist(st);
  }
  // 差のヒストグラムを描く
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
    const xOf = (v: number) => 4 + (v - st.hist.lo) / (st.hist.hi - st.hist.lo) * (W - 8);   // 値をヒストグラムの横の位置に
    for (const [v, t] of [[-st.tol, '−' + Math.round(st.tol * 1000)], [0, '0'], [st.tol, '+' + Math.round(st.tol * 1000)]] as [number, string][]) {
      const x = Math.round(xOf(v)) + 0.5;
      c.beginPath(); c.moveTo(x, top); c.lineTo(x, bot + 2); c.stroke();
      c.textAlign = 'center'; c.fillText(t, x, bot + 3);
    }
    c.textAlign = 'right'; c.fillText('mm', W - 2, bot + 3);
  }
  private saveCsv() {   // 差のまとめを CSV で保存する
    if (!this.stats) return;
    const blob = new Blob(['\ufeff' + diffStatsCsv(this.stats, this.host.unit, this.title, this.vol)], { type: 'text/csv' });
    downloadBlob(blob, (this.ref ? '点群' : '設計面') + 'との差の集計.csv');   // 【変更 0.1249】共通の downloadBlob に
  }
  dispose() {   // 比べる欄を片付ける
    this.gen++;
    this.el.remove();
    this.diff = null; this.idx = null; this.surfaces = []; this.stats = null; this.ref = null; this.refGrid = null; this.vol = null;
  }
}
