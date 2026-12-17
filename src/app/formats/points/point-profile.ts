// =================================================================================================
// 【追加 0.1073】点群の断面図 (作者の依頼「CloudCompare のような機能を」の 3 本目「任意の向きの断面」)
//   ・平面で 2 点 (A → B) を指した線に沿った帯 (幅を選ぶ) の点を取り出し、横に A からの距離、縦に高さの断面図にする
//   ・断面図は Canvas 2D。ホイールで拡大縮小、ドラッグで移動、ダブルクリックで全体。縦の倍率 (1〜20 倍)
//   ・断面図の上で 2 点をクリックすると、距離 (線に沿った水平距離)・高低差・勾配
//   ・線を横に (帯と直角に) ずらして、次の断面・前の断面を見る (横断を順に見る)
//   ・画像 (PNG) と、帯の点の CSV (A からの距離・高さ・座標) を保存する
// 点の位置は PointSet と同じ「原点からの差」。画面の部品 (shell など) は読まない。
// =================================================================================================
import { downloadBlob } from '../../../common/dispose';
import { niceTick, percentileRange } from './point-style';
import { fmtPointLen } from './point-measure';
import { htmlEl } from '../../../common/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)

export interface Band {
  n: number;
  t: Float32Array;        // A からの距離 (線に沿って、水平)
  z: Float32Array;        // 高さ (原点からの差)
  off: Float32Array;      // 線からの横のずれ (左が正)
  idx: Uint32Array;       // 点の番号
}

/**
 * 線 a → b (原点からの差の x, y) に沿った、幅 width (線から左右に width / 2 ずつ) の帯の点を取り出す。
 * 線の両端より外の点は入れない。shown が false を返す点 (隠した分類など) は入れない
 */
export function extractBand(pos: Float32Array, n: number, a: number[], b: number[], width: number, shown?: ((i: number) => boolean) | null): Band {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  const empty: Band = { n: 0, t: new Float32Array(0), z: new Float32Array(0), off: new Float32Array(0), idx: new Uint32Array(0) };
  if (!(L > 0) || !(width > 0)) return empty;
  const ux = dx / L, uy = dy / L, hw = width / 2;
  // 先に数えてから入れる (配列を伸ばさない)
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const rx = pos[i * 3] - a[0], ry = pos[i * 3 + 1] - a[1];
    const t = rx * ux + ry * uy;
    if (t < 0 || t > L) continue;
    const o = -rx * uy + ry * ux;
    if (o < -hw || o > hw) continue;
    if (shown && !shown(i)) continue;
    cnt++;
  }
  const out: Band = { n: cnt, t: new Float32Array(cnt), z: new Float32Array(cnt), off: new Float32Array(cnt), idx: new Uint32Array(cnt) };
  let k = 0;
  for (let i = 0; i < n && k < cnt; i++) {
    const rx = pos[i * 3] - a[0], ry = pos[i * 3 + 1] - a[1];
    const t = rx * ux + ry * uy;
    if (t < 0 || t > L) continue;
    const o = -rx * uy + ry * ux;
    if (o < -hw || o > hw) continue;
    if (shown && !shown(i)) continue;
    out.t[k] = t; out.z[k] = pos[i * 3 + 2]; out.off[k] = o; out.idx[k] = i; k++;
  }
  return out;
}

/** 線 a → b を、左 (a から b を見て左) へ d だけずらす */
export function shiftLine(a: number[], b: number[], d: number): [number[], number[]] {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L * d, ny = dx / L * d;
  return [[a[0] + nx, a[1] + ny, a[2]], [b[0] + nx, b[1] + ny, b[2]]];
}

