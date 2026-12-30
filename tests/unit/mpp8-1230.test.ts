// Project 98 の形式 (MPP8) の試験。中身は架空の最小の物。
import { describe, expect, test } from 'vitest';
import { deferred, readMpp8 } from '../../src/office-core/mpp/mpp8-read';

/* 可変長の値の置き場を作る。返りの ref を固定の記録に入れる */
function store() {
  const d = new Uint8Array(4096), v = new DataView(d.buffer);
  let at = 8;
  const put = (b: number[] | Uint8Array) => { const p = at; v.setInt32(p, -1, true); v.setInt32(p + 4, b.length, true); d.set(b, p + 8); at += 8 + b.length + 40; return -1 - p; };
  return { d, put };
}
const utf16 = (s: string) => [...s, '\0'].flatMap(c => [c.charCodeAt(0) & 0xFF, c.charCodeAt(0) >> 8]);
const i32 = (n: number) => [n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >> 24) & 0xFF];

describe('Project 98 の形式', () => {
  test('続きのある可変長の値', () => {
    const d = new Uint8Array(200), v = new DataView(d.buffer), all = Uint8Array.from({ length: 70 }, (_, i) => i + 1);
    v.setInt32(8, 100, true); v.setInt32(12, 70, true); d.set(all.subarray(0, 28), 16);
    v.setInt32(100, 140, true); d.set(all.subarray(28, 60), 104);
    v.setInt32(140, -1, true); d.set(all.subarray(60), 144);
    expect([...deferred(d, -9)]).toEqual([...all]);
    expect(deferred(d, 0).length).toBe(0);
  });
  test('作業・名前・メモ・期間・優先度', () => {
    const s = store();
    const memoRef = s.put([...'{\\rtf1 memo}'].map(c => c.charCodeAt(0)));
    const task = new Uint8Array(316), v = new DataView(task.buffer);
    v.setInt32(0, 1, true); v.setInt32(4, 1, true); v.setUint16(48, 1, true); v.setInt32(68, 4800, true); v.setUint16(72, 7, true);
    v.setUint16(128, 6, true); v.setInt32(264, s.put(utf16('掘削')), true);
    v.setInt32(312, s.put([...i32(4), ...i32(247), ...i32(memoRef)]), true);
    const files: Record<string, Uint8Array> = { 'Props': new Uint8Array(16), 'TBkndTask/FixFix   0': task, 'TBkndTask/FixDeferFix   0': s.d };
    const r = readMpp8({ at: (...n: string[]) => files[n.slice(1).join('/')] ?? null });
    expect(r.project.tasks[0]).toMatchObject({ uid: 1, name: '掘削', durationDays: 1, durationUnits: 'd', priority: 700, notes: 'memo' });
    expect(r.extras.get(1)).toMatchObject({ id: 1, milestone: false });
  });
});
