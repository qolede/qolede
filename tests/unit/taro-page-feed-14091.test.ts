// 【追加 0.14091】古い一太郎の改ページの直前の罫線の行に付いた行送りは、次の頁の行に使わない。見本は使わず、読み取りの決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { readOldTaro } from '../../src/office-core/old/old-docs';

const u16 = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const asc = (s: string) => [...s].map(c => c.charCodeAt(0));

/** Ver.6 の本文だけの文書 */
function doc(body: number[]): Uint8Array {
  const unit = 0x200, dir = 0x600, base = 0x800;
  const c = [...u32(body.length + 4), ...body], n = Math.ceil(c.length / unit);
  const b = new Uint8Array(base + n * unit);
  const put = (at: number, x: number[]) => b.set(x, at);
  put(0, asc('DOC')); put(0x12, u16(3)); put(0xe2, u16(dir, 8, base, unit));
  put(0x100, [1, n, 0].flatMap(u32)); put(0x120, Array.from({ length: n }, (_, i) => i + 1 < n ? i + 2 : 0xFFFFFFFF).flatMap(u32));
  put(dir, [...u16(1, 2), ...u32(0), ...u32(1)]); put(dir + 0x10, u32(c.length));
  b.fill(255, dir + 64, dir + 128);
  put(base, c);
  return b;
}
/** 行送り「1, 1」の指定 (行の頭の記録の種類 4)、罫線 1 字、折り返し、改ページ、次の頁の行 */
const rule = [0x1F, 0x00, ...u16(10), 4, 4, ...u16(1, 1), 0xFD, 0x03, 0xFE, 0x45];
const next = [0xFD, 0x03, 0xFE, 0x41, ...asc('after'), 0xFE, 0x41];

describe('古い一太郎の改ページの後の行送り', () => {
  const blocks = (body: number[]) => readOldTaro(doc(body)).model.formatted.blocks as unknown as { f?: unknown; spacing?: unknown }[];
  test('改ページの前の行の指定は、次の頁の行に残らない', () => {
    const feeds = (body: number[]) => JSON.stringify(blocks(body)).match(/"feed":\{/g)?.length ?? 0;
    expect(feeds([...rule, ...next])).toBeGreaterThan(feeds([...rule, 0xFE, 0x42, ...next]));
  });
  test('読めない字は 〓 で出す', () => {
    const t = JSON.stringify(blocks([0x41, 0x81, 0xAD, 0x42, 0xFE, 0x41]));
    expect(t).toContain('〓');
    expect(t).not.toContain('\uFFFD');
  });
});
