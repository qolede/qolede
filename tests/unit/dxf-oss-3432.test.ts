// 【追加 0.3432】DXF の OSS との突き合わせ (dxf-oss-1212) の E7・I9: 寸法のブロックの無い寸法を寸法スタイルどおりに組み立てる
import { describe, expect, test } from 'vitest';
import { CadDimension, CadInsert, CadLine, CadMtext, CadSolid, DxfReader, EntityProperties, Point2D, buildDimension } from '../../src/cad-engine/index';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const P = () => EntityProperties.of('0', null as any, '', -1);
const pairs = (o: Array<[number, string | number]>) => o.map(([c, v]) => c + '\n' + v).join('\n');
function dxf(dims: string, styles = '', header = '') {
  return [
    pairs([[0, 'SECTION'], [2, 'HEADER']]), header, pairs([[0, 'ENDSEC'], [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'DIMSTYLE']]), styles,
    pairs([[0, 'ENDTAB'], [0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES']]), dims, pairs([[0, 'ENDSEC'], [0, 'EOF']]),
  ].filter(Boolean).join('\n') + '\n';
}
const linear = (extra: Array<[number, string | number]> = []) => pairs([[0, 'DIMENSION'], [8, '0'], [3, 'S1'], [10, 0], [20, 5], [70, 32], [13, 0], [23, 0], [14, 10], [24, 0], [50, 0], ...extra]);
const style = pairs([[0, 'DIMSTYLE'], [2, 'S1'], [140, 1.5], [41, 1], [40, 2], [271, 1], [176, 1], [178, 3]]);

async function blockOf(src: string) {
  const doc: any = await DxfReader.parse(enc(src), 'a.dxf');
  const dim = doc.entities().find((e: any) => e instanceof CadDimension);
  return { dim, ents: doc.blocks()[dim.blockName()]?.entities() || [] };
}
describe('E7 ブロックの無い寸法', () => {
  test('寸法のブロックを作って指させる。値は <> を測った値に、文字の高さは DIMTXT × DIMSCALE', async () => {
    const { dim, ents } = await blockOf(dxf(linear([[1, 'L=<>']]), style));
    expect(dim.blockName()).toMatch(/^\*QD_DIM/);
    const t = ents.find((e: any) => e instanceof CadMtext);
    expect(t.txt).toBe('L=10.0');   // DIMDEC 1
    expect(t.h).toBeCloseTo(3);
    expect(t.plainText()).toBe('L=10.0');
    expect(ents.filter((e: any) => e instanceof CadSolid).length).toBe(2);   // 塗った矢印 2 つ
  });
  test('色は DIMCLRD (寸法線・矢印)・DIMCLRT (文字)', async () => {
    const { ents } = await blockOf(dxf(linear(), style));
    const line = ents.find((e: any) => e instanceof CadLine && Math.abs(e.startPt.y - 5) < 1e-9 && Math.abs(e.endPt.y - 5) < 1e-9);
    expect(line._props.color.aciIndex).toBe(1);
    expect(ents.find((e: any) => e instanceof CadMtext)._props.color.aciIndex).toBe(3);
  });
  test('空白 1 つの上書きは字なし。書式は MTEXT として読む', async () => {
    expect((await blockOf(dxf(linear([[1, ' ']]), style))).ents.some((e: any) => e instanceof CadMtext)).toBe(false);
    const { ents } = await blockOf(dxf(linear([[1, '%%p2\\P<>']]), style));
    expect(ents.find((e: any) => e instanceof CadMtext).plainText()).toBe('±2\n10.0');
  });
  test('拡張データ (ACAD の DSTYLE) の上書き', async () => {
    const { ents } = await blockOf(dxf(linear([[1001, 'ACAD'], [1000, 'DSTYLE'], [1002, '{'], [1070, 140], [1040, 5], [1070, 271], [1070, 3], [1002, '}']]), style));
    const t = ents.find((e: any) => e instanceof CadMtext);
    expect([t.txt, t.h]).toEqual(['10.000', 10]);
  });
  test('ブロックのある寸法はそのまま', async () => {
    const src = dxf(linear().replace('3\nS1', '2\n*D1\n3\nS1'), style).replace('0\nSECTION\n2\nENTITIES', '0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\n*D1\n10\n0\n20\n0\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDBLK\n0\nENDSEC\n0\nSECTION\n2\nENTITIES');
    const { dim } = await blockOf(src);
    expect(dim.blockName()).toBe('*D1');
  });
});
describe('I9 組み立て方', () => {
  const vars = { txt: 2.5, scale: 1, gap: 0.625, asz: 2.5, ldrBlk: null };
  const g = (o: object) => ({ type: 0, p10: new Point2D(0, 5), p11: null, p13: new Point2D(0, 0), p14: new Point2D(10, 0), p15: null, p16: null, rot50: 0, rot53: 0, meas: NaN, text: '', ...o });
  test('平行寸法の寸法線は 13→14 に平行', () => {
    const ents = buildDimension(g({ type: 1, p13: new Point2D(0, 0), p14: new Point2D(3, 4), p10: new Point2D(-4, 3) }), vars, P(), () => false);
    const t = ents.find(e => e instanceof CadMtext) as CadMtext;
    expect(t.txt).toBe('5');
    expect(t.rot).toBeCloseTo(Math.atan2(4, 3) * 180 / Math.PI);
  });
  test('短い寸法は矢印を外に向ける', () => {
    const ents = buildDimension(g({ p14: new Point2D(3, 0) }), vars, P(), () => false);
    const s = ents.filter(e => e instanceof CadSolid) as CadSolid[];
    expect(s[0].p2.x).toBeLessThan(0);   // 左の矢印の本体が外 (左) に
    expect(s[1].p2.x).toBeGreaterThan(3);
  });
  test('矢印のブロック・斜線・無し', () => {
    const blk = buildDimension(g({}), { ...vars, blk: 'MYARROW' }, P(), n => n === 'MYARROW');
    const ins = blk.filter(e => e instanceof CadInsert) as CadInsert[];
    expect(ins.map(i => [i.pos.x, Math.round(Math.abs(i.rot))])).toEqual([[0, 180], [10, 0]]);
    const tick = buildDimension(g({}), { ...vars, tsz: 1 }, P(), () => false);
    expect(tick.some(e => e instanceof CadSolid)).toBe(false);
    const none = buildDimension(g({}), { ...vars, blk: '_NONE' }, P(), () => true);
    expect(none.some(e => e instanceof CadSolid || e instanceof CadInsert)).toBe(false);
  });
  test('半径・直径・角度・縦座標', () => {
    const r = buildDimension(g({ type: 4, p10: new Point2D(0, 0), p15: new Point2D(3, 4) }), vars, P(), () => false);
    expect((r.find(e => e instanceof CadMtext) as CadMtext).plainText()).toBe('R5');
    const d = buildDimension(g({ type: 3, p10: new Point2D(-5, 0), p15: new Point2D(5, 0) }), vars, P(), () => false);
    expect((d.find(e => e instanceof CadMtext) as CadMtext).plainText()).toBe('⌀10');
    const a = buildDimension(g({ type: 5, p15: new Point2D(0, 0), p13: new Point2D(10, 0), p14: new Point2D(0, 10), p10: new Point2D(7, 7) }), vars, P(), () => false);
    expect((a.find(e => e instanceof CadMtext) as CadMtext).plainText()).toBe('90°');
    const o = buildDimension(g({ type: 6 | 64, p10: new Point2D(0, 0), p13: new Point2D(12, 3), p14: new Point2D(12, 10) }), vars, P(), () => false);
    expect((o.find(e => e instanceof CadMtext) as CadMtext).plainText()).toBe('12');
  });
  // 【変更 0.11054】値の書き方は rust/kernels の cad_dim.rs に移したので (formatDimValue・dimDisplayText は外した)、組み立てた文字で確かめる
  test('値の書き方 (DIMDEC・DIMZIN・DIMDSEP・DIMPOST・DIMLFAC・DIMRND)', () => {
    const txt = (meas: number, v: object, text = '') => {
      const m = buildDimension(g({ meas, text }), { ...vars, ...v }, P(), () => false).find(e => e instanceof CadMtext) as CadMtext | undefined;
      return m ? m.txt : '';
    };
    expect(txt(12.5, { dec: 3 })).toBe('12.500');
    expect(txt(12.5, { dec: 3, zin: 8 })).toBe('12.5');
    expect(txt(0.5, { dec: 2, zin: 4 })).toBe('.50');
    expect(txt(12.5, { dec: 1, dsep: 44 })).toBe('12,5');
    expect(txt(12, { post: '<>mm' })).toBe('12mm');
    expect(txt(12, { lfac: 10, rnd: 50 })).toBe('100');
    expect(txt(5, {}, '')).toBe('5');
    expect(txt(5, {}, ' ')).toBe('');
  });
});
describe('MTEXT の範囲は付け位置と向きを入れる', () => {
  test('真ん中の付け位置', () => {
    const b = new CadMtext(new Point2D(10, 10), 2, 'AB', 0, 4, 5, '', P()).bounds();
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([8, 9, 12, 11]);
  });
});
