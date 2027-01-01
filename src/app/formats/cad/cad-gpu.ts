// 【追加 0.10743】図面の線・円・円弧・折れ線・塗りを WebGPU で描く再生器 (作者の問い 2026-12-19「WebGPU 版の再生器も作って、環境によって
// WebGL2 と WebGPU を切り替える」)。cad-gl.ts の WebGL2 の再生器と同じかけらの並び (rust/kernels/src/cad/common/gl.rs) と同じ式で描く
// (シェーダーを WGSL に書き直しただけ。数の決め方を変えるときは cad-gl.ts の VS・FS と両方を直す)。
//   ・WebGPU の準備 (アダプターと装置を得る) は待ちがあるので、最初に呼ばれたときに始め、できるまでは null を返す (その間は WebGL2 か canvas)。
//     できたら今の図面を描き直す。
//   ・設定「図面の描き方」の自動 (既定)・WebGPU で使う (【変更 0.10744】作者の決定で自動も WebGPU)。使えない・誤りが出たら WebGL2、それも無ければ canvas。
import type { GpuBackend } from './cad-gl';

/* かけら 1 つのバイト数 (cad/common/gl.rs の STRIDE 16 個の f32) */
const BYTES = 64;
/* 模様 1 つの区間の数の上限 (これを超える模様のある図面は canvas で描く)。WebGL2 の描き方 (cad-gl.ts) もこの値を使う。
   【変更 0.14061】16 → 34 (ビット 0 から並べた画面の模様は、32 ビットで最大 34 個) */
export const MAX_DASH = 34;
/* 模様の表の 1 行の数 ([数, 最大の値, 値…])。【変更 0.14061】上限から作る (別々に書くと、行の幅がずれて WebGPU だけ模様が崩れた) */
export const DASH_ROW = MAX_DASH + 2;
/* 【追加】この画素数より小さい塗りは、FS で画素を覆う割合を求める (cad-gl の VS の上の説明) */
export const SMALL_FILL = 5;

