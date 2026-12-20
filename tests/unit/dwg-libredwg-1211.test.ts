import fs from 'node:fs';
import path from 'node:path';
// 【追加 0.1211】LibreDWG (GPLv3 以降) の dwg.spec と突き合わせて DWG に足した描き方の試験 (0.1211〜)。
// 見本の図面はリポジトリに入れない。QD_DWG_R12_SAMPLES = LibreDWG の test/test-data があるときだけ、DWG と同じ図面の DXF とを比べる
import { describe, expect, test, vi } from 'vitest';
import { DwgHelpers, DwgReader, DxfReader } from '../../src/cad-engine/index';

const DIR = process.env.QD_DWG_R12_SAMPLES || '';
const rd = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const has = (stem: string) => !!DIR && fs.existsSync(path.join(DIR, stem + '.dwg')) && fs.existsSync(path.join(DIR, stem + '.dxf'));
const round = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));
/** 図形の種類ごとの、ハンドル (大文字) と形の値 */
const shapes = (doc: any, kinds: string[]) => doc.entities()
  .filter((e: any) => kinds.includes(e.constructor.name))
  .map((e: any) => round({ k: e.constructor.name, h: String(e.properties().handle).toUpperCase(), p1: e.p1, p2: e.p2, p3: e.p3, p4: e.p4, fit: e.fitPts }))
  .sort();

describe('0.1211 引出線 (LEADER) の矢印とスプライン', () => {
  for (const stem of ['r14/Leader', '2000/Leader', '2004/Leader', '2007/Leader', '2010/Leader', '2013/Leader', '2018/Leader', '2000/TS1']) {
    test.skipIf(!has(stem))(stem + ': 矢印 (SOLID) と曲線の引出線が DXF と同じ', async () => {
      const a = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const b = await DxfReader.parse(rd(path.join(DIR, stem + '.dxf')), stem);
      const sa = shapes(a, ['CadSolid', 'CadSpline']), sb = shapes(b, ['CadSolid', 'CadSpline']);
      expect(sa.length).toBeGreaterThan(0);
      if (stem === 'r14/Leader') {   // R14 の DXF は代理図形の書き方が DWG と違う (DWG は本物の図形) ので、引出線の分だけ比べる
        const lead = (s: string[]) => s.filter(x => /"h":"72E"/.test(x));
        expect(lead(sa)).toEqual(lead(sb));
      } else expect(sa).toEqual(sb);
    }, 60000);
  }
});

