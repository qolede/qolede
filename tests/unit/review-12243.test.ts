// 【追加 0.12243】図面の速さの直し 2 件が、前と同じ結果を返すこと。
//   1. 文字の枠をまとめて求める textFrames は、1 つずつ求める textFrame と同じ値。形の列 (PieceSet) も同じ
//   2. 展開した図形 → ブロックの名前 (BlockRuns) は、先に展開した方を返す
import { describe, expect, test } from 'vitest';
import { CadLine, CadText, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { textFrame, textFrames } from '../../src/cad-engine/common/measure';
import { addEntityPieces, PieceSet, withTextBoxes } from '../../src/cad-engine/common/pick';
import { BlockRuns } from '../../src/app/formats/cad/cad-renderer';

async function texts() {
  let seed = 12243;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 4294967296 * n); };
  const pick = <T>(a: T[]) => a[rnd(a.length)]!;
  const out: string[] = ['0', 'SECTION', '2', 'ENTITIES'];
  for (let i = 0; i < 400; i++) {
    const s = pick(['測点 No.' + i, 'ABC', '', ' ', '全角と half 混じり', 'ｶﾅ', 'a\0b', '長い'.repeat(rnd(30))]);
    if (rnd(3) === 0) out.push('0', 'MTEXT', '8', '0', '10', String(rnd(1000)), '20', String(rnd(500)), '40', pick(['2.5', '0', '-3', '10']), '41', String(rnd(200)), '71', String(1 + rnd(9)), '50', String(rnd(360)), '1', '{\\fMS Gothic|b0;' + s + '}\\P2 行目 ' + i);
    else out.push('0', 'TEXT', '8', '0', '10', String(rnd(1000)), '20', String(rnd(500)), '40', pick(['2.5', '0', '5', '0.1']), '50', String(rnd(360)), '41', pick(['1', '0.5', '2']), '72', String(rnd(6)), '73', String(rnd(4)), '11', String(rnd(1000)), '21', String(rnd(500)), '1', s);
  }
  out.push('0', 'ENDSEC', '0', 'EOF', '');
  const doc = await DxfReader.parse(new TextEncoder().encode(out.join('\n')).buffer, 't.dxf');
  return doc.entities() as any[];
}

describe('文字の枠をまとめて求める', () => {
  test('1 つずつ求めるのと同じ値 (枠の無い文字は null)', async () => {
    const es = await texts();
    expect(es.length).toBe(400);
    const one = es.map(e => textFrame(e)), all = textFrames(es);
    expect(all).toEqual(one);
    expect(all.filter(b => b === null).length).toBeGreaterThan(0);
    expect(all.filter(b => b !== null).length).toBeGreaterThan(200);
    expect(textFrames([])).toEqual([]);
  });
  test('形の列は、先に求めても求めなくても同じ', async () => {
    const es = [...await texts(), new CadLine(new Point2D(0, 0), new Point2D(5, 5), EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25))];
    const a = new PieceSet(100000), b = new PieceSet(100000);
    for (const e of es) addEntityPieces(a, e, 1);
    withTextBoxes(es, () => { for (const e of es) addEntityPieces(b, e, 1); });
    expect(b.ents.length).toBe(a.ents.length);
    expect(b.ents.every((e, i) => e === a.ents[i])).toBe(true);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});

describe('展開した図形のブロックの名前', () => {
  test('入れた並びの中の図形に名前を返し、2 つの並びにある図形は先の方', () => {
    const P = EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25);
    const mk = () => new CadText(new Point2D(0, 0), 1, 'x', 0, 1, '', 0, 0, null, P);
    const [a, b, c, d] = [mk(), mk(), mk(), mk()];
    const r = new BlockRuns();
    r.add('A', [a, b]); r.add('B', [b, c]); r.add('空', []);
    expect([r.get(a), r.get(b), r.get(c), r.get(d)]).toEqual(['A', 'A', 'B', undefined]);
  });
});
