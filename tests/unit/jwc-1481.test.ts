// 【追加 0.1481】DOS 版 Jw_cad の JWC の読み取り (src/cad-engine/jwc.ts、ezjww 0.7.14 の JWC の部分を TypeScript に移したもの)。
//   答え合わせ: 開発用に入れた ezjww 0.7.14 (npm、MIT) の readDxfDocument (用紙の mm) と、図形の数・種類・座標・大きさ・角度・文字・レイヤ名を比べる。
//   見本: cad-geometry-test-suite の q070.jwc と壊れた見本 (tests/fixtures/cgts-fetch.mjs が取ってくる。無ければ飛ばす)、
//   作り試験の小さな JWC (この中で組み立てる)。手元に見本のフォルダーがあれば JWC_SAMPLES=<フォルダー> で全部を比べる
//   (作者の PC の samples/jwc の 24 件で確かめた。リポジトリには入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, test } from 'vitest';
import { JwcReader } from '../../src/cad-engine/jwc';
import { CadArc, CadCircle, CadEllipse, CadLine, CadPoint, CadText } from '../../src/cad-engine/model';

const ez = createRequire(import.meta.url)('ezjww');
const ACI = [132, 18, 92, 52, 212, 170, 96, 10, 8];
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const angNear = (a: number, b: number) => { const d = (((a - b) % 360) + 540) % 360 - 180; return Math.abs(d) < 1e-6; };

/** ezjww と、移した読み取りの結果を比べる。違いの説明の配列 (同じなら空) */
function compare(u8: Uint8Array): { diffs: string[]; ezOk: boolean; ours: string | null; count: number; ezErr?: string } {
  let ref: any = null, ezErr = '';
  try { ref = ez.readDxfDocument(u8, { jwcCoordinates: 'paper_millimeters' }); } catch (e: any) { ezErr = String(e.message || e); }
  let shapes: any[] | null = null, ours: string | null = null;
  try {
    const h = JwcReader.readHeader(u8);
    shapes = JwcReader.normalize(h, JwcReader.readRecords(u8, h));
  } catch (e: any) { ours = String(e.message || e); }
  // 【ezjww と違う所】線種 11〜15 (ランダム線) は ezjww が読むのをやめるが、こちらは読む (jwc.ts の jwcStyle)
  if (!ref && shapes && /entity\.pen_style/.test(ezErr)) return { diffs: [], ezOk: false, ours: null, count: shapes.length, ezErr };
  if (!ref || !shapes) return { diffs: (!ref) === (!shapes) ? [] : ['片方だけ読めた: ezjww=' + (ezErr || 'ok') + ' / ts=' + (ours || 'ok')], ezOk: !!ref, ours, count: 0, ezErr };
  const diffs: string[] = [];
  const ents = ref.entities;
  if (ents.length !== shapes.length) diffs.push('数 ' + ents.length + ' / ' + shapes.length);
  const layerNames = ref.layers.map((l: any) => l.name);
  for (let i = 0; i < Math.min(ents.length, shapes.length) && diffs.length < 20; i++) {
    const e = ents[i], s = shapes[i], bad = (what: string) => diffs.push(i + ' ' + e.type + ' ' + what + ' ' + JSON.stringify(e).slice(0, 200) + ' / ' + JSON.stringify(s).slice(0, 200));
    if (s.kind !== 'temp' && e.color !== ACI[s.color - 1]) bad('色');
    if (e.layer !== layerNames[s.group * 16 + s.layer]) bad('レイヤ');
    switch (e.type) {
      case 'LINE':
        if (s.kind !== 'line' || ![near(e.x1, s.x1), near(e.y1, s.y1), near(e.x2, s.x2), near(e.y2, s.y2)].every(Boolean)) bad('線');
        break;
      case 'POINT':
        if ((s.kind !== 'point' && s.kind !== 'temp') || !near(e.x, s.x) || !near(e.y, s.y)) bad('点');
        break;
      case 'CIRCLE':
        if (s.kind !== 'arc' || !s.full || s.flatness !== 1 || !near(e.center_x, s.cx) || !near(e.center_y, s.cy) || !near(e.radius, s.r)) bad('円');
        break;
      case 'ARC':
        if (s.kind !== 'arc' || s.full || s.flatness !== 1 || !near(e.center_x, s.cx) || !near(e.center_y, s.cy) || !near(e.radius, s.r) || !angNear(e.start_angle, s.start) || !angNear(e.end_angle, s.start + s.sweep)) bad('円弧');
        break;
      case 'ELLIPSE': {
        const t = s.tilt * Math.PI / 180;
        const okAxis = near(e.major_axis_x, s.r * Math.cos(t), 1e-6) && near(e.major_axis_y, s.r * Math.sin(t), 1e-6);
        const sweep = e.end_param - e.start_param;
        if (s.kind !== 'arc' || !near(e.center_x, s.cx) || !near(e.center_y, s.cy) || !okAxis || !near(e.minor_ratio, s.flatness)
          || (!s.full && !angNear(e.start_param * 180 / Math.PI, s.start)) || !near(sweep * 180 / Math.PI, s.sweep, 1e-6)) bad('楕円');   // 閉じた楕円の始まりは使わない
        break;
      }
      case 'TEXT':
        if (s.kind !== 'text' || !near(e.x, s.x1) || !near(e.y, s.y1) || !near(e.height, s.sizeY) || !near(e.width_factor, s.sizeX / s.sizeY) || !angNear(e.rotation, s.angle)
          || e.content !== s.content.replace(/\r\n/g, '\\P')) bad('文字');
        break;
      default: bad('知らない種類');
    }
  }
  return { diffs, ezOk: true, ours, count: shapes.length };
}

