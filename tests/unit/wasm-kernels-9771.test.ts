// 【追加 0.9771】EMF・WMF の図を SVG にする所 (jtd.ts の emfSvg・wmfSvg・parseEmbeddedPress、common/wmfc.ts の splitWmfc) を
// rust/kernels (metafile.rs) に移したものが、0.9371 までの TypeScript (tests/unit/ref/jtd-ts.ts・wmfc-ts.ts に凍結) と同じ結果を返すかを比べる。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。KERNELS_JTD=フォルダー (; 区切り) の実物の一太郎の文書の図は wasm-kernels-9371 が比べる。
// Node の TextDecoder('shift_jis') は、2 バイト目が ASCII の読めない組で ASCII の字を捨てる (WHATWG Encoding と Chrome・Edge は捨てずに
// 読み直す)。部品は WHATWG のとおりに作ったので、比べるときだけ前の TypeScript の側の Shift_JIS を WHATWG のとおりにする
// (2 バイトの字の表は Node のものを使う。Node と Chrome の表は同じ)。Chrome そのものとの比べは tests/regress/metafile-wasm-compare.mjs
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import { splitWmfc } from '../../src/common/wmfc';
import * as RefJtd from './ref/jtd-ts';
import * as RefWmfc from './ref/wmfc-ts';
import { run, whatwgSjis } from './jtd-compare';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9771) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const f32 = (v: number) => [...new Uint8Array(new Float32Array([v]).buffer)];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const i16r = (span = 2000) => (rnd(span * 2) - span) & 0xffff;
const i32r = (span = 20000) => (rnd(span * 2) - span) >>> 0;

// ---- 前の TypeScript の側の Shift_JIS を WHATWG のとおりに (jtd-compare の whatwgSjis) ----
beforeAll(() => { restore = whatwgSjis(); });
let restore = () => {};
afterAll(() => {
  restore();
  if (process.env.KERNELS_SHOW) console.log('図になった数', drawn);
  // 図になる入力を作れていること (作れていなければ比べても意味が薄い)
  for (const k of ['emfSvg', 'wmfSvg', 'parseEmbeddedPress', 'wmfSvg 倍率', 'emfSvg 行列']) expect(drawn[k] || 0, k).toBeGreaterThan(N / 20);
});

/** 違えば、最初に違う所の前後を出す (fp の指紋だけでは何が違うか分からないため) */
const show = (f: () => unknown) => { try { return JSON.stringify(f(), (_k, x) => x instanceof Uint8Array ? [...x].join(',') : x); } catch (e) { return 'err ' + (e as Error).message; } };
/** 図になった数 (乱数が図になる入力を作れているかの目安。種類ごと) */
const drawn: Record<string, number> = {};
const same = (tag: string, a: () => unknown, b: () => unknown) => {
  const x = run(a), y = run(b);
  const kind = tag.replace(/ \d+$/, '');
  if (x.startsWith('ok ') && x !== run(() => null)) drawn[kind] = (drawn[kind] || 0) + 1;
  if (x !== y) {
    const p = show(a) ?? '', q = show(b) ?? '';
    let i = 0; while (i < p.length && p[i] === q[i]) i++;
    expect(p.slice(Math.max(0, i - 120), i + 120), tag).toBe(q.slice(Math.max(0, i - 120), i + 120));
  }
  expect(x, tag).toBe(y);
};
/** 壊す (ときどき) */
function mutate(b: number[]): number[] {
  if (rnd(4)) return b;
  const c = b.slice();
  for (let k = 1 + rnd(4); k > 0; k--) {
    const r = rnd(4);
    if (r === 0 && c.length) c[rnd(c.length)] = rnd(256);
    else if (r === 1) c.length = Math.max(0, c.length - 1 - rnd(40));
    else if (r === 2 && c.length) c.splice(rnd(c.length), 0, ...Array.from({ length: 1 + rnd(8) }, () => rnd(256)));
    else if (c.length > 8) { const p = rnd(c.length - 4); c.splice(p, 4, ...le32(rnd(2) ? rnd(300) : rnd(0x7fffffff))); }
  }
  return c;
}
const utf16 = (s: string) => [...s].flatMap(ch => { const u: number[] = []; for (let i = 0; i < ch.length; i++) u.push(...le16(ch.charCodeAt(i))); return u; });
const sampleText = () => pick(['日本語の図', 'A<b>&"\'c', 'x\u0001y', '  ', '', '\uD800z', '寸法 1,250 mm', 'Ａ１']);

