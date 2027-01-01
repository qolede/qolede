// =================================================================================================
// 計画のメモ (RTF) を素の文字にする所と、カレンダーの形・.mpp のカレンダーの中身の解き方。
// .mpp の並びは非公開で、読み方は MPXJ (LGPL-2.1 以降) を参考にした。XML (MSPDI) のカレンダーは model.ts で読む。
// =================================================================================================
import { MPP_MEMO_CHARS } from '../../common/limits';

export type Times = [number, number][];   // 稼働の時間帯 (0 時からの分の始めと終わり)。空なら休み
export type Week = (Times | null)[];      // 日曜から 7 日分。null は元のカレンダー・既定に従う
export interface PException {   // 例外の日
  name: string; from: Date; to: Date; times: Times;
  /* 繰り返し (無ければ from〜to の毎日)。kind: 2 毎年 (日付)・3 毎年 (曜日)・4 毎月 (日)・5 毎月 (曜日)・6 毎週・7 毎日 (間隔) */
  kind: number; a: number; b: number; c: number;
}
export interface PCalendar {
  uid: number; base: number; resourceUid: number; name: string; week: Week; exceptions: PException[];
  weeks: { name: string; from: Date; to: Date; week: Week }[];
}

/* 作業時間 (時間) と費用。0 は持たない */
export interface Amounts { work?: number; actualWork?: number; baselineWork?: number; cost?: number; actualCost?: number; baselineCost?: number; }
/* ファイルの内部の値 (作業時間は 1/1000 分、費用は 1/100) を、時間・金額に。小さい端数と無い値は持たない */
export const hours = (v: number) => (Math.abs(v) >= 1000 ? v / 60000 : undefined);
export const money = (v: number) => (Math.abs(v) >= 0.1 ? v / 100 : undefined);
export function toAmounts(v: number[]): Amounts {
  const out: Amounts = {};
  (['work', 'actualWork', 'baselineWork', 'cost', 'actualCost', 'baselineCost'] as const).forEach((k, i) => { const x = (i < 3 ? hours : money)(v[i]); if (x !== undefined) out[k] = x; });
  return out;
}

const DAY = 86400000, EPOCH = Date.UTC(1983, 11, 31);

