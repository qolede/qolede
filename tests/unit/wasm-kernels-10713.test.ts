// @vitest-environment happy-dom
// 【追加 0.10713】納品の比べ合わせの違いの文 (rust/kernels/src/office_diff.rs の diff_seq・diff_pdf・diff_xlsx・diff_xml) を、0.10712 までの
// TypeScript (tests/unit/ref/office-diff-ts.ts の seqDiff・pdfDiff・xlsxDiff、delivery-diff-ts.ts の xmlDiff) と比べる。乱した文字 (空・長い・
// サロゲートの対と片割れ・切る所の絵文字)、前後の同じ並び、シートの名前の重なり、番地の形 (A01・大きな行・長い列)、図形・コメントの文字、
// 管理ファイルの XML (同じ名前の兄弟・[1] の付け外し・片方だけの要素) で、返す文が同じかを見る。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { pdfDiff, seqDiff, xlsxDiff, type XlsxSheetText } from '../../src/common/delivery/office-diff';
import { xmlDiff } from '../../src/common/delivery/diff';
import * as Ref from './ref/office-diff-ts';
import * as RefD from './ref/delivery-diff-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10713) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const BITS = ['a', 'あ', '😀', '\uD800', '\uDC00', ' ', '', '「', '…', 'x'.repeat(39), '0', '\u0000', '\uFEFF'];
function str(): string { let s = ''; for (let i = rnd(rnd(3) ? 6 : 30); i > 0; i--) s += pick(BITS); return s; }
function seqPair(): [string[], string[]] {
  const pool = Array.from({ length: 1 + rnd(5) }, str);
  const base = Array.from({ length: rnd(25) }, () => pick(pool));
  const b = base.slice();
  for (let i = rnd(4); i > 0; i--) {
    const op = rnd(3), at = rnd(b.length + 1);
    if (op === 0) b.splice(at, 0, pick(pool)); else if (op === 1) b.splice(at, 1); else if (b.length) b[Math.min(at, b.length - 1)] = str();
  }
  return rnd(2) ? [base, b] : [b, base];
}
const REFS = ['A1', 'B1', 'A2', 'Z9', 'AA1', 'A01', 'A001', 'ZZZ1', 'B10', 'A' + '9'.repeat(400), 'A99999999999999999999', 'XFD1048576', 'C3'];
function sheet(names: string[]): XlsxSheetText {
  const cells = new Map<string, string>();
  for (let i = rnd(12); i > 0; i--) cells.set(rnd(4) ? pick(REFS) : String.fromCharCode(65 + rnd(26)) + (1 + rnd(30)), pick(['1', '2', str()]));
  const s: XlsxSheetText = { name: pick(names), cells };
  if (rnd(3)) s.extra = seqPair()[0];
  return s;
}
function tweak(s: XlsxSheetText): XlsxSheetText {
  const cells = new Map(s.cells);
  for (const [k] of cells) if (!rnd(4)) cells.set(k, str()); else if (!rnd(6)) cells.delete(k);
  if (!rnd(3)) cells.set(pick(REFS), str());
  return { name: rnd(8) ? s.name : str(), cells, extra: rnd(3) ? s.extra : seqPair()[1] };
}
const NAMES = ['MEET', 'A', 'B', 'C', 'D', 'X'];
function xml(depth = 0): string {
  const n = pick(NAMES);
  if (depth > 3 || !rnd(3)) return '<' + n + '>' + pick(['', 'v', '1', 'あ', ' w ', str().replace(/[<&\u0000\uFFFE\uFFFF\uD800-\uDFFF]/g, '')]) + '</' + n + '>';
  let s = '<' + n + '>';
  for (let i = 1 + rnd(4); i > 0; i--) s += xml(depth + 1);
  return s + '</' + n + '>';
}
function mutate(t: string): string {
  return t.replace(/>([^<]*)</g, (all, v) => rnd(5) ? all : '>' + (rnd(2) ? 'z' : v + v) + '<').replace(/<B>v<\/B>/, rnd(2) ? '<B>v</B><B>v</B>' : '');
}

describe('0.10713 比べ合わせの違いの文 (Rust と前の TypeScript)', () => {
  test('seqDiff', () => {
    for (let t = 0; t < FUZZ; t++) {
      const [a, b] = seqPair(), w = pick(['段落', 'シート「😀」の図形', '']);
      expect(seqDiff(a, b, w), JSON.stringify([a, b])).toEqual(Ref.seqDiff(a, b, w));
    }
  });
  test('pdfDiff', () => {
    const KEYS = ['Title', 'Author', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Other'];
    for (let t = 0; t < FUZZ; t++) {
      const mk = () => {
        const info: Record<string, string> = {};
        for (const k of KEYS) if (rnd(2)) info[k] = pick(['', 'x', str()]);
        return { pages: pick([0, 1, 2, 10, 1.5, NaN]), papers: Array.from({ length: rnd(8) }, () => pick(['A4 縦', 'A3 横', 'A4 横'])), info };
      };
      const a = mk(), b = rnd(3) ? mk() : { ...a, info: { ...a.info } };
      expect(pdfDiff(a, b)).toEqual(Ref.pdfDiff(a, b));
    }
  });
  test('xlsxDiff', () => {
    for (let t = 0; t < FUZZ; t++) {
      const names = Array.from({ length: 1 + rnd(4) }, () => pick([...NAMES, str()]));
      const a = Array.from({ length: rnd(4) }, () => sheet(names));
      const b = a.map(s => rnd(5) ? tweak(s) : sheet(names));
      if (!rnd(4)) b.push(sheet(names));
      expect(xlsxDiff(a, b), JSON.stringify(a.map(s => [s.name, [...s.cells]]))).toEqual(Ref.xlsxDiff(a, b));
    }
  });
  test('xmlDiff', () => {
    for (let t = 0; t < FUZZ / 3; t++) {
      const a = xml(), b = rnd(4) ? mutate(a) : xml(), max = pick([50, 0, 1, 3, Infinity]);
      expect(xmlDiff(a, b, max), a + '\n' + b).toEqual(RefD.xmlDiff(a, b, max));
    }
    expect(xmlDiff('<a', '<b/>')).toBe(null);
  });
});
