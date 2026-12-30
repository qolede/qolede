// [MS-XLS]: CellXF の斜めの罫線 (grbitDiag・dgDiag・icvDiag) と DefaultRowHeight の fDyZero
import { describe, expect, test } from 'vitest';
import { readXls } from '../../src/office-core/excel/reader';
import type { Cfb } from '../../src/office-core/common/cfb';

(globalThis as unknown as { window: unknown }).window = globalThis;

const rec = (type: number, body: number[]) => [type & 255, type >> 8, body.length & 255, body.length >> 8, ...body];
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16((v >>> 16) & 0xFFFF)];
const bof = (dt: number) => rec(0x0809, [...u16(0x0600), ...u16(dt), ...new Array(12).fill(0)]);
const xf = (w10: number, w14: number) => rec(0x00E0, [...u16(0), ...u16(0), ...u16(0), 0, 0, 0, 0, ...u32(w10), ...u32(w14), ...u16(0)]);

function book(grbit: number): Cfb {
  const head = [...bof(5), ...xf(0, 0), ...xf((grbit << 30) >>> 0, (1 << 21) | (10 << 14))];
  const sheet = [...bof(0x10), ...rec(0x0225, [...u16(2), ...u16(255)]), ...rec(0x0201, [...u16(0), ...u16(0), ...u16(1)]), ...rec(0x000A, [])];
  const bs = rec(0x0085, [...u32(0), 0, 0, 1, 0, 65]);
  const pos = head.length + bs.length + 4;
  const wb = new Uint8Array([...head, ...rec(0x0085, [...u32(pos), 0, 0, 1, 0, 65]), ...rec(0x000A, []), ...sheet]);
  return { stream: (n: string) => n === 'Workbook' ? wb : null } as unknown as Cfb;
}

describe('xls の仕様', () => {
  test('斜めの罫線の向き', async () => {
    expect(readXls(book(1)).xfs[1]!.border!.down?.style).toBe('thin');
    expect(readXls(book(1)).xfs[1]!.border!.up).toBeUndefined();
    expect(readXls(book(2)).xfs[1]!.border!.up?.style).toBe('thin');
    expect(readXls(book(3)).xfs[1]!.border!.down?.style).toBe('thin');
    expect(readXls(book(0)).xfs[1]!.border!.up).toBeUndefined();
  });
  test('既定の行の高さ 0 の印', async () => {
    const sh = await readXls(book(0)).sheets[0]!.load!();
    expect(sh.zeroHeight).toBe(true);
  });
});
