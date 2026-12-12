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
export function text(s: number[], opt: { kind?: number; x?: number; y?: number; ex?: number; ey?: number; sx?: number; sy?: number; rot?: number; font?: string; base?: number[] } = {}) {
  return [...(opt.base ?? base()), ...d(opt.x ?? 0), ...d(opt.y ?? 0), ...d(opt.ex ?? 10), ...d(opt.ey ?? 0), ...dw(opt.kind ?? 0),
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
 * レイヤ名・グループ名はバイトのまま渡す。色・線種などは 0。
 * 【追加 0.1034】線描画の最大幅 (負なら 1/100mm 単位)、プリンタ出力の線幅 0〜9・100〜356、dpi の印 (10 台 300・20 台 600)、
 * 線種 2〜9 と 16〜19 (形・単位・ピッチ・プリンタのピッチ)、SXF 対応線種 30〜62 (名前・長さ) も渡せる
 */
export function fullHeader(opt: {
  version?: number; paper?: number; layerNames?: Record<number, number[]>; groupNames?: Record<number, number[]>; states?: (g: number, l: number) => number;
  maxDraw?: number; pens?: number[]; extPens?: Record<number, number>; dpiFlag?: number; lineTypes?: Record<number, [number, number, number, number]>;
  sxf?: Record<number, { name: string; mm: number[] }>; drawFirst?: number; mojiBG?: number;
  mojiPad?: number; tenMm?: number[]; flags?: Record<number, number>; prtColors?: number[];   // 【追加 0.3122】プリンタ出力色 0〜9 (COLORREF)
 
  views?: Array<[number, number, number]>; rand?: Array<[number, number, number, number, number]>;   // 【追加 0.1233】保存時の表示・範囲記憶・マークジャンプ (倍率・X・Y)、ランダム線 1〜5   // 【追加 0.1232】文字の背景の増寸法、線色ごとの実点の半径、11 個の指定
} = {}) {
  const ver = opt.version ?? 700;
  const b: number[] = [...ascii('JwwData.'), ...dw(ver), 0, ...dw(opt.paper ?? 3), ...dw(0)];
  for (let g = 0; g < 16; g++) {
    b.push(...dw(2), ...dw(0), ...d(1), ...dw(0));
    for (let l = 0; l < 16; l++) b.push(...dw(opt.states ? opt.states(g, l) : 2), ...dw(0));
  }
  const zero = (n: number) => { for (let i = 0; i < n; i++) b.push(0); };
  zero(80); b.push(...dw(opt.maxDraw ?? 0)); zero(72);
  for (let i = 0; i < 256; i++) b.push(...cs(opt.layerNames?.[i] ?? []));
  for (let i = 0; i < 16; i++) b.push(...cs(opt.groupNames?.[i] ?? []));
  const view = (i: number) => { const v = opt.views?.[i] ?? [0, 0, 0]; b.push(...d(v[0]), ...d(v[1]), ...d(v[2])); };
  zero(28 + (ver >= 300 ? 16 : 0) + 4); view(0); view(1);
  for (let i = 0; i < (ver >= 300 ? 8 : 4); i++) { view(2 + i); if (ver >= 300) b.push(...dw(0)); }
  if (ver >= 300) { zero(44); b.push(...d(opt.mojiPad ?? 0), ...dw(opt.mojiBG ?? 0)); }
  zero(80 + 8 + 10 * 8);   // 複線間隔など
  for (let n = 0; n < 10; n++) b.push(...dw(opt.prtColors?.[n] ?? 0), ...dw(opt.pens?.[n] ?? 0), ...d(opt.tenMm?.[n] ?? 0.5));
  const lt = (n: number) => { const v = opt.lineTypes?.[n] ?? [0, 1, 1, 1]; b.push(...dw(v[0]), ...dw(v[1]), ...dw(v[2]), ...dw(v[3])); };
  for (let n = 2; n <= 9; n++) lt(n);
  for (let i = 0; i < 5; i++) { const v = opt.rand?.[i] ?? [0, 0, 0, 0, 0]; for (const x of v) b.push(...dw(x)); }   // 【変更 0.1233】ランダム線
  for (let n = 16; n <= 19; n++) lt(n);
  for (let i = 0; i < 10; i++) b.push(...dw(opt.flags?.[i] ?? (i === 2 ? opt.drawFirst ?? 0 : 0)));   // 【変更 0.1231】3 番目は BitMap・ソリッドを最初に描画
  b.push(...dw(opt.dpiFlag ?? 0));
  zero(20 + 40 + 32 + 8 + 257 * 8);
  for (let i = 0; i < 257; i++) b.push(0, ...dw(0), ...dw(opt.extPens?.[i] ?? 0), ...d(0.5));
  for (let n = 30; n <= 62; n++) lt(n);
  for (let n = 30; n <= 62; n++) {
    const x = opt.sxf?.[n];
    b.push(...cs(ascii(x ? x.name : '')), ...dw(x ? x.mm.length : 0));
    for (let i = 0; i < 10; i++) b.push(...d(x?.mm[i] ?? 0));
  }
  zero(10 * 28 + 32 + 16 + 4 + 48);
  return b;
}
