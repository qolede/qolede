// 【追加 0.12951】.xls の本当の色 (XFExt)。入力はこの中で組み立てる
import { describe, expect, it } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readXls } from '../../src/office-core/excel/reader';
import { xlsGeneralWidth } from '../../src/office-core/common/sheet-view';
import { safeFormat } from '../../src/office-core/ooxml/xlsx';

const rec = (type: number, data: number[]) => [type & 255, type >> 8, data.length & 255, data.length >> 8, ...data];
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const fakeCfb = (wb: Uint8Array): Cfb => ({ has: n => n === 'Workbook', names: () => ['Workbook'], sub: () => [], at: () => null, stream: n => (n === 'Workbook' ? wb : null) });
// 色の中身: 種類 (1 番号、2 RGB、3 テーマ)、濃淡、値
const prop = (place: number, kind: number, tint: number, value: number[]) => [...u16(place), ...u16(20), ...u16(kind), ...u16(tint & 0xffff), ...value, ...new Array(8).fill(0)];
const ext = (ixfe: number, props: number[][]) => rec(0x087D, [...u16(0x087D), ...new Array(10).fill(0), 0, 0, ...u16(ixfe), 0, 0, ...u16(props.length), ...props.flat()]);

describe('XFExt', () => {
  it('塗り・字・罫線の色を置き換える (テーマの色の濃淡と RGB)', async () => {
    const font = [...u16(220), 0, 0, ...u16(8), ...u16(400), ...u16(0), 0, 0, 0, 0, 4, 0, ...Buffer.from('Font')];
    // XF (BIFF8 の 20 バイト): 上に細線、ベタ塗り
    const xf = [...u16(0), ...u16(0), ...u16(0), 0, 0, 0, 0, ...u32(1 << 8), ...u32((8 | (1 << 26)) >>> 0), ...u16(22)];
    const head = [...rec(0x0809, [...u16(0x0600), ...u16(5), 0, 0, 0, 0]), ...rec(0x0031, font), ...rec(0x00E0, xf)];
    const exts = ext(0, [prop(4, 3, -4915, [0, 0, 0, 0]), prop(13, 2, 0, [0x66, 0xbb, 0x22, 0xff]), prop(7, 3, 8191, [1, 0, 0, 0])]);
    const bs = rec(0x0085, [...u32(0), 0, 0, 1, 0, 0x41]), tail = rec(0x000A, []);
    const pos = head.length + bs.length + exts.length + tail.length;
    const book = new Uint8Array([...head, ...rec(0x0085, [...u32(pos), 0, 0, 1, 0, 0x41]), ...exts, ...tail,
      ...rec(0x0809, [...u16(0x0600), ...u16(0x10), 0, 0, 0, 0]), ...rec(0x0203, [...u16(0), ...u16(0), ...u16(0), 0, 0, 0, 0, 0, 0, 0xf0, 0x3f]), ...tail]);
    const wb = readXls(fakeCfb(book)), x = wb.xfs[0]!;
    expect(x.fill).toBe('#D9D9D9');
    expect(x.font!.color).toBe('#66BB22');
    expect(x.border!.t!.color).toBe('#404040');
  });
});

describe('標準の表示形式の桁数', () => {
  const show = (v: number) => safeFormat(v, 'General', { width: xlsGeneralWidth(v, 30) }).text;
  it('列が広くても 11 文字まで。負の数は「−」を数えない', () => {
    expect(show(3398.4166667)).toBe('3398.416667');
    expect(show(12345678901)).toBe('12345678901');
    expect(show(-12345678901)).toBe('-12345678901');
    expect(show(-3398.4166667)).toBe('-3398.416667');
  });
});
