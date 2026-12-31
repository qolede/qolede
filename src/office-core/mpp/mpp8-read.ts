// =================================================================================================
// Project 98 の形式 (.mpp、MPP8) を読む。新しい版と並びがまるで違うので、rust/kernels/src/office/mpp.rs とは別にここで読み、
// 同じ形 (MppProject) にして返す。並びは非公開で、読み方は MPXJ (LGPL-2.1 以降) を参考にした (docs/formats/ms-project.md の 10 章)。
// =================================================================================================
import type { Cfb } from '../common/cfb';
import { OfficeError } from '../common/prelude';
import type { MppProject, TaskExtra } from './model';
import { money, rtfPlain, toAmounts } from './extra';
import type { PCalendar, Times, Week } from './extra';

const DAY = 86400000, EPOCH = Date.UTC(1983, 11, 31);
const UNITS = ['m', 'h', 'd', 'w', 'mo', 'em', 'eh', 'ed', 'ew', 'emo'];
const LINKS = ['FF', 'FS', 'SF', 'SS'] as const;
const PASSWORD_FLAG = 893386752;

/* 範囲の外は 0 を返す読み取り */
function reader(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ok = (o: number, n: number) => o >= 0 && o + n <= b.length;
  return {
    u8: (o: number) => (ok(o, 1) ? b[o] : 0),
    u16: (o: number) => (ok(o, 2) ? v.getUint16(o, true) : 0),
    i32: (o: number) => (ok(o, 4) ? v.getInt32(o, true) : 0),
    u32: (o: number) => (ok(o, 4) ? v.getUint32(o, true) : 0),
    f64: (o: number) => (ok(o, 8) ? v.getFloat64(o, true) : 0),
    int6: (o: number) => (ok(o, 6) ? v.getUint32(o, true) + v.getInt16(o + 4, true) * 4294967296 : 0),
    date: (o: number) => {   // 1983-12-31 からの日 (後ろの 2 バイト) と 1/10 分
      if (!ok(o, 4)) return null;
      const time = v.getUint16(o, true), days = v.getUint16(o + 2, true);
      return days <= 1 || days === 65535 ? null : new Date(EPOCH + days * DAY + (time === 65535 ? 0 : time) * 6000);
    },
    day: (o: number) => { const n = ok(o, 2) ? v.getUint16(o, true) : 65535; return n === 65535 ? null : new Date(EPOCH + n * DAY); },
  };
}

/* 可変長の値 (FixDeferFix)。ref は固定の記録にある値 (位置は −1−ref)。無い・壊れているものは空 */
export function deferred(d: Uint8Array, ref: number): Uint8Array {
  const none = new Uint8Array(0), p = -1 - ref, r = reader(d);
  if (p <= 0 || p + 8 > d.length) return none;
  let next = r.i32(p);
  const total = r.i32(p + 4);
  if (total <= 0 || total > d.length) return none;
  if (next === -1) return total > 28 || p + 8 + total > d.length ? none : d.subarray(p + 8, p + 8 + total);
  if (total <= 28) return d.subarray(p + 8, Math.min(d.length, p + 8 + total));
  const out = new Uint8Array(total);
  let n = 0, pos = p + 36;
  const take = (from: number, len: number) => { const part = d.subarray(from, from + Math.min(len, total - n)); out.set(part, n); n += part.length; };
  take(p + 8, 28);
  for (let guard = d.length / 36 + 2; n < total && guard > 0; guard--) {
    if (pos !== next) pos = next;
    if (pos < 0 || pos + 4 > d.length) break;
    next = r.i32(pos);
    if (next === -1) { take(pos + 4, total - n); break; }
    take(pos + 4, 32);
    pos += 36;
  }
  return out.subarray(0, n);
}

/* 拡張の値の一覧 [中身の大きさ][番号][中身] → 番号ごとの中身の頭の i32 */
function extended(d: Uint8Array, ref: number): Map<number, number> {
  const out = new Map<number, number>(), b = deferred(d, ref), r = reader(b);
  for (let p = 0; p + 8 <= b.length;) {
    const size = r.u32(p), id = r.u32(p + 4);
    if (size > b.length - p - 8) break;
    if (size >= 4) out.set(id, r.i32(p + 8));
    p += 8 + size;
  }
  return out;
}