/** 帯の点の CSV (A からの距離・高さ・座標・線からのずれ)。org を足して座標にする */
export function bandCsv(band: Band, pos: Float32Array, org: number[], unit: string): string {
  const rows = ['A からの距離 (' + unit + '),高さ (' + unit + '),x,y,z,線からのずれ (' + unit + '、左が正)'];
  // 距離の順に並べる
  const order = Array.from({ length: band.n }, (_, k) => k).sort((p, q) => band.t[p] - band.t[q]);
  for (const k of order) {
    const i = band.idx[k];
    rows.push([band.t[k].toFixed(3), (band.z[k] + org[2]).toFixed(3), (pos[i * 3] + org[0]).toFixed(3), (pos[i * 3 + 1] + org[1]).toFixed(3), (pos[i * 3 + 2] + org[2]).toFixed(3), band.off[k].toFixed(3)].join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

export interface ProfileOpts {
  unit: string;
  org: number[];
  color: (i: number) => [number, number, number];   // 点の番号から色
  title: () => string;                               // 図の左上に書く文字 (線の位置など)
  dark: () => boolean;
  onStep: (dir: number, step: number) => void;      // 次・前の断面
  onSwap: () => void;                                // 向きを逆に
  onWidth: (w: number) => void;
  onClose: () => void;
  saveCsv: () => void;
  width: number;
  /** 【追加 0.1074】比べている面 (設計面) の高さ (A からの距離 → 原点からの差の高さ。面の外は NaN)。無ければ描かない */
  surface?: () => ((t: number) => number) | null;
}

/** 断面図の欄 (下に出す)。中の図は Canvas 2D で、点は画素に直に書く */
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

  /** 帯の点と線の長さを渡して描き直す (keep なら今の見方のまま) */
  setBand(band: Band, L: number, keep = false) {
    this.band = band; this.L = L; this.picks = [];
    if (!keep) this.fit(); else this.schedule();
    this.showInfo();
  }
  fit() {
    const b = this.band, W = this.cv.clientWidth || 1, H = this.cv.clientHeight || 1;
    let lo = Infinity, hi = -Infinity;
    if (b) for (let k = 0; k < b.n; k++) { const z = b.z[k]; if (z < lo) lo = z; if (z > hi) hi = z; }
    if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
    // 飛び点 (空中のノイズなど) で図が潰れないよう、上と下の 0.5% を除いた高さに合わせる
    if (b && b.n > 200) { const r = percentileRange(b.z, b.n, 1, 0, lo, hi, 0.005, 0.005); if (r) { const m = (r[1] - r[0]) * 0.08; lo = Math.max(lo, r[0] - m); hi = Math.min(hi, r[1] + m); } }
    const zr = Math.max(hi - lo, 1e-3), tr = Math.max(this.L, 1e-3);
    this.k = Math.min((W - 100) / tr, (H - 50) / (zr * this.vex));
    if (!(this.k > 0)) this.k = 1;
    this.cx = tr / 2; this.cz = (lo + hi) / 2;
    this.schedule();
  }
  toScreen(t: number, z: number): [number, number] {
    const W = this.cv.clientWidth, H = this.cv.clientHeight;
    return [(W + 30) / 2 + (t - this.cx) * this.k, (H - 4) / 2 - (z - this.cz) * this.k * this.vex];
  }
  toWorld(x: number, y: number): [number, number] {
    const W = this.cv.clientWidth, H = this.cv.clientHeight;
    return [this.cx + (x - (W + 30) / 2) / this.k, this.cz - (y - (H - 4) / 2) / (this.k * this.vex)];
  }
  // 断面の図で押した所に近い点を選ぶ (近くに無ければ同じ縦の筋で高さの近い点)
  pickAt(x: number, y: number) {
    const b = this.band;
    if (!b || !b.n) return;
    // 14 画素の内で一番近い点。無ければ、その縦の筋 (左右 6 画素) の点のうち、高さの近いもの (地面などに吸い付く)
    let best = -1, bd = 14 * 14, col = -1, cd = Infinity;
    for (let k = 0; k < b.n; k++) {
      const [sx, sy] = this.toScreen(b.t[k], b.z[k]);
      const d = (sx - x) * (sx - x) + (sy - y) * (sy - y);
      if (d < bd) { bd = d; best = k; }
      if (Math.abs(sx - x) <= 6 && Math.abs(sy - y) < cd) { cd = Math.abs(sy - y); col = k; }
    }
    if (best < 0) best = col;
    if (best < 0) return;
    if (this.picks.length >= 2) this.picks = [];
    this.picks.push([b.t[best], b.z[best]]);
    this.showInfo();
    this.schedule();
  }
  showInfo() {
    const b = this.band, U = ' ' + this.o.unit, oz = this.o.org[2];
    let s = '帯の点 ' + (b ? b.n.toLocaleString('ja-JP') : 0) + ' 点 ・ 線の長さ ' + fmtPointLen(this.L) + U;
    if (this.picks.length === 1) s += ' ・ 測る: 2 点目をクリック (距離 ' + fmtPointLen(this.picks[0][0]) + U + '、高さ ' + fmtPointLen(this.picks[0][1] + oz) + U + ')';
    else if (this.picks.length === 2) {
      const [p, q] = this.picks, dt = q[0] - p[0], dz = q[1] - p[1];
      s += ' ・ 水平距離 ' + fmtPointLen(Math.abs(dt)) + U + ' ・ 高低差 ' + fmtPointLen(dz) + U + (dt ? ' ・ 勾配 ' + fmtPointLen(dz / Math.abs(dt) * 100, 2) + ' %' : '');
    } else s += ' ・ 点をクリックすると測れます';
    this.info.textContent = s;
  }
  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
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
    // 点は画素に直に書く (数十万点でも速い)
    const img = c.createImageData(pw, ph), px = new Uint32Array(img.data.buffer);
    px.fill((255 << 24) | (bg[2] << 16) | (bg[1] << 8) | bg[0]);
    const b = this.band, r = Math.max(1, Math.round(dpr * 1.5));
    if (b) for (let k = 0; k < b.n; k++) {
      const [sx, sy] = this.toScreen(b.t[k], b.z[k]);
      const x0 = Math.round(sx * dpr), y0 = Math.round(sy * dpr);
      if (x0 < 0 || y0 < 0 || x0 >= pw || y0 >= ph) continue;
      const [R, G, B] = this.o.color(b.idx[k]);
      const v = (255 << 24) | (B << 16) | (G << 8) | R;
      for (let yy = y0; yy < Math.min(ph, y0 + r); yy++) for (let xx = x0; xx < Math.min(pw, x0 + r); xx++) px[yy * pw + xx] = v;
    }
    c.putImageData(img, 0, 0);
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
  savePng() {
    this.draw();
    this.cv.toBlob(blob => {
      if (!blob) return;
      downloadBlob(blob, '断面図.png');   // 【変更 0.1249】共通の downloadBlob に
    }, 'image/png');
  }
  dispose() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.box.remove();
  }
}
