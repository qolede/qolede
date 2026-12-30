// =================================================================================================
// 【追加 0.9481】DWG・DXF の ACIS (3D のソリッドの形) と代理図形 (proxy entity graphics) の読みを rust/kernels (acis.rs・proxy_gfx.rs) に移したものが、
// 0.9480 までの TypeScript (tests/unit/ref/acis-ts.ts・proxy-graphics-ts.ts に凍結) と同じ図形・同じ例外・同じ知らせを返すかを比べる。
//   ・乱数で組み立てた SAT (文字)・SAB (バイナリ) と、それを壊したもの (字・バイトの入れ替え、切り詰め)
//   ・乱数で組み立てた代理図形の項目の並び (型 33 の LWPOLYLINE のビットの並びも) と、それを壊したもの
//   ・上限 (辺 20 万・図形 20 万) を越える大きなもの
//   ・KERNELS_CAD=フォルダー (; 区切り) があれば、実物の .dwg・.dxf を読んで、途中で ACIS・代理図形の読みに渡したものを全部比べる (見本はリポジトリに入れない)
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
// =================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { CadColor, EntityProperties, ParseWarn } from '../../src/cad-engine/common/model';
import * as Ref from './ref/acis-ts';
import * as RefPx from './ref/proxy-graphics-ts';

// 実物の読み取りの途中で ACIS・代理図形の読みに渡したものを控える (vi.mock は import より先に動く)
const seen = vi.hoisted(() => ({ on: false, acis: [] as { f: string; src: Uint8Array | string }[], proxy: [] as { u: Uint8Array; base: unknown; opt: unknown }[] }));
vi.mock('../../src/cad-engine/common/acis', async orig => {
  const m = await orig<typeof import('../../src/cad-engine/common/acis')>();
  return {
    ...m,
    parseAcis: (s: Uint8Array | string) => { if (seen.on) seen.acis.push({ f: 'parseAcis', src: typeof s === 'string' ? s : s.slice() }); return m.parseAcis(s); },
    parseSab: (s: Uint8Array) => { if (seen.on) seen.acis.push({ f: 'parseSab', src: s.slice() }); return m.parseSab(s); },
  };
});
vi.mock('../../src/cad-engine/common/proxy-graphics', async orig => {
  const m = await orig<typeof import('../../src/cad-engine/common/proxy-graphics')>();
  return {
    ...m,
    proxyGraphicsEntities: (u: Uint8Array, base: EntityProperties, opt?: object) => { if (seen.on) seen.proxy.push({ u: u.slice(), base, opt }); return m.proxyGraphicsEntities(u, base, opt); },
  };
});
// vi.mock の後で読む (読み取りの部品が控えの入った版を使うように)
const New = await import('../../src/cad-engine/common/acis');
const NewPx = await import('../../src/cad-engine/common/proxy-graphics');
const { DwgReader, DxfReader } = await import('../../src/cad-engine/index');

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9481) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
// 【修正 0.17581】数の値も種つきの乱数にする (rnd の並びは変えないよう、別の並び)。0.13751 までは Math.random で、描けた件数が回ごとに変わり、まれに下限を割った
let seed2 = 9;
const rand = () => { seed2 = (Math.imul(seed2, 1664525) + 1013904223) >>> 0; return seed2 / 4294967296; };

// ---- 図形の指紋 (数は -0・NaN・Infinity も区別して文字にする) ----
const rep = (_k: string, v: unknown) => {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (v && typeof v === 'object' && !Array.isArray(v)) return { cls: v.constructor?.name, ...v };
  return v;
};
const fp = (x: unknown) => JSON.stringify(x, rep);
function run(f: () => unknown): string {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fp(f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples, count: ParseWarn.count });
}
const props = () => new EntityProperties('1F', 'L' + rnd(3), CadColor.byIndex(1 + rnd(255)), pick(['', 'DASHED', 'ByLayer']), pick([0.25, -1, 0]));

/** ACIS を新旧で読む。how: sat = parseSat、acis = parseAcis、sab = parseSab */
function acisBoth(src: Uint8Array | string, how: 'sat' | 'acis' | 'sab', tag: string) {
  const P = props();
  const viaNew = run(() => { const d = how === 'sat' ? New.parseSat(src as string) : how === 'sab' ? New.parseSab(src as Uint8Array) : New.parseAcis(src); return d ? New.acisWireframe(d, P) : null; });
  const viaRef = run(() => { const d = how === 'sat' ? Ref.parseSat(src as string) : how === 'sab' ? Ref.parseSab(src as Uint8Array) : Ref.parseAcis(src); return d ? Ref.acisWireframe(d, P) : null; });
  expect(viaNew, tag).toBe(viaRef);
  return viaNew;
}
function proxyBoth(u: Uint8Array, base: EntityProperties, opt: object, tag: string) {
  const viaNew = run(() => NewPx.proxyGraphicsEntities(u, base, opt as never));
  const viaRef = run(() => RefPx.proxyGraphicsEntities(u, base, opt as never));
  expect(viaNew, tag).toBe(viaRef);
  return viaNew;
}