// 下のシェーダーの説明 (シェーダーの中に書くと 1 つの HTML に残るので、ここに「行 … 説明」で並べる)
//   let lw = line.x;  … 線の太さ (renderEntity と同じ式。CSS 画素)
//   let pos = max(i.along, 0.0) % total;  … 画素の幅 (前後 0.5) に入る「線のある所」の割合で覆う (canvas の破線の滑らかな端と同じ見え方)
const WGSL = /* wgsl */ `
struct U { view: vec4f, dev0: vec4f, dev1: vec4f, lw: vec4f, lw2: vec4f, bg: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> vis: array<u32>;
@group(0) @binding(2) var<storage, read> col: array<u32>;
@group(0) @binding(3) var<storage, read> dash: array<f32>;
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) color: vec4f,
  @location(1) edge: vec2f,
  @location(2) along: f32,
  @location(3) t: f32,
  @location(4) @interpolate(flat) ends: vec2f,
  @location(5) @interpolate(flat) pat: f32,
  @location(6) @interpolate(flat) lts: f32,
  @location(7) @interpolate(flat) fill: f32,
  @location(8) @interpolate(flat) seg: f32,
  @location(9) @interpolate(flat) qa: vec4f,
  @location(10) @interpolate(flat) qb: vec4f,
};
fn dev(p: vec2f) -> vec2f {
  let s = vec2f(p.x * u.view.x + u.view.y, -p.y * u.view.x + u.view.z);
  return vec2f(u.dev0.x * s.x + u.dev0.z * s.y + u.dev1.x, u.dev0.y * s.x + u.dev0.w * s.y + u.dev1.y);
}
fn clipp(d: vec2f) -> vec4f { return vec4f(d.x / u.dev1.z * 2.0 - 1.0, 1.0 - d.y / u.dev1.w * 2.0, 0.0, 1.0); }
@vertex fn vs(@builtin(vertex_index) vid: u32, @location(0) head: vec4f, @location(1) p01: vec4f, @location(2) p23: vec4f, @location(3) line: vec4f) -> VOut {
  var o: VOut;
  o.pat = head.w; o.lts = line.z; o.fill = 0.0; o.edge = vec2f(0.0, 1.0); o.along = 0.0; o.t = 0.0; o.ends = vec2f(0.0, 0.0); o.seg = 0.0;
  o.color = vec4f(0.0);
  if (vis[u32(head.y)] == 0u) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  let t = head.x;
  if (t >= 1.5) {
    o.color = select(unpack4x8unorm(col[u32(head.z)]), u.bg, t >= 2.5);
    o.fill = 1.0;
    var p = p01.xy;
    if (vid == 1u) { p = p01.zw; } else if (vid == 2u || vid == 4u) { p = p23.xy; } else if (vid == 5u) { p = p23.zw; }
    let q0 = dev(p01.xy); let q1 = dev(p01.zw); let q2 = dev(p23.xy); let q3 = dev(p23.zw);
    let lo = min(min(q0, q1), min(q2, q3)); let hi = max(max(q0, q1), max(q2, q3));
    if (max(hi.x - lo.x, hi.y - lo.y) < ${SMALL_FILL}.0) {
      o.qa = vec4f(q0, q1); o.qb = vec4f(q2, q3); o.fill = 2.0;
      o.pos = clipp(vec2f(select(lo.x - 0.5, hi.x + 0.5, vid == 1u || vid == 2u || vid == 4u), select(lo.y - 0.5, hi.y + 0.5, vid == 2u || vid == 4u || vid == 5u)));
      return o;
    }
    o.pos = clipp(dev(p));
    return o;
  }
  o.color = unpack4x8unorm(col[u32(head.z)]);
  let lw = line.x;
  let fixedPx = select(0.0, min(8.0, 1.0 + (lw - u.lw.y) * u.lw.x), u.lw.x > 0.0);
  let w = select(select(1.0, min(u.lw.w, max(0.6, lw * u.lw2.x)), u.lw.z > 0.5), fixedPx, fixedPx != 0.0);
  let hw = w * u.view.w * 0.5;
  let a = dev(p01.xy);
  let b = dev(p01.zw);
  let d = b - a;
  let len = length(d);
  let uu = select(vec2f(1.0, 0.0), d / len, len > 0.0);
  let n = vec2f(-uu.y, uu.x);
  let ext = line.w;
  let e0 = 1.0;
  let e1 = select(0.0, hw, ext >= 2.0) + 1.0;
  let side = select(-1.0, 1.0, vid == 1u || vid == 2u || vid == 4u);
  let atEnd = vid == 2u || vid == 4u || vid == 5u;
  let off = max(hw, 0.5) + 1.0;
  let p = select(a - uu * e0, b + uu * e1, atEnd) + n * side * off;
  o.edge = vec2f(side * off, hw);
  let wl = length(p01.zw - p01.xy);
  o.seg = wl * u.view.x;
  let s = select(-e0, len + e1, atEnd);
  o.t = s; o.ends = vec2f(len, ext);
  o.along = line.y * u.view.x + select(0.0, s / len * wl * u.view.x, len > 0.0);
  o.pos = clipp(p);
  return o;
}
fn dashv(row: i32, i: i32, nc: i32, mx: f32, k: f32, f: f32, screen: bool) -> f32 {
  let v = abs(dash[row * ${DASH_ROW} + 2 + (i % nc)]) * f * k;
  let w = select(max(0.3, v), v, screen || (mx > 0.0 && mx < 1.0));
  return select(w, max(w, 1.0), i % 2 == 0 && dash[row * ${DASH_ROW}] < 0.0);
}
fn edgeFn(a: vec2f, b: vec2f, p: vec2f) -> f32 { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
fn inTri(a: vec2f, b: vec2f, c: vec2f, p: vec2f) -> bool {
  let s = edgeFn(a, b, c);
  return s != 0.0 && edgeFn(a, b, p) * sign(s) >= -0.02 && edgeFn(b, c, p) * sign(s) >= -0.02 && edgeFn(c, a, p) * sign(s) >= -0.02;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  var cover = 1.0;
  if (i.fill > 1.5) {
    var n = 0.0;
    if (inTri(i.qa.xy, i.qa.zw, i.qb.xy, i.pos.xy) || inTri(i.qa.xy, i.qb.xy, i.qb.zw, i.pos.xy)) { n = 4.0; }
    for (var k = 0; k < 4 && n < 4.0; k++) {
      var d = vec2f(-0.375, -0.125);
      if (k == 1) { d = vec2f(0.125, -0.375); } else if (k == 2) { d = vec2f(0.375, 0.125); } else if (k == 3) { d = vec2f(-0.125, 0.375); }
      let p = i.pos.xy + d;
      if (inTri(i.qa.xy, i.qa.zw, i.qb.xy, p) || inTri(i.qa.xy, i.qb.xy, i.qb.zw, p)) { n += 1.0; }
    }
    if (n == 0.0) { discard; }
    cover = n / 4.0;
  } else if (i.fill < 0.5) {
    let hw = i.edge.y;
    let dist = abs(i.edge.x);
    cover = select(clamp(hw + 0.5 - dist, 0.0, 1.0), clamp(1.0 - dist, 0.0, 1.0) * (hw * 2.0), hw < 0.5);
    let j0 = (i.ends.y % 2.0) >= 1.0;
    let j1 = i.ends.y >= 2.0;
    if (j0 && i.t < 0.0) { discard; }
    if (j1 && i.t >= i.ends.x) {
      let dd = length(vec2f(i.t - i.ends.x, i.edge.x));
      cover = select(clamp(hw + 0.5 - dd, 0.0, 1.0), clamp(1.0 - dd, 0.0, 1.0) * (hw * 2.0), hw < 0.5);
    }
    if (!j0) { cover *= clamp(i.t + 0.5, 0.0, 1.0); }
    if (!j1) { cover *= clamp(i.ends.x - i.t + 0.5, 0.0, 1.0); }
    if (i.pat >= 0.0) {
      let row = i32(i.pat);
      let nc = i32(abs(dash[row * ${DASH_ROW}]));
      var f = select(u.lw2.y * i.lts, 1.0, i.lts == 0.0);
      let screen = i.lts <= 0.0;
      if (i.lts < -1e29) {
        var p = 0.0;
        for (var q = 0; q < nc; q++) { p += abs(dash[row * ${DASH_ROW} + 2 + q]); }
        f = 1.0;
        if (p > 0.0 && i.seg > 0.0) { f = i.seg / (max(1.0, floor(i.seg / p + 1e-4)) * p); }
      }
      let mx = dash[row * ${DASH_ROW} + 1] * f;
      let k = select(1.0, 1.0 / mx, !screen && mx > 0.0 && mx < 1.0);
      let m = select(nc, nc * 2, nc % 2 == 1);
      var total = 0.0;
      for (var q = 0; q < m; q++) { total += dashv(row, q, nc, mx, k, f, screen); }
      if (total > 0.0) {
        let pos = max(i.along, 0.0) % total;
        let lo = pos - 0.5;
        let hi = pos + 0.5;
        var on = 0.0;
        var acc = 0.0;
        for (var q = 0; q < m; q++) {
          let v = dashv(row, q, nc, mx, k, f, screen);
          if (q % 2 == 0) {
            for (var c = -1; c <= 1; c++) {
              let a0 = acc + f32(c) * total;
              let a1 = a0 + v;
              on += max(0.0, min(hi, a1) - max(lo, a0));
            }
          }
          acc += v;
        }
        cover *= clamp(on, 0.0, 1.0);
      }
    }
    if (cover <= 0.0) { discard; }
  }
  let a = i.color.a * cover;
  return vec4f(i.color.rgb * a, a);
}
`;

