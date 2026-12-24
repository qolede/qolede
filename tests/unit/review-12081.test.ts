// @vitest-environment happy-dom
// 【追加 0.12081】長い段落のある docx・odt は、表示用ライブラリに渡さずに内蔵の表示にする
import { describe, expect, test } from 'vitest';
import { paragraphLoad } from '../../src/office-core/office-open';
import { DOCX_LIB_PARA_LOAD } from '../../src/common/limits';

const docx = (k: number, n: number) => '<w:body>' + ('<w:p><w:r><w:t xml:space="preserve">' + 'あ'.repeat(n) + '</w:t></w:r></w:p>').repeat(k) + '</w:body>';
const odt = (k: number, n: number) => '<office:text>' + ('<text:p text:style-name="P1"><text:span>' + 'あ'.repeat(n) + '</text:span></text:p>').repeat(k) + '</office:text>';

describe('段落の重さ (paragraphLoad)', () => {
  for (const [name, make, isOdt] of [['docx', docx, false], ['odt', odt, true]] as const) {
    test(name, () => {
      expect(paragraphLoad(make(500, 2000), isOdt)).toBe(0);
      expect(paragraphLoad(make(1, 7000), isOdt)).toBeLessThan(DOCX_LIB_PARA_LOAD);
      expect(paragraphLoad(make(1, 9000), isOdt)).toBeGreaterThan(DOCX_LIB_PARA_LOAD);
      expect(paragraphLoad(make(3, 5000), isOdt)).toBeLessThan(DOCX_LIB_PARA_LOAD);
      expect(paragraphLoad(make(5, 5000), isOdt)).toBeGreaterThan(DOCX_LIB_PARA_LOAD);
    });
  }
  test('本文が無い', () => expect(paragraphLoad(null, false)).toBe(0));
});
