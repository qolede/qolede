// 【追加 0.11512】材質のファイル (.mtl) の読み (src/mesh/obj.ts の parseMtl) と TGA の読み (mesh-texture.ts の tgaPixels・decodeTga) を
// rust/kernels (mesh_tex.rs) に移したものが、0.11511 までの TypeScript (tests/unit/ref/mesh-11512/ に凍結) と同じ結果を返すかを比べる。
// 乱数で作った .mtl (同じ名前の newmtl・大文字小文字・K の記号・いろいろな空白と改行・0x や 1e400 や -0 の数・-s・-o・-clamp の選択肢・数だけの名前) と、
// 乱数で作った TGA (型・深さ・色の表・RLE・原点・切れ・壊れ) を両方で読む。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { parseMtl } from '../../src/mesh/obj';
import { decodeTga, tgaPixels } from '../../src/app/formats/step/mesh-texture';
import * as RefMtl from './ref/mesh-11512/mtl';
import * as RefTga from './ref/mesh-11512/tga';
import type { MeshTexture } from '../../src/mesh/types';
import crypto from 'node:crypto';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11512) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const chance = (n: number) => rnd(n) === 0;
const num = (v: number) => (Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v));

// Map → 比べられる形 (画像は同じ物かどうかを番号で)
function mtlFp(m: Map<string, { color: number[]; opacity?: number; map?: { tex: MeshTexture; uvXf: number[] } }>): string {
  const texs: MeshTexture[] = [];
  const rows = [...m].map(([name, v]) => {
    let ti = -1;
    if (v.map) { ti = texs.indexOf(v.map.tex); if (ti < 0) { texs.push(v.map.tex); ti = texs.length - 1; } }
    return [name, v.color.map(num), 'opacity' in v ? num(v.opacity!) : 'none', ti, v.map ? v.map.uvXf.map(num) : null];
  });
  return JSON.stringify([rows, texs.map(t => [t.name, t.wrap ?? null, Object.keys(t)])]);
}

const WS = [' ', ' ', ' ', '\t', '  ', '\u3000', '\u00a0', '\v', '\f', '\ufeff', '\u2028'];
const NL = ['\n', '\n', '\r\n', '\r', '\u2028'];
const NUMS = ['0', '1', '0.5', '.5', '5.', '-0', '+0.25', '2', '-1', '1e400', '-1e400', '0x10', '0b1', '0o7', 'Infinity', '-Infinity', 'NaN', 'abc', '', '1e-3', '1E2', '1.2.3', '١', '0.7', '3', '1_0'];
const NAMES = ['tex.png', 'my tex.png', '1.png', '-s', 'a\u3000b.tga', 'テクスチャ.jpg', '__proto__', 'constructor', 'on', '', '\ud800x', 'x.PNG'];
const OPTS = ['-s', '-o', '-t', '-clamp', '-CLAMP', '-bm', '-blendu', '-mm', '-texres', '-imfchan', '-cc', '-boost', '-\u212Aa', '-S', '-x'];
function mtlText(): string {
  const parts: string[] = [];
  const n = rnd(14);
  const mats = ['red', 'Red', 'a b', 'マテリアル', '', '__proto__', 'red '];
  for (let i = 0; i < n; i++) {
    const w = () => pick(WS);
    const lead = chance(3) ? w() : '';
    let line = '';
    switch (rnd(10)) {
      case 0: case 1: line = 'newmtl' + (chance(5) ? '' : w() + pick(mats) + (chance(4) ? w() + pick(mats) : '')); break;
      case 2: line = pick(['Kd', 'kd', 'KD']) + Array.from({ length: rnd(5) }, () => w() + pick(NUMS)).join(''); break;
      case 3: line = pick(['d', 'D']) + (chance(4) ? '' : w() + pick(NUMS)); break;
      case 4: line = pick(['Tr', 'tr']) + (chance(4) ? '' : w() + pick(NUMS)); break;
      case 5: case 6: {
        line = pick(['map_Kd', 'map_kd', 'MAP_KD', 'map_\u212Ad', 'map_Ka', 'map_Kd' + pick(['', 'x'])]);
        const k = rnd(5);
        for (let j = 0; j < k; j++) { line += w() + pick(OPTS); const a = rnd(4); for (let q = 0; q < a; q++) line += w() + (chance(3) ? pick(['on', 'off', 'ON', 'On']) : pick(NUMS)); }
        if (!chance(5)) line += w() + pick(NAMES);
        if (chance(6)) line += w();
        break;
      }
      case 7: line = pick(['# comment', 'Ka 1 1 1', 'Ns 10', 'illum 2', '']); break;
      default: line = pick(['Kd 1 0 0', 'd 0.5', 'map_Kd tex.png', 'map_Kd -clamp on tex.png', 'map_Kd -s 2 2 1 -o 0.5 0 0 tex.png', 'newmtl red']);
    }
    parts.push(lead + line + (chance(4) ? w() : ''));
  }
  return parts.map((p, i) => p + (i < parts.length - 1 || chance(2) ? pick(NL) : '')).join('');
}

