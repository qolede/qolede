// 【追加 0.1086】代理図形 (proxy entity graphics、ODA の DWG 仕様書 5.4.1 の 29 章) を図形にする試験。
// 項目の並びは手で組み立てる (見本の図面はリポジトリに入れない)。DWG の見本があれば (QD_DWG_SAMPLES、既定は 1 つ上の samples\dwg)、
// MESH の代理図形が DXF の MESH と同じ範囲に出ることも確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadColor, CadHatch, CadLine, CadPolyline, CadText, CadXline, EntityProperties, ParseWarn } from '../../src/cad-engine/common/model';
import { looksLikeProxyGraphics, ProxyGfxType, proxyBytesFromDxf, proxyGraphicsEntities } from '../../src/cad-engine/common/proxy-graphics';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';

/** 項目を並べて代理図形のバイト列を作る */
class G {
  items: Uint8Array[] = [];
  add(type: number, body: (w: W) => void) { const w = new W(); body(w); const b = w.bytes(); const h = new W(); h.rl(b.length + 8); h.rl(type); this.items.push(new Uint8Array([...h.bytes(), ...b])); return this; }
  bytes() { const n = this.items.reduce((a, b) => a + b.length, 8); const h = new W(); h.rl(n); h.rl(this.items.length); return new Uint8Array([...h.bytes(), ...this.items.flatMap(x => [...x])]); }
}
class W {
  a: number[] = [];
  rl(v: number) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); this.a.push(...b); return this; }
  rd(v: number) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); this.a.push(...b); return this; }
  p3(x: number, y: number, z = 0) { return this.rd(x).rd(y).rd(z); }
  pus(s: string) { const n = s.length * 2 + 2; for (const c of s) { const k = c.charCodeAt(0); this.a.push(k & 255, k >> 8); } this.a.push(0, 0); for (let i = n; i % 4; i++) this.a.push(0); return this; }
  ps(s: string) { const b = new TextEncoder().encode(s); this.a.push(...b, 0); for (let i = b.length + 1; i % 4; i++) this.a.push(0); return this; }
  bytes() { return new Uint8Array(this.a); }
}
const base = () => new EntityProperties('2A', 'C-ALIN', CadColor.byIndex(3), 'DASHED', 0.35);
const pts = (e: CadPolyline) => e.vertices().map(v => [+v.point.x.toFixed(6), +v.point.y.toFixed(6)]);

