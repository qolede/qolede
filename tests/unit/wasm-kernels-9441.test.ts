// 【追加 0.9441】IFC の流し読みと引数の読みを rust/kernels の ifc.rs に移した (IfcBytesScanner・parseIfcArgs)。0.8521 までの TypeScript
// (tests/unit/ref/ifc-read-ts.ts に凍結) と同じ中身 (残す行の番号・種類・引数の文字、種類ごとの数とその並び、形状の番号、頭の文、行の数、
// 関係の行の引数の値) を作るかを比べる。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
// 乱数の文字 (tests/unit/ref/ifc-fuzz.ts) を UTF-8 (正しくない並びも)・UTF-16LE・Shift_JIS・EUC-JP・windows-1252 のバイトにして、
// いろいろな片に切って読ませる。UTF-8 はバイトのまま、ほかは readIfc と同じく文字にしてから UTF-8 にして部品に渡す。
import { describe, expect, test } from 'vitest';
import { IfcBytesScanner, IfcModel, type IfcScan, parseIfcArgs, readIfc } from '../../src/app/formats/ifc/ifc-read';
import * as Ref from './ref/ifc-read-ts';
import { ifcFuzz } from './ref/ifc-fuzz';
import { ifcValueText } from './ref/text-11973/ifc-read';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const F = ifcFuzz(Number(process.env.KERNELS_SEED || 9131));
const { text, args, bytesOf, pieces } = F;
const pick = <T>(a: T[]) => a[F.rnd(a.length)];
// ISO-2022-JP は Node の TextDecoder が壊れた並びで例外を出すので、Chrome で比べる (tests/regress/ifc-wasm-compare.mjs)
const ENCS = ['utf-8', 'utf-16le', 'shift_jis', 'euc-jp', 'windows-1252'];

function viaTs(parts: Uint8Array[], enc: string) {
  const dec = new TextDecoder(enc);
  const s = new Ref.IfcScanner();
  for (const p of parts) s.feed(dec.decode(p, { stream: true }));
  s.feed(dec.decode());
  return s;
}
// readIfc と同じ渡し方
function viaWasm(parts: Uint8Array[], enc: string) {
  const direct = enc === 'utf-8', dec = new TextDecoder(enc), u8 = new TextEncoder();
  const b = new IfcBytesScanner(direct);
  for (const p of parts) b.feed(direct ? p : u8.encode(dec.decode(p, { stream: true })));
  if (!direct) b.feed(u8.encode(dec.decode()));
  return b.finish();
}
// 【変更 0.11973】見出し (head) の入れ子の並びは、部品が ", " でつないだ 1 つの文字で返す (画面に出す形は同じ)
const flat = (h: { schema: string; name: unknown[]; desc: unknown[] }) => ({ schema: h.schema, name: h.name.map(ifcValueText), desc: h.desc.map(ifcValueText) });
const plain = (s: IfcScan | Ref.IfcScanner) => ({
  ents: [...s.ents].map(([id, e]) => [id, e.type, e.raw]), counts: [...s.counts], shapes: [...s.shapes], head: flat(s.head), total: s.total, over: s.over,
});

