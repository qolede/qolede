// 【追加 0.4061】landscape_plan.dwg・.dxf の右に黒い大きな三角が出た直し。用紙空間の引出線 (LEADER) が模型空間の寸法スタイル
//   (DIMASZ 36) を使い、長さ 1.8 の線に長さ 36 の矢印を描いていた。AutoCAD は最初の線分が矢印の 2 倍より短いと矢印を描かない
import { describe, expect, test } from 'vitest';
import { CadSolid, DxfReader, Point2D } from '../../src/cad-engine/index';
import { leaderArrow } from '../../src/cad-engine/common/annot';

const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const dimstyle = ['0', 'TABLE', '2', 'DIMSTYLE', '0', 'DIMSTYLE', '2', 'BIG', '70', '0', '41', '36.0', '0', 'ENDTAB'];
const leader = (x2: number) => ['0', 'LEADER', '8', '0', '3', 'BIG', '71', '1', '76', '2', '10', '0', '20', '0', '10', String(x2), '20', '0'];
const parse = (ents: string[]) => DxfReader.parse(ascii([...sec('TABLES', dimstyle), ...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n')), 'a.dxf');
const P = (x: number, y: number) => new Point2D(x, y);

describe('引出線の矢印は最初の線分が矢印の 2 倍以上のときだけ', () => {
  test('leaderArrow: 短い線には描かない、長い線には描く、同じ点が続いても次の点で測る', () => {
    expect(leaderArrow([P(0, 0), P(1.8, 0)], 36, null, {} as any)).toEqual([]);
    expect(leaderArrow([P(0, 0), P(71.9, 0)], 36, null, {} as any)).toEqual([]);
    expect(leaderArrow([P(0, 0), P(72, 0)], 36, null, {} as any)[0]).toBeInstanceOf(CadSolid);
    expect(leaderArrow([P(0, 0), P(0, 0), P(10, 0)], 2, null, {} as any)[0]).toBeInstanceOf(CadSolid);
    expect(leaderArrow([P(0, 0)], 1, null, {} as any)).toEqual([]);
  });
  test('DXF: 寸法スタイルの DIMASZ 36 で長さ 1.8 の引出線は矢印なし、長さ 100 なら矢印あり', async () => {
    const short = (await parse(leader(1.8))).entities();
    expect(short.some(e => e instanceof CadSolid)).toBe(false);
    const long = (await parse(leader(100))).entities();
    const s = long.find(e => e instanceof CadSolid) as CadSolid;
    expect(s).toBeTruthy();
    expect(s.bounds().maxX).toBeCloseTo(36, 6);
  });
});
