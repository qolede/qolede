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
    // 【変更 0.5712】0.5711 で仕様書、0.5712 で参考にしたオープンソースのリンクを後ろに足したので、先頭の 2 つが消えずに残り、数が増えたことを見る
    const p21 = row('p21').url.split(' ');
    expect(p21.slice(0, 4)).toEqual(['https://ja.wikipedia.org/wiki/SXF', 'https://en.wikipedia.org/wiki/STEP-file', 'https://www.cals-ed.go.jp/sxf_ver3-1_specification_draft/', 'https://www.iso.org/standard/63141.html']);
    expect(p21).toContain('https://github.com/yumioka/mathacad');
    expect(row('jww').url.split(' ').slice(0, 2)).toEqual(['https://ja.wikipedia.org/wiki/Jw_cad', 'https://www.jwcad.net/jwdatafmt.txt']);
    expect(row('jww').url.split(' ')).toContain('https://github.com/monozukuri-ai/ezjww/blob/main/docs/JWC_FORMAT.md');
  });
  test('どの行の URL も http(s) だけ', () => {
    for (const g of groups) for (const r of g.rows) for (const u of r.url.split(' ').filter(Boolean)) expect(u).toMatch(/^https?:\/\/\S+$/);
  });
  test('起動画面は 2 つ目から「参考2」「参考3」と出す', () => {
    expect(js).toContain("k ? '参考' + (k + 1) : '参考'");
  });
});
