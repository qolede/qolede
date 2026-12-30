// 【追加 0.11331】DWG のクラスの表 (AcDb:Classes) の読み (見出し・R2007 からの文字の流れの位置探し・項目の確かめ) を rust/kernels の dwg_tbl.rs
//   (dwg_classes_all) に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/dwg-classes-ts.ts) と乱数の区画で、クラスの表・名前の表・
//   知らせが同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { ClassesTs } from './ref/dwg-classes-ts';

const N = Number(process.env.KERNELS_FUZZ || 2000);
let seed = Number(process.env.KERNELS_SEED || 11849) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
class W {
  bits: number[] = [];
  b(v: number | boolean) { this.bits.push(v ? 1 : 0); return this; }
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bs(v: number) { if (v === 0 && rnd() % 2) return this.n(2, 2); this.n(0, 2); this.rc(v & 255); return this.rc((v >> 8) & 255); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  t(s: string) { this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); return this; }
  tu(s: string) { this.bs(s.length); for (const c of s) { const u = c.charCodeAt(0); this.rc(u & 255); this.rc(u >> 8); } return this; }
}
const NAMES = ['LWPOLYLINE', 'HATCH', 'layout', 'IMAGE', 'AcDbRasterImage', 'GEODATA', 'XRECORD', 'SORTENTSTABLE', 'DBCOLOR', 'ACAD_TABLE', 'A B', '$X_1', '', 'BAD-NAME', 'Mesh',
  'é', '\x82\xa0', 'a\0', 'MULTILEADER', 'ARCALIGNEDTEXT', 'x'.repeat(40)];
const LONG = ['K'.repeat(1100), 'L'.repeat(2100)];   // 文字の流れが 0x4000・0x8000 ビットを越える (大きさの上位の 16 ビット)
const DECS = [null, 'shift_jis', 'windows-1252', 'utf-8', 'gbk'];
function section(v: number, maint: number) {
  const body = new W(), str = new W();
  if (v >= 18) body.bs(rnd() % 600).rc(0).rc(0).b(1);
  const n = rnd() % 6;
  let num = rnd() % 8 === 0 ? 499 : 500;
  for (let i = 0; i < n; i++) {
    body.bs(rnd() % 10 === 0 ? num + 1 : num).bs(rnd() % 4);
    num++;
    const names = [pick(NAMES), pick(NAMES), v >= 21 && rnd() % 6 === 0 ? pick(LONG) : pick(NAMES)];
    if (v >= 21) for (const s of names) str.tu(s); else for (const s of names) body.t(s);
    body.b(rnd() % 2).bs(rnd() % 3 ? 0x1F2 : 0x1F3);
    if (v >= 18) for (let k = 0; k < 5; k++) body.bl(rnd());
  }
  let bits = body.bits;
  if (v >= 21) {
    const S = str.bits.length;
    const tail = new W();
    if (S >= 0x8000) { tail.rc(S >> 15).rc(S >> 23); }   // 上位 (めったに無い)
    tail.rc(S & 255).rc(((S >> 8) & 0x7F) | (S >= 0x8000 ? 0x80 : 0)).b(rnd() % 12 === 0 ? 0 : 1);
    bits = [...body.bits, ...str.bits, ...tail.bits];
  }
  const hdr: number[] = new Array(16).fill(0).map(() => rnd() & 255);
  const bytes = Math.ceil(bits.length / 8);
  const pushRL = (x: number) => hdr.push(x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255);
  pushRL(rnd() % 10 === 0 ? rnd() : bytes);
  if ((v >= 24 && maint > 3) || v >= 32) pushRL(rnd());
  if (v >= 21) pushRL(Math.max(0, bits.length + (rnd() % 4 === 0 ? (rnd() % 141) - 70 : rnd() % 8 === 0 ? 2000 : 0)));
  const out = new Uint8Array(hdr.length + bytes + (rnd() % 3));
  out.set(hdr);
  for (let i = 0; i < bits.length; i++) if (bits[i]) out[hdr.length + (i >> 3)] |= 0x80 >> (i & 7);
  if (rnd() % 6 === 0) out[hdr.length + rnd() % Math.max(1, bytes)] ^= 1 << (rnd() % 8);
  const cut = rnd() % 8 === 0 ? rnd() % out.length : out.length;
  return out.subarray(0, cut);
}

describe('DWG のクラスの表 (0.11331)', () => {
  beforeAll(useBrowserTextDecoder);
  afterAll(restoreTextDecoder);
  test('前の TypeScript と同じ', () => {
    const spy = vi.spyOn(ParseWarn, 'skip');
    let filled = 0, r2007 = 0, warned = 0, long = 0;
    try {
      for (let i = 0; i < N; i++) {
        const v = pick([14, 15, 18, 21, 24, 27, 32]), maint = pick([0, 3, 4, 6]);
        const data = section(v, maint);
        const label = pick(DECS), dec = label ? new TextDecoder(label) : null;
        spy.mockClear();
        const ref = new ClassesTs(v, maint, dec);
        ref.readClasses(data);
        const w1 = spy.mock.calls.map(c => c[0] + ':' + (c[1] as Error)?.constructor?.name + ':' + (c[1] as Error)?.message);
        spy.mockClear();
        const p = Object.create(BaseDwgParser.prototype) as BaseDwgParser;
        Object.assign(p, { ver: v, maintRelease: maint, textDecoder: dec, _dwgK: null, _dwgKx: null, classNames: undefined });
        p.readClasses(data);
        const w2 = spy.mock.calls.map(c => c[0] + ':' + (c[1] as Error)?.constructor?.name + ':' + (c[1] as Error)?.message);
        expect([...p.classMap!], String(i)).toEqual([...ref.classMap!]);
        expect([...(p.classNames || [])], String(i)).toEqual([...(ref.classNames || [])]);
        expect(w2, String(i)).toEqual(w1);
        if (ref.classNames?.size) { filled++; if (v >= 21) r2007++; if ([...ref.classNames.values()].some(x => x.length > 1000)) long++; }
        if (w1.length) warned++;
      }
    } finally { spy.mockRestore(); }
    expect(filled).toBeGreaterThan(N / 5);
    expect(r2007).toBeGreaterThan(N / 20);
    expect(long).toBeGreaterThan(N / 200);
    expect(warned).toBeGreaterThan(N / 50);
  });
});
