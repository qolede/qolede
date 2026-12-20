// 【追加 0.580】DWG の読み取りの決まり (ビットの並び) の試験と、DWG と同じ図面の DXF との答え合わせ。
// 決まりは ODA の仕様書と ezdwg (MIT) の CHANGELOG に書かれた失敗の型から。コードは写していない。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadHatch, CadPolyline, CadText, DwgReader, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { DwgKernel, DwgPos } from '../../src/cad-engine/dwg-kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { readHatchViaKernel } from './dwg-hatch-kernel';   // 【変更 0.10722】HATCH の読みは dwg_ent.rs
import { BaseDwgParser } from '../../src/cad-engine/dwg-base';

/** ビットを順に書く道具 */
class W {
  bits: number[] = [];
  b(v: number | boolean) { this.bits.push(v ? 1 : 0); return this; }
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bs(v: number) { this.n(0, 2); this.rc(v & 255); return this.rc((v >> 8) & 255); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  rd(v: number) { const u = new Uint8Array(new Float64Array([v]).buffer); for (const x of u) this.rc(x); return this; }
  bd(v: number) { this.n(0, 2); return this.rd(v); }
  p2(x: number, y: number) { return this.rd(x).rd(y); }
  p3(x: number, y: number, z: number) { return this.bd(x).bd(y).bd(z); }
  text(s: string) { this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); return this; }
  reader() {
    const u = new Uint8Array(Math.ceil(this.bits.length / 8) + 8);
    this.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); });
    return new DwgPos(u, 0, u.length * 8);
  }
}
const props = () => EntityProperties.of('1', '0', '#000', '', -1);

// 【変更 0.11001】色 (ENC) の読みは計算の部品 (rust/kernels の dwg_bits.rs の enc)。0.10962 までは DwgBitReader.readENC を直に試した。
// 部品は図形の共通の見出し (dwg_ent_head) で ENC を読むので、R2004 の見出しの色の所に書いて、色 (REC 15)・実 RGB (16)・色見本 (17)・
// 透過 (18) と、続く線種の尺度 (BD、REC 19) がずれないかを見る
/** R2004 の見出し (大きさ・自分のハンドル・拡張データは読み済み) の色の前まで: 代理図形なし・mode・反応 0・外部辞書なしの印 */
const headEnc = (enc: (w: W) => W, ltScale: number) => {
  const w = enc(new W().b(0).n(0, 2).bl(0).b(0)).bd(ltScale);
  const u = new Uint8Array(Math.ceil(w.bits.length / 8) + 16);
  w.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); });
  return new DwgKernel(u).head(0, u.length * 8, 18, 1 | 2, 1e6);
};
describe('色 (ENC)', () => {
  test('0x8000 は実 RGB の BL。続く値がずれない', () => {
    const R = headEnc(w => w.bs(0x8000 | 7).bl(0xC2123456 | 0), 2.5);
    expect(R[15]).toBe(7);
    expect(R[16]).toBe(0x123456);
    expect(R[19]).toBe(2.5);
  });
  test('0x4000 は色見本。色はハンドル部の DBCOLOR で、0x8000 が立っていても RGB の BL は無い (0.1223。0.970〜0.1222 は読んだ)', () => {
    const R = headEnc(w => w.bs(0x4000 | 0x8000 | 42), 1.5);
    expect(R[15]).toBe(42);
    expect(R[17]).toBe(1);
    expect(R[16]).toBeNaN();
    expect(R[19]).toBe(1.5);
  });
  test('0x2000 の透過は RGB の後', () => {
    const R = headEnc(w => w.bs(0x8000 | 0x2000 | 1).bl(0xC2FF0000 | 0).bl(0x02000050), 3.5);
    expect(R[16]).toBe(0xFF0000);
    expect(R[19]).toBe(3.5);
  });
});
// 【削除 0.11001】「readUnsignedByte はビットの位置がずれていても正しく、終わりを越えない」。DwgBitReader は本体から外した
// (バイトの読みは dwg_bits.rs。凍結した TypeScript とは dwg-kernel-9851.test.ts などで比べている)