// ---- EMF ----
function emfRecord(): number[] {
  const t = pick([33, 34, 35, 36, 39, 95, 93, 94, 82, 37, 37, 37, 40, 19, 22, 24, 86, 84, 84, 85, 87, 88, 89, 91, 90, 42, 43, 45, 46, 47, 57, 27, 54, 38, 76, 10, 12, 18, 28, 58, 70, 98, 59, 48, 99, 200]);
  let body: number[] = [];
  const pts = (n: number) => Array.from({ length: n }, () => [...le16(i16r()), ...le16(i16r())]).flat();
  switch (t) {
    case 34: body = le32(pick([-1 >>> 0, 0])); break;
    case 35: case 36: body = [...[pick([1, 0.5, -1, 2]), rnd(3) - 1, rnd(3) - 1, pick([1, 0.5, 3]), rnd(200) - 100, rnd(200) - 100].flatMap(v => f32(rnd(30) ? v : pick([Infinity, 1e9, 1e-9, -0.000001]))), ...(t === 36 ? le32(pick([1, 2, 3, 4, 5])) : [])]; break;
    case 39: body = [...le32(rnd(6)), ...le32(pick([0, 1, 2])), ...le32(rnd(0xffffff)), ...le32(0)]; break;
    case 95: body = [...le32(rnd(6)), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(pick([0, 1, 16])), ...le32(rnd(40)), ...le32(pick([0, 0, 2])), ...le32(rnd(0xffffff)), ...le32(0), ...le32(0)]; break;
    case 93: case 94: body = [...le32(rnd(6)), ...le32(0)]; break;
    case 82: { const name = utf16(pick(['ＭＳ 明朝', 'Arial', 'a"<>', ''])).concat(Array(64).fill(0)).slice(0, 64);
      body = [...le32(rnd(6)), ...le32(i32r(300)), ...le32(0), ...le32(pick([0, 0, 900])), ...le32(0), ...le32(pick([0, 400, 700, 1000, -5].map(v => v >>> 0))), rnd(2), 0, 0, 0, ...le32(0), ...le32(0), ...name, ...Array(rnd(2) ? 0 : 200).fill(0)]; break; }
    case 37: body = le32(rnd(3) ? rnd(6) : 0x80000000 + pick([0, 4, 5, 6, 7, 8, 14, 3])); break;
    case 40: body = le32(rnd(6)); break;
    case 19: case 22: case 24: case 57: body = le32(t === 22 ? pick([0, 24, 6, 2, 8, 30]) : t === 24 ? rnd(0xffffff) : rnd(3)); break;
    case 86: { const n = pick([2, 3, 5, 1, 0]); body = [...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(n), ...pts(n)]; break; }
    case 84: { const s = utf16(sampleText()), n = s.length / 2, dx = rnd(2);
      body = [...Array(16).fill(0), ...le32(pick([2, 1])), ...le32(0), ...le32(0), ...le32(i32r()), ...le32(i32r()), ...le32(n), ...le32(76), ...le32(pick([0, 0, 16, 4])), ...Array(16).fill(0), ...le32(dx ? 76 + s.length + (s.length % 4) : 0), ...s, ...(s.length % 4 ? [0, 0] : []), ...(dx ? Array.from({ length: n }, () => le32(rnd(30))).flat() : [])];
      break; }
    case 85: case 87: case 88: case 89: { const n = pick([1, 2, 3, 4, 7, 0]); body = [...Array(16).fill(0), ...le32(n), ...pts(n)]; break; }
    case 91: case 90: { const c = [1 + rnd(4), 1 + rnd(4)], n = c[0] + c[1] - rnd(2); body = [...Array(16).fill(0), ...le32(2), ...le32(n), ...le32(c[0]), ...le32(c[1]), ...pts(n)]; break; }
    case 42: case 43: body = [...le32(i32r()), ...le32(i32r()), ...le32(i32r()), ...le32(i32r())]; break;
    case 45: case 46: case 47: { const a = [i32r(500), i32r(500), i32r(500), i32r(500)]; const s = rnd(3) ? [i32r(), i32r(), i32r(), i32r()] : [a[0], a[1], a[0], a[1]]; body = [...a, ...s].flatMap(le32); break; }
    case 27: case 54: body = [...le32(i32r()), ...le32(i32r())]; break;
    case 38: body = [...le32(rnd(6)), ...le32(pick([0, 5, 1])), ...le32(i32r(20)), ...le32(0), ...le32(rnd(0xffffff))]; break;
    case 76: body = [...Array(32).fill(0), ...le32(pick([0x00aa0029, 0xcc0020])), ...Array(52).fill(0)]; break;
    case 10: case 12: body = [...le32(rnd(3) ? 0 : 5), ...le32(0)]; break;
    case 18: body = le32(rnd(3)); break;
    default: body = Array.from({ length: rnd(5) * 4 }, () => rnd(256));
  }
  while (body.length % 4) body.push(0);
  if (!rnd(15)) body.length = Math.max(0, body.length - 4 * (1 + rnd(3)));
  return [...le32(t), ...le32(8 + body.length), ...body];
}
function emf(n = 1 + rnd(20)): number[] {
  const recs: number[][] = [];
  for (let i = 0; i < n; i++) recs.push(emfRecord());
  // 保存・戻しの数をそろえる (ときどきは崩す)
  let depth = 0;
  for (const r of recs) { const t = r[0]; if (t === 33) depth++; else if (t === 34) depth--; }
  if (rnd(4)) for (let i = recs.length - 1; i >= 0 && depth !== 0; i--) { const t = recs[i][0]; if (depth > 0 && t === 33) { recs.splice(i, 1); depth--; } else if (depth < 0 && t === 34) { recs.splice(i, 1); depth++; } }
  const eofRec = [...le32(14), ...le32(20), ...le32(0), ...le32(0), ...le32(20)];
  const body = [...recs.flat(), ...eofRec];
  const hdrSize = 108, total = hdrSize + body.length;
  const b = [rnd(200) - 100, rnd(200) - 100, 50 + rnd(5000), 50 + rnd(5000)];
  const header = [...le32(1), ...le32(hdrSize), ...b.flatMap(v => le32(v >>> 0)), ...[0, 0, 1000, 800].flatMap(le32), ...ascii(' EMF'), ...le32(0x10000), ...le32(total), ...le32(recs.length + 2), ...Array(hdrSize - 56).fill(0)];
  return [...header, ...body];
}
describe('0.9771 EMF', () => {
  test('emfSvg が同じ (一太郎の図・RTF などの図)', () => {
    for (let k = 0; k < N; k++) {
      const pre = rnd(3) ? 0 : 1 + rnd(30);
      const raw = mutate([...Array(pre).fill(7), ...emf()]);
      const b = new Uint8Array(raw), more = !!rnd(2), max = pick([10000, 200000, 5]);
      const start = rnd(8) ? pre : rnd(raw.length + 4) - 2, length = rnd(8) ? raw.length - pre : rnd(raw.length + 10);
      same('emfSvg ' + k, () => Jtd.emfSvg(b, start, length, max, more), () => RefJtd.Jtd.emfSvg(b, start, length, max, more));
    }
  });
});