// WebGPU の型は同梱の型の宣言に無いので、ここで使う所だけを緩く書く
type Gpu = { [k: string]: any };   // eslint-disable-line @typescript-eslint/no-explicit-any

interface Dev { device: Gpu; ctx: Gpu; cv: HTMLCanvasElement; pipe: Gpu; ub: Gpu; visBuf: Gpu; visSize: number; format: string; gen: number }   // WebGPU の装置と描き場
let D: Dev | null = null;
let state: 'none' | 'wait' | 'ready' | 'dead' = 'none';
let gen = 0;

const GPUBufferUsage_ = { VERTEX: 0x20, COPY_DST: 0x8, UNIFORM: 0x40, STORAGE: 0x80 };

/* 今の図面を描き直す (準備ができた・使えなくなったとき) */
function redraw() {
  const w = window as unknown as { currentCadRenderer?: { draw(): void } };
  setTimeout(() => w.currentCadRenderer?.draw(), 0);
}

/*
 * 【追加 0.10744】WebGPU を使うのをやめ、WebGL2 (それも無ければ canvas) で描き直す (作者の決定 2026-12-19「フォールバックができるなら既定は WebGPU」)。
 * 誤り (uncapturederror)・装置の喪失・描く途中の例外で呼ぶ。開き直すまで WebGPU は試し直さない (壊れた環境で描き損じを繰り返さない)
 */
