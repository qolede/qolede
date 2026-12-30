// 【追加 0.10953】クラスの表の項目 (rust/kernels の dwg_tbl.rs の dwg_classes) の答え合わせ。凍結した TypeScript (tests/unit/ref/dwg-ts/) の
// _readClassItems と、返り値・クラス番号の表・クラスの名前・止まったときの知らせ (ParseWarn.skip に渡る文) が同じかを比べる
// (R2000 の本体の T、R2004 の頭と項目の後ろの BL、R2007 からの文字の流れの TU。並びどおり・1 ビットずつ縮める・名前や番号を崩す・乱数)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { ParseWarn } from '../../src/cad-engine/common/model';

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-base.ts');
const has = fs.existsSync(REF);
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
class W {
  bits: number[] = [];
  n(v: number, k: number) { for (let i = k - 1; i >= 0; i--) this.bits.push((v >>> i) & 1); return this; }
  b(v: number) { return this.n(v, 1); }
  rc(v: number) { return this.n(v & 0xFF, 8); }
  bs(v: number) { return this.n(0, 2).rc(v & 0xFF).rc((v >> 8) & 0xFF); }
  bl(v: number) { if (v === 0) return this.n(2, 2); if (v > 0 && v < 256) return this.n(1, 2).rc(v); this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 0xFF); return this; }
  t(s: string) { this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); return this; }
  tu(s: string) { this.bs(s.length); for (const c of s) { this.rc(c.charCodeAt(0) & 0xFF); this.rc(c.charCodeAt(0) >> 8); } return this; }
}
const NAMES = ['ACDBDICTIONARYWDFLT', 'DBCOLOR', 'LAYOUT', 'IMAGEDEF', 'MULTILEADER', 'SORTENTSTABLE', 'GEODATA', 'MESH', 'ACAD_TABLE', 'WIPEOUT', 'X Y$_9', 'BÄD', 'ab-c', ''];

describe.skipIf(!has)('クラスの表 (0.10953)', () => {
  test('並びどおり・縮める・崩す・乱数', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2010')) };
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    // 【変更 0.11331】本体の _readClassItems は消した (readClasses ごと dwg_tbl.rs の dwg_classes_all)。項目の読みの部品 dwg_classes は、それを呼ぶ
    //   凍結した写し (tests/unit/ref/dwg-classes-ts.ts) で引き続き確かめる。readClasses の全部は dwg-classes-11849.test.ts
    const { ClassesTs } = await import('./ref/dwg-classes-ts');
    const { DwgPos: DwgBitReader } = await import('../../src/cad-engine/dwg/kernel');   // 【変更 0.11001】DwgBitReader は本体から外した
    const pick = (m: any, v: number) => v <= 15 ? m.Dwg2000Parser : v === 18 ? m.Dwg2004Parser : m.Dwg2010Parser;
    const warns: string[] = [];
    const spy = vi.spyOn(ParseWarn, 'skip').mockImplementation(((w: string, e: unknown) => { warns.push(w + ':' + (e as Error)?.constructor?.name + ':' + (e as Error)?.message); }) as any);
    const parsers = new Map<any, any>();
    const one = (P: any, Rd: any, ver: number, u: Uint8Array, start: number, end: number, s: [number, number] | null) => {
      // 部品 (wasm) はバイト列ごとに 1 つ (読み手ごとに起こすと重い)。表は呼ぶたびに空にする
      let p = parsers.get(P);
      if (!p || p.objectsData !== u) { p = Object.create(P.prototype); p.objectsData = u; parsers.set(P, p); }
      Object.assign(p, { ver, textDecoder: null, classMap: new Map(), classNames: undefined });
      warns.length = 0;
      const out = new Map<number, number>();
      const sr = s ? new Rd(u, s[0], s[1]) : null;
      const ret = p._readClassItems(u, start, end, sr, s ? out : undefined);
      return JSON.stringify([ret, [...(s ? out : p.classMap)], [...(p.classNames || new Map())], warns]);
    };
    const rnd = rng(11820);
    let full = 0, cases = 0;
    for (const ver of [15, 18, 21, 24]) {
      for (let t = 0; t < 24; t++) {
        const w = new W(), sw = new W(), shift = rnd() % 8, useSr = ver >= 21;
        w.n(0, shift);
        if (ver >= 18) w.bs(500 + 3).rc(1).rc(2).b(1);
        const k = 1 + (rnd() % 4);
        for (let i = 0; i < k; i++) {
          const num = t % 6 === 5 && i === 1 ? 777 : 500 + i;
          const nm = t % 5 === 4 && i === k - 1 ? NAMES[11 + (rnd() % 3)] : NAMES[rnd() % 11];
          w.bs(num).bs(1);
          if (useSr) sw.tu('App').tu('AcDbX').tu(nm); else w.t('App').t('AcDbX').t(nm);
          w.b(rnd() & 1).bs(0x1F2);
          if (ver >= 18) w.bl(1).bl(0).bl(2).bl(0).bl(0);
        }
        w.n(0, 8 + (rnd() % 9));   // 終わりの 16 ビット以内は読まない
        const at = Math.ceil(w.bits.length / 8) + 2, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 4);
        w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
        sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
        const s: [number, number] | null = useSr ? [at * 8, at * 8 + sw.bits.length] : null;
        for (let end = w.bits.length; end >= shift; end -= 1 + (end % 3)) {
          const a = one(pick(M, ver), RefReader, ver, u, shift, end, s), b = one(ClassesTs, DwgBitReader, ver, u, shift, end, s);
          expect(b, `${ver} ${t} ${end}`).toBe(a);
          cases++;
          if (end === w.bits.length && a.startsWith('[true')) full++;
        }
        if (s) for (let se = s[1]; se >= s[0]; se -= 5) {
          const a = one(pick(M, ver), RefReader, ver, u, shift, w.bits.length, [s[0], se]), b = one(ClassesTs, DwgBitReader, ver, u, shift, w.bits.length, [s[0], se]);
          expect(b, `sr ${ver} ${t} ${se}`).toBe(a);
        }
      }
      for (let t = 0; t < 600; t++) {
        const u = new Uint8Array(32 + (rnd() % 200)); for (let i = 0; i < u.length; i++) u[i] = rnd() & 0xFF;
        if (t % 2 === 0) { u[0] = 0x3E; u[1] = 0x80 | (u[1] & 0x3F); }   // 番号 500 で始まりやすく
        const end = rnd() % (u.length * 8 + 8), s: [number, number] | null = ver >= 21 ? [rnd() % (u.length * 8), u.length * 8] : null;
        const a = one(pick(M, ver), RefReader, ver, u, 0, end, s), b = one(ClassesTs, DwgBitReader, ver, u, 0, end, s);
        expect(b, `rnd ${ver} ${t}`).toBe(a);
      }
    }
    spy.mockRestore();
    expect(full).toBeGreaterThan(30);
    expect(cases).toBeGreaterThan(1000);
  }, 600000);
});
