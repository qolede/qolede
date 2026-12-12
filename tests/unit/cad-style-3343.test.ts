// 【追加 0.3343】図面を色・線種で絞って表示する (formats/cad/cad-style-filter)。鍵の求め方・一覧・絞り
import { describe, expect, test } from 'vitest';
import { CadColor, CadDocument, CadLayer, CadLine, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { CadStyleFilter, colorKeyOf, ltypeKeyOf } from '../../src/app/formats/cad/cad-style-filter';

const line = (layer: string, color: CadColor, lt: string) => new CadLine(new Point2D(0, 0), new Point2D(1, 0), EntityProperties.of(layer, color, lt, -1));
function doc() {
  const layers: Record<string, CadLayer> = {
    A: new CadLayer('A', CadColor.byIndex(1), true, true, 'CENTER', -1),
    B: new CadLayer('B', CadColor.byIndex(5), true, true, '', -1),
  };
  return new CadDocument({}, layers, {}, [], [], { CENTER: [5, -2, 1, -2] });
}

describe('色・線種の鍵 (0.3343)', () => {
  test('ByLayer はレイヤの色・線種、実線・ByBlock・空は「実線」', () => {
    const d = doc();
    const e1 = line('A', CadColor.byLayer(), 'BYLAYER');
    expect(colorKeyOf(e1, d.layer('A').color)).toMatchObject({ key: 'aci:1', name: '赤 (色番号 1)' });
    expect(ltypeKeyOf(e1, d)).toEqual({ key: 'lt:CENTER', name: 'CENTER' });
    const e2 = line('B', CadColor.byIndex(3), 'Continuous');
    expect(colorKeyOf(e2, d.layer('B').color).key).toBe('aci:3');
    expect(ltypeKeyOf(e2, d)).toEqual({ key: 'lt:', name: '実線' });
    expect(ltypeKeyOf(line('B', CadColor.byIndex(3), 'ByBlock'), d).key).toBe('lt:');
    const rgb = line('B', CadColor.of('#123456'), '');
    expect(colorKeyOf(rgb, null)).toEqual({ key: 'rgb:#123456', name: '#123456', hex: '#123456' });
  });
  test('JWW は線色の番号でまとめる (任意色は色ごと)', () => {
    const p = EntityProperties.of('0', CadColor.of('#ff0000'), '', -1);
    p.penNumber = 2; p.jwwScreenColor = CadColor.of('#00ff00');
    expect(colorKeyOf(new CadLine(new Point2D(0, 0), new Point2D(1, 1), p), null)).toEqual({ key: 'pen:2', name: '線色 2', hex: '#ff0000' });
    const q = EntityProperties.of('0', CadColor.of('#000000'), '', -1);
    q.penNumber = 10; q.jwwScreenColor = CadColor.of('#abcdef');
    expect(colorKeyOf(new CadLine(new Point2D(0, 0), new Point2D(1, 1), q), null).key).toBe('jww:#abcdef');
  });
});

describe('一覧と絞り', () => {
  const d = doc();
  const ents = { A: [line('A', CadColor.byLayer(), ''), line('A', CadColor.byIndex(3), 'Continuous')], B: [line('B', CadColor.byLayer(), ''), line('B', CadColor.byLayer(), 'CENTER')] };
  test('数と並び (色番号の順・実線が先)', () => {
    const f = new CadStyleFilter(d);
    expect(f.infos('color', [ents]).map(i => [i.key, i.count])).toEqual([['aci:1', 1], ['aci:3', 1], ['aci:5', 2]]);
    expect(f.infos('ltype', [ents]).map(i => [i.name, i.count])).toEqual([['実線', 2], ['CENTER', 2]]);
    expect(f.active()).toBe(false);
  });
  test('隠す・単独・反転・全表示', () => {
    const f = new CadStyleFilter(d);
    const lc = (ln: string) => d.layer(ln).color;
    f.setVisible('color', 'aci:5', false);
    expect(f.hides(ents.B[0], lc('B'))).toBe(true);
    expect(f.hides(ents.A[0], lc('A'))).toBe(false);
    f.setAll('ltype', f.infos('ltype', [ents]), true, 'lt:CENTER');   // 一点鎖線だけ
    expect(f.hides(ents.A[0], lc('A'))).toBe(false);   // A の ByLayer は CENTER
    expect(f.hides(ents.A[1], lc('A'))).toBe(true);    // 実線
    f.invert('ltype', f.infos('ltype', [ents]));
    expect(f.hides(ents.A[0], lc('A'))).toBe(true);
    expect(f.hides(ents.A[1], lc('A'))).toBe(false);
    f.setAll('color', f.infos('color', [ents]), true);
    f.setAll('ltype', f.infos('ltype', [ents]), true);
    expect(f.active()).toBe(false);
    f.setAll('color', f.infos('color', [ents]), false);
    expect(f.infos('color', [ents]).every(i => !i.visible)).toBe(true);
  });
});
