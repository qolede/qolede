// =================================================================================================
// 【追加 0.1073】点群の断面図 (作者の依頼「CloudCompare のような機能を」の 3 本目「任意の向きの断面」)
//   ・平面で 2 点 (A → B) を指した線に沿った帯 (幅を選ぶ) の点を取り出し、横に A からの距離、縦に高さの断面図にする
//   ・断面図は Canvas 2D。ホイールで拡大縮小、ドラッグで移動、ダブルクリックで全体。縦の倍率 (1〜20 倍)
//   ・断面図の上で 2 点をクリックすると、距離 (線に沿った水平距離)・高低差・勾配
//   ・線を横に (帯と直角に) ずらして、次の断面・前の断面を見る (横断を順に見る)
//   ・画像 (PNG) と、帯の点の CSV (A からの距離・高さ・座標) を保存する
// 点の位置は PointSet と同じ「原点からの差」。画面の部品 (shell など) は読まない。
// =================================================================================================
import { canvasPixels, withPts } from './point-wasm';   // 【追加 0.9811】
import { downloadBlob } from '../../../common/dispose';
import { takeF64 } from '../../../common/wasm/kernels';
import { niceTick } from './point-style';
import { fmtPointLen } from './point-measure';
import { htmlEl } from '../../../common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)

export interface Band {   // 断面の帯に入った点
  n: number;
  t: Float32Array;        // A からの距離 (線に沿って、水平)
  z: Float32Array;        // 高さ (原点からの差)
  off: Float32Array;      // 線からの横のずれ (左が正)
  idx: Uint32Array;       // 点の番号
}

/*
 * 線 a → b (原点からの差の x, y) に沿った、幅 width (線から左右に width / 2 ずつ) の帯の点を取り出す。
 * 線の両端より外の点は入れない。shown の印が 0 の点 (隠した分類など) は入れない (null は全部)。
 * 【変更 0.9811】計算の部品 (rust/kernels の pts_view.rs の pts_view_band)。0.9810 までの TypeScript は tests/unit/ref/point-ops-ts.ts
 */
export function extractBand(pos: Float32Array, n: number, a: number[], b: number[], width: number, shown?: Uint8Array | null): Band {
  return withPts((q) => {
    const cnt = q.k.pts_view_band(n, q.hold(pos), a[0], a[1], b[0], b[1], width, q.put(shown));
    return { n: cnt, t: q.f32(1), z: q.f32(2), off: q.f32(3), idx: q.u32() };
  }, pos);
}

/* 線 a → b を、左 (a から b を見て左) へ d だけずらす */
export function shiftLine(a: number[], b: number[], d: number): [number[], number[]] {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L * d, ny = dx / L * d;
  return [[a[0] + nx, a[1] + ny, a[2]], [b[0] + nx, b[1] + ny, b[2]]];
}

/* 帯の点の CSV (A からの距離・高さ・座標・線からのずれ)。org を足して座標にする。距離の順 (同じ距離は元の順)。
 *  【変更 0.9811】行は計算の部品 (points/view.rs の pts_view_band_csv)。UTF-8 のバイトで返す (Blob にそのまま渡す) */
export function bandCsv(band: Band, pos: Float32Array, org: number[], unit: string): BlobPart[] {
  const head = 'A からの距離 (' + unit + '),高さ (' + unit + '),x,y,z,線からのずれ (' + unit + '、左が正)\r\n';
  return [head, withPts((q) => {
    q.k.pts_view_band_csv(band.n, q.put(band.t), q.put(band.z), q.put(band.off), q.put(band.idx), pos.length / 3, q.hold(pos), org[0], org[1], org[2]);
    return q.u8();
  }, pos)];
}

/* 点の色の付け方 (rust/kernels の pts_prof_draw が読む)。data は色の並び (点の番号で引く。RGB・強度・分類・差。高さは null) */
export interface ProfilePaint {
  mode: 0 | 1 | 2 | 3 | 4;                           // 0 RGB・1 高さ・2 強度・3 分類・4 差
  data: Uint8Array | Float32Array | null;
  lo: number; hi: number;                            // 色の範囲 (高さ・強度)
  tol: number;                                       // 差の規格値
  table: Uint8Array;                                 // 分類の色 (256 × RGBA)
}

