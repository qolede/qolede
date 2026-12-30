// 【追加 0.952】2 回目のコード全体のレビュー (0.951 が対象) の直しを確かめる。番号は採否一覧と同じ。
import { describe, expect, test } from 'vitest';
import { ParseWarn, ShpReader, CadText, DxfReader } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { readRtf } from '../../src/office-core/word/rtf';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { Point2D } from '../../src/cad-engine/common/model';

const enc = (s: string) => new TextEncoder().encode(s);
const urls = () => { const u: any = []; u.closed = false; return u; };

// 線の記録 1 つの .shp。部分の始まり (starts) と点の数 n を好きに書く
function shpWithParts(starts: number[], n: number): ArrayBuffer {
  const np = starts.length;
  const content = 44 + 4 * np + 16 * n;
  const total = 100 + 8 + content;
  const b = new DataView(new ArrayBuffer(total));
  b.setInt32(0, 9994, false); b.setInt32(24, total / 2, false); b.setInt32(28, 1000, true); b.setInt32(32, 3, true);
  b.setInt32(100, 1, false); b.setInt32(104, content / 2, false);
  const c = 108;
  b.setInt32(c, 3, true); b.setInt32(c + 36, np, true); b.setInt32(c + 40, n, true);
  starts.forEach((s, k) => b.setInt32(c + 44 + 4 * k, s, true));
  for (let q = 0; q < n; q++) { b.setFloat64(c + 44 + 4 * np + 16 * q, q, true); b.setFloat64(c + 44 + 4 * np + 16 * q + 8, q % 7, true); }
  return b.buffer;
}

describe('ERR-01 Shapefile: 部分の始まりが前へ戻る記録で、点の数が膨らまない', () => {
  test('始まりが 0・n・0・n … の 200 部分でも、点は n 個だけ', () => {
    ParseWarn.reset();
    const starts = Array.from({ length: 200 }, (_, k) => (k % 2 ? 200 : 0));
    const doc: any = ShpReader.parse(shpWithParts(starts, 200), 'a.shp');
    expect(doc._shp.points).toBe(200);   // 0.951 までは 100 × 200 = 20,000
  });
  test('ふつうの並び (0・3) は今までどおり 2 本', () => {
    const doc: any = ShpReader.parse(shpWithParts([0, 3], 6), 'b.shp');
    expect(doc._shp.parts).toBe(2);
    expect(doc._shp.points).toBe(6);
  });
});

describe('ERR-02 RTF: 図形のグループの深い入れ子でスタックが溢れない', () => {
  test('5,000 段の \\shpgrp でも本文は出る', () => {
    const s = '{\\rtf1\\ansi ' + '{\\shpgrp '.repeat(5000) + '{\\shp }' + '}'.repeat(5000) + ' x\\par}';
    const r: any = readRtf(enc(s), urls());   // 0.951 までは RangeError (Maximum call stack size exceeded)
    expect(JSON.stringify(r.items || r)).toContain('x');
  });
});

describe('C-01 DXF: 線種の尺度 ($LTSCALE・48)', () => {
  const dxf = (lts: string | null, e48: string | null) => enc([
    '0', 'SECTION', '2', 'HEADER', ...(lts ? ['9', '$LTSCALE', '40', lts] : []), '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LTYPE', '0', 'LTYPE', '2', 'CENTER', '49', '31.75', '49', '-6.35', '0', 'ENDTAB', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '6', 'CENTER', ...(e48 ? ['48', e48] : []), '10', '0', '20', '0', '11', '100', '21', '0', '0', 'ENDSEC', '0', 'EOF', ''].join('\n')).buffer;
  test('$LTSCALE を線種の長さに掛ける', async () => {
    const a: any = await DxfReader.parse(dxf(null, null), 'a.dxf');
    const b: any = await DxfReader.parse(dxf('500', null), 'b.dxf');
    expect(a.lineTypes().CENTER[0]).toBeCloseTo(31.75);
    expect(b.lineTypes().CENTER[0]).toBeCloseTo(31.75 * 500);
  });
  test('図形の 48 は ltScale に持つ', async () => {
    const d: any = await DxfReader.parse(dxf(null, '2.5'), 'c.dxf');
    expect(d.entities()[0].properties().ltScale).toBe(2.5);
  });
});

describe('C-02 押し出しが負の文字は、上下ではなく左右の鏡像', () => {
  test('flipText は 180 - 角度に、上下の鏡像の印を足す (2 つで左右の鏡像)', () => {
    const t: any = new CadText(new Point2D(5, 0), 2.5, 'A', 0, 1, '', 0, 0, new Point2D(5, 0), false, undefined as any);
    DwgHelpers.flipOcs(t, [0, 0, -1]);   // 【変更 0.11481】flipText は部品 (cad_ocs) に移した
    expect(t.rot).toBe(180);
    expect(t.mirror).toBe(4);
    expect(t.pos.x).toBe(-5);
    const u: any = new CadText(new Point2D(0, 0), 2.5, 'A', 30, 1, '', 0, 0, new Point2D(0, 0), false, undefined as any);
    u.mirror = 4;
    DwgHelpers.flipOcs(u, [0, 0, -1]);
    expect(u.mirror).toBeUndefined();
  });
});

describe('C-05 Excel の工学表記 (##0.0E+0) の繰り上がり', () => {
  test('999960 は 1.0E+6、999.96 は 1.0E+3', () => {
    expect(NumFmt.format(999960, '##0.0E+0').text).toBe('1.0E+6');
    expect(NumFmt.format(999.96, '##0.0E+0').text).toBe('1.0E+3');
    expect(NumFmt.format(12345, '##0.0E+0').text).toBe('12.3E+3');
    expect(NumFmt.format(99.96, '0.0E+0').text).toBe('1.0E+2');
  });
});