describe('HATCH', () => {
  // 折れ線の境界 1 つ + 模様
  const body = (w: W, name: string | null, ver: number) => {
    if (ver >= 18) {
      w.bl(0).bl(0).bd(0).bd(0).bl(0).bd(0).bl(0);
      if (name !== null) w.text('');
    }
    w.bd(0).p3(0, 0, 1);
    if (name !== null) w.text(name);
    return w;
  };
  test('R2004 は模様の名前をデータから読む', () => {
    const w = body(new W(), 'ANSI31', 18).b(0).b(0).bl(1).bl(2).b(0).b(1).bl(3).p2(0, 0).p2(10, 0).p2(10, 10).bl(0).bs(0).bs(1).bd(0).bd(1).b(0).bs(1).bd(0.5).bd(0).bd(0).bd(-1).bd(2).bs(0);
    const h = readHatchViaKernel(w.reader(), null, 18);
    expect(h.patternName()).toBe('ANSI31');
    expect(h.boundaries()[0].length).toBe(3);
    expect(h.hatchType()).toBe(CadHatch.HatchType.PREDEFINED);
  });
  test('R2007 以降の名前は文字列のストリーム。データのビットを使わない', () => {
    const w = body(new W(), null, 21).b(1).b(0).bl(1).bl(2).b(0).b(1).bl(3).p2(1, 1).p2(2, 1).p2(2, 2).bl(0).bs(0).bs(1);
    const sr = new W(); for (const s of ['', 'SOLID']) { sr.bs(s.length); for (const c of s) { sr.rc(c.charCodeAt(0)); sr.rc(0); } }
    const h = readHatchViaKernel(w.reader(), sr.reader(), 21);
    expect(h.patternName()).toBe('SOLID');
    expect(h.boundaries()[0][2]).toEqual(new Point2D(2, 2));
  });
  // スプラインの辺 (制御点 4・次数 3) + 線の辺
  const splineThenLine = (tangents: boolean, fit: number) => {
    const w = body(new W(), null, 24).b(1).b(0).bl(1).bl(0).bl(2);
    w.rc(4).bl(3).b(0).b(0).bl(8).bl(4);
    for (const k of [0, 0, 0, 0, 1, 1, 1, 1]) w.bd(k);
    w.p2(0, 0).p2(1, 2).p2(2, 2).p2(3, 0);
    w.bl(fit);
    for (let i = 0; i < fit; i++) w.p2(i, i);
    if (tangents) w.p2(1, 0).p2(0, -1);
    w.rc(1).p2(3, 0).p2(0, 0);
    return w.bl(0).bs(0).bs(1);
  };
  const sr = () => { const s = new W(); s.bs(0); s.bs(0); return s.reader(); };
  test('R2010 以降: フィットポイント 0 個で接線が無くても、次の辺が崩れない', () => {
    const h = readHatchViaKernel(splineThenLine(false, 0).reader(), sr(), 24);
    const l = h.boundaries()[0];
    expect(l[0]).toEqual(new Point2D(0, 0));
    expect(l[l.length - 1]).toEqual(new Point2D(0, 0));
    expect(l.every(p => p.x >= -1e-9 && p.x <= 3 + 1e-9)).toBe(true);
  });
  test('R2010 以降: フィットポイントがあれば接線の組を読む', () => {
    const h = readHatchViaKernel(splineThenLine(true, 2).reader(), sr(), 24);
    const l = h.boundaries()[0];
    expect(l[l.length - 1]).toEqual(new Point2D(0, 0));
  });
});

