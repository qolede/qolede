// 【追加 0.968】7 回目のコード全体レビュー (0.967 = 279fa27 が対象) の直しを確かめる。指摘と採否は共有フォルダーの review-0968/。
// 今回は、参照の実装 (DXF の読み書きの部品・表計算ソフト・座標変換の部品など) が出す答えと突き合わせて、食い違いを探した。
//   C-1 通過点 (フィットポイント) だけのスプラインを、通過点を直線でつながず、通過点を通る 3 次の曲線にする (DWG の「通過点」のスプライン・制御点の無い DXF)
//   C-2 R2007 以降のバイナリ DXF の文字は UTF-8 ($DWGCODEPAGE ではない)
//   F-1 表示形式: 有効数字 15 桁より後ろは 0 (Excel と同じ)
//   F-2 表示形式: 0 ?/? は整数部が 0 でも「0」を出す
// 参照の値は、DXF の参照の部品 (ezdxf 1.4.5 の fit_points_to_cad_cv。CAD と同じ作り方とされるもの) が出した制御点を書き写した。
import { describe, expect, test } from 'vitest';
import { SplineEvaluator as OldSpline } from './ref/cad-11944/transform';   // 【変更 0.11944】1 点ずつの式は凍結した控えのもの
import { CadSpline, DxfReader, Point2D, SplineEvaluator } from '../../src/cad-engine/index';
import { NumFmt } from '../../src/office-core/common/numfmt';

const FIT = [[0, 0], [2, 5], [5, -1], [8, 4], [10, 0]].map(([x, y]) => new Point2D(x, y));
// 接線なし (両端の 2 階微分 0) の参照の制御点とノット
const REF_NATURAL = [[0, 0], [0.644478944, 2.737474329], [2.091773834, 8.884971697], [4.734435711, -6.015247376], [7.888224265, 7.073345609], [9.360811835, 2.140946468], [10, 0]];
const REF_KNOTS = [0, 0, 0, 0, 0.240447179027, 0.539967949453, 0.800319486382, 1, 1, 1, 1];
// 両端の接線 (1, 1)・(1, -2) を与えたときの参照の制御点
const REF_TAN = [[0, 0], [1.269295518, 1.269295518], [1.726650763, 9.787580276], [4.821719681, -6.406753602], [7.886175276, 7.609672165], [9.333333333, 1.333333333], [10, 0]];

const near = (got: Point2D[], want: number[][]) => {
  expect(got.length).toBe(want.length);
  got.forEach((p, i) => { expect(p.x).toBeCloseTo(want[i][0], 6); expect(p.y).toBeCloseTo(want[i][1], 6); });
};
const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const dxf = (ents: string[]) => ascii(['0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF', ''].join('\n'));
/** 曲線 (点の列) から点 p までの最短の距離 */
const distTo = (pts: Point2D[], p: Point2D) => {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y));
  }
  return best;
};