// =================================================================================================
// ACIS の見本作り: 記録 (型の名前と値の並び) を乱数で作り、SAT と SAB に書く
type Tok = { k: 'p' | 'n' | 'i' | 's'; v: number | string };
interface Rec { type: string; toks: Tok[] }
const NUMS = [0, -0, 1, -1, 2, 0.5, 1e-9, 1e-13, 10, 100, 2 * Math.PI, Math.PI, 1e300, -1e300, Infinity, -Infinity, NaN, 3, 4, 5, 25, 26];
const num = (): number => rnd(3) ? (rnd(2) ? NUMS[rnd(NUMS.length)] : Math.round((rand() * 200 - 100) * 1e3) / 1e3) : rnd(40);
const TYPES = ['body', 'transform', 'lump', 'shell', 'face', 'loop', 'coedge', 'edge', 'tedge-edge', 'vertex', 'point', 'straight-curve', 'ellipse-curve',
  'intcurve-curve', 'exact-intcurve-curve', 'sphere-surface', 'torus-surface', 'plane-surface', 'wire', 'x-coedge', 'attrib', 'unknown-thing', 'curve', 'point'];
function genRecs(): Rec[] {
  const n = 1 + rnd(30), recs: Rec[] = [];
  const ptr = (): Tok => ({ k: 'p', v: rnd(8) ? rnd(n) : pick([-1, -1, n + 3, 0, 2 ** 31 - 1]) });
  for (let r = 0; r < n; r++) {
    const type = pick(TYPES), t: Tok[] = [];
    if (rnd(4)) { t.push({ k: 'p', v: -1 }); if (rnd(2)) t.push({ k: 'n', v: -1 }); }
    for (let i = rnd(5); i > 0; i--) t.push(ptr());
    const nums = (m: number) => { for (let i = 0; i < m; i++) t.push({ k: 'n', v: num() }); };
    switch (type) {
      case 'transform': {
        const m = [1, 0, 0, 0, 1, 0, 0, 0, 1, num(), num(), num(), pick([1, 1, 0, 2, num()])];
        if (rnd(3) === 0) for (let i = 0; i < 9; i++) m[i] = rnd(2) ? num() : m[i];
        if (rnd(4) === 0) m[0] = -1;   // 鏡に映す
        for (const x of m) t.push({ k: 'n', v: x });
        if (rnd(2)) for (const w of ['no_rotate', 'no_reflect', 'no_shear']) t.push({ k: 'i', v: w });
        else if (rnd(2)) t.push({ k: 'n', v: 0 }, { k: 'n', v: 1 });
        break;
      }
      case 'point': nums(rnd(6) ? 3 : rnd(5)); break;
      case 'edge': case 'tedge-edge': t.push({ k: 'n', v: num() }); t.push(ptr()); t.push({ k: 'n', v: num() }); t.push(ptr(), ptr()); if (rnd(4)) t.push(rnd(5) ? { k: 'i', v: pick(['forward', 'reversed', 'T', 'F', 'other']) } : { k: 'n', v: pick([0, 1, 2]) }); if (rnd(2)) t.push({ k: 's', v: 'unknown' }); break;
      case 'straight-curve': nums(6); t.push({ k: 'i', v: 'I' }, { k: 'i', v: 'I' }); break;
      case 'ellipse-curve': {
        const c = [num(), num(), num()], nn = pick([[0, 0, 1], [0, 0, -1], [0, 1, 0], [num(), num(), num()]]), r = pick([1, 2, 10, num()]);
        const mj = pick([[r, 0, 0], [0, r, 0], [num(), num(), num()]]);
        for (const x of [...c, ...nn, ...mj, pick([1, 1, 0.5, num()])]) t.push({ k: 'n', v: x });
        if (rnd(3) === 0) t.length -= rnd(4);
        t.push({ k: 'i', v: 'I' });
        break;
      }
      case 'intcurve-curve': case 'exact-intcurve-curve': {
        t.push({ k: 'i', v: pick(['forward', 'reversed']) }, { k: 'i', v: '{' }, { k: 'i', v: 'exactcur' });
        const rational = rnd(3) === 0, deg = pick([1, 2, 3, 3, 0, 26, 2.5]);
        t.push({ k: pick(['i', 's'] as const), v: rational ? 'nurbs' : 'nubs' }, { k: 'n', v: deg });
        const named = rnd(2);
        if (named) t.push({ k: 'i', v: pick(['open', 'closed', 'periodic']) }); else if (rnd(2)) t.push({ k: 'n', v: pick([0, 1, 2]) });
        const nk = pick([2, 3, 4, 5, 1, 7]);
        t.push({ k: 'n', v: nk });
        let total = 0;
        for (let i = 0; i < nk; i++) { const m = i === 0 || i === nk - 1 ? deg : pick([1, 1, 2]); t.push({ k: 'n', v: rnd(12) ? i : num() }, { k: 'n', v: rnd(10) ? m : num() }); total += m; }
        const nc = Math.max(0, total - deg + 1 + (rnd(8) === 0 ? 1 : 0));
        for (let i = 0; i < nc && i < 200; i++) { t.push({ k: 'n', v: rnd(6) ? i * 3 : num() }, { k: 'n', v: rnd(4) ? (i % 2) * 5 : num() }, { k: 'n', v: rnd(5) ? 0 : num() }); if (rational) t.push({ k: 'n', v: pick([1, 1, 0.5, 0, num()]) }); }
        if (rnd(2)) t.push({ k: 'i', v: '}' });
        if (rnd(3) === 0) { t.push(ptr()); nums(2); }
        break;
      }
      case 'sphere-surface': nums(4); if (rnd(4)) nums(3); if (rnd(4)) { t.push({ k: 'n', v: rnd(4) ? 0 : num() }, { k: 'n', v: rnd(4) ? 0 : num() }, { k: 'n', v: rnd(4) ? 1 : num() }); } if (rnd(2)) t.push({ k: 'i', v: 'forward_v' }); break;
      case 'torus-surface': nums(3); t.push({ k: 'n', v: 0 }, { k: 'n', v: 0 }, { k: 'n', v: rnd(5) ? 1 : num() }, { k: 'n', v: pick([5, 0, -3, num()]) }, { k: 'n', v: pick([1, 2, num()]) }); if (rnd(2)) nums(3); break;
      default: if (rnd(2)) nums(rnd(5)); if (rnd(3) === 0) t.push({ k: 'i', v: pick(['forward', 'reversed', 'single', 'out', '{', '}']) }); if (rnd(4) === 0) t.push({ k: 's', v: pick(['', 'abc', '日本', 'nubs']) });
    }
    recs.push({ type, toks: t });
  }
  // 辺の両端の頂点・点・曲線が並ぶように、ときどき指す先を作り直す (たどれる形を増やす)
  for (let r = 0; r < recs.length; r++) {
    if (!recs[r].type.endsWith('edge') || rnd(3) === 0) continue;
    const vs = recs.map((x, i) => x.type === 'vertex' ? i : -1).filter(i => i >= 0), cs = recs.map((x, i) => x.type.endsWith('curve') ? i : -1).filter(i => i >= 0);
    if (!vs.length) continue;
    const t = recs[r].toks.filter(x => x.k !== 'p');
    recs[r].toks = [{ k: 'p', v: -1 }, { k: 'n', v: -1 }, { k: 'p', v: -1 }, { k: 'p', v: pick(vs) }, { k: 'n', v: 0 }, { k: 'p', v: pick(vs) }, { k: 'n', v: 1 }, { k: 'p', v: -1 }, ...(cs.length ? [{ k: 'p' as const, v: pick(cs) }] : []), ...t];
  }
  for (let r = 0; r < recs.length; r++) {
    if (recs[r].type !== 'vertex' || rnd(4) === 0) continue;
    const ps = recs.map((x, i) => x.type === 'point' ? i : -1).filter(i => i >= 0);
    if (ps.length) recs[r].toks = [{ k: 'p', v: -1 }, { k: 'n', v: -1 }, { k: 'p', v: -1 }, { k: 'p', v: rnd(recs.length) }, { k: 'p', v: pick(ps) }];
  }
  return recs;
}
/** SAT の数の書き方 (NaN は書けないので 0 にする) */
function satNum(v: number): string {
  if (Number.isNaN(v)) return '0';
  if (v === Infinity) return '1e999';
  if (v === -Infinity) return '-1e999';
  if (Object.is(v, -0)) return '-0';
  return pick([String(v), v.toExponential(), String(v)]);
}
function toSat(recs: Rec[]): string {
  const ver = pick([700, 106, 400, 21800, 199, 200]);
  const L = [pick([`${ver} 0 1 0`, ` ${ver} 0 1 0 `, `${ver}`, `+${ver} 1`, `\u3000${ver} 0`, 'x 0 1', '']), '@7 unknown 14 ACIS 7.0 NT 24 Mon Jan 01 00:00:00 2000', '1 9.9999999999999995e-07 1e-10'];
  if (rnd(3) === 0) L.splice(2, 1);
  if (rnd(4) === 0) L.splice(1, 0, '', '  ');
  let no = 0;
  for (const r of recs) {
    let line = '';
    if (rnd(8) === 0) { no += 1 + rnd(3); line += '-' + no + ' '; } else no++;
    line += r.type;
    for (const t of r.toks) {
      line += pick([' ', ' ', '  ', '\t']);
      if (t.k === 'p') line += '$' + t.v;
      else if (t.k === 'n') line += satNum(t.v as number);
      else if (t.k === 'i') line += t.v;
      else line += '@' + (t.v as string).length + ' ' + t.v;
    }
    line += pick([' #', ' #', '#', ' # ']);
    L.push(line);
  }
  L.push(pick(['End-of-ACIS-data ', 'End-of-ASM-data', 'End-of-ACIS-History-Section', '']));
  return L.join(pick(['\n', '\r\n', '\n']));
}
function toSab(recs: Rec[]): Uint8Array {
  const a: number[] = [];
  const u32 = (v: number) => { for (let i = 0; i < 4; i++) a.push((v >>> (8 * i)) & 255); };
  const f64 = (v: number) => a.push(...new Uint8Array(new Float64Array([v]).buffer));
  const str = (tag: number, t: string) => {
    const b = [...t].map(c => c.charCodeAt(0) & 255);
    a.push(tag);
    if (tag === 0x08) a.push(b.length & 255, b.length >> 8); else if (tag === 0x09 || tag === 0x12) u32(b.length); else a.push(b.length);
    a.push(...b);
  };
  for (const c of pick(['ACIS BinaryFile', 'ASM BinaryFile4'])) a.push(c.charCodeAt(0));
  u32(pick([21800, 700, 106, 199])); u32(recs.length); u32(1); u32(0);
  str(0x07, 'unknown'); str(0x07, 'ACIS 218.00 NT'); str(0x07, 'Mon Jan 01 00:00:00 2000');
  f64(1); a.push(0x06); f64(1e-6); a.push(0x06); f64(1e-10);
  a.splice(a.length - 26, 0, 0x06);
  for (const r of recs) {
    const ps = r.type.split('-');
    ps.forEach((x, k) => str(k === ps.length - 1 ? 0x0d : 0x0e, x));
    const t = r.toks;
    for (let i = 0; i < t.length; i++) {
      const x = t[i];
      if (x.k === 'p') { a.push(0x0c); a.push(...new Uint8Array(new Int32Array([x.v as number]).buffer)); continue; }
      if (x.k === 'i') {
        if (x.v === 'T') a.push(0x0b); else if (x.v === 'F') a.push(0x0a); else if (x.v === '{') a.push(0x0f); else if (x.v === '}') a.push(0x10);
        else str(pick([0x0d, 0x0d, 0x0e]), x.v as string);
        continue;
      }
      if (x.k === 's') { str(pick([0x07, 0x08, 0x09, 0x12]), x.v as string); continue; }
      const v = x.v as number;
      // 3 つ続く数はときどき 0x13 (位置)・0x14 (向き)、2 つは 0x16
      if (rnd(3) === 0 && t[i + 1]?.k === 'n' && t[i + 2]?.k === 'n') { a.push(pick([0x13, 0x14])); f64(v); f64(t[i + 1].v as number); f64(t[i + 2].v as number); i += 2; continue; }
      if (rnd(8) === 0 && t[i + 1]?.k === 'n') { a.push(0x16); f64(v); f64(t[i + 1].v as number); i += 1; continue; }
      if (Number.isInteger(v) && !Object.is(v, -0) && rnd(2)) {
        if (v >= -128 && v <= 127 && rnd(2)) { a.push(0x02, v & 255); continue; }
        if (v >= -32768 && v <= 32767 && rnd(2)) { a.push(0x03, v & 255, (v >> 8) & 255); continue; }
        if (v >= -(2 ** 31) && v < 2 ** 31) { a.push(pick([0x04, 0x15])); a.push(...new Uint8Array(new Int32Array([v]).buffer)); continue; }
        a.push(0x17); a.push(...new Uint8Array(new BigInt64Array([BigInt(v)]).buffer)); continue;
      }
      if (rnd(10) === 0) { a.push(0x05); a.push(...new Uint8Array(new Float32Array([v]).buffer)); continue; }
      a.push(0x06); f64(v);
    }
    a.push(0x11);
  }
  for (const x of pick(['End-of-ACIS-data', 'End', 'Endless-thing'])) void x;
  const end = pick(['End-of-ACIS-data', 'End-of-ASM-data', 'Ending']);
  end.split('-').forEach((x, k, all) => str(k === all.length - 1 ? 0x0d : 0x0e, x));
  return new Uint8Array(a);
}
const WILD = ['#', '$', '@', '-', '\n', '\r', '\t', ' ', '\u3000', '\u00a0', '\ufeff', 'e', '.', '+', '0', '9', 'a', 'Z', '日', '{', '}', '$-0', '@99999999999999 ', '-12 ', '1e999'];
function breakText(s: string): string {
  const k = rnd(5);
  if (k === 0) return s;
  if (k === 1) return s.slice(0, rnd(s.length + 1));
  let o = s;
  for (let m = 1 + rnd(6); m > 0; m--) {
    const at = rnd(o.length + 1), op = rnd(3);
    o = op === 0 ? o.slice(0, at) + pick(WILD) + o.slice(at) : op === 1 ? o.slice(0, at) + o.slice(at + 1 + rnd(4)) : o.slice(0, at) + pick(WILD) + o.slice(at + 1);
  }
  return o;
}
function breakBytes(u: Uint8Array, keepHead = 0): Uint8Array {
  const k = rnd(5);
  if (k === 0) return u;
  if (k === 1) return u.slice(0, keepHead + rnd(Math.max(1, u.length - keepHead + 1)));
  const o = u.slice();
  for (let m = 1 + rnd(6); m > 0; m--) { const at = keepHead + rnd(Math.max(1, o.length - keepHead)); if (at < o.length) o[at] = rnd(3) ? rnd(256) : pick([0x00, 0x06, 0x0c, 0x11, 0x0d, 0x0e, 0x13, 0x17, 0x18, 0xff]); }
  return o;
}