describe('0.1212 ヘッダーを LTSCALE より後ろまで読む', () => {
  test('DXF と同じ名前の表にする ($EXTMIN などは入れない。$ACADVER は入れない)', () => {
    const h = DwgHelpers.headerRecord({ ltScale: 2, textSize: 2.5, lunits: 2, attMode: 0, pdMode: 35, pdSize: -5, dimScale: 100, dimAsz: 2.5, dimTxt: 3, dimGap: 1, insUnits: 6, lwDisplay: false, tdCreate: 2458202.5, tdUtc: true, extMin: [0, 0], extMax: [1, 1] });
    expect(h).toEqual({ $LTSCALE: '2', $TEXTSIZE: '2.5', $LUNITS: '2', $ATTMODE: '0', $PDMODE: '35', $PDSIZE: '-5', $DIMSCALE: '100', $DIMASZ: '2.5', $DIMTXT: '3', $DIMGAP: '1', $INSUNITS: '6', $TDUCREATE: '2458202.5', $LWDISPLAY: '0' });
    expect(DwgHelpers.headerRecord(null)).toEqual({});
  });
  // R13〜R2018 の見本で、点の形・属性・寸法・単位の値が同じ図面の DXF と同じ ($INSUNITS は R2000 から)
  const KEYS = ['$ATTMODE', '$PDMODE', '$PDSIZE', '$DIMSCALE', '$DIMASZ', '$DIMTXT', '$DIMGAP', '$INSUNITS', '$LWDISPLAY', '$TDUCREATE'];   // R2000 からの作成日時は世界時。更新日時は DXF を後で書き出したので比べない
  for (const stem of ['example_r13', 'example_r14', 'example_2000', 'example_2004', 'example_2007', 'example_2010', 'example_2013', 'example_2018', '2000/PolyLine2D', '2004/Surface', '2010/gh209_1', '2018/Dynblocks']) {
    test.skipIf(!has(stem))(stem, async () => {
      const a: any = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const b: any = await DxfReader.parse(rd(path.join(DIR, stem + '.dxf')), stem);
      const vars = (d: any) => d.header().variables || d.header();   // DWG の読み取り部は素の表を渡す
      const ha = vars(a), hb = vars(b);
      let n = 0;
      for (const k of KEYS) {
        if (hb[k] === undefined || (/^\$(INSUNITS|TDU)/.test(k) && /r1[34]/.test(stem))) continue;
        expect([k, Number(ha[k])]).toEqual([k, expect.closeTo(Number(hb[k]), 4)]);
        n++;
      }
      expect(n).toBeGreaterThanOrEqual(/r1[34]/.test(stem) ? 7 : 9);
    }, 60000);
  }
  test.skipIf(!has('example_2000'))('$PDMODE があれば DWG の点も DXF と同じ形で描く', async () => {
    // 【変更 0.10954】ヘッダーの続きの読みは部品 (dwg_header) なので、読んだ値に PDMODE・PDSIZE を差す (0.10953 までは _readHeaderRest を差し替えた)
    const real = DwgHelpers.readHeaderVars;
    const sp2 = vi.spyOn(DwgHelpers, 'readHeaderVars').mockImplementation((...a: Parameters<typeof real>) => { const v = real.apply(DwgHelpers, a); if (v) { v.pdMode = 3; v.pdSize = 1; } return v; });
    try {
      const a: any = await DwgReader.parse(rd(path.join(DIR, 'example_2000.dwg')), 'x');
      expect(a.entities().some((e: any) => e.constructor.name === 'CadPoint')).toBe(false);
    } finally { sp2.mockRestore(); }
  }, 60000);
});

