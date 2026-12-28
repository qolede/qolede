// 【追加 0.1600】試験用の小さな JWC の組み立て (0.1481 の jwc-1481.test.ts から移した。wasm-kernels-1600.test.ts も使う)
export function makeJwc(o: { lines?: Array<[number, number, number, number, number, number, number]>; arcs?: Array<{ c: [number, number]; r: number; fl: number; s: number; e: number; t: number; style?: number; color?: number; layer?: number }>;
  texts?: Array<{ s: [number, number]; e: [number, number]; preset: number; layer: number; bytes: number[]; flags?: number }>; points?: Array<[number, number, number, number]>;
  temps?: Array<[number, number, number]>; paper?: number; write?: number; hiddenLayer?: number; layerName?: [number, string] } = {}) {
  const lines = o.lines || [], arcs = o.arcs || [], texts = o.texts || [], points = o.points || [], temps = o.temps || [];
  const pool: number[] = [];
  const refs: number[] = [];
  for (const t of texts) { refs.push(0x40000000 + pool.length); pool.push(...t.bytes, 0); }
  const head = new Uint8Array(2421);
  const sig = 'jw_cad(c)data.......a.f.m...............';
  for (let i = 0; i < sig.length; i++) head[i] = sig.charCodeAt(i);
  const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) head[at + i] = s.charCodeAt(i); };
  for (const at of [199, 399, 599, 799]) head[at] = 10;
  const csv0 = [lines.length, arcs.length, texts.length, points.length, temps.length, 3, 2, 1, 1, 1, o.write ?? 0, o.paper ?? 3, 2, 1, 0, 0, 5, 10, 0, 1, 2, 3, 4, 5, 6, 5, 5, 259, 0, 0, 518, 0];
  put(200, csv0.join(','));
  put(400, '0.5,0.0,3.0,15.0,1,1,0,0,0,2,0.0,0.0,0.0,0.0,0.0,0.0,0,0,0,1000.000,100.000,200.000,300.000,400.000,500.000,0,0,1');
  const hex = (v: number) => v.toString(16).padStart(4, '0');
  put(600, '4000:0000,' + hex(0x4000 + (pool.length >> 16)) + ':' + hex(pool.length & 0xFFFF) + ',0,0,1,0,0,1,0,0,1,0,0,1,0,0,1,36,-23.45,1.5,0,-1,14,0');
  const dv = new DataView(head.buffer);
  temps.forEach(([x, y, lay], i) => { dv.setFloat32(800 + (i + 1) * 4, x, true); dv.setFloat32(1204 + (i + 1) * 4, y, true); head[1608 + i + 1] = lay; });
  // 文字の大きさ 0〜10: 色 2。1〜10 は、幅 3.0・高さ 3.0 mm・間隔 0
  dv.setUint16(1709, 2, true);   // 0 番 (自由な大きさ) は色だけ
  for (let i = 1; i <= 10; i++) { dv.setUint16(1709 + 2 * i, 2, true); dv.setUint16(1709 + 22 + 2 * i, 30, true); dv.setUint16(1709 + 44 + 2 * i, 30, true); }
  for (let g = 0; g < 16; g++) dv.setFloat32(1797 + 4 * g, 1, true);
  for (let i = 0; i < 272; i++) { head[1861 + i] = 1; head[1861 + 272 + i] = 1; }
  if (o.hiddenLayer !== undefined) head[1861 + 272 + 16 + o.hiddenLayer] = 0;
  for (let g = 0; g < 16; g++) head[1861 + 544 + g] = g << 4;
  const body: number[] = [];
  const f32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); body.push(...b); };
  const u16 = (v: number) => body.push(v & 255, v >> 8);
  const u32 = (v: number) => body.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24);
  for (const [x1, y1, x2, y2, style, color, layer] of lines) { f32(x1); f32(y1); f32(x2); f32(y2); body.push(style, color, layer, 0); u16(0); }
  for (const a of arcs) { f32(a.c[0]); f32(a.c[1]); f32(a.r); u16(a.fl); u32(Math.round(a.s * 65536)); u32(Math.round(a.e * 65536)); u32(Math.round(a.t * 65536)); body.push(a.style ?? 1, a.color ?? 1, a.layer ?? 0, 0); u16(0); }
  texts.forEach((t, i) => { f32(t.s[0]); f32(t.s[1]); f32(t.e[0]); f32(t.e[1]); u32(refs[i]); body.push(t.preset, t.layer); u16(t.flags ?? 0); });
  body.push(...pool);
  for (const [x, y, layer, color] of points) { f32(x); f32(y); body.push(layer, color); u16(0); }
  const names = new Uint8Array(2304);
  if (o.layerName) { const [idx, s] = o.layerName; for (let i = 0; i < s.length; i++) names[idx * 8 + i] = s.charCodeAt(i); }
  const out = new Uint8Array(2421 + body.length + 2304);
  out.set(head); out.set(body, 2421); out.set(names, 2421 + body.length);
  return out;
}

// 【追加 0.9942】試験用の小さな JWK (jwk-4521.test.ts の組み立てと同じ作り。wasm-kernels-9901.test.ts が使う)
const latin = (s: string) => Array.from(s, c => c.charCodeAt(0) & 255);
export function makeJwk(o: { lines?: number[][]; arcs?: number[][]; points?: number[][]; texts?: Array<{ rec: (ref: number) => number[]; bytes: number[] }>; csv?: string; scale?: string; name?: number[]; trailing?: number[]; refBase?: number } = {}) {
  const L = o.lines || [], A = o.arcs || [], P = o.points || [], T = o.texts || [];
  const pool: number[] = [];
  const recs: number[] = [];
  for (const t of T) { recs.push(...t.rec((o.refBase ?? 0x40000000) + pool.length)); pool.push(...t.bytes, 0); }
  const head = new Array(400).fill(0x20);
  head.splice(0, 40, ...latin('jw_cad(c)sym' + '.'.repeat(27) + '\0'));
  const name = o.name || [];
  for (let i = 40; i < 104; i++) head[i] = 0;
  head.splice(40, name.length, ...name);
  head[199] = 0x0A;
  const csv = latin(o.csv ?? [L.length, A.length, P.length, T.length, '4.000000', '4.000000', '0.048889', pool.length, o.scale ?? '100'].join(','));
  head.splice(200, csv.length, ...csv);
  head[200 + csv.length] = 0;
  head[399] = 0x0A;
  return new Uint8Array([...head, ...L.flat(), ...A.flat(), ...P.flat(), ...recs, ...pool, ...(o.trailing || [])]);
}
export const jwkF32 = (...v: number[]) => { const b = new Uint8Array(4 * v.length); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setFloat32(4 * i, x, true)); return [...b]; };
export const jwkI32 = (...v: number[]) => { const b = new Uint8Array(4 * v.length); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setInt32(4 * i, x, true)); return [...b]; };
