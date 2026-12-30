// 【追加 0.11931】30 回目のコード全体レビューの直し: 壊れた長さの値で部品が永久に回る・止まる所 (docs/changes/12801.md)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { KernelsSlot, openKernels } from '../../src/common/wasm/kernels';
import { splitWmfc } from '../../src/common/wmfc';
import { readMesh } from '../../src/mesh/index';

type K = Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory };
const kern = () => openKernels() as unknown as K;
const put = (k: K, b: Uint8Array) => { const p = k.alloc8(Math.max(8, b.length)) >>> 0; new Uint8Array(k.memory.buffer, p, b.length).set(b); return p; };
const enc = (s: string) => new TextEncoder().encode(s);
const buf = (n: number): [Uint8Array, DataView] => { const b = new Uint8Array(n); return [b, new DataView(b.buffer)]; };
const f64 = (k: K) => Array.from(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0));

describe('壊れた長さの値で回り続けない・止まらない (0.11931)', () => {
  it('Word の図 (OfficeArt) の記録の長さ', () => {
    for (const bad of [0xFFFFFFF8, 0xFFFFFFFF, 0x7FFFFFFF]) {
      const [b, d] = buf(400);
      d.setUint32(0, 400, true); d.setUint16(4, 68, true); d.setUint16(6, 0x64, true);
      d.setUint16(70, 0xF00A, true); d.setUint32(72, bad, true);
      const k = kern(), s = k.alloc8(16) >>> 0, p = put(k, b);
      new Float64Array(k.memory.buffer, s, 2).set([0, 400]);
      expect(k.doc_pics(p, 400, s, 1, 0, 1e7)).toBe(0);
      expect(f64(k)[3]).toBe(0);   // 図は見つからない
    }
  });
  it('3DS の塊の長さ', async () => {
    // 本体 (0x4D4D) の中に 編集 (0x3D3D) と、長さの壊れた塊
    const [b, d] = buf(64);
    d.setUint16(0, 0x4D4D, true); d.setUint32(2, 64, true); d.setUint16(6, 0x3D3D, true); d.setUint32(8, 16, true);
    d.setUint16(22, 0x1234, true); d.setUint32(24, 0xFFFFFFF0, true);
    const r = await readMesh(b, undefined, { hint: '3ds' }).then(() => null, (e: Error) => e);
    expect(r).not.toBeInstanceOf(WebAssembly.RuntimeError);
    const k = kern(); k.tds_read(put(k, b), b.length);
    const j = new TextDecoder().decode(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0));
    expect(j).toContain('一番上の塊が途中で切れています');
  });
  it('FBX の文字・生のバイトの長さ', async () => {
    const dir = path.join(__dirname, '../fixtures/assimp-mesh');
    const f = fs.existsSync(dir) ? fs.readdirSync(dir).find(x => /\.fbx$/i.test(x) && fs.readFileSync(path.join(dir, x)).subarray(0, 18).toString() === 'Kaydara FBX Binary') : undefined;
    if (!f) return;   // 見本は取り寄せる (assimp-mesh-fetch.mjs)
    const b = new Uint8Array(fs.readFileSync(path.join(dir, f))), d = new DataView(b.buffer);
    let n = 0;
    for (let i = 200; i < b.length - 5 && n < 12; i++) {
      const o = d.getUint32(i + 1, true);
      if (b[i] !== 0x53 || o < 3 || o > 40) continue;
      d.setUint32(i + 1, 0xFFFFFFF0, true); n++;
      const e = await readMesh(b).then(() => null, (x: Error) => x);
      expect(e).not.toBeInstanceOf(WebAssembly.RuntimeError);
      d.setUint32(i + 1, o, true);
    }
    expect(n).toBeGreaterThan(0);
  });
  it('EMF を包んだ WMF の記録の長さ', () => {
    const [a, x] = buf(200); x.setUint32(18, 0x7FFFFFFF, true);
    expect(splitWmfc(a).emf).toBeNull();
    const [b, d] = buf(200);
    d.setUint32(18, 40, true); d.setUint16(22, 0x626, true); d.setUint16(24, 15, true); b.set(enc('WMFC'), 28); d.setUint32(32, 1, true); d.setUint32(50, 0xFFFFFFF0, true);
    expect(splitWmfc(b).emf).toBeNull();
  });
  it('一太郎の貼り付けた PNG の塊の長さ・図と枠の組の名前の長さ', () => {
    const [b, d] = buf(400); b[0] = 4; b[2] = 1; d.setUint32(38, 300, true);
    b.set([137, 80, 78, 71, 13, 10, 26, 10], 42); d.setUint32(50, 0xFFFFFFF8, false);
    const k = kern();
    expect(k.jtd_pic(2, put(k, b), 400, 1e8, 1000)).toBe(0);
    const [i, di] = buf(400), [f, df] = buf(76);
    di.setUint32(0, 1, true); di.setUint32(58, 0xFFFFFFFE, true); df.setUint16(14, 1); df.setUint16(16, 0x102); df.setUint16(18, 56);
    expect(() => k.jtd_link_match(put(k, i), 400, put(k, f), 76, 1000, put(k, new Uint8Array(8)), 0)).not.toThrow();
  });
});

describe('PLY の面の見出しの数 (0.11931)', () => {
  const V = 'property float x\nproperty float y\nproperty float z\n';
  const ply = (elems: string, body: string) => enc('ply\nformat ascii 1.0\n' + elems + 'end_header\n' + body);
  it('大きすぎる頂点の数は「途中で切れています」', async () => {
    const e = await readMesh(ply('element vertex 4000000000\n' + V + 'element face 1\nproperty list uchar int vertex_indices\n', '0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n')).then(() => null, (x: Error) => x);
    expect(e).not.toBeInstanceOf(WebAssembly.RuntimeError);
  });
  it('欄の無い要素は飛ばして、後ろの面を描く', async () => {
    const r = await readMesh(ply('element foo 9000000000000000\nelement vertex 3\n' + V + 'element face 1\nproperty list uchar int vertex_indices\n', '0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n'));
    expect(r.info.triangles).toBe(1);
  });
});

describe('部品の入れ物 (0.11931)', () => {
  it('無事に終われば同じ部品、途中で止まれば起こし直す', () => {
    const s = new KernelsSlot(), a = s.take(); s.give(a);
    expect(s.take()).toBe(a);   // 借りたまま戻さない = 途中で止まったのと同じ
    expect(s.take()).not.toBe(a);
  });
});
