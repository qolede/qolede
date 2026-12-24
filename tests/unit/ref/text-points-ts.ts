// 【追加 0.11971】0.1597〜0.11951 の rust/kernels の text_points・text_state (行ごとの記録を返す口。0.11971 で tp_begin・tp_feed に換えた) と同じ記録を
// TypeScript で作る。その口を呼んでいた、凍結した点群の読み取り (points-10975 〜 points-11971 の point-read.ts) が使う。
import { fieldNum, textFieldRange, textFields } from './text-fields-ts';
import { numberAtBytes } from './num-text-ts';

/** 記録は 1 行に 10 個: [種類 (0 読めた・1 数でない・2 速い道で読めない), x, y, z, r, g, b, i, c, 0]。種類 2 は x・y に行の始め・終わり */
export function textPoints(buf: Uint8Array, a: number, nl: number, delim: number, cols: Int32Array | number[], skip: number, lineNo: number, k: number, last: boolean) {
  const rec: number[] = [];
  const line = (ls: number, le: number) => {
    if (skip > 0) { skip--; return; }
    if (ls === le || (le - ls === 1 && buf[ls] === 13)) return;
    const idx = lineNo++;
    if (k > 1 && idx % k !== 0) return;
    const nf = textFields(buf, ls, le, delim);
    if (!nf) { rec.push(2, ls, le, 0, 0, 0, 0, 0, 0, 0); return; }
    const p: number[] = [];
    for (let q = 0; q < 3; q++) {
      const i = cols[q]!, r = i < nf ? textFieldRange(i) : [0, 0];
      p.push(r[0] === r[1] ? NaN : numberAtBytes(buf, r[0]!, r[1]!));
    }
    if (!p.every(Number.isFinite)) { rec.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1); return; }
    rec.push(0, ...p);
    for (let q = 3; q < 8; q++) rec.push(fieldNum(buf, cols[q]!, nf));
    rec.push(0);
  };
  for (let p: number; (p = buf.indexOf(nl, a)) >= 0; a = p + 1) line(a, p);
  if (last && a < buf.length) { line(a, buf.length); a = buf.length; }
  return { rec, next: a, skip, lineNo };
}