/* .mpp のカレンダーの中身。ver は 14・12・9 */
export function mppCalendar(uid: number, base: number, resourceUid: number, name: string, d: Uint8Array, ver: number): PCalendar {
  const cal: PCalendar = { uid, base, resourceUid, name, week: Array<Times | null>(7).fill(null), exceptions: [], weeks: [] };
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const u16 = (o: number) => (o + 2 <= d.length ? v.getUint16(o, true) : 0);
  const i32 = (o: number) => (o + 4 <= d.length ? v.getInt32(o, true) : 0);
  const date = (o: number) => { const n = u16(o); return n === 65535 ? null : new Date(EPOCH + n * DAY); };
  const times = (n: number, starts: number, lens: number) => {
    const t: Times = [];
    for (let i = 0; i < Math.min(n, 5); i++) {
      const s = u16(starts + i * 2) / 10, len = i32(lens + i * 4) / 10;
      if (len >= 0.1 && len <= 1440) t.push([s, s + len]);
    }
    return t;
  };
  const week = (o: number): Week => Array.from({ length: 7 }, (_, i) => {
    const p = o + i * 60;
    return p + 60 > d.length || u16(p) === 1 ? null : times(u16(p + 2), p + 8, p + 20);
  });
  const utf16 = (o: number, n: number) => { let s = ''; for (let i = 0; i + 1 < n && o + i + 1 < d.length; i += 2) { const c = u16(o + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  const head = ver === 9 ? 4 : 0;
  cal.week = week(head);
  const at = head + 420;
  if (d.length <= at) return cal;
  const n = u16(at);
  if (ver === 9) {
    for (let i = 0; i < n && at + (i + 1) * 64 <= d.length; i++) {
      const p = at + i * 64, from = date(p), to = date(p + 2);
      if (from && to) cal.exceptions.push({ name: '', from, to, times: times(u16(p + 6), p + 12, p + 24), kind: 1, a: 0, b: 0, c: 0 });
    }
    return cal;
  }
  let p = at + 4;
  for (let i = 0; i < n && p + 92 <= d.length; i++) {
    const len = i32(p + 88);
    if (len < 0 || len > d.length) break;
    const from = date(p), to = date(p + 2), kind = u16(p + 72);
    if (from && to) {
      const b = (o: number) => d[p + o] ?? 0;
      const [a, bb, c] = kind === 7 ? [u16(p + 76), 0, 0] : kind === 6 ? [b(76), u16(p + 78), 0] : kind === 4 ? [b(76), u16(p + 78), 0]
        : kind === 5 ? [b(76), b(77), u16(p + 78)] : kind === 2 ? [b(76), b(77), 0] : [b(76), b(77), b(78)];
      cal.exceptions.push({ name: utf16(p + 92, len), from, to, times: times(u16(p + 14), p + 20, p + 32), kind: kind === 7 && a <= 1 ? 1 : kind, a, b: bb, c });
    }
    p += 92 + Math.ceil(len / 4) * 4;
  }
  // 勤務週の期間
  p += 4;
  while (d.length - p >= 436) {
    const w = week(p), from = date(p + 420), to = date(p + 422), len = i32(p + 432);
    if (len < 0 || len > d.length) break;
    if (from && to) cal.weeks.push({ name: utf16(p + 436, len), from, to, week: w });
    p += 436 + Math.ceil(len / 4) * 4;
  }
  return cal;
}

/* その日 (UTC の 0 時) に例外が当たるか */
export function exceptionOn(e: PException, t: number): boolean {
  const from = e.from.getTime();
  if (t < from || t > e.to.getTime()) return false;
  if (e.kind <= 1 || e.kind > 7) return true;
  const d = new Date(t), f = e.from;
  const months = (d.getUTCFullYear() - f.getUTCFullYear()) * 12 + d.getUTCMonth() - f.getUTCMonth();
  // nth 番目 (0〜。4 は最後) の曜日 wd か
  const nth = (n: number, wd: number) => d.getUTCDay() === wd && (n >= 4 ? new Date(t + 7 * DAY).getUTCMonth() !== d.getUTCMonth() : Math.floor((d.getUTCDate() - 1) / 7) === n);
  switch (e.kind) {
    case 2: return d.getUTCMonth() === e.a && d.getUTCDate() === e.b;
    case 3: return d.getUTCMonth() === e.a && nth(e.b, e.c - 3);
    case 4: return d.getUTCDate() === e.a && months % Math.max(1, e.b) === 0;
    case 5: return nth(e.a, e.b - 3) && months % Math.max(1, e.c) === 0;
    case 6: {
      const week = Math.floor((t - (from - f.getUTCDay() * DAY)) / (7 * DAY));
      return !!(e.a & (1 << d.getUTCDay())) && week % Math.max(1, e.b) === 0;
    }
    default: return Math.round((t - from) / DAY) % Math.max(1, e.a) === 0;
  }
}

/* その日が休みか (例外 → 勤務週 → 曜日 → 元のカレンダーの順。どこにも指定が無ければ土日) */
export function dayOff(cals: PCalendar[], cal: PCalendar, t: number): boolean {
  const wd = new Date(t).getUTCDay();
  let c: PCalendar | undefined = cal;
  for (let depth = 0; c && depth < 8; depth++) {
    const e = c.exceptions.find(x => exceptionOn(x, t));
    if (e) return !e.times.length;
    const w = c.weeks.find(x => t >= x.from.getTime() && t <= x.to.getTime())?.week[wd] ?? c.week[wd];
    if (w) return !w.length;
    const base: number = c.base, uid: number = c.uid;
    c = base > 0 && base !== uid ? cals.find(x => x.uid === base) : undefined;
  }
  return wd === 0 || wd === 6;
}

/* RTF のメモを素の文字に (段落の改行は残す)。RTF でなければ空 */
export function rtfPlain(b: Uint8Array): string {
  if (b[0] !== 0x7B || String.fromCharCode(...b.subarray(1, 5)) !== '\\rtf') return '';
  const s = new TextDecoder('latin1').decode(b);
  const SKIP = /^(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer|listtable|listoverridetable|generator|themedata|datastore)$/;
  const CHARSET: Record<number, string> = { 128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 204: 'windows-1251', 238: 'windows-1250' };
  let cp = 'windows-1252', font = '', out = '', pending: number[] = [];
  const fonts = new Map<string, string>();
  const stack: { skip: boolean; uc: number; cp: string }[] = [];
  let st = { skip: false, uc: 1, cp };
  let drop = 0;   // \u の後ろの代わりの字を捨てる数
  const flush = () => {
    if (!pending.length) return;
    try { out += new TextDecoder(st.cp).decode(Uint8Array.from(pending)); } catch { for (const c of pending) out += String.fromCharCode(c); }   // 【変更 0.14411】長い並びを引数に展開しない
    pending = [];
  };
  const add = (c: string) => { if (!st.skip) { flush(); out += c; } };
  const re = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n])/g;
  for (let m = re.exec(s); m && out.length < MPP_MEMO_CHARS; m = re.exec(s)) {
    const [, word, arg, hex, sym, brace, ch] = m;
    if (brace === '{') { flush(); stack.push({ ...st }); continue; }
    if (brace === '}') { flush(); st = stack.pop() ?? st; continue; }
    if (hex !== undefined || ch !== undefined) {
      if (drop) { drop--; continue; }
      if (!st.skip) pending.push(hex !== undefined ? parseInt(hex, 16) : ch.charCodeAt(0));
      continue;
    }
    if (sym !== undefined) {
      if (sym === '*') st.skip = true; else if (sym === '~') add(' '); else if ('\\{}'.includes(sym)) add(sym); else if (sym === '\n' || sym === '\r') add('\n');
      continue;
    }
    if (!word) continue;
    const n = arg === undefined ? 0 : +arg;
    if (word === 'ansicpg') { cp = n === 932 ? 'shift_jis' : n === 936 ? 'gbk' : n === 949 ? 'euc-kr' : n === 950 ? 'big5' : 'windows-' + n; st.cp = cp; }
    else if (word === 'fcharset') { fonts.set(font, CHARSET[n] ?? cp); }
    else if (word === 'f') { flush(); font = String(n); if (!st.skip) st.cp = fonts.get(font) ?? cp; }
    else if (SKIP.test(word)) st.skip = true;
    else if (word === 'par' || word === 'line') add('\n');
    else if (word === 'tab') add('\t');
    else if (word === 'uc') st.uc = n;
    else if (word === 'u') { add(String.fromCharCode(n < 0 ? n + 65536 : n)); drop = st.uc; }
  }
  flush();
  return out.replaceAll('\0', '').trim();
}