describe('C-1 通過点だけのスプライン', () => {
  test('接線が無いとき: CAD と同じ作り方 (自然な端) の制御点・ノットになる', () => {
    const r = SplineEvaluator.fromFitPoints(FIT, null, null, false)!;
    expect(r.knots.length).toBe(REF_KNOTS.length);
    r.knots.forEach((k, i) => expect(k).toBeCloseTo(REF_KNOTS[i], 9));
    near(r.ctrl, REF_NATURAL);
  });
  test('両端の接線があるとき: 向き × 弦の長さの合計を微分とする', () => {
    near(SplineEvaluator.fromFitPoints(FIT, new Point2D(1, 1), new Point2D(1, -2), false)!.ctrl, REF_TAN);
    // 長さ 0 の接線 (DWG の「接線なし」) は無いものとして扱う
    near(SplineEvaluator.fromFitPoints(FIT, new Point2D(0, 0), new Point2D(0, 0), false)!.ctrl, REF_NATURAL);
  });
  test('DXF: 制御点の無い SPLINE は通過点を通るなめらかな曲線になる (0.967 までは通過点を直線でつないだ)', async () => {
    const fitCodes = FIT.flatMap(p => ['11', String(p.x), '21', String(p.y), '31', '0']);
    const doc = await DxfReader.parse(dxf(['0', 'SPLINE', '8', '0', '70', '8', '71', '3', '74', String(FIT.length), ...fitCodes]), 'a.dxf');
    const sp = doc.entities()[0] as CadSpline;
    expect(sp).toBeInstanceOf(CadSpline);
    expect(sp.controlPoints().length).toBe(FIT.length + 2);
    const pts = SplineEvaluator.evaluate(sp);
    for (const q of FIT) expect(distTo(pts, q)).toBeLessThan(0.02);   // 通過点の近くを通る (折れ線にした分の差だけ)
    // 通過点の媒介変数 (ノットの中の値) での曲線の点は、通過点そのもの
    [0, ...REF_KNOTS.slice(4, 7), 1 - 1e-12].forEach((t, i) => {
      const q = OldSpline.deBoor(3, sp.knots(), sp.controlPoints(), t);
      expect(q.x).toBeCloseTo(FIT[i].x, 6); expect(q.y).toBeCloseTo(FIT[i].y, 6);
    });
    // 通過点の間の直線の中点からは離れる (直線でつないでいない)。(0,0)-(2,5) の中点 (1, 2.5) と曲線の距離
    expect(distTo(pts, new Point2D(1, 2.5))).toBeGreaterThan(0.1);
    // 参照の曲線 (上の制御点) とも合う: 参照の曲線の上の点から、こちらの曲線までの距離
    const ref = SplineEvaluator.evaluate(new CadSpline(3, 0, REF_KNOTS, REF_NATURAL.map(([x, y]) => new Point2D(x, y)), [], sp.properties()));
    near(sp.controlPoints(), REF_NATURAL);
    for (let i = 0; i < ref.length; i += 7) expect(distTo(pts, ref[i])).toBeLessThan(0.02);   // 折れ線にした分の差だけ
  });
  test('DXF: 12・22 と 13・23 の接線を使う', async () => {
    const fitCodes = FIT.flatMap(p => ['11', String(p.x), '21', String(p.y), '31', '0']);
    const doc = await DxfReader.parse(dxf(['0', 'SPLINE', '8', '0', '70', '8', '71', '3', '74', String(FIT.length), '12', '1', '22', '1', '32', '0', '13', '1', '23', '-2', '33', '0', ...fitCodes]), 'a.dxf');
    near((doc.entities()[0] as CadSpline).controlPoints(), REF_TAN);
  });
  test('制御点があるスプラインは今までどおり (通過点は使わない)', async () => {
    const doc = await DxfReader.parse(dxf(['0', 'SPLINE', '8', '0', '70', '8', '71', '1', '72', '4', '73', '2', '74', '2',
      '40', '0', '40', '0', '40', '1', '40', '1', '10', '0', '20', '0', '10', '4', '20', '4', '11', '0', '21', '0', '11', '9', '21', '9']), 'a.dxf');
    const sp = doc.entities()[0] as CadSpline;
    expect(sp.controlPoints().map(p => [p.x, p.y])).toEqual([[0, 0], [4, 4]]);
  });
  test('2 点・同じ点の続き・閉じたもの・作れないもの', () => {
    const two = SplineEvaluator.fromFitPoints([new Point2D(0, 0), new Point2D(3, 0)], null, null, false)!;
    expect(two.ctrl.map(p => [p.x, p.y])).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]]);
    const dup = SplineEvaluator.fromFitPoints([FIT[0], FIT[0], ...FIT.slice(1)], null, null, false)!;
    near(dup.ctrl, REF_NATURAL);
    const closed = SplineEvaluator.fromFitPoints([new Point2D(0, 0), new Point2D(4, 0), new Point2D(4, 4), new Point2D(0, 4)], null, null, true)!;
    const cp = closed.ctrl;
    expect([cp[0].x, cp[0].y]).toEqual([cp[cp.length - 1].x, cp[cp.length - 1].y]);   // 頭に戻る
    // 閉じた所で折れない: 頭の接線と尻の接線が同じ向き
    const d0 = Math.atan2(cp[1].y - cp[0].y, cp[1].x - cp[0].x), d1 = Math.atan2(cp[cp.length - 1].y - cp[cp.length - 2].y, cp[cp.length - 1].x - cp[cp.length - 2].x);
    expect(Math.abs(d0 - d1)).toBeLessThan(1e-9);
    expect(SplineEvaluator.fromFitPoints([FIT[0]], null, null, false)).toBeNull();
    expect(SplineEvaluator.fromFitPoints([FIT[0], FIT[0]], null, null, false)).toBeNull();
    expect(SplineEvaluator.fromFitPoints([new Point2D(NaN, 0), new Point2D(1, 1)], null, null, false)).toBeNull();
  });
});

