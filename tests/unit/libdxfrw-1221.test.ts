// 【追加 0.1221】libdxfrw (GPL-2.0 以降) との突き合わせで見つけた所の試験 (0.1221〜0.1225)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadCircle, CadHatch, CadLine, CadMtext, CadPolyline, CadText, CadWipeout, DwgReader, DxfReader } from '../../src/cad-engine/index';
import { DwgDecompressor } from '../../src/cad-engine/dwg-bits';
import { DwgKernel } from '../../src/cad-engine/dwg-kernel';   // 【変更 0.11824】DwgBitReader は本体から外した

const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const file = (ents: string[], blocks: string[] = []) =>
  ascii([...(blocks.length ? sec('BLOCKS', blocks) : []), ...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n'));
const parse = (ents: string[], blocks: string[] = []) => DxfReader.parse(file(ents, blocks), 'a.dxf');

// R2018 の複数行の属性 (ezdxf 1.4 の書き出しと同じ並び。1 は 1 行目だけ、101 の後に MTEXT)
const mlAttrib = (kind: 'ATTRIB' | 'ATTDEF', flags = 0) => [
  '0', kind, '5', '35', '100', 'AcDbEntity', '8', 'L1', '62', '3', '100', 'AcDbText', '10', '5', '20', '6', '30', '0', '40', '2.5', '1', 'L1', '7', 'STANDARD',
  '100', kind === 'ATTRIB' ? 'AcDbAttribute' : 'AcDbAttributeDefinition', ...(kind === 'ATTDEF' ? ['3', 'PROMPT'] : []), '2', 'TAG', '70', String(flags), '74', '3', '71', '2', '72', '0',
  '11', '0', '21', '0', '31', '0', '101', 'Embedded Object', '10', '5', '20', '6', '30', '0', '40', '2.5', '41', '0', '46', '0', '71', '1', '72', '5',
  '1', 'L1\\PL2\\PL3'];

describe('0.1221 DXF の複数行の属性 (R2018)', () => {
  test('ATTRIB は埋め込みの MTEXT で 3 行に出る (0.1220 までは 1 行目だけ)', async () => {
    const e = (await parse(mlAttrib('ATTRIB'))).entities();
    const m = e.find(x => x instanceof CadMtext) as CadMtext;
    expect(m).toBeTruthy();
    expect(m.plainText().split('\n')).toEqual(['L1', 'L2', 'L3']);
    expect([m.pos.x, m.pos.y, m.h]).toEqual([5, 6, 2.5]);
    expect(m.properties().layerName).toBe('L1');
    expect(e.some(x => x instanceof CadText)).toBe(false);
  });
  test('隠す属性 (70 の 1) は今までどおり出さない', async () => {
    const e = (await parse(mlAttrib('ATTRIB', 1))).entities();
    expect(e.length).toBe(0);
  });
  test('1 行の属性 (101 が無い) は今までどおり TEXT で出る', async () => {
    const e = (await parse(['0', 'ATTRIB', '8', '0', '10', '1', '20', '2', '40', '2', '1', 'ONE', '100', 'AcDbAttribute', '2', 'T', '70', '0'])).entities();
    const t = e.find(x => x instanceof CadText) as CadText;
    expect(t.txt).toBe('ONE');
  });
  test('ブロックの中の定数の複数行の ATTDEF は既定値を 3 行で出す', async () => {
    const blk = ['0', 'BLOCK', '8', '0', '2', 'B', '70', '0', '10', '0', '20', '0', ...mlAttrib('ATTDEF', 2), '0', 'ENDBLK'];
    const doc: any = await parse(['0', 'INSERT', '8', '0', '2', 'B', '10', '0', '20', '0'], blk);
    const b = doc.blocks();
    const be: any[] = b['B'].entitiesArr;
    const m = be.find(x => x instanceof CadMtext) as CadMtext;
    expect(m.plainText().split('\n')).toEqual(['L1', 'L2', 'L3']);
  });
  test('ブロックの外の ATTDEF は今までどおり名札 (2) を出す', async () => {
    const e = (await parse(mlAttrib('ATTDEF'))).entities();
    const t = e.find(x => x instanceof CadText) as CadText;
    expect(t.txt).toBe('TAG');
  });
});

// ACadSharp (MIT) の見本の置き場 (リポジトリに入れない。QD_ACADSHARP_SAMPLES、既定は 1 つ上の samples\\acadsharp)
const DIR = process.env.QD_ACADSHARP_SAMPLES || path.resolve(__dirname, '../../../samples/acadsharp');
// MTEXT の背景の印 (90) を変えて読む
const mtextBg = (flags: number, extra: string[] = []) => ['0', 'MTEXT', '8', '0', '10', '10', '20', '20', '40', '2', '41', '20', '71', '1', '1', 'AB',
  '90', String(flags), '63', '1', '45', '1.5', ...extra];
describe('0.1222 MTEXT の背景 (DXF の直しと DWG)', () => {
  test('90 の 1 は 63 の色で塗る (0.971 から変わらない)', async () => {
    const e = (await parse(mtextBg(1))).entities();
    const h = e.find(x => x instanceof CadHatch) as CadHatch;
    expect(h).toBeTruthy();
    expect(h.properties().color.aciIndex).toBe(1);
    expect(e.some(x => x instanceof CadWipeout)).toBe(false);
  });
  test('90 の 3 (図面の背景の色) は背景の色で隠す (0.1221 までは 63 の色で塗った)', async () => {
    const e = (await parse(mtextBg(3))).entities();
    expect(e.some(x => x instanceof CadWipeout)).toBe(true);
    expect(e.some(x => x instanceof CadHatch)).toBe(false);
  });
  test('90 の 16 (R2018 の文字の枠) は枠を引く。枠の大きさは文字の範囲 (倍率 1)', async () => {
    const e = (await parse(mtextBg(16))).entities();
    const f = e.find(x => x instanceof CadPolyline) as CadPolyline;
    expect(f).toBeTruthy();
    const xs = f.verticesArr.map((v: any) => v.point.x), ys = f.verticesArr.map((v: any) => v.point.y);
    expect([Math.min(...xs), Math.max(...xs), Math.max(...ys)]).toEqual([10, 30, 20]);
    expect(e.some(x => x instanceof CadHatch || x instanceof CadWipeout)).toBe(false);
  });
  test('90 が 0 なら背景なし', async () => {
    const e = (await parse(mtextBg(0))).entities();
    expect(e.length).toBe(1);
  });
  // ACadSharp (MIT) の見本 (リポジトリに入れない。QD_ACADSHARP_SAMPLES、既定は 1 つ上の samples\acadsharp)。DXF と DWG で背景の数と色が同じ
  const hatchesIn = (doc: any) => {
    const out: CadHatch[] = [];
    for (const b of Object.values(doc.blocks()) as any[]) for (const e of b.entitiesArr) if (e instanceof CadHatch && e.pattern === 'SOLID') out.push(e);
    return out.map(h => h.properties().color.toHex()).sort();
  };
  for (const v of ['AC1018', 'AC1024', 'AC1032']) {
    const fw = path.join(DIR, `sample_${v}.dwg`), fx = path.join(DIR, 'sample_AC1032_ascii.dxf');
    test.skipIf(!fs.existsSync(fw) || !fs.existsSync(fx))(`sample_${v}.dwg の MTEXT の背景が DXF と同じに出る`, async () => {
      const rd = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
      const dw = await DwgReader.parse(rd(fw), path.basename(fw));
      const dx = await DxfReader.parse(rd(fx), 'sample_AC1032_ascii.dxf');
      const a = hatchesIn(dw), b = hatchesIn(dx);
      expect(a.length).toBeGreaterThanOrEqual(2);
      expect(a).toEqual(b);
    });
  }
});

// ビット列を組み立てる (dwg-0580.test.ts と同じ)
class W {
  bits: number[] = [];
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bs(v: number) { this.n(0, 2); this.rc(v & 255); return this.rc((v >> 8) & 255); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  bd(v: number) { this.n(0, 2); const u = new Uint8Array(new Float64Array([v]).buffer); for (const x of u) this.rc(x); return this; }
  text(s: string) { this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); return this; }
}
const rdFile = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

describe('0.1223 LibreCAD が書いた DWG・色見本の色', () => {
  // 【変更 0.11824】ENC の読みは計算の部品 (dwg_bits.rs の enc)。部品は図形の共通の見出し (dwg_ent_head) で ENC を読むので、R2004 の
  // 見出しの色の所に書き、色 (REC 15)・実 RGB (16)・色見本 (17) と続く線種の尺度 (BD、REC 19) を見る。0.11823 までは DwgBitReader.readENC を直に試した
  const headEnc = (enc: (w: W) => W, lt: number) => {
    const w = enc(new W().n(0, 1).n(0, 2).bl(0).n(0, 1)).bd(lt);
    for (let i = 0; i < 16; i++) w.rc(0);
    const u = new Uint8Array(Math.ceil(w.bits.length / 8));
    w.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); });
    return new DwgKernel(u).head(0, u.length * 8, 18, 1 | 2, 1e6);
  };
  test('ENC の 0x4000 (色見本) は 0x8000 が立っていても RGB の BL を読まない (LibreDWG・ACadSharp・libdxfrw と同じ)', () => {
    const R = headEnc(w => w.bs(0x4000 | 0x8000 | 0x2000 | 5).bl(0x03000080), 4.25);
    expect(R[15]).toBe(5);
    expect(R[17]).toBe(1);
    expect(R[16]).toBeNaN();
    expect(R[19]).toBe(4.25);
  });
  test('ENC の 0x4100・0x4200 は色の名前・色見本の名前 (TV) が透過の後に続く', () => {
    const R = headEnc(w => w.bs(0x4000 | 0x8000 | 0x0300 | 0x2000).bl(0x03000080).text('RED').text('BOOK'), 1.5);
    expect(R[19]).toBe(1.5);
  });
  test('0x8000 だけなら今までどおり RGB を読む', () => {
    const R = headEnc(w => w.bs(0x8000 | 7).bl(0xC2123456 | 0), 2.5);
    expect(R[15]).toBe(7);
    expect(R[16]).toBe(0x123456);
    expect(R[19]).toBe(2.5);
  });
  test('圧縮データが命令の区切りで終われば、終わりの印 (0x11) が無くても展開する', () => {
    expect([...DwgDecompressor.decompress(new Uint8Array([0x01, 10, 20, 30, 40]), 4)]).toEqual([10, 20, 30, 40]);
    expect([...DwgDecompressor.decompress(new Uint8Array([0x01, 10, 20, 30, 40, 0x11, 0, 0]), 4)]).toEqual([10, 20, 30, 40]);
  });
  test('命令の途中で終わる圧縮データは今までどおり誤り', () => {
    expect(() => DwgDecompressor.decompress(new Uint8Array([0x01, 10, 20, 30, 40, 0x10]), 8)).toThrow();
  });
  // LibreCAD の試験の見本 (GPL-2.0 以降、リポジトリに入れない。QD_LIBRECAD_SAMPLES、既定は 1 つ上の samples\librecad)
  const LC = process.env.QD_LIBRECAD_SAMPLES || path.resolve(__dirname, '../../../samples/librecad');
  for (const f of ['ordinary_enc_AC1015.dwg', 'ordinary_enc_AC1018.dwg', 'ordinary_enc_AC1021.dwg', 'ordinary_enc_AC1027.dwg', 'ordinary_enc_ac1027_ansi932.dwg']) {
    const fp = path.join(LC, f);
    test.skipIf(!fs.existsSync(fp))(`${f} の線 3 本が出る (0.1222 までは 0 本か開けなかった)`, async () => {
      const doc = await DwgReader.parse(rdFile(fp), f);
      const ls = doc.entities().filter(e => e instanceof CadLine) as CadLine[];
      expect(ls.map(l => [l.startPt.x, l.startPt.y, l.endPt.x, l.endPt.y])).toEqual([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]]);
    });
  }
  // ACadSharp (MIT) の見本: R2004・R2007 では色見本の色の円が落ちて、ほかの版より円が 1 つ少なかった
  for (const v of ['AC1018', 'AC1021', 'AC1024']) {
    const fp = path.join(DIR, `sample_${v}.dwg`);
    test.skipIf(!fs.existsSync(fp))(`sample_${v}.dwg の円がほかの版と同じ 8 つ`, async () => {
      const doc = await DwgReader.parse(rdFile(fp), path.basename(fp));
      // 0.1212 から点の表示 ($PDMODE) の小さな円 (半径 0.05) も出るので、それを除いて数える
      const cs = doc.entities().filter(e => e instanceof CadCircle && (e as CadCircle).r > 0.1) as CadCircle[];
      expect(cs.length).toBe(8);
      // 色見本の色 (RAL CLASSIC$RAL 1006、DXF の 420 = 14848000) は DBCOLOR の RGB で描く
      const book = cs.find(c => Math.abs(c.centerPt.x - 30.20357222512345) < 1e-9)!;
      expect(book.properties().color.toHex()).toBe('#e29000');
    });
  }
});

