// 【追加 0.1185】ブロックの切り抜き (XCLIP。SPATIAL_FILTER): 読み取り (cad-engine/xclip.ts) と、展開した図形への境界の受け渡し (post-process)。
// 見本の突き合わせは QD_XCLIP_SAMPLES (「,」区切り。acad-ts の samples の sample_AC10xx.dwg と _ascii.dxf。リポジトリには入れない) を渡したときだけ。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadBlock, CadInsert, CadSolid, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
/** 【追加 0.10860】OBJECTS などの読み (dxf_objects.rs) を、節 sec の群コードだけの図面で受け取る */
const objectsOf = (codes: { code: number; value: string }[], sec = 'OBJECTS') => (DxfReader.splitCodes([{ code: 0, value: 'SECTION' }, { code: 2, value: sec }, ...codes, { code: 0, value: 'ENDSEC' }, { code: 0, value: 'EOF' }]) as any).objects;

const enc = (lines: (string | number)[]) => new TextEncoder().encode(lines.join('\n') + '\n').buffer;
const solid = (x: number) => [0, 'SOLID', 8, '0', 10, x, 20, 0, 11, x + 10, 21, 0, 12, x, 22, 10, 13, x + 10, 23, 10];
const M = (a: number[]) => a.flatMap(v => [40, v]);
/** ブロック B (SOLID 2 つ: x 0〜10 と 20〜30) を (100, 0) に 2 倍で挿入。filter があれば図面の (100,0)〜(125,20) で切り抜く */
export const xclipDxf = (filter: boolean) => enc([
  0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 8, '0', 2, 'B', 70, 0, 10, 0, 20, 0, ...solid(0), ...solid(20), 0, 'ENDBLK', 0, 'ENDSEC',
  0, 'SECTION', 2, 'ENTITIES', 0, 'INSERT', 5, '50', ...(filter ? [102, '{ACAD_XDICTIONARY', 360, '51', 102, '}'] : []), 8, '0', 2, 'B', 10, 100, 20, 0, 41, 2, 42, 2, 0, 'ENDSEC',
  0, 'SECTION', 2, 'OBJECTS', 0, 'DICTIONARY', 5, 'C', 100, 'AcDbDictionary',
  ...(filter ? [0, 'DICTIONARY', 5, '51', 330, '50', 100, 'AcDbDictionary', 3, 'ACAD_FILTER', 360, '52',
    0, 'DICTIONARY', 5, '52', 102, '{ACAD_REACTORS', 330, '51', 102, '}', 330, '51', 100, 'AcDbDictionary', 3, 'SPATIAL', 360, '53',
    0, 'SPATIAL_FILTER', 5, '53', 330, '52', 100, 'AcDbFilter', 100, 'AcDbSpatialFilter', 70, 2, 10, 100, 20, 0, 10, 125, 20, 20,
    210, 0, 220, 0, 230, 1, 11, 0, 21, 0, 31, 0, 71, 1, 72, 0, 73, 0,
    ...M([0.5, 0, 0, -50, 0, 0.5, 0, 0, 0, 0, 0.5, 0]), ...M([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])] : []),
  0, 'ENDSEC', 0, 'EOF']);
const xy = (ps: Point2D[]) => ps.map(p => [+p.x.toFixed(6), +p.y.toFixed(6)]);

describe('読み取り', () => {
  test('DXF: 持ち主をたどって挿入に境界 (ブロックの座標) を付ける。長方形は 4 隅', async () => {
    const d: any = await DxfReader.parse(xclipDxf(true), 'x.dxf');
    const ins = d.entities().find((e: any) => e instanceof CadInsert);
    expect(xy(ins.clip)).toEqual([[0, 0], [12.5, 0], [12.5, 10], [0, 10]]);
    const n: any = await DxfReader.parse(xclipDxf(false), 'n.dxf');
    expect(n.entities().find((e: any) => e instanceof CadInsert).clip).toBeUndefined();
  });
  test('前後の面の距離 (40) があっても、行列は後ろの 24 個から読む', () => {
    const c = (code: number, value: string | number) => ({ code, value: String(value) });
    const codes = [c(0, 'DICTIONARY'), c(5, 'D1'), c(330, 'AA'), c(0, 'DICTIONARY'), c(5, 'D2'), c(330, 'D1'),
      c(0, 'SPATIAL_FILTER'), c(5, 'F'), c(330, 'D2'), c(100, 'AcDbSpatialFilter'), c(70, 3), c(10, 0), c(20, 0), c(10, 4), c(20, 0), c(10, 0), c(20, 4),
      c(72, 1), c(40, 9), c(73, 1), c(40, 8), ...[1, 0, 0, 1, 0, 1, 0, 2, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0].map(v => c(40, v)), c(0, 'ENDSEC')];
    expect(xy(DxfReader.xclipOf(objectsOf(codes)).get('AA')!)).toEqual([[1, 2], [5, 2], [1, 6]]);
  });
  // 【変更 0.11004】境界の多角形にする所は rust/kernels の cad_geom.rs (0.11003 までは xclip.ts の xclipPolygon)。DXF の切り抜きを通して確かめる
  test('境界: 点が 1 つ・数でないときは付けない。最後の点が最初と同じなら除く', () => {
    const c = (code: number, value: string | number) => ({ code, value: String(value) });
    const of = (pts: Array<[string | number, string | number]>) => {
      const codes = [c(0, 'DICTIONARY'), c(5, 'D1'), c(330, 'AA'), c(0, 'DICTIONARY'), c(5, 'D2'), c(330, 'D1'),
        c(0, 'SPATIAL_FILTER'), c(5, 'F'), c(330, 'D2'), c(100, 'AcDbSpatialFilter'), c(70, pts.length), ...pts.flatMap(([x, y]) => [c(10, x), c(20, y)]),
        ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0].map(v => c(40, v)), c(0, 'ENDSEC')];
      const p = DxfReader.xclipOf(objectsOf(codes)).get('AA');
      return p ? xy(p) : null;
    };
    expect(of([[0, 0]])).toBeNull();
    expect(of([[0, 0], ['nan', 1]])).toBeNull();
    expect(of([[0, 0], [1, 0], [1, 1], [0, 0]])).toEqual([[0, 0], [1, 0], [1, 1]]);
    expect(of([[0, 0], [2, 3]])).toEqual([[0, 0], [2, 0], [2, 3], [0, 3]]);
  });
});

