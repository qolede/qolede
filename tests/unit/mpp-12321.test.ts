// @vitest-environment happy-dom
// 【追加 0.12321】MS Project 2000〜2007 の .mpp と、消した作業・手動の作業・合言葉の印。中の流れをその場で組み立てる (見本はリポジトリに入れない)。
// 2000〜2007 のファイルは項目の表が無いことがあり、そのときの決まった位置 (mpp.rs の TASK_DEF など) をここでも使う。
import { describe, expect, test } from 'vitest';
import { openMpp } from '../../src/office-core/mpp/index';
import { readMpp } from '../../src/office-core/mpp/mpp-read';

const DAY0 = Date.UTC(1983, 11, 31);
const stamp = (iso: string) => { const t = Date.parse(iso + 'Z') - DAY0, d = Math.floor(t / 864e5); return [(t - d * 864e5) / 6000, d]; };
const put = (n: number, f: (v: DataView, b: Uint8Array) => void) => { const b = new Uint8Array(n); f(new DataView(b.buffer), b); return b; };
const join = (list: Uint8Array[]) => Uint8Array.from(list.flatMap(x => [...x]));
/** 鍵 → 中身 の Props */
const props = (list: [number, Uint8Array][]) => join([put(16, v => v.setUint16(12, list.length, true)),
  ...list.flatMap(([k, d]) => [put(12, v => { v.setUint32(0, d.length, true); v.setUint32(4, k, true); }), d, new Uint8Array(d.length & 1)])]);
const u16 = (n: number) => put(2, v => v.setUint16(0, n, true));
/** 記録の並びを FixedMeta と FixedData に */
function fixed(recs: { d: Uint8Array; flags?: number; m8?: number }[], size: number): [Uint8Array, Uint8Array] {
  let off = 0;
  const meta = recs.map(r => { const m = put(size, (v, b) => { v.setUint32(0, r.flags ?? 0, true); v.setUint32(4, off, true); b[8] = r.m8 ?? 0; }); off += r.d.length; return m; });
  return [join([put(16, v => { v.setUint32(0, 0xFADFADBA, true); v.setUint32(8, recs.length, true); }), ...meta]), join(recs.map(r => r.d))];
}
/** 可変の値 (UID, 鍵, 文字) の目次と中身 */
function vars(list: [number, number, string][], ver: 9 | 12): [Uint8Array, Uint8Array] {
  let off = 0;
  const idx: Uint8Array[] = [], data: Uint8Array[] = [];
  for (const [uid, key, s] of list) {
    idx.push(ver === 9 ? put(8, v => { v.setUint32(0, uid | key << 24, true); v.setUint32(4, off, true); })
      : put(12, v => { v.setUint32(0, uid, true); v.setUint32(4, off, true); v.setUint16(8, key, true); }));
    const d = put(4 + s.length * 2 + 2, v => { v.setUint32(0, s.length * 2 + 2, true); [...s].forEach((c, i) => v.setUint16(4 + i * 2, c.charCodeAt(0), true)); });
    data.push(d); off += d.length;
  }
  return [join([put(24, v => v.setUint32(8, list.length, true)), ...idx]), join(data)];
}
type T = { uid: number; id: number; start: string; finish: string; tenths: number; units?: number; level?: number; parent?: number };
const task = (t: T, size: number) => put(size, v => {
  v.setUint32(0, t.uid, true); v.setUint32(4, t.id, true); v.setUint32(36, t.parent ?? 0, true); v.setUint16(40, t.level ?? 1, true);
  v.setUint32(60, t.tenths, true); v.setUint16(64, t.units ?? 7, true);
  for (const [o, s] of [[88, t.start], [92, t.finish], [130, t.start]] as const) { const [a, b] = stamp(s); v.setUint16(o, a, true); v.setUint16(o + 2, b, true); }
});
function plan(ver: 9 | 12, tasks: { t: T; del?: boolean }[], names: [number, string][], dayMin = 480) {
  const dir = ver === 9 ? '   19' : '   112', size = 200;
  const recs = [0, 0, 0].map(() => ({ d: new Uint8Array(size) })).concat(tasks.map(x => ({ d: task(x.t, size), flags: x.del ? 2 : 0 })));
  const [m, d] = fixed(recs, 47);
  const [m2, d2] = fixed(recs.map(() => ({ d: new Uint8Array(8) })), 86);
  const [vm, vd] = vars(names.map(([u, s]) => [u, ver === 9 ? 11 : 14, s]), ver);
  const [rm, rd] = fixed([{ d: put(60, v => { v.setUint32(0, 1, true); v.setFloat64(44, 20000, true); }) }], 37);
  const [r2m, r2d] = fixed([{ d: new Uint8Array(8) }], 49);
  const [rvm, rvd] = vars([[1, 1, '作業員'], [1, ver === 9 ? 3 : 2, '作']], ver);
  const s: Record<string, Uint8Array> = {
    [dir + '/Props']: props([[37748744, join([...'改良工事\0'].map(c => u16(c.charCodeAt(0))))], [37748765, u16(dayMin)]]),
    [dir + '/TBkndTask/FixedMeta']: m, [dir + '/TBkndTask/FixedData']: d, [dir + '/TBkndTask/VarMeta']: vm, [dir + '/TBkndTask/Var2Data']: vd,
    [dir + '/TBkndRsc/FixedMeta']: rm, [dir + '/TBkndRsc/FixedData']: rd, [dir + '/TBkndRsc/VarMeta']: rvm, [dir + '/TBkndRsc/Var2Data']: rvd,
  };
  if (ver === 12) Object.assign(s, { [dir + '/TBkndTask/Fixed2Meta']: m2, [dir + '/TBkndTask/Fixed2Data']: d2, [dir + '/TBkndRsc/Fixed2Meta']: r2m, [dir + '/TBkndRsc/Fixed2Data']: r2d });
  return s;
}
const cfb = (s: Record<string, Uint8Array>) => ({ at: (...p: string[]) => s[p.join('/')] ?? null, has: (n: string) => Object.keys(s).some(k => k === n || k.startsWith(n + '/')) });

