// 【追加 0.946】対応形式の一覧の参考 URL を、空白で区切って複数書けるか。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const root = path.resolve(__dirname, '../..');
const js = fs.readFileSync(path.join(root, 'src/scripts/format-catalog.ts'), 'utf8');
const groups = JSON.parse((/const QD_FORMATS = (\[[\s\S]*?\]);\n/.exec(js) as RegExpExecArray)[1]) as { rows: { ext: string[]; url: string }[] }[];
const row = (ext: string) => groups.flatMap(g => g.rows).find(r => r.ext.includes(ext))!;

describe('0.946 参考 URL を複数書ける', () => {
  test('2 つ書いた行は、空白 1 つで区切った 1 つの文字列になる (消えない)', () => {
    // 【変更 0.5711】仕様書の公式の所を後ろに足したので 4 つ (解説 2 つ・SXF の仕様書・ISO 10303-21)
    expect(row('p21').url).toBe('https://ja.wikipedia.org/wiki/SXF https://en.wikipedia.org/wiki/STEP-file https://www.cals-ed.go.jp/sxf_ver3-1_specification_draft/ https://www.iso.org/standard/63141.html');
    expect(row('jww').url.split(' ')).toHaveLength(2);
  });
  test('どの行の URL も http(s) だけ', () => {
    for (const g of groups) for (const r of g.rows) for (const u of r.url.split(' ').filter(Boolean)) expect(u).toMatch(/^https?:\/\/\S+$/);
  });
  test('起動画面は 2 つ目から「参考2」「参考3」と出す', () => {
    expect(js).toContain("k ? '参考' + (k + 1) : '参考'");
  });
});
