// 【追加 0.1030】試験用の小さな JWW を組み立てる道具 (jwdatafmt.txt と MFC の CArchive の書き方のとおり)。
// 見出しは図形の始まりを探せる最小のもの (ezjww の試験の minimal_header_600 と同じ形)。
export const w = (v: number) => [v & 255, (v >> 8) & 255];
export const dw = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
export const d = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));
/** CString (ANSI。長さは BYTE、255 以上は FF + WORD) */
export const cs = (bytes: number[]) => bytes.length < 255 ? [bytes.length, ...bytes] : [0xff, ...w(bytes.length), ...bytes];
export const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
/** 図形の共通の値 (Ver3.51 以降の 15 バイト) */
export const base = (opt: { style?: number; color?: number; width?: number; layer?: number; group?: number } = {}) =>
  [...dw(0), opt.style ?? 1, ...w(opt.color ?? 1), ...w(opt.width ?? 0), ...w(opt.layer ?? 0), ...w(opt.group ?? 0), ...w(0)];
/** 新しいクラスの印 (FF FF、スキーマ、名前) */
export const newClass = (name: string, schema = 600) => [0xff, 0xff, ...w(schema), ...w(name.length), ...ascii(name)];
/** 件数 (WORD。0xFFFF 以上は FF FF + DWORD) */
export const count = (n: number) => n < 0xffff ? w(n) : [0xff, 0xff, ...dw(n)];
export const line = (x1: number, y1: number, x2: number, y2: number, b = base()) => [...b, ...d(x1), ...d(y1), ...d(x2), ...d(y2)];
export function text(s: number[], opt: { x?: number; y?: number; ex?: number; ey?: number; sx?: number; sy?: number; rot?: number; font?: string; base?: number[] } = {}) {
  return [...(opt.base ?? base()), ...d(opt.x ?? 0), ...d(opt.y ?? 0), ...d(opt.ex ?? 10), ...d(opt.ey ?? 0), ...dw(0),
    ...d(opt.sx ?? 2.5), ...d(opt.sy ?? 2.5), ...d(0), ...d(opt.rot ?? 0), ...cs(ascii(opt.font ?? 'MS Gothic')), ...cs(s)];
}
/** 見出し (版、メモなし、用紙 A3、16 グループの状態と縮尺 1) */
export function header(version = 600, opt: { paper?: number; scale?: number[] } = {}) {
  const b: number[] = [...ascii('JwwData.'), ...dw(version), 0, ...dw(opt.paper ?? 3), ...dw(0)];
  for (let g = 0; g < 16; g++) {
    b.push(...dw(2), ...dw(0), ...d(opt.scale?.[g] ?? 1), ...dw(0));
    for (let l = 0; l < 16; l++) b.push(...dw(2), ...dw(0));
  }
  return b;
}
export const buf = (bytes: number[]) => Uint8Array.from(bytes).buffer as ArrayBuffer;
/**
 * 【追加 0.1033】版 700 の見出しを終わりまで (jwdatafmt.txt の並び。ezjww の header_end_v700 と同じ大きさ)。
 * レイヤ名・グループ名はバイトのまま渡す。色・線種などは 0
 */
export function fullHeader(opt: { version?: number; paper?: number; layerNames?: Record<number, number[]>; groupNames?: Record<number, number[]>; states?: (g: number, l: number) => number } = {}) {
  const ver = opt.version ?? 700;
  const b: number[] = [...ascii('JwwData.'), ...dw(ver), 0, ...dw(opt.paper ?? 3), ...dw(0)];
  for (let g = 0; g < 16; g++) {
    b.push(...dw(2), ...dw(0), ...d(1), ...dw(0));
    for (let l = 0; l < 16; l++) b.push(...dw(opt.states ? opt.states(g, l) : 2), ...dw(0));
  }
  const zero = (n: number) => { for (let i = 0; i < n; i++) b.push(0); };
  zero(84 + 72);
  for (let i = 0; i < 256; i++) b.push(...cs(opt.layerNames?.[i] ?? []));
  for (let i = 0; i < 16; i++) b.push(...cs(opt.groupNames?.[i] ?? []));
  zero(28 + 16 + 4 + 24 + 24 + 8 * 28 + 56 + 80 + 8 + 10 * 8 + 10 * 16 + 8 * 16 + 5 * 20 + 4 * 16 + 44 + 20 + 40 + 32 + 8 + 257 * 8);
  for (let i = 0; i < 257; i++) { b.push(0); zero(16); }
  zero(33 * 16);
  for (let i = 0; i < 33; i++) { b.push(0); zero(4 + 80); }
  zero(10 * 28 + 32 + 16 + 4 + 48);
  return b;
}
