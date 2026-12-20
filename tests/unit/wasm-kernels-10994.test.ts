// @vitest-environment happy-dom
// 【追加 0.10994】ファイルの属性の欄の頭の読み (DXF・DWG・DWF・DynaCAD・DGN・SXF の HEADER・Jw_cad・PDF の版と、PNG・GIF・BMP・JPEG の画素の大きさ) を
// 部品 (rust/kernels の file_head.rs) に移した道が、0.10993 の道 (tests/unit/ref/file-info-10994/file-info.ts、正規表現とバイトの読み) と
// 同じ行 (HTML) と大きさになるかを比べる。乱数の頭 (版の書き方・改行と空白・Shift_JIS の字・STEP の引用符 '' と閉じない文字列・\X2\・リストの中の括弧・
// 切れたバイナリ DXF・JPEG の区画の並び) で両方を呼ぶ。Node の Shift_JIS の読み (ICU) は 1A・1C・7F と割り当ての無い組が WHATWG と違うので、それは乱数に入れない。回数は KERNELS_FUZZ (既定 1500)
import { describe, expect, test } from 'vitest';
import { FileInfo } from '../../src/app/shell/file-info';
import { FileInfo as Ref } from './ref/file-info-10994/file-info';
import type { FileRec } from '../../src/app/base/file-rec';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10994);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const int = (n: number) => Math.floor(rnd() * n);
const many = (n: number, f: () => string) => Array.from({ length: int(n + 1) }, f).join('');
const sjis = [[0x82, 0xa0], [0x93, 0xfa], [0x96, 0x7b], [0x81, 0x40], [0x83, 0x41], [0xff], [0xa0], [0x88, 0x9f], [0xb1]];
/** 文字 (latin1) と Shift_JIS のバイトを混ぜたバイト列。「§」は日本語の字に置く */
const bytes = (s: string) => { const o: number[] = []; for (const c of s) { if (c === '§') o.push(...pick(sjis)); else o.push(c.charCodeAt(0) & 0xff); } return new Uint8Array(o); };
const junk = (n: number) => Uint8Array.from({ length: int(n + 1) }, () => int(256));
// Node の TextDecoder('shift_jis') (ICU) は 1A・1C・7F を入れ替えて読む (ブラウザーと部品は WHATWG の決まりでそのまま)。Shift_JIS で読む所の乱数から外す
// 割り当ての無い 2 バイトの組 (後ろが ASCII) も ICU は 2 バイトとも捨てる (WHATWG は後ろの字を残す)。題名の乱数のバイトは ASCII だけにする
const soft = (u: Uint8Array) => u.map(c => (c & 0x7f) === 0x1a || (c & 0x7f) === 0x1c || (c & 0x7f) === 0x7f ? 0x20 : c & 0x7f);
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const cut = (u: Uint8Array) => rnd() < 0.2 ? u.subarray(0, int(u.length + 1)) : u;
const nl = () => pick(['\r\n', '\n', '\r', ' \r\n ', '\t\n', '', ' ', '\n\n', '\u000b\n']);

