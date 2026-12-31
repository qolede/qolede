// 【追加 0.11945】SXF の図面確認 (rust/kernels/src/sxf_check.rs) と P21・SFC の値の文字の読み方 (p21_text.rs) を、0.11944 までの TypeScript
// (tests/unit/ref/sxf-10972/sxf-check.ts・ref/cad-11944/p21-text.ts) と、乱数の文字・図形で比べる。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import * as M from '../../src/cad-engine/common/model';
import { EntityProperties, Point2D } from '../../src/cad-engine/index';
import { SxfCheck } from '../../src/cad-engine/sxf/check';
import { p21DecodeStepString, p21ParamList, p21StripQuotes, p21Unquote } from '../../src/cad-engine/sxf/p21-text';
import { SxfCheck as Ref } from './ref/sxf-10972/sxf-check';
import * as RText from './ref/cad-11944/p21-text';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11945) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const many = <T>(n: number, f: () => T) => Array.from({ length: rnd(n + 1) }, f);

describe('0.11945 P21・SFC の値の文字 (Rust と前の TypeScript)', () => {
  const BITS = ["'", "''", '\\', '\\\\', '\\X\\', '\\X2\\', '\\X4\\', '\\X0\\', '\\S\\', '\\PA\\', '\\PE\\', '\\P', '30A2', '82', 'E9', '0001F600', 'D83D', 'DE00', '00', 'g', 'a', 'Z', '1', ' ', '\n', '図', '\u{1f600}', '\ud800', '(', ')', ',', "\\'", '/*', '*/', '#12', '$', '\u3000', '\u00a0', '\ufeff', '\0'];
  const text = () => many(14, () => pick(BITS)).join('');
  test('符号を戻す・引用符を外す・引数の並び', () => {
    const seen = { changed: 0, parts: 0 };
    for (let i = 0; i < N * 10; i++) {
      const s = text(), iso = rnd(2) === 1, bs = rnd(2) === 1, q = rnd(3) ? s : "'" + s + "'";
      expect(p21DecodeStepString(s, iso, bs), JSON.stringify([s, iso, bs])).toBe(RText.p21DecodeStepString(s, iso, bs));
      expect(p21StripQuotes(q), JSON.stringify(q)).toBe(RText.p21StripQuotes(q));
      expect(p21Unquote(q, iso, bs), JSON.stringify([q, iso, bs])).toBe(RText.p21Unquote(q, iso, bs));
      const p = p21ParamList(s, iso);
      expect(p, JSON.stringify([s, iso])).toEqual(RText.p21ParamList(s, iso));
      if (RText.p21DecodeStepString(s, iso, bs) !== s) seen.changed++;
      if (p.length > 1) seen.parts++;
    }
    expect(Math.min(seen.changed, seen.parts)).toBeGreaterThan(N / 2);
  });
});