// 【変更 0.11002】辺を点にする所は計算の部品 (cad_geom.rs)。0.11001 までは dwg-hatch.ts の arcEdgePoints などを直に試した。
// 部品は DXF の HATCH の境界の道を読みながら点にするので、辺を 1 つだけ持つ HATCH を DXF で書いて確かめる
const dxfHatch = async (edges: string[]) => {
  const t = ['0', 'SECTION', '2', 'ENTITIES', '0', 'HATCH', '8', '0', '100', 'AcDbHatch', '10', '0', '20', '0', '30', '0', '2', 'SOLID', '70', '1', '71', '0',
    '91', '1', ...edges, '97', '0', '75', '0', '76', '1', '98', '0', '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
  const doc: any = await DxfReader.parse(new TextEncoder().encode(t).buffer as ArrayBuffer, 'h.dxf');
  return (doc.entities().find((e: unknown) => e instanceof CadHatch) as CadHatch).boundaries()[0];
};
test('境界の辺: 円弧・膨らみ・スプライン', async () => {
  const arc = (ccw: number) => ['92', '1', '93', '1', '72', '2', '10', '0', '20', '0', '40', '1', '50', '0', '51', '90', '73', String(ccw)];
  const a = await dxfHatch(arc(1));
  expect(a[a.length - 1].y).toBeCloseTo(1);
  const c = await dxfHatch(arc(0));
  expect(c[c.length - 1].y).toBeCloseTo(-1);
  const b = await dxfHatch(['92', '2', '72', '1', '73', '0', '93', '2', '10', '0', '20', '0', '42', '1', '10', '2', '20', '0', '42', '0']);
  expect(Math.min(...b.map(p => p.y))).toBeCloseTo(-1, 1);   // 正の膨らみは進む向きの右側
  const s = await dxfHatch(['92', '1', '93', '1', '72', '4', '94', '1', '73', '0', '74', '0', '95', '4', '96', '2', '40', '0', '40', '0', '40', '1', '40', '1', '10', '0', '20', '0', '10', '4', '20', '2']);
  expect(s[s.length - 1]).toEqual(new Point2D(4, 2));
});

test('スプラインの辺の次数が制御点の数以上なら、境界の道をやめて前の読み (10・20) を使う (0.11001 までと同じ)', async () => {
  const { DxfReader: Ref } = await import('./ref/dxf-ts/dxf');
  const t = ['0', 'SECTION', '2', 'ENTITIES', '0', 'HATCH', '8', '0', '100', 'AcDbHatch', '10', '0', '20', '0', '30', '0', '2', 'SOLID', '70', '1', '71', '0',
    '91', '2', '92', '1', '93', '1', '72', '1', '10', '0', '20', '0', '11', '5', '21', '0',
    '92', '1', '93', '1', '72', '4', '94', '3', '73', '0', '74', '0', '95', '6', '96', '2', ...[0, 0, 0, 0, 1, 1].flatMap(k => ['40', String(k)]), '10', '0', '20', '0', '10', '4', '20', '2',
    '97', '0', '75', '0', '76', '1', '98', '0', '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
  const pick = async (R: any) => { const d: any = await R.parse(new TextEncoder().encode(t).buffer as ArrayBuffer, 'h.dxf'); return JSON.stringify(d.entities().filter((e: unknown) => e instanceof CadHatch || (e as any)?.constructor?.name === 'CadHatch').map((h: any) => h.boundaries())); };
  const now = await pick(DxfReader);
  expect(now).toBe(await pick(Ref));
  expect(now).toBe(JSON.stringify([[[{ x: 0, y: 0 }, { x: 5, y: 0 }], [{ x: 0, y: 0 }, { x: 4, y: 2 }]]]));   // 前の読みは 93 で輪を分ける
});

test('押し出しが (0,0,-1) の図形は X を反転する', () => {
  const pl = new CadPolyline([new CadPolyline.Vertex(new Point2D(1, 2), 0.5)], false, props());
  DwgHelpers.flipOcs(pl, [0, 0, -1]);
  expect(pl.vertices()[0].point.x).toBe(-1);
  expect(pl.vertices()[0].bulge).toBe(-0.5);
  const t = new CadText(new Point2D(1, 2), 1, 'a', 0, 1, '', 0, 0, null, props());
  DwgHelpers.flipOcs(t, [0, 0, 1]);
  expect(t.position().x).toBe(1);
});

test('R13〜R2000 の鎖: 同じ図形に戻っても止まる', () => {
  const p = new (class extends BaseDwgParser {})();
  p.objectMap = new Map([[1n, 0], [2n, 0]]);
  const seen: bigint[] = [];
  p.walkChain(1n, 99n, h => { seen.push(h); p._next = h === 1n ? 2n : 1n; });
  expect(seen).toEqual([1n, 2n]);
});

// ------- 手元の見本で答え合わせ (無ければ飛ばす) -------
const DIR = process.env.QD_CAD_SAMPLES || path.resolve(__dirname, '../../../電子成果品CADsample');
const rd = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const avail = (f: string) => { try { fs.readFileSync(path.join(DIR, f)); return true; } catch { return false; } };
const kinds = (doc: any) => {
  const k: Record<string, number> = {};
  for (const e of doc.entities()) k[e.constructor.name] = (k[e.constructor.name] || 0) + 1;
  return k;
};
describe('DWG と同じ図面の DXF が同じ数の図形になる', () => {
  for (const stem of ['line_R14', 'polyline2d_line_R14', 'polyline2d_line_2000', 'arc_2000', 'polyline2d_line_2004', 'polyline2d_line_2007', 'polyline2d_line_2010', 'polyline2d_line_2013', 'colorwh', 'tablet', 'pumping_station']) {
    test.skipIf(!avail(stem + '.dwg') || !avail(stem + '.dxf'))(stem, async () => {
      const a = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const b = await DxfReader.parse(rd(path.join(DIR, stem + '.dxf')), stem);
      expect(kinds(a)).toEqual(kinds(b));
    }, 60000);
  }
  test.skipIf(!avail('sample2500dwg.dwg'))('R14 の日本語の文字が読める', async () => {
    const a = await DwgReader.parse(rd(path.join(DIR, 'sample2500dwg.dwg')), 'x');
    expect(a.entities().some((e: any) => /^[\u4e00-\u9fff]{4}$/.test(e.txt || ''))).toBe(true);   // 【変更 0.1012】0.910 で地名を〇に替えてから、この見本では必ず落ちた。漢字 4 字の文字があるかを見る
  }, 60000);
  test.skipIf(!avail('tablet.dwg'))('線種の名前と破線が引ける', async () => {
    const a = await DwgReader.parse(rd(path.join(DIR, 'tablet.dwg')), 'x');
    expect(Object.keys(a.lineTypes()).length).toBeGreaterThan(0);
  }, 60000);
});

test('DXF: 宣言が違っても正しい UTF-8 は UTF-8 として読む (置換文字を含んでも。JWC の変換の結果)', async () => {
  const d = (cp: string, t: string) => new TextEncoder().encode(`0\nSECTION\n2\nHEADER\n9\n$DWGCODEPAGE\n3\n${cp}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n1\n${t}\n0\nENDSEC\n0\nEOF\n`).buffer;
  for (const cp of ['ANSI_1252', 'ANSI_932']) {
    const a: any = await DxfReader.parse(d(cp, '廊下'), 'x');
    expect(a.entities()[0].txt).toBe('廊下');
    const b: any = await DxfReader.parse(d(cp, '��廊'), 'x');
    expect(b.entities()[0].txt).toBe('��廊');
  }
});