function dxf(): Uint8Array {
  if (rnd() < 0.4) {   // バイナリ
    const grp = () => { const c = pick([0, 2, 9, 1, 5, 1, 9, 256, 2049]); return cat(new Uint8Array([c & 0xff, c >> 8]), bytes(pick(['SECTION', 'HEADER', '$ACADVER', '$ACADVER', 'AC1018', 'AC1032', '', '$acadver', 'x§'])), rnd() < 0.95 ? new Uint8Array([0]) : new Uint8Array()); };
    return cut(cat(bytes(pick(['AutoCAD Binary DXF\r\n\x1a\0', 'AutoCAD Binary DXF', 'AutoCAD Binary DX', 'AutoCAD Binary DXF\r\n\x1a\0\0'])), ...Array.from({ length: int(25) }, grp)));
  }
  const ver = () => pick(['AC1015', 'AC1009', 'AC', 'ac1015', 'AC1.2', 'AC10a', 'AC1032§']);
  const body = many(3, () => pick(['  0' + nl() + 'SECTION' + nl(), '  2' + nl() + 'HEADER' + nl(), '§§' + nl(), '$ACADVER' + nl() + '  1' + nl() + ver() + nl(),
    '$ACADVER' + nl() + ' 1 ' + nl() + ver(), '$ACADVER  1' + nl() + ver(), '$ACADVER' + nl() + '1' + nl() + nl() + ver(), '  9' + nl() + '$ACADVER' + nl() + '  1' + nl() + ver() + nl(), '$ACADVERX\n1\nAC1\n']));
  return cut(bytes(body));
}
const dwg = () => cut(cat(bytes(pick(['AC1015', 'AC1.2\0', 'AC1018xx', 'AC\0\0\0\0', '§§§', ''])), junk(8)));
const dwf = () => cut(cat(bytes(pick(['(DWF V06.00)', '(W2D V06.01)', '(DWF V6.00)', '(DWF V06.0', ' (DWF V06.00', '(dwf V06.00)', '(W2D V12.34§', 'PK\x03\x04'])), junk(6)));
function dcz(): Uint8Array {
  const head = bytes(pick(['DynaCAD12 Ver.1.00', 'DynaCAD Ver', 'DynaCAD7', 'dynacad12', '', 'DynaCAD123456789'])) ;
  const pad = junk(int(70)).map(c => c === 0x1a ? 0x20 : c);
  const title = cat(...Array.from({ length: int(7) }, () => pick([new Uint8Array([0x93, 0xfa]), new Uint8Array([0x82, 0xa0]), new Uint8Array([0xb1]), bytes('A'), bytes(' '), new Uint8Array([0x81, 0x40]), bytes('\t'), bytes('ab')])));
  return cut(cat(head, rnd() < 0.5 ? pad.subarray(0, int(50)) : new Uint8Array(), rnd() < 0.85 ? new Uint8Array([0x1a]) : new Uint8Array(), soft(junk(5).map(c => c || 1)).subarray(0, int(6)), title, rnd() < 0.7 ? new Uint8Array([0]) : new Uint8Array(), soft(junk(300))));
}
function dgn(): Uint8Array {
  const sig = pick([[0x08, 0x09, 0xfe, 0x02], [0xc8, 0x09, 0xfe, 0x02], [0xd0, 0xcf, 0x11, 0xe0], [0x08, 0x09, 0xfe], [1, 2, 3, 4], []]);
  const u = new Uint8Array(pick([4, 1121, 1122, 1200, 3]));
  u.set(sig.slice(0, u.length));
  if (u.length >= 1122) { u[1120] = pick([0x6d, 0x20, 0x7f, 0x4d, 0x82, 0x09]); u[1121] = pick([0x6d, 0x20, 0x00, 0x7e, 0x0a]); }
  return u;
}
function sxf(): Uint8Array {
  const good = rnd() < 0.6;   // 閉じた文字列とリストが多い頭
  const str = () => good ? "'" + many(3, () => pick(['abc', "''", '§', '\\X2\\30C6\\X0\\', ' ', 'a(b)', ','])) + "'" : "'" + many(4, () => pick(['abc', "''", '§', '\\X2\\30C630B930C8\\X0\\', '\\X2\\zz12\\X0\\', '\\X4\\0001F600\\X0\\', '\\X\\41', '(', ')', ',', ' ', 'SXF Ver.3.0'])) + pick(["'", "'", "'", "''", '']);
  const list = () => good ? '(' + many(2, () => pick([str(), ' , ', 'x', "'a)b'"])) + ')' : '(' + many(3, () => pick([str(), 'x', ' , ', "'a)b'", '(', "'unclosed"])) + pick([')', ')', '']);
  const sep = () => pick([',', ' , ', ',\n', ', ', '']);
  const fn = () => pick(['FILE_NAME', 'file_name', 'FILE_NAME ', 'File_Name']) + pick(['(', ' ( ', '(\n']) + str() + sep() + str() + sep() + list() + sep() + list() + sep() + str() + sep() + str() + pick([sep() + str() + ');', ');', '', ')']);
  const desc = () => pick(['FILE_DESCRIPTION', 'file_description']) + pick(['((', '( (', ' ( ( ', '(']) + str() + pick(["),'2;1');", ')', '']);
  const lvl = () => pick(['SXF Ver.3.0', 'SXF Ver 2.0', 'sxf ver.3.1', 'SXF3.0', 'SXF Ver.', 'SXF Ver.a', 'SXF  12.5', 'SXFVer.3', 'SXF Ver..3.0', 'SXF 3.']);
  const parts = many(5, () => pick([desc(), fn(), lvl(), 'HEADER;\n', 'ISO-10303-21;\n', str(), "'", '§§', '\n', ' ']));
  return cut(bytes(parts));
}
function jww(): Uint8Array {
  return cut(cat(bytes(pick(['JwwData.', 'JwcData.', 'JwsData.', 'jw_cad(c)data', 'jw_cad(c)sym', 'jw_cad(c)da', 'JwwData', ''])), junk(260)));
}
const pdf = () => cut(cat(bytes(pick(['%PDF-1.7', '%PDF-', ' %PDF-2.0\n', '%PDF-1..4.', 'xx%PDF-1.3', '%PDF1.4', '%PDF-a', '0123456789ab%PDF-1.5'])), junk(20)));