describe('0.1224 DXF の円弧に沿う文字 (ARCALIGNEDTEXT)', () => {
  const arc = (extra: string[] = []) => ['0', 'ARCALIGNEDTEXT', '8', 'A', '100', 'AcDbArcAlignedText', '1', 'ABC', '7', 'Standard',
    '10', '50', '20', '60', '30', '0', '40', '25', '41', '1', '42', '2.5', '43', '0', '44', '0', '45', '0', '46', '0', '50', '0', '51', '90'].map((v, i, a) => {
    // extra に同じ群コードがあれば置き換える
    if (i % 2 === 0) return v;
    const k = extra.findIndex((x, j) => j % 2 === 0 && x === a[i - 1]);
    return k >= 0 ? extra[k + 1] : v;
  }).concat(extra.filter((x, j, b) => (j % 2 === 0 ? !['44'].includes(x) : !['44'].includes(b[j - 1]))));
  const ang = (t: CadText) => Math.atan2(t.pos.y - 60, t.pos.x - 50) * 180 / Math.PI;
  test('1 文字ずつ円弧の上に置く (0.1223 までは何も出なかった)', async () => {
    const e = (await parse(arc())).entities().filter(x => x instanceof CadText) as CadText[];
    expect(e.map(t => t.txt)).toEqual(['A', 'B', 'C']);
    for (const t of e) expect(Math.hypot(t.pos.x - 50, t.pos.y - 60)).toBeCloseTo(25, 6);
    // 値なしは内向き (反時計回りに読む): 角度が増え、文字の向きは接線 (角度 + 90°)
    expect(ang(e[0]) < ang(e[1]) && ang(e[1]) < ang(e[2])).toBe(true);
    expect(ang(e[0])).toBeGreaterThan(0);
    expect(e[0].rot).toBeCloseTo(ang(e[0]) + 90, 6);
    expect(e[0].properties().layerName).toBe('A');
  });
  test('外向き・凸の側・中央揃えは時計回りに読み、真ん中の文字が円弧の中央に来る', async () => {
    const e = (await parse(arc(['71', '1', '72', '4', '73', '1', '44', '1']))).entities() as CadText[];
    expect(ang(e[0]) > ang(e[1]) && ang(e[1]) > ang(e[2])).toBe(true);
    expect(ang(e[1])).toBeCloseTo(45, 6);
    expect(Math.hypot(e[0].pos.x - 50, e[0].pos.y - 60)).toBeCloseTo(26, 6);
    expect(e[1].rot).toBeCloseTo(-45, 6);
  });
  test('円弧いっぱい (72 の 1) は両端の文字が端に寄り、逆 (70) は並びが逆', async () => {
    const e = (await parse(arc(['72', '1', '70', '1']))).entities() as CadText[];
    expect(e.map(t => t.txt)).toEqual(['C', 'B', 'A']);
    expect(ang(e[0])).toBeLessThan(5);
    expect(ang(e[2])).toBeGreaterThan(85);
  });
  const S = process.env.QD_LIBDXFRW_SAMPLES || path.resolve(__dirname, '../../../samples/libdxfrw');
  const f = path.join(S, 'rtext_arctext_from_dwg.dxf');
  test.skipIf(!fs.existsSync(f))('libdxfrw の dwg2dxf の書き出しは ODA の代理図形と同じく 0° から反時計回り', async () => {
    const b = fs.readFileSync(f);
    const e = (await DxfReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, 'a.dxf')).entities().filter(x => x instanceof CadText) as CadText[];
    expect(e.map(t => t.txt).join('')).toBe('ARC-TEXT-TEST'.replaceAll(' ', ''));
    expect(ang(e[0])).toBeLessThan(4);
    // ODA の代理図形の最後の T は 51.8° (文字の幅は見積もりなので ±8°)
    expect(Math.abs(ang(e[e.length - 1]) - 53)).toBeLessThan(8);
  });
});

