// 【追加 0.9823】Visio (.vsd) の縮めたストリームをほどく所とチャンクに分ける所を rust/kernels/src/vsd.rs にした
// src/office-core/visio/vsd-stream.ts が、0.9822 までの TypeScript の版 (tests/unit/ref/vsd-stream-ts.ts に凍結) と同じ結果を返すかを比べる。
// 乱数の入力 (縮めたもの・上限すれすれ・途中で切れたもの、チャンクの並び) と、見本 (QD_VISIO_SAMPLES = libvisio の src/test/data など。
// リポジトリには入れない) の VisioDocument とそれを壊したものの、ストリームの木全体を比べる。回数は KERNELS_FUZZ (既定 1500)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import * as New from '../../src/office-core/visio/vsd-stream';
import * as Ref from './ref/vsd-stream-ts';
// 【変更 0.10985】ストリームの木 (vsdTree) は部品の vsd_doc.rs に移した。木は 0.10984 の版 (ref/visio-10985、ほどく所とチャンクは今の部品を呼ぶ) で比べる
import { vsdTree } from './ref/visio-10985/vsd-stream';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9823;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const randBytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16) + ':' + b.length;
const run = <T>(f: () => T): T | string => { try { return f(); } catch (e) { return '例外: ' + (e as Error).name + ' ' + (e as Error).message; } };
const chunkView = (cs: New.VsdChunk[]) => cs.map(c => [c.type, c.id, c.level, c.list, c.trailer, sha(c.data)]);
const treeView = (s: ReturnType<typeof vsdTree>['root']): unknown => [s.ptr, s.idx, sha(s.data), s.shift, s.blob ? sha(s.blob) : null, s.chunks ? chunkView(s.chunks) : null, s.children.map(treeView)];
const docView = (d: ReturnType<typeof vsdTree> | string) => (typeof d === 'string' ? d : JSON.stringify([d.version, d.streams, treeView(d.root)]));

describe('Visio のストリームを Rust で読む版が凍結した TypeScript と同じ', () => {
  test('ほどく (乱数・上限すれすれ・途中で切れたもの)', () => {
    for (let i = 0; i < N; i++) {
      const src = randBytes(rnd(4) ? rnd(200) : rnd(20000));
      const limit = [rnd(64), 64 + rnd(500), 1 << 20, rnd(100000)][rnd(4)];
      const a = run(() => sha(New.vsdInflate(src, limit))), b = run(() => sha(Ref.vsdInflate(src, limit)));
      expect(a).toBe(b);
    }
  });
  test('チャンクに分ける (版 6・11、乱数の頭)', () => {
    const head = () => {
      const b = new Uint8Array(19), dv = new DataView(b.buffer);
      dv.setUint32(0, [0x8a, 0x6c, 0x1f, 0xc9, 0x71, 0x64, 0xaa, 0x2d, 0xd, rnd(256)][rnd(10)], true);
      dv.setUint32(4, rnd(1000), true); dv.setUint32(8, rnd(3) ? 0 : rnd(5), true);
      dv.setUint32(12, rnd(8) ? rnd(60) : rnd(0x100000000), true);
      dv.setUint16(16, rnd(4), true); b[18] = [0x50, 0x54, 0x55, rnd(256)][rnd(4)];
      return b;
    };
    for (let i = 0; i < N; i++) {
      const parts: number[] = [];
      for (let k = rnd(30); k > 0; k--) { if (!rnd(5)) parts.push(...new Uint8Array(rnd(4))); parts.push(...head(), ...randBytes(rnd(80))); }
      const u8 = Uint8Array.from(parts), ver = rnd(2) ? 11 : 6, max = rnd(5) ? 1000 : rnd(5);
      expect(JSON.stringify(run(() => chunkView(New.vsdChunks(u8, ver, max))))).toBe(JSON.stringify(run(() => chunkView(Ref.vsdChunks(u8, ver, max)))));
    }
  });
  const dir = process.env.QD_VISIO_SAMPLES;
  test.skipIf(!dir)('見本の VisioDocument と壊したもの', () => {
    const files = fs.readdirSync(dir!).filter(n => /\.vs[dst]$/i.test(n));
    const lim = { streams: 20000, bytes: 64 << 20, chunks: 200000 };
    let read = 0;
    for (const n of files) {
      const b = fs.readFileSync(path.join(dir!, n));
      let vd: Uint8Array | null = null;
      try { vd = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)).stream('VisioDocument'); } catch { continue; }
      if (!vd) continue;
      const a = docView(run(() => vsdTree(vd!, lim)));
      expect(a).toBe(docView(run(() => Ref.vsdTree(vd!, lim))));
      if (!a.startsWith('例外')) read++;
      for (let k = 0; k < 30; k++) {
        const m = vd.slice(0, rnd(3) ? vd.length : rnd(vd.length));
        for (let j = rnd(6); j > 0; j--) m[rnd(m.length)] = rnd(256);
        expect(docView(run(() => vsdTree(m, lim)))).toBe(docView(run(() => Ref.vsdTree(m, lim))));
      }
    }
    expect(read).toBeGreaterThan(0);
  });
});
