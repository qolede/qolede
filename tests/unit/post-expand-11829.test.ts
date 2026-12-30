// 【追加 0.11052】ブロックの展開 (DocumentPostProcessor.transformInsertEntities) を Rust/WebAssembly に移していく間の答え合わせ。
// 0.11051 までの post-process.ts (tests/unit/ref/post-process-ts.ts に凍結) と、乱数のブロックと挿入 (縦横の尺度が違う・鏡像・回転・入れ子・
// 循環・切り抜き・反転した切り抜き・SXF の固定の記号・寸法のブロック・JWW の裏返しの文字) で、展開した図形・切り抜き・配置の控えが同じかを比べる。
// 回数は KERNELS_FUZZ、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import { DocumentPostProcessor as Now } from '../../src/cad-engine/common/post-process';
import { DocumentPostProcessor as Ref } from './ref/post-process-ts';
import {
  CadArc, CadBlock, CadCircle, CadColor, CadDimension, CadEllipse, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid,
  CadSpline, CadText, CadWipeout, CadXline, EntityProperties, Point2D,
} from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const SEED = Number(process.env.KERNELS_SEED || 11829);
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }

/** 図形を比べられる文字にする (数は -0・NaN も区別、点は [x, y]、同じ物は 2 度目から印だけ) */
function ser(v: unknown, seen = new Map<object, number>(), depth = 0): unknown {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (v === null || typeof v !== 'object') return v === undefined ? 'u' : v;
  if (depth > 12) return '…';
  if (v instanceof Point2D) return [ser(v.x), ser(v.y)];
  if (seen.has(v)) return '#' + seen.get(v);
  seen.set(v, seen.size);
  if (Array.isArray(v)) return v.map(x => ser(x, seen, depth + 1));
  const o: Record<string, unknown> = { '@': v.constructor?.name };
  for (const k of Object.keys(v).sort()) { const x = (v as Record<string, unknown>)[k]; if (typeof x !== 'function') o[k] = ser(x, seen, depth + 1); }
  return o;
}