// ---- WMF ----
function sjisText(): number[] {
  return pick([
    () => [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea],   // 日本語
    () => ascii('Hello <&>'),
    () => [0x82, 0x41, 0x30, 0x81],   // 読めない組 + 切れた字
    () => Array.from({ length: 1 + rnd(10) }, () => rnd(256)),
    () => [0x20, 0x09, 0x01],
    () => [0x88, 0x9f, 0xb1, 0xde, 0x80, 0xa0, 0xfd],
  ])();
}
function wmfRecord(): number[] {
  const fn = pick([0x020b, 0x020c, 0x020c, 0x020d, 0x020e, 0x0103, 0x00f7, 0x0106, 0x012e, 0x0209, 0x001e, 0x0127, 0x02fa, 0x02fc, 0x0142, 0x02fb, 0x06ff, 0x012d, 0x012d, 0x01f0,
    0x0214, 0x0213, 0x0324, 0x0325, 0x0538, 0x041b, 0x0418, 0x061c, 0x0817, 0x081a, 0x0830, 0x041f, 0x0521, 0x0a32, 0x0a32, 0x0b41, 0x0f43, 0x0940, 0x0416, 0x9999]);
  let a: number[] = [];
  const pts = (n: number) => Array.from({ length: n }, () => [...le16(i16r(500)), ...le16(i16r(500))]).flat();
  switch (fn) {
    case 0x020b: case 0x020d: case 0x0214: case 0x0213: a = [...le16(i16r(300)), ...le16(i16r(300))]; break;
    case 0x020c: case 0x020e: a = [...le16(pick([1000, -1000, 0, 500, 3])), ...le16(pick([1000, 800, -800, 0, 7]))]; break;
    case 0x0106: case 0x012e: a = le16(fn === 0x012e ? pick([0, 6, 2, 24, 8, 30]) : rnd(3)); break;
    case 0x0209: a = le32(rnd(0xffffff)); break;
    case 0x0127: a = le16(pick([-1, -2, 1, 2, 0, -9]) & 0xffff); break;
    case 0x02fa: a = [...le16(rnd(7)), ...le16(i16r(30)), ...le16(0), ...le32(rnd(0xffffff))]; break;
    case 0x02fc: a = [...le16(rnd(4)), ...le32(rnd(0xffffff)), ...le16(0)]; break;
    case 0x02fb: { const name = pick([[0x82, 0x6c, 0x82, 0x72, 0x20, 0x96, 0xbe, 0x92, 0xa9], ascii('Arial'), [0x01, 0x41], []]);
      a = [...le16(pick([-120, 200, 0, 12]) & 0xffff), ...le16(0), ...le16(pick([0, 900, 450])), ...le16(0), ...le16(pick([400, 700])), rnd(2), 0, 0, pick([0, 1, 128, 2]), 0, 0, 0, 0, ...name, ...(rnd(3) ? [0] : [])]; break; }
    case 0x012d: case 0x01f0: a = le16(rnd(8)); break;
    case 0x0324: case 0x0325: { const n = pick([2, 3, 5, 1]); a = [...le16(n), ...pts(n)]; break; }
    case 0x0538: { const c = [2 + rnd(3), pick([2, 3, 1])]; a = [...le16(2), ...le16(c[0]), ...le16(c[1]), ...pts(c[0] + c[1])]; break; }
    case 0x041b: case 0x0418: a = Array.from({ length: 4 }, () => le16(i16r(400))).flat(); break;
    case 0x061c: a = Array.from({ length: 6 }, () => le16(i16r(400))).flat(); break;
    case 0x0817: case 0x081a: case 0x0830: { const box = [i16r(300), i16r(300), i16r(300), i16r(300)]; a = (rnd(3) ? [i16r(), i16r(), i16r(), i16r(), ...box] : [box[0], box[1], box[0], box[1], ...box]).flatMap(le16); break; }
    case 0x041f: a = [...le32(rnd(0xffffff)), ...le16(i16r(100)), ...le16(i16r(100))]; break;
    case 0x0521: { const s = sjisText(); a = [...le16(s.length), ...s, ...(s.length % 2 ? [0] : []), ...le16(i16r(300)), ...le16(i16r(300))]; break; }
    case 0x0a32: { const s = sjisText(), opt = pick([0, 2, 4]); a = [...le16(i16r(300)), ...le16(i16r(300)), ...le16(s.length), ...le16(opt), ...(opt ? Array(8).fill(0) : []), ...s, ...(s.length % 2 ? [0] : []), ...(rnd(2) ? s.flatMap(() => le16(rnd(40))) : [])]; break; }
    case 0x0b41: case 0x0f43: case 0x0940: {
      const w = 1 + rnd(6), h = 1 + rnd(6), bits = pick([1, 4, 8, 24, 32]);
      const colors = bits <= 8 ? 1 << bits : 0, row = Math.ceil(w * bits / 32) * 4;
      const dib = [...le32(40), ...le32(w), ...le32(pick([h, -h]) >>> 0), ...le16(1), ...le16(bits), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...Array.from({ length: colors * 4 + row * h }, () => rnd(256))];
      const pre = fn === 0x0b41 ? 20 : fn === 0x0f43 ? 22 : 16;
      a = [...Array.from({ length: pre / 2 }, () => le16(pick([0, 1, 2, w, h, rnd(40), i16r(50)]))).flat(), ...dib]; break;
    }
    default: a = Array.from({ length: rnd(4) * 2 }, () => rnd(256));
  }
  if (a.length % 2) a.push(0);
  if (!rnd(15)) a.length = Math.max(0, a.length - 2 * (1 + rnd(3)));
  return [...le32((a.length + 6) / 2), ...le16(fn), ...a];
}
function wmf(n = 1 + rnd(25)): number[] {
  const recs: number[][] = [];
  if (rnd(6)) recs.push([...le32(5), ...le16(0x020c), ...le16(pick([1000, -1000, 800])), ...le16(pick([1000, 1200, -500]))]);
  for (let i = 0; i < n; i++) recs.push(wmfRecord());
  if (rnd(8)) recs.push([...le32(3), 0, 0]);
  return [...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0), ...recs.flat()];
}
const wrap = (body: number[], w = pick([1000, 2540, 0, 300001]), h = pick([800, 2540, 1])) => {
  const b = [...ascii('METAFILE'), ...Array(24).fill(0), ...le32(8), ...le32(w), ...le32(h), ...Array(4).fill(0), ...body];
  const words = (b.length - 48) >> 1; b.splice(54, 4, ...le32(rnd(10) ? words : rnd(words + 10)));
  return b;
};
describe('0.9771 WMF', () => {
  test('wmfSvg が同じ', () => {
    for (let k = 0; k < N; k++) {
      const b = new Uint8Array(mutate(wrap(wmf())));
      same('wmfSvg ' + k, () => Jtd.wmfSvg(b), () => RefJtd.Jtd.wmfSvg(b));
    }
  });
});

