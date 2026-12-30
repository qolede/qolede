// 【追加 0.9551】速さ 17 巡目の 7 回目の試験。
//   1. CSV の表で、数の形の正規表現を最初の字で絞っても、数として右に寄せる欄は今までどおり (正規表現の \s のすべての空白で始まる欄も)
//   2. 「"」の無い CSV では欄の中の改行を調べないが、「"」で囲んだ欄の改行は今までどおり折り返しにする
//   3. ブロックの展開で基点・倍率・挿入点を置き方ごとに 1 度だけ読んでも、点の写しは CadDocument.transformPt と同じ
import { describe, expect, test } from 'vitest';
import { textTable } from '../../src/office-core/office-open';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { CadBlock, CadDocument, CadInsert, CadLine, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const NUM = /^\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][-+]?\d+)?%?\s*$/;
const cellsOf = async (text: string) => {
  const d = textTable(text, { name: 't' }) as unknown as { sheets: { load(): Promise<{ rows: Map<number, { ht: number | null; cells: Map<number, { v: string; s: number }> }> }> }[] };
  const sh = await d.sheets[0].load();
  return [...sh.rows].map(([i, r]) => [i, r.ht, [...r.cells].map(([c, v]) => [c, v.v, v.s])]);
};

describe('CSV の欄の見分け (0.9551)', () => {
  test('空白・符号・数字・ほかの字で始まる欄で、数かの見分けが正規表現だけのときと同じ', async () => {
    const spaces = [' ', '\t', '\u000b', '\u000c', '\u00a0', '\u1680', '\u2000', '\u2005', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff'];
    const heads = [...spaces, '+', '-', '0', '7', '9', '.', 'a', 'E', '名', '１', '%', ','];
    const bodies = ['12', '1,234', '1,234.5', '3.5e3', '12%', '-0', 'x', '1 2', '', '12 '];
    const vals: string[] = [];
    for (const h of heads) for (const b of bodies) vals.push(h + b);
    for (const s of spaces) vals.push(s + '12' + s);
    const rows = await cellsOf(vals.map(v => v.replace(/[,"]/g, m => m)).map(v => '"' + v.replaceAll('"', '""') + '"').join('\n'));
    const got = rows.map(r => (r[2] as [number, string, number][])[0]).filter(Boolean);
    let nums = 0;
    for (const [, v, s] of got) {
      if (/[\r\n]/.test(v)) continue;
      expect([v, s]).toEqual([v, NUM.test(v) ? 1 : 0]);
      if (s === 1) nums++;
    }
    expect(nums).toBeGreaterThan(40);
  });
  test('「"」の無い文書・ある文書の改行', async () => {
    expect(await cellsOf('a,1\r\nb,2\r\n')).toEqual([[1, null, [[1, 'a', 0], [2, '1', 1]]], [2, null, [[1, 'b', 0], [2, '2', 1]]]]);
    expect(await cellsOf('"x\r\ny\nz",3\n')).toEqual([[1, 3 * 13.5, [[1, 'x\ny\nz', 2], [2, '3', 1]]]]);
  });
});

describe('ブロックの展開の点の写し (0.9551)', () => {
  test('回転・鏡像・倍率の置き方で CadDocument.transformPt と同じ', () => {
    const props = EntityProperties.of('0', '#000000', '', 0.25);
    let seed = 3;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 200 - 100;
    for (let t = 0; t < 200; t++) {
      const bp = new Point2D(rnd(), rnd()), a = new Point2D(rnd(), rnd()), b = new Point2D(rnd(), rnd());
      const blk = new CadBlock('B', bp, [new CadLine(a, b, props)]);
      const sx = rnd() / 10 || 1, sy = t % 3 ? sx : -sx, rot = rnd() * 3.6;
      const ins = new CadInsert('B', new Point2D(rnd(), rnd()), sx, sy, rot, props);
      const [l] = DocumentPostProcessor.transformInsertEntities(ins, blk, { B: blk } as never, 0) as CadLine[];
      const r = rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      const w = (p: Point2D) => CadDocument.transformPt(p, bp.x, bp.y, sx, sy, c, s, ins.position().x, ins.position().y);
      expect([l.startPt.x, l.startPt.y, l.endPt.x, l.endPt.y]).toEqual([w(a).x, w(a).y, w(b).x, w(b).y]);
    }
  });
});