describe('ACIS の読みと辺 (0.9480 までの TypeScript と比べる)', () => {
  test('乱数の SAT (文字のまま・バイトにして)', () => {
    const kinds = new Map<string, number>();
    for (let n = 0; n < N; n++) {
      const text = breakText(toSat(genRecs()));
      const r = acisBoth(text, rnd(2) ? 'sat' : 'acis', 'SAT ' + n + ' ' + JSON.stringify(text.slice(0, 2000)));
      const k = r.slice(0, 6);
      kinds.set(k, (kinds.get(k) || 0) + 1);
      // 1 バイトを 1 字として読む道 (DWG の版 1 は文字にしてから渡すが、parseAcis はバイトも受ける)
      if (n % 3 === 0) { const b = Uint8Array.from(text, c => c.charCodeAt(0) & 255); if (!New.isSab(b)) acisBoth(b, 'acis', 'SAT バイト ' + n); }
    }
    // 描けた・null・例外のどれもあること (比べる道が偏っていない)
    expect([...kinds.keys()].sort()).toEqual(expect.arrayContaining(['ok [{"', 'ok nul']));
  });
  test('乱数の SAB', () => {
    let drew = 0, errs = 0;
    for (let n = 0; n < N; n++) {
      const u = breakBytes(toSab(genRecs()), 15);
      const r = acisBoth(u, rnd(2) ? 'sab' : 'acis', 'SAB ' + n + ' ' + Buffer.from(u).toString('base64'));
      if (r.startsWith('ok [{')) drew++;
      if (r.startsWith('err')) errs++;
    }
    expect(drew).toBeGreaterThan(N / 20);
    expect(errs).toBeGreaterThan(0);
  });
  test('向きが無限大の球・トーラス (0.9480 までは TypeError で止まった)', () => {
    for (const s of ['sphere-surface $-1 -1 $-1 0 0 0 5 1 0 0 1e999 0 0 forward_v #', 'torus-surface $-1 -1 $-1 0 0 0 1e999 0 0 5 1 #', 'sphere-surface $-1 -1 $-1 0 0 0 5 1 0 0 0 0 1e999 #']) {
      const text = ['700 0 1 0', '@7 unknown 14 ACIS 7.0 NT 24 Mon Jan 01 00:00:00 2000', '1 1e-06 1e-10', 'face $-1 -1 $-1 $-1 $-1 $-1 $1 forward single #', s, 'End-of-ACIS-data'].join('\n');
      acisBoth(text, 'sat', s);
    }
  });
  test('辺の数の上限 (20 万) を越える立体', () => {
    const recs: Rec[] = [{ type: 'point', toks: [{ k: 'p', v: -1 }, { k: 'n', v: 0 }, { k: 'n', v: 0 }, { k: 'n', v: 0 }] }, { type: 'point', toks: [{ k: 'p', v: -1 }, { k: 'n', v: 1 }, { k: 'n', v: 2 }, { k: 'n', v: 0 }] },
      { type: 'vertex', toks: [{ k: 'p', v: -1 }, { k: 'p', v: 0 }] }, { type: 'vertex', toks: [{ k: 'p', v: -1 }, { k: 'p', v: 1 }] }];
    for (let i = 0; i < 200010; i++) recs.push({ type: 'edge', toks: [{ k: 'p', v: 2 }, { k: 'p', v: 3 }] });
    const sat = ['700 0 1 0', '@7 unknown 14 ACIS 7.0 NT 24 Mon Jan 01 00:00:00 2000', '1 1e-06 1e-10', ...recs.map(r => r.type + ' ' + r.toks.map(t => t.k === 'p' ? '$' + t.v : String(t.v)).join(' ') + ' #'), 'End-of-ACIS-data'].join('\n');
    const r = acisBoth(sat, 'sat', '上限');
    expect(r.split('CadLine').length - 1).toBe(200000);
  });
});