// ---- WMFC と \x03EmbeddedPress ----
function wmfc(emfBytes: number[], parts: number): number[][] {
  const recs: number[][] = [], per = Math.ceil(emfBytes.length / parts);
  for (let i = 0; i < parts; i++) {
    const cur = emfBytes.slice(i * per, (i + 1) * per);
    const body = [...le16(0x0f), ...le16(0), ...ascii('WMFC'), ...le32(1), ...le32(0x10000), ...le16(0), ...le32(parts - i - 1), ...le32(rnd(10) ? cur.length : cur.length + 4), ...le32(rnd(10) ? emfBytes.length : 3), ...cur];
    if (body.length % 2) body.push(0);
    recs.push([...le32((body.length + 6) / 2), ...le16(0x626), ...body]);
  }
  return recs;
}
describe('0.9771 WMFC・一太郎の埋め込みの図', () => {
  test('splitWmfc が同じ', () => {
    for (let k = 0; k < N / 2; k++) {
      const e = emf(1 + rnd(6));
      const recs = [...(rnd(2) ? [wmfRecord()] : []), ...wmfc(e, 1 + rnd(3)), ...(rnd(2) ? [wmfRecord()] : []), [...le32(3), 0, 0]];
      const w = new Uint8Array(mutate([...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0), ...(rnd(5) ? recs.flat() : wmf().slice(18))]));
      same('splitWmfc ' + k, () => splitWmfc(w), () => RefWmfc.splitWmfc(w));
      const cut = w.slice(0, rnd(w.length + 1));
      same('splitWmfc 切れた ' + k, () => splitWmfc(cut), () => RefWmfc.splitWmfc(cut));
    }
  });
  test('parseEmbeddedPress が同じ', () => {
    let compared = 0, played = 0;
    for (let k = 0; k < N; k++) {
      const e = emf(1 + rnd(10));
      let raw: number[];
      const kind = rnd(4);
      if (kind === 0) raw = [...ascii('ENHMETA\0'), ...Array(24).fill(0), ...e];   // ENHMETA の包み
      else {
        // METAFILE (48) + WMF の頭 (18) + WMFC の注釈 (1 つの形は +94 = 1、+102 = 0、+106 = EMF の長さ、+110 から EMF)
        const parts = kind === 1 ? 1 : 2 + rnd(2);
        const recs = wmfc(e, parts);
        const w = [...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0), ...recs.flat(), ...le32(3), 0, 0];
        raw = [...ascii('METAFILE'), ...Array(24).fill(0), ...le32(8), ...le32(1000), ...le32(800), ...Array(4).fill(0), ...w];
        if (kind === 3) { raw.splice(94, 4, ...le32(rnd(3))); }
        // +66 (WMF の注釈の記録の大きさ) を EMF の終わりに合わせる (1 つの形)
        if (parts === 1 && rnd(6)) raw.splice(66, 4, ...le32((110 + e.length - 66) / 2 | 0));
      }
      const b = new Uint8Array(mutate(raw));
      // 【変更 0.12471】前の TypeScript が読めなかった・白紙にした・画像の記録を残した図は、単体の EMF の読みで描くので比べない (jtd-press-12471.test.ts)
      let old: ReturnType<typeof RefJtd.Jtd.parseEmbeddedPress> | undefined;
      try { old = RefJtd.Jtd.parseEmbeddedPress(b); } catch { old = undefined; }
      if (!old || old.svg.endsWith('"></svg>') || old.unsupportedRecords.some(t => typeof t === 'number' && (t >= 76 && t <= 81 || t === 114 || t === 116))) {
        if (old) drawn.parseEmbeddedPress = (drawn.parseEmbeddedPress || 0) + 1;
        continue;
      }
      // 【変更 0.12531】経路を使う図・frame と bounds の範囲が違う図も、単体の EMF の読みで描くので比べない (結果に byteStart が無い)
      let cur: ReturnType<typeof Jtd.parseEmbeddedPress> | undefined;
      try { cur = Jtd.parseEmbeddedPress(b); } catch { cur = undefined; }
      if (cur && (cur as { byteStart?: number }).byteStart === undefined) { played++; continue; }
      compared++;
      same('parseEmbeddedPress ' + k, () => Jtd.parseEmbeddedPress(b), () => RefJtd.Jtd.parseEmbeddedPress(b));
    }
    expect(compared).toBeGreaterThan(0);
    void played;
  });
});

