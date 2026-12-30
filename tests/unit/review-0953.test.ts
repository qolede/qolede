// 【追加 0.953】3 回目のコード全体のレビュー (0.952 が対象) の直しを確かめる。番号は採否一覧と同じ。
import { describe, expect, test } from 'vitest';
import { CadHatch, CadMtext, CadText, CadEllipse, CadPolyline, CadInsert, DxfReader, P21Reader, EntityProperties } from '../../src/cad-engine/index';
import { DwgPos } from '../../src/cad-engine/dwg/kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { readHatchViaKernel } from './dwg-hatch-kernel';   // 【変更 0.10722】HATCH の読みは dwg_ent.rs
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { alignGrid } from '../../src/office-core/word/reader';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

// DWG のビットの並びを書く小さな道具 (試験用)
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
  reader() { const u = new Uint8Array(Math.ceil(this.bits.length / 8) + 8); this.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); }); return new DwgPos(u, 0, u.length * 8); }
}
const dxf = (lines: (string | number)[]) => new TextEncoder().encode(lines.join('\n') + '\n').buffer;
const wrap = (ents: (string | number)[], blocks: (string | number)[] = []) => dxf([0, 'SECTION', 2, 'BLOCKS', ...blocks, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', ...ents, 0, 'ENDSEC', 0, 'EOF']);
const dwgParser = () => { const p: any = new (class extends BaseDwgParser {})(); p.ver = 18; return p; };
const head = (w: W, type: number) => ({ r: w.reader(), type, sr: null } as any);

describe('G-1 DXF の HATCH: スプラインの辺の「97 / 0」の後ろの辺を落とさない', () => {
  test('97 があっても無くても、後ろの 2 本の線の辺まで読む', async () => {
    for (const with97 of [false, true]) {
      const e: (string | number)[] = [0, 'HATCH', 8, '0', 2, 'ANSI31', 70, 0, 71, 0, 91, 1, 92, 1, 93, 3,
        72, 4, 94, 3, 73, 0, 74, 0, 95, 8, 96, 4, 40, 0, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 40, 1, 10, 0, 20, 0, 10, 1, 20, 2, 10, 2, 20, 2, 10, 3, 20, 0];
      if (with97) e.push(97, 0);
      e.push(72, 1, 10, 3, 20, 0, 11, 3, 21, -5, 72, 1, 10, 3, 20, -5, 11, 0, 21, 0, 97, 0, 75, 0, 76, 1, 52, 0, 41, 1, 77, 0, 78, 0, 98, 0);
      const doc: any = await DxfReader.parse(wrap(e), 'x.dxf');
      const h = doc.entities().find((x: any) => x instanceof CadHatch);
      const l = h.boundaries()[0];
      expect(Math.min(...l.map((p: any) => p.y))).toBe(-5);   // 0.952 までは 97 があると 0 (線の辺が落ちた)
      expect(l[l.length - 1]).toMatchObject({ x: 0, y: 0 });
    }
  });
});

describe('G-2 寸法: 値を TEXT で持つ図形の組に、値をもう 1 つ足さない', () => {
  test('*D1 の中の文字は TEXT の 1 つだけ', async () => {
    const blk = [0, 'BLOCK', 8, '0', 2, '*D1', 70, 1, 10, 0, 20, 0, 3, '*D1',
      0, 'LINE', 8, '0', 10, 0, 20, 10, 11, 100, 21, 10,
      0, 'TEXT', 8, '0', 10, 45, 20, 11, 40, 2.5, 1, '100',
      0, 'POINT', 8, 'DEFPOINTS', 10, 0, 20, 0, 0, 'POINT', 8, 'DEFPOINTS', 10, 100, 20, 0, 0, 'POINT', 8, 'DEFPOINTS', 10, 100, 20, 10,
      0, 'ENDBLK', 8, '0'];
    const ent = [0, 'DIMENSION', 8, '0', 2, '*D1', 10, 100, 20, 10, 11, 50, 21, 12, 70, 0, 13, 0, 23, 0, 14, 100, 24, 0, 1, ''];
    const doc: any = await DxfReader.parse(wrap(ent, blk), 'x.dxf');
    const ents: any[] = Object.values(doc.blocks()).flatMap((b: any) => b.entities());
    expect(ents.filter(x => x instanceof CadText).length).toBe(1);
    expect(ents.filter(x => x instanceof CadMtext).length).toBe(0);   // 0.952 までは 1 (重ねて出た)
  });
});

describe('G-3 DXF: 60 = 1 (表示しない) の POLYLINE は描かない', () => {
  test('LINE と同じく落とす', async () => {
    const pl = (inv: boolean) => [0, 'POLYLINE', 8, '0', ...(inv ? [60, 1] : []), 66, 1, 70, 0, 0, 'VERTEX', 8, '0', 10, 0, 20, 0, 0, 'VERTEX', 8, '0', 10, 5, 20, 5, 0, 'SEQEND'];
    const a: any = await DxfReader.parse(wrap(pl(false)), 'a.dxf');
    const b: any = await DxfReader.parse(wrap(pl(true)), 'b.dxf');
    expect(a.entities().filter((x: any) => x instanceof CadPolyline).length).toBe(1);
    expect(b.entities().length).toBe(0);
  });
});

describe('G-4・G-7・G-8・G-9 DWG の図形の本体', () => {
  test('G-4 ビューポートの傾きと目標点を読む', () => {
    const vp: any = dwgParser().parseEntityBody(head(new W().p3(100, 100, 0).bd(200).bd(100).p3(5, 6, 0).p3(0, 0, 1).bd(Math.PI / 2).bd(50).bd(50).bd(0).bd(0).bd(0).p2(1, 2), 34));
    expect(vp.twist).toBeCloseTo(90);
    expect(vp.target).toMatchObject({ x: 5, y: 6 });
  });
  test('G-7 MTEXT の行送りの倍率を読む', () => {
    const mt: any = dwgParser().parseEntityBody(head(new W().p3(0, 0, 0).p3(0, 0, 1).p3(1, 0, 0).bd(50).bd(2.5).bs(1).bs(1).bd(0).bd(0).text('a\\Pb').bs(1).bd(2.0).b(0), 44));
    expect(mt.spacing).toBe(2);
    expect(mt.txt).toBe('a\\Pb');
  });
  test('G-8 押し出しが下向きの MINSERT は、並べてから裏返す', () => {
    const p = dwgParser();
    const ins: any = p.parseEntityBody(head(new W().p3(10, 0, 0).n(3, 2).bd(0).p3(0, 0, -1).b(0).bs(3).bs(1).bd(5).bd(0), 8));
    expect(ins.pos.x).toBe(10);   // 本体ではまだ裏返さない
    expect(p._pend.ex).toEqual([0, 0, -1]);
    const one = new CadInsert('B', ins.pos, ins.sx, ins.sy, ins.rot, ins.properties());
    DwgHelpers.flipOcs(one, p._pend.ex);
    expect(one.pos.x).toBe(-10);
  });
  test('G-9 法線が下向きのだ円弧はパラメーターの向きを返す (DWG・DXF)', async () => {
    const el: any = dwgParser().parseEntityBody(head(new W().p3(0, 0, 0).p3(10, 0, 0).p3(0, 0, -1).bd(0.5).bd(0).bd(Math.PI / 2), 35));
    expect(el.sp).toBeCloseTo(Math.PI * 1.5);
    expect(el.ep).toBeCloseTo(Math.PI * 2);
    const d: any = await DxfReader.parse(wrap([0, 'ELLIPSE', 8, '0', 10, 0, 20, 0, 11, 10, 21, 0, 210, 0, 220, 0, 230, -1, 40, 0.5, 41, 0, 42, Math.PI / 2]), 'e.dxf');
    const de = d.entities().find((x: any) => x instanceof CadEllipse);
    expect(de.sp).toBeCloseTo(Math.PI * 1.5);
    expect(DwgHelpers.ellipseParams(0, Math.PI * 2, -1)).toEqual([0, Math.PI * 2]);   // 全周はそのまま
    expect(DwgHelpers.ellipseParams(0, 1, 1)).toEqual([0, 1]);
  });
});

describe('G-5 DWG の HATCH: 方式と、模様の線の組の全部', () => {
  test('2 組の線 (2 組目は破線) と方式 2', () => {
    const w = new W();
    w.bl(0).bl(0).bd(0).bd(0).bl(0).bd(0).bl(0); w.text('');
    w.bd(0).p3(0, 0, 1); w.text('ANSI37');
    w.b(0).b(0).bl(1).bl(2).b(0).b(1).bl(3).p2(0, 0).p2(10, 0).p2(10, 10).bl(0);
    w.bs(2).bs(1);
    w.bd(0).bd(1).b(0).bs(2);
    w.bd(Math.PI / 4).bd(0).bd(0).bd(-1).bd(1).bs(0);
    w.bd(3 * Math.PI / 4).bd(0).bd(0).bd(-1).bd(-1).bs(2).bd(2).bd(-1);
    w.bs(0);
    const h: any = readHatchViaKernel(w.reader(), null, 18);
    expect(h.style).toBe(2);
    expect(h.patLines.length).toBe(2);
    expect(h.patLines[1].a).toBeCloseTo(135);
    expect(h.patLines[1].dash).toEqual([2, -1]);
  });
});

describe('G-6 P21 (AP202): だ円にもレイヤーが付く', () => {
  test('だ円が LAYER_A に入る', async () => {
    const t = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');
FILE_NAME('x','2000',(''),(''),'','','');
FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));
ENDSEC;
DATA;
#1=CARTESIAN_POINT('',(10.,10.));
#2=DIRECTION('',(1.,0.));
#3=AXIS2_PLACEMENT_2D('',#1,#2);
#4=ELLIPSE('',#3,5.,2.);
#5=CARTESIAN_POINT('',(0.,0.));
#6=CARTESIAN_POINT('',(3.,4.));
#7=POLYLINE('',(#5,#6));
#10=STYLED_ITEM('',(),#4);
#11=STYLED_ITEM('',(),#7);
#20=PRESENTATION_LAYER_ASSIGNMENT('LAYER_A','',(#10,#11));
ENDSEC;
END-ISO-10303-21;
`;
    const doc: any = await P21Reader.parse(new TextEncoder().encode(t).buffer, 'x.p21');
    const el = doc.entities().find((e: any) => e instanceof CadEllipse);
    expect(el.properties().layerName).toBe('LAYER_A');   // 0.952 までは "0"
  });
});

describe('F-1 Excel の組み込みの書式 37〜40 は日本語版の形', () => {
  test('38 (桁区切りスタイル) の負の数は赤い -1,235', () => {
    expect(NumFmt.codeFor(38, new Map())).toBe('#,##0;[Red]\\-#,##0');
    const r: any = NumFmt.format(-1234.5, NumFmt.codeFor(38, new Map()), false);
    expect(r.text).toBe('-1,235');
    expect(String(r.color).toUpperCase()).toBe('#FF0000');
    expect((NumFmt.format(1234.5, NumFmt.codeFor(37, new Map()), false) as any).text).toBe('1,235');   // 後ろに空白が付かない
  });
});

describe('F-3 .doc の表: 行ごとに違うセルの境目をそろえる', () => {
  test('幅の広い 1 つのセルが、結合の頭と続きに分かれる', () => {
    const cell = (w: number) => ({ w } as any);
    const blocks: any[] = [
      { row: true, cells: [[], [], []], tap: { left: 0, cells: [cell(1000), cell(1000), cell(1000)] } },
      { row: true, cells: [[], []], tap: { left: 0, cells: [cell(2000), cell(1000)] } },
    ];
    alignGrid(blocks);
    const c = blocks[1].tap.cells;
    expect(c.length).toBe(3);
    expect(c[0].first).toBe(true);
    expect(c[1].merged).toBe(true);
    expect(blocks[1].cells.length).toBe(3);
  });
});

// 浮動小数点の差分 (Predictor 3) を掛けた 32 ビットの TIFF を作る (無圧縮・1 ストリップ・リトルエンディアン)
function floatTiffPred3(w: number, h: number, vals: Float32Array): ArrayBuffer {
  const row = w * 4, data = new Uint8Array(row * h), dv = new DataView(new ArrayBuffer(4));
  for (let y = 0; y < h; y++) {
    const t = new Uint8Array(row);
    for (let x = 0; x < w; x++) { dv.setFloat32(0, vals[y * w + x], false); for (let j = 0; j < 4; j++) t[j * w + x] = dv.getUint8(j); }
    for (let i = row - 1; i >= 1; i--) t[i] = (t[i] - t[i - 1]) & 255;
    data.set(t, y * row);
  }
  const tags: [number, number, number, number][] = [[256, 4, 1, w], [257, 4, 1, h], [258, 3, 1, 32], [259, 3, 1, 1], [262, 3, 1, 1], [273, 4, 1, 0], [277, 3, 1, 1], [278, 4, 1, h], [279, 4, 1, data.length], [317, 3, 1, 3], [339, 3, 1, 3]];
  const ifdAt = 8, dataAt = ifdAt + 2 + tags.length * 12 + 4;
  const out = new DataView(new ArrayBuffer(dataAt + data.length));
  out.setUint16(0, 0x4949, false); out.setUint16(2, 42, true); out.setUint32(4, ifdAt, true);
  out.setUint16(ifdAt, tags.length, true);
  tags.forEach(([tag, type, cnt, v], k) => {
    const o = ifdAt + 2 + k * 12;
    out.setUint16(o, tag, true); out.setUint16(o + 2, type, true); out.setUint32(o + 4, cnt, true);
    if (tag === 273) out.setUint32(o + 8, dataAt, true); else if (type === 3) out.setUint16(o + 8, v, true); else out.setUint32(o + 8, v, true);
  });
  new Uint8Array(out.buffer).set(data, dataAt);
  return out.buffer;
}
describe('M-1 TIFF: 値なし (NaN) で始まる浮動小数点の絵を、逆の並びで読まない', () => {
  test('左の 560 列が NaN の標高の絵', async () => {
    const w = 800, h = 4, v = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) v[y * w + x] = x < 560 ? NaN : 100 + (x - 560) * 0.5 + y;
    const r: any = await TiffDecoder.decode(floatTiffPred3(w, h, v), 0);
    const at = (x: number, y: number) => r.rgba[(y * w + x) * 4];
    expect(at(799, 3)).toBe(255);   // いちばん高い所が白
    expect(at(560, 0)).toBe(0);     // いちばん低い所が黒
    expect(at(680, 0)).toBeGreaterThan(110);
    expect(at(680, 0)).toBeLessThan(140);   // なめらかな坂 (0.952 までは逆の並びで読み、ばらばらの値になった)
  });
});