export function webgpuFail(why: unknown) {
  if (state === 'dead') return;
  console.debug('WebGPU をやめて WebGL2 で描く', why);
  state = 'dead'; D = null; gen++;
  redraw();
}

// WebGPU の準備を始める。アダプター・装置・描き場・パイプラインを起こし、どれか欠けたり失敗したら 'dead' にして WebGL2 に任せる
function start() {
  state = 'wait';
  const nav = navigator as unknown as { gpu?: Gpu };
  if (!nav.gpu) { state = 'dead'; return; }
  (async () => {
    const adapter = await nav.gpu!.requestAdapter();
    if (!adapter) throw new Error('WebGPU のアダプターが無い');
    const device = await adapter.requestDevice();
    device.addEventListener?.('uncapturederror', (e: Gpu) => webgpuFail(e.error?.message));
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('webgpu') as unknown as Gpu | null;
    if (!ctx) throw new Error('webgpu の描き場を作れない');
    const format = nav.gpu!.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: 'premultiplied' });
    const module = device.createShaderModule({ code: WGSL });
    const info = await module.getCompilationInfo?.();
    if (info?.messages?.some((m: Gpu) => m.type === 'error')) throw new Error('WGSL: ' + info.messages.map((m: Gpu) => m.message).join(' / '));
    const attrs = [0, 1, 2, 3].map(i => ({ shaderLocation: i, offset: i * 16, format: 'float32x4' }));
    const blend = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } };
    const pipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: BYTES, stepMode: 'instance', attributes: attrs }] },
      fragment: { module, entryPoint: 'fs', targets: [{ format, blend }] },
      primitive: { topology: 'triangle-list' },
    });
    const ub = device.createBuffer({ size: 96, usage: GPUBufferUsage_.UNIFORM | GPUBufferUsage_.COPY_DST });
    gen++;
    D = { device, ctx, cv, pipe, ub, visBuf: null as unknown as Gpu, visSize: 0, format, gen };
    device.lost?.then((i: Gpu) => webgpuFail('装置の喪失 ' + (i?.reason ?? '')));
    state = 'ready';
    redraw();
  })().catch(e => { console.debug('WebGPU を使えない', e); state = 'dead'; D = null; });
}

interface GpuHandle { inst: Gpu; col: Gpu; colSize: number; dash: Gpu; bind: Gpu | null; count: number }   // WebGPU に載せた図面の置き場