const TASKS = [
  { t: { uid: 1, id: 1, start: '2006-04-03T08:00', finish: '2006-04-05T17:00', tenths: 3 * 4800 } },
  { t: { uid: 2, id: 2, start: '2006-04-06T08:00', finish: '2006-04-06T17:00', tenths: 4800 }, del: true },
  { t: { uid: 3, id: 3, start: '2006-04-06T08:00', finish: '2006-04-08T08:00', tenths: 2 * 14400, units: 8, level: 2, parent: 1 } },
];
const NAMES: [number, string][] = [[1, '準備工'], [2, '取りやめ'], [3, '養生']];

describe('Project 2000〜2007 の .mpp', () => {
  test.each([9, 12] as const)('MPP%i: 名前・日時・期間・深さ。消した作業は出さず、番号は詰める', ver => {
    const { project: p, extras } = readMpp(cfb(plan(ver, TASKS, NAMES)) as never);
    expect(p.title).toBe('改良工事');
    expect(p.tasks.map(t => [t.uid, extras.get(t.uid)!.id, t.name, t.start?.toISOString(), t.finish?.toISOString(), t.durationDays, t.durationUnits, t.outlineLevel, t.parentUid])).toEqual([
      [1, 1, '準備工', '2006-04-03T08:00:00.000Z', '2006-04-05T17:00:00.000Z', 3, 'd', 1, 0],
      [3, 2, '養生', '2006-04-06T08:00:00.000Z', '2006-04-08T08:00:00.000Z', 2, 'ed', 2, 1],
    ]);
    expect(p.resources.map(r => [r.uid, r.name, r.initials, r.maxUnits])).toEqual([[1, '作業員', '作', 2]]);
  });
  test.each([9, 12] as const)('MPP%i: カレンダーは、元の UID が 0 の使い残しより 0 でない組を採る', ver => {
    const dir = ver === 9 ? '   19' : '   112';
    const triple = (uid: number, base: number) => put(12, v => { v.setInt32(0, uid, true); v.setInt32(4, base, true); v.setInt32(8, -1, true); });
    const [cm, cd] = fixed([{ d: new Uint8Array(16) }, { d: join([triple(2, 0), triple(1, -1)]) }, { d: join([triple(2, 1), triple(3, 0), triple(2, 0), triple(4, 0)]) }], 10);
    const [vm, vd] = vars([[1, 1, '標準'], [2, 1, '作業員'], [3, 1, '使い残し']], ver);
    const s = { ...plan(ver, TASKS, NAMES), [dir + '/TBkndCal/FixedMeta']: cm, [dir + '/TBkndCal/FixedData']: cd, [dir + '/TBkndCal/VarMeta']: vm, [dir + '/TBkndCal/Var2Data']: vd };
    const { project: p } = readMpp(cfb(s) as never);
    // 2 は、先に来た使い残しではなく後の組 (元は 1)。0 の組だけの UID は、名前のある 3 は残し、名前の無い 4 は出さない
    expect(p.calendars!.map(c => [c.uid, c.name])).toEqual([[2, '作業員'], [1, '標準'], [3, '使い残し']]);
  });
  test('1 日の長さは計画の設定による', () => {
    const { project: p } = readMpp(cfb(plan(9, TASKS.slice(0, 1), NAMES, 720)) as never);
    expect(p.tasks[0].durationDays).toBe(2);   // 24 時間 ÷ 12 時間
  });
  test('表とガントチャートを描く', async () => {
    const host = document.createElement('div');
    const doc = openMpp(cfb(plan(9, TASKS, NAMES)) as never, {}, () => {});
    expect((await doc.render(host)).length).toBeGreaterThan(0);
    expect(host.textContent).toContain('養生');
    expect(host.textContent).not.toContain('取りやめ');
  });
  test('読むのに合言葉が要る計画は、そのことを言う', () => {
    const s = { ...plan(9, TASKS, NAMES), Props9: props([[893386752, Uint8Array.of(1)], [893386756, new Uint8Array(64).fill(5)]]) };
    expect(() => readMpp(cfb(s) as never)).toThrow(/合言葉/);
    s.Props9 = props([[893386752, Uint8Array.of(2)]]);   // 書き込みの合言葉だけ
    expect(readMpp(cfb(s) as never).project.tasks.length).toBe(2);
  });
  test('合言葉つきで保存した流れ (XOR) を戻す', () => {
    const s = plan(9, TASKS, NAMES);
    for (const k of ['   19/Props', '   19/TBkndTask/FixedData', '   19/TBkndRsc/FixedData']) s[k] = s[k].map(b => b ^ (0xFF - 0x5A));
    s.Props9 = props([[893386752, Uint8Array.of(2)], [893386759, Uint8Array.of(0x5A)]]);
    expect(readMpp(cfb(s) as never).project.tasks.map(t => t.name)).toEqual(['準備工', '養生']);
  });
  test('途中で切れた流れでも止まらない', () => {
    const s = plan(12, TASKS, NAMES);
    for (const k of Object.keys(s)) for (const n of [0, 5, 15, 30, s[k].length >> 1]) {
      try { readMpp(cfb({ ...s, [k]: s[k].slice(0, n) }) as never); } catch (e) { expect((e as Error).name + (e as Error).message).toContain('読めませんでした'); }
    }
  });
});
