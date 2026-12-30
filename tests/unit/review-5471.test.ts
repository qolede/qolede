// @vitest-environment happy-dom
// 【追加 0.5471】速さのレビュー 13 巡目 6 回目。R1 Excel の文字の読み (本文で探す・比べ合わせ) で正規表現を 1 度だけ作る。
// R2 本文で探すの結果の見出しで、道筋からツリーのファイルを Map で引く。どちらも前の書き方と同じ結果になることを確かめる
import { describe, expect, test } from 'vitest';
import { xlsxCells, xlsxSharedStrings } from '../../src/common/delivery/office-diff';
import { decodeXmlEntities } from './ref/text-11973/small';
import { unescapeX } from '../../src/common/text/ooxml-escape';
import { AppState } from '../../src/app/base/app-state';
import { FullText } from '../../src/app/delivery/fulltext-search';

const PX = '(?:[\\w.-]+:)?';
const tagRe = (name: string, body: string) => new RegExp('<(' + PX + ')' + name + body + '</\\1' + name + '>', 'g');
/** 0.5461 までの書き方 */
function oldShared(xml: string): string[] {
  const rph = new RegExp('<(' + PX + ')rPh\\b[\\s\\S]*?</\\1rPh>', 'g');
  const siRe = new RegExp('<(' + PX + ')si(?:\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</\\1si>)', 'g');
  return [...xml.matchAll(siRe)].map(m => unescapeX([...(m[2] || '').replace(rph, '').matchAll(tagRe('t', '(?:\\s[^>]*)?>([^<]*)'))].map(x => decodeXmlEntities(x[2])).join('')));
}

function rnd(seed: number) { return () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000; }
const PIECES = ['<t>a</t>', '<t xml:space="preserve"> b </t>', '<r><t>c</t></r>', '<rPh sb="0" eb="1"><t>ふ</t></rPh>', '<x:t>d</x:t>', '&amp;', '_x000D_', '<t/>', '<t>&#12354;</t>'];

describe('R1 Excel の文字の読み', () => {
  test('共有の文字列: 乱数 3,000 個で前の書き方と同じ', () => {
    const r = rnd(5471);
    for (let k = 0; k < 3000; k++) {
      let xml = '<sst>';
      const n = Math.floor(r() * 6);
      for (let i = 0; i < n; i++) {
        if (r() < 0.15) { xml += '<si/>'; continue; }
        const px = r() < 0.2 ? 'x:' : '';
        xml += '<' + px + 'si>';
        for (let j = Math.floor(r() * 4); j > 0; j--) xml += PIECES[Math.floor(r() * PIECES.length)];
        xml += '</' + px + 'si>';
      }
      xml += '</sst>';
      expect(xlsxSharedStrings(xml)).toEqual(oldShared(xml));
    }
  });
  test('inlineStr のふりがなは入れず、2 つ目のセルも同じに読む (正規表現を使い回しても lastIndex が残らない)', () => {
    const sh = '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>東京</t><rPh sb="0" eb="2"><t>とうきょう</t></rPh></is></c>' +
      '<c r="B1" t="inlineStr"><is><t>大阪</t><rPh sb="0" eb="2"><t>おおさか</t></rPh></is></c><c r="C1" t="inlineStr"><is><r><t>京</t></r><r><t>都</t></r></is></c></row></sheetData>';
    const m = xlsxCells(sh, []);
    expect([...m]).toEqual([['A1', '東京'], ['B1', '大阪'], ['C1', '京都']]);
  });
});

describe('R2 本文で探すの結果の見出し', () => {
  test('fileByPath は find と同じファイル (同じ道筋は前の方)', () => {
    const mk = (name: string, p?: string) => ({ name, type: 'file', file: Object.assign(new Blob(['x']), { name, customPath: p }) });
    const files = [mk('A.TXT', '/r/A.TXT'), { name: 'D', type: 'folder' }, mk('B.TXT', '/r/S/B.TXT'), mk('B.TXT', '/r/S/B.TXT'), mk('C.TXT')] as any[];
    AppState.files = files;
    FullText.pathIndex = null;
    for (const p of ['/r/A.TXT', '/r/S/B.TXT', 'C.TXT', '/r/none']) {
      expect(FullText.fileByPath(p)).toBe(files.find(f => f?.file && String(f.file.customPath || f.name) === p));
    }
    expect(FullText.fileByPath('/r/S/B.TXT')).toBe(files[2]);
  });
});