const rec = (name: string, u8: Uint8Array) => ({ id: 'root/' + name, name, type: 'cad', file: new File([u8 as BlobPart], name) }) as unknown as FileRec;
const run = async (f: () => Promise<unknown>) => { try { return JSON.stringify(await f()); } catch (e) { return 'ERR ' + (e as Error).message; } };

describe('ファイルの属性の欄の頭の読み (0.10994)', () => {
  test('形式ごとの行が 0.10993 と同じ', async () => {
    const kinds: [string[], () => Uint8Array][] = [[['dxf'], dxf], [['dwg'], dwg], [['dwf', 'dwfx', 'w2d'], dwf], [['dcz', 'bcz', 'pzd'], dcz], [['dgn'], dgn],
      [['p21', 'sfc', 'sxf', 'sfz', 'p2z'], sxf], [['jww', 'jwc', 'jws', 'jwk'], jww], [['pdf'], pdf]];
    let bad = 0;
    for (let i = 0; i < N; i++) {
      const [exts, gen] = kinds[i % kinds.length];
      if (exts[0] === 'pdf' && i % 40 >= 8) continue;   // PDF は文書の情報の読みが重いので少なめ
      const name = 'a.' + pick(exts), u8 = gen();
      const a = await run(() => FileInfo.describeFormat(rec(name, u8))), b = await run(() => Ref.describeFormat(rec(name, u8)));
      if (a !== b && bad++ < 5) expect({ name, u8: Array.from(u8.subarray(0, 200)), a }).toEqual({ name, u8: Array.from(u8.subarray(0, 200)), a: b });
    }
    expect(bad).toBe(0);
  }, 600000);
  test('バイナリ DXF の $ACADVER が 0.10993 と同じ', () => {
    for (let i = 0; i < N; i++) { const u8 = dxf(); expect([FileInfo.binaryDxfAcadVer(u8), Array.from(u8)]).toEqual([Ref.binaryDxfAcadVer(u8), Array.from(u8)]); }
  });
  test('画素の大きさが 0.10993 と同じ', async () => {
    const seg = () => { const m = pick([0xc0, 0xc2, 0xc4, 0xc8, 0xcc, 0xcf, 0xe1, 0xdb, 0xda, 0xd8, 0x01, 0xd3, 0xff, 0x00]); const len = pick([2, 0, 1, 8, 17, 300, int(40)]);
      return cat(new Uint8Array(rnd() < 0.1 ? [0xff, 0xff, m] : [0xff, m]), new Uint8Array([len >> 8, len & 0xff]), junk(Math.max(0, len - 2) + (rnd() < 0.1 ? 3 : 0)).subarray(0, Math.max(0, len - 2))); };
    const gens: [string, () => Uint8Array][] = [
      ['png', () => cut(cat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), junk(30)))],
      ['gif', () => cut(cat(bytes('GIF89a'), junk(8)))],
      ['bmp', () => cut(cat(bytes('BM'), junk(34)))],
      ['jpg', () => cut(cat(new Uint8Array(rnd() < 0.9 ? [0xff, 0xd8] : [0xff, 0xd9]), ...Array.from({ length: int(6) }, seg), rnd() < 0.2 ? junk(10) : new Uint8Array()))],
      ['jpeg', () => cut(cat(new Uint8Array([0xff, 0xd8]), junk(4), ...Array.from({ length: int(4) }, seg)))],
    ];
    for (let i = 0; i < N * 2; i++) {
      const [ext, gen] = gens[i % gens.length], u8 = gen(), r = rec('a.' + ext, u8);
      expect(await run(() => FileInfo._readPixelSize(r))).toBe(await run(() => Ref._readPixelSize(r)));
    }
  });
});
