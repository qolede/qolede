// 【追加 0.1047】図面で距離・面積を測る (使う人の目で通しで使った確認_1011 の #10)。ツールバーの「測る」で始め、図面の上を押した点を順につなぐ。
//   2 点で距離、3 点から囲んだ面積 (閉じた多角形として) と延長 (合計) を出す。図を動かす (ドラッグ)・拡大縮小はそのままできる。
//   値は図面の座標のまま (SXF は用紙の mm)。縮尺 (1:500 など) を選ぶと実長 (m)・実面積 (m²) にする。縮尺の初めの値は、管理ファイルの
//   図面縮尺 (図面情報) があればそれ。部分図ごとに縮尺の違う図面では、測る所の縮尺を選び直す。
//   Esc か「測る」をもう一度で終わる。点は、図面を替えると消える。
import { measureText } from '../../../common/measure';
import { FileRec } from '../../base/file-rec';

export const CadMeasure = {
  on: false,
  pts: [] as [number, number][],
  r: null as any,          // 点を打った Renderer (図面を替えたら点を消す)
  scale: 0,                // 縮尺の分母 (0 は図面の値のまま)
  panel: null as HTMLElement | null,
  installed: false,
  SCALES: [1, 2, 5, 10, 20, 50, 100, 200, 250, 300, 500, 1000, 2500, 5000, 10000],
  /** 管理ファイルの図面縮尺 (「1:500」「1/500」「S=1:500」) から分母 */
  scaleOf(fd: FileRec | null | undefined): number {
    const v = fd && fd.fields ? (fd.fields.find(([t]) => /縮尺/.test(t)) || [])[1] : '';
    const m = /1\s*[:/：／]\s*([\d,]+)/.exec(String(v || ''));
    const n = m ? Number(m[1].replace(/,/g, '')) : 0;
    return n > 0 && Number.isSafeInteger(n) ? n : 0;
  },
  isSxf(r: any) { return !!(r && r.fileData && /\.(p21|sfc|p2z|sfz)$/i.test(r.fileData.name)); },
  toggle() { CadMeasure.set(!CadMeasure.on); },
  set(on: boolean) {
    const r = (window as any).currentCadRenderer;
    CadMeasure.on = on && !!r;
    CadMeasure.pts = [];
    CadMeasure.bind(r);
    const b = document.getElementById('tb-measure');
    if (b) { b.classList.toggle('active', CadMeasure.on); b.setAttribute('aria-pressed', String(CadMeasure.on)); }
    CadMeasure.renderPanel();
    if (r) r._queueDraw();
  },
  /** 今の Renderer に重ね描きをつなぐ (図面を替えたら点を消し、縮尺を管理ファイルから取り直す) */
  bind(r: any) {
    if (CadMeasure.r && CadMeasure.r !== r) { CadMeasure.r.measuring = false; CadMeasure.r.measureDraw = null; }
    if (r !== CadMeasure.r) { CadMeasure.pts = []; CadMeasure.scale = CadMeasure.scaleOf(r && r.fileData); }
    CadMeasure.r = r;
    if (!r) return;
    r.measuring = CadMeasure.on;
    r.measureDraw = CadMeasure.on ? (ctx: CanvasRenderingContext2D) => CadMeasure.draw(ctx, r) : null;
  },
  /** 図面が替わったとき (preview の後・画面の状態を直すとき) に呼ぶ。CAD でなければ終える */
  sync() {
    const r = (window as any).currentCadRenderer;
    const b = document.getElementById('tb-measure');
    if (b) b.hidden = !r;
    if (!r) { if (CadMeasure.on) CadMeasure.set(false); else { CadMeasure.bind(null); CadMeasure.renderPanel(); } return; }
    if (r !== CadMeasure.r) { CadMeasure.bind(r); CadMeasure.renderPanel(); r._queueDraw(); }
  },
  /** 図面を描き終えた後に呼ぶ (管理ファイルの縮尺を取り直す) */
  fresh() {
    if (CadMeasure.r) { CadMeasure.r.measureDraw = null; CadMeasure.r.measuring = false; }
    CadMeasure.r = null;
    CadMeasure.install(document.getElementById('view-cad-drawing') as HTMLCanvasElement | null);
    CadMeasure.sync();
  },
  install(canvas: HTMLCanvasElement | null) {
    if (CadMeasure.installed || !canvas) return;
    CadMeasure.installed = true;
    let dx = 0, dy = 0, down = false;
    canvas.addEventListener('pointerdown', e => { dx = e.clientX; dy = e.clientY; down = true; });
    canvas.addEventListener('click', e => {
      const r = (window as any).currentCadRenderer;
      if (!CadMeasure.on || !down || !r || r.canvas !== canvas) return;
      down = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 4) return;   // ドラッグ (図を動かした) は点にしない
      if (r !== CadMeasure.r) CadMeasure.bind(r);
      const bb = canvas.getBoundingClientRect();
      const [vx, vy] = r._toVirtual(e.clientX - bb.left, e.clientY - bb.top);
      CadMeasure.pts.push(r._screenToWorld(vx, vy));
      CadMeasure.renderPanel();
      r._queueDraw();
    });
    document.addEventListener('keydown', e => {
      if (!CadMeasure.on) return;
      if (e.key === 'Escape') { e.stopPropagation(); CadMeasure.set(false); }
      else if (e.key === 'Backspace' && !(e.target instanceof HTMLInputElement) && CadMeasure.pts.length) { e.preventDefault(); CadMeasure.pts.pop(); CadMeasure.renderPanel(); CadMeasure.r?._queueDraw(); }
    }, true);
  },
  draw(ctx: CanvasRenderingContext2D, r: any) {
    const p = CadMeasure.pts.map(([x, y]) => r.toScreen(x, y) as number[]);
    if (!p.length) return;
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffb300';
    ctx.fillStyle = 'rgba(255,179,0,0.15)';
    ctx.beginPath();
    p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (p.length >= 3) { ctx.closePath(); ctx.fill(); ctx.setLineDash([6, 4]); }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [x, y] of p) { ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
  },
  renderPanel() {
    let el = CadMeasure.panel;
    const r = CadMeasure.r;
    if (!CadMeasure.on || !r) { if (el) el.hidden = true; return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'cad-measure';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      CadMeasure.panel = el;
    }
    const host = r.canvas && r.canvas.parentElement;
    if (host && el.parentElement !== host) host.appendChild(el);
    el.hidden = false;
    const t = measureText(CadMeasure.pts, CadMeasure.scale, CadMeasure.isSxf(r));
    el.textContent = '';
    const head = document.createElement('div');
    head.className = 'cm-head';
    head.textContent = '測る: 図面の上を押して点を打つ (Backspace で 1 つ戻す・Esc で終わる)';
    el.appendChild(head);
    for (const line of t) { const d = document.createElement('div'); d.textContent = line; el.appendChild(d); }
    const row = document.createElement('div');
    row.className = 'cm-row';
    const lab = document.createElement('label');
    lab.textContent = '縮尺 ';
    const sel = document.createElement('select');
    const opts = [0].concat(CadMeasure.SCALES);
    if (CadMeasure.scale && !opts.includes(CadMeasure.scale)) opts.push(CadMeasure.scale);
    for (const n of opts.sort((a, b) => a - b)) {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = n ? '1:' + n : '指定なし (図面の値)';
      if (n === CadMeasure.scale) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => { CadMeasure.scale = Number(sel.value) || 0; CadMeasure.renderPanel(); });
    sel.addEventListener('keydown', e => e.stopPropagation());
    lab.appendChild(sel);
    const clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'tb-btn'; clear.textContent = '点を消す';
    clear.addEventListener('click', () => { CadMeasure.pts = []; CadMeasure.renderPanel(); r._queueDraw(); });
    row.append(lab, clear);
    el.appendChild(row);
  }
};
