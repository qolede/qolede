import { describe, expect, it } from 'vitest';
import { docFormValue } from '../../src/office-core/word/reader';

/* NilPICFAndBinData (見出し 0x44 バイト) と FFData を組み立てる */
function ff(type: number, res: number, def: number, list: string[] = []) {
  const b: number[] = [], w = (v: number) => b.push(v & 0xFF, v >> 8 & 0xFF);
  const z = (t: string) => { w(t.length); for (const c of t) w(c.charCodeAt(0)); w(0); };
  w(0xFFFF); w(0xFFFF); w(type | res << 2); w(0); w(20); z('名前');
  if (type === 0) z(''); else w(def);
  for (let i = 0; i < 5; i++) z('');
  if (type === 2) { w(0xFFFF); w(list.length); w(0); for (const t of list) { w(t.length); for (const c of t) w(c.charCodeAt(0)); } }
  const d = new Uint8Array(0x44 + b.length);
  d[4] = 0x44;
  d.set(b, 0x44);
  return d;
}

describe('フォームの欄の値', () => {
  it('チェック欄 (状態が 25 なら既定の値)', () => {
    expect(docFormValue(ff(1, 1, 0), 0)).toBe('☒');
    expect(docFormValue(ff(1, 0, 1), 0)).toBe('☐');
    expect(docFormValue(ff(1, 25, 1), 0)).toBe('☒');
  });
  it('選択欄は選んでいる項目', () => {
    expect(docFormValue(ff(2, 1, 0, ['甲', '乙', '丙']), 0)).toBe('乙');
    expect(docFormValue(ff(2, 25, 2, ['甲', '乙', '丙']), 0)).toBe('丙');
  });
  it('文字の欄・切れた値は null', () => {
    expect(docFormValue(ff(0, 0, 0), 0)).toBeNull();
    expect(docFormValue(ff(2, 1, 0, ['甲']).subarray(0, 0x50), 0)).toBeNull();
    expect(docFormValue(new Uint8Array(8), 100)).toBeNull();
  });
});