describe('展開した図形に境界を渡す', () => {
  const P = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
  const blk = new CadBlock('B', new Point2D(0, 0), [new CadSolid(new Point2D(0, 0), new Point2D(10, 0), new Point2D(0, 10), new Point2D(10, 10), P)]);
  const ins = () => { const i = new CadInsert('B', new Point2D(100, 0), 2, 2, 0, P); i.clip = [new Point2D(0, 0), new Point2D(12.5, 0), new Point2D(12.5, 10), new Point2D(0, 10)]; return i; };
  test('挿入の置き方で境界を図面の座標に', () => {
    const out = DocumentPostProcessor.transformInsertEntities(ins(), blk, { B: blk }, 0);
    expect(out.length).toBe(1);
    expect(DocumentPostProcessor.clips.get(out[0])!.map(xy)).toEqual([[[100, 0], [125, 0], [125, 20], [100, 20]]]);
  });
  test('入れ子: 内側の境界も外側の置き方で。外側にも境界があれば足す', () => {
    const outer = new CadBlock('O', new Point2D(0, 0), [ins()]);
    const oi = new CadInsert('O', new Point2D(1000, 0), 1, 1, 90, P);
    oi.clip = [new Point2D(0, 0), new Point2D(200, 0), new Point2D(200, 5), new Point2D(0, 5)];
    const out = DocumentPostProcessor.transformInsertEntities(oi, outer, { B: blk, O: outer }, 0);
    const cl = DocumentPostProcessor.clips.get(out[0])!.map(xy);
    expect(cl.length).toBe(2);
    expect(cl[0]).toEqual([[1000, 100], [1000, 125], [980, 125], [980, 100]]);   // 90° 回して (1000, 0) へ
    expect(cl[1]).toEqual([[1000, 0], [1000, 200], [995, 200], [995, 0]]);
  });
  test('展開した図形を置き直す (ビューの傾き・ビューポート) ときも境界を一緒に', () => {
    const out = DocumentPostProcessor.transformInsertEntities(ins(), blk, { B: blk }, 0);
    const again = DocumentPostProcessor.transformInsertEntities(new CadInsert('*C', new Point2D(1, 1), 0.5, 0.5, 0, P), new CadBlock('*C', new Point2D(0, 0), out), {}, 0);
    expect(DocumentPostProcessor.clips.get(again[0])!.map(xy)).toEqual([[[51, 1], [63.5, 1], [63.5, 11], [51, 11]]]);
  });
});

const dirs = (process.env.QD_XCLIP_SAMPLES || '').split(',').filter(Boolean);
describe.skipIf(!dirs.length)('見本 (QD_XCLIP_SAMPLES): DWG と DXF で同じ境界', () => {
  const pairs: [string, string][] = [];
  for (const d of dirs) for (const n of fs.readdirSync(d)) {
    if (!/\.dwg$/i.test(n)) continue;
    const x = [n.replace(/\.dwg$/i, '.dxf'), n.replace(/\.dwg$/i, '_ascii.dxf')].map(m => path.join(d, m)).find(m => fs.existsSync(m) && /SPATIAL_FILTER/.test(fs.readFileSync(m, 'latin1')));
    if (x) pairs.push([path.join(d, n), x]);
  }
  const clips = async (f: string) => {
    const b = fs.readFileSync(f), ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    const d: any = /\.dwg$/i.test(f) ? await DwgReader.parse(ab, path.basename(f)) : await DxfReader.parse(ab, path.basename(f));
    const all = [...d.entities(), ...Object.values(d.blocks()).flatMap((x: any) => x.entities())];
    return all.filter((e: any) => e instanceof CadInsert && e.clip).map((e: any) => [String(e.properties().handle).toUpperCase(), xy(e.clip).map(p => p.map(v => +v.toFixed(4)))]).sort();
  };
  test.each(pairs)('%s', async (dwg, dxf) => {
    const a = await clips(dwg), b = await clips(dxf);
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
  });
});
