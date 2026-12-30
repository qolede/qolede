// 【追加 0.10954】ヘッダーの変数 (rust/kernels の dwg_tbl.rs の dwg_header) の答え合わせ。凍結した TypeScript (tests/unit/ref/dwg-ts/) の
// DwgHelpers.readHeaderVars と、返す値・止まったときの知らせ (ParseWarn.skip に渡る文) が同じかを比べる。版ごとに並びどおりに書いたヘッダー
// (LTSCALE の後ろも 0.10953 までの _readHeaderRest の並びで書く) を、1 バイトずつ縮める・1 ビットずつ反転する・後ろを乱数にする
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { ParseWarn } from '../../src/cad-engine/common/model';

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-helpers.ts');
const has = fs.existsSync(REF);
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
class W {
  bits: number[] = [];
  b(v: number | boolean) { this.bits.push(v ? 1 : 0); return this; }
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bs(v: number) { this.n(0, 2); this.rc(v & 255); return this.rc((v >> 8) & 255); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  rd(v: number) { const u = new Uint8Array(new Float64Array([v]).buffer); for (const x of u) this.rc(x); return this; }
  bd(v: number) { this.n(0, 2); return this.rd(v); }
  p3(a: number, b: number, c: number) { return this.bd(a).bd(b).bd(c); }
  text(s: string) { this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); return this; }
  h() { return this.n(0x50, 8); }   // ハンドル (code 5・長さ 0)
}
const SENT = [0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F];

/** ver の並びでヘッダーを書く (後ろまで) */
function header(v: number, maint: number, bitSize: boolean) {
  const w = new W();
  const H = () => { if (v < 21) w.h(); }, TV = (s = '') => { if (v < 21) w.text(s); };
  const CMC = () => { w.bs(7); if (v >= 18) { w.bl(0xC3000007); w.rc(v < 21 ? 1 : 0); if (v < 21) w.text('RED'); } };
  if (v >= 27) w.n(0, 3);
  w.bd(412148564080.0).bd(1).bd(1).bd(1);
  if (v < 21) w.text('').text('').text('').text('');
  w.bl(24).bl(0);
  if (v <= 14) w.bs(0);
  if (v < 18) w.h();
  let nb = 20; if (v <= 14) nb += 6; if (v >= 18) nb += 1;
  for (let i = 0; i < nb; i++) w.b(i & 1);
  w.bs(0); if (v <= 14) w.bs(0);
  w.bs(3).bs(2).bs(4).bs(0).bs(0);
  if (v <= 14) w.bs(0);
  w.bs(1);   // ATTMODE
  if (v <= 14) w.bs(0);
  w.bs(35);  // PDMODE
  if (v <= 14) w.bs(0);
  if (v >= 18) w.bl(0).bl(0).bl(0);
  for (let i = 0; i < 19; i++) w.bs(i);
  w.bd(2.5).bd(3.5);
  // ここから後ろ (0.10953 までの _readHeaderRest の並び)
  for (let i = 0; i < 5; i++) w.bd(i);
  w.bd(0.75);   // PDSIZE
  for (let i = 0; i < 13; i++) w.bd(1);
  TV('MENU');
  w.bl(2460000).bl(1000).bl(2460100).bl(5000);
  if (v >= 18) w.bl(0).bl(0).bl(0);
  w.bl(1).bl(3600000);   // TDINDWG
  w.bl(0).bl(0);
  CMC();
  w.h();
  H(); H(); H(); if (v >= 21) H(); H(); H();
  if (v >= 15) w.bd(1);
  w.p3(0, 0, 0).p3(0, 0, 0).p3(0, 0, 0).rd(0).rd(0).rd(1).rd(1).bd(0).p3(0, 0, 0).p3(1, 0, 0).p3(0, 1, 0); H();
  if (v >= 15) { H(); w.bs(0); H(); for (let i = 0; i < 6; i++) w.p3(0, 0, 0); }
  w.p3(0, 0, 0);
  w.p3(-10, -20, 0).p3(300, 200, 0);   // EXTMIN・EXTMAX
  w.rd(0).rd(0).rd(420).rd(297).bd(0).p3(0, 0, 0).p3(1, 0, 0).p3(0, 1, 0); H();
  if (v >= 15) { H(); w.bs(0); H(); for (let i = 0; i < 6; i++) w.p3(0, 0, 0); if (v < 21) { TV(); TV(); } }
  if (v <= 14) {
    for (let i = 0; i < 11; i++) w.b(0);
    w.rc(0).rc(0).b(0).b(0); for (let i = 0; i < 3; i++) w.rc(0); w.b(0); for (let i = 0; i < 4; i++) w.rc(0); for (let i = 0; i < 6; i++) w.bs(0);
    H();
  }
  w.bd(100).bd(2.5);   // DIMSCALE・DIMASZ
  for (let i = 0; i < 7; i++) w.bd(0);
  if (v >= 21) { w.bd(0).bd(0).bs(0); CMC(); }
  if (v >= 15) { for (let i = 0; i < 6; i++) w.b(0); w.bs(0).bs(0).bs(0); }
  if (v >= 21) w.bs(0);
  w.bd(3.5);   // DIMTXT
  for (let i = 0; i < 6; i++) w.bd(0);
  w.bd(0.625);   // DIMGAP
  if (v <= 14) for (let i = 0; i < 5; i++) TV();
  if (v >= 15) { w.bd(0).b(0).bs(0); for (let i = 0; i < 4; i++) w.b(0); }
  CMC(); CMC(); CMC();
  if (v >= 15) {
    for (let i = 0; i < 11; i++) w.bs(0);
    w.b(0).b(0); for (let i = 0; i < 4; i++) w.bs(0); w.b(0).bs(0);
    if (v >= 21) w.b(0);
    if (v >= 24) w.b(0).bd(1).bd(1);
    for (let i = 0; i < 5; i++) H();
    if (v >= 21) { H(); H(); H(); }
    w.bs(0).bs(0);
    for (let i = 0; i < 9; i++) H();
    if (v <= 15) H();
    H(); H(); H();
    w.bs(0).bs(0);
    if (v < 21) { w.text('  http://example.invalid/  \0'); TV('acad.stb'); }
    H(); H(); H();
    if (v >= 18) { H(); H(); }
    if (v >= 21) H();
    if (v >= 27) H();
    w.bl(0x1F).bs(4);   // 旗 (線の太さを出す)・INSUNITS
  }
  w.n(0, 64);
  const body = new Uint8Array(Math.ceil(w.bits.length / 8));
  w.bits.forEach((x, i) => { if (x) body[i >> 3] |= 0x80 >> (i & 7); });
  const pre = [9, 9, 9, ...SENT, 0, 0, 0, 0];
  if (((v === 24 || v === 27) && maint > 3) || v >= 32) pre.push(0, 0, 0, 0);
  if (v >= 21 && bitSize) pre.push(0, 0, 0, 0);
  const u = new Uint8Array(pre.length + body.length);
  u.set(pre, 0); u.set(body, pre.length);
  return u;
}