describe('C-2 R2007 以降のバイナリ DXF の文字', () => {
  // バイナリ DXF を組み立てる (群コードは 2 バイト、文字は NUL で終わる、実数は 8 バイト)
  class Bin {
    parts: number[] = Array.from('AutoCAD Binary DXF\r\n\x1a\0', c => c.charCodeAt(0));
    code(c: number) { this.parts.push(c & 255, c >> 8); return this; }
    raw(c: number, b: Uint8Array) { this.code(c); this.parts.push(...b, 0); return this; }
    str(c: number, s: string) { return this.raw(c, new TextEncoder().encode(s)); }
    dbl(c: number, v: number) { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, v, true); this.code(c); for (let i = 0; i < 8; i++) this.parts.push(d.getUint8(i)); return this; }
    buf() { return Uint8Array.from(this.parts).buffer; }
  }
  const build = (ver: string, text: Uint8Array) => new Bin().str(0, 'SECTION').str(2, 'HEADER').str(9, '$ACADVER').str(1, ver)
    .str(9, '$DWGCODEPAGE').str(3, 'ANSI_932').str(0, 'ENDSEC')
    .str(0, 'SECTION').str(2, 'ENTITIES').str(0, 'TEXT').str(8, '0').dbl(10, 0).dbl(20, 0).dbl(40, 2.5).raw(1, text).str(0, 'ENDSEC').str(0, 'EOF').buf();
  const JA = '日本語の注記';
  test('AC1032 (R2018) は UTF-8 で読む (0.967 までは ANSI_932 として読み化けた)', async () => {
    const doc = await DxfReader.parse(build('AC1032', new TextEncoder().encode(JA)), 'a.dxf');
    expect((doc.entities()[0] as unknown as { txt: string }).txt).toBe(JA);
  });
  test('AC1015 (R2000) は今までどおり $DWGCODEPAGE (Shift_JIS) で読む', async () => {
    // 「日本語の注記」の Shift_JIS
    const sj = Uint8Array.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x82, 0xcc, 0x92, 0x8d, 0x8b, 0x4c]);
    const doc = await DxfReader.parse(build('AC1015', sj), 'a.dxf');
    expect((doc.entities()[0] as unknown as { txt: string }).txt).toBe(JA);
  });
});

describe('F-1 有効数字 15 桁', () => {
  const f = (v: number, code: string) => NumFmt.format(v, code).text;
  test('16 桁以上の整数は 15 桁の後ろを 0 にする (Excel と同じ)', () => {
    expect(f(12345678901234568, '0')).toBe('12345678901234600');
    expect(f(12345678901234568, '#,##0')).toBe('12,345,678,901,234,600');
    expect(f(1e21, '0%')).toBe('100000000000000000000000%');
  });
  test('小数の桁が多い書式で、2 進の端数を出さない', () => {
    expect(f(1234.5678, '0.00000000000000000000')).toBe('1234.56780000000000000000');
    expect(f(0.1 + 0.2, '0.000000000000000000')).toBe('0.300000000000000000');
    expect(f(0.001234, '0.00000000000000000000')).toBe('0.00123400000000000000');
  });
  test('今までどおりのもの (丸め・桁区切り・小さな数)', () => {
    expect(f(1.005, '0.00')).toBe('1.01');
    expect(f(2.675, '0.00')).toBe('2.68');
    expect(f(1234567.891, '#,##0.00')).toBe('1,234,567.89');
    expect(f(0, '0.00')).toBe('0.00');
    expect(f(-0.5, '0')).toBe('-1');
    expect(f(1e-10, '0.00')).toBe('0.00');
    expect(f(123456789012345, '0')).toBe('123456789012345');
    expect(f(999999999999999.9, '0')).toBe('1000000000000000');
  });
});

describe('F-2 0 ?/? の整数部', () => {
  const f = (v: number, code: string) => NumFmt.format(v, code).text;
  test('0 の置き場なら 0 を出し、# なら出さない', () => {
    expect(f(0.5, '0 ?/?')).toBe('0 1/2');
    expect(f(-0.5, '0 ?/?')).toBe('-0 1/2');
    expect(f(0.5, '# ?/?')).toBe(' 1/2');   // 【変更 0.1391】整数部の後ろの空白を残す (Excel 16 と同じ)
    expect(f(1.5, '0 ?/?')).toBe('1 1/2');
    expect(f(0, '0 ?/?')).toBe('0    ');
  });
});