function buf(size: number, usage: number, data?: ArrayBufferView): Gpu {   // GPU のバッファーを作り、data があれば書き込む (大きさは 4 の倍数・16 バイト以上)
  const d = D!.device;
  const b = d.createBuffer({ size: Math.max(16, (size + 3) & ~3), usage: usage | GPUBufferUsage_.COPY_DST });
  if (data) d.queue.writeBuffer(b, 0, data.buffer, data.byteOffset, data.byteLength & ~3);
  return b;
}

const backend: GpuBackend = {
  kind: 'webgpu',
  gen: () => gen,
  canvas: () => D!.cv,
  makeScene(inst, dash) {   // 図形の表を GPU に載せる
    const h: GpuHandle = { inst: buf(inst.byteLength, GPUBufferUsage_.VERTEX, inst), col: buf(16, GPUBufferUsage_.STORAGE), colSize: 16, dash: buf(dash.byteLength, GPUBufferUsage_.STORAGE, dash), bind: null, count: inst.length / 16 };
    return h;
  },
  freeScene(h) { const g = h as GpuHandle; g.inst.destroy(); g.col.destroy(); g.dash.destroy(); },   // 図形の表を放す
  setColors(h, cols) {   // 線の色を載せ替える
    const g = h as GpuHandle;
    const pad = new Uint8Array(Math.max(16, (cols.length + 3) & ~3));
    pad.set(cols);
    if (g.colSize < pad.length) { g.col.destroy(); g.col = buf(pad.length, GPUBufferUsage_.STORAGE); g.colSize = pad.length; g.bind = null; }
    D!.device.queue.writeBuffer(g.col, 0, pad);
  },
  begin(h, W, H, u, vis) {   // 描き始め (画面の大きさ・見方・表示の印を渡す)
    const G = D!, g = h as GpuHandle;
    if (G.cv.width !== W) G.cv.width = W;
    if (G.cv.height !== H) G.cv.height = H;
    const ud = new Float32Array(24);
    ud.set([u[0], u[1], u[2], u[3], u[4], u[5], u[6], u[7], u[8], u[9], u[10], u[11], u[12], u[13], u[14], u[15], u[16], u[17], 0, 0, u[18], u[19], u[20], 1]);
    G.device.queue.writeBuffer(G.ub, 0, ud);
    const vv = new Uint32Array(Math.max(4, vis.length));
    vis.forEach((v, i) => { vv[i] = v ? 1 : 0; });
    if (G.visSize < vv.byteLength) { G.visBuf?.destroy?.(); G.visBuf = buf(vv.byteLength, GPUBufferUsage_.STORAGE); G.visSize = vv.byteLength; }
    G.device.queue.writeBuffer(G.visBuf, 0, vv);
    if (!g.bind || (g as { visRef?: Gpu }).visRef !== G.visBuf) {
      g.bind = G.device.createBindGroup({ layout: G.pipe.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: G.ub } }, { binding: 1, resource: { buffer: G.visBuf } },
        { binding: 2, resource: { buffer: g.col } }, { binding: 3, resource: { buffer: g.dash } }] });
      (g as { visRef?: Gpu }).visRef = G.visBuf;
    }
  },
  draw(h, from, to) {   // from から to までの図形を描く
    const G = D!, g = h as GpuHandle;
    const enc = G.device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: G.ctx.getCurrentTexture().createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(G.pipe);
    pass.setBindGroup(0, g.bind);
    pass.setVertexBuffer(0, g.inst);
    pass.draw(6, to - from, 0, from);
    pass.end();
    G.device.queue.submit([enc.finish()]);
  },
  end() { /* 何もしない */ },   // 描き終わり
};

/* WebGPU の再生器。まだ準備中・使えないなら null (準備は最初の呼び出しで始める) */
export function webgpuBackend(): GpuBackend | null {
  if (state === 'ready' && D) return backend;
  if (state === 'none' && typeof navigator !== 'undefined' && typeof document !== 'undefined') start();
  return null;
}
/* WebGPU が使えるか (設定の画面の案内用): 'ready' 使える・'wait' 準備中・'dead' 使えない・'none' まだ試していない */
export function webgpuState() { return state; }
