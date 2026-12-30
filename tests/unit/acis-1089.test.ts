// 【追加 0.1089】ACIS (3D のソリッド・リージョン・ボディの形) を読み、辺を描く (cad-engine/acis.ts) の試験。
// 形は手で組み立てる (見本の図面はリポジトリに入れない)。見本があれば (QD_ACIS_SAMPLES = acad-ts の samples の置き場)、
// 同じ図面の R14〜R2010 の DWG と R2000〜R2018 の DXF で、立体 3 つの辺が同じに出るかを比べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { acisReveal, acisWireframe, isSab, parseAcis, parseSab, parseSat } from '../../src/cad-engine/common/acis';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadCircle, CadLine, EntityProperties, ParseWarn } from '../../src/cad-engine/common/model';

const props = () => new EntityProperties();
/** 線 1 本 (0,0,0)→(5,0,0) と、中心 (0,0,0) 半径 2 の円 1 つ。立体の変換で (10,20) へ動かす */
const SAT = [
  '700 0 1 0',
  '@7 unknown 14 ACIS 7.0 NT 24 Mon Jan 01 00:00:00 2000',
  '1 9.9999999999999995e-07 1e-10',
  'body $-1 -1 $-1 $1 $-1 $1 #',
  'transform $-1 -1 1 0 0 0 1 0 0 0 1 10 20 0 1 no_rotate no_reflect no_shear #',
  'edge $-1 -1 $-1 $3 0 $4 5 $-1 $5 forward @7 unknown #',
  'vertex $-1 -1 $-1 $2 $6 #',
  'vertex $-1 -1 $-1 $2 $7 #',
  'straight-curve $-1 -1 $-1 0 0 0 1 0 0 I I #',
  'point $-1 -1 $-1 0 0 0 #',
  'point $-1 -1 $-1 5 0 0 #',
  'edge $-1 -1 $-1 $9 0 $9 6.2831853071795862 $-1 $10 forward @7 unknown #',
  'vertex $-1 -1 $-1 $8 $11 #',
  'ellipse-curve $-1 -1 $-1 0 0 0 0 0 1 2 0 0 1 I I #',
  'point $-1 -1 $-1 2 0 0 #',
  'End-of-ACIS-data ',
].join('\n');

/** 同じ形の SAB (バイナリ) を組み立てる */
function sab() {
  const a: number[] = [];
  const u32 = (v: number) => { for (let i = 0; i < 4; i++) a.push((v >>> (8 * i)) & 255); };
  const f64 = (v: number) => a.push(...new Uint8Array(new Float64Array([v]).buffer));
  const s = (tag: number, t: string) => { a.push(tag, t.length); for (const c of t) a.push(c.charCodeAt(0)); };
  const p = (n: number) => { a.push(0x0c); const b = new Uint8Array(new Int32Array([n]).buffer); a.push(...b); };
  const i = (n: number) => { a.push(0x04); a.push(...new Uint8Array(new Int32Array([n]).buffer)); };
  const d = (n: number) => { a.push(0x06); f64(n); };
  const v3 = (x: number, y: number, z: number) => { a.push(0x13); f64(x); f64(y); f64(z); };
  const name = (t: string) => { const ps = t.split('-'); ps.forEach((x, k) => s(k === ps.length - 1 ? 0x0d : 0x0e, x)); };
  for (const c of 'ACIS BinaryFile') a.push(c.charCodeAt(0));
  u32(21800); u32(0); u32(1); u32(0);
  s(0x07, 'unknown'); s(0x07, 'ACIS 218.00 NT'); s(0x07, 'Mon Jan 01 00:00:00 2000');
  d(1); d(1e-6); d(1e-10);
  const end = () => a.push(0x11);
  name('body'); p(-1); i(-1); p(-1); p(1); p(-1); p(1); end();
  name('transform'); p(-1); i(-1); for (const x of [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 20, 0, 1]) d(x); a.push(0x0a, 0x0a, 0x0a); end();
  name('edge'); p(-1); i(-1); p(-1); p(3); d(0); p(4); d(5); p(-1); p(5); a.push(0x0b); s(0x07, 'unknown'); end();
  name('vertex'); p(-1); i(-1); p(-1); p(2); p(6); end();
  name('vertex'); p(-1); i(-1); p(-1); p(2); p(7); end();
  name('straight-curve'); p(-1); i(-1); p(-1); v3(0, 0, 0); v3(1, 0, 0); a.push(0x0f); end();
  name('point'); p(-1); i(-1); p(-1); v3(0, 0, 0); end();
  name('point'); p(-1); i(-1); p(-1); v3(5, 0, 0); end();
  name('edge'); p(-1); i(-1); p(-1); p(9); d(0); p(9); d(2 * Math.PI); p(-1); p(10); a.push(0x0b); s(0x07, 'unknown'); end();
  name('vertex'); p(-1); i(-1); p(-1); p(8); p(11); end();
  name('ellipse-curve'); p(-1); i(-1); p(-1); v3(0, 0, 0); v3(0, 0, 1); v3(2, 0, 0); d(1); end();
  name('point'); p(-1); i(-1); p(-1); v3(2, 0, 0); end();
  name('End-of-ACIS-data');
  return Uint8Array.from(a);
}