// ---- 数の文字 (JS の toString と同じ形) は WMF の座標で確かめる: 大きな倍率・小さな倍率 ----
describe('0.9771 数の文字', () => {
  test('大きな・小さな倍率の WMF', () => {
    for (let k = 0; k < N / 3; k++) {
      const recs = [[...le32(5), ...le16(0x020c), ...le16(pick([1, 3, 7, 32767])), ...le16(pick([1, 3, 9, 32767]))], ...Array.from({ length: 4 }, wmfRecord), [...le32(3), 0, 0]];
      const b = new Uint8Array(wrap([...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0), ...recs.flat()], pick([1, 3, 299999, 7]), pick([1, 299999, 13])));
      same('wmfSvg 倍率 ' + k, () => Jtd.wmfSvg(b), () => RefJtd.Jtd.wmfSvg(b));
    }
  });
});
describe('0.9771 数の文字 (EMF の行列)', () => {
  test('いろいろな float32 の行列 (指数の形・丸めの境目も)', () => {
    const rf = () => { const u = new Uint32Array(1); u[0] = (rnd(0x10000) << 16 | rnd(0x10000)) >>> 0; const f = new Float32Array(u.buffer)[0]; return Number.isFinite(f) && Math.abs(f) <= 1e7 ? f : pick([1e-7, 123456.7, 5e-324, 0.1]); };
    for (let k = 0; k < N * 2; k++) {
      const set = [...le32(35), ...le32(32), ...Array.from({ length: 6 }, rf).flatMap(f32)];
      const mod = [...le32(36), ...le32(36), ...Array.from({ length: 6 }, rf).flatMap(f32), ...le32(pick([2, 3]))];
      const poly = [...le32(86), ...le32(36), ...Array(16).fill(0), ...le32(2), ...le16(1), ...le16(2), ...le16(3), ...le16(4)];
      const recs = [set, mod, poly];
      const eofRec = [...le32(14), ...le32(20), ...le32(0), ...le32(0), ...le32(20)];
      const body = [...recs.flat(), ...eofRec], total = 108 + body.length;
      const header = [...le32(1), ...le32(108), ...[0, 0, 100, 100].flatMap(le32), ...[0, 0, 1000, 800].flatMap(le32), ...ascii(' EMF'), ...le32(0x10000), ...le32(total), ...le32(recs.length + 2), ...Array(52).fill(0)];
      const b = new Uint8Array([...header, ...body]);
      same('emfSvg 行列 ' + k, () => Jtd.emfSvg(b, 0, b.length, 10000, true), () => RefJtd.Jtd.emfSvg(b, 0, b.length, 10000, true));
    }
  });
});
