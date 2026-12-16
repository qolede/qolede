// @vitest-environment happy-dom
// 【追加 0.5461】速さのレビュー 13 巡目 5 回目。R1 TransferPack は図形の種類を 1 度だけ見る (数える時と詰める時で同じ種類を使う)。
// まとめて渡して本体で作り直したものが、まとめずに写したものと同じであることを、乱数で作った図面で確かめる
import { describe, expect, test } from 'vitest';
import { DxfReader, TransferPack, TransferShare } from '../../src/cad-engine/index';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const shape = (doc: any) => JSON.stringify([doc.entities(), doc._blocks, doc._paperLayouts], (k, v) =>
  typeof v === 'number' ? (Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v) : v && typeof v === 'object' && !Array.isArray(v) && v.constructor && v.constructor !== Object ? { cls: v.constructor.name, ...v } : v);

function randomDxf(seed: number) {
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
  const f = () => (rnd() * 200 - 100).toFixed(3);
  const L = ['0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '2', 'B1', '8', '0', '10', '0', '20', '0', '70', '0'];
  L.push('0', 'LINE', '5', 'A0', '8', 'BL', '10', '0', '20', '0', '11', '1', '21', '1');
  L.push('0', 'ENDBLK', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
  let h = 0x100;
  for (let i = 0; i < 400; i++) {
    const k = Math.floor(rnd() * 8), H = ['5', (h++).toString(16), '8', 'L' + (i % 4)];
    if (k === 0) L.push('0', 'LINE', ...H, '10', f(), '20', f(), '11', f(), '21', f());
    else if (k === 1) L.push('0', 'LINE', ...H, '10', f(), '20', f(), '30', '1', '11', f(), '21', f(), '31', '2');   // 高さのある線
    else if (k === 2) { const n = 2 + Math.floor(rnd() * 6); L.push('0', 'LWPOLYLINE', ...H, '90', String(n), '70', rnd() < 0.5 ? '1' : '0'); for (let j = 0; j < n; j++) L.push('10', f(), '20', f(), ...(rnd() < 0.3 ? ['42', (rnd() - 0.5).toFixed(2)] : [])); }
    else if (k === 3) L.push('0', 'CIRCLE', ...H, '10', f(), '20', f(), '40', (1 + rnd() * 9).toFixed(2));
    else if (k === 4) L.push('0', 'ARC', ...H, '10', f(), '20', f(), '40', '3', '50', String(Math.floor(rnd() * 360)), '51', String(Math.floor(rnd() * 360)));
    else if (k === 5) L.push('0', 'POINT', ...H, '10', f(), '20', f());
    else if (k === 6) L.push('0', 'INSERT', ...H, '2', 'B1', '10', f(), '20', f());
    else L.push('0', 'TEXT', ...H, '10', f(), '20', f(), '40', '2', '1', 'T' + i);
  }
  L.push('0', 'ENDSEC', '0', 'EOF');
  return L.join('\n');
}

describe('R1 TransferPack の種類を 1 度だけ見る', () => {
  test('乱数の図面 20 枚で、まとめて渡したものとまとめずに写したものを本体で作り直すと同じ', async () => {
    for (let s = 1; s <= 20; s++) {
      const text = randomDxf(s * 7919);
      const a: any = await DxfReader.parse(enc(text), 'r.dxf'), b: any = await DxfReader.parse(enc(text), 'r.dxf');
      TransferShare.apply(a); TransferShare.apply(b);
      const n = TransferPack.apply(b);
      expect(n).toBeGreaterThan(100);
      // まとめた数は、図形の並び (図面・ブロック) に置いた数の数と同じ (数える時と詰める時の種類がそろっている)
      const nums = (a: unknown[] | undefined) => (a || []).filter(e => typeof e === 'number').length;
      expect(nums(b._entities) + Object.values(b._blocks as Record<string, any>).reduce((t, k) => t + nums(k.entitiesArr), 0)).toBe(n);
      const ra = rehydrateCadDocument(structuredClone(a)), rb = rehydrateCadDocument(structuredClone(b, { transfer: TransferPack.transferList(b) }));
      expect(shape(rb)).toBe(shape(ra));
    }
  });
});