describe('IFC の流し読み (rust/kernels の ifc.rs) が 0.8521 までの TypeScript と同じ', () => {
  for (const enc of ENCS) {
    test(enc + ': 乱数の文字 ' + N + ' 個', () => {
      let rels = 0;
      for (let k = 0; k < N; k++) {
        const t = text();
        const parts = pieces(bytesOf(t, enc));
        const want = viaTs(parts, enc), got = viaWasm(parts, enc);
        expect(plain(got), 'seed ' + F.seed() + ' ' + JSON.stringify(t)).toEqual(plain(want));
        for (const [, e] of got.ents) if (e.args) { rels++; expect(e.args, JSON.stringify(e.raw)).toEqual(Ref.parseIfcArgs(e.raw)); }
      }
      expect(rels).toBeGreaterThan(N / 4);
    });
  }
  test('引数の読み (parseIfcArgs): 乱数 ' + N * 10 + ' 個と、流し読みの中で読んだ関係の行', () => {
    const lines: string[] = [];
    for (let k = 0; k < N * 10; k++) {
      const a = args();
      expect(parseIfcArgs(a), JSON.stringify(a)).toEqual(Ref.parseIfcArgs(a));
      lines.push('#' + (k + 1) + '=IFCREL' + pick(['AGGREGATES', 'X', 'nests']) + '(' + a + ');');
    }
    const got = viaWasm(pieces(new TextEncoder().encode(lines.join('\n'))), 'utf-8');
    let n = 0;
    for (const [, e] of got.ents) { if (!e.args) continue; n++; expect(e.args, JSON.stringify(e.raw)).toEqual(Ref.parseIfcArgs(e.raw)); }
    expect(n).toBeGreaterThan(N * 3);   // 閉じない引用符の後の行は文字列の中になる
  });
  test('引数の読み: 空白・字の終わりに Unicode の空白、4 バイト文字、ひとりのサロゲート', () => {
    for (const a of ['a\u3000b', 'IFCX\u00a0(1)', "'😀',#1,😀x", '\ud800,#2', "'\udc00'", '1e3\u2028,2', '.A\u3000.', 'ab\u0085c', '\ufeff#3', '(\u205f)', 'IFCLABEL(\'é\')é', '#😀']) {
      expect(parseIfcArgs(a), JSON.stringify(a)).toEqual(Ref.parseIfcArgs(a));
    }
  });
  test('深い入れ子 (64 段で止める) と長い行', () => {
    for (const raw of ['('.repeat(70) + '#1' + ')'.repeat(70), 'IFCX('.repeat(70) + '1' + ')'.repeat(70), "'" + 'a'.repeat(100000) + "'", '#1,'.repeat(50000) + '$']) {
      const got = viaWasm([new TextEncoder().encode('#1=IFCRELX(' + raw + ');')], 'utf-8');
      expect(got.ents.get(1)!.args).toEqual(Ref.parseIfcArgs(raw));
      expect(parseIfcArgs(raw)).toEqual(Ref.parseIfcArgs(raw));
    }
  });
  test('BOM は UTF-8 の先頭の 1 つだけ外す (片の区切りが BOM の中でも)', () => {
    const cases = ['\ufeff#1=IFCWALL($);', '\ufeff\ufeff#1=IFCWALL($);', '#1=IFCWALL(\'\ufeff\');', '\ufeff', '#'].map(t => new TextEncoder().encode(t));
    cases.push(new Uint8Array([0xEF, 0xBB]), new Uint8Array([0xEF, 0xBB, 0x23, 0x31, 0x3D, 0x41, 0x28, 0x29, 0x3B]), new Uint8Array([0xEF]));
    for (const b of cases) {
      for (let cut = 0; cut <= b.length; cut++) {
        const parts = [b.subarray(0, cut), b.subarray(cut)];
        expect(plain(viaWasm(parts, 'utf-8')), [...b].join(' ') + ' ' + cut).toEqual(plain(viaTs(parts, 'utf-8')));
      }
    }
  });
  test('readIfc は前と同じ模型を作る (いろいろな符号)', async () => {
    for (const t of ['#1=IFCPROJECT($);\n#2=壁($);\n#3=IFCRELAGGREGATES($,$,$,$,#1,(#2));', '#\u30005=IFCWALL($);#6=IFCRELNESTS($,$,$,$,#5,(#5));', '#1=IFCWALL(\'日本\');#2=IFCRELNESTS($,$,$,$,#1,(#1));']) {
      for (const enc of ENCS) {
        const bytes = bytesOf(t, enc);
        const m = (await readIfc(new Blob([bytes as Uint8Array<ArrayBuffer>]), enc, () => true))!;
        const want = viaTs([bytes], enc);
        expect([...m.ents].map(([id, e]) => [id, e.type, e.raw])).toEqual([...want.ents].map(([id, e]) => [id, e.type, e.raw]));
        expect([...m.counts]).toEqual([...want.counts]);
        expect(m.total).toBe(want.total);
      }
    }
  });
  test('模型の組み立ては、前の流し読みの結果からと同じ', () => {
    for (let k = 0; k < 200; k++) {
      const t = text();
      const parts = pieces(bytesOf(t, 'utf-8'));
      const a = new IfcModel(viaWasm(parts, 'utf-8')), b = new IfcModel(viaTs(parts, 'utf-8'));
      expect([...a.kidsOf]).toEqual([...b.kidsOf]);
      expect(a.roots).toEqual(b.roots);
      expect(a.loose).toEqual(b.loose);
      for (const id of a.ents.keys()) expect(a.detail(id)).toEqual(b.detail(id));
    }
  });
});