describe('0.11945 SXF の図面確認 (Rust と前の TypeScript)', () => {
  const items = new Map<string, number>();
  const count = (a: readonly { item: string; level: string }[]) => { for (const n of a) items.set(n.item + n.level, (items.get(n.item + n.level) || 0) + 1); };
  const ch = () => pick(['A', 'Z', '0', '-', 'a', 'ｶ', '橋', 'é', '\u007f', '\u0001', '\u{20bb7}', '\ud800', ' ', '｡', 'ﾟ', '\u00a5']);
  const layer = () => pick([
    () => pick(['S', 'D', 'C', 'M', 'X', '', 'SD']) + '-' + pick(['STR', 'TTL', 'ELEC', 'SUV', 'ORD', 'st', 'ABCDE', 'AB']) + pick(['', '-', '-' + many(6, ch).join('')]),
    () => 'D-STR-' + pick(['あ', 'A', '橋A']).repeat(rnd(140)), () => pick(['SUV', 'C-ORD', 'c-ord-x', 'D-SUV-xyz', 'd-suv', '壁', '', 'D-TTL', 'D-TTL-FRAM', 'd-ttl', 'D-TTLX']), () => many(8, ch).join(''),
  ])();
  const WIDTH = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2, 0.14, 0.27, 3, 0, 0.05, 1.41, 1.26, 1.54];
  const size = () => pick([[841, 594], [594, 841], [420, 297], [1189, 841], [297, 210], [594, 420], [840, 595], [843, 594], [100, 50], [0, 0], [100, 0], [0, 100], [-1, 5], [841.4, 594.4], [NaN, 5], [rnd(1300), rnd(1300)]]);

  test('読み取りで分かる確認', () => {
    for (let i = 0; i < N; i++) {
      const [w, h] = size();
      const f = { sheetSeen: rnd(9) > 0, sheetType: 1, orient: 1, sheetW: w, sheetH: h, layers: many(rnd(5) ? 4 : 14, layer), userColors: pick([0, 0, 1, 25]), userFonts: many(10, () => pick(['f1', '線', '', '\ud800'])), userWidths: [],
        usedWidths: many(rnd(3) ? 4 : 12, () => pick(WIDTH)), vertHoriz: pick([0, 0, 3]), nonJis: pick([0, 0, 1234]), version: pick(['3.0', '3.1', '2.0', '', '3.1\n', '3.10', 'x']) };
      const want = Ref.atParse(f as any);
      count(want);
      expect(SxfCheck.atParse(f as any), JSON.stringify(f)).toEqual(want);
    }
  });
  test('長さ寸法の数字', () => {
    let hit = 0;
    const num = () => pick(['1,500', '1500', '１５００', '1.50', '1,50', '12.', 'φ20', 'R5', 'L', '2@1500=3000', ' 3 000 ', '-5', '0', '1234567', '0.005', '㎜', '(1500)', '1500mm', '1500㎜', '3,000.5', '①', '1500 m', '', '１，５００．５']);
    for (let i = 0; i < N; i++) {
      const d = many(12, () => ({ text: num(), len: pick([1500, 1.5, 15, 150, 1500.6, 1501.1, 1502, 3000.5, NaN, Infinity, 0, 20, 0.0051, 123456.789, rnd(100000) / 7]) }));
      const want = Ref.dimNote(d);
      if (want) hit++;
      expect(SxfCheck.dimNote(d), JSON.stringify(d)).toEqual(want);
    }
    expect(hit).toBeGreaterThan(N / 6);
  });
  test('背景色の印', () => {
    let hit = 0;
    const seg = () => pick(['$$ATRU$$', '$$', '背景色', '\\X2\\80CC666F8272\\X0\\', '12', '色', '0_0_0', '255_255_255', '1_2_3', '1_2_3456', '1234_1_1', "'", '\n', '$', '図形', 'x'.repeat(81), '_']);
    const good = () => '$$ATRU$$' + pick(['1', '', '12a', '003']) + '$$' + pick(['背景色', '\\X2\\80CC666F8272\\X0\\', '線の色', '背景色 ', '\\X2\\80CC666F8272\\X0\\' + '\\X0\\'.repeat(12)]) + '$$' + pick(['', '色', 'あ'.repeat(40), 'あ'.repeat(41)]) + '$$' + pick(['0_0_0', '255_255_255', '10_20_30', '1_2', '999_0_0']);
    for (let i = 0; i < N; i++) {
      const s = many(rnd(8) ? 5 : 90, () => (rnd(2) ? good() : many(8, seg).join(''))).join(pick(['', ' ', "'", '\n']));
      const want = Ref.backgroundNote(s);
      if (want) hit++;
      expect(SxfCheck.backgroundNote(s), JSON.stringify(s)).toEqual(want);
    }
    for (const n of [79, 80, 81]) { const s = '$$ATRU$$1$$' + 'x'.repeat(n - 1) + 'y$$$$1_1_1$$ATRU$$1$$背景色$$$$0_0_0'; expect(SxfCheck.backgroundNote(s)).toEqual(Ref.backgroundNote(s)); }
    // 背景色でない印が 64 個より多いとき・256 個ずつに分ける境目
    for (const n of [62, 63, 64, 65, 255, 256, 257, 600]) for (const bad of ['$$ATRU$$1$$線の色$$色$$1_1_1 ', '$$ATRU$$x$$ ']) {
      const s = bad.repeat(n) + '$$ATRU$$1$$背景色$$色$$0_0_0';
      expect(SxfCheck.backgroundNote(s), n + bad).toEqual(Ref.backgroundNote(s));
    }
    expect(hit).toBeGreaterThan(N / 6);
  });
  test('用紙に並べた後の確認', () => {
    for (let i = 0; i < N; i++) {
      const [W, H] = size(), names = many(3, layer).concat(pick(['D-TTL', 'D-STR']), 'D-TTL');
      const near = () => pick([0, 0.004, 0.02, 0.00004, 0.00006, -0.00005]);
      const x = () => (rnd(60) ? pick([10, 20, 20.005, 19.98, W - 20, W - 10, W / 2, W, W + 0.4, W + 0.6, W + 0.5, -0.5, -0.4, -0.6, rnd(900)]) + near() : pick([NaN, Infinity, -0]));
      const y = () => (rnd(60) ? pick([10, 20, 20.005, 19.98, H - 20, H - 10, H / 2, H, H + 0.4, H + 0.6, H + 0.5, -0.5, -0.4, -0.6, rnd(900)]) + near() : pick([NaN, -Infinity, -0]));
      const pt = () => new Point2D(x(), y());
      const P = () => { const p = EntityProperties.of('0', pick(names), pick(['#000000', '#ff0000', '#ffffff', '#fbfbfb', '#123456', '#c40080']), pick(['CONTINUOUS', 'continuous', 'DASHED', '', 'SXF_USER_17', 'SXF_USER_18']), pick(WIDTH)); if (!rnd(8)) (p as any).lineWeightMm = pick([null, undefined]); if (!rnd(8)) (p as any).lineTypeName = null; if (!rnd(12)) (p as any).color = null; if (!rnd(20)) (p as any).layerName = pick([null, undefined, '']); return p; };
      const V = (q: Point2D) => new M.CadPolyline.Vertex(q);
      const ents: M.CadEntity[] = many(rnd(10) ? 14 : 120, () => {
        const k = rnd(12);
        if (k < 3) { const a = pt(), h = rnd(2) === 1; return new M.CadLine(a, rnd(3) ? new Point2D(h ? x() : a.x, h ? a.y : y()) : pt(), P()); }
        if (k < 5) return new M.CadPolyline(many(rnd(9) ? 5 : 66, () => V(pt())), rnd(2) === 1, P());
        if (k === 5) { const a = pick([10, 20, 20.005, 5]); return new M.CadPolyline([[a, a], [W - a, a], [W - a, H - a], [a, H - a]].map(q => V(new Point2D(q[0], q[1]))), rnd(6) > 0, P()); }
        if (k === 6) return new M.CadCircle(pt(), rnd(9) + near(), P());
        if (k === 7) return new M.CadArc(pt(), rnd(9), rnd(4) * 90, rnd(4) * 90, P(), rnd(2) === 1);
        if (k < 10) return new M.CadText(pt(), pick([0.5, 0.58, 0.59, 0.6, 20, 20.01, 20.02, 3, NaN]), pick(['あ', 'い']), pick([0, 90]), 1, '', 0, 0, null, rnd(3) === 0, P());
        if (k === 10) return new M.CadHatch(rnd(2) ? [] : [[pt(), pt(), pt()]], 1, 'SOLID', 0, 1, P());
        return new M.CadPoint(pt(), P());
      });
      const all = rnd(2) ? ents.concat(ents.filter(() => rnd(3) === 0)) : ents;   // 同じ図形
      const bg = pick([0xffffff, 0, 0x123456]);
      const len = () => pick([0.2, 1, 1.01, 3, 6]);
      const pats = { SXF_USER_17: Array.from({ length: pick([2, 4, 6, 8]) }, (_, j) => (j % 2 ? -1 : 1) * len()), SXF_USER_18: pick([[6, -1, 6, -1, 1, -1], [6, -1, 1, -1, 3, -1], [1, -1, 1, -1, 1, -1, 6, -1]]) };
      const defs = i % 3 === 0 ? [] : [all, all.slice(0, pick([0, 3, 20]))];
      const want = Ref.afterLayout(all, W, H, bg, pats, defs);
      count(want);
      expect(SxfCheck.afterLayout(all, W, H, bg, pats, defs), JSON.stringify([i, W, H, bg, pats])).toEqual(want);
    }
    for (const k of ['用紙error', '図面の大きさinfo', '図面の大きさwarn', '図面の正位warn', 'レイヤ名warn', '色warn', '背景同色warn', '線種warn', '線幅warn', '線幅の比率info', '文字コードwarn', '文字配置warn', 'SXF の版info', 'SXF の版warn', '用紙外図形warn', '重複図形warn', 'ショートベクトルinfo', '文字の大きさwarn', '輪郭線warn', '輪郭線info', '余白warn', '余白info'])
      expect([k, (items.get(k) || 0) > 0]).toEqual([k, true]);
  });
});
