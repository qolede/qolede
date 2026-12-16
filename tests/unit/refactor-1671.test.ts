// @vitest-environment happy-dom
// 【追加 0.1675】4 回目のリファクタリング (0.1671〜0.1675、報告は共有フォルダーの reports/リファクタリングの検討_1671.md) の見張り。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { p21ParamList } from '../../src/cad-engine/p21-text';
import { SfcReader, SxfFeatureParser } from '../../src/cad-engine/sxf-sfc';
import { P21Reader } from '../../src/cad-engine/sxf-p21';
import { htmlEl } from '../../src/common/html';

const ROOT = path.resolve(__dirname, '../..');
const walk = (d: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(p, out); } else if (/\.(ts|css)$/.test(e.name)) out.push(p);
  }
  return out;
};
const srcFiles = walk(path.join(ROOT, 'src'));
const rel = (p: string) => path.relative(path.join(ROOT, 'src'), p).split(path.sep).join('/');
const read = (r: string) => fs.readFileSync(path.join(ROOT, 'src', r), 'utf8');
/** クラスの中のメソッド (字下げ 2) の行数。始まりの行から、字下げ 2 の「}」まで */
const methodLines = (src: string, head: string) => {
  const lines = src.split('\n');
  const i = lines.findIndex(l => l.startsWith(head));
  expect(i).toBeGreaterThanOrEqual(0);
  let j = i + 1;
  while (lines[j] !== '  }') j++;
  return j - i + 1;
};

describe('0.1671 SXF の引数の並びは p21-text の p21ParamList に 1 つ', () => {
  test('SFC と P21 の読み手は同じ処理を使う', () => {
    const cases = ["1,'a,b',(1,2,(3)),#4", "\\'x,y\\',2", "'it''s',  3 ", "1,/* c,d */2", "(1,2),3)", "'\\'q\\''"];
    for (const s of cases) {
      expect(SfcReader.parseParams(s)).toEqual(p21ParamList(s, true));
      expect(P21Reader.parseParamList(s)).toEqual(p21ParamList(s));
      expect(P21Reader.parseParamList(s, true)).toEqual(p21ParamList(s, true));
    }
    expect(p21ParamList("1,'a,b',(1,2,(3)),#4")).toEqual(['1', "'a,b'", '(1,2,(3))', '#4']);
    expect(p21ParamList("\\'x,y\\',2", true)).toEqual(["'x,y'", '2']);
    expect(p21ParamList("1,/* c,d */2")).toEqual(['1', '2']);
  });
  test('括弧の深さで分ける繰り返しを書くのは p21-text だけ', () => {
    // 【変更 0.5441】p21-text は字の符号で比べる (c === 44 /* , */) ようになった。どちらの書き方も探す
    const hits = srcFiles.filter(f => /c === (?:','|44 \/\* , \*\/) && depth === 0/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
    expect(hits).toEqual(['cad-engine/p21-text.ts']);
  });
  test('SFC の stripQuotes・unquote は p21-text と同じ結果', () => {
    expect(SxfFeatureParser.stripQuotes(" 'abc' ")).toBe('abc');
    expect(SxfFeatureParser.unquote("'\\X2\\30A2\\X0\\'")).toBe('ア');
  });
});

describe('0.1672・0.1673 長い振り分けを種類ごとの読み手・描き方に', () => {
  test('DXF の handleEntity0 は 120 行まで', () => {
    expect(methodLines(read('cad-engine/dxf.ts'), '  static handleEntity0(')).toBeLessThanOrEqual(120);
  });
  test('CAD の renderEntity は 200 行まで、描き方は _paint… に', () => {
    const src = read('app/formats/cad/cad-renderer.ts');
    expect(methodLines(src, '  renderEntity(')).toBeLessThanOrEqual(200);
    expect((src.match(/^ {2}_paint[A-Z]\w*\(/gm) || []).length).toBe(16);
  });
});

describe('0.1674 要素を作る小道具は common/html の htmlEl に 1 つ', () => {
  test('document.createElement(tag) を書くのは htmlEl と、文字と title を入れる別の小道具 2 つだけ', () => {
    const hits = srcFiles.filter(f => /document\.createElement\(tag\)/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
    // 【変更 0.3757】起動画面のスクリプト (scripts/format-catalog.ts) は TS にしたので数えに入った。モジュールでなく import できないので自前の el のまま
    expect(hits).toEqual(['app/formats/geo/grid-view.ts', 'app/formats/points/point-view.ts', 'common/html.ts', 'scripts/format-catalog.ts']);
  });
  test('htmlEl は class と文字を入れ、空なら入れない', () => {
    const b = htmlEl('button', 'x', '押す');
    expect(b.tagName).toBe('BUTTON');
    expect(b.className).toBe('x');
    expect(b.textContent).toBe('押す');
    const d = htmlEl('div', undefined, '');
    expect(d.className).toBe('');
    expect(d.textContent).toBe('');
    expect(htmlEl('span', null, null).textContent).toBe('');
  });
});

describe('0.1675 地図の出典・背景のボタン、設定と印刷のパネルの形', () => {
  test('Leaflet の出典を付けるのは geo-map の leafletCredit だけ', () => {
    const hits = srcFiles.filter(f => /L\.control\.attribution\(/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
    expect(hits).toEqual(['app/formats/geo/geo-map.ts']);
  });
  test('設定と印刷のパネルの影は 1 か所に書く', () => {
    const css = read('styles/60-touch-ui.css');
    expect((css.match(/box-shadow: 0 6px 24px rgba\(0, 0, 0, \.35\);/g) || []).length).toBe(1);
  });
});