const utf16 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) { const c = b[i] | (b[i + 1] << 8); if (!c) break; s += String.fromCharCode(c); }
  return s;
};

/* Props: 鍵 → 中身 */
function props8(d: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>(), r = reader(d);
  for (let n = r.u16(12), p = 16; n > 0 && p + 12 <= d.length; n--) {
    const a1 = r.i32(p), key = r.u32(p + 4), a5 = r.i32(p + 8);
    let size = ((key >>> 16) & 0xFF) === 64 ? a1 : a5;
    if (size === 65536) size = 4;
    if (size <= 0) break;
    p += 12;
    out.set(key, d.subarray(p, p + size));
    p += size + (size & 1);
  }
  return out;
}

/* 期間 (1/10 分) を単位ごとの日数に (mpp.rs の duration と同じ) */
function durationDays(tenths: number, units: number, c: { day: number; week: number; month: number }): [number, number] {
  const per = (t: number, k: number) => (t === 0 ? 0 : (tenths / t) * k);
  switch (units & 0x1F) {
    case 3: return [tenths / 4800, 0];
    case 5: return [tenths / 4800, 1];
    case 9: return [per(c.week, 5), 3];
    case 11: return [per(c.month, 20), 4];
    case 4: return [tenths / 14400, 5];
    case 6: return [tenths / 14400, 6];
    case 8: return [tenths / 14400, 7];
    case 10: return [tenths / 14400, 8];
    case 12: return [tenths / 14400, 9];
    default: return [per(c.day, 1), 2];
  }
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/* 固定の記録に分ける */
function records(d: Uint8Array, size: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let p = 0; p + size <= d.length; p += size) out.push(d.subarray(p, p + size));
  return out;
}

/* カレンダーの中身。空なら既定のまま */
function calendar8(uid: number, base: number, name: string, d: Uint8Array): PCalendar {
  const cal: PCalendar = { uid, base, resourceUid: -1, name, week: Array<Times | null>(7).fill(null), exceptions: [], weeks: [] };
  const r = reader(d);
  if (d.length < 4 + 280) return cal;
  const times = (n: number, starts: number, lens: number) => {
    const t: Times = [];
    for (let i = 0; i < Math.min(n, 4); i++) {
      const s = r.u16(starts + i * 2) / 10, len = r.i32(lens + i * 4) / 10;
      if (len >= 0.1 && len <= 1440) t.push([s, s + len]);
    }
    return t;
  };
  cal.week = Array.from({ length: 7 }, (_, i) => { const p = 4 + i * 40; return r.u16(p) === 1 ? null : times(r.u16(p + 2), p + 8, p + 16); }) as Week;
  for (let i = 0, n = r.u16(0), p = 4 + 280; i < n && p + 44 <= d.length; i++, p += 44) {
    const from = r.day(p), to = r.day(p + 2);
    if (from && to) cal.exceptions.push({ name: '', from, to, times: times(r.u16(p + 6), p + 12, p + 20), kind: 1, a: 0, b: 0, c: 0 });
  }
  return cal;
}