describe('項目を図形にする', () => {
  test('折れ線・多角形 (塗りの入・切)・色の番号と真の色・線の太さ', () => {
    const g = new G()
      .add(ProxyGfxType.POLYLINE, w => w.rl(3).p3(0, 0).p3(10, 0).p3(10, 5))
      .add(ProxyGfxType.COLOR, w => w.rl(1))
      .add(ProxyGfxType.POLYGON, w => w.rl(3).p3(0, 0).p3(1, 0).p3(0, 1))
      .add(ProxyGfxType.FILL, w => w.rl(1))
      .add(ProxyGfxType.TRUECOLOR, w => w.rl(0xC2FF8000 | 0))
      .add(ProxyGfxType.LNWEIGHT, w => w.rl(50))
      .add(ProxyGfxType.POLYGON, w => w.rl(3).p3(5, 5).p3(6, 5).p3(5, 6));
    const out = proxyGraphicsEntities(g.bytes(), base())!;
    expect(out.length).toBe(3);
    const [a, b, c] = out as [CadPolyline, CadPolyline, CadHatch];
    expect(a).toBeInstanceOf(CadPolyline);
    expect(pts(a)).toEqual([[0, 0], [10, 0], [10, 5]]);
    expect(a.properties().color.aciIndex).toBe(3);   // 色の項目の前は図形の色
    expect(a.properties().layerName).toBe('C-ALIN');
    expect(a.properties().lineTypeName).toBe('DASHED');
    expect(b.closed()).toBe(true);
    expect(b.properties().color.aciIndex).toBe(1);
    expect(c).toBeInstanceOf(CadHatch);
    expect(c.properties().color.toHex()).toBe('#ff8000');
    expect(c.properties().lineWeightMm).toBeCloseTo(0.5);
  });
  test('色の番号 0 (ByBlock) と真の色の ByBlock は図形の色、0xC0 は ByLayer', () => {
    const g = new G()
      .add(ProxyGfxType.COLOR, w => w.rl(5)).add(ProxyGfxType.COLOR, w => w.rl(0)).add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 1))
      .add(ProxyGfxType.TRUECOLOR, w => w.rl(0xC1000000 | 0)).add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 1))
      .add(ProxyGfxType.TRUECOLOR, w => w.rl(0xC0000000 | 0)).add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 1));
    const out = proxyGraphicsEntities(g.bytes(), base())!;
    expect(out.map(e => e.properties().color.aciIndex)).toEqual([3, 3, 256]);
  });
  test('円・円弧 (法線が下向きなら時計回り)・3 点の円弧', () => {
    const g = new G()
      .add(ProxyGfxType.CIRCLE, w => w.p3(5, 5).rd(2).p3(0, 0, 1))
      .add(ProxyGfxType.ARC, w => w.p3(0, 0).rd(10).p3(0, 0, 1).p3(1, 0).rd(Math.PI / 2).rl(0))
      .add(ProxyGfxType.ARC, w => w.p3(0, 0).rd(10).p3(0, 0, -1).p3(1, 0).rd(Math.PI / 2).rl(0))
      .add(ProxyGfxType.ARC3PT, w => w.p3(10, 0).p3(0, 10).p3(-10, 0).rl(0));
    const [c, a1, a2, a3] = proxyGraphicsEntities(g.bytes(), base())! as [CadCircle, CadArc, CadArc, CadArc];
    expect(c).toBeInstanceOf(CadCircle);
    expect(c.radius()).toBeCloseTo(2);
    expect([a1.sa, a1.ea]).toEqual([0, 90]);
    // 法線 (0,0,-1) のまわりに 90° = 上から見て 0° から -90° (時計回り)
    expect(a2.sa).toBeCloseTo(-90);
    expect(a2.ea).toBeCloseTo(0);
    expect(a3).toBeInstanceOf(CadArc);
    expect(a3.radius()).toBeCloseTo(10);
    expect(a3.sa).toBeCloseTo(0);
    expect(a3.ea).toBeCloseTo(180);
  });
  test('Unicode の文字 2 (型 38): 位置・高さ・向き・裏返し', () => {
    const g = new G().add(ProxyGfxType.UTEXT2, w => {
      w.p3(100, 200).p3(0, 0, 1).p3(0, 1).pus('測点 No.1').rl(-1).rl(1).rd(3.5).rd(0.8).rd(0).rd(1);
      w.rl(0).rl(1).rl(0).rl(0).rl(0);   // 上下に裏返す
      w.rl(0).rl(0).rl(128).rl(0).pus('MS Gothic').pus('').pus('');
    });
    const [t] = proxyGraphicsEntities(g.bytes(), base())! as [CadText];
    expect(t).toBeInstanceOf(CadText);
    expect(t.text()).toBe('測点 No.1');
    expect(t.position().x).toBe(100);
    expect(t.height()).toBeCloseTo(3.5);
    expect(t.rotation()).toBeCloseTo(90);
    expect(t.widthFactor()).toBeCloseTo(0.8);
    expect(t.mirror).toBe(4);
  });
  test('コードページの文字 (型 10) は渡した解読器で読む', () => {
    const sjis = new Uint8Array([0x91, 0xaa, 0x93, 0x5f]);   // 「測点」の Shift_JIS
    const g = new G().add(ProxyGfxType.TEXT, w => { w.p3(0, 0).p3(0, 0, 1).p3(1, 0).rd(2).rd(1).rd(0); w.a.push(...sjis, 0); for (let i = 5; i % 4; i++) w.a.push(0); });
    const [t] = proxyGraphicsEntities(g.bytes(), base(), { decoder: new TextDecoder('shift_jis') })! as [CadText];
    expect(t.text()).toBe('測点');
  });
  test('変換 (PUSH_MODELXFORM) を重ね、POP で戻す', () => {
    const tr = (w: W, m: number[]) => { for (const v of m) w.rd(v); };
    const g = new G()
      .add(ProxyGfxType.PUSH_XFORM, w => tr(w, [2, 0, 0, 100, 0, 2, 0, 50, 0, 0, 1, 0, 0, 0, 0, 1]))   // 2 倍して (100, 50) へ
      .add(ProxyGfxType.PUSH_XFORM, w => tr(w, [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))     // 90° 回す
      .add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 0))
      .add(ProxyGfxType.CIRCLE, w => w.p3(1, 0).rd(1).p3(0, 0, 1))
      .add(ProxyGfxType.POP_XFORM, () => {})
      .add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 0))
      .add(ProxyGfxType.POP_XFORM, () => {})
      .add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 0));
    const [a, c, b, d] = proxyGraphicsEntities(g.bytes(), base())! as [CadPolyline, CadCircle, CadPolyline, CadPolyline];
    expect(pts(a)).toEqual([[100, 50], [100, 52]]);
    expect(c.center().x).toBeCloseTo(100);
    expect(c.center().y).toBeCloseTo(52);
    expect(c.radius()).toBeCloseTo(2);
    expect(pts(b)).toEqual([[100, 50], [102, 50]]);
    expect(pts(d)).toEqual([[0, 0], [1, 0]]);
  });
  test('面の組 (SHELL) は辺を 1 回ずつ引き、見えない辺は引かない', () => {
    const g = new G().add(ProxyGfxType.SHELL, w => {
      w.rl(4).p3(0, 0).p3(1, 0).p3(1, 1).p3(0, 1);
      w.rl(8).rl(3).rl(0).rl(1).rl(2).rl(3).rl(0).rl(2).rl(3);   // 三角形 2 つ (0-1-2・0-2-3)、辺 0-2 を分け合う
      w.rl(0x40);                                                // 辺の見え方を持つ
      for (const v of [0, 0, 0, 0, 1, 0]) w.rl(v);               // 2 つ目の三角形の 2-3 の辺 (4 番目) を隠す。0-2 は 1 つ目で引く
      w.rl(0).rl(0);
    });
    const out = proxyGraphicsEntities(g.bytes(), base())!;
    expect(out.every(e => e instanceof CadLine)).toBe(true);
    expect(out.length).toBe(4);   // 0-1・1-2・2-0・3-0 (2-3 は隠す)
  });
  test('XLINE・RAY', () => {
    const g = new G().add(ProxyGfxType.XLINE, w => w.p3(0, 0).p3(1, 1)).add(ProxyGfxType.RAY, w => w.p3(5, 0).p3(5, 1));
    const [x, r] = proxyGraphicsEntities(g.bytes(), base())! as [CadXline, CadXline];
    expect(x).toBeInstanceOf(CadXline);
    expect(r).toBeInstanceOf(CadXline);
  });
  test('壊れた項目から後ろは読まず、前までの図形を返す', () => {
    const g = new G().add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 0));
    const u = g.bytes();
    const bad = new Uint8Array(u.length + 8);
    bad.set(u);
    const dv = new DataView(bad.buffer);
    dv.setInt32(0, bad.length, true);
    dv.setInt32(4, 2, true);
    dv.setInt32(u.length, 999, true);   // 大きさが残りより大きい
    dv.setInt32(u.length + 4, ProxyGfxType.POLYLINE, true);
    ParseWarn.reset();
    const out = proxyGraphicsEntities(bad, base())!;
    expect(out.length).toBe(1);
    expect(ParseWarn.count).toBe(1);
  });
  test('点の数が残りより多い項目は読み飛ばす (確保の前に弾く)', () => {
    const g = new G().add(ProxyGfxType.POLYLINE, w => w.rl(0x7fffffff).p3(0, 0)).add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 0));
    ParseWarn.reset();
    const out = proxyGraphicsEntities(g.bytes(), base())!;
    expect(out.length).toBe(1);
    expect(ParseWarn.count).toBe(1);
  });
  test('頭が正しくなければ代理図形とみなさない', () => {
    expect(looksLikeProxyGraphics(new Uint8Array([1, 2, 3]))).toBe(false);
    expect(looksLikeProxyGraphics(new Uint8Array([100, 0, 0, 0, 1, 0, 0, 0]))).toBe(false);   // 全体の大きさがバイト列より大きい
    expect(proxyGraphicsEntities(new Uint8Array(4), base())).toBeNull();
  });
});