// ---- 小さな JWC を組み立てる (見出し 2,421 バイトの作り。JWC_FORMAT.md の並び) ----
function makeJwc(o: { lines?: Array<[number, number, number, number, number, number, number]>; arcs?: Array<{ c: [number, number]; r: number; fl: number; s: number; e: number; t: number; style?: number; color?: number; layer?: number }>;
  texts?: Array<{ s: [number, number]; e: [number, number]; preset: number; layer: number; bytes: number[] }>; points?: Array<[number, number, number, number]>;
  temps?: Array<[number, number, number]>; paper?: number; write?: number; hiddenLayer?: number; layerName?: [number, string] } = {}) {
  const lines = o.lines || [], arcs = o.arcs || [], texts = o.texts || [], points = o.points || [], temps = o.temps || [];
  const pool: number[] = [];
  const refs: number[] = [];
  for (const t of texts) { refs.push(0x40000000 + pool.length); pool.push(...t.bytes, 0); }
  const head = new Uint8Array(2421);
  const sig = 'jw_cad(c)data.......a.f.m...............';
  for (let i = 0; i < sig.length; i++) head[i] = sig.charCodeAt(i);
  const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) head[at + i] = s.charCodeAt(i); };
  for (const at of [199, 399, 599, 799]) head[at] = 10;
  const csv0 = [lines.length, arcs.length, texts.length, points.length, temps.length, 3, 2, 1, 1, 1, o.write ?? 0, o.paper ?? 3, 2, 1, 0, 0, 5, 10, 0, 1, 2, 3, 4, 5, 6, 5, 5, 259, 0, 0, 518, 0];
  put(200, csv0.join(','));
  put(400, '0.5,0.0,3.0,15.0,1,1,0,0,0,2,0.0,0.0,0.0,0.0,0.0,0.0,0,0,0,1000.000,100.000,200.000,300.000,400.000,500.000,0,0,1');
  const hex = (v: number) => v.toString(16).padStart(4, '0');
  put(600, '4000:0000,' + hex(0x4000 + (pool.length >> 16)) + ':' + hex(pool.length & 0xFFFF) + ',0,0,1,0,0,1,0,0,1,0,0,1,0,0,1,36,-23.45,1.5,0,-1,14,0');
  const dv = new DataView(head.buffer);
  temps.forEach(([x, y, lay], i) => { dv.setFloat32(800 + (i + 1) * 4, x, true); dv.setFloat32(1204 + (i + 1) * 4, y, true); head[1608 + i + 1] = lay; });
  // 文字の大きさ 0〜10: 色 2。1〜10 は、幅 3.0・高さ 3.0 mm・間隔 0
  dv.setUint16(1709, 2, true);   // 0 番 (自由な大きさ) は色だけ
  for (let i = 1; i <= 10; i++) { dv.setUint16(1709 + 2 * i, 2, true); dv.setUint16(1709 + 22 + 2 * i, 30, true); dv.setUint16(1709 + 44 + 2 * i, 30, true); }
  for (let g = 0; g < 16; g++) dv.setFloat32(1797 + 4 * g, 1, true);
  for (let i = 0; i < 272; i++) { head[1861 + i] = 1; head[1861 + 272 + i] = 1; }
  if (o.hiddenLayer !== undefined) head[1861 + 272 + 16 + o.hiddenLayer] = 0;
  for (let g = 0; g < 16; g++) head[1861 + 544 + g] = g << 4;
  const body: number[] = [];
  const f32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); body.push(...b); };
  const u16 = (v: number) => body.push(v & 255, v >> 8);
  const u32 = (v: number) => body.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24);
  for (const [x1, y1, x2, y2, style, color, layer] of lines) { f32(x1); f32(y1); f32(x2); f32(y2); body.push(style, color, layer, 0); u16(0); }
  for (const a of arcs) { f32(a.c[0]); f32(a.c[1]); f32(a.r); u16(a.fl); u32(Math.round(a.s * 65536)); u32(Math.round(a.e * 65536)); u32(Math.round(a.t * 65536)); body.push(a.style ?? 1, a.color ?? 1, a.layer ?? 0, 0); u16(0); }
  texts.forEach((t, i) => { f32(t.s[0]); f32(t.s[1]); f32(t.e[0]); f32(t.e[1]); u32(refs[i]); body.push(t.preset, t.layer); u16(0); });
  body.push(...pool);
  for (const [x, y, layer, color] of points) { f32(x); f32(y); body.push(layer, color); u16(0); }
  const names = new Uint8Array(2304);
  if (o.layerName) { const [idx, s] = o.layerName; for (let i = 0; i < s.length; i++) names[idx * 8 + i] = s.charCodeAt(i); }
  const out = new Uint8Array(2421 + body.length + 2304);
  out.set(head); out.set(body, 2421); out.set(names, 2421 + body.length);
  return out;
}

