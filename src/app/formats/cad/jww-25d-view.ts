// =================================================================================================
// 【追加 0.4303】Jw_cad の 2.5D の立体の線を見る (操作盤の「立体」、#view-shp3d を借りる)。
//   線は読むときに作ってある (cad-engine/jww/solid25d、CadDocument._jww.d25)。ここでは WebGL2 で描くだけ。
//   回し方は Shapefile・LandXML の 3D と同じ (Gl3d: ドラッグで回す、Shift+ドラッグで動かす、ホイールで拡大縮小)。
//   「透視」と「平行 (アイソメ)」を切り替えられる。レイヤごとに出す・隠すを選べる (最初は 2.5D の文字のあるレイヤと立面のレイヤ)。
//   Jw_cad と違い、隠れた線は消さない (線だけ。面は作らない)。Esc・「閉じる」・もう一度「立体」で元の図に戻る。
// =================================================================================================
import type { CadDocument } from '../../../cad-engine/common/model';
import type { Jww25d } from '../../../cad-engine/jww/solid25d';
import { Gl3d, type Scene } from '../landxml/landxml-gl';
import { compileGlProgram, mat4LookAt, mat4MulF32, mat4Perspective } from '../../../common/gl-common';   // 【変更 0.10814】
import { GlNote } from '../../shell/gl-note';
import { htmlButton, htmlEl } from '../../../common/text/html';

const VS = `#version 300 es
in vec3 aPos;
in vec3 aCol;
uniform mat4 uM;
uniform float uVex;
out vec3 vC;
void main() { vC = aCol; gl_Position = uM * vec4(aPos.x, aPos.y, aPos.z * uVex, 1.0); }`;
const FS = `#version 300 es
precision highp float;
in vec3 vC;
out vec4 o;
void main() { o = vec4(vC, 1.0); }`;

/* 平行投影 (列を先にした 4×4) */
const mat4Ortho = (hw: number, hh: number, n: number, f: number) =>
  new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);

