// @vitest-environment happy-dom
// 【追加 0.857】0.802 のレビュー (reports/コードレビュー_0802_Fable.md) で直した所の試験。
// 細工した小さな入力で「固まる・大きく確保する・例外で何も出ない」が起きないことと、書き誤りの直しを確かめる。
import { describe, expect, test } from 'vitest';
import { SplineEvaluator as OldSpline } from './ref/cad-11944/transform';   // 【変更 0.11944】1 点ずつの式は凍結した控えのもの
import { DxfReader } from '../../src/cad-engine/index';
import { CadDocument, CadSpline, CadText, EntityProperties, Point2D, ownEntry } from '../../src/cad-engine/common/model';
import { DwgDecompressor } from '../../src/cad-engine/dwg/bits';
import { xmlTags } from './ref/dwf-10989/dwf';   // 【変更 0.10989】XML・XPS の読みは Rust に移した (前の TS を見る。Rust の側は wasm-kernels-10989 で比べる)
import { SplineEvaluator } from '../../src/cad-engine/common/transform';
import { CAD_EXPAND_DOC_ENTITIES, DXF_LTYPE_DASHES, RTF_GROUP_DEPTH } from '../../src/common/limits';
import { OfficeCore } from '../../src/office-core/index';
import { Svgz } from '../../src/app/formats/image/svgz';
import { IfcModel, scanIfcText } from '../../src/app/formats/ifc/ifc-read';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { TiffPdf } from '../../src/tiff/tiff-pdf';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

(globalThis as unknown as { window: unknown }).window = globalThis;
const dxf = (s: string) => DxfReader.parse(new TextEncoder().encode(s).buffer as ArrayBuffer, 'a.dxf') as Promise<any>;
const ents = (body: string) => `0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`;