const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
function tgaFp(r: { width: number; height: number; data: Uint8ClampedArray } | null): string {
  return r ? [r.width, r.height, r.data.length, hex(r.data), r.data.constructor.name].join(':') : 'null';
}
function tgaFile(): Uint8Array {
  const base = pick([1, 2, 3, 1, 2, 3, 0, 4, 7]);
  const type = base | (chance(2) ? 8 : 0);
  const depth = pick([8, 15, 16, 24, 32, 8, 16, 24, 32, 12, 0]);
  const cmType = base === 1 ? (chance(10) ? 0 : 1) : pick([0, 0, 0, 1, 2]);
  const cmDepth = pick([15, 16, 24, 32, 8, 0, 33]);
  const cmLen = rnd(6) === 0 ? 0 : rnd(40), cmFirst = chance(3) ? rnd(5) : 0;
  const w = chance(15) ? 0 : 1 + rnd(9), h = chance(15) ? 0 : 1 + rnd(9);
  const desc = rnd(64);
  const idLen = chance(3) ? rnd(6) : 0;
  const head = [idLen, cmType, type, cmFirst & 255, cmFirst >> 8, cmLen & 255, cmLen >> 8, cmDepth, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, depth, desc];
  const body: number[] = [];
  for (let i = 0; i < idLen; i++) body.push(rnd(256));
  if (cmType === 1) { const cb = Math.ceil(cmDepth / 8); for (let i = 0; i < cmLen * cb; i++) body.push(rnd(256)); }
  const pb = Math.max(1, Math.ceil(depth / 8)), n = w * h;
  if (type & 8) {
    let k = 0;
    while (k < n + (chance(8) ? 3 : 0)) {
      const cnt = 1 + rnd(Math.min(128, Math.max(1, n - k + (chance(10) ? 4 : 0))));
      if (chance(2)) { body.push(128 | (cnt - 1)); for (let i = 0; i < pb; i++) body.push(rnd(256)); }
      else { body.push(cnt - 1); for (let i = 0; i < cnt * pb; i++) body.push(rnd(256)); }
      k += cnt;
    }
  } else for (let i = 0; i < n * pb; i++) body.push(base === 1 && cmLen ? cmFirst + rnd(cmLen + 2) : rnd(256));
  let b = Uint8Array.from([...head, ...body]);
  if (chance(6)) b = b.subarray(0, rnd(b.length + 1));
  if (chance(8)) { b = b.slice(); for (let i = 0; i < 3 && b.length; i++) b[rnd(b.length)] = rnd(256); }
  return b;
}

describe('材質のファイル (.mtl) を部品で読む (0.11512)', () => {
  test('乱数の .mtl で前の TypeScript と同じ', () => {
    for (let i = 0; i < N; i++) {
      const t = mtlText();
      expect(mtlFp(parseMtl(t)), JSON.stringify(t)).toBe(mtlFp(RefMtl.parseMtl(t)));
    }
  });
  test('見本', () => {
    const m = parseMtl('newmtl red\nKd 1 0 0\nd 0.5\nmap_Kd -s 2 3 1 -o 0.5 0 0 -clamp on my tex.png\nnewmtl blue\r\nKd 0 0 2\r\nTr 0.25\r\nmap_kd -clamp on my tex.png\nnewmtl grey\n');
    expect(m.get('red')).toEqual({ color: [1, 0, 0], opacity: 0.5, map: { tex: { name: 'my tex.png', wrap: [33071, 33071] }, uvXf: [2, 0.5, 3, 0] } });
    expect(m.get('blue')!.map!.tex).toBe(m.get('red')!.map!.tex);
    expect(m.get('blue')!.opacity).toBe(0.75);
    expect(m.get('grey')).toEqual({ color: [0.72, 0.72, 0.72] });
  });
});

describe('TGA を部品で読む (0.11512)', () => {
  test('乱数の TGA で前の TypeScript と同じ', () => {
    let ok = 0;
    for (let i = 0; i < N * 2; i++) {
      const b = tgaFile();
      expect(tgaPixels(b)).toBe(RefTga.tgaPixels(b));
      const a = tgaFp(decodeTga(b)), r = tgaFp(RefTga.decodeTga(b));
      expect(a, Array.from(b.subarray(0, 40)).join(',')).toBe(r);
      if (r !== 'null') ok++;
    }
    expect(ok).toBeGreaterThan(N / 10);
  });
  test('大きすぎる TGA は読まない', () => {
    const b = Uint8Array.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 24, 0]);
    expect(tgaPixels(b)).toBe(65535 * 65535);
    expect(decodeTga(b)).toBeNull();
  });
});