describe('ブロックの展開 (0.11052〜)', () => {
  const rnd = rng(SEED);
  const pick = <T,>(a: T[]) => a[rnd() % a.length];
  const SPECIAL = [0, -0, 1, -1, 2, -2, 0.5, 1e-9, 90, 180, -90, 45, 30, 1e6, NaN, Infinity];
  const num = () => { const r = rnd() % 10; return r < 2 ? pick(SPECIAL) : r < 6 ? (rnd() % 401 - 200) / 4 : (rnd() / 2 ** 32 - 0.5) * 10 ** (rnd() % 8 - 2); };
  const P = () => new Point2D(num(), num());
  const props = (): EntityProperties => {
    const p = EntityProperties.of(rnd() % 3 ? 'H' + (rnd() % 9) : '', pick(['0', 'A', 'B']), pick([CadColor.byLayer(), CadColor.byBlock(), CadColor.byIndex(3)]),
      pick(['', 'BYBLOCK', 'ByBlock', 'DASHED', 'BYLAYER']), pick([0.25, EntityProperties.LW_BY_BLOCK, 0.5]));
    if (rnd() % 7 === 0) p.alpha = pick([-1, 0.5]);
    if (rnd() % 9 === 0) p.ltScale = 2;
    if (rnd() % 12 === 0) p.fixAt = P();
    return p;
  };
  const ent = (names: string[]): CadEntity => {
    const pr = props();
    switch (rnd() % 16) {
      case 0: return new CadLine(P(), P(), pr);
      case 1: return new CadCircle(P(), num(), pr);
      case 2: return new CadArc(P(), num(), num(), num(), pr, !!(rnd() & 1));
      case 3: {
        const pl = new CadPolyline(Array.from({ length: rnd() % 5 }, () => new CadPolyline.Vertex(P(), rnd() % 3 ? 0 : num())), !!(rnd() & 1), pr);
        if (rnd() % 4 === 0) pl.segDash = true;
        return pl;
      }
      case 4: {
        const t = new CadText(P(), num(), 'T', num(), num(), 'S', rnd() % 6, rnd() % 4, rnd() & 1 ? P() : null, !!(rnd() % 5 === 0), pr);
        if (rnd() & 1) t.fitW = num();
        if (rnd() % 3 === 0) t.fitSp = num();   // 0.11053
        if (rnd() & 1) t.fitSp = num();
        if (rnd() % 5 === 0) t.oblique = 15;
        if (rnd() % 5 === 0) t.mirror = 2;
        return t;
      }
      case 5: {
        const m = new CadMtext(P(), num(), 'M', num(), num(), 1 + rnd() % 9, 'S', pr);
        if (rnd() % 3 === 0) m.defH = num();   // 0.11053
        if (rnd() % 3 === 0) m.cols = { type: 1, count: 2, width: num(), gutter: num(), heights: [num(), num()], auto: false } as any;
        if (rnd() % 3 === 0) m.defH = num();
        return m;
      }
      case 6: return new CadSolid(P(), P(), P(), rnd() & 1 ? P() : null, pr);
      case 7: return new CadPoint(P(), pr);
      case 8: return new CadXline(P(), P(), !!(rnd() & 1), pr);
      case 9: return new CadWipeout([P(), P(), P()], !!(rnd() & 1), pr);
      case 10: return new CadEllipse(P(), P(), num(), num(), num(), pr);
      case 11: {
        const s = new CadSpline(3, 0, [0, 0, 0, 0, 1, 1, 1, 1], [P(), P(), P(), P()], rnd() & 1 ? [P(), P()] : [], pr);
        if (rnd() & 1) s.weights = [1, 2, 1, 1];
        return s;
      }
      case 12: {
        const h = new CadHatch([[P(), P(), P()], ...(rnd() & 1 ? [[P(), P(), P(), P()]] : [])], rnd() % 2, pick(['SOLID', 'ANSI31']), num(), num(), pr);
        if (rnd() % 3 === 0) h.patLines = [{ a: num(), x: num(), y: num(), dx: num(), dy: num(), dash: [num(), num()] }] as any;
        if (rnd() % 4 === 0) h.grad = { ang: num() } as any;
        if (rnd() % 4 === 0) h.patPaper = true;   // 0.11053
        if (rnd() % 5 === 0) h.patLines = [{ a: num(), x: num(), y: num(), dx: num(), dy: num(), dash: [] }, { a: num(), x: num(), y: num(), dx: num(), dy: num(), dash: [num(), num(), num()] }] as any;
        if (rnd() % 4 === 0) h.patPaper = true;
        return h;
      }
      case 13: return new CadDimension(rnd() & 1 ? pick(names.concat(['*D1'])) : '', rnd() & 1 ? P() : null, rnd() & 1 ? P() : null, P(), P(), rnd() % 7, '<>', num(), num(), pr, rnd() & 1 ? num() : NaN, rnd() & 1 ? num() : NaN);
      default: {
        const ins = new CadInsert(pick(names), P(), pick([1, -1, 2, 0.5, num()]), pick([1, -1, 2, 0.5, num()]), pick([0, 90, 180, 30, num()]), pr);
        if (rnd() % 5 === 0) { ins.clip = [P(), P(), P()]; if (rnd() & 1) ins.clipInv = true; }
        return ins;
      }
    }
  };

  test(`乱数のブロック ${N} 組`, () => {
    let made = 0;
    for (let i = 0; i < N; i++) {
      const names = ['B0', 'B1', 'B2', '*D1'];
      const defs = names.map(nm => ({ nm, base: P(), ents: Array.from({ length: rnd() % 6 }, () => ent(names)) }));
      const unmir = !!(rnd() % 4 === 0), track = !!(rnd() & 1);
      const top = { name: pick(names), pos: P(), sx: pick([1, -1, 2, 0.5, num()]), sy: pick([1, -1, 2, 0.5, num()]), rot: pick([0, 90, 30, num()]), clip: rnd() % 4 === 0 ? [P(), P(), P()] : null, inv: !!(rnd() & 1) };
      const run = (D: typeof Now) => {
        // 同じ乱数の図形を両方に使う (展開は入力を書き換えない)
        const blocks: Record<string, CadBlock> = {};
        for (const d of defs) blocks[d.nm] = new CadBlock(d.nm, d.base, d.ents);
        const ins = new CadInsert(top.name, top.pos, top.sx, top.sy, top.rot, EntityProperties.of('T', 'L', CadColor.byIndex(5), 'DASHED', 0.35));
        if (top.clip) { ins.clip = top.clip; if (top.inv) ins.clipInv = true; }
        D._textUnmirrored = unmir;
        D.owners = track ? new WeakMap() : null;
        D.placements = track ? new WeakMap() : null;
        D.clips = new WeakMap();
        let out: CadEntity[] | string;
        try { out = D.transformInsertEntities(ins, blocks[top.name], blocks, 0); } catch (e) { out = 'E:' + (e as Error).message; }
        // 【追加 0.12901】JWW の負の倍率の部分図の文字の向きと位置は変えたので比べない (jww-12901.test.ts で確かめる)
        if (unmir && typeof out !== 'string') for (const e of out) if (e instanceof CadText) { e.rot = 0; e.pos = { x: 0, y: 0 } as typeof e.pos; }
        const extra = typeof out === 'string' ? [] : out.map(e => ({
          clips: (D.clips.get(e) || []).map(p => [ser(p), D.invClips.has(p)]),
          own: D.owners?.get(e) || null,
          pl: (D.placements?.get(e) || []).map(x => ser(x)),
        }));
        D._textUnmirrored = false; D.owners = null; D.placements = null;
        return JSON.stringify([ser(out), extra, !!D._expandCut]);
      };
      const a = run(Ref as unknown as typeof Now), b = run(Now);
      if (a.length > 200) made++;
      expect(b, '組 ' + i).toBe(a);
    }
    expect(made).toBeGreaterThan(N / 3);
  }, 600_000);

  // 【追加 0.11053】模様の線の向きが数でない (NaN・無限大) ときの破線の伸び (Math.hypot の答えが NaN なら 1) は乱数で当たりにくいので並べて確かめる
  test('模様の線の向きが数でないハッチング', () => {
    for (const a of [NaN, Infinity, -Infinity, 0, 30]) for (const sx of [1, 2, -0.5]) for (const rot of [0, 30, NaN]) {
      const run = (D: typeof Now) => {
        const h = new CadHatch([[new Point2D(0, 0), new Point2D(1, 0), new Point2D(0, 1)]], 0, 'ANSI31', 45, 1, EntityProperties.of('', '0', CadColor.byLayer(), '', 0.25));
        h.patLines = [{ a, x: 1, y: 2, dx: 0.5, dy: 0.25, dash: [1, -0.5] }] as any;
        const b = new CadBlock('B', new Point2D(0, 0), [h]);
        const ins = new CadInsert('B', new Point2D(3, 4), sx, 1, rot, EntityProperties.of('T', 'L', CadColor.byIndex(5), '', 0.35));
        D.clips = new WeakMap();
        return JSON.stringify(ser(D.transformInsertEntities(ins, b, { B: b }, 0)));
      };
      expect(run(Now), `${a} ${sx} ${rot}`).toBe(run(Ref as unknown as typeof Now));
    }
  });
});