export interface ProfileOpts {   // 断面の図の材料
  unit: string;
  org: number[];
  pos: Float32Array;                                 // 点群の位置の並び (計算の部品を使い回す鍵)
  paint: () => ProfilePaint;                         // 点の色の付け方 (【変更 0.11971】0.11951 までは点ごとに色を返す関数)
  title: () => string;                               // 図の左上に書く文字 (線の位置など)
  dark: () => boolean;
  onStep: (dir: number, step: number) => void;      // 次・前の断面
  onSwap: () => void;                                // 向きを逆に
  onWidth: (w: number) => void;
  onClose: () => void;
  saveCsv: () => void;
  width: number;
  /* 【追加 0.1074】比べている面 (設計面) の高さ (A からの距離 → 原点からの差の高さ。面の外は NaN)。無ければ描かない */
  surface?: () => ((t: number) => number) | null;
}

/* 断面図の欄 (下に出す)。中の図は Canvas 2D で、点は画素に直に書く */
export class ProfileView {
  box: HTMLElement;
  cv: HTMLCanvasElement;
  info: HTMLElement;
  band: Band | null = null;
  L = 0;
  // 図の見方: 1 m あたりの画素 (横)、縦の倍率、真ん中の距離・高さ
  k = 1; vex = 1; cx = 0; cz = 0;
  picks: [number, number][] = [];   // 断面図の上で測る 2 点 (距離, 高さ)
  raf = 0;
  ro: ResizeObserver;
  private drag: { x: number; y: number; moved: number } | null = null;
  o: ProfileOpts;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(host: HTMLElement, o: ProfileOpts) { this.o = o;
    const box = htmlEl('div', 'pv-prof');
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', '断面図');
    const bar = htmlEl('div', 'pv-prof-bar');
    // 道具の欄にボタンを作る
    const b = (text: string, title: string, fn: () => void) => { const x = htmlEl('button', undefined, text); x.type = 'button'; x.title = title; x.addEventListener('click', fn); bar.appendChild(x); return x; };
    bar.appendChild(htmlEl('b', undefined, '断面図'));
    const wSel = htmlEl('select'); wSel.title = '帯の幅 (線の左右に半分ずつ)';
    for (const v of [0.1, 0.2, 0.5, 1, 2, 5, 10]) { const op = htmlEl('option', undefined, '幅 ' + v + ' ' + o.unit); op.value = String(v); if (v === o.width) op.selected = true; wSel.appendChild(op); }
    wSel.addEventListener('change', () => o.onWidth(Number(wSel.value)));
    bar.appendChild(wSel);
    const vSel = htmlEl('select'); vSel.title = '縦の倍率 (高さを横の何倍に描くか)';
    for (const v of [1, 2, 5, 10, 20]) { const op = htmlEl('option', undefined, '縦 ×' + v); op.value = String(v); vSel.appendChild(op); }
    vSel.addEventListener('change', () => { this.vex = Number(vSel.value); this.fit(); });
    bar.appendChild(vSel);
    const stepSel = htmlEl('select'); stepSel.title = '次・前の断面へずらす間隔';
    for (const v of [1, 2, 5, 10, 20, 50]) { const op = htmlEl('option', undefined, '間隔 ' + v + ' ' + o.unit); op.value = String(v); if (v === 10) op.selected = true; stepSel.appendChild(op); }
    b('◀ 前', '線を右へずらした断面 (間隔の分)', () => o.onStep(-1, Number(stepSel.value)));
    bar.appendChild(stepSel);
    b('次 ▶', '線を左へずらした断面 (間隔の分)', () => o.onStep(1, Number(stepSel.value)));
    b('逆向き', '線の向き (A と B) を入れ替える', () => o.onSwap());
    b('全体', '断面図の全体を見る', () => this.fit());
    b('画像', '断面図を PNG で保存する', () => this.savePng());
    b('CSV', '帯の点を CSV で保存する (A からの距離・高さ・座標)', () => o.saveCsv());
    b('閉じる', '断面図を閉じる', () => o.onClose());
    const cv = htmlEl('canvas', 'pv-prof-canvas');
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', '断面図 (横は A からの距離、縦は高さ)');
    const info = htmlEl('div', 'pv-prof-info');
    info.setAttribute('role', 'status');
    box.append(bar, cv, info);
    box.addEventListener('keydown', e => { if (e.key.startsWith('Arrow')) e.stopPropagation(); if (e.key === 'Escape') { e.stopPropagation(); o.onClose(); } });
    host.appendChild(box);
    this.box = box; this.cv = cv; this.info = info;
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      if (!e.deltaY) return;
      const r = cv.getBoundingClientRect(), f = e.deltaY < 0 ? 1.25 : 0.8;
      const [t, z] = this.toWorld(e.clientX - r.left, e.clientY - r.top);
      this.k *= f;
      const [t2, z2] = this.toWorld(e.clientX - r.left, e.clientY - r.top);
      this.cx += t - t2; this.cz += z - z2;
      this.schedule();
    }, { passive: false });
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); this.drag = { x: e.clientX, y: e.clientY, moved: 0 }; });
    cv.addEventListener('pointermove', e => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.moved += Math.abs(dx) + Math.abs(dy); d.x = e.clientX; d.y = e.clientY;
      this.cx -= dx / this.k; this.cz += dy / (this.k * this.vex);
      this.schedule();
    });
    cv.addEventListener('pointerup', e => {
      const d = this.drag; this.drag = null;
      if (d && d.moved < 5 && e.button === 0) { const r = cv.getBoundingClientRect(); this.pickAt(e.clientX - r.left, e.clientY - r.top); }
    });
    cv.addEventListener('pointercancel', () => { this.drag = null; });
    cv.addEventListener('dblclick', () => this.fit());
    this.ro = new ResizeObserver(() => this.schedule());
    this.ro.observe(cv);
  }

  /* 帯の点と線の長さを渡して描き直す (keep なら今の見方のまま) */
  setBand(band: Band, L: number, keep = false) {
    this.band = band; this.L = L; this.picks = [];
    if (!keep) this.fit(); else this.schedule();
    this.showInfo();
  }
  fit() {   // 断面図の全体が入る大きさに合わせる
    const b = this.band, W = this.cv.clientWidth || 1, H = this.cv.clientHeight || 1;
    // 帯の高さの範囲。飛び点 (空中のノイズなど) で図が潰れないよう、上と下の 0.5% を除く (【変更 0.11971】計算は rust/kernels の pts_prof_fit)
    const [lo, hi] = b ? withPts(q => { q.k.pts_prof_fit(q.slot('band.z', b.z), b.n); return takeF64(q.k); }, this.o.pos) : [0, 1];
    const zr = Math.max(hi - lo, 1e-3), tr = Math.max(this.L, 1e-3);
    this.k = Math.min((W - 100) / tr, (H - 50) / (zr * this.vex));
    if (!(this.k > 0)) this.k = 1;
    this.cx = tr / 2; this.cz = (lo + hi) / 2;
    this.schedule();
  }
  toScreen(t: number, z: number): [number, number] {   // 断面の (距離, 高さ) を画面の位置にする
    const W = this.cv.clientWidth, H = this.cv.clientHeight;
    return [(W + 30) / 2 + (t - this.cx) * this.k, (H - 4) / 2 - (z - this.cz) * this.k * this.vex];
  }
  toWorld(x: number, y: number): [number, number] {   // 画面の位置を断面の (距離, 高さ) にする
    const W = this.cv.clientWidth, H = this.cv.clientHeight;
    return [this.cx + (x - (W + 30) / 2) / this.k, this.cz - (y - (H - 4) / 2) / (this.k * this.vex)];
  }
  // 断面の図で押した所に近い点を選ぶ (近くに無ければ同じ縦の筋で高さの近い点)
  pickAt(x: number, y: number) {
    const b = this.band;
    if (!b || !b.n) return;
    // 14 画素の内で一番近い点。無ければ、その縦の筋 (左右 6 画素) の点のうち、高さの近いもの (地面などに吸い付く)。【変更 0.11971】rust/kernels の pts_prof_pick
    const best = withPts(q => q.k.pts_prof_pick(q.slot('band.t', b.t), q.slot('band.z', b.z), b.n, this.cv.clientWidth, this.cv.clientHeight, this.cx, this.cz, this.k, this.vex, x, y), this.o.pos);
    if (best < 0) return;
    if (this.picks.length >= 2) this.picks = [];
    this.picks.push([b.t[best], b.z[best]]);
    this.showInfo();
    this.schedule();
  }
  showInfo() {   // 断面図の説明を書き直す
    const b = this.band, U = ' ' + this.o.unit, oz = this.o.org[2];
    let s = '帯の点 ' + (b ? b.n.toLocaleString('ja-JP') : 0) + ' 点 ・ 線の長さ ' + fmtPointLen(this.L) + U;
    if (this.picks.length === 1) s += ' ・ 測る: 2 点目をクリック (距離 ' + fmtPointLen(this.picks[0][0]) + U + '、高さ ' + fmtPointLen(this.picks[0][1] + oz) + U + ')';
    else if (this.picks.length === 2) {
      const [p, q] = this.picks, dt = q[0] - p[0], dz = q[1] - p[1];
      s += ' ・ 水平距離 ' + fmtPointLen(Math.abs(dt)) + U + ' ・ 高低差 ' + fmtPointLen(dz) + U + (dt ? ' ・ 勾配 ' + fmtPointLen(dz / Math.abs(dt) * 100, 2) + ' %' : '');
    } else s += ' ・ 点をクリックすると測れます';
    this.info.textContent = s;
  }
  schedule() {   // 次のコマで 1 度だけ描く
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }
  /* 帯の点を描いた画素 (pw × ph 画素、下地は bg) */
  private pixels(pw: number, ph: number, dpr: number, W: number, H: number, bg: number): ImageData {
    const b = this.band, p = this.o.paint(), r = Math.max(1, Math.round(dpr * 1.5));
    return withPts(q => {
      const at = b ? [q.slot('band.t', b.t), q.slot('band.z', b.z), q.slot('band.idx', b.idx)] : [0, 0, 0];
      // 差は比べ直すたびに替わるので名前つきの置き場に、他は点群の間は同じなので置いたままに
      const data = p.mode === 4 ? q.slot('diff', p.data) : q.hold(p.data);
      q.k.pts_prof_draw(pw, ph, bg, r, dpr, at[0], at[1], at[2], b ? b.n : 0, W, H, this.cx, this.cz, this.k, this.vex,
        p.mode, p.lo, p.hi, p.tol, this.o.org[2], data, this.o.pos.length / 3, q.put(p.table));
      return canvasPixels(q.k, pw, ph);
    }, this.o.pos);
  }
  // 断面の図 (帯の中の点・目盛り・選んだ点) を描く
  draw() {
    const cv = this.cv, dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    const c = cv.getContext('2d');
    if (!c) return;
    const dark = this.o.dark();
    const bg = dark ? [20, 23, 28] : [246, 246, 248], ink = dark ? '#ccc' : '#333', grid = dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.10)';
    // 点は画素に直に書く (数十万点でも速い)。【変更 0.11971】点の色と画素は rust/kernels の pts_prof_draw (0.11951 までの TypeScript は tests/unit/ref/points-11971/)
    c.putImageData(this.pixels(pw, ph, dpr, W, H, ((255 << 24) | (bg[2] << 16) | (bg[1] << 8) | bg[0]) >>> 0), 0, 0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 目盛り (横は距離、縦は高さ)
    c.font = '11px sans-serif';
    c.strokeStyle = grid; c.fillStyle = ink; c.lineWidth = 1;
    const [t0, zTop] = this.toWorld(50, 0), [t1, zBot] = this.toWorld(W, H - 20);
    const st = niceTick(Math.max(1e-6, t1 - t0)), sz = niceTick(Math.max(1e-6, zTop - zBot)), oz = this.o.org[2];
    c.textAlign = 'center'; c.textBaseline = 'top';
    for (let t = Math.ceil(t0 / st) * st; t <= t1; t += st) {
      const [x] = this.toScreen(t, 0);
      c.beginPath(); c.moveTo(Math.round(x) + 0.5, 0); c.lineTo(Math.round(x) + 0.5, H - 20); c.stroke();
      c.fillText(fmtPointLen(Math.abs(t) < st * 1e-9 ? 0 : t, 2), x, H - 17);
    }
    c.textAlign = 'right'; c.textBaseline = 'middle';
    const zs = Math.ceil((zBot + oz) / sz) * sz;
    for (let za = zs; za <= zTop + oz; za += sz) {
      const [, y] = this.toScreen(0, za - oz);
      c.beginPath(); c.moveTo(50, Math.round(y) + 0.5); c.lineTo(W, Math.round(y) + 0.5); c.stroke();
      c.fillText(fmtPointLen(za, 2), 46, y);
    }
    // 【追加 0.1074】比べている面 (設計面) の線。2 画素ごとに引き、面の外は切る
    const sf = this.o.surface ? this.o.surface() : null;
    if (sf) {
      c.strokeStyle = '#ff7a00'; c.lineWidth = 2; c.beginPath();
      let pen = false;
      for (let x = 50; x <= W; x += 2) {
        const [t] = this.toWorld(x, 0);
        if (t < 0 || t > this.L) { pen = false; continue; }
        const z = sf(t);
        if (!Number.isFinite(z)) { pen = false; continue; }
        const [, y] = this.toScreen(t, z);
        if (pen) c.lineTo(x, y); else c.moveTo(x, y);
        pen = true;
      }
      c.stroke();
    }
    // 線の両端 (A・B)
    c.strokeStyle = '#e040fb'; c.lineWidth = 1.5;
    for (const [t, name] of [[0, 'A'], [this.L, 'B']] as [number, string][]) {
      const [x] = this.toScreen(t, 0);
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H - 20); c.stroke();
      c.fillStyle = '#e040fb'; c.textAlign = 'center'; c.textBaseline = 'top'; c.fillText(name, x + (name === 'A' ? 8 : -8), 21);
    }
    // 測る 2 点
    if (this.picks.length) {
      const s = this.picks.map(p => this.toScreen(p[0], p[1]));
      c.strokeStyle = '#ffcc00'; c.fillStyle = '#ffcc00'; c.lineWidth = 2;
      if (s.length === 2) { c.beginPath(); c.moveTo(s[0][0], s[0][1]); c.lineTo(s[1][0], s[1][1]); c.stroke(); }
      for (const v of s) { c.beginPath(); c.arc(v[0], v[1], 4.5, 0, Math.PI * 2); c.stroke(); }
    }
    // 題 (左上) と単位
    const title = this.o.title() + (this.vex !== 1 ? ' ・ 縦 ×' + this.vex : '');
    c.textAlign = 'left'; c.textBaseline = 'top';
    const tw = c.measureText(title).width;
    c.fillStyle = dark ? 'rgba(20,23,28,.85)' : 'rgba(246,246,248,.85)';
    c.fillRect(0, 0, Math.min(W, 64 + tw), 18);
    c.fillStyle = ink;
    c.fillText(title, 58, 3);
    c.fillText('(' + this.o.unit + ')', 4, 3);
  }
  savePng() {   // 断面図を PNG で保存する
    this.draw();
    this.cv.toBlob(blob => {
      if (!blob) return;
      downloadBlob(blob, '断面図.png');   // 【変更 0.1249】共通の downloadBlob に
    }, 'image/png');
  }
  dispose() {   // 描画と見張りをやめる
    if (this.raf) cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.box.remove();
  }
}
