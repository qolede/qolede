// 【追加 0.10611】一太郎の本文の字句を段落・表・改ページ・画像の参照の組 (blocks) にする所 (Jtd.paragraphs) と枠の文字 (Jtd.layoutBoxes) を
// rust/kernels (jtd_blocks.rs) に移したものが、0.10610 までの TypeScript (tests/unit/ref/jtd-ts.ts に凍結) と同じ物を返すかを比べる。
// 比べ方は jtd-compare.ts の fp (鍵の順・指し合う所まで)。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import type { JtdToken } from '../../src/office-core/jtd/entry';
import * as RefJtd from './ref/jtd-ts';
import { canon, run } from './jtd-compare';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10611) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));

function same(tag: string, a: () => unknown, b: () => unknown) {
  const x = run(a), y = run(b);
  if (x !== y) {
    const ca = (() => { try { return canon(a()); } catch (e) { return [String(e)]; } })(), cb = (() => { try { return canon(b()); } catch (e) { return [String(e)]; } })();
    const i = ca.findIndex((l, k) => l !== cb[k]);
    expect(ca.slice(Math.max(0, i - 3), i + 3).join('\n'), tag).toBe(cb.slice(Math.max(0, i - 3), i + 3).join('\n'));
  }
  expect(x, tag).toBe(y);
}

// ---- 字句を直に作る (表・ルビ・改ページ・画像の参照・空白と書式領域のかけら) ----
const CHARS = [0x20, 0x3000, 0x0a, 0x0d, 0x0b, 0x0c, 0x09, 0x1c, 0x1f, 0xa0, 0x2007, 0x202f, 0xfeff, 0x400, 0x490, 0xfe14, 0x200b, 0x2028, 0x1680, 0x3042, 0x41, 0x5c, 0x22, 0x01, 0xfffd];
const text = () => {
  const n = pick([0, 1, 2, 3, 5, 12]);
  let s = '';
  for (let i = 0; i < n; i++) s += rnd(3) ? String.fromCharCode(pick(CHARS)) : String.fromCharCode(0x3042 + rnd(80));
  if (!rnd(20)) s += '\r\n';
  if (!rnd(30)) s += '\u{1F600}';
  return s;
};
function tokens(): JtdToken[] {
  const out: JtdToken[] = [];
  for (let k = rnd(4) ? rnd(40) : rnd(400); k > 0; k--) {
    const r = rnd(12);
    if (r < 3) out.push({ kind: 'text', text: text() });
    else if (r === 3) out.push({ kind: 'inline', selector: pick([3, 3, 1, 19, 0x82]), text: text() });
    else if (r === 4) out.push({ kind: 'skipped', selector: pick([0x82, 0x82, 3, 1]), text: text() });
    else if (r === 5) out.push({ kind: 'ctrl', code: pick([14, 14, 12, 16, 1, 0xffff]) });
    else if (r === 6 || r === 7) out.push({ kind: 'cell' });
    else if (r === 8) out.push({ kind: 'imageAnchor', frameRef: rnd(9), byteStart: rnd(100000) });
    else if (r === 9) out.push({ kind: 'inline', selector: 3, text: text() }, { kind: 'skipped', selector: 0x82, text: text() });
    else if (r === 10) out.push({ kind: 'ctrl', code: 14 });
    else out.push({ kind: 'text', text: pick(['', ' ', '\u0400', '\u200b\ufe14', '\u3000\u3000']) });
  }
  return out;
}

// ---- 枠の文字 (LayoutBoxText): TextV.01 の区間を並べる (宣言の長さの食い違い・途中の印・奇数の長さ・前のごみ) ----
const UNIT_POOL = [0x1c, 0x1d, 0x1e, 0x1f, 0x0a, 0x0c, 0x0e, 0x10, 0x0b, 0x09, 0x0d, 0, 1, 2, 3, 7, 0x12, 0x30, 0x507, 0xa3, 0x50, 0x7fff, 0xffff,
  0xd800, 0xdc00, 0xfe00, 0x3000, 0x3042, 0x41, 0xfeff, 0x20, 0x82, 19, 0x400, 0x200b];
function units(): number[] {
  const u: number[] = [];
  for (let n = rnd(4) ? rnd(80) : rnd(1500); u.length < n;) {
    const r = rnd(10);
    if (r === 0) u.push(28, 0, 14, 0, 48, 65535, 0x507, 0x12, rnd(9), 0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31);   // 画像の参照
    else if (r === 1) u.push(28, 1, 7, 0, rnd(2), pick([1, 3, 19, 0x82]), 29, ...Array.from({ length: rnd(6) }, () => 0x3042 + rnd(50)), ...(rnd(3) ? [30, rnd(4), 31] : []));   // インライン
    else if (r === 2) u.push(28, 0x30, 7, rnd(3), 7, 0, 0x30, pick([31, 28]));   // セルの始まり
    else if (r === 3) u.push(...Array.from({ length: rnd(20) }, () => 0x3042 + rnd(80)));
    else u.push(pick(UNIT_POOL));
  }
  return u;
}
function boxes(): Uint8Array {
  const all: number[] = [];
  for (let k = rnd(5) ? rnd(5) : rnd(40); k > 0; k--) {
    if (!rnd(3)) all.push(...Array.from({ length: rnd(9) }, () => rnd(256)));
    const u = units().flatMap(be16);
    if (!rnd(6)) u.push(rnd(256));
    const n = u.length >> 1;
    all.push(...ascii('TextV.01'), ...be32(rnd(5) ? n : pick([0, n + 3, n * 3, 0xffffffff, Math.max(0, n - 4)])), ...u);
  }
  if (!rnd(8)) all.push(...ascii('TextV.0'));
  return new Uint8Array(all);
}

describe('0.10611 一太郎の段落・表 (Jtd.paragraphs) と枠の文字 (Jtd.layoutBoxes)', () => {
  test('字句から作った段落・表が同じ', () => {
    for (let k = 0; k < N; k++) {
      const t = tokens();
      same('paragraphs ' + k, () => Jtd.paragraphs(t), () => RefJtd.Jtd.paragraphs(t));
    }
  });
  test('画像の参照の組は渡した字句の物を指す', () => {
    const t: JtdToken[] = [{ kind: 'text', text: 'あ' }, { kind: 'imageAnchor', frameRef: 1, byteStart: 2 }, { kind: 'imageAnchor', frameRef: 3, byteStart: 4 }, { kind: 'cell' }, { kind: 'text', text: 'い' }, { kind: 'imageAnchor', frameRef: 5, byteStart: 6 }];
    const b = Jtd.paragraphs(t);
    expect(b[1].anchors![0]).toBe(t[1]);
    expect(b[1].anchors![1]).toBe(t[2]);
    expect(b[2].rows![0][0][1].anchors![0]).toBe(t[5]);
  });
  test('本文の流れから作った段落・表と枠の文字が同じ', () => {
    for (let k = 0; k < N; k++) {
      const d = boxes();
      same('layoutBoxes ' + k, () => Jtd.layoutBoxes(d), () => RefJtd.Jtd.layoutBoxes(d));
      same('paragraphs(parse) ' + k, () => Jtd.paragraphs(Jtd.parse(d)), () => RefJtd.Jtd.paragraphs(RefJtd.Jtd.parse(d)));
    }
  });
});