describe('0.1213 文字スタイル (STYLE) の名前と縦書き', () => {
  // 文字 (TEXT・ATTRIB) から作った文字だけ。表のセルなどから組み立てた文字はスタイルを持たない
  const texts = (d: any) => [...d._entities, ...Object.values(d._blocks || {}).flatMap((b: any) => b.entities())]
    .filter((e: any) => e.constructor.name === 'CadText' && e.style);
  for (const stem of ['example_r14', 'example_2000', 'example_2004', 'example_2007', 'example_2010', 'example_2013', 'example_2018']) {
    test.skipIf(!has(stem))(stem + ': 文字に文字スタイルの名前が付く (縦書きではない)', async () => {
      const a: any = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const ts = texts(a);
      expect(ts.length).toBeGreaterThan(0);
      expect(ts.every((t: any) => String(t.style).toUpperCase() === 'STANDARD' && !t.isVert)).toBe(true);
    }, 60000);
  }
  test.skipIf(!DIR || !fs.existsSync(path.join(DIR, '2013/gh44-error.dwg')))('2013/gh44-error: 名前の違う文字スタイルを引ける', async () => {
    const a: any = await DwgReader.parse(rd(path.join(DIR, '2013/gh44-error.dwg')), 'x');
    const names = new Set<string>(texts(a).map((e: any) => String(e.style).toUpperCase()));
    expect([...names]).toEqual(expect.arrayContaining(['CALIBRI 2MM', 'CALIBRI 7MM']));
  }, 60000);
  test('形の印 (1 つ目) と縦書きの印 (2 つ目) の順', async () => {
    // LibreDWG の dwg.spec の注 (「ODA の文書は誤り」) どおり、形の印が先。見本 (R14〜R2018 の Leader) の ltypeshp.shx のスタイルで確かめた
    // 【変更 0.10894】読みは rust/kernels (dwg_tbl の 53) なので、R2000 の並びどおりのビット列を書いて読ませる
    const { BaseDwgParser } = await import('../../src/cad-engine/dwg-base');
    const { DwgPos: DwgBitReader } = await import('../../src/cad-engine/dwg-kernel');   // 【変更 0.11001】DwgBitReader は本体から外した
    const bits: number[] = [];
    const n = (v: number, c: number) => { for (let i = c - 1; i >= 0; i--) bits.push((v >> i) & 1); };
    const rc = (v: number) => n(v & 255, 8);
    const bs = (v: number) => { n(0, 2); rc(v); rc(v >> 8); };
    n(0, 32);              // 大きさ RL
    n(0, 4); n(1, 4); rc(1);   // 自分のハンドル
    bs(0);                 // 拡張データ無し
    n(0, 2); n(0, 32);     // 反応子の数 BL
    bs(4); for (const c of 'TATE') rc(c.charCodeAt(0));
    n(0, 1); bs(0); n(0, 1);   // 64 の印 B・番号 BS・外部参照 B
    n(0, 1); n(1, 1);      // 形 (0)・縦書き (1)
    const u = new Uint8Array(Math.ceil(bits.length / 8) + 8);
    bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
    const fake: any = Object.assign(Object.create(BaseDwgParser.prototype), {
      objectMap: new Map([[1n, 0]]), ver: 15,
      getObjectReaderAndType: () => ({ type: 53, stringReader: null, reader: new DwgBitReader(u) }),
    });
    expect(fake.resolveTextStyle(1n)).toEqual({ name: 'TATE', vertical: true });
  });
  test.skipIf(!has('example_2000'))('縦書きの文字スタイルの文字は縦に組む', async () => {
    const { BaseDwgParser } = await import('../../src/cad-engine/dwg-base');
    const spy = vi.spyOn(BaseDwgParser.prototype, 'resolveTextStyle').mockReturnValue({ name: 'TATE', vertical: true });
    try {
      const a: any = await DwgReader.parse(rd(path.join(DIR, 'example_2000.dwg')), 'x');
      const ts = texts(a);
      expect(ts.length).toBeGreaterThan(0);
      expect(ts.every((t: any) => t.isVert && t.style === 'TATE')).toBe(true);
    } finally { spy.mockRestore(); }
  }, 60000);
});