describe.skipIf(!has)('ヘッダーの変数 (0.10954)', () => {
  test('版ごとに 縮める・反転する・後ろを乱数にする', async () => {
    const { DwgHelpers: Ref } = await import('./ref/dwg-ts/dwg-helpers');
    const warns: string[] = [];
    const spy = vi.spyOn(ParseWarn, 'skip').mockImplementation(((w: string, e: unknown) => { warns.push(w + ':' + (e as Error)?.constructor?.name + ':' + (e as Error)?.message); }) as any);
    const run = (H: any, u: Uint8Array, v: number, m: number) => {
      warns.length = 0;
      let x: unknown;
      try { x = H.readHeaderVars(u, v, m, null); } catch (e) { x = 'E:' + (e as Error).message; }
      return JSON.stringify([x, warns]);
    };
    const cmp = (u: Uint8Array, v: number, m: number, what: string) => {
      const a = run(Ref, u, v, m), b = run(DwgHelpers, u, v, m);
      expect(b, what).toBe(a);
      return a;
    };
    const rnd = rng(11821);
    let full = 0;
    for (const [v, m] of [[12, 0], [14, 0], [15, 0], [18, 0], [21, 0], [24, 6], [27, 8], [32, 0]]) {
      for (const bitSize of v >= 21 ? [true, false] : [true]) {
        const u = header(v, m, bitSize);
        const a = cmp(u, v, m, `${v} 全体`);
        if (a.includes('"insUnits":4') || (v < 15 && a.includes('"dimGap":0.625'))) full++;
        if (v === 15 || v === 18) expect(a).toContain('"hyperlinkBase":"http://example.invalid/"');
        for (let k = u.length; k >= 0; k--) cmp(u.subarray(0, k), v, m, `${v} ${bitSize} 長さ ${k}`);
        for (let t = 0; t < 300; t++) {
          const c = u.slice(), i = rnd() % (c.length * 8);
          c[i >> 3] ^= 0x80 >> (i & 7);
          cmp(c, v, m, `${v} ${bitSize} 反転 ${i}`);
        }
        for (let t = 0; t < 40; t++) {
          const c = u.slice(), from = 30 + (rnd() % (c.length - 30));
          for (let i = from; i < c.length; i++) c[i] = rnd() & 0xFF;
          cmp(c, v, m, `${v} ${bitSize} 乱数 ${from}`);
        }
      }
    }
    spy.mockRestore();
    expect(full).toBe(12);
  }, 600000);
});
