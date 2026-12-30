// @vitest-environment happy-dom
// 【追加 0.4461】69 回目のコード全体レビュー (誤り・安定 1/2)。
// R1 壊れた楕円弧の媒介変数で止まる所 (JWW の立体・地図に重ねる)、R2 大きすぎる PNG の縮小画像、R3 DIB の色の表と BI_BITFIELDS
import { describe, expect, test } from 'vitest';
import { CadDocument, CadEllipse, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import type { Jww25d } from '../../src/cad-engine/jww/solid25d';
import { dibToRgba, dxfThumbFromTail, readDwgThumb } from '../../src/cad-engine/common/thumb';
import { CadGeo, GEO_AS_IS } from '../../src/app/formats/geo/cad-geo';
import { ascii, base, buf, d, dw, header, newClass, text, w } from './jww-make';

const TAU = Math.PI * 2;
const ell = (sp: number, ep: number) => new CadEllipse(new Point2D(0, 0), new Point2D(10, 0), 0.5, sp, ep, EntityProperties.defaults());

describe('R1 楕円弧の壊れた媒介変数', () => {
  test('普通の値はそのまま (負の始め・1 周ちょうど・逆向きも)', () => {
    for (const [s, e] of [[0, TAU], [-Math.PI / 2, Math.PI / 2], [1, 0.5], [3, 3 + TAU], [-6, 6]]) {
      const x = ell(s, e);
      expect([x.startParam(), x.endParam()]).toEqual([s, e]);
    }
  });
  test('数でない値は全体の楕円、1 周を超える幅は 1 周、大きな始めは 0〜2π の中に寄せる', () => {
    expect([ell(NaN, 1).startParam(), ell(NaN, 1).endParam()]).toEqual([0, TAU]);
    expect([ell(0, Infinity).startParam(), ell(0, Infinity).endParam()]).toEqual([0, TAU]);
    const a = ell(0, 1e12);
    expect(a.endParam() - a.startParam()).toBeCloseTo(TAU, 9);
    const b = ell(1e18, 1e18 + 1);
    expect(Math.abs(b.startParam())).toBeLessThan(TAU);
    expect(b.endParam() - b.startParam()).toBeLessThanOrEqual(TAU);
    const c = ell(5, 5 - 1e9);
    expect(c.endParam() - c.startParam()).toBeCloseTo(TAU, 9);
  });

  // JWW の楕円弧 (扁平率が 1 でない円弧) に 2.5D の高さの文字を付ける
  function list(items: Array<[string, number[]]>) {
    const out: number[] = [...w(items.length)];
    const cls = new Map<string, number>();
    let n = 0;
    for (const [name, body] of items) {
      const c = cls.get(name);
      if (c === undefined) { out.push(...newClass(name)); cls.set(name, ++n); } else out.push(...w(0x8000 | c));
      out.push(...body);
      n++;
    }
    return out;
  }
  const flagged = (b: number[], flag: number) => { const x = b.slice(); x[x.length - 2] = flag & 255; x[x.length - 1] = flag >> 8; return x; };
  const label = (s: string, x: number, y: number) => ['CDataMoji', text(ascii(s), { x, y, base: flagged(base({ layer: 0, color: 5 }), 0x8000) })] as [string, number[]];
  const arc = (a0: number, span: number) => ['CDataEnko', [...base({ layer: 0 }), ...d(10), ...d(10), ...d(5), ...d(a0), ...d(span), ...d(0), ...d(0.5), ...dw(0)]] as [string, number[]];
  test.each([[0, 1e12], [1e300, 2], [0, Infinity], [1e18, 1], [0, -1e12]])('JWW の楕円弧 (始め %d・幅 %d) の立体の線が終わる', async (a0, span) => {
    const t = performance.now();
    const doc = await JwwReader.parse(buf([...header(600, { scale: new Array(16).fill(100) }), ...list([arc(a0, span), label('1,2', 10, 10)]), ...w(0)]), 'd.jww');
    const r = doc._jww?.d25 as Jww25d | undefined;
    expect(performance.now() - t).toBeLessThan(5000);
    expect(r).toBeTruthy();
    // 1 周 48 本 × 高さ 2 つ + 縦の線
    expect(r!.layers[0].segs.length / 6).toBeLessThanOrEqual(48 * 2 + 6);
  }, 10000);
  test('地図に重ねる線 (CadGeo.lines) は、作った後に壊れた値でも 1 周まで', () => {
    const e = ell(0, 1);
    (e as unknown as { ep: number }).ep = 1e12;   // 読み取りを通らずに来た値 (コンストラクターの直しの外)
    const doc = new CadDocument({}, {}, {}, [e], [], {});
    const r = CadGeo.lines(doc, GEO_AS_IS, 1e6);
    const n = [...r.byLayer.values()].flat(2).length;
    expect(n).toBeGreaterThan(8);
    expect(n).toBeLessThanOrEqual(73);   // 5° ずつで 1 周 = 72 本
  });
});

/** 頭 40 バイトの DIB を作る */
function dib(opt: { hs?: number; w: number; h: number; bpp: number; comp?: number; used?: number; masks?: number[]; pal?: number[]; pix: number[] }) {
  const hs = opt.hs ?? 40, extra = opt.comp === 3 && hs === 40 ? 12 : 0, pal = opt.pal || [];
  const b = new Uint8Array(hs + extra + pal.length + opt.pix.length), v = new DataView(b.buffer);
  v.setUint32(0, hs, true); v.setInt32(4, opt.w, true); v.setInt32(8, opt.h, true); v.setUint16(12, 1, true); v.setUint16(14, opt.bpp, true);
  v.setUint32(16, opt.comp ?? 0, true); v.setUint32(32, opt.used ?? 0, true);
  if (opt.masks) opt.masks.forEach((m, i) => v.setUint32(40 + i * 4, m, true));
  b.set(pal, hs + extra); b.set(opt.pix, hs + extra + pal.length);
  return b;
}
const px = (t: ReturnType<typeof dibToRgba>) => Array.from(t!.rgba);

describe('R3 DIB の色の表と BI_BITFIELDS', () => {
  test('24 ビットでも biClrUsed の色の表を飛ばす', () => {
    const t = dibToRgba(dib({ w: 1, h: 1, bpp: 24, used: 2, pal: [1, 2, 3, 0, 4, 5, 6, 0], pix: [10, 20, 30, 0] }));
    expect(px(t)).toEqual([30, 20, 10, 255]);
  });
  test('V5 (124 バイト) の頭の BI_BITFIELDS は、頭の中の印を使う (後ろに 12 バイトは無い)', () => {
    const t = dibToRgba(dib({ hs: 124, w: 2, h: 1, bpp: 32, comp: 3, masks: [0xFF0000, 0xFF00, 0xFF], pix: [10, 20, 30, 0, 40, 50, 60, 0] }));
    expect(px(t)).toEqual([30, 20, 10, 255, 60, 50, 40, 255]);
  });
  test('印が R・G・B の順 (0xFF・0xFF00・0xFF0000) なら、その順に取り出す', () => {
    const t = dibToRgba(dib({ w: 1, h: 1, bpp: 32, comp: 3, masks: [0xFF, 0xFF00, 0xFF0000], pix: [10, 20, 30, 0] }));
    expect(px(t)).toEqual([10, 20, 30, 255]);
  });
  test('今までの形 (40 バイト + 印 12 バイト、B・G・R) は今までどおり', () => {
    const t = dibToRgba(dib({ w: 1, h: 1, bpp: 32, comp: 3, masks: [0xFF0000, 0xFF00, 0xFF], pix: [10, 20, 30, 0] }));
    expect(px(t)).toEqual([30, 20, 10, 255]);
  });
});

describe('R2 大きすぎる PNG の縮小画像は使わない', () => {
  const png = (wd: number, ht: number) => {
    const b = new Uint8Array(64), v = new DataView(b.buffer);
    b.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    v.setUint32(16, wd); v.setUint32(20, ht);
    return b;
  };
  // DWG: 先頭 0x0D に置き場の位置、置き場に印・数・「種類 6 (PNG)・開始・大きさ」
  const dwg = (p: Uint8Array) => {
    const SENT = [0x1F, 0x25, 0x6D, 0x07, 0xD4, 0x36, 0x28, 0x28, 0x9D, 0x57, 0xCA, 0x3F, 0x9D, 0x44, 0x10, 0x2B];
    const f = new Uint8Array(100 + p.length), v = new DataView(f.buffer);
    f.set(ascii('AC1032')); v.setUint32(13, 32, true);
    f.set(SENT, 32); f[52] = 1; f[53] = 6; v.setUint32(54, 100, true); v.setUint32(58, p.length, true);
    f.set(p, 100);
    return f;
  };
  const read = (f: Uint8Array) => async (s: number, e: number) => f.subarray(s, e);
  test('DWG: 4096 までは PNG、超えると使わない', async () => {
    const ok = dwg(png(800, 600)), big = dwg(png(30000, 30000));
    expect((await readDwgThumb(read(ok), ok.length))?.kind).toBe('png');
    expect(await readDwgThumb(read(big), big.length)).toBeNull();
  });
  test('DXF: 大きすぎる PNG は DIB としても読まない', () => {
    const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    const tail = (p: Uint8Array) => new TextEncoder().encode('  0\nSECTION\n  2\nTHUMBNAILIMAGE\n 90\n' + p.length + '\n310\n' + hex(p) + '\n  0\nENDSEC\n');
    expect(dxfThumbFromTail(tail(png(100, 50)), false)?.kind).toBe('png');
    expect(dxfThumbFromTail(tail(png(5000, 50)), false)).toBeNull();
  });
});