describe('0.1214 MESH・HELIX・OLE の枠', () => {
  /** DXF の中の、その種類の図形のハンドル */
  const handlesOf = (stem: string, re: RegExp) => {
    const t = fs.readFileSync(path.join(DIR, stem + '.dxf'), 'latin1').split(/\r?\n/).map(x => x.trim());
    const out: string[] = [];
    for (let i = 0; i + 3 < t.length; i++) if (t[i] === '0' && re.test(t[i + 1]) && t[i + 2] === '5') out.push(t[i + 3].toUpperCase());
    return out;
  };
  const byHandle = (doc: any, hs: string[]) => doc.entities()
    .filter((e: any) => hs.includes(String(e.properties().handle).toUpperCase()))
    .map((e: any) => round({ k: e.constructor.name, p1: e.p1, p2: e.p2, v: e.vertices, c: e.cpts, kn: e.knotsArr, t: e.txt, pos: e.pos })).sort();
  for (const [stem, re] of [['2007/Helix', /^HELIX$/], ['2004/Surface', /^MESH$/], ['2000/TS1', /^OLE2FRAME$/]] as const) {
    test.skipIf(!has(stem))(stem + ': DWG でも DXF と同じ線になる', async () => {
      const a = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const b = await DxfReader.parse(rd(path.join(DIR, stem + '.dxf')), stem);
      const hs = handlesOf(stem, re);
      expect(hs.length).toBeGreaterThan(0);
      if (stem === '2007/Helix') {
        // この DXF は LibreDWG が書き直したもので、同じつる巻きを別の制御点 (44 個) で持つ。DWG は AutoCAD の 52 個 (2000〜2013 の見本と同じ)。
        // 両端の点と外形の大きさで比べる
        const one = (d: any) => d.entities().find((e: any) => hs.includes(String(e.properties().handle).toUpperCase()) && e.constructor.name === 'CadSpline');
        const sa: any = one(a), sb: any = one(b);
        expect(round([sa.cpts[0], sa.cpts[sa.cpts.length - 1]])).toEqual(round([sb.cpts[0], sb.cpts[sb.cpts.length - 1]]));
        const ba = sa.bounds(), bb = sb.bounds();
        for (const k of ['minX', 'minY', 'maxX', 'maxY']) expect(Math.abs(ba[k] - bb[k])).toBeLessThan(0.5);
        return;
      }
      const sa = byHandle(a, hs);
      expect(sa.length).toBeGreaterThan(0);
      expect(sa).toEqual(byHandle(b, hs));
    }, 60000);
  }
  for (const y of ['2000', '2004', '2010', '2013', '2018']) {
    test.skipIf(!DIR || !fs.existsSync(path.join(DIR, y + '/Helix.dwg')))(y + '/Helix: 代理図形ではなく曲線で描く', async () => {
      const a: any = await DwgReader.parse(rd(path.join(DIR, y + '/Helix.dwg')), 'x');
      const sp = a.entities().filter((e: any) => e.constructor.name === 'CadSpline');
      expect(sp.length).toBe(1);
      expect(sp[0].knotsArr.length).toBe(sp[0].cpts.length + 4);
    }, 60000);
  }
  test('DXF の MESH: 代理図形の長さの 92 を頂点の数と取り違えない', async () => {
    // 【変更 0.10856】値は部品 (dxf_doc.rs の mesh) が読むので、図面として読ませる (0.10855 までは meshOf を組で直に呼んだ)
    const c = (code: number, value: string | number) => `${code}\n${value}\n`;
    const codes = [c(100, 'AcDbEntity'), c(92, 1376), c(100, 'AcDbSubDMesh'), c(71, 2), c(72, 0), c(91, 0), c(92, 3),
      c(10, 0), c(20, 0), c(30, 0), c(10, 1), c(20, 0), c(30, 0), c(10, 0), c(20, 1), c(30, 0),
      c(93, 4), c(90, 3), c(90, 0), c(90, 1), c(90, 2), c(94, 3), c(90, 0), c(90, 1), c(90, 1), c(90, 2), c(90, 2), c(90, 0)];
    const dxf = '0\nSECTION\n2\nENTITIES\n0\nMESH\n' + codes.join('') + '0\nENDSEC\n0\nEOF\n';
    const doc: any = await DxfReader.parse(new TextEncoder().encode(dxf).buffer, 'a.dxf');
    expect(doc._entities.map((e: any) => e.constructor.name)).toEqual(['CadLine', 'CadLine', 'CadLine']);
  });
});

