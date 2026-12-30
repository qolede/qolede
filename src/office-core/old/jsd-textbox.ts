// 【追加 0.14351 (0.13541 から old-docs.ts にあった分を移して足した)】三四郎の貼り付けた文字の枠。並びの説明は docs/formats/sanshiro-jsd.md
import type { XlTextBox, XlTextStyle } from '../ooxml/xlsx';

interface Font { name: string; b: boolean; i: boolean }
interface Style { sz?: number; color?: string; font?: number }

/* 中身は、8 バイトの印、u16 の文字のバイト数、UTF-16LE の文字、書式の欄 (u16 の印・u16 の長さ・中身) の並び。
   欄 0x1000〜0x1001 はもとの書式 (段 0)、0x2000〜0x2001 は段 1 (段 0 と違う欄だけ)。欄 0x0002 は「この字の位置から後ろはこの段」。
   塗りや余白のように枠に 1 つのものは、始めの欄を使う */
export function jsdTextBox(b: Uint8Array): { text: string; box: XlTextBox } {
  const u16 = (p: number) => b[p]! | b[p + 1]! << 8;
  const u32 = (p: number) => (u16(p) | u16(p + 2) << 16) >>> 0;
  const utf16 = (a: number, z: number) => new TextDecoder('utf-16le').decode(b.subarray(a, z));
  const end = 10 + (Math.min(u16(8), b.length - 10) & ~1);
  const rgb = (p: number) => '#' + [0, 1, 2].map(i => b[p + i]!.toString(16).padStart(2, '0')).join('').toUpperCase();
  const box: XlTextBox = {}, styles: [Style, Style] = [{}, {}], fonts = new Map<number, Font>(), marks: [number, number][] = [];
  let level = 0, first: Font | undefined, line: [number, number] | undefined;
  for (let p = end; p + 4 <= b.length;) {
    const tag = u16(p), len = u16(p + 2), d = p + 4;
    p = d + len;
    if (tag === 0xFFFF || p > b.length) break;
    if (tag === 0x2000) level = 1;
    else if (tag === 0x1000 || tag === 0x1001 || tag === 0x2001) level = 0;
    else if (tag === 0x4001 && len === 4) box.fill ??= rgb(d);
    else if (tag === 0x8005 && len === 4) styles[level]!.color ??= rgb(d);
    else if (tag === 0x8000 && len === 2) styles[level]!.sz ??= u16(d) * 72 / 2540;
    else if (tag === 0x8003 && len === 2) styles[level]!.font ??= u16(d);
    else if (tag === 0x4000 && len === 8) box.pad ??= [u16(d), u16(d + 2), u16(d + 4), u16(d + 6)];
    else if (tag === 0x4002 && len === 3) line ??= [b[d]!, u16(d + 1)];
    else if (tag === 0x0002 && len === 8 && marks.length < 4096) marks.push([u32(d), u32(d + 4)]);
    else if (tag === 0x0003 && len >= 32) {
      const f: Font = { name: utf16(d + 30, d + len - (len - 30) % 2).split('\0')[0]!, b: (u16(d + 18) | u16(d + 20) << 16) >= 600, i: !!b[d + 22] };
      if (!fonts.has(u16(d))) fonts.set(u16(d), f);
      first ??= f;
    }
  }
  const look = (n: number): XlTextStyle => {
    const s = { ...styles[0], ...(n === 1 ? styles[1] : {}) };
    const f = (s.font === undefined ? undefined : fonts.get(s.font)) ?? first;
    return { ...(s.color ? { color: s.color } : {}), ...(s.sz ? { sz: s.sz } : {}), ...(f ? { font: f.name, b: f.b, i: f.i } : {}) };
  };
  Object.assign(box, look(0));
  // 行間: 方式 0 は字の大きさ × (1 + 値 %)、方式 1 は字の大きさ + 値 (0.01 mm)
  if (line?.[0] === 0) box.line = String(+(1 + line[1] / 100).toFixed(2));
  else if (line?.[0] === 1) box.line = { add: line[1] * 96 / 2540 };
  const raw = utf16(10, end).replace(/\0+$/, ''), clean = (s: string) => s.replaceAll('\r', '');
  // 段の切り替わる所で区切る (全部が段 0 なら区切らない)
  marks.sort((x, y) => x[0] - y[0]);
  if (marks.some(m => m[1] === 1)) {
    const cuts: [number, number][] = [[0, 0], ...marks];
    box.runs = cuts.map(([at, n], i) => ({ ...look(n), text: clean(raw.slice(at, cuts[i + 1]?.[0])) })).filter(r => r.text);
  }
  return { text: clean(raw), box };
}