describe('0.1225 DWG の下敷き (PDF・DWF・DGN の UNDERLAY)', () => {
  test('DXF の切り抜きの枠は今までどおり (DWG と分け合う組み立てに移した)', async () => {
    const e = (await parse(['0', 'PDFUNDERLAY', '8', 'U', '100', 'AcDbUnderlayReference', '10', '10', '20', '20', '30', '0', '41', '2', '42', '2', '43', '1', '50', '90',
      '11', '0', '21', '0', '11', '5', '21', '3'])).entities();
    const pl = e.find(x => x instanceof CadPolyline) as CadPolyline;
    const v = pl.verticesArr.map(q => [Math.round(q.point.x * 1e6) / 1e6, Math.round(q.point.y * 1e6) / 1e6]);
    expect(v).toEqual([[10, 20], [10, 30], [4, 30], [4, 20]]);
    expect((e.find(x => x instanceof CadText) as CadText).txt).toBe('[PDF] ');
  });
  for (const v of ['AC1018', 'AC1021', 'AC1024', 'AC1032']) {
    const f = path.join(DIR, `sample_${v}.dwg`);
    test.skipIf(!fs.existsSync(f))(`ACadSharp の ${v} の PDF の下敷きは DXF と同じ位置にファイル名を出す (0.1224 までは何も出なかった)`, async () => {
      const b = fs.readFileSync(f);
      const d = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, 'a.dwg');
      const t = d.entities().filter(x => x instanceof CadText && /^\[PDF\]/.test((x as CadText).txt)) as CadText[];
      expect(t.length).toBe(1);
      expect(t[0].txt).toBe('[PDF] pdf-definition.pdf');
      expect(t[0].pos.x).toBeCloseTo(16.28692563580262, 9);
      expect(t[0].pos.y).toBeCloseTo(15, 9);
      expect(t[0].h).toBeCloseTo(0.2, 9);
    });
  }
});