// 手元の図面 (QD_EXPAND_SAMPLES = フォルダー、「;」区切り。DWG・DXF。リポジトリには入れない): 図面の直下とブロックの中の挿入を 1 つずつ、
// 今の展開と凍結した展開で比べる
const dirs = (process.env.QD_EXPAND_SAMPLES || '').split(';').filter(Boolean);
describe.skipIf(!dirs.length)('手元の図面の挿入 (QD_EXPAND_SAMPLES)', () => {
  test('同じに展開する', async () => {
    const fs = await import('node:fs'), path = await import('node:path');
    const { DwgReader, DxfReader } = await import('../../src/cad-engine/index');
    const files: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(dwg|dxf)$/i.test(f)) files.push(p); } };
    dirs.forEach(walk);
    let inserts = 0, ents = 0;
    for (const f of files) {
      const b = fs.readFileSync(f);
      let doc: any;
      try { doc = await (/\.dwg$/i.test(f) ? DwgReader : DxfReader).parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), path.basename(f)); } catch { continue; }
      const blocks = doc.blocks();
      const all: CadEntity[] = [...doc.entities(), ...Object.values(blocks).flatMap((x: any) => x.entities())];
      let mine = 0;   // 1 つの図面から 200 個まで
      for (const e of all) {
        if (!(e instanceof CadInsert) || !Object.prototype.hasOwnProperty.call(blocks, e.blockName())) continue;
        if (++mine > 200) break;
        const run = (D: typeof Now) => {
          D.clips = new WeakMap();
          let out: CadEntity[] | string;
          try { out = D.transformInsertEntities(e, blocks[e.blockName()], blocks, 0); } catch (x) { out = 'E:' + (x as Error).message; }
          return JSON.stringify([ser(out), typeof out === 'string' ? [] : out.map(y => (D.clips.get(y) || []).map(p => ser(p)))]);
        };
        const a = run(Ref as unknown as typeof Now), c = run(Now);
        expect(c, path.basename(f) + ' ' + e.blockName()).toBe(a);
        inserts++; ents += a.length;
      }
    }
    console.log('挿入', inserts, '図形の文字数', ents, 'ファイル', files.length);
    expect(inserts).toBeGreaterThan(0);
  }, 1_800_000);
});
