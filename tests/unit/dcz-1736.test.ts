// 【追加 0.1736】DynaCAD の折れ線の終わりの印の行 (1 バイト目 0x80) を頂点にしない
//   版 16・21 の見本 (15・16_標準横断図) では、見出しの 2 バイト目 = 1 の記録の最後の行が「種類、0x80、0…」(座標 0, 0) で、
//   0.1735 まではこれを折れ線の最後の頂点として読み、用紙の枠や長方形から用紙の中心 (原点) へ線を引いていた
import { expect, test } from 'vitest';
import { CadPolyline, DczReader, ParseWarn } from '../../src/cad-engine/index';

const ROW = 32;
const row = () => new Uint8Array(ROW);
const u32 = (r: Uint8Array, o: number, v: number) => { new DataView(r.buffer).setUint32(o, v >>> 0, true); return r; };
const f64 = (r: Uint8Array, x: number, y: number) => { const dv = new DataView(r.buffer); dv.setFloat64(16, x, true); dv.setFloat64(24, y, true); return r; };
const bytes = (r: Uint8Array, o: number, b: number[]) => { r.set(b, o); return r; };

/** 行を XOR して 0 を省き、先頭を付けてファイルにする (dcz-1342.test.ts の build と同じ作り) */
const build = (rows: Uint8Array[]) => {
  const flat = new Uint8Array(rows.length * ROW);
  rows.forEach((r, i) => flat.set(r, i * ROW));
  const x = flat.slice();
  for (let i = flat.length - 1; i >= ROW; i--) x[i] = flat[i] ^ flat[i - ROW];
  const packed: number[] = [];
  for (let g = 0; g < x.length; g += 32) {
    const masks: number[] = [], data: number[] = [];
    for (let k = 0; k < 4; k++) {
      let m = 0;
      for (let b = 0; b < 8; b++) { const v = x[g + k * 8 + b]; if (v || g === 0) { m |= 1 << b; data.push(v); } }
      masks.push(m);
    }
    packed.push(...masks, ...data);
  }
  const head = new TextEncoder().encode('DynaCAD16 Ver.0.00\r\n\x1a');
  const out = new Uint8Array(head.length + 5 + 1 + 64 + 32 + 8 + packed.length);
  out.set(head, 0);
  let p = head.length + 5 + 1 + 64;
  out.fill(0xff, p, p + 32); p += 32;
  out.set(packed, p - 4);
  return out.buffer;
};
const layer = () => [bytes(u32(row(), 4, 3), 8, [2, 0, 1, 1, 1]), bytes(u32(row(), 4, 2), 8, [0x41]), row()];
/** 2 バイト目 = 1 の折れ線: 見出し・2 行目・頂点 (2 行目の 4 バイト目 = 頂点の数)・終わりの印 (1 バイト目 = mark) */
const pline = (t: number, pts: [number, number][], mark: number) => {
  const n = 2 + pts.length + 1;
  const rs = [f64(bytes(u32(bytes(row(), 0, [t, 0, 1, 0xc0]), 4, n), 8, [0, 0, 1, 1, 1]), -420.5, -297), f64(bytes(u32(row(), 4, 1), 12, [0xff, 0xff, 0xff, 0xff]), 420.5, 297)];
  pts.forEach((p, k) => rs.push(f64(k ? bytes(row(), 0, [t]) : u32(bytes(row(), 0, [t]), 4, pts.length), p[0], p[1])));
  rs.push(bytes(row(), 0, [t, mark]));
  return rs;
};

test.each([0x80, 0])('終わりの印 (1 バイト目 %i) を頂点にしない (閉じた枠・開いた折れ線)', mark => {
  ParseWarn.reset();
  const frame: [number, number][] = [[-420.5, 297], [420.5, 297], [420.5, -297], [-420.5, -297]];
  const doc = DczReader.parse(build([...layer(), ...pline(0x83, frame, mark), ...pline(0x82, [[155, 161], [165, 161], [165, 121]], mark)]));
  const ps = doc._entities.filter(e => e instanceof CadPolyline) as CadPolyline[];
  expect(ps.map(p => p.vertices().length)).toEqual([4, 3]);
  expect(ps.flatMap(p => p.vertices()).some(v => v.point.x === 0 && v.point.y === 0)).toBe(false);
});
