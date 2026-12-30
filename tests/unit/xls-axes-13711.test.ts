// 【追加 0.13711】.xls の散布図の横軸の指定を記録から読み、控えにして読みの部品へ渡す
import { describe, expect, test } from 'vitest';
import { xlsAxesFromStream } from '../../src/office-core/excel/axes';
import { XLS_SMOOTH } from '../../src/common/lib-patches.mjs';

const rec = (id: number, data: number[] = []) => [id & 255, id >> 8, data.length & 255, data.length >> 8, ...data];
const u16 = (v: number) => [v & 255, v >> 8];
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
const bof = (type: number) => rec(0x0809, [...u16(0x0600), ...u16(type), ...new Array<number>(12).fill(0)]);
const range = (min: number, max: number, flags: number) => {
  const b = new Uint8Array(42), dv = new DataView(b.buffer);
  [min, max, 2, 0, 0].forEach((v, i) => dv.setFloat64(i * 8, v, true));
  dv.setUint16(40, flags, true);
  return rec(0x101F, [...b]);
};
const chart = (xFlags: number) => [...bof(0x20), ...rec(0x1041, u16(0)), ...rec(0x101D, u16(0)), ...range(2, 8, xFlags), ...rec(0x101D, u16(1)), ...range(50, 100, 0), ...rec(0x000A)];
function book(sheet: number[]): Uint8Array {
  const name = [...'Sheet'].map(c => c.charCodeAt(0));
  const globals = (at: number) => [...bof(5), ...rec(0x0085, [...u32(at), 0, 0, name.length, 0, ...name]), ...rec(0x000A)];
  return new Uint8Array([...globals(globals(0).length), ...sheet]);
}