describe('ezjww と同じに読む (組み立てた JWC)', () => {
  test('線・円・円弧・楕円・文字・点・仮点', () => {
    const u8 = makeJwc({
      lines: [[10, 20, 300, 200, 1, 2, 0x01], [0, 0, 518, 366, 0x12, 5, 0x23]],
      arcs: [{ c: [259, 183], r: 50, fl: 10000, s: 0, e: 0, t: 0 }, { c: [100, 100], r: 20, fl: 10000, s: 30, e: 120, t: 15 },
        { c: [200, 100], r: 30, fl: 5000, s: 10, e: 200, t: 30 }, { c: [300, 100], r: 10, fl: 20000, s: 0, e: 360, t: 0 },
        { c: [400, 100], r: 15, fl: 10000, s: -30, e: 400, t: 0 }],
      texts: [{ s: [50, 50], e: [80, 60], preset: 3, layer: 0x02, bytes: [0x41, 0x42, 0x83, 0x41] }, { s: [60, 70], e: [90, 70], preset: 0, layer: 0x02, bytes: [0x31, 0x32, 0x33] }],
      points: [[5, 6, 0x01, 3]], temps: [[7, 8, 0x10]]
    });
    const r = compare(u8);
    expect(r.diffs).toEqual([]);
    expect([r.ezOk, r.ours]).toEqual([true, null]);
    expect(r.count).toBe(11);
  });
  test('2,389 バイトの見出し (縮尺が u16) も読める', () => {
    // 署名の 22 バイト目を '.' にし、縮尺の表を 32 バイト詰める
    const a = makeJwc({ lines: [[1, 2, 3, 4, 1, 1, 0]] });
    const b = new Uint8Array(a.length - 32);
    b.set(a.subarray(0, 1797));
    b[22] = 0x2E;
    for (let g = 0; g < 16; g++) new DataView(b.buffer).setUint16(1797 + 2 * g, 50, true);
    b.set(a.subarray(1797 + 64), 1797 + 32);
    expect(compare(b).diffs).toEqual([]);
    const h = JwcReader.readHeader(b);
    expect(h.profile).toBe('fixed2389_u16scale_v1');
    expect(h.groups[0].scale).toBe(50);
  });
  test('作りの違うものは ezjww と同じく読めない (後ろに余分なバイト・知らない線色・空の文字に基線)', () => {
    const good = makeJwc({ lines: [[1, 2, 3, 4, 1, 1, 0]] });
    const tail = new Uint8Array(good.length + 1); tail.set(good);
    const badColor = makeJwc({ lines: [[1, 2, 3, 4, 1, 10, 0]] });
    const emptyText = makeJwc({ texts: [{ s: [1, 1], e: [5, 1], preset: 1, layer: 0, bytes: [] }] });
    for (const u8 of [tail, badColor, emptyText]) {
      const r = compare(u8);
      expect(r.ezOk).toBe(false);
      expect(r.ours).not.toBeNull();
      expect(r.diffs).toEqual([]);
    }
  });
});

