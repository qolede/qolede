// @vitest-environment happy-dom
// 【追加 0.376】画面の側 (src/app) の、画面を組まずに試せる部品の単体試験。
// 今の動き (0.375) をそのまま書き留め、書き直したときに変わったら気づけるようにする。画面の見た目は回帰試験 (tests/regress) で見る。
import { describe, expect, test } from 'vitest';
import { escapeHtml, pageEl } from '../../src/app/base/prelude';
import { getFileCategory, groupSpecForFolder } from '../../src/app/delivery/file-kinds';
import { extractRecordFields, findRecordNode } from './ref/folder-scan-ts/records';
import { sniffTextEncoding } from '../../src/common/text-encoding';
import { normRefName } from '../../src/app/delivery/ref-index';
import { isSpecFolder } from '../../src/app/delivery/class-tree';
import { labelForGroup } from './ref/text-11973/class-tree';   // 【変更 0.11973】部品 (text_calc.rs の class_groups) に移したので、控えで見る
import { parentFolderId } from '../../src/app/shell/history-nav';
import { CadPrint, SvgPrintContext } from '../../src/app/shell/print';
import { FileInfo } from '../../src/app/shell/file-info';   // 【変更 0.450】0.449 までは 15-file-info から
import { Svgz } from '../../src/app/formats/image/svgz';   // 【変更 0.450】0.449 までは 15-file-info から