/* 作業・リソース・割り当て・関係と、作業の ID・印。読めなければ OfficeError */
export function readMpp8(cfb: Pick<Cfb, 'at'>): { project: MppProject; extras: Map<number, TaskExtra> } {
  const at = (...n: string[]) => cfb.at('   1', ...n);
  const rawProps = at('Props');
  if (!rawProps) throw new OfficeError('MS Project の計画 (.mpp) として読めませんでした (no Props stream)。');
  const props = props8(rawProps);
  if ((props.get(PASSWORD_FLAG)?.[0] ?? 0) & 1) throw new OfficeError('合言葉つきの MS Project の計画 (.mpp) です。Project で合言葉を外して保存し直すと表示できます。');
  const table = (name: string) => ({ fix: at(name, 'FixFix   0') ?? new Uint8Array(0), vdata: at(name, 'FixDeferFix   0') ?? new Uint8Array(0) });
  const int = (key: number, d: number) => {
    const v = props.get(key);
    const n = !v || v.length < 2 ? 0 : v.length >= 4 ? reader(v).u32(0) : reader(v).u16(0);
    return n > 0 ? n : d;
  };
  const day = int(37748765, 480) * 10;
  const len = { day, week: int(37748766, 2400) * 10, month: day * int(37753743, 20) };

  // 作業
  const tt = table('TBkndTask');
  const list: (MppProject['tasks'][number] & { id: number; milestone: boolean })[] = [];
  const seen = new Set<number>();
  for (const d of records(tt.fix, tt.fix.length % 316 === 0 ? 316 : 366)) {
    const r = reader(d), uid = r.i32(0), del = r.u16(272);
    if (uid < 1 || seen.has(uid) || r.u8(8) & 1) continue;
    if ((del & 0xC0) === 0 && (del & 3) !== 0 && del !== 0x31 && del !== 0x203D) continue;   // 削除した行
    seen.add(uid);
    const ext = extended(tt.vdata, r.i32(312));
    const str = (n: number) => (ext.has(n) ? utf16(deferred(tt.vdata, ext.get(n)!)) : '');
    let memo = ext.has(247) ? deferred(tt.vdata, ext.get(247)!) : new Uint8Array(0);
    if (!memo.length && d.length === 366) {
      const other = deferred(tt.vdata, r.i32(362));
      if (other.length >= 12) { const m = deferred(tt.vdata, reader(other).i32(8)); if (m.includes(0x7B)) memo = m; }
    }
    const units = r.u16(72), [days, unit] = durationDays(r.i32(68), units, len);
    const step = r.u16(128);
    list.push({
      uid, id: r.i32(4), name: utf16(deferred(tt.vdata, r.i32(264))), start: r.date(96), finish: r.date(20), durationDays: days,
      outlineLevel: r.u16(48) || 1, parentUid: 0, durationUnits: UNITS[unit], estimated: (units & 0x20) !== 0, percentComplete: r.u16(130), manual: false,
      milestone: (r.u8(12) & 1) !== 0, wbs: str(104), notes: rtfPlain(memo), priority: step <= 9 ? (step + 1) * 100 : undefined,
      constraint: r.u16(88) <= 7 ? r.u16(88) : undefined, constraintDate: r.date(120), baselineStart: r.date(112), baselineFinish: r.date(116),
      actualStart: r.date(104), actualFinish: r.date(108), pctWork: r.u16(132), baselineDuration: r.i32(82) > 0 ? r.i32(82) / len.day : undefined, fixedCost: money(r.int6(228)),
      ...toAmounts([r.int6(168), r.int6(180), r.int6(174), r.int6(222), r.int6(234), r.int6(246)]),
    });
  }
  list.sort((a, b) => a.id - b.id);
  const extras = new Map<number, TaskExtra>();
  const upper: { uid: number; level: number }[] = [];
  for (const t of list) {
    while (upper.length && upper[upper.length - 1].level >= t.outlineLevel) upper.pop();
    t.parentUid = upper.length ? upper[upper.length - 1].uid : 0;
    upper.push({ uid: t.uid, level: t.outlineLevel });
    extras.set(t.uid, { id: t.id, milestone: t.milestone, summary: false });   // サマリーは子を持つ行 (fromMpp が見る)
  }

  // リソース
  const tr = table('TBkndRsc');
  const resources: MppProject['resources'] = [], rscCal = new Map<number, number>();
  for (const d of records(tr.fix, 196)) {
    const r = reader(d), uid = r.i32(0);
    if (uid < 1 || r.u8(8) & 1 || r.u16(164) !== 0) continue;
    const name = utf16(deferred(tr.vdata, r.i32(156)));
    if (!name) continue;
    const ext = extended(tr.vdata, r.i32(192));
    rscCal.set(r.i32(24), uid);
    resources.push({ uid, name, initials: utf16(deferred(tr.vdata, r.i32(160))), maxUnits: round4(r.i32(52) / 10000), notes: ext.has(169) ? rtfPlain(deferred(tr.vdata, ext.get(169)!)) : '',
      ...toAmounts([r.int6(56), r.int6(62), r.int6(68), r.int6(120), r.int6(114), r.int6(126)]) });
  }

  // 割り当て
  const ta = table('TBkndAssn');
  const known = new Set(list.map(t => t.uid)), names = new Set(resources.map(x => x.uid)), pairs = new Set<string>();
  const assignments: MppProject['assignments'] = [];
  const asnSize = ta.fix.length % 204 !== 0 || (ta.fix.length % 238 === 0 && records(ta.fix, 204).some(d => { const r = reader(d); return r.u8(168) !== 2 && (!known.has(r.i32(16)) || (r.i32(20) > 0 && !names.has(r.i32(20)))); })) ? 238 : 204;
  for (const d of records(ta.fix, asnSize)) {
    const r = reader(d), taskUid = r.i32(16), resourceUid = r.i32(20), key = taskUid + '/' + resourceUid;
    if (r.u8(168) === 2 || !known.has(taskUid) || !names.has(resourceUid) || pairs.has(key)) continue;
    pairs.add(key);
    assignments.push({ taskUid, resourceUid, units: round4(r.u16(80) / 10000) });
  }

  // 関係
  const relations: MppProject['relations'] = [], links = new Set<string>();
  for (const d of records(table('TBkndCons').fix, 36)) {
    const r = reader(d), predUid = r.i32(12), succUid = r.i32(16), ty = r.u16(20), units = r.u16(22) & 0x1F, lag = r.i32(24);
    if (r.i32(28) !== 0 || predUid === succUid || !known.has(predUid) || !known.has(succUid) || links.has(predUid + '/' + succUid)) continue;
    links.add(predUid + '/' + succUid);
    const lagDays = units === 19 || units === 20 ? 0 : [4, 6, 8, 10, 12].includes(units) ? lag / 14400 : lag / len.day;
    relations.push({ predUid, succUid, type: LINKS[ty <= 3 ? ty : 1], lagDays: round4(lagDays) });
  }

  // カレンダー
  const tc = table('TBkndCal');
  const calendars: PCalendar[] = [], calUids = new Set<number>();   // 【変更 0.14411】番号の重なりは Set で見る (行の多い壊れた表で 2 乗にしない)
  for (const d of records(tc.fix, 36)) {
    const r = reader(d), uid = r.i32(0), base = r.i32(4);
    if (uid < 0 || calUids.has(uid)) continue;
    calUids.add(uid);
    const ext = extended(tc.vdata, r.i32(32));
    const cal = calendar8(uid, base > 0 ? base : -1, utf16(deferred(tc.vdata, r.i32(20))), ext.has(8) ? deferred(tc.vdata, ext.get(8)!) : new Uint8Array(0));
    if (base > 0) cal.resourceUid = rscCal.get(uid) ?? -1;
    calendars.push(cal);
  }

  const title = utf16(props.get(37748744) ?? new Uint8Array(0)) || 'Project';
  const first = list.reduce((m, t) => (t.start && t.start.getTime() < m ? t.start.getTime() : m), Infinity);
  const stamp = props.get(37748738);
  const start = (stamp && reader(stamp).date(0)) || new Date(Number.isFinite(first) ? first : Date.now());
  const tasks = list.map(({ id: _id, milestone: _m, ...t }) => t);
  const digits = props.get(37748754), currency = { symbol: utf16(props.get(37748752) ?? new Uint8Array(0)), digits: digits && digits.length >= 2 ? reader(digits).u16(0) : 2 };
  return { project: { title, start, tasks, resources, assignments, relations, calendars, currency, calendarName: utf16(props.get(37748750) ?? new Uint8Array(0)) }, extras };
}