describe('.xls の散布図の横軸', () => {
  test('横軸 (Axis の種類 0) の指定だけを、グラフの順に読む。自動の項は入れない', () => {
    const s = book([...bof(0x10), ...chart(0x11C), ...chart(0x11F), ...chart(0x11D), ...rec(0x000A)]);
    expect(xlsAxesFromStream(s)).toEqual({ Sheet: [{ min: 2, max: 8 }, null, { max: 8 }] });
  });
  test('【追加 0.13851】同じシートを何度指しても 1 度だけ読む', () => {
    const name = [...'Sheet'].map(c => c.charCodeAt(0)), sheet = [...bof(0x10), ...chart(0x11C), ...rec(0x000A)];
    const globals = (at: number) => [...bof(5), ...Array.from({ length: 300 }, () => rec(0x0085, [...u32(at), 0, 0, name.length, 0, ...name])).flat(), ...rec(0x000A)];
    const s = new Uint8Array([...globals(globals(0).length), ...sheet]);
    expect(xlsAxesFromStream(s)).toEqual({ Sheet: [{ min: 2, max: 8 }] });
  });
  test('【追加 0.13741】項目軸の反転と、反転した軸の最大で交わる指定を読む', () => {
    const cat = (cf: number, vf: number) => [...bof(0x20), ...rec(0x1041, u16(0)), ...rec(0x101D, u16(0)), ...rec(0x1020, [...u16(1), ...u16(1), ...u16(1), ...u16(cf)]), ...rec(0x101D, u16(1)), ...range(0, 100, vf), ...rec(0x000A)];
    expect(xlsAxesFromStream(book([...bof(0x10), ...cat(5, 0x1F), ...cat(7, 0x1F), ...cat(1, 0xDF), ...cat(1, 0x1F), ...rec(0x000A)])))
      .toEqual({ Sheet: [{ catRev: true }, { catRev: true, xMaxCross: true }, { yMaxCross: true }, null] });
  });
  test('【追加 0.13741】棒のグラフにも項目軸の反転を入れる', () => {
    const { qdMarkSmooth } = new Function(XLS_SMOOTH.helpers + 'return{qdMarkSmooth}')() as { qdMarkSmooth: (b: Uint8Array, max: number, axes: unknown) => Uint8Array };
    const msg = new TextEncoder().encode(JSON.stringify({ kind: 'finished', worksheet: { name: 'Sheet', charts: [{ chart: { chartType: 'clusteredBar', series: [{}] } }] } }));
    const out = JSON.parse(new TextDecoder().decode(qdMarkSmooth(msg, 1e6, { Sheet: [{ catRev: true, xMaxCross: true }] })));
    expect(out.worksheet.charts[0].chart).toMatchObject({ catAxisOrientation: 'maxMin', valAxisCrosses: 'max' });
  });
  test('【追加 0.13721】軸の反転 (0x40) を読む', () => {
    expect(xlsAxesFromStream(book([...bof(0x10), ...chart(0x15F), ...rec(0x000A)]))).toEqual({ Sheet: [{ rev: true }] });
  });
  test('【追加 0.13751】第 2 軸の系列と値の軸を読み、複合グラフに入れる', () => {
    const fmt = (crt: number) => rec(0x1014, [...new Array<number>(16).fill(0), ...u16(0), ...u16(crt)]);
    const s = book([...bof(0x10), ...bof(0x20), ...rec(0x1045, u16(0)), ...rec(0x1045, u16(1)),
      ...rec(0x1041, u16(0)), ...fmt(0), ...rec(0x1041, u16(1)), ...rec(0x101D, u16(1)), ...range(0, 12, 0x5C), ...fmt(1), ...rec(0x000A), ...rec(0x000A)]);
    const axes = xlsAxesFromStream(s);
    expect(axes).toEqual({ Sheet: [{ sec: [1], y2: { min: 0, max: 12, rev: true } }] });
    const { qdMarkSmooth } = new Function(XLS_SMOOTH.helpers + 'return{qdMarkSmooth}')() as { qdMarkSmooth: (b: Uint8Array, max: number, axes: unknown) => Uint8Array };
    const msg = new TextEncoder().encode(JSON.stringify({ kind: 'finished', worksheet: { name: 'Sheet', charts: [{ chart: { chartType: 'clusteredBar', series: [{}, { seriesType: 'line' }] } }] } }));
    const chart = JSON.parse(new TextDecoder().decode(qdMarkSmooth(msg, 1e6, axes))).worksheet.charts[0].chart;
    expect(chart.series[1].useSecondaryAxis).toBe(true);
    expect(chart.secondaryValAxis).toMatchObject({ min: 0, max: 12, orientation: 'maxMin' });
  });
  test('【追加 0.13771】目盛りの数字の位置と凡例の位置を読む', () => {
    const s = book([...bof(0x10), ...bof(0x20), ...rec(0x1015, [...new Array<number>(16).fill(0), 0, 1, 0, 0]),
      ...rec(0x1041, u16(0)), ...rec(0x101D, u16(0)), ...rec(0x101E, [2, 0, 2]), ...rec(0x101D, u16(1)), ...rec(0x101E, [2, 0, 1]), ...rec(0x000A), ...rec(0x000A)]);
    expect(xlsAxesFromStream(s)).toEqual({ Sheet: [{ legend: 'b', catPos: 'high', valPos: 'low' }] });
    const undocked = (x: number, y: number, flags: number) => xlsAxesFromStream(book([...bof(0x10), ...bof(0x20), ...rec(0x1015, [...u32(x), ...u32(y), ...u32(0), ...u32(0), 7, 1, ...u16(flags)]), ...rec(0x000A), ...rec(0x000A)]));
    expect(undocked(1696, 3595, 0x02)).toEqual({ Sheet: [{ legend: 'b' }] });
    expect(undocked(3651, 2001, 0x12)).toEqual({ Sheet: [null] });
  });
  test('【追加 0.13781】値の札の位置を読む', () => {
    const text = (dlp: number) => rec(0x1025, [...new Array<number>(28).fill(0), ...u16(dlp), 0, 0]);
    const link = (k: number) => rec(0x1027, [...u16(4), ...u16(k), ...u16(0xFFFF)]);
    const s = book([...bof(0x10), ...bof(0x20), ...text(2), ...link(0), ...text(0), ...link(1), ...rec(0x000A), ...rec(0x000A)]);
    expect(xlsAxesFromStream(s)).toEqual({ Sheet: [{ labelPos: [[0, 'inEnd']] }] });
  });
  test('暗号化されたものは読まない', () => {
    const s = new Uint8Array([...bof(5), ...rec(0x002F, [0, 0])]);
    expect(xlsAxesFromStream(s)).toEqual({});
  });
  test('読みの部品は控えを外し、グラフの数が合うシートの散布図にだけ入れる', () => {
    const { qdAxes, qdMarkSmooth } = new Function(XLS_SMOOTH.helpers + 'return{qdAxes,qdMarkSmooth}')() as {
      qdAxes: (e: Uint8Array) => { bytes: Uint8Array; axes: unknown } | null;
      qdMarkSmooth: (b: Uint8Array, max: number, axes: unknown) => Uint8Array;
    };
    const json = new TextEncoder().encode('{"Sheet":[{"min":2,"max":8}]}');
    const q = qdAxes(new Uint8Array([1, 2, 3, ...json, ...u32(json.length), ...[...'QDXA'].map(c => c.charCodeAt(0))]))!;
    expect([...q.bytes]).toEqual([1, 2, 3]);
    expect(qdAxes(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    const msg = (n: number) => new TextEncoder().encode(JSON.stringify({ kind: 'finished', worksheet: { name: 'Sheet', charts: Array.from({ length: n }, () => ({ chart: { chartType: 'scatter', series: [{ smooth: true }] } })) } }));
    const out = JSON.parse(new TextDecoder().decode(qdMarkSmooth(msg(1), 1e6, q.axes)));
    expect(out.worksheet.charts[0].chart).toMatchObject({ catAxisMin: 2, catAxisMax: 8 });
    const two = msg(2);
    expect(qdMarkSmooth(two, 1e6, q.axes)).toBe(two);
  });
});
