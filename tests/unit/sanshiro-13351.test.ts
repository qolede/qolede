// 【追加 0.13351】三四郎の縦書きと縦の寄せ (Book の 0x13 の +4・+6)。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readSanshiro } from '../../src/office-core/old/old-docs';
import { NumFmt } from '../../src/office-core/common/numfmt';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

test('縦書きと縦の寄せ', async () => {
  const deco = (id: number, vert: number, v: number) => { const b = new Array(48).fill(0); b.splice(0, 4, id, 0, 0, 0); b[4] = vert; b[6] = v; return rec(0x13, b); };
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]), ...deco(1, 1, 4), ...deco(2, 0, 1)];
  const cell = (r: number, id: number) => rec(0x1000, [...w(2, 0, 0, r, 7), ...rec(8, [id, 0, 0, 0])]);
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : [...cell(0, 1), ...cell(1, 2)]), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb), s = await wb.sheets[0]!.load!();
  const al = (r: number) => wb.xfs[s.rows.get(r)!.cells.get(1)!.s!]!.align!;
  expect([al(1).rot, al(1).v, al(2).rot, al(2).v]).toEqual([255, 'distributed', 0, 'top']);
});

test('表示形式の j は和暦の年、www と W は曜日', async () => {
  const d4 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)]), ...rec(0x11, [...d4(1), ...w(16), ...u('gjj (www)(W) h:nn')])];
  const cell = rec(0x1000, [...w(4, 0, 0, 0), ...new Uint8Array(new Float64Array([39813]).buffer), ...rec(2, d4(1))]);
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : cell), sub: () => ['Book', 'WorkSheet1'] } as unknown as Cfb;
  const { wb } = readSanshiro(cfb);
  const s = await wb.sheets[0]!.load!();
  const c = s.rows.get(1)!.cells.get(1)!;
  expect(NumFmt.format(c.v as number, wb.xfs[c.s]!.fmt as string)).toHaveProperty('text', 'H20 (Wed)(水) 0:00');
});

const n4 = (v: number) => w(v & 0xFFFF, v >>> 16);
const item = (no: number, sheet: number) => [255, 255, 255, 255, ...n4(0), ...n4(8), ...u('JS.'), 0, 0, ...n4(no), ...w(0, sheet)];
const info2 = (no: number) => new Uint8Array([...n4(2), 255, 255, 255, 255, ...n4(3), ...n4(0), 1, 2, 3, ...item(no, 0)]);   // 始めは名前の無い項目

test('貼り付けた文字の枠 (0x40 と EmbedItems)', async () => {
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)])];
  const obj = new Array(126).fill(0); obj[114] = 1; obj[90] = 1; obj[92] = 2; obj[94] = 3; obj[96] = 4; obj[98] = 100;
  const box = new Uint8Array([0, 0, 2, 0, 1, 0, 1, 0, 4, 0, ...u('あい'), ...w(0x4001, 4), 255, 255, 204, 0, ...w(0x8005, 4), 0, 0, 255, 0, ...w(0x8000, 2, 353), ...w(0x4000, 8, 200, 0, 400, 100), ...w(0xFFFF, 0)]);
  const info = info2(0);   // 2 番目の項目が物 0
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : [...rec(0x1000, w(2, 0, 0, 0, 7)), ...rec(0x40, obj)]), sub: () => ['Book', 'WorkSheet1'],
    at: (...n: string[]) => n.join('/') === 'EmbedItems/Embedding 2/Contents' ? box : n.join('/') === 'EmbedItems/EmbeddingInfo' ? info : null } as unknown as Cfb;
  const s = await readSanshiro(cfb).wb.sheets[0]!.load!();
  expect(s.drawings).toEqual([{ kind: 'twoCellAnchor', from: { c: 1, cOff: 36000, r: 2, rOff: 0 }, to: { c: 3, cOff: 0, r: 4, rOff: 0 }, ext: null, pos: null, behind: true, text: 'あい', box: { fill: '#FFFFCC', color: '#0000FF', sz: 353 * 72 / 2540, pad: [200, 0, 400, 100] } }]);
});

test('画像は +16 の長さの場所の後ろから、大きさの分', async () => {
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)])];
  const obj = new Array(126).fill(0); obj[94] = 2; obj[96] = 2;
  const gif = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2];
  const pic = new Uint8Array([9, 0, 1, 0, ...new Array(12).fill(0), 2, 97, 98, ...new Array(21).fill(0), gif.length, 0, 0, 0, ...gif, ...new Array(48).fill(0)]);
  const cfb = { has: () => true, stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : [...rec(0x1000, w(2, 0, 0, 0, 7)), ...rec(0x40, obj)]), sub: () => ['Book', 'WorkSheet1'], at: (...n: string[]) => n[1] === 'EmbeddingInfo' ? info2(0) : pic } as unknown as Cfb;
  const s = await readSanshiro(cfb).wb.sheets[0]!.load!();
  expect([s.drawings[0]!.text, !!s.drawings[0]!.pic]).toEqual([undefined, true]);
});