/* 2.5D の線を色つきの LINES で描く 3D */
export class Jww25dGl extends Gl3d {
  progL: WebGLProgram | null = null;
  bufs: { vao: WebGLVertexArrayObject | null; vb: WebGLBuffer | null; cb: WebGLBuffer | null; n: number; name: string }[] = [];
  shown = new Set<string>();
  ortho = false;
  // 2.5D の線を 3D の場面に置く。範囲は最初に出すレイヤで決める
  constructor(view: HTMLElement, d: Jww25d) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    // 範囲は最初に出すレイヤで (隠したレイヤの離れた線で小さくならないように)。出すレイヤが無ければ全部
    const first = d.layers.some(l => l.on) ? d.layers.filter(l => l.on) : d.layers;
    for (const l of first) for (let i = 0; i < l.segs.length; i += 3) {
      const x = l.segs[i], y = l.segs[i + 1], z = l.segs[i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (!(x0 <= x1)) { x0 = y0 = z0 = 0; x1 = y1 = z1 = 1; }
    const scene: Scene = { org: [0, 0], zBase: 0, tins: [], zr: [z0, z1], box: { w: Math.max(x1 - x0, 1e-3), h: Math.max(y1 - y0, 1e-3), z0, z1: Math.max(z1, z0 + 1e-3), x0, y0 }, lines: [], cg: [], zone: null, datum: '', csText: '' };
    super(view, scene, document.createElement('div'));
    this.vex = 1;
    this.canvas.setAttribute('aria-label', 'Jw_cad の 2.5D の立体の線');
    const gl = this.gl;
    if (!gl || !super.ok) return;
    try { this.progL = compileGlProgram(gl, VS, FS); } catch (e) { this.err = (e as Error).message; return; }
    const lp = gl.getAttribLocation(this.progL, 'aPos'), lc = gl.getAttribLocation(this.progL, 'aCol');
    for (const l of d.layers) {
      // 色は線ごと → 頂点ごと (始点・終点に同じ色)
      const n = l.segs.length / 3, col = new Uint8Array(n * 3);
      for (let i = 0; i < n; i++) { const s = Math.floor(i / 2) * 3; col[i * 3] = l.cols[s]; col[i * 3 + 1] = l.cols[s + 1]; col[i * 3 + 2] = l.cols[s + 2]; }
      const vao = gl.createVertexArray(), vb = gl.createBuffer(), cb = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, l.segs, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, cb);
      gl.bufferData(gl.ARRAY_BUFFER, col, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(lc); gl.vertexAttribPointer(lc, 3, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindVertexArray(null);
      this.bufs.push({ vao, vb, cb, n, name: l.name });
      if (l.on) this.shown.add(l.name);
    }
    this.home();
  }
  override get ok() { return super.ok && !!this.progL; }   // 描く用意ができているか (線を描く部品も)
  /* Jw_cad のアイソメ図と同じ向き (南西から、真上から 35.26°) */
  iso() { this.yaw = -Math.PI / 4; this.pitch = Math.atan(1 / Math.SQRT2); this.schedule(); }
  /* 全体が入る大きさで、南西の斜め上から */
  home() { this.fit(); this.dist = this.radius * 1.9; this.iso(); }
  protected override bgColor() { return [1, 1, 1]; }   // Jw_cad と同じ白 (線の色は印刷向けの色で、黒が多い)
  override draw() {   // 2.5D の形を描く
    const gl = this.gl, prog = this.progL;
    if (!gl || !prog) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.W * dpr)), h = Math.max(1, Math.round(this.H * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const near = Math.max(this.dist - this.radius * 1.6, this.dist * 0.01), far = this.dist + this.radius * 3;
    const hh = this.dist * Math.tan(Math.PI / 8);
    const proj = this.ortho ? mat4Ortho(hh * w / h, hh, this.dist - this.radius * 3, far) : mat4Perspective(Math.PI / 4, w / h, near, far);
    const m = mat4MulF32(proj, mat4LookAt(this.eye(), this.target, [0, 0, 1]));
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uM'), false, m);
    gl.uniform1f(gl.getUniformLocation(prog, 'uVex'), this.vex);
    for (const b of this.bufs) if (this.shown.has(b.name)) { gl.bindVertexArray(b.vao); gl.drawArrays(gl.LINES, 0, b.n); }
    gl.bindVertexArray(null);
  }
  override dispose() {   // WebGL の物を放す
    const gl = this.gl;
    if (gl) {
      for (const b of this.bufs) { gl.deleteBuffer(b.vb); gl.deleteBuffer(b.cb); gl.deleteVertexArray(b.vao); }
      if (this.progL) gl.deleteProgram(this.progL);
    }
    this.bufs = [];
    super.dispose();
  }
}

/* 数を「1,234」に */
const n = (v: number) => v.toLocaleString('ja-JP');

export const Jww25dView = {
  st: null as null | { d: Jww25d; open: boolean; gl: Jww25dGl | null; hidden: [HTMLElement, string][]; key: ((e: KeyboardEvent) => void) | null },
  /* 図面を開いたとき (shell/preview-strategies)。2.5D の線があればボタンを出す */
  offer(doc: CadDocument | null) {
    Jww25dView.dispose();
    const d = doc?._jww?.d25;
    if (d && d.layers.length) Jww25dView.st = { d, open: false, gl: null, hidden: [], key: null };
    Jww25dView.sync();
  },
  sync() {   // 2.5D のボタンを今の図面に合わせる
    const b = document.getElementById('tb-jww25d');
    if (!b) return;
    const st = Jww25dView.st;
    b.hidden = !st;
    b.classList.toggle('active', !!st?.open);
    b.setAttribute('aria-pressed', String(!!st?.open));
    b.title = st?.open ? '立体を閉じて元の図に戻る (Esc)' : 'Jw_cad の 2.5D (線の端の高さ・立面の奥行の文字) を立体の線で見る';
  },
  toggle() { const st = Jww25dView.st; if (!st) return; if (st.open) Jww25dView.close(); else Jww25dView.open(); },
  // 2.5D の表示を開く (ほかの表示を隠して 3D の場面を出す)
  open() {
    const st = Jww25dView.st, host = document.getElementById('view-shp3d');
    if (!st || st.open || !host) return;
    st.open = true;
    st.hidden = [];
    document.querySelectorAll<HTMLElement>('.viewer-element').forEach(el => {
      if (el !== host && el.style.display && el.style.display !== 'none') { st.hidden.push([el, el.style.display]); el.style.display = 'none'; }
    });
    host.textContent = '';
    host.style.display = 'flex';
    host.setAttribute('aria-label', 'Jw_cad の 2.5D の立体');
    Jww25dView.sync();
    const d = st.d;
    const bar = htmlEl('div', 's3-bar');
    bar.appendChild(htmlButton('閉じる', '立体を閉じて元の図に戻る (Esc)', () => Jww25dView.close()));
    bar.appendChild(htmlButton('全体', '全体が入る大きさと向きに戻す', () => st.gl?.home()));
    const proj = htmlButton('アイソメ', '透視 (遠くが小さい) と平行投影 (アイソメ。Jw_cad のアイソメ図と同じ向き) を切り替える', () => {
      const g = st.gl;
      if (!g) return;
      g.ortho = !g.ortho;
      if (g.ortho) g.iso(); else g.schedule();
      proj.textContent = g.ortho ? '透視' : 'アイソメ';
    });
    bar.appendChild(proj);
    // レイヤ (出す・隠す)
    const lay = htmlEl('details', 's3-layers') as HTMLDetailsElement;
    lay.appendChild(htmlEl('summary', '', 'レイヤ'));
    const list = htmlEl('div', 's3-list');
    lay.appendChild(list);
    for (const l of [...d.layers].sort((a, b) => a.name.localeCompare(b.name, 'ja'))) {
      const lab = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = l.on;
      cb.addEventListener('change', () => { const g = st.gl; if (!g) return; if (cb.checked) g.shown.add(l.name); else g.shown.delete(l.name); g.schedule(); });
      lab.append(cb, ' ' + l.name + (l.elevation ? ' (立面)' : l.labels ? ' (高さ ' + n(l.labels) + ')' : ' (高さ 0)'));
      list.appendChild(lab);
    }
    bar.appendChild(lay);
    const info = htmlEl('span', '', '');
    bar.appendChild(info);
    const view = htmlEl('div', 's3-view');
    host.append(bar, view);
    st.key = (e: KeyboardEvent) => { if (e.key === 'Escape' && Jww25dView.st === st && st.open) { e.preventDefault(); e.stopPropagation(); Jww25dView.close(); } };
    document.addEventListener('keydown', st.key, true);
    const gl = new Jww25dGl(view, d);
    if (!gl.ok) { gl.dispose(); info.textContent = GlNote.unavailable('立体', gl.err); return; }
    st.gl = gl;
    const segs = d.layers.reduce((a, l) => a + l.segs.length / 6, 0);
    info.textContent = '線 ' + n(segs) + ' 本 ・ 高さ・奥行の文字 ' + n(d.labels) + ' 個 (' + d.unit + ' 単位)' +
      (d.skipped ? ' ・ 描けない書き方 ' + n(d.skipped) + ' 個 (管・球・螺旋など。例: ' + d.skippedSamples.slice(0, 3).map(s => '「' + s + '」').join('') + ')' : '') +
      ' ・ 隠れた線も描いています ・ ドラッグで回す、Shift+ドラッグで動かす、ホイールで拡大縮小';
  },
  close() {   // 2.5D の表示を閉じる
    const st = Jww25dView.st;
    if (!st || !st.open) return;
    st.open = false;
    if (st.key) { document.removeEventListener('keydown', st.key, true); st.key = null; }
    if (st.gl) { st.gl.dispose(); st.gl = null; }
    const host = document.getElementById('view-shp3d');
    if (host) { host.style.display = 'none'; host.textContent = ''; host.setAttribute('aria-label', 'Shapefile の 3D の表示'); }
    for (const [el, dsp] of st.hidden) el.style.display = dsp;
    st.hidden = [];
    const r: any = window.currentCadRenderer;
    if (r && typeof r._queueDraw === 'function') { try { r.resize?.(); } catch { /* 大きさの合わせ直しは無くてもよい */ } r._queueDraw(); }
    Jww25dView.sync();
  },
  /* 別のファイルを開くとき (shell/show-preview の先頭)。立体を閉じてボタンを隠す */
  dispose() {
    const st = Jww25dView.st;
    if (st) {
      if (st.key) document.removeEventListener('keydown', st.key, true);
      if (st.gl) st.gl.dispose();
      if (st.open) {
        const host = document.getElementById('view-shp3d');
        if (host) { host.style.display = 'none'; host.textContent = ''; host.setAttribute('aria-label', 'Shapefile の 3D の表示'); }
      }
      Jww25dView.st = null;
    }
    Jww25dView.sync();
  },
};
