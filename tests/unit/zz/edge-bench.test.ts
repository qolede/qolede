import { test } from 'vitest';
import { openKernels } from '../../../src/common/kernels';
test('bench', () => {
  const k = openKernels();
  const n = 700, nv = n * n, buf = new ArrayBuffer(nv * 32), g = new Float32Array(buf), idx: number[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) g.set([x, y, Math.sin(x * 0.3) * 2, 0, 0, 1, 0, 0], (y * n + x) * 8);
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) { const a = y * n + x; idx.push(a, a + 1, a + n + 1, a, a + n + 1, a + n); }
  const d = new Uint8Array(buf), ix = new Uint32Array(idx);
  const put = (b: ArrayBufferView) => { const p = k.alloc8(b.byteLength) >>> 0; new Uint8Array(k.memory.buffer, p, b.byteLength).set(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); return p; };
  const pd = put(d), pi = put(ix);
  const t0 = performance.now();
  const e = k.mc_edges(pd, nv, pi, ix.length, Math.cos(Math.PI / 6));
  console.log('tris', ix.length / 3, 'edges', e, 'ms', (performance.now() - t0).toFixed(0));
});
