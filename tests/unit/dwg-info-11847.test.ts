// 【追加 0.11847】DWG のファイルの情報 (AcDb:SummaryInfo・AcDb:AppInfo) の読みを rust/kernels の dwg_info.rs に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/dwg-info-ts.ts) と乱数の区画で、読めた情報が同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で種
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';   // Node の TextDecoder は壊れた big5 などでブラウザーと違う
import { readDwgAppInfo, readDwgSummaryInfo } from '../../src/cad-engine/dwg-info';
import * as Ref from './ref/dwg-info-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11847) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const TXT = ['', 'AutoCAD', '  表題 ', 'abc\0\0', 'a\x01b\x1fc\x0bd', '\uFEFFbom', 'ｶﾅ', '24.1s', 'AutoCAD 2018 (24.1s)', 'R24.1', '1.a1.a1', 'v1.', '.1', '1', '®2020.1', 'x 1.2 y',
  '<ProductInformation name ="AutoCAD" build_version="R.47.0.0" registry_version="24.1"/>', '<productinformationx name="no"/>', '<ProductInformation NAME = "  Civil 3D  " />',
  '<ProductInformation build_version="Z.1"/>', '<ProductInformation filename="x" name=""/>', '<ProductInformation name="' + 'n'.repeat(81) + '"/>', '<ProductInformation name="a<b"/>',
  '\u3000全角\u3000', '\t\n\r', 'é', 'a"b', '1.1.1.1.1.1.1.1', '24.1s<', 'A\u00a0B', '1.2®', '1.2 ®x', '1.' + 'a'.repeat(58), '1.' + 'a'.repeat(59)];
const DECS = [null, 'shift_jis', 'windows-1252', 'gbk', 'utf-8', 'big5'];
function w16(o: number[], v: number) { o.push(v & 255, (v >> 8) & 255); }
function w32(o: number[], v: number) { o.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }
function t16(o: number[], s: string, wide: boolean, enc: string | null) {
  if (rnd() % 25 === 0) { w16(o, rnd() % 3 === 0 ? 5000 : rnd() % 70); return; }   // 長すぎ・でたらめの長さ
  if (wide) { w16(o, s.length); for (let i = 0; i < s.length; i++) w16(o, s.charCodeAt(i)); if (rnd() % 30 === 0) w16(o, 0xD800); return; }
  const b = enc === 'shift_jis' || rnd() % 3 ? new TextEncoder().encode(s) : Uint8Array.from(s, c => c.charCodeAt(0) & 255);
  w16(o, b.length); o.push(...b);
}
function summary(ver: number, enc: string | null) {
  const o: number[] = [], wide = ver >= 21;
  for (let i = 0; i < 8; i++) t16(o, pick(TXT), wide, enc);
  for (let i = 0; i < 3; i++) { w32(o, pick([0, 2459000, 2e6, 3e6, 5, 1e6, 4294967295, rnd()])); w32(o, pick([0, 1000, 86399999, 86400000, rnd()])); }
  const n = pick([0, 1, 2, 3, 300, 256, 257]);
  w16(o, n);
  for (let i = 0; i < (n >= 256 ? n : Math.min(n, 4)); i++) { if (n >= 256) { for (const t of ['k' + i, 'v']) { w16(o, t.length); for (const c of t) { if (wide) w16(o, c.charCodeAt(0)); else o.push(c.charCodeAt(0)); } } } else { t16(o, pick(TXT), wide, enc); t16(o, pick(TXT), wide, enc); } }   // 256・257 は上限の前後
  return o;
}
function app(ver: number, enc: string | null) {
  const o: number[] = [];
  const nw = ver >= 21 || rnd() % 2;
  if (nw) {
    w32(o, ver >= 21 ? rnd() % 4 : pick([2, 3])); t16(o, 'AppInfoDataList', true, null);
    const n = pick([0, 1, 2, 3, 4, 9]); w32(o, n);
    for (let i = 0; i < n; i++) { for (let k = 0; k < 16; k++) o.push(rnd() & 255); t16(o, pick(TXT), true, null); }
  } else {
    t16(o, 'AppInfoDataList', false, enc); w32(o, 2); t16(o, pick(TXT), false, enc); t16(o, pick(TXT), false, enc); t16(o, pick(TXT), false, enc);
  }
  return o;
}
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);
describe('DWG のファイルの情報 (0.11847)', () => {
  test('乱数の区画で前の TypeScript と同じ', () => {
    let got = 0;
    for (let i = 0; i < N; i++) {
      const ver = pick([18, 21, 24, 27, 32]), enc = pick(DECS), dec = enc ? new TextDecoder(enc) : null;
      const isApp = rnd() % 2 === 0;
      let u8 = Uint8Array.from(isApp ? app(ver, enc) : summary(ver, enc));
      if (rnd() % 4 === 0) u8 = u8.slice(0, rnd() % (u8.length + 1));
      if (rnd() % 6 === 0) for (let k = rnd() % 4; k >= 0; k--) { const j = rnd() % Math.max(1, u8.length); if (j < u8.length) u8[j] = rnd() & 255; }
      const a = JSON.stringify(isApp ? readDwgAppInfo(u8, ver, dec) : readDwgSummaryInfo(u8, ver, dec));
      const b = JSON.stringify(isApp ? Ref.readDwgAppInfo(u8, ver, dec) : Ref.readDwgSummaryInfo(u8, ver, dec));
      expect(a, `#${i} ver ${ver} ${enc} ${isApp ? 'app' : 'summary'}`).toBe(b);
      if (b.length > 2) got++;
    }
    expect(got).toBeGreaterThan(N / 2);
  });
});
