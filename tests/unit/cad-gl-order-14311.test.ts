// 【追加 0.14311】Jw_cad の図面で、GPU の絵の上に描く図形のうち順を守るもの (cad-gl-order)
import { describe, expect, test } from 'vitest';
import { jwwKeepOrder } from '../../src/app/formats/cad/cad-gl-order';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CadColor, CadHatch, CadLine, CadPoint, CadSolid, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const P = (x: number, y: number) => new Point2D(x, y);
const props = (c: string) => EntityProperties.of('0-0', CadColor.fromHex(c, CadColor.RGB), '', 0.18);
const solid = (x: number, c: string) => new CadSolid(P(x, 0), P(x + 10, 0), P(x, 10), P(x + 10, 10), props(c));
const text = (x: number, c: string) => new CadText(P(x, 2), 2, 'AB', 0, 1, 'MS Gothic', 0, 0, P(x, 2), props(c));
const disc = (x: number, c: string) => new CadHatch([[P(x, 0), P(x + 1, 0), P(x + 1, 1)]], 0, '', 0, 1, props(c));
const keep = (ents: any[]) => [...jwwKeepOrder({ _jww: {} } as any, ents, ents.map((_, i) => i).filter(i => !(ents[i] instanceof CadSolid || ents[i] instanceof CadLine)), e => CadRenderer.cullBounds(e))];

describe('Jw_cad の図面の描く順と GPU', () => {
  test('文字と点は、違う色の塗りが後から重なるときだけ順を守る', () => {
    expect(keep([text(0, '#000000'), solid(0, '#ff0000')])).toEqual([0]);
    expect(keep([text(0, '#000000'), solid(0, '#000000')])).toEqual([]);   // 同じ色
    expect(keep([text(0, '#000000'), solid(100, '#ff0000')])).toEqual([]);   // 重ならない
    expect(keep([solid(0, '#ff0000'), text(0, '#000000')])).toEqual([]);   // 塗りが先
    expect(keep([new CadPoint(P(5, 5), props('#000000')), solid(0, '#ff0000')])).toEqual([0]);
  });
  test('ハッチングは、違う色の線が後から重なるときも順を守る (文字は数えない)', () => {
    const line = new CadLine(P(0, 0), P(5, 5), props('#ff0000'));
    expect(keep([disc(0, '#000000'), line])).toEqual([0]);
    expect(keep([disc(0, '#000000'), text(0, '#ff0000')])).toEqual([]);
  });
});