describe('CAD', () => {
  test('C3 DXF の図形の合計は図面 1 つで数える (ブロックごとに 200 万個ずつにならない)', async () => {
    const mi = '0\nINSERT\n8\n0\n2\nX\n10\n0\n20\n0\n70\n1024\n71\n1024\n44\n1\n45\n1\n';
    let s = '0\nSECTION\n2\nBLOCKS\n';
    for (let i = 0; i < 4; i++) s += `0\nBLOCK\n8\n0\n2\nB${i}\n70\n0\n10\n0\n20\n0\n${mi}${mi}${mi}0\nENDBLK\n`;
    s += '0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDSEC\n0\nEOF\n';
    const doc = await dxf(s);
    let total = 0;
    for (const k of Object.keys(doc._blocks)) total += doc._blocks[k].entitiesArr.length;
    expect(total).toBeLessThanOrEqual(CAD_EXPAND_DOC_ENTITIES + 1024 * 1024);   // 0.802 は 8,388,608 個
  });
  test('A5 ブロック名・レイヤー名が constructor でも、継いだ関数を表の項目と見なさない', async () => {
    expect(ownEntry({ a: 1 } as Record<string, number>, 'constructor')).toBeUndefined();
    expect(ownEntry({ a: 1 } as Record<string, number>, 'a')).toBe(1);
    const doc = await dxf(ents('0\nDIMENSION\n8\n0\n2\nconstructor\n10\n0\n20\n0\n11\n1\n21\n1\n70\n0\n0\nLINE\n8\nconstructor\n10\n0\n20\n0\n11\n5\n21\n5\n'));   // 0.802 は TypeError
    expect(doc.entities().length).toBe(2);
    expect(doc.layer('constructor').visible).not.toBeUndefined();
    const back = rehydrateCadDocument(JSON.parse(JSON.stringify(doc)))!;
    expect(back.blocks()['constructor']).toBeUndefined();
    expect(back.blocks()['toString']).toBeUndefined();
  });
  test('A1 寸法のブロックの中の寸法は、そのブロックをたどらない (2^N 回にならない・自分を指しても止まる)', async () => {
    const dim = (name: string) => `0\nDIMENSION\n8\n0\n2\n${name}\n10\n0\n20\n0\n11\n1\n21\n1\n70\n0\n`;
    let s = '0\nSECTION\n2\nBLOCKS\n';
    const N = 24;
    for (let i = 0; i < N; i++) s += `0\nBLOCK\n8\n0\n2\nD${i}\n70\n0\n10\n0\n20\n0\n${i + 1 < N ? dim('D' + (i + 1)) + dim('D' + (i + 1)) : '0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n'}0\nENDBLK\n`;
    s += `0\nBLOCK\n8\n0\n2\nSELF\n70\n0\n10\n0\n20\n0\n${dim('SELF')}0\nENDBLK\n`;
    s += '0\nENDSEC\n0\nSECTION\n2\nENTITIES\n' + dim('D0') + dim('SELF') + '0\nENDSEC\n0\nEOF\n';
    const doc = rehydrateCadDocument(JSON.parse(JSON.stringify(await dxf(s))))!;
    const noop = () => {};
    const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 1 }) : k === 'canvas' ? { width: 100, height: 100 } : noop), set: () => true });
    const r: any = Object.create(CadRenderer.prototype);
    Object.assign(r, { doc, ctx, view: { scale: 1, tx: 0, ty: 0 }, theme: 'light', rot: 0, fitScale: 1, superSample: 1, isThumbnail: false, scaleLineWeight: false, canvas: { width: 100, height: 100 } });
    let calls = 0;
    const orig = CadRenderer.prototype.renderEntity;
    r.renderEntity = function (...a: any[]) { calls++; return (orig as any).apply(this, a); };
    const t0 = performance.now();
    for (const e of doc.entities()) { try { r.renderEntity(e, doc.layer('0').color, 1); } catch (e2) { if (e2 instanceof RangeError) throw e2; } }
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(calls).toBeGreaterThan(3);   // 寸法のブロックの中身までは描いている
    expect(calls).toBeLessThan(100);   // 0.802 は 24 段で 2,500 万回、自分を指す寸法で RangeError
  });
  test('0418-U18 DXF の線種の要素 (49) は上限までに切る', () => {
    const codes = [{ code: 0, value: 'TABLE' }, { code: 2, value: 'LTYPE' }, { code: 0, value: 'LTYPE' }, { code: 2, value: 'BIG' }];
    for (let i = 0; i < 200000; i++) codes.push({ code: 49, value: i % 2 ? '-1.0' : '1.0' });   // 線と空きを交互に (同じ符号はまとめるので)
    codes.push({ code: 0, value: 'ENDTAB' });
    // 【変更 0.10621】表の読みは部品 (dxf_tables.rs)。節に包んで splitCodes に渡す
    const all = [{ code: 0, value: 'SECTION' }, { code: 2, value: 'TABLES' }, ...codes, { code: 0, value: 'ENDSEC' }];
    expect(DxfReader.lineTypesOf(DxfReader.splitCodes(all).tables).ltypes.BIG.length).toBe(DXF_LTYPE_DASHES);
  });
  test('C5 押し出しが負の文字は、位置合わせ点も鏡像にする', async () => {
    const mk = (z: number) => ents(`0\nTEXT\n8\n0\n10\n-100\n20\n50\n40\n5\n1\nABC\n72\n2\n11\n-80\n21\n50\n230\n${z}\n`);
    const t = (await dxf(mk(-1))).entities()[0] as CadText;
    expect(t.effectivePosition().x).toBeCloseTo(80);   // 0.802 は -80 のまま
    expect((await dxf(mk(1))).entities()[0].effectivePosition().x).toBeCloseTo(-80);
  });
  test('C6 有理スプライン: 結果は今までの式と同じで、制御点が多くても固まらない', () => {
    const props = new EntityProperties('0', null as any, '', -1);
    const mkSp = (n: number) => {
      const cp: Point2D[] = [], w: number[] = [], k: number[] = [];
      for (let i = 0; i < n; i++) { cp.push(new Point2D(i, (i * 7) % 5)); w.push(1 + (i % 3)); }
      for (let i = 0; i < n + 4; i++) k.push(Math.max(0, Math.min(n - 3, i - 3)));
      const sp = new CadSpline(3, 4, k, cp, [], props); sp.weights = w; return sp;
    };
    const small = mkSp(8), pts = SplineEvaluator.evaluate(small);
    for (const i of [0, 10, 33, 64]) {
      const t = Math.max(small.knots()[3], Math.min(small.knots()[8] - 1e-10, small.knots()[3] + (small.knots()[8] - small.knots()[3]) * i / 64));
      const ref = OldSpline.deBoorRational(3, small.knots(), small.controlPoints(), small.weights!, t);
      expect(pts[i].x).toBeCloseTo(ref.x, 9); expect(pts[i].y).toBeCloseTo(ref.y, 9);
    }
    const t0 = performance.now();
    expect(SplineEvaluator.evaluate(mkSp(20000)).length).toBe(20001);
    expect(performance.now() - t0).toBeLessThan(3000);   // 0.802 は約 21 秒
  });
  test('C8 DWG の展開は、出力がいっぱいになったら止まる', () => {
    const comp = new Uint8Array(8 * 1024 * 1024);   // 0 が続く (長さの符号が伸び続ける)
    const t0 = performance.now();
    try { DwgDecompressor.decompress(comp, 16); } catch { /* 途中で終わる入力として断ってもよい */ }
    expect(performance.now() - t0).toBeLessThan(1500);
  });
  test('C10 DWFx の XML: 「<」が続くだけの文字で 2 乗の時間にならない', () => {
    const t0 = performance.now();
    expect([...xmlTags('<'.repeat(60000))].length).toBe(0);   // 0.802 は 4 万字で 5 秒
    expect(performance.now() - t0).toBeLessThan(1500);
    expect([...xmlTags('<Path Data="M 0 0"/><x:y z=\'1\'>')].map(t => t.name)).toEqual(['Path', 'y']);
  });
});

