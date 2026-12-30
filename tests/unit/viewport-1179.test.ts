// 【追加 0.1179】ビューポートごとに凍結した画層 (DWG R2000 以降) と多角形のビューポートの切り抜き (DWG・DXF)・消したビューポート (DWG)。
// acad-ts (MIT) の DwgObjectReader の VIEWPORT の並び (ODA の仕様書 20.4.40 と同じ) と突き合わせた。
// DWG の見本は QD_VP_SAMPLES (acad-ts 3.10 の DwgWriter・DxfWriter で作った vp_AC10xx.dwg・vp_AC10xx_clip.dxf のフォルダー) を渡したときだけ試す
// (見本はリポジトリに入れない)。見本の中身: 画層 KABE の線・SUNPO の円。用紙に 3 つのビューポート
// (1 = SUNPO を凍結した四角、2 = 三角形の折れ線で切る、3 = 消してある)。DXF は acad-ts が書かない 340 (境界) と 69 (番号) を足したもの。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadCircle, CadPolyline, CadViewport, EntityProperties, CadColor, Point2D } from '../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const P = (h: string) => new EntityProperties(h, '0', CadColor.byIndex(7), '', -1);
const vp = (h?: string) => { const v = new CadViewport(2, new Point2D(0, 0), 10, 10, new Point2D(0, 0), 10); if (h) v.clipHandle = h; return v; };

describe('境界の図形を多角形にする (DocumentPostProcessor.viewportClips)', () => {
  test('閉じた折れ線・円、ハンドルは大文字小文字を問わない。見つからなければ四角のまま', () => {
    const tri = new CadPolyline([new CadPolyline.Vertex(new Point2D(0, 0), 0), new CadPolyline.Vertex(new Point2D(4, 0), 0), new CadPolyline.Vertex(new Point2D(2, 3), 0)], true, P('2c'));
    const cir = new CadCircle(new Point2D(5, 5), 2, P('2D'));
    const a = vp('2C'), b = vp('2D'), c = vp('99'), d = vp();
    DocumentPostProcessor.viewportClips([a, b, c, d], [tri, cir]);
    expect(a.clip!.map(q => [q.x, q.y])).toEqual([[0, 0], [4, 0], [2, 3]]);
    expect(b.clip!.length).toBe(72);
    expect(Math.hypot(b.clip![18].x - 5, b.clip![18].y - 5)).toBeCloseTo(2);
    expect(c.clip).toBeUndefined();
    expect(d.clip).toBeUndefined();
  });
  test('ふくらみのある折れ線は円弧を点に分ける', () => {
    const half = new CadPolyline([new CadPolyline.Vertex(new Point2D(0, 0), 1), new CadPolyline.Vertex(new Point2D(4, 0), 0)], true, P('A'));
    const v = vp('A');
    DocumentPostProcessor.viewportClips([v], [half]);
    expect(v.clip!.length).toBeGreaterThan(10);
  });
});

describe('切り抜きの道 (CadRenderer.clipViewport)', () => {
  const rec = () => { const ops: string[] = []; return { ops, ctx: { beginPath: () => ops.push('b'), moveTo: () => ops.push('m'), lineTo: () => ops.push('l'), closePath: () => ops.push('z'), rect: () => ops.push('r'), clip: () => ops.push('c') } }; };
  const r = { toScreen: (x: number, y: number) => [x, -y] };
  test('多角形があれば多角形、無ければ四角', () => {
    const a = rec();
    CadRenderer.clipViewport(a.ctx, r, { rect: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, poly: [new Point2D(0, 0), new Point2D(1, 0), new Point2D(0, 1)] });
    expect(a.ops.join('')).toBe('bmllzc');
    const b = rec();
    CadRenderer.clipViewport(b.ctx, r, { rect: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, poly: null });
    expect(b.ops.join('')).toBe('brc');
  });
});

const dir = process.env.QD_VP_SAMPLES || '';
const has = !!dir && fs.existsSync(dir);
const ab = (f: string) => { const b = fs.readFileSync(path.join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const vps = (doc: any): CadViewport[] => doc.paperLayouts().flatMap((l: any) => l.viewports());
describe.skipIf(!has)('acad-ts で作った見本', () => {
  for (const ver of ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032']) {
    test(ver + ' の DWG: 凍結した画層・三角形の切り抜き・消したビューポート', async () => {
      const doc: any = await DwgReader.parse(ab(`vp_${ver}.dwg`), 'v.dwg');
      const v = vps(doc).sort((a, b) => a.paperCenter().x - b.paperCenter().x);
      expect(v.length).toBe(2);   // 3 つ目 (消してある) は出さない
      expect(v[0].frozen).toEqual(['SUNPO']);
      expect(v[0].clip).toBeUndefined();
      expect(v[1].frozen).toBeUndefined();
      expect(v[1].clip!.map(q => [q.x, q.y])).toEqual([[150, 10], [230, 10], [190, 90]]);
    });
    test(ver + ' の DXF (340 を足したもの): 三角形の切り抜き', async () => {
      const doc: any = await DxfReader.parse(ab(`vp_${ver}_clip.dxf`), 'v.dxf');
      const v = vps(doc).sort((a, b) => a.paperCenter().x - b.paperCenter().x);
      expect(v[0].frozen).toEqual(['SUNPO']);
      expect(v[1].clip!.map(q => [q.x, q.y])).toEqual([[150, 10], [230, 10], [190, 90]]);
    });
  }
});
