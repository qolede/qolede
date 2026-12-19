// 【追加 0.10753】.ppt の予備の読み取りを自前の Rust (rust/ppt) で作る段 3: 図形の木と図 (BLIP)。
//   1. POI の見本 (tests/fixtures/poi-ppt-fetch.mjs・poi-crypt-fetch.mjs が取ってくる。無ければ飛ばす) の図の中身が画像の形の頭で始まる
//      (暗号化された .ppt の Pictures の流れも解ける)・図形の木に位置と性質がある・グループの中の図形は ChildAnchor を持つ
//   2. 見本を壊したもので ppt_blip が止まらない (KERNELS_FUZZ 件、種 KERNELS_SEED)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { pptBlip, pptInfo, pptOpen, pptSlide, type PptArt } from '../../src/app/formats/office/ppt-wasm';

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const CX = path.resolve(__dirname, '../fixtures/poi-crypt');
const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 10803) | 0;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const NAMES = ['41246-2.ppt', '53446.ppt', '42486.ppt', 'backgrounds.ppt'];
const has = NAMES.every((f) => fs.existsSync(path.join(FX, f)));
const hasC = fs.existsSync(path.join(CX, 'cryptoapi-proc2356.ppt'));
const arts = (a: PptArt | null | undefined, out: PptArt[] = []): PptArt[] => { if (a) { out.push(a); for (const k of a.kids || []) arts(k, out); } return out; };
const hex = (b: Uint8Array, n: number) => Buffer.from(b.subarray(0, n)).toString('hex');
/** 図の中身が種類の頭で始まるか */
function looks(kind: number, b: Uint8Array): boolean {
  switch (kind) {
    case 1: return hex(b, 8) === '89504e470d0a1a0a';
    case 2: return hex(b, 2) === 'ffd8';
    case 3: return hex(b, 2) === '424d' && new DataView(b.buffer, b.byteOffset).getUint32(2, true) === b.length;
    case 4: return ['49492a00', '4d4d002a'].includes(hex(b, 4));
    case 5: return b.length > 44 && Buffer.from(b.subarray(40, 44)).toString('latin1') === ' EMF';
    case 6: return hex(b, 4) === 'd7cdc69a' || ['0100', '0200'].includes(hex(b, 2));
    case 7: return b.length > 522;
    default: return false;
  }
}
async function allBlips(): Promise<number[]> {
  const inf = await pptInfo();
  const kinds: number[] = [];
  for (let i = 1; i <= inf!.blips.length; i++) {
    const b = await pptBlip(i);
    kinds.push(b ? b.kind : 0);
    if (b) expect(looks(b.kind, b.bytes), 'pib ' + i + ' ' + b.mime).toBe(true);
  }
  return kinds;
}

describe.skipIf(!has)('POI の見本', () => {
  test('図の中身と図形の木', async () => {
    // 図の種類の並び (1 PNG・2 JPEG・5 EMF・6 WMF)
    const want: Record<string, number[]> = {
      '41246-2.ppt': [2, 1, 6], '53446.ppt': [6, 1, 1, 1, 1, 6, 6, 6, 6, 6, 1, 6, 6, 6, 6, 6, 6, 6, 1, 1, 1, 6, 6, 6, 5],
      '42486.ppt': [1, 1, 6, 6, 1, 6, 1, 1, 1, 1, 1], 'backgrounds.ppt': [1, 2],
    };
    for (const f of NAMES) {
      const r = await pptOpen(fs.readFileSync(path.join(FX, f)));
      if (!r.ok) throw new Error(f);
      expect(await allBlips(), f).toEqual(want[f]);
      expect(await pptBlip(0), f).toBe(null);
      let placed = 0, props = 0;
      for (let i = 0; i < r.slides.length; i++) {
        const s = await pptSlide(0, i);
        const top = s!.tree;
        expect(top, f).not.toBe(null);
        for (const k of top!.kids || []) {
          if (k.a) placed++;
          for (const c of arts(k).slice(1)) expect(c.ca, f + ' グループの中').toBeDefined();
        }
        props += arts(top).filter((a) => a.p && a.p.length).length;
      }
      expect(placed, f).toBeGreaterThan(0);
      expect(props, f).toBeGreaterThan(0);
    }
  });
  test('背景の図形と配色', async () => {
    const r = await pptOpen(fs.readFileSync(path.join(FX, 'backgrounds.ppt')));
    if (!r.ok) throw new Error('open');
    let bg = 0;
    for (let i = 0; i < r.slides.length; i++) {
      const s = await pptSlide(0, i);
      if (s!.bg && s!.bg.fl & 0x400) bg++;
      expect(s!.layout!.length).toBe(9);
    }
    expect(bg).toBeGreaterThan(0);
    const m = await pptSlide(1, 0);
    expect(m!.scheme!.length).toBe(8);
  });
  test('壊したものでも止まらない', async () => {
    const bufs = NAMES.map((f) => fs.readFileSync(path.join(FX, f)));
    for (let i = 0; i < N; i++) {
      const src = bufs[i % bufs.length];
      let b: Uint8Array;
      if (i % 3 === 0) b = src.subarray(0, Math.floor(rnd() * src.length));
      else {
        b = Uint8Array.from(src);
        const k = 1 + Math.floor(rnd() * 64);
        for (let j = 0; j < k; j++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
      }
      const r = await pptOpen(b);
      if (!r.ok) { expect(await pptBlip(1)).toBe(null); continue; }
      const inf = await pptInfo();
      for (let k = 1; k <= Math.min(inf!.blips.length, 4); k++) await pptBlip(k);
      for (let k = 0; k < Math.min(r.slides.length, 4); k++) await pptSlide(0, k);
    }
  }, 120000);
});

describe.skipIf(!hasC)('暗号化された .ppt の図', () => {
  test('Pictures の流れも解ける (区切りごとに鍵を作り直す)', async () => {
    const r = await pptOpen(fs.readFileSync(path.join(CX, 'cryptoapi-proc2356.ppt')), 'crypto');
    expect(r.ok).toBe(1);
    const kinds = await allBlips();
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.every((k) => k > 0)).toBe(true);
  });
});