describe('ezjww と違う所: ランダム線と倍長線種', () => {
  test('線種 11〜15 は読んで実線、16〜19 は JWW の倍長線種 (ezjww は 11〜15 で読むのをやめる)', async () => {
    const u8 = makeJwc({ lines: [[0, 0, 10, 0, 11, 1, 0], [0, 1, 10, 1, 15, 1, 0], [0, 2, 10, 2, 16, 1, 0], [0, 3, 10, 3, 19, 1, 0], [0, 4, 10, 4, 0x23, 1, 0]] });
    const r = compare(u8);
    expect(r.ezErr).toMatch(/pen_style/);
    expect(r.count).toBe(5);
    const doc: any = await JwcReader.parse(u8.buffer);
    expect(doc._paperLayouts[0].entitiesArr.map((e: any) => e._props.lineTypeName)).toEqual(['', '', 'JWW_W6', 'JWW_W9', 'JWW_DOT2']);
  });
  test('線種の下位 4 ビットが 10 以上でランダム線でもないものは読まない', () => {
    expect(() => { const u8 = makeJwc({ lines: [[0, 0, 10, 0, 0x1A, 1, 0]] }); const h = JwcReader.readHeader(u8); JwcReader.readRecords(u8, h); }).toThrow(/線種/);
  });
});

