// XGRIDS の LCC・LCC2 の読み (実物の見本が無いので、仕様どおりに自分で作ったデータで確かめる)。
import { describe, expect, test } from 'vitest';
import { readLcc, type LccDeps } from '../../src/app/formats/points/gs-lcc';

// 1 点の記録 32 バイト。回転は「省いた成分 = 0 番目」で残り 3 成分が 0 (= 大きさの軸を入れ替えない四元数は [c, m, a, b] の x = 1)
function record(x: number, y: number, z: number): Uint8Array {
  const b = new Uint8Array(32), v = new DataView(b.buffer);
  [x, y, z].forEach((p, i) => v.setFloat32(i * 4, p, true));
  b.set([200, 100, 50, 255], 12);
  [65535, 0, 0].forEach((s, i) => v.setUint16(16 + i * 2, s, true));
  v.setUint32(22, (3 * 2 ** 30) + (512 | (512 << 10) | (512 << 20)), true);   // 省いたのは w (ほぼ 1)
  return b;
}
function scene(levels: number[][][], fileType = 'Portable', env: Uint8Array | null = null): { lcc: Blob; files: Record<string, Blob> } {
  // levels[組][段階] = 点の位置の並び
  const L = levels[0].length, index = new Uint8Array(levels.length * (4 + L * 16)), v = new DataView(index.buffer), parts: Uint8Array[] = [];
  let off = 0;
  levels.forEach((u, ui) => u.forEach((pts, l) => {
    const at = ui * (4 + L * 16) + 4 + l * 16;
    v.setInt32(at, pts.length / 3, true); v.setBigInt64(at + 4, BigInt(off), true); v.setInt32(at + 12, pts.length / 3 * 32, true);
    for (let i = 0; i < pts.length; i += 3) parts.push(record(pts[i], pts[i + 1], pts[i + 2]));
    off += pts.length / 3 * 32;
  }));
  const splats = levels[0].map((_, l) => levels.reduce((a, u) => a + u[l].length / 3, 0));
  const lcc = new Blob([JSON.stringify({ totalLevel: L, splats, fileType, attributes: [{ name: 'scale', min: [0.1, 0.1, 0.1], max: [0.5, 0.5, 0.5] }, { name: 'shcoef', min: [-1, -1, -1], max: [1, 1, 1] }] })]);
  const data = new Uint8Array(parts.length * 32);
  parts.forEach((x, i) => data.set(x, i * 32));   // 50 万点でも組めるように 1 つずつ写す
  const files: Record<string, Blob> = { 'index.bin': new Blob([index]), 'data.bin': new Blob([data]) };
  if (fileType === 'Quality') files['shcoef.bin'] = new Blob([new Uint8Array(data.length * 2).fill(0x5a)]);
  if (env) files['environment.bin'] = new Blob([env as Uint8Array<ArrayBuffer>]);
  return { lcc, files };
}
const deps = (files: Record<string, Blob>, want: number | null = null): LccDeps => ({ sib: n => files[n] ?? null, chunk: async () => { throw new Error('使わない'); }, alive: () => true, progress: () => { /* */ }, want });
const splat = (k: Awaited<ReturnType<typeof readLcc>>['k'], i: number) => Array.from(new Float32Array(k.memory.buffer, (k.gs_ptr() >>> 0) + i * 64, 16));

describe('LCC', () => {
  test('位置を Y が下の座標に回し、色・不透明度・大きさ・回転を読む', async () => {
    const s = scene([[[1, 2, 3], [9, 9, 9]], [[4, 5, 6], []]]);
    const r = await readLcc(s.lcc, deps(s.files));
    expect([r.total, r.lodAt, r.k.gs_count(), r.lods]).toEqual([2, 0, 2, [{ i: 0, n: 2 }, { i: 1, n: 1 }]]);
    const a = splat(r.k, 0);
    expect(a.slice(0, 3)).toEqual([1, -3, 2]);
    expect(splat(r.k, 1).slice(0, 3)).toEqual([4, -6, 5]);
    expect(a[3]).toBe(1);
    [200, 100, 50].forEach((c, i) => expect(a[4 + i]).toBeCloseTo(c / 255, 6));
    // 大きさ x = 0.5、y = z = 0.1 (分散 0.25・0.01・0.01)。回した後も x の軸はそのまま
    expect(a[7]).toBeCloseTo(0.25, 3); expect(a[10]).toBeCloseTo(0.01, 3); expect(a[12]).toBeCloseTo(0.01, 3);
  });
  test('段階を選べる。背景はどの段階にも足す', async () => {
    const s = scene([[[1, 2, 3, 1, 2, 4], [9, 9, 9]]], 'Portable', record(0, 0, 100));
    const r = await readLcc(s.lcc, deps(s.files, 1));
    expect([r.lodAt, r.env, r.k.gs_count()]).toEqual([1, 1, 2]);
    expect(splat(r.k, 1).slice(0, 3)).toEqual([0, -100, 0]);
  });
  test('高次の係数 (Quality) は 3 次', async () => {
    const s = scene([[[1, 2, 3]]], 'Quality');
    const r = await readLcc(s.lcc, deps(s.files));
    expect(r.k.gs_sh_degree()).toBe(3);
  });
  test('1 回分より大きい升目は分けて読み、点の並びは変わらない', async () => {
    const n = 500_003, pts = Array.from({ length: n * 3 }, (_, i) => i % 3 === 0 ? Math.floor(i / 3) : 0);
    const s = scene([[pts], [[7, 0, 0]]], 'Quality');
    const r = await readLcc(s.lcc, deps(s.files));
    expect(r.k.gs_count()).toBe(n + 1);
    expect([splat(r.k, 499_999)[0], splat(r.k, 500_000)[0], splat(r.k, n - 1)[0], splat(r.k, n)[0]]).toEqual([499_999, 500_000, n - 1, 7]);
  }, 60_000);
  test('attributes が並びでない目録は断る', async () => {
    const s = scene([[[1, 2, 3]]]);
    await expect(readLcc(new Blob([JSON.stringify({ totalLevel: 1, splats: [1], attributes: { name: 'scale' } })]), deps(s.files))).rejects.toThrow('内容が正しくありません');
  });
  test('index.bin が data.bin の外を指すと断る', async () => {
    const s = scene([[[1, 2, 3]]]);
    s.files['data.bin'] = new Blob([new Uint8Array(16)]);
    await expect(readLcc(s.lcc, deps(s.files))).rejects.toThrow('外を指して');
  });
});