describe('0.1215 DWG のファイルの情報 (SummaryInfo・AppInfo)', () => {
  const le16 = (n: number) => [n & 255, n >> 8];
  const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const t8 = (bytes: number[]) => [...le16(bytes.length), ...bytes];
  const t16 = (s: string) => { const b: number[] = []; for (const ch of s) b.push(...le16(ch.charCodeAt(0))); return [...le16(s.length), ...b]; };
  const sjis = (s: string) => [...Buffer.from(s, 'latin1')];
  test('R2004 の SummaryInfo は図面の文字コード、R2007 からは UTF-16', async () => {
    const { readDwgSummaryInfo } = await import('../../src/cad-engine/dwg-info');
    const time = (d: number, ms: number) => [...le32(d), ...le32(ms)];
    // 「図面」= Shift_JIS 0x90 0x7D 0x96 0xCA
    const a = new Uint8Array([...t8([0x90, 0x7d, 0x96, 0xca]), ...t8([]), ...t8(sjis('author')), ...t8([]), ...t8([]), ...t8(sjis('me')), ...t8(sjis('3')), ...t8([]),
      ...time(0, 3600000), ...time(2460000, 43200000), ...time(2460001, 0), ...le16(1), ...t8(sjis('k')), ...t8(sjis('v')), ...le32(0), ...le32(0)]);
    expect(readDwgSummaryInfo(a, 18, new TextDecoder('shift_jis'))).toEqual({ title: '図面', author: 'author', lastSavedBy: 'me', revision: '3', editDays: 1 / 24, created: 2460000.5, updated: 2460001, custom: [['k', 'v']] });
    const b = new Uint8Array([...t16('表題\0'), ...t16(''), ...t16(''), ...t16(''), ...t16(''), ...t16(''), ...t16(''), ...t16(''), ...time(0, 0), ...time(0, 0), ...time(0, 0), ...le16(0)]);
    expect(readDwgSummaryInfo(b, 21, null)).toEqual({ title: '表題', editDays: 0 });
  });
  test('AppInfo: 古い並び・新しい並び・製品の情報が先の並び', async () => {
    const { readDwgAppInfo } = await import('../../src/cad-engine/dwg-info');
    const chk = new Array(16).fill(0);
    const xml = '<ProductInformation name ="AutoCAD" build_version="U.1.0"/>';
    const oldR2004 = new Uint8Array([...t8(sjis('AppInfoDataList')), ...le32(3), ...t8(sjis('c')), ...t8(sjis(xml)), ...t8(sjis('18.0.0'))]);
    expect(readDwgAppInfo(oldR2004, 18, null)).toEqual({ app: 'AutoCAD', appVersion: '18.0.0' });
    const v3 = new Uint8Array([...le32(3), ...t16('AppInfoDataList\0'), ...le32(3), ...chk, ...t16('19.0.55.0.0\0'), ...chk, ...t16('Autodesk DWG.\0'), ...chk, ...t16(xml)]);
    expect(readDwgAppInfo(v3, 18, null)).toEqual({ app: 'AutoCAD', appVersion: '19.0.55.0.0' });
    const first = new Uint8Array([...le32(3), ...t16('AppInfoDataList\0'), ...le32(2), ...chk, ...t16(xml), ...chk, ...t16('Autodesk DWG.\0')]);
    expect(readDwgAppInfo(first, 21, null)).toEqual({ app: 'AutoCAD', appVersion: 'U.1.0' });
  });
  for (const [stem, want] of [
    ['2004/Arc', { lastSavedBy: 'THEAI', appVersion: '19.0.55.0.0' }],
    ['2007/Arc', { lastSavedBy: 'THEAI', appVersion: '19.0.55.0.0' }],
    ['2010/Arc', { lastSavedBy: 'THEAI', appVersion: '19.0.55.0.0' }],
    ['2018/Arc', { lastSavedBy: 'THEAI', app: 'Teigha®', appVersion: 'Teigha(R) 4.3.2.0' }],
    ['2007/block_acad2027', { app: 'AutoCAD LT', appVersion: 'X.118.0.0(x64)' }],
  ] as const) {
    test.skipIf(!DIR || !fs.existsSync(path.join(DIR, stem + '.dwg')))(stem + ': 最終保存者・保存したアプリを読む', async () => {
      const a: any = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), 'x');
      expect(a._dwgInfo).toMatchObject(want);
      if (stem.endsWith('/Arc')) expect(a._dwgInfo.created).toBeCloseTo(2456795.1607, 3);   // 4 本とも同じ図面を保存し直したもの
    }, 60000);
  }
});