describe('JWW と同じ描き方の図面にする', () => {
  test('用紙 1 枚に並べ、線色は JWW と同じ、仮点は描かない', async () => {
    const u8 = makeJwc({ lines: [[0, 0, 518, 0, 2, 3, 0x01]], points: [[10, 10, 0x01, 2]], temps: [[7, 8, 0x01]], paper: 3, layerName: [1, 'WALL'] });
    const doc: any = await JwcReader.parse(u8.buffer);
    expect(doc._paperLayouts.length).toBe(1);
    const pl = doc._paperLayouts[0];
    expect([pl.paperW, pl.paperH]).toEqual([420, 297]);
    const ents = pl.entitiesArr;
    expect(ents.filter((e: any) => e instanceof CadPoint).length).toBe(1);
    const ln = ents.find((e: any) => e instanceof CadLine);
    expect(ln.startPt.x).toBeCloseTo(-210, 6);
    expect(ln.endPt.x).toBeCloseTo(210, 6);
    expect(ln._props.layerName).toBe('0-1 WALL');
    expect(ln._props.lineTypeName).toBe('JWW_DOT1');
    expect(doc._lineTypes.JWW_DOT1).toEqual([1.25, -1.25]);
    expect(ln._props.lineWeightMm).toBe(0.25);
    expect(doc._jww.paper).toBe('A3');
    expect(doc.header().variable('$JWCPROFILE')).toBe('fixed2421_csv32_v1');
  });
  test('円弧・楕円・文字の種類', async () => {
    const u8 = makeJwc({
      arcs: [{ c: [259, 183], r: 50, fl: 10000, s: 0, e: 0, t: 0 }, { c: [100, 100], r: 20, fl: 10000, s: 30, e: 120, t: 15 }, { c: [200, 100], r: 30, fl: 5000, s: 10, e: 200, t: 30 }],
      texts: [{ s: [50, 50], e: [80, 50], preset: 3, layer: 0, bytes: [0x83, 0x41, 0x83, 0x43] }]
    });
    const doc: any = await JwcReader.parse(u8.buffer);
    const ents = doc._paperLayouts[0].entitiesArr;
    expect(ents.map((e: any) => e.constructor.name)).toEqual([CadCircle.name, CadArc.name, CadEllipse.name, CadText.name]);
    const arc = ents[1];
    expect(arc.startAngle()).toBeCloseTo(45, 4);   // 傾き 15° を始まりに足す
    expect(ents[3].text()).toBe('アイ');
  });
  test('非表示のレイヤは隠す。書込みレイヤは隠さない', async () => {
    const hidden = await JwcReader.parse(makeJwc({ lines: [[0, 0, 10, 0, 1, 1, 0x02]], hiddenLayer: 2 }).buffer) as any;
    expect(hidden.layers()['0-2'].visible).toBe(false);
    const write = await JwcReader.parse(makeJwc({ lines: [[0, 0, 10, 0, 1, 1, 0x02]], hiddenLayer: 2, write: 0x02 }).buffer) as any;
    expect(write.layers()['0-2'].visible).toBe(true);
  });
  test('改行のある文字は行ごとに分ける', async () => {
    const doc: any = await JwcReader.parse(makeJwc({ texts: [{ s: [50, 50], e: [80, 50], preset: 3, layer: 0, bytes: [0x41, 0x0D, 0x0A, 0x42] }] }).buffer);
    const ts = doc._paperLayouts[0].entitiesArr.filter((e: any) => e instanceof CadText);
    expect(ts.map((t: any) => t.text())).toEqual(['A', 'B']);
    expect(ts[1].position().y).toBeCloseTo(ts[0].position().y - 3 * 1.5, 6);
  });
  test('中身が JWW なら JWW として読む', async () => {
    // JWW の読み取りに渡る (JWC の見分けの知らせにならない)
    const err = await JwcReader.parse(new TextEncoder().encode('JwwData.').buffer).then(() => null, (e: Error) => e);
    expect(err).not.toBeNull();
    expect(String(err!.message)).not.toMatch(/JWC/);
  });
});

const CG = path.resolve(__dirname, '../fixtures/cgts/jww');
describe.skipIf(!fs.existsSync(path.join(CG, 'q070.jwc')))('cad-geometry-test-suite の JWC', () => {
  test('q070.jwc は ezjww と同じ', () => {
    const r = compare(new Uint8Array(fs.readFileSync(path.join(CG, 'q070.jwc'))));
    expect(r.diffs).toEqual([]);
    expect(r.count).toBeGreaterThan(0);
  });
  test('corrupt_unsupported_jwc.jwc はどちらも読めない', () => {
    const r = compare(new Uint8Array(fs.readFileSync(path.join(CG, 'corrupt_unsupported_jwc.jwc'))));
    expect(r.ezOk).toBe(false);
    expect(r.ours).not.toBeNull();
  });
});

const SAMPLES = process.env.JWC_SAMPLES;
describe.skipIf(!SAMPLES)('手元の JWC 見本 (JWC_SAMPLES)', () => {
  const names = SAMPLES ? fs.readdirSync(SAMPLES).filter(n => /\.jwc$/i.test(n)).sort() : [];
  for (const n of names) {
    test(n, async () => {
      const u8 = new Uint8Array(fs.readFileSync(path.join(SAMPLES!, n)));
      const r = compare(u8);
      expect(r.diffs).toEqual([]);
      if (r.ezOk || r.ours === null) {
        const doc: any = await JwcReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
        const ents = doc._paperLayouts.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc.entities();
        expect(ents.length).toBeGreaterThan(0);
      }
    });
  }
});