describe('文字の扱い', () => {
  test('escapeHtml は HTML の特別な文字を置き換える', () => {
    expect(escapeHtml('<a href="x">&\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });
  test('sniffTextEncoding は BOM・UTF-8・Shift_JIS・UTF-16 を見分ける', () => {
    expect(sniffTextEncoding(new Uint8Array([0xEF, 0xBB, 0xBF, 0x41]))).toBe('utf-8');
    expect(sniffTextEncoding(new TextEncoder().encode('あいう'))).toBe('utf-8');
    expect(sniffTextEncoding(new Uint8Array([0x82, 0xA0, 0x82, 0xA2]))).toBe('Shift_JIS');
    expect(sniffTextEncoding(new Uint8Array([0xFF, 0xFE, 0x41, 0]))).toBe('utf-16le');
  });
});

test('pageEl はページの部品を引き、無ければどの部品が無いかを出す (0.384)', () => {
  const d = document.createElement('div'); d.id = 'qd-test-el'; document.body.appendChild(d);
  expect(pageEl('qd-test-el')).toBe(d);
  expect(() => pageEl('qd-no-such')).toThrow('ページの部品 #qd-no-such が見つかりません。');
  d.remove();
});

describe('ファイルの種類', () => {
  test('拡張子 (小文字) から表示の種類を決める', () => {
    const cat = (e: string) => getFileCategory(e);
    expect(['jpg', 'tif'].map(cat)).toEqual(['image', 'image']);
    expect(['dxf', 'sfc', 'p21', 'jww'].map(cat)).toEqual(['cad', 'cad', 'cad', 'cad']);
    expect(cat('pdf')).toBe('doc');
    expect(['xlsx', 'docx', 'doc', 'jtd'].map(cat)).toEqual(['office', 'office', 'office', 'office']);
    expect(['txt', 'md', 'csv'].map(cat)).toEqual(['text', 'text', 'text']);
    // 大文字は呼ぶ側で小文字にしてから渡す (そのままでは表示できない扱い)
    expect(['JPG', 'exe'].map(cat)).toEqual(['unsupported', 'unsupported']);
    expect(cat('zip')).toBe('archive');   // 【変更 0.954】フォルダの中の ZIP は書庫 (目次とツリーに広げる。delivery/zip-in-folder)
    // 【変更 0.390】XML の仲間と JSON・YAML の仲間は文字 (木の形で見る)
    expect(['xml', 'kml', 'geojson', 'ndjson', 'yml'].map(cat)).toEqual(['text', 'text', 'text', 'text', 'text']);
  });
  test('Svgz は名前と中身の頭で gzip の SVG を見分ける', () => {
    expect([Svgz.isName('a.svgz'), Svgz.isName('a.svg')]).toEqual([true, false]);
    expect([Svgz.isGzip(new Uint8Array([0x1F, 0x8B, 8])), Svgz.isGzip(new Uint8Array([1]))]).toEqual([true, false]);
  });
});

describe('管理ファイル (XML) の読み取り', () => {
  const doc = new DOMParser().parseFromString(
    '<PHOTO><写真情報><写真ファイル情報><写真ファイル名>P0000001.JPG</写真ファイル名></写真ファイル情報>' +
    '<撮影工種区分><写真-大分類>工事</写真-大分類><工種>土工</工種></撮影工種区分></写真情報></PHOTO>', 'application/xml');
  test('ファイル名の要素から、1 件分の要素 (写真情報) を探す', () => {
    const name = doc.getElementsByTagName('写真ファイル名')[0];
    const rec = findRecordNode(name.firstChild as Node, 'PHOTO');
    expect(rec && (rec as Element).nodeName).toBe('写真情報');
  });
  test('1 件分の要素から、管理項目を並べて取り出す', () => {
    const rec = doc.getElementsByTagName('写真情報')[0];
    expect(extractRecordFields(rec)).toEqual([['写真ファイル名', 'P0000001.JPG'], ['写真-大分類', '工事'], ['工種', '土工']]);
  });
  test('フォルダの名前から、分類のツリーの決まりを選ぶ', () => {
    expect(groupSpecForFolder('PHOTO')!.key).toBe('photo');
    expect(groupSpecForFolder('DRAWING')!.key).toBe('drawing');
    expect(groupSpecForFolder(null)).toBe(null);
  });
  test('分類の名前と、決まったフォルダの名前', () => {
    expect([labelForGroup('写真-大分類', '工事'), labelForGroup('工種', ''), labelForGroup('x', null)]).toEqual(['工事', '', '']);
    expect([isSpecFolder('PHOTO', null, 'root/PHOTO'), isSpecFolder('foo', null, 'root/foo'), isSpecFolder('DRAWING', null, 'root/DRAWING')])
      .toEqual([true, false, true]);
  });
});

describe('移動', () => {
  test('参考図の名前は、前後の空白・フォルダを除いて小文字でそろえる', () => {
    expect([normRefName('D0001.P21'), normRefName('d0001.p21'), normRefName(' DRAWING/D0001.SFC '), normRefName(null)])
      .toEqual(['d0001.p21', 'd0001.p21', 'd0001.sfc', '']);
  });
  test('ツリーに無いときの親のフォルダは、パスの 1 つ上 (いちばん上は null)', () => {
    expect([parentFolderId('root/a/b.jpg'), parentFolderId('root/a'), parentFolderId('root'), parentFolderId('')]).toEqual(['root/a', 'root', null, null]);
  });
});

describe('印刷', () => {
  test('図面の倍率を読みやすい形にする', () => {
    expect([0.5, 1, 2, 1 / 3, Math.SQRT1_2, 0.42, 0, NaN].map(r => CadPrint.ratioLabel(r)))
      .toEqual(['1/2', '等倍', '2倍', '1/3', '約 71%', '約 42%', '', '']);
  });
  test('SVG の描き先は、線と塗りを path に書き出す (白黒では色の線を黒にする)', () => {
    const c = new SvgPrintContext({ mono: true });
    c.strokeStyle = '#ff0000'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(10, 5); c.stroke();
    c.fillStyle = '#ffffff'; c.fillRect(1, 1, 2, 2);
    expect(c.finish()).toBe('<path fill="none" stroke="#000000" stroke-width="2" d="M0 0L10 5"/><path fill="#ffffff" stroke="none" d="M1 1L3 1L3 3L1 3Z"/>');
  });
});

describe('ファイル情報', () => {
  test('大きさの書き方', () => {
    expect([0, 1023, 1024, 1536, 1048576, 5 * 1073741824].map(b => FileInfo.fmt(b)))
      .toEqual(['0 B', '1023 B', '1.0 KB', '1.5 KB', '1.00 MB', '5.00 GB']);   // 【変更 0.2011】1 GB からは GB (40 回目のレビュー RF1)
    expect(FileInfo.megaPixels(4000, 3000)).toBe('1200 万画素');
  });
});
