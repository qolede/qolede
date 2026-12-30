// 【追加】.xls の既定の列の幅 (MS-XLS の DefColWidth・StandardWidth) と ColInfo の幅。入力はこの中で組み立てる
import { describe, expect, it } from 'vitest';
import { XLS_SMOOTH } from '../../src/common/lib-patches.mjs';
import { xlsAxesFromStream, type XlsColSpec } from '../../src/office-core/excel/axes';

const rec = (id: number, data: number[] = []) => [id & 255, id >> 8, data.length & 255, data.length >> 8, ...data];
const u16 = (v: number) => [v & 255, v >> 8];
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
const bof = (type: number) => rec(0x0809, [...u16(0x0600), ...u16(type), ...new Array<number>(12).fill(0)]);
const col = (first: number, last: number, width: number, flags: number) => rec(0x007D, [...u16(first), ...u16(last), ...u16(width), ...u16(15), ...u16(flags), 0, 0]);
function book(sheet: number[]): Uint8Array {
  const name = [...'Sheet'].map(c => c.charCodeAt(0));
  const globals = (at: number) => [...bof(5), ...rec(0x0085, [...u32(at), 0, 0, name.length, 0, ...name]), ...rec(0x000A)];
  return new Uint8Array([...globals(globals(0).length), ...bof(0x10), ...sheet, ...rec(0x000A)]);
}
const read = (sheet: number[]) => { const w: Record<string, XlsColSpec> = {}; xlsAxesFromStream(book(sheet), w); return w.Sheet; };
const mark = (spec: XlsColSpec, worksheet: object) => {
  const { qdMarkSmooth } = new Function(XLS_SMOOTH.helpers + 'return{qdMarkSmooth}')() as { qdMarkSmooth: (b: Uint8Array, max: number | undefined, axes: unknown) => Uint8Array };
  const msg = new TextEncoder().encode(JSON.stringify({ kind: 'finished', worksheet: { name: 'Sheet', defaultColWidth: 8.43, colWidths: {}, charts: [], ...worksheet } }));
  return (JSON.parse(new TextDecoder().decode(qdMarkSmooth(msg, undefined, { '*w': { Sheet: spec } }))) as { worksheet: Record<string, unknown> }).worksheet;
};

describe('.xls の列の幅', () => {
  it('DefColWidth・StandardWidth・利用者の印の無い ColInfo を読む', () => {
    expect(read([...rec(0x0055, u16(8)), ...rec(0x0099, u16(2304)), ...col(1, 2, 5120, 0), ...col(3, 3, 640, 2), ...col(4, 4, 640, 1), ...col(254, 256, 512, 0)]))
      .toEqual({ base: 8, std: 9, cols: [[2, 3, 20], [255, 256, 2]] });
  });
  it('グラフの中の記録は読まない', () => {
    expect(read([...bof(0x20), ...rec(0x0055, u16(3)), ...rec(0x000A)])).toBeUndefined();
  });
  it('表示用の読みの結果に入れる。StandardWidth があれば先に使う', () => {
    expect(mark({ base: 8 }, {}).baseColWidth).toBe(8);
    const s = mark({ base: 8, std: 9.140625, cols: [[1, 2, 20]] }, { colWidths: { 2: 0 } });
    expect(s.baseColWidth).toBeUndefined();
    expect(s.defaultColWidth).toBe(9.140625);
    expect(s.colWidths).toEqual({ 1: 20, 2: 0 });
  });
});
