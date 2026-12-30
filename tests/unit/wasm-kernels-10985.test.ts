// 【追加 0.10985】Visio の .vsd の読み (rust/kernels の vsd_doc.rs: vsd_doc・vsd_doc_bytes) が、0.10984 の TypeScript
// (tests/unit/ref/visio-10985/ の readVsd・vsdTree) と同じ模型・知らせ・例外を作るかを比べる。
// 見本 (KERNELS_VSD = .vsd・.vss・.vst の置き場、; 区切り。libvisio の src/test/data など) をそのまま読み、
// さらに VisioDocument ストリームのバイトを乱数で書き換え・切り詰めたもの (KERNELS_FUZZ 個、既定 300、種 KERNELS_SEED) を比べる。
// 見本が無いときは、小さな作り物のストリーム (頭・ポインター・縮めたストリーム) を乱数で作って比べる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readVsd } from '../../src/office-core/visio/vsd';
import * as Ref from './ref/visio-10985/vsd';
import { readCfb } from '../../src/office-core/common/cfb';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 10985) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') + ':' + a.byteLength;
function fp(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (ArrayBuffer.isView(x)) return hex(x);
    if (typeof x === 'number') return Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x);
    if (x instanceof Map) return ['M', [...x.entries()].map(([k, y]) => [walk(k), walk(y)])];
    if (Array.isArray(x)) return x.map(y => walk(y));
    if (x && typeof x === 'object') { const o: Record<string, unknown> = {}; for (const [k, y] of Object.entries(x)) o[k] = walk(y); return o; }
    return x;
  };
  return JSON.stringify(walk(v));
}
function run(f: (b: Uint8Array) => unknown, b: Uint8Array): string {
  try { return fp(f(b)); } catch (e) { return 'E:' + (e as Error).constructor.name + ':' + (e as Error).message; }
}
function same(b: Uint8Array, label: string) {
  const a = run(readVsd, b), r = run(Ref.readVsd, b);
  if (a !== r) {
    let i = 0; while (i < a.length && a[i] === r[i]) i++;
    throw new Error(`${label}: 違い @${i}\n新: ${a.slice(Math.max(0, i - 200), i + 200)}\n前: ${r.slice(Math.max(0, i - 200), i + 200)}`);
  }
  return a;
}
function samples(): [string, Uint8Array][] {
  const dirs = (process.env.KERNELS_VSD || '').split(';').filter(Boolean), out: [string, Uint8Array][] = [];
  for (const d of dirs) for (const n of fs.readdirSync(d).filter(n => /\.vs[dst]$/i.test(n)).sort()) {
    const b = fs.readFileSync(path.join(d, n));
    try {
      const vd = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)).stream('VisioDocument');
      if (vd) out.push([n, vd]);
    } catch { /* CFB でない */ }
  }
  return out;
}
// 作り物: 頭 (0x1A に版) + 最上位のポインター + 中身の縮めていない・縮めたストリーム
function synth(): Uint8Array {
  const ver = pick([6, 11, 11, 5, 7]);
  const body: number[] = [];
  for (let i = rnd(400); i > 0; i--) body.push(rnd(8) ? rnd(256) : pick([0, 0x46, 0x14, 0x15, 0x16, 0x18, 0x1a, 0x6c, 0x8a, 0x47, 0xff]));
  const b = new Uint8Array(0x60 + body.length);
  b.set(body, 0x60); b[0x1a] = ver;
  const dv = new DataView(b.buffer);
  dv.setUint32(0x24, rnd(4) ? pick([0x14, 0x15, 0x16, 0x1d, 0x10]) : rnd(256), true);
  dv.setUint32(0x28, pick([0, 1, 2, 3]), true);
  dv.setUint32(0x2c, 0x60 + rnd(body.length + 4), true);
  dv.setUint32(0x30, rnd(body.length + 8), true);
  dv.setUint16(0x34, rnd(4), true);
  return b;
}
function mutate(b: Uint8Array): Uint8Array {
  let c = b.slice();
  if (rnd(5) === 0) c = c.slice(0, rnd(c.length + 1));
  for (let k = 1 + rnd(6); k > 0 && c.length; k--) {
    const at = rnd(c.length);
    c[at] = rnd(3) ? rnd(256) : c[at] ^ (1 << rnd(8));
  }
  return c;
}

describe('Visio の .vsd の読み: 部品と 0.10984 の TS', () => {
  const all = samples();
  test.skipIf(!all.length)('見本をそのまま', () => {
    const kinds: Record<string, number> = {};
    for (const [n, b] of all) { const s = same(b, n); const k = s.startsWith('E:') ? s.slice(0, 24) : 'ok'; kinds[k] = (kinds[k] || 0) + 1; }
    console.log('見本', all.length, kinds);
  });
  test('書き換えたストリーム・作り物', { timeout: 600000 }, () => {
    const kinds: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const b = all.length && rnd(4) ? mutate(pick(all)[1]) : synth();
      const s = same(b, `#${i} (種 ${seed})`);
      const k = s.startsWith('E:') ? s.slice(0, 24) : 'ok'; kinds[k] = (kinds[k] || 0) + 1;
    }
    console.log('乱数', N, kinds);
  });
});
