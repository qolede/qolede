// 【追加 0.17221】試験で使う EMF・WMF を組み立てる (見本のファイルはリポジトリに入れないので、[MS-EMF]・[MS-WMF]・[MS-EMFPLUS] の並びから作る)
const cat = (a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
export const i32 = (...v: number[]) => new Uint8Array(new Int32Array(v).buffer);
export const u32 = (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
export const f32 = (...v: number[]) => new Uint8Array(new Float32Array(v).buffer);
export const i16 = (...v: number[]) => new Uint8Array(new Int16Array(v).buffer);
export const u16s = (s: string) => new Uint8Array(new Uint16Array([...s].flatMap(c => c.length > 1 ? [c.charCodeAt(0), c.charCodeAt(1)] : [c.charCodeAt(0)])).buffer);
const pad = (b: Uint8Array, n = 4) => b.length % n ? cat([b, new Uint8Array(n - b.length % n)]) : b;

/* EMF の命令 1 つ */
export const rec = (type: number, ...parts: Uint8Array[]) => { const d = pad(cat(parts)); return cat([u32(type, d.length + 8), d]); };
/* EMF: 装置は 1 画素 = 1/96 インチに近い 960 × 960 画素 = 254 × 254 mm。frame は画素 */
export function emf(frame: [number, number, number, number], recs: Uint8Array[], desc = ''): Uint8Array {
  const d = desc ? u16s(desc) : new Uint8Array(0), k = 25.4 / 96 * 100;
  const body = cat([...recs, rec(14, u32(0, 16, 20))]), hl = 88 + pad(d).length;
  const h = cat([u32(1, hl), i32(...frame), i32(...frame.map(v => Math.round(v * k))), u32(0x464d4520, 0x10000, hl + body.length, recs.length + 2, 1, desc ? d.length / 2 : 0, desc ? 88 : 0, 0), i32(960, 960, 254, 254), pad(d)]);
  return cat([h, body]);
}
export const pen = (i: number, style: number, width: number, color: number) => rec(38, u32(i, style), i32(width, 0), u32(color));
export const brush = (i: number, style: number, color: number, hatch = 0) => rec(39, u32(i, style, color, hatch));
export const select = (i: number) => rec(37, u32(i));
export const STOCK = 0x80000000;
export const font = (i: number, h: number, face: string, o: { esc?: number; weight?: number; italic?: number; charset?: number; w?: number } = {}) =>
  rec(82, u32(i), i32(h, o.w ?? 0, o.esc ?? 0, o.esc ?? 0, o.weight ?? 400), new Uint8Array([o.italic ?? 0, 0, 0, o.charset ?? 1, 0, 0, 0, 0]), u16s(face.padEnd(32, '\0')));
export const text = (x: number, y: number, s: string, dx: number[] | null = null, opts = 0, rect = [0, 0, 0, 0]) => {
  const t = pad(u16s(s)), n = t.length;
  return rec(84, i32(0, 0, 0, 0), u32(1), f32(1, 1), i32(x, y), u32(s.length, 76, opts), i32(...rect), u32(dx ? 76 + n : 0), t, dx ? i32(...dx) : new Uint8Array(0));
};
/* 24 ビットの下から上への DIB。px は上の行から [r, g, b] */
export function dib24(w: number, h: number, px: (x: number, y: number) => [number, number, number]) {
  const st = Math.ceil(w * 3 / 4) * 4, bits = new Uint8Array(st * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = px(x, y); bits.set([c[2], c[1], c[0]], (h - 1 - y) * st + x * 3); }
  return { head: cat([u32(40), i32(w, h), i16(1, 24), u32(0, bits.length, 0, 0, 0, 0)]), bits };
}
export const stretch = (dst: number[], src: number[], d: { head: Uint8Array; bits: Uint8Array }, rop = 0xcc0020) =>
  rec(81, i32(0, 0, 0, 0, dst[0]!, dst[1]!, src[0]!, src[1]!, src[2]!, src[3]!), u32(80, d.head.length, 80 + d.head.length, d.bits.length, 0, rop), i32(dst[2]!, dst[3]!), d.head, d.bits);
export const shape = (type: number, ...v: number[]) => rec(type, i32(...v));
export const poly = (type: number, pts: number[]) => rec(type, i32(0, 0, 0, 0), u32(pts.length / 2), i32(...pts));

/* EMF+ の命令 1 つと、それを入れる EMF の注釈 */
export const plus = (type: number, flags: number, ...parts: Uint8Array[]) => { const d = pad(cat(parts)); return cat([new Uint8Array(new Uint16Array([type, flags]).buffer), u32(d.length + 12, d.length), d]); };
export const plusComment = (...r: Uint8Array[]) => { const d = cat([u32(0x2b464d45), ...r]); return rec(70, u32(d.length), d); };
export const plusHeader = (dual: boolean) => plus(0x4001, dual ? 1 : 0, u32(0xdbc01002, 1, 96, 96));
const VER = u32(0xdbc01002);
export const plusObj = (type: number, id: number, ...parts: Uint8Array[]) => plus(0x4008, type << 8 | id, VER, ...parts);

/* WMF の命令 1 つ (引数は 16 ビット) */
export const wrec = (func: number, ...parts: Uint8Array[]) => { const d = pad(cat(parts), 2); return cat([u32(d.length / 2 + 3), i16(func), d]); };
export function wmf(recs: Uint8Array[], place?: { box: [number, number, number, number]; inch: number }): Uint8Array {
  const body = cat([...recs, wrec(0)]), max = Math.max(...recs.map(r => r.length / 2));
  const h = cat([i16(1, 9, 0x300), u32(9 + body.length / 2), i16(16), u32(max), i16(0)]);
  if (!place) return cat([h, body]);
  const p = cat([u32(0x9ac6cdd7), i16(0, ...place.box, place.inch), u32(0)]);
  const sum = new Uint16Array(p.buffer.slice(0, 20)).reduce((a, b) => a ^ b, 0);
  return cat([p, i16(sum), h, body]);
}
export const join = cat;

/* 命令をひととおり使った図 (試験と見比べに使う) */
export function sampleWmf(place = true): Uint8Array {
  const d = dib24(4, 2, (x, y) => [x * 80, y * 200, 128]);
  const sjis = new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x41, 0x42]);   // 「日本語AB」
  const face = new Uint8Array(32); face.set([0x82, 0x6c, 0x82, 0x72, 0x20, 0x83, 0x53, 0x83, 0x56, 0x83, 0x62, 0x83, 0x4e]);   // 「ＭＳ ゴシック」
  return wmf([
    wrec(0x20b, i16(0, 0)), wrec(0x20c, i16(600, 800)), wrec(0x102, i16(1)),
    wrec(0x2fa, i16(0, 4, 0), u32(0x0000ff)), wrec(0x2fc, i16(0), u32(0xffcc99), i16(0)), wrec(0x12d, i16(0)), wrec(0x12d, i16(1)),
    wrec(0x41b, i16(150, 200, 20, 20)), wrec(0x418, i16(150, 420, 20, 240)), wrec(0x61c, i16(40, 40, 150, 640, 20, 460)),
    wrec(0x2fc, i16(2), u32(0x008000), i16(4)), wrec(0x12d, i16(2)), wrec(0x324, i16(3, 20, 300, 110, 180, 200, 300)),
    wrec(0x81a, i16(300, 420, 180, 240, 320, 420, 180, 240)), wrec(0x830, i16(180, 640, 300, 460, 320, 640, 180, 460)), wrec(0x817, i16(180, 780, 300, 660, 320, 780, 180, 660)),
    wrec(0x538, i16(2, 4, 4, 20, 340, 200, 340, 200, 460, 20, 460, 60, 370, 160, 370, 160, 430, 60, 430)),
    wrec(0xf43, u32(0xcc0020), i16(0, 2, 4, 0, 0, 120, 160, 340, 240), d.head, d.bits),
    wrec(0x2fb, i16(-48, 0, 0, 0, 400), new Uint8Array([0, 0, 0, 128, 0, 0, 0, 0]), face), wrec(0x12d, i16(3)), wrec(0x209, u32(0x800000)), wrec(0x12e, i16(0)),
    wrec(0xa32, i16(350, 440, 8, 0), sjis, i16(24, 24, 24, 24, 24, 24, 24, 24)), wrec(0x521, i16(8), sjis, i16(420, 440)),
    wrec(0x1e), wrec(0x416, i16(580, 200, 480, 20)), wrec(0x1f0, i16(1)), wrec(0x2fc, i16(0), u32(0x00ffff), i16(0)), wrec(0x12d, i16(1)), wrec(0x418, i16(640, 260, 460, -20)), wrec(0x127, i16(-1)),
    wrec(0x61d, u32(0xf00021), i16(60, 100, 500, 240)), wrec(0x214, i16(500, 400)), wrec(0x213, i16(580, 500)), wrec(0x213, i16(500, 600)),
  ], place ? { box: [0, 0, 800, 600], inch: 200 } : undefined);
}
export function sampleEmf(): Uint8Array {
  const d = dib24(8, 8, (x, y) => (x + y) % 2 ? [255, 255, 255] : [200, 30, 30]);
  return emf([0, 0, 799, 599], [
    rec(17, u32(8)), rec(10, i32(0, 0)), rec(9, i32(1600, 1200)), rec(12, i32(0, 0)), rec(11, i32(800, 600)), rec(18, u32(1)),
    pen(1, 0, 8, 0x0000ff), brush(2, 0, 0x99ccff), select(1), select(2), shape(43, 40, 40, 400, 300), shape(42, 480, 40, 840, 300), shape(44, 920, 40, 1280, 300, 80, 80),
    brush(3, 2, 0x008000, 5), select(3), poly(3, [40, 600, 220, 360, 400, 600]),
    shape(47, 480, 360, 840, 640, 840, 500, 480, 360), shape(46, 920, 360, 1280, 640, 920, 640, 1280, 360), shape(45, 1320, 360, 1560, 640, 1560, 640, 1320, 640),
    pen(4, 1, 1, 0xff0000), select(4), shape(27, 1320, 60), shape(54, 1560, 280), shape(54, 1560, 60),
    rec(59), shape(27, 60, 700), poly(5, [160, 640, 260, 760, 360, 700]), shape(54, 360, 900), shape(54, 60, 900), rec(61), rec(60), rec(63, i32(0, 0, 0, 0)),
    rec(33), rec(59), shape(42, 480, 700, 800, 940), rec(60), rec(67, u32(1)), stretch([440, 680, 400, 280], [0, 0, 8, 8], d), rec(34, i32(-1)),
    font(5, -64, 'ＭＳ 明朝', { charset: 128 }), select(5), rec(24, u32(0x800080)), text(920, 700, '日本語 ABC', [64, 64, 64, 32, 32, 32, 32]),
    font(6, -48, 'Arial', { esc: 300, weight: 700 }), select(6), text(960, 940, 'Rotated'), font(7, -48, '@ＭＳ ゴシック', { esc: 2700, charset: 128 }), select(7), text(1500, 700, '縦書き「あ」', [48, 48, 48, 48, 48, 48]),
    rec(33), rec(36, f32(0.8, 0.3, -0.3, 0.8, 200, 900), u32(2)), select(2), shape(43, 40, 40, 300, 160), rec(34, i32(-1)),
    rec(118, i32(0, 0, 0, 0), u32(2, 1, 0), i32(480, 1000), i16(-1, 0, 0, 0), i32(900, 1100), i16(0, 0, -1, 0), u32(0, 1)),
  ], '作者のソフト\0図の名前\0\0');
}
export function samplePlus(dual = false): Uint8Array {
  return emf([0, 0, 399, 299], [
    plusComment(plusHeader(dual), plus(0x4030, 2, f32(1)),
      plus(0x400a, 0x8000, u32(0x80ff0000, 1), f32(20, 20, 100, 80)),
      plusObj(1, 0, u32(4, 0, 0), f32(140, 20, 100, 80), u32(0xff0000ff, 0xffffff00, 0, 0)), plus(0x400e, 0, u32(0), f32(140, 20, 100, 80)),
      plusObj(2, 1, u32(0, 0x20, 0), f32(6), u32(1), VER, u32(0, 0xff008000)), plus(0x400d, 1, u32(3), f32(20, 140, 120, 200, 220, 140)),
      plusObj(3, 2, u32(4, 0x4000), i16(260, 20, 380, 20, 380, 100, 260, 100), new Uint8Array([0, 1, 1, 0x81])), plus(0x4014, 0x8002, u32(0xff884400)),
      plusObj(6, 3, f32(24), u32(2, 1, 0, 5), u16s('Arial')), plus(0x401c, 0x8003, u32(0xff000000, 0x40, 5), f32(20, 220, 200, 40), u16s('Hello')),
      plus(0x4025, 0, u32(1)), plus(0x402d, 0, f32(260, 140)), plus(0x402f, 0, f32(30)), plus(0x4032, 0, f32(0, 0, 60, 60)), plus(0x400a, 0xc000, u32(0xff00aaaa, 1), i16(0, 0, 100, 40)), plus(0x4026, 0, u32(1)),
      plus(0x4002, 0)),
    ...(dual ? [brush(1, 0, 0x0000ff), select(1), shape(43, 0, 0, 50, 50)] : []),
  ]);
}
