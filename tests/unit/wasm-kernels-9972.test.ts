// 【追加 0.9972】書庫の中の名前の文字コードの決め方と文字にする所 (rust/kernels/src/text_encoding.rs の te_names) を、0.9971 までの
// TypeScript (tests/unit/ref/archive-names-ts.ts。ZIP の _nameAll・cp437、LZH・tar・ISO・RAR の archiveNameMode・nameText) と比べる。
// 乱した名前の組 (ASCII・UTF-8・Shift_JIS・半角カナ・EUC-JP・壊れたバイト・私用領域・BOM・0x0A・書きかけの字、ZIP の UTF-8 の印と
// Unicode Path) で、名前が同じかを見る。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { archiveNames, archiveNameText, cp437 } from '../../src/common/text-encoding';
import * as Ref from './ref/archive-names-ts';
import { afterAll, beforeAll } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
// 【追加 0.10041】部品の文字コードは encoding_rs (ブラウザと同じ字)。凍結した TS の TextDecoder も Node (ICU) でなくブラウザと同じ字にして比べる (ref/textdecoder-whatwg.ts)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9972) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const enc8 = new TextEncoder();
function part(kind: number): number[] {
  switch (kind) {
    case 0: return Array.from(pick(['DATA/', 'photo', '.JPG', 'a', '/', '\\', ' ', '01']), c => c.charCodeAt(0));
    case 1: return pick([[0x82, 0xA0], [0x8A, 0xBF], [0x83, 0x65], [0x8E, 0x9A], [0x81, 0x5C], [0xF0, 0x40], [0x87, 0x40]]);   // Shift_JIS (外字・NEC 特殊も)
    case 2: return [0xA1 + rnd(0x3F)];   // 半角カナ
    case 3: return [...enc8.encode(pick(['写真', 'あ', 'é', 'Ω', '😀', 'ﾃｽ', '\uFEFF', '\uE000']))];
    case 4: return [rnd(256)];
    case 5: return pick([[0xA4, 0xA2], [0xB0, 0xA1], [0x8E, 0xB1]]);   // EUC-JP
    case 6: return [0x0A];
    default: return [pick([0x81, 0xE0, 0xC3, 0xE3])];   // 書きかけ
  }
}
function name(mix: number[]): Uint8Array {
  const out: number[] = [];
  const n = rnd(8);
  for (let i = 0; i < n; i++) out.push(...part(rnd(4) ? pick(mix) : rnd(8)));
  return new Uint8Array(out);
}
function set(): Uint8Array[] {
  const mix = Array.from({ length: 1 + rnd(2) }, () => rnd(8));
  return Array.from({ length: rnd(7) }, () => name(mix));
}

describe('0.9972 書庫の中の名前 (Rust と前の TypeScript)', () => {
  test('ZIP (_nameAll)', () => {
    for (let i = 0; i < FUZZ; i++) {
      const names = set();
      const raws = names.map(bytes => { const r = rnd(6); return { bytes, utf8: r === 0, uni: r === 1 ? 'U' + i : null }; });
      const a = raws.map(() => ({ name: '' })), b = raws.map(() => ({ name: '' }));
      Ref.ZipReader._nameAll(raws, a);
      const t = archiveNames(raws.map(r => r.bytes), raws.map(r => (r.utf8 ? 1 : 0) | (r.uni !== null ? 2 : 0)));
      raws.forEach((r, k) => { b[k].name = r.uni ?? t[k]!; });
      expect(b, `#${i} ${JSON.stringify(names.map(x => [...x]))}`).toEqual(a);
    }
  });
  test('LZH・tar・ISO・RAR (archiveNameMode) と 1 つずつ (nameText)', () => {
    for (let i = 0; i < FUZZ; i++) {
      const names = set();
      const f = Ref.archiveNameMode(names);
      const t = archiveNames(names);
      const where = `#${i} ${JSON.stringify(names.map(x => [...x]))}`;
      expect(t, where).toEqual(names.map(f));
      for (const b of names) expect(archiveNameText(b), where).toBe(Ref.nameText(b));
    }
  });
  test('CP437', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(cp437(all)).toBe(Ref.cp437(all));
    expect(cp437(new Uint8Array(0))).toBe('');
  });
});
