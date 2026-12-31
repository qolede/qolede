// 【追加 0.14431】三四郎の名前の無い埋め込みの項目 (曲がった矢印)。入力はこの中で組み立てる
import { expect, test } from 'vitest';
import type { Cfb } from '../../src/office-core/common/cfb';
import { readSanshiro } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const d = (...v: number[]) => v.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]);
const u = (s: string, n = 0) => { const b = [...s].flatMap(c => w(c.charCodeAt(0))); while (b.length < n) b.push(0); return b; };
const rec = (t: number, body: number[]) => [...w(t, body.length + 4), ...body];

// 【追加 0.18091】名前のある項目にも旗 0x20 があるので、名前を先に調べる
const NAMED = [0xFF, 0xFF, 0xFF, 0xFF, ...d(0x20, 14), ...u('JS.X.1', 14), ...d(7), ...w(2, 0)];
const UNNAMED = [0xFF, 0xFF, 0xFF, 0xFF, ...d(0x20, 7), ...w(2, 0)];
test.each([['名前の無い', UNNAMED], ['名前のある', NAMED]])('旗 0x20 の%s項目を、物の番号とシートの番号で結んで控えの絵を出す', async (_, item) => {
  const BOOK = [...rec(0xFFFF, w(1)), ...rec(0x0A, [...w(0, 1), 0, 0, 0, 0, ...u('表', 64)])];
  const place = new Array(126).fill(0);
  place.splice(0, 2, ...w(7)); place.splice(94, 4, ...w(2, 3));
  const sheet = rec(0x40, place);
  const info = new Uint8Array([...d(1), ...item]);
  const wmf = [...w(1, 9, 0x300), ...d(9 + 5 + 7 + 3), ...w(0), ...d(7), ...w(0),
    ...d(5), ...w(0x20c, 100, 100), ...d(7), ...w(0x41b, 90, 90, 10, 10), ...d(3), ...w(0)];
  const press = new Array(48).fill(0);
  press.splice(0, 8, ...[...'METAFILE'].map(c => c.charCodeAt(0))); press.splice(36, 8, ...d(1000, 1000));
  const cfb = {
    has: () => true, sub: () => ['Book', 'WorkSheet1'], stream: (n: string) => new Uint8Array(n === 'Book' ? BOOK : sheet),
    at: (...path: string[]) => path[1] === 'EmbeddingInfo' ? info : path[1] === 'Embedding 1' && path[2] === '\x03EmbeddedPress' ? new Uint8Array([...press, ...wmf]) : null
  } as unknown as Cfb;
  const { wb } = readSanshiro(cfb);
  const s = await wb.sheets[0]!.load!();
  expect(s.drawings[0]!.pic).toBeDefined();
});