describe('Office', () => {
  test('D4 RTF の閉じない「{」は、深さの上限で断る', async () => {
    await expect(OfficeCore.open(new File(['{\\rtf1' + '{'.repeat(RTF_GROUP_DEPTH + 10)], 'a.rtf'))).rejects.toThrow(/入れ子/);
    const ok: any = await OfficeCore.open(new File(['{\\rtf1\\ansi ' + '{'.repeat(50) + 'abc' + '}'.repeat(50) + '\\par}'], 'b.rtf'));
    expect(ok).toBeTruthy();
  });
});

describe('画像・データ', () => {
  test('A4 SVGZ: 接頭辞つきの svg は、「=」の前後に空白があっても SVG と認める', () => {
    const u = (s: string) => new TextEncoder().encode(s);
    expect(Svgz.looksSvg(u('<?xml version="1.0"?><p:svg xmlns:p = "http://www.w3.org/2000/svg">'))).toBe(true);   // 0.802 は false
    expect(Svgz.looksSvg(u('<p:svg xmlns:p="http://www.w3.org/2000/svg">'))).toBe(true);
    expect(Svgz.looksSvg(u('<p:svg xmlns:p="http://wwwXw3Yorg/2000/svg">'))).toBe(false);
    expect(Svgz.looksSvg(u('<p:svg xmlns:psss="http://www.w3.org/2000/svg">'))).toBe(false);
  });
  test('D1 TIFF: タイルを合わせた大きさが上限を超えるものは PDF に包まない', () => {
    // 無圧縮・幅 1000 × 高さ 1・タイル 幅 1 × 高さ 100 万 (各タイルのデータは 1 バイト)
    const W = 1000, n = W, tags: [number, number, number, number[]][] = [
      [256, 4, 1, [W]], [257, 4, 1, [1]], [258, 3, 1, [8]], [259, 3, 1, [1]], [262, 3, 1, [1]], [277, 3, 1, [1]],
      [322, 4, 1, [1]], [323, 4, 1, [1000000]], [324, 4, n, []], [325, 4, n, []]];
    const head = 8, dir = 2 + tags.length * 12 + 4, offArr = head + dir, cntArr = offArr + 4 * n, data = cntArr + 4 * n;
    const b = new Uint8Array(data + n), dv = new DataView(b.buffer);
    b[0] = 0x49; b[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, 8, true);
    dv.setUint16(8, tags.length, true);
    tags.forEach(([tag, type, count, v], i) => {
      const o = 10 + i * 12; dv.setUint16(o, tag, true); dv.setUint16(o + 2, type, true); dv.setUint32(o + 4, count, true);
      if (tag === 324) dv.setUint32(o + 8, offArr, true); else if (tag === 325) dv.setUint32(o + 8, cntArr, true);
      else if (type === 3) dv.setUint16(o + 8, v[0], true); else dv.setUint32(o + 8, v[0], true);
    });
    for (let i = 0; i < n; i++) { dv.setUint32(offArr + 4 * i, data + i, true); dv.setUint32(cntArr + 4 * i, 1, true); }
    const t0 = performance.now();
    expect(TiffPdf.wrap(b.buffer, 0)).toBeNull();   // 0.802 は 1 GB の PDF を組み立てた
    expect(performance.now() - t0).toBeLessThan(1500);
  });
  test('B1 IFC の材料が自分を指しても、要素の詳細が固まらない', () => {
    const self = Array(30).fill('#5').join(',');
    const text = "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n" +
      "#10=IFCWALL('g',$,'W',$,$,$,$,$,$);\n#5=IFCMATERIALLIST((" + self + "));\n#6=IFCRELASSOCIATESMATERIAL('g',$,$,$,(#10),#5);\n" +
      "#7=IFCMATERIAL('コンクリート');\n#8=IFCMATERIALLIST((#7,#7));\n#11=IFCWALL('h',$,'V',$,$,$,$,$,$);\n#9=IFCRELASSOCIATESMATERIAL('g',$,$,$,(#11),#8);\n" +
      'ENDSEC;\nEND-ISO-10303-21;\n';
    const m = new IfcModel(scanIfcText(text));
    const t0 = performance.now();
    m.detail(10);
    expect(performance.now() - t0).toBeLessThan(2000);   // 0.802 は 30^7 回
    const rows = m.detail(11).sections.flatMap(x => x.rows).filter(r => r.name === '材料');
    expect(rows.length).toBe(2);   // 同じ材料を 2 度並べたものは今までどおり 2 行
  });
  test('B2・B3 大きな LandXML: 面以外が上限を超える・区切りが来ないときは、ためずに案内を返す', async () => {
    const fake = (parts: () => Generator<string>, size: number) => ({
      size,
      stream: () => { const g = parts(); const enc = new TextEncoder(); return new ReadableStream<Uint8Array>({ pull(c) { const r = g.next(); if (r.done) c.close(); else c.enqueue(enc.encode(r.value)); } }); }
    }) as unknown as File;
    const chunk = '<CgPoint name="a">1 2 3</CgPoint>'.repeat(30000);   // 約 1 MB
    const a: any = await LandXmlDraw.scan(fake(function* () { yield '<LandXML>'; for (let i = 0; i < 140; i++) yield chunk; yield '</LandXML>'; }, 140e6), () => true, () => {});
    expect(a.over).toMatch(/大きすぎ/);
    const junk = 'x'.repeat(1024 * 1024);
    const t0 = performance.now();
    const b: any = await LandXmlDraw.scan(fake(function* () { yield '<LandXML><Pnts>'; for (let i = 0; i < 40; i++) yield junk; }, 40e6), () => true, () => {});
    expect(b.over).toMatch(/区切り/);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});