function check(ents: any[]) {
  const lines = ents.filter(e => e instanceof CadLine), circles = ents.filter(e => e instanceof CadCircle);
  expect(lines.length).toBe(1);
  expect(circles.length).toBe(1);
  const l = lines[0];
  expect([l.start().x, l.start().y, l.end().x, l.end().y].map(v => +v.toFixed(6))).toEqual([10, 20, 15, 20]);
  const c = circles[0];
  expect([c.center().x, c.center().y, c.radius()].map(v => +v.toFixed(6))).toEqual([10, 20, 2]);
}

describe('ACIS (0.1089)', () => {
  test('SAT の隠した文字は同じ関数で戻る (0x21〜0x7E を 0x9F から引く)', () => {
    expect(acisReveal(acisReveal('body $-1 #'))).toBe('body $-1 #');
    expect(acisReveal('\t')).toBe(' ');
  });
  test('SAT: 線と円を立体の変換で動かして描く', () => {
    const doc = parseSat(SAT)!;
    expect(doc.version).toBe(700);
    check(acisWireframe(doc, props()));
  });
  test('SAB: 同じ形を同じに描く', () => {
    const u = sab();
    expect(isSab(u)).toBe(true);
    const doc = parseSab(u)!;
    expect(doc.binary).toBe(true);
    check(acisWireframe(doc, props()));
    check(acisWireframe(parseAcis(u)!, props()));
  });
  test('古い SAT (R14 の 106): 変換の後ろの 0・1 の数を倍率と取り違えない', () => {
    const old = SAT.replace(/^700 0 1 0\n@7.*\n/, '106 0 1 0\n').replaceAll('$-1 -1 ', '$-1 ')
      .replace('transform $-1 1 0 0 0 1 0 0 0 1 10 20 0 1 no_rotate no_reflect no_shear #', 'transform $-1 1 0 0 0 1 0 0 0 1 10 20 0 1 0 0 0 #')
      .replaceAll(' forward @7 unknown #', ' 0 #');
    check(acisWireframe(parseSat(old)!, props()));
  });
  test('DXF: 3DSOLID の 1 の行 (隠した SAT) を描き、描けない立体には数えない', async () => {
    const hidden = SAT.split('\n').map(l => acisReveal(l));
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', '3DSOLID', '5', 'A0', '8', '0', '100', 'AcDbModelerGeometry', '70', '1',
      ...hidden.flatMap(l => ['1', l]), '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
    ParseWarn.reset();
    const b = new TextEncoder().encode(dxf);
    const doc: any = await DxfReader.parse(b.buffer, 'a.dxf');
    check(doc.entities());
    expect(ParseWarn.solids).toBe(0);
  });
  test('辺の無い形 (中身が空) は描けない立体に数える', async () => {
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', '3DSOLID', '5', 'A0', '8', '0', '70', '1', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
    ParseWarn.reset();
    await DxfReader.parse(new TextEncoder().encode(dxf).buffer, 'b.dxf');
    expect(ParseWarn.solids).toBe(1);
  });
  test('壊れた SAB は例外にせず null か RangeError', () => {
    const u = sab().slice(0, 120);
    expect(() => { try { parseSab(u); } catch (e) { if (!(e instanceof RangeError)) throw e; } }).not.toThrow();
  });

  const dir = process.env.QD_ACIS_SAMPLES;
  test.skipIf(!dir)('見本: DWG (R14〜R2010)・DXF (R2000〜R2018) で立体 3 つの辺が同じ', async () => {
    const files = fs.readdirSync(dir!).filter(f => /^sample_AC10(14|15|18|21|24)\.dwg$|^sample_AC10\d\d_(ascii|binary)\.dxf$/.test(f) && !/AC1009/.test(f));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const b = fs.readFileSync(path.join(dir!, f));
      const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
      ParseWarn.reset();
      const doc: any = f.endsWith('.dwg') ? await DwgReader.parse(ab, f) : await DxfReader.parse(ab, f);
      const got: Record<string, string> = {};
      for (const h of ['D65', 'D69', 'D6A']) {
        const g = doc.entities().filter((e: any) => String(e.properties().handle).toUpperCase() === h);
        const xs = g.flatMap((e: any) => [e.start().x, e.end().x]), ys = g.flatMap((e: any) => [e.start().y, e.end().y]);
        got[h] = g.length + ' ' + [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(v => v.toFixed(3)).join(' ');
      }
      expect(got, f).toEqual({ D65: '12 15.277 -223.350 20.277 -218.350', D69: '7 21.772 -223.791 28.199 -217.009', D6A: '15 29.668 -222.100 33.704 -218.115' });
      expect(ParseWarn.solids, f).toBe(0);
    }
  }, 120000);
});
