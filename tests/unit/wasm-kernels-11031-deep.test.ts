// @vitest-environment happy-dom
// 【追加 0.11031】段落の中の並び (para_items) と elTree・descendants が深い入れ物でも呼び出しを重ねないこと
// (wasm-kernels-11031 は happy-dom の補い [呼び出しを重ねる] を当てるので別にした)
import { describe, expect, test } from 'vitest';
import { descendants, docxPropsOf, paraItems } from '../../src/office-core/ooxml/docx';

const plain = (x: string) => new DOMParser().parseFromString(x, 'application/xml');
describe('Word の段落の深い入れ物 (0.11031)', () => {
  test('2 万段の w:ins の段落でも落ちない (要素ごと・部品にまとめて)', () => {
    const D = 20000;
    const t = '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + '<w:ins>'.repeat(D) + '<w:r/>' + '</w:ins>'.repeat(D) + '</w:p>';
    const d = plain(t);
    expect(paraItems(d.documentElement).slice(1)).toEqual([['r', D]]);
    expect(descendants(d.documentElement)[D].localName).toBe('r');
    const d2 = plain(t);
    docxPropsOf(d2, t);
    expect(paraItems(d2.documentElement).slice(1)).toEqual([['r', D]]);
  });
});