describe('DXF', () => {
  const hex = (u: Uint8Array) => [...u].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  test('92 の後ろの 310 の行をつなぐ (行の長さはばらばらでよい)', () => {
    const u = new G().add(ProxyGfxType.POLYLINE, w => w.rl(2).p3(0, 0).p3(1, 0)).bytes();
    const h = hex(u);
    const codes = [{ code: 100, value: 'AcDbEntity' }, { code: 92, value: String(u.length) }, { code: 310, value: h.slice(0, 40) }, { code: 310, value: h.slice(40) }, { code: 93, value: '0' }];
    expect([...proxyBytesFromDxf(codes)!]).toEqual([...u]);
    expect(proxyBytesFromDxf([{ code: 92, value: '2' }])).toBeNull();   // ハッチの境界の種類など、310 が続かない 92
  });
  test('ACAD_PROXY_ENTITY と知らない図形は代理図形で描く (押し出しで裏返さない)', async () => {
    const u = new G().add(ProxyGfxType.COLOR, w => w.rl(1)).add(ProxyGfxType.POLYLINE, w => w.rl(3).p3(0, 0).p3(10, 0).p3(10, 10)).bytes();
    const h = hex(u);
    const ent = (type: string) => ['0', type, '5', '2A', '100', 'AcDbEntity', '8', 'C-ALIN', '210', '0', '220', '0', '230', '-1', '92', String(u.length), '310', h, '93', '0'];
    const lines = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1027', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...ent('ACAD_PROXY_ENTITY'), ...ent('AECC_ALIGNMENT'), '0', 'ENDSEC', '0', 'EOF'];
    const buf = new TextEncoder().encode(lines.join('\n') + '\n');
    ParseWarn.reset();
    const doc: any = await DxfReader.parse(buf.buffer, 't.dxf');
    const es = doc.entities();
    expect(es.length).toBe(2);
    expect(pts(es[0])).toEqual([[0, 0], [10, 0], [10, 10]]);
    expect(es[0].properties().layerName).toBe('C-ALIN');
    expect(es[0].properties().color.aciIndex).toBe(1);
    expect(ParseWarn.proxies).toBe(2);
  });
});

describe('DWG の見本 (あれば)', () => {
  const DIR = process.env.QD_DWG_SAMPLES || path.resolve(__dirname, '../../../samples/dwg');
  const f = path.join(DIR, 'sample_AC1032.dwg');
  test.skipIf(!fs.existsSync(f))('sample_AC1032.dwg (ACadSharp の見本) の MESH 2 つを代理図形で描く', async () => {
    const b = fs.readFileSync(f);
    ParseWarn.reset();
    const doc: any = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'sample_AC1032.dwg');
    expect(ParseWarn.proxies).toBeGreaterThanOrEqual(2);
    const mesh = doc.entities().filter((e: any) => e.properties().handle === '343');
    expect(mesh.length).toBe(132);
  });
});
