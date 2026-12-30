// 【追加 0.11056】注釈の図形の組み立て (矢印・引出線の矢印・幾何公差・MESH・OLE・形・下敷き・円弧の文字) を rust/kernels の cad_build.rs に
//   移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/annot-ts.ts) と乱数の入力で、図形の並びと点の物の分け合いが同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import * as Now from '../../src/cad-engine/common/annot';
import * as Ref from './ref/annot-ts';
import { CadColor, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11833) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const SPECIAL = [0, -0, 1, -1, 0.5, 2, NaN, Infinity, -Infinity, 1e300, 360, 1e-9];
const num = () => { const r = rnd() % 10; return r < 2 ? pick(SPECIAL) : r < 7 ? (rnd() % 81 - 40) / 4 : (rnd() / 2 ** 24 - 0.5) * 10 ** (rnd() % 6 - 2); };
const P = () => new Point2D(num(), num());
const TEXTS = ['', ' ', 'abc', '{\\Fgdt;j}%%v0.05%%vA', '{\\fGDT|b0;nE}x^J%%c10%%%%d', '\\H2.5;ab\\P;cd{x}', '\\u212a{\\F gdt ;\u212ak}', '  \n \r\n%%V%%p\r',
  '漢字ｱｲ-ｰ iIl1.,', '\ud800\udc00\ud801x', '\x01\x1fA B', 'MW@%mw', '{\\Fgdt;', '{\\Fgdt;abc', '%%%c%%C', 'a^Jb^j'];
const NAMES = [null, undefined, '', '_None', '_NONE', '_none', 'ARROW', '_\u017fone', '_ArchTick'];

function ser(v: unknown, seen: Map<object, string>): unknown {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Inf' : v === -Infinity ? '-Inf' : v;
  if (v === null || typeof v !== 'object') return v;
  const s = seen.get(v);
  if (s !== undefined) return '[seen ' + s + ']';
  seen.set(v, String(seen.size));
  if (Array.isArray(v)) return v.map(x => ser(x, seen));
  const o: Record<string, unknown> = { $: v.constructor?.name };
  for (const k of Object.keys(v).sort()) { const x = (v as Record<string, unknown>)[k]; if (typeof x !== 'function') o[k] = ser(x, seen); }
  return o;
}
const props = () => { const p = EntityProperties.of('H', 'L', CadColor.byIndex(2), 'CONT', 0.25); if (rnd() & 1) p.ltScale = 3; return p; };

describe('注釈の図形の組み立て (cad_build.rs) と前の TypeScript', () => {
  test(`乱数の入力 ${N} 組`, () => {
    let made = 0;
    for (let t = 0; t < N; t++) {
      const kind = rnd() % 8;
      const s0 = seed;
      const run = (M: typeof Now) => {
        seed = s0;
        const pr = props();
        const ins = [P(), P(), P(), P(), P(), P()];
        let out: unknown;
        try {
          switch (kind) {
            case 0: out = M.annotArrow(ins[0], rnd() % 5 ? ins[1] : ins[0], pick([1, 2.5, 0, -1, NaN, Infinity, num()]), pick(NAMES), pr); break;
            case 1: { const n = rnd() % 6; const pts = Array.from({ length: n }, (_, i) => (i && rnd() % 3 === 0 ? new Point2D(ins[0].x, ins[0].y) : ins[i])); out = M.leaderArrow(pts, pick([0.5, 1, 2.5, num()]), pick(NAMES), pr); break; }
            case 2: out = M.buildTolerance(pick(TEXTS) as string, ins[0], rnd() % 6 ? ins[1] : new Point2D(0, pick([1, -1, 0])), num(), num(), pr); break;
            case 3: {
              const np = rnd() % 7, pts = Array.from({ length: np }, P);
              const idx = () => pick([0, 1, 2, 3, 5, 7, -1, 1.5, NaN]);
              const faces = Array.from({ length: rnd() % 12 }, () => (rnd() % 3 ? idx() : pick([2, 3, 4, -2, 0, 2.5, NaN, Infinity, 20])));
              const edges = rnd() & 1 ? Array.from({ length: rnd() % 7 }, idx) : [];
              out = M.buildMesh(pts, faces, edges, pr);
              break;
            }
            case 4: out = M.buildOleFrame(ins[0], rnd() % 6 ? ins[1] : new Point2D(ins[0].x, num()), pick(['', 'Sheet', '\x01x\x1f', null as unknown as string]), pr); break;
            case 5: out = M.buildShapeMark(ins[0], num(), num(), pr); break;
            case 6: {
              const clip = Array.from({ length: pick([0, 1, 2, 3, 5]) }, P);
              out = M.buildUnderlay(pick(['PDFUNDERLAY', 'DWFUNDERLAY', 'X', 'UNDERLAYUNDERLAY']), ins[0], num(), num(), num(), clip, pick(['', 'C:\\a\\b.pdf', 'x/y.dwf', null as unknown as string, 'plain']), pr);
              break;
            }
            default: out = M.buildArcText({
              text: pick(TEXTS), center: ins[0], radius: num(), startDeg: num(), endDeg: pick([num(), 90, 1e300]), height: pick([1, 2.5, num()]), wf: num(), charSp: num(),
              offArc: num(), offRight: num(), offLeft: num(), reverse: !!(rnd() & 1), direction: pick([0, 1, 2]), align: pick([0, 1, 2, 3, 4]), position: pick([0, 1, 2]), style: 'ST',
            }, pr);
          }
        } catch (e) { out = 'E:' + (e as Error).message; }
        const seen = new Map<object, string>();
        ins.forEach((q, i) => seen.set(q, 'in' + i));
        return JSON.stringify(ser(out, seen));
      };
      const a = run(Ref as unknown as typeof Now);
      const b = run(Now);
      if (a.length > 60) made++;
      expect(b, `組 ${t} 種類 ${kind}`).toBe(a);
    }
    expect(made).toBeGreaterThan(N / 4);
  }, 600_000);
});