// =================================================================================================
// 代理図形の見本作り
class W {
  a: number[] = [];
  rl(v: number) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v | 0, true); this.a.push(...b); return this; }
  rd(v: number) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); this.a.push(...b); return this; }
  p3(x = num(), y = num(), z = rnd(3) ? 0 : num()) { return this.rd(x).rd(y).rd(z); }
  raw(b: number[]) { this.a.push(...b); return this; }
}
/** ビットの並び (DWG の BS・BL・BD・RD・DD) */
class Bits {
  bits: number[] = [];
  bit(b: number) { this.bits.push(b ? 1 : 0); return this; }
  byte(v: number) { for (let i = 7; i >= 0; i--) this.bit((v >> i) & 1); return this; }
  bytes(b: Uint8Array) { for (const x of b) this.byte(x); return this; }
  rd(v: number) { return this.bytes(new Uint8Array(new Float64Array([v]).buffer)); }
  bs(v: number) { if (v === 0 && rnd(2)) return this.bit(1).bit(0); if (v === 256 && rnd(2)) return this.bit(1).bit(1); if (v >= 0 && v < 256 && rnd(2)) return this.bit(0).bit(1).byte(v); return this.bit(0).bit(0).byte(v & 255).byte((v >> 8) & 255); }
  bl(v: number) { if (v === 0 && rnd(2)) return this.bit(1).bit(0); if (v >= 0 && v < 256 && rnd(2)) return this.bit(0).bit(1).byte(v); this.bit(0).bit(0); for (let i = 0; i < 4; i++) this.byte((v >>> (8 * i)) & 255); return this; }
  bd(v: number) { if (v === 1 && rnd(2)) return this.bit(0).bit(1); if (Object.is(v, 0) && rnd(2)) return this.bit(1).bit(0); return this.bit(0).bit(0).rd(v); }
  dd(def: number, v: number) {
    const k = Object.is(v, def) ? 0 : rnd(4);
    if (k === 0) return this.bit(0).bit(0);
    if (k === 3) return this.bit(1).bit(1).rd(v);
    const b = new Uint8Array(new Float64Array([v]).buffer);
    if (k === 1) return this.bit(0).bit(1).byte(b[0]).byte(b[1]).byte(b[2]).byte(b[3]);
    return this.bit(1).bit(0).byte(b[4]).byte(b[5]).byte(b[0]).byte(b[1]).byte(b[2]).byte(b[3]);
  }
  out() { const u = new Uint8Array((this.bits.length + 7) >> 3); this.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); }); return u; }
}
function lwpolyBits(ver: number): Uint8Array {
  const b = new Bits();
  const f = pick([0, 0x200, 0x10, 0x210, 1, 0x11, 4 | 8 | 2, 0x20, 0x400, 0x401 | 0x10, rnd(0x800), -1]);
  b.bs(f);
  if (f & 4) b.bd(num());
  if (f & 8) b.bd(num());
  if (f & 2) b.bd(num());
  if (f & 1) { b.bd(0); b.bd(0); b.bd(pick([1, -1, num()])); }
  const np = pick([0, 1, 2, 3, 5, 20, -1, 3000000]), nb = (f & 0x10) ? pick([np, 0, 1, np + 1]) : 0;
  b.bl(np);
  if (f & 0x10) b.bl(nb);
  if (ver >= 24 && (f & 0x400)) b.bl(pick([0, 1, np]));
  if (f & 0x20) b.bl(pick([0, 2]));
  let px = 0, py = 0;
  for (let i = 0; i < Math.min(np, 30); i++) {
    const x = rnd(3) ? px + rnd(5) : num(), y = rnd(3) ? py + rnd(5) : num();
    if (i === 0 || ver <= 14) { b.rd(x); b.rd(y); } else { b.dd(px, x); b.dd(py, y); }
    px = x; py = y;
  }
  for (let i = 0; i < Math.min(nb, 30); i++) b.bd(pick([0, -0, 0.5, -1, 1, NaN, num()]));
  return b.out();
}
const sjis = [[0x83, 0x65, 0x83, 0x58, 0x83, 0x67], [0x41, 0x42], [], [0x81, 0x40, 0x25, 0x25, 0x63], [0xff, 0xfe]];
function gfxItem(ver: number): [number, number[]] {
  const w = new W();
  const t = pick([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 19, 20, 20, 22, 23, 24, 25, 27, 27, 28, 29, 30, 31, 31, 32, 33, 36, 37, 38, 99]);
  switch (t) {
    case 2: w.p3().rd(pick([1, 5, 0, -1, num()])).p3(0, 0, pick([1, -1, 0])); break;
    case 3: w.p3().p3().p3(); if (rnd(4) === 0) w.raw([0, 0]); break;
    case 4: w.p3().rd(pick([1, 5, num()])).p3(0, 0, pick([1, -1, 0, num()])).p3(pick([1, 0, num()]), pick([0, 1, num()]), 0).rd(pick([Math.PI / 2, -Math.PI, 2 * Math.PI, 0, num()])); if (rnd(3)) w.rl(pick([0, 1, 2, 3])); break;
    case 5: { const r = rnd(4) ? 10 : num(); w.p3(r, 0, 0).p3(0, r, 0).p3(-r, 0, 0); if (rnd(4) === 0) w.p3(1, 1, 0).p3(2, 2, 0).p3(3, 3.0000000001, 0); if (rnd(3)) w.rl(pick([0, 1, 2])); break; }
    case 6: case 7: case 32: { const n = pick([0, 1, 2, 3, 5, -1, 100]); w.rl(n); for (let i = 0; i < Math.min(Math.max(n, 0), 8); i++) w.p3(); if (t === 32) w.p3(0, 0, 1); break; }
    case 8: { const r = pick([2, 3, 1, 0, -1]), c = pick([2, 3, 1]); w.rl(r).rl(c); for (let i = 0; i < Math.max(0, r * c); i++) w.p3(); break; }
    case 9: {
      const nv = pick([3, 4, 0, -1, 50]); w.rl(nv);
      for (let i = 0; i < Math.min(Math.max(nv, 0), 6); i++) w.p3(rnd(4), rnd(4), 0);
      const faces = [pick([3, -3, 4]), 0, 1, 2, pick([3, 2]), 2, 3, 0];
      w.rl(faces.length + (rnd(5) === 0 ? 3 : 0)); for (const x of faces) w.rl(x);
      if (rnd(2)) { const ef = pick([0, 0x40, 0x41, 0x47, 0x60, 0x10000]); w.rl(ef); for (let i = 0; i < 7 * ((ef & 0x40 ? 1 : 0) + (ef & 1) + (ef & 2 ? 1 : 0) + (ef & 4 ? 1 : 0) + (ef & 0x20 ? 1 : 0)); i++) w.rl(pick([0, 0, 1, 2])); }
      break;
    }
    case 10: case 36: case 11: case 38: {
      w.p3().p3(0, 0, pick([1, -1, num()])).p3(pick([1, 0, num()]), pick([0, 1, num()]), 0);
      const uni = t === 36 || t === 38;
      if (t === 10 || t === 36) w.rd(pick([2.5, 0, -1, num()])).rd(pick([1, 0, 0.8, NaN])).rd(pick([0, 0.2, 1.6, num()]));
      const s = pick(sjis);
      if (uni) { const str = pick(['ABC', '日本', '', '%%c50']); for (const c of str) { const k = c.charCodeAt(0); w.raw([k & 255, k >> 8]); } w.raw([0, 0]); while (w.a.length % 4) w.raw([0]); }
      else { w.raw([...s, 0]); while (w.a.length % 4) w.raw([0]); }
      if (t === 11 || t === 38) { w.rl(pick([-1, 0, 1, 2, 100])).rl(pick([0, 1])).rd(pick([2.5, 0, num()])).rd(pick([1, 0.7])).rd(pick([0, 0.3, 2])).rd(0); for (let i = 0; i < 5; i++) w.rl(rnd(3) ? 0 : 1); }
      break;
    }
    case 12: case 13: w.p3().p3(); break;
    case 14: w.rl(pick([0, 1, 7, 256, 257, -5])); break;
    case 22: w.rl(pick([0xC0000000, 0xC1000000, 0xC2FF8000, 0xC3000005, 0xC3000000, 0xC3001234, 0xC5000000, 0x12345678])); break;
    case 18: w.rl(pick([0x7fff, -1, 3, 0])); break;
    case 23: w.rl(pick([-1, -2, -3, 0, 50, 211, 212, -4])); break;
    case 20: w.rl(pick([0, 1, 1])); break;
    // 【追加 0.14321】画層の番号・線種の尺度・切り抜き
    case 16: w.rl(pick([0, 1, 5, -1])); break;
    case 24: w.rd(pick([1, 0.5, 0, -1, num()])); break;
    case 27: {
      const n = pick([2, 3, 4, 0, 1, -1, 100]); w.p3(0, 0, 1).p3(0, 0, 0).rl(n);
      for (let i = 0; i < Math.min(Math.max(n, 0), 6); i++) w.rd(pick([-10, 0, 10, num()])).rd(pick([-10, 0, 10]));
      const m = [1, 0, 0, pick([0, 3, num()]), 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; if (rnd(8) === 0) m[0] = 0;
      for (const x of m) w.rd(x); for (let i = 0; i < 16; i++) w.rd(0);
      w.rl(0).rl(0).rd(0).rd(0); if (rnd(4)) w.rl(pick([0, 1]));
      break;
    }
    case 29: case 30: { const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; if (rnd(2)) { m[3] = num(); m[7] = num(); } if (rnd(3) === 0) { m[0] = -1; } if (rnd(4) === 0) { const a = num(); m[0] = Math.cos(a); m[1] = -Math.sin(a); m[4] = Math.sin(a); m[5] = Math.cos(a); } if (rnd(6) === 0) m[rnd(12)] = num(); if (rnd(10) === 0) m[2] = 0.5; for (const x of m) w.rd(x); break; }
    case 33: { const b = lwpolyBits(ver); const n = rnd(8) ? b.length : pick([0, -1, b.length + 50]); w.rl(n).raw([...b]); while (w.a.length % 4) w.raw([0]); break; }
    default: for (let i = rnd(6); i > 0; i--) w.rl(rnd(100));
  }
  return [t, w.a];
}
function makeGfx(ver: number, nItems = 1 + rnd(25)): Uint8Array {
  const items: number[][] = [];
  for (let i = 0; i < nItems; i++) {
    const [t, b] = gfxItem(ver);
    const h = new W().rl(rnd(30) ? b.length + 8 : pick([0, 4, b.length + 4, b.length + 1000])).rl(t);
    items.push([...h.a, ...b]);
  }
  const body = items.flat();
  const h = new W().rl(8 + body.length).rl(rnd(15) ? items.length : pick([0, items.length + 5, 1]));
  return new Uint8Array([...h.a, ...body]);
}

describe('代理図形 (0.9480 までの TypeScript と比べる)', () => {
  test('乱数の項目の並び', () => {
    let drew = 0, warned = 0;
    for (let n = 0; n < N; n++) {
      const ver = pick([14, 15, 18, 21, 24, 27, 32]);
      const u = breakBytes(makeGfx(ver), 8);
      const base = props();
      if (rnd(4) === 0) base.alpha = 0.5;
      if (rnd(4) === 0) base.ltScale = 2;
      const opt = rnd(3) ? { ver, decoder: rnd(2) ? new TextDecoder('shift_jis') : null, layers: ['0', 'A'] } : {};
      const r = proxyBoth(u, base, opt, 'gfx ' + n + ' ' + ver + ' ' + Buffer.from(u).toString('base64'));
      if (r.startsWith('ok [{')) drew++;
      if (!r.includes('"samples":[]')) warned++;
    }
    expect(drew).toBeGreaterThan(N / 4);
    expect(warned).toBeGreaterThan(N / 20);
  });
  test('図形の数の上限 (20 万) を越える代理図形', () => {
    const items: number[] = [];
    let count = 0;
    for (let i = 0; i < 1100; i++) {   // 面の組 1 つで辺 190 本ほど × 1100 = 20 万本を越える
      const w = new W().rl(20);
      for (let k = 0; k < 20; k++) w.p3(k, i, 0);
      const faces: number[] = [];
      for (let a = 0; a < 20; a++) for (let b = a + 1; b < 20; b++) faces.push(2, a, b);
      w.rl(faces.length); for (const x of faces) w.rl(x);
      items.push(...new W().rl(w.a.length + 8).rl(9).a, ...w.a);
      count++;
    }
    const u = new Uint8Array([...new W().rl(8 + items.length).rl(count).a, ...items]);
    const r = proxyBoth(u, props(), {}, '上限');
    expect(r).toContain('個を超えたので');
  });
});

// =================================================================================================
// 実物の図面 (KERNELS_CAD=フォルダー; …)。読み取りの途中で渡したものを全部、新旧で比べる
const dirs = (process.env.KERNELS_CAD || '').split(';').filter(d => d && fs.existsSync(d));
const files = dirs.flatMap(function walk(d: string): string[] { return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.(dwg|dxf)$/i.test(e.name) ? [path.join(d, e.name)] : []); });
describe.skipIf(!files.length)('実物の DWG・DXF (KERNELS_CAD)', () => {
  test('ACIS・代理図形に渡したものを新旧で比べる', async () => {
    let nA = 0, nP = 0, drawnA = 0, drawnP = 0;
    const all: { acis: typeof seen.acis; proxy: typeof seen.proxy }[] = [];
    for (const f of files) {
      seen.acis.length = 0; seen.proxy.length = 0;
      seen.on = true;
      const b = fs.readFileSync(f);
      const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
      try { await (f.toLowerCase().endsWith('.dwg') ? DwgReader.parse(ab, path.basename(f)) : DxfReader.parse(ab, path.basename(f))); } catch { /* 読めない図面も、渡したものは比べる */ }
      seen.on = false;
      all.push({ acis: seen.acis.slice(), proxy: seen.proxy.slice() });
      for (const x of seen.acis) {
        const r = acisBoth(x.src, x.f === 'parseSab' ? 'sab' : 'acis', f + ' ACIS ' + nA);
        nA++; if (r.startsWith('ok [{')) drawnA++;
      }
      for (const x of seen.proxy) {
        const r = proxyBoth(x.u, x.base as EntityProperties, x.opt as object, f + ' 代理図形 ' + nP);
        nP++; if (r.startsWith('ok [{')) drawnP++;
      }
    }
    console.log(`実物 ${files.length} 個: ACIS ${nA} (描けた ${drawnA})・代理図形 ${nP} (描けた ${drawnP})`);
    if (process.env.KERNELS_BENCH) {   // 速さ: 渡したものを新旧で 5 回ずつ読み、短い方を比べる
      const P = new EntityProperties();
      const time = (f: () => void) => { let best = Infinity; for (let k = 0; k < 5; k++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); } return best; };
      const acisNew = time(() => { for (const a of all) for (const x of a.acis) { try { const d = x.f === 'parseSab' ? New.parseSab(x.src as Uint8Array) : New.parseAcis(x.src); if (d) New.acisWireframe(d, P); } catch { /* 比べるのは時間だけ */ } } });
      const acisRef = time(() => { for (const a of all) for (const x of a.acis) { try { const d = x.f === 'parseSab' ? Ref.parseSab(x.src as Uint8Array) : Ref.parseAcis(x.src); if (d) Ref.acisWireframe(d, P); } catch { /* 同上 */ } } });
      const pxNew = time(() => { for (const a of all) for (const x of a.proxy) NewPx.proxyGraphicsEntities(x.u, x.base as EntityProperties, x.opt as never); });
      const pxRef = time(() => { for (const a of all) for (const x of a.proxy) RefPx.proxyGraphicsEntities(x.u, x.base as EntityProperties, x.opt as never); });
      console.log(`速さ ACIS 新 ${acisNew.toFixed(1)} ms・旧 ${acisRef.toFixed(1)} ms (${(acisNew / acisRef).toFixed(2)} 倍)、代理図形 新 ${pxNew.toFixed(1)} ms・旧 ${pxRef.toFixed(1)} ms (${(pxNew / pxRef).toFixed(2)} 倍)`);
    }
  }, 1800000);
});
