// @vitest-environment happy-dom
// 【追加 0.13851】速さの直し: 三四郎の同じ画像は 1 度だけ写す・地質データの確かめは区切って進められる・.dbf の 1 項目読み
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readSanshiro } from '../../src/office-core/old/old-docs';
import { geoFindings, geoFindingSteps } from '../../src/common/delivery/geo-data-check';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const n4 = (v: number) => w(v & 0xFFFF, v >>> 16);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

test('同じ番号の貼り付けた画像は 1 つの中身を使い回す', async () => {
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)])];
  const obj = new Array(126).fill(0); obj[94] = 2; obj[96] = 2;
  const gif = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2];
  const pic = new Uint8Array([9, 0, 1, 0, ...new Array(12).fill(0), 2, 97, 98, ...new Array(21).fill(0), gif.length, 0, 0, 0, ...gif, ...new Array(48).fill(0)]);
  const item = [255, 255, 255, 255, ...n4(0), ...n4(8), ...u('JS.'), 0, 0, ...n4(0), ...w(0, 0)];
  const info = new Uint8Array([...n4(2), 255, 255, 255, 255, ...n4(3), ...n4(0), 1, 2, 3, ...item]);
  const sheet = [...rec(0x1000, w(2, 0, 0, 0, 7)), ...rec(0x40, obj), ...rec(0x40, obj)];
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet), sub: () => ['Book', 'WorkSheet1'], at: (...n: string[]) => n[1] === 'EmbeddingInfo' ? info : pic } as unknown as Cfb;
  const s = await readSanshiro(cfb).wb.sheets[0]!.load!();
  expect(s.drawings.length).toBe(2);
  expect(s.drawings[0]!.pic).toBeTruthy();
  expect(s.drawings[1]!.pic).toBe(s.drawings[0]!.pic);
});

test('地質データの確かめ: 区切って進めても同じ指摘', () => {
  const el = (n: string, v: string) => `<${n}>${v}</${n}>`;
  const files = [{ path: 'X/BORING/BORING.XML', text: `<?xml version="1.0"?><ROOT>${el('ボーリング情報', el('ボーリング名', 'B-1') + el('ボーリング交換用データ', 'BED0001.XML'))}</ROOT>` },
    { path: 'X/BORING/DATA/BED0001.XML', text: '<?xml version="1.0"?><ボーリング柱状図/>' }];
  const g = geoFindingSteps(files);
  let s = g.next(), n = 0;
  while (!s.done) { n++; s = g.next(); }
  expect(s.value).toEqual(geoFindings(files));
  expect(n).toBeGreaterThanOrEqual(1);
});
