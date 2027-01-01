// =================================================================================================
// 【追加 0.3504】MS Project の計画 (model.ts の PDoc) を、Project の「ガントチャート」の画面に似た形で描く。
// 左に作業の表 (ID・作業名・期間・開始・終了・先行・リソース)、右に日付の目盛りと横棒。MPP_GANTT_ROWS 行ずつ 1 ページにする
// (文書と同じ section.ofd-page を縦に並べるので、拡大・縮小・印刷・縮小画像・本文で探す はほかの文書と同じ)。
// 横棒: 普通の作業は青 (進み具合の分は濃く)、サマリーは黒の帯と両端の三角、マイルストーンはひし形。先行の線は同じページの中だけ描く。
// =================================================================================================
import { htmlEl } from '../../common/text/html';
import { MPP_GANTT_PX, MPP_GANTT_ROWS, MPP_LINKS } from '../../common/limits';
import { svgEl } from '../common/prelude';
import { durationText } from './model';
import type { PDoc, PResource, PTask } from './model';
import { dayOff } from './extra';
import type { PCalendar, PException } from './extra';
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9

const DAY = 86400000;
const ROW = 22, HEAD = 40, FONT = '"Yu Gothic UI","Meiryo","MS PGothic",sans-serif';
type Col = { key: string; title: string; w: number; align?: 'end' | 'middle'; get?: (t: PTask) => string };
/* 期限より後に終わる作業 */
const late = (t: PTask) => !!t.deadline && !!t.finish && t.finish.getTime() > t.deadline.getTime();
/* ファイルの表の項目の番号 → この画面の列。1285〜1287 は手入力の表示用の列で、値は 35・36・29 を出す */
const TASK_FIELDS: Record<number, Col> = {
  23: { key: 'idText', title: 'ID', w: 40 }, 205: { key: 'mark', title: '印', w: 28 }, 16: { key: 'wbs', title: 'WBS', w: 60 },
  1280: { key: 'mode', title: 'タスク モード', w: 80, get: t => (t.manual ? '手動' : '自動') }, 14: { key: 'name', title: '作業名', w: 280 },
  29: { key: 'duration', title: '期間', w: 70 }, 1287: { key: 'duration', title: '期間', w: 70 },
  35: { key: 'start', title: '開始日', w: 86 }, 1285: { key: 'start', title: '開始日', w: 86 },
  36: { key: 'finish', title: '終了日', w: 86 }, 1286: { key: 'finish', title: '終了日', w: 86 },
  47: { key: 'preds', title: '先行作業', w: 70 }, 49: { key: 'resources', title: 'リソース名', w: 120 },
  32: { key: 'pct', title: '達成率', w: 60, get: t => t.pct + '%' }, 86: { key: 'uid', title: '一意 ID', w: 60 },
  437: { key: 'deadline', title: '期限', w: 86 }, 25: { key: 'priority', title: '優先度', w: 50 },
  41: { key: 'actualStart', title: '実績開始日', w: 86 }, 42: { key: 'actualFinish', title: '実績終了日', w: 86 },
};
const DATE_KEYS = new Set(['start', 'finish', 'deadline', 'actualStart', 'actualFinish']);
/* ファイルの表の幅 (文字数) を画面の幅に */
const fileWidth = (n: number) => Math.max(28, Math.min(420, Math.round(n * 7)));
const alignOf = (a: number) => (a === 0 ? undefined : a === 1 ? 'middle' as const : 'end' as const);
/* 表の列。ファイルの表があればその並び・幅・見出しにし、表に無くて値のある列は後ろに足す */
function columns(doc: PDoc): Col[] {
  const base = defaultColumns(doc);
  const out: Col[] = [], used = new Set<string>();
  for (const f of doc.tables?.tasks || []) {
    let c: Col | undefined = TASK_FIELDS[f.field];
    if (f.field >= 10000) {
      const code = f.field - 10000;
      c = { key: 'user' + code, title: doc.userNames?.tasks[code] || userName(code), w: 90, get: t => { const u = t.user?.find(x => x[0] === code); return u ? userText(doc, u) : ''; } };
    }
    if (!c || !f.width || used.has(c.key)) continue;
    used.add(c.key);
    out.push({ ...c, title: f.title || c.title, w: fileWidth(f.width), align: alignOf(f.align) });
  }
  if (!out.length) return base;
  for (const c of base) if (!used.has(c.key)) { if (c.key === 'idText') out.unshift(c); else out.push(c); }
  return out;
}
function defaultColumns(doc: PDoc): Col[] {
  const has = (f: (t: PTask) => unknown) => doc.tasks.some(t => f(t) !== undefined && f(t) !== '');
  const opt = (on: boolean, c: Col): Col[] => (on ? [c] : []);
  return [
    { key: 'idText', title: 'ID', w: 40, align: 'end' },
    ...opt(doc.tasks.some(t => t.notes || late(t)), { key: 'mark', title: '印', w: 28 }),
    ...opt(has(t => t.wbs), { key: 'wbs', title: 'WBS', w: 60 }),
    { key: 'name', title: '作業名', w: 280 }, { key: 'duration', title: '期間', w: 70, align: 'end' },
    { key: 'start', title: '開始日', w: 86 }, { key: 'finish', title: '終了日', w: 86 },
    ...opt(has(t => t.deadline), { key: 'deadline', title: '期限', w: 86 }),
    ...opt(has(t => t.constraintText), { key: 'constraintText', title: '制約', w: 180 }),
    ...opt(has(t => t.priority), { key: 'priority', title: '優先度', w: 50, align: 'end' }),
    { key: 'preds', title: '先行作業', w: 70 }, { key: 'resources', title: 'リソース名', w: 120 },
    ...opt(has(t => t.calendar), { key: 'calendar', title: 'カレンダー', w: 100 }),
  ];
}
const p2 = (n: number) => String(n).padStart(2, '0');   // 2 桁の数の字
const ymd = (d: Date | null) => (d ? String(d.getUTCFullYear()).padStart(4, '0') + '/' + p2(d.getUTCMonth() + 1) + '/' + p2(d.getUTCDate()) : '');   // 年/月/日の字 (無ければ空)
const WD = '日月火水木金土';

/* 目盛りの決め方: 全体の日数から 1 日の幅 */
export function ganttScale(doc: PDoc) {
  // 【修正 0.8461】その日の 0 時は DAY の倍数に切り下げて取る。Date.UTC は 0〜99 年を 1900 年代にし、0001 年に始まる計画の目盛りが 1901 年からになった
  const s = doc.start ? Math.floor(doc.start.getTime() / DAY) * DAY : 0;
  const f = doc.finish ? doc.finish.getTime() : s + DAY;
  const days = Math.max(1, Math.ceil((f - s) / DAY) + 2);
  // 【変更 0.8451】幅の下限 0.25 px/日 は、日付の欄が MPP_GANTT_PX を超えない所まで。0.8441 までは 0001 年や 9999 年の日付の入った計画で
  // 欄が 90 万 px になり、月ごとの目盛り (12 万本) をページごとに描いて 17 秒止まった
  const perDay = Math.min(28, Math.max(900 / days, Math.min(0.25, MPP_GANTT_PX / days)));
  return { t0: s - DAY, days: days + 1, perDay, width: Math.ceil((days + 1) * perDay) };
}

// SVG に文字を 1 つ置く (大きさ・揃え・太字・色・切り抜きの指定つき)
function text(svg: Element, x: number, y: number, s: string, o: { size?: number; anchor?: string; bold?: boolean; fill?: string; clip?: string; strike?: boolean } = {}) {
  const t = svgEl('text', { x: x.toFixed(1), y: y.toFixed(1), 'font-size': String(o.size || 11), 'text-anchor': o.anchor || 'start', fill: o.fill || '#000', 'font-family': FONT });
  if (o.bold) t.setAttribute('font-weight', 'bold');
  if (o.clip) t.setAttribute('clip-path', 'url(#' + o.clip + ')');
  if (o.strike) t.setAttribute('text-decoration', 'line-through');
  t.textContent = s;
  svg.appendChild(t);
}

/* 列の左端 cx から、揃えに応じた字の位置 */
const colX = (c: Col, cx: number) => (c.align === 'end' ? cx + c.w - 4 : c.align === 'middle' ? cx + c.w / 2 : cx + 4);

/* 1 ページの SVG */
function pageSvg(doc: PDoc, from: number, to: number, sc: ReturnType<typeof ganttScale>, pageNo: number) {
  const n = to - from;
  const COLS = columns(doc);
  const TABLE_W = COLS.reduce((a, c) => a + c.w, 0);
  const cals = doc.calendars || [];
  const projectCal = cals.find(c => c.uid === doc.calendar);
  const W = TABLE_W + sc.width + 1, H = HEAD + n * ROW + 1;
  const svg = svgEl('svg', { width: String(W), height: String(H), viewBox: '0 0 ' + W + ' ' + H });
  const defs = svgEl('defs', {});
  let cx = 0;
  COLS.forEach((c, i) => {
    const cp = svgEl('clipPath', { id: 'mpp' + pageNo + 'c' + i });
    cp.appendChild(svgEl('rect', { x: String(cx + 2), y: '0', width: String(c.w - 4), height: String(H) }));
    defs.appendChild(cp);
    cx += c.w;
  });
  const ar = svgEl('marker', { id: 'mpp' + pageNo + 'a', viewBox: '0 0 6 6', refX: '6', refY: '3', markerWidth: '6', markerHeight: '6', orient: 'auto' });
  ar.appendChild(svgEl('path', { d: 'M0 0L6 3L0 6Z', fill: '#4060A0' }));
  defs.appendChild(ar);
  svg.appendChild(defs);
  svg.appendChild(svgEl('rect', { x: '0', y: '0', width: String(W), height: String(H), fill: '#FFF' }));
  // 見出し
  svg.appendChild(svgEl('rect', { x: '0', y: '0', width: String(W), height: String(HEAD), fill: '#F2F2F2' }));
  cx = 0;
  COLS.forEach(c => {
    const cp = 'mpp' + pageNo + 'c' + COLS.indexOf(c);
    text(svg, colX(c, cx), HEAD - 8, c.title, { anchor: c.align || 'start', bold: true, clip: cp });
    svg.appendChild(svgEl('line', { x1: String(cx + c.w + 0.5), y1: '0', x2: String(cx + c.w + 0.5), y2: String(H), stroke: '#C8C8C8' }));
    cx += c.w;
  });
  // 日付の目盛り (上の段: 年月、下の段: 日 / 週 / 月)
  const gx = TABLE_W + 1;
  const xOf = (t: number) => gx + (t - sc.t0) / DAY * sc.perDay;   // 日時を工程表の横の位置に
  const end = sc.t0 + sc.days * DAY;
  const top = new Date(sc.t0);
  // 【変更 0.8451】上の段の区切りは、40 px 以上空くよう kMon か月ごと (1 か月が狭ければ四半期・半年・年・10 年…)。0.8441 までは期間によらず毎月
  const kMon = [1, 3, 6, 12, 24, 60, 120, 240, 600, 1200, 2400, 6000, 12000].find(k => k * 30.44 * sc.perDay >= 40) ?? 12000;
  const mAt = (ym: number) => { const d = new Date(0); d.setUTCFullYear(Math.floor(ym / 12), ym % 12, 1); return d.getTime(); };   // 0〜99 年も (Date.UTC は 1900 年代にする)
  for (let ym = Math.floor((top.getUTCFullYear() * 12 + top.getUTCMonth()) / kMon) * kMon; mAt(ym) < end; ym += kMon) {
    const m = mAt(ym), next = mAt(ym + kMon), d = new Date(m);
    const x = Math.max(gx, xOf(m));
    svg.appendChild(svgEl('line', { x1: x.toFixed(1), y1: '0', x2: x.toFixed(1), y2: String(HEAD / 2), stroke: '#B0B0B0' }));
    if (xOf(next) - x > 40) text(svg, x + 3, 14, d.getUTCFullYear() + '年' + (kMon < 12 ? (d.getUTCMonth() + 1) + '月' : ''), { size: 10 });
  }
  svg.appendChild(svgEl('line', { x1: String(gx), y1: String(HEAD / 2 + 0.5), x2: String(W), y2: String(HEAD / 2 + 0.5), stroke: '#C8C8C8' }));
  const step = sc.perDay >= 14 ? 1 : sc.perDay >= 3 ? 7 : 0;
  if (step) {
    for (let t = sc.t0; t < end; t += DAY) {
      const d = new Date(t);
      if (step === 7 && d.getUTCDay() !== 1) continue;
      const x = xOf(t);
      // 土日を薄く塗る (1 日ずつのとき)
      // プロジェクトのカレンダーがあれば、その休みの日
      if (step === 1 && (projectCal ? dayOff(cals, projectCal, t) : d.getUTCDay() === 0 || d.getUTCDay() === 6)) svg.appendChild(svgEl('rect', { x: x.toFixed(1), y: String(HEAD), width: sc.perDay.toFixed(1), height: String(n * ROW), fill: '#F4F4F4' }));
      svg.appendChild(svgEl('line', { x1: x.toFixed(1), y1: String(HEAD / 2), x2: x.toFixed(1), y2: String(HEAD), stroke: '#D0D0D0' }));
      text(svg, x + 2, HEAD - 8, step === 1 ? d.getUTCDate() + WD[d.getUTCDay()] : (d.getUTCMonth() + 1) + '/' + d.getUTCDate(), { size: 9 });
    }
  } else if (30.44 * sc.perDay >= 6) {   // 【変更 0.8451】下の段の月の区切りは、1 か月が 6 px 以上のときだけ (狭ければ上の段の区切りだけ)
    for (let ym = top.getUTCFullYear() * 12 + top.getUTCMonth(); mAt(ym) < end; ym++) {   // 【変更 0.8461】0〜99 年も (mAt)
      const m = mAt(ym), d = new Date(m);
      const x = xOf(m);
      if (x >= gx) { svg.appendChild(svgEl('line', { x1: x.toFixed(1), y1: String(HEAD / 2), x2: x.toFixed(1), y2: String(HEAD), stroke: '#D0D0D0' })); if (sc.perDay * 28 > 18) text(svg, x + 2, HEAD - 8, String(d.getUTCMonth() + 1), { size: 9 }); }
    }
  }
  svg.appendChild(svgEl('line', { x1: '0', y1: String(HEAD + 0.5), x2: String(W), y2: String(HEAD + 0.5), stroke: '#A0A0A0' }));
  // 行
  for (let i = from; i < to; i++) {
    const t = doc.tasks[i], y = HEAD + (i - from) * ROW, base = y + ROW - 7;
    svg.appendChild(svgEl('line', { x1: '0', y1: String(y + ROW + 0.5), x2: String(W), y2: String(y + ROW + 0.5), stroke: '#EBEBEB' }));
    cx = 0;
    COLS.forEach((c, ci) => {
      let v = '';
      if (c.key === 'idText') v = String(t.id);
      else if (c.key === 'mark') {   // メモの印 (乗せると本文) と、期限より後に終わる印
        if (t.notes) { text(svg, cx + 4, base, '✎', { fill: '#2E75B6' }); (svg.lastChild as Element).appendChild(svgEl('title', {})).textContent = t.notes; }
        if (late(t)) text(svg, cx + 17, base, '!', { bold: true, fill: '#C00000' });
      } else if (c.get) v = c.get(t);
      else if (DATE_KEYS.has(c.key)) v = ymd((t[c.key as keyof PTask] as Date | null | undefined) ?? null);
      else v = String(t[c.key as keyof PTask] ?? '');
      const indent = c.key === 'name' ? Math.min(10, t.level - 1) * 14 : 0;
      if (v) text(svg, colX(c, cx) + indent, base, v, { anchor: c.align || 'start', bold: c.key === 'name' && t.summary, clip: 'mpp' + pageNo + 'c' + ci, ...(t.inactive ? { fill: '#808080', strike: true } : {}) });
      cx += c.w;
    });
    if (t.deadline) {   // 期限の日の、下向きの白抜きの矢印
      const x = xOf(t.deadline.getTime());
      if (x >= gx && x <= W) svg.appendChild(svgEl('path', { d: 'M' + x.toFixed(1) + ' ' + (y + 5) + 'v11M' + (x - 4).toFixed(1) + ' ' + (y + 11) + 'l4 5l4 -5', fill: 'none', stroke: '#2E7D32', 'stroke-width': '1.5' }));
    }
    if (t.baselineStart && t.baselineFinish) {   // 基準計画の細い灰色の棒
      const a = xOf(t.baselineStart.getTime());
      svg.appendChild(svgEl('rect', { x: a.toFixed(1), y: String(y + ROW - 4), width: Math.max(2, xOf(t.baselineFinish.getTime()) - a).toFixed(1), height: '3', fill: '#A6A6A6' }));
    }
    if (!t.start || !t.finish) continue;
    const x1 = xOf(t.start.getTime()), x2 = Math.max(x1, xOf(t.finish.getTime()));
    const cy = y + ROW / 2;
    if (t.inactive && !t.milestone) {   // 非アクティブの作業は白抜きの棒
      svg.appendChild(svgEl('rect', { x: x1.toFixed(1), y: String(cy - 5), width: Math.max(2, x2 - x1).toFixed(1), height: '10', fill: '#FFF', stroke: '#808080', 'stroke-width': '1' }));
    } else if (t.milestone) {
      svg.appendChild(svgEl('path', { d: 'M' + x1.toFixed(1) + ' ' + (cy - 6) + 'l6 6l-6 6l-6 -6Z', ...(t.inactive ? { fill: '#FFF', stroke: '#808080' } : { fill: '#222' }) }));
      text(svg, x1 + 9, cy + 4, (t.start.getUTCMonth() + 1) + '/' + t.start.getUTCDate(), { size: 9 });
    } else if (t.summary) {
      svg.appendChild(svgEl('rect', { x: x1.toFixed(1), y: String(cy - 4), width: Math.max(1, x2 - x1).toFixed(1), height: '5', fill: '#222' }));
      svg.appendChild(svgEl('path', { d: 'M' + x1.toFixed(1) + ' ' + (cy - 4) + 'l0 10l5 -5Z M' + x2.toFixed(1) + ' ' + (cy - 4) + 'l0 10l-5 -5Z', fill: '#222' }));
    } else {
      const w = Math.max(2, x2 - x1);
      svg.appendChild(svgEl('rect', { x: x1.toFixed(1), y: String(cy - 5), width: w.toFixed(1), height: '10', fill: t.manual ? '#9EC3E6' : '#5B9BD5', stroke: '#2E75B6', 'stroke-width': '0.5' }));
      if (t.pct > 0) svg.appendChild(svgEl('rect', { x: x1.toFixed(1), y: String(cy - 2), width: (w * Math.min(100, t.pct) / 100).toFixed(1), height: '4', fill: '#1F3864' }));
      if (t.resources && sc.width - (x2 - gx) > 60) text(svg, x2 + 4, cy + 4, t.resources, { size: 9, fill: '#333' });
    }
  }
  // 先行の線 (同じページの中だけ)
  let nl = 0;
  for (const l of doc.links) {
    if (l.from < from || l.from >= to || l.to < from || l.to >= to) continue;
    if (++nl > MPP_LINKS) break;
    const a = doc.tasks[l.from], b = doc.tasks[l.to];
    if (!a.start || !a.finish || !b.start || !b.finish) continue;
    const ya = HEAD + (l.from - from) * ROW + ROW / 2, yb = HEAD + (l.to - from) * ROW + ROW / 2;
    const xa = xOf((l.type === 'SS' || l.type === 'SF' ? a.start : a.finish).getTime());
    const xbS = l.type === 'FF' || l.type === 'SF';
    const xb = xOf((xbS ? b.finish : b.start).getTime());
    const dir = yb > ya ? 1 : -1;
    const d = l.type === 'FS'
      ? 'M' + xa.toFixed(1) + ' ' + ya + 'H' + (Math.max(xa + 5, xb)).toFixed(1) + 'V' + (yb - dir * 6)
      : 'M' + xa.toFixed(1) + ' ' + ya + 'H' + ((xbS ? Math.max(xa, xb) + 8 : Math.min(xa, xb) - 8)).toFixed(1) + 'V' + yb + 'H' + (xb + (xbS ? 1 : -1)).toFixed(1);
    svg.appendChild(svgEl('path', { d, fill: 'none', stroke: '#4060A0', 'stroke-width': '0.8', 'marker-end': 'url(#mpp' + pageNo + 'a)' }));
  }
  return { svg, W, H };
}

const hm = (m: number) => Math.floor(m / 60) + ':' + p2(Math.round(m % 60));
const timesText = (t: [number, number][] | null) => (t === null ? '既定' : t.length ? t.map(([a, b]) => hm(a) + '〜' + hm(b)).join('、') : '休み');
function repeatText(e: PException) {
  const wd = (n: number) => WD[n] ?? '?', nth = (n: number) => (n >= 4 ? '最後の' : '第 ' + (n + 1) + ' ');
  switch (e.kind) {
    case 2: return '毎年 ' + (e.a + 1) + ' 月 ' + e.b + ' 日';
    case 3: return '毎年 ' + (e.a + 1) + ' 月の' + nth(e.b) + wd(e.c - 3) + '曜日';
    case 4: return (e.b > 1 ? e.b + ' か月ごと ' : '毎月 ') + e.a + ' 日';
    case 5: return (e.c > 1 ? e.c + ' か月ごと ' : '毎月') + nth(e.a) + wd(e.b - 3) + '曜日';
    case 6: return (e.b > 1 ? e.b + ' 週ごと ' : '毎週 ') + [...WD].filter((_, i) => e.a & (1 << i)).join('・');
    case 7: return e.a + ' 日ごと';
    default: return '';
  }
}
/* カレンダーのページの表。名前も中身も無いカレンダー (リソースの持つだけのもの) は出さない */
function calendarTables(cals: PCalendar[], project: number | undefined) {
  const own = (c: PCalendar) => c.week.some(d => d !== null) || c.exceptions.length || c.weeks.length;
  return cals.filter(c => c.name || own(c)).slice(0, 200).map(c => {
    const base = cals.find(x => x.uid === c.base && x !== c)?.name;
    const rows = [...WD].map((w, i) => [w + '曜日', timesText(c.week[i]), '']);
    for (const e of c.exceptions) rows.push(['例外' + (e.name ? ' ' + e.name : ''), timesText(e.times), ymd(e.from) + (e.to.getTime() !== e.from.getTime() ? ' 〜 ' + ymd(e.to) : '') + (repeatText(e) ? ' (' + repeatText(e) + ')' : '')]);
    for (const w of c.weeks) rows.push(['勤務週' + (w.name ? ' ' + w.name : ''), [...WD].map((d, i) => d + ' ' + timesText(w.week[i])).join('\n'), ymd(w.from) + ' 〜 ' + ymd(w.to)]);
    return { caption: (c.name || '(名前なし)') + (c.uid === project ? ' (プロジェクトのカレンダー)' : '') + (base ? '　元: ' + base : ''), head: ['曜日・例外', '稼働時間', '期間'], rows };
  });
}

const round = (n: number) => (Math.round(n * 100) / 100).toLocaleString('ja-JP');
/* 費用の字 (通貨の記号はファイルの値。無ければ数だけ) */
const moneyText = (doc: PDoc) => (v: number) => {
  const d = Math.max(0, Math.min(4, doc.currency?.digits ?? 2));
  return (v < 0 ? '-' : '') + (doc.currency?.symbol ?? '') + Math.abs(v).toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d });
};
type Field<T> = [string, (x: T) => string];
/* 値のある列だけの表 */
function sparse<T>(rows: T[], head: Field<T>[], fields: Field<T>[]) {
  const used = fields.filter(([, f]) => rows.some(r => f(r) !== ''));
  if (!used.length) return null;
  const all = [...head, ...used];
  return { head: all.map(([h]) => h), rows: rows.map(r => all.map(([, f]) => f(r))) };
}
function amountFields<T extends PResource | PTask>(doc: PDoc): Field<T>[] {
  const m = moneyText(doc), h = (v?: number) => (v ? round(v) + ' 時間' : ''), c = (v?: number) => (v ? m(v) : '');
  return [['作業時間', x => h(x.work)], ['実績作業時間', x => h(x.actualWork)], ['基準作業時間', x => h(x.baselineWork)], ['費用', x => c(x.cost)], ['実績費用', x => c(x.actualCost)], ['基準費用', x => c(x.baselineCost)]];
}
/* 作業の実績と費用の表 (値のある作業だけ) */
function progressTable(doc: PDoc) {
  const m = moneyText(doc);
  const fields: Field<PTask>[] = [
    ['達成率', t => (t.pct ? t.pct + '%' : '')], ['作業時間達成率', t => (t.pctWork ? t.pctWork + '%' : '')],
    ['実績開始日', t => ymd(t.actualStart ?? null)], ['実績終了日', t => ymd(t.actualFinish ?? null)],
    ['基準期間', t => (t.baselineDuration ? round(t.baselineDuration) + ' 日' : '')],
    ...amountFields<PTask>(doc), ['固定費用', t => (t.fixedCost ? m(t.fixedCost) : '')],
  ];
  // 達成率は、ほかの値があるときに添える (それだけならガントの横棒で分かる)
  const rows = doc.tasks.filter(t => fields.slice(1).some(([, f]) => f(t) !== ''));
  return rows.length ? sparse(rows, [['ID', t => String(t.id)], ['作業名', t => t.name]], fields) : null;
}

const USER_KINDS = ['Text', 'Number', 'Cost', 'Date', 'Start', 'Finish', 'Duration', 'Flag', 'Outline Code'];
const userName = (code: number) => USER_KINDS[Math.floor(code / 100)] + (code % 100);
/* ユーザー設定の列の値の字 */
function userText(doc: PDoc, [code, x]: NonNullable<PTask['user']>[number]) {
  const kind = Math.floor(code / 100);
  if (kind === 7) return 'はい';
  if (x instanceof Date) return ymd(x);
  if (Array.isArray(x)) return durationText(x[0], x[1], false);
  return typeof x === 'string' ? x : kind === 2 ? moneyText(doc)(x) : round(x);
}
/* ユーザー設定の列の表 (値が 1 つでもある列だけ。見出しは別名、無ければ Text1 など) */
function userTable<T extends PResource | PTask>(doc: PDoc, items: T[], names: Record<number, string>, head: Field<T>[]) {
  const rows = items.filter(x => x.user?.length);
  const codes = [...new Set(rows.flatMap(x => x.user!.map(u => u[0])))].sort((a, b) => a - b);
  if (!codes.length) return null;
  const byRow = new Map(rows.map(x => [x, new Map(x.user!.map(u => [u[0], userText(doc, u)]))]));
  const cols: Field<T>[] = codes.map(c => [names[c] || userName(c), x => byRow.get(x)!.get(c) || '']);
  return sparse(rows, head, cols);
}

/* 計画を描く (ガントチャートのページ、リソースがあればその表) */
export async function renderProject(doc: PDoc, host: HTMLElement, notes: string[], stale?: () => boolean) {
  const out: { el: HTMLElement }[] = [];
  for (const n of [...doc.notes, ...notes]) host.appendChild(htmlEl('div', 'oc-note', n));
  const sc = ganttScale(doc);
  const pages = Math.max(1, Math.ceil(doc.tasks.length / MPP_GANTT_ROWS));
  for (let p = 0; p < pages; p++) {
    if (stale && stale()) break;
    const pg = htmlEl('section', 'ofd-page');
    const from = p * MPP_GANTT_ROWS, to = Math.min(doc.tasks.length, from + MPP_GANTT_ROWS);
    const { svg, W, H } = pageSvg(doc, from, to, sc, p);
    const headH = p === 0 ? 34 : 0;
    pg.style.cssText = 'position:relative;overflow:hidden;padding:16px;box-sizing:content-box;background:#FFFFFF;width:' + W + 'px;min-height:' + (H + headH) + 'px';
    pg.setAttribute('aria-label', 'ガントチャート ' + (p + 1) + ' / ' + pages);
    if (p === 0) {
      const h = htmlEl('div', '', (doc.title ? doc.title + '　' : '') + (doc.start ? ymd(doc.start) + ' 〜 ' + ymd(doc.finish) : '') + '　作業 ' + doc.tasks.length.toLocaleString('ja-JP') + ' 件');
      h.style.cssText = 'font:bold 15px ' + FONT + ';margin:0 0 12px';
      pg.appendChild(h);
    }
    svg.style.display = 'block';
    pg.appendChild(svg);
    if (!doc.tasks.length) pg.appendChild(htmlEl('div', 'oc-note', '作業がありません。'));
    host.appendChild(pg);
    out.push({ el: pg });
    if (out.length % 4 === 0) await yieldToMain();
  }
  // 表だけのページ (見出しと表の並び)
  const tablePage = (title: string, tables: { caption?: string; head: string[]; rows: string[][] }[]) => {
    const pg = htmlEl('section', 'ofd-page');
    pg.style.cssText = 'padding:16px;background:#FFFFFF';
    pg.setAttribute('aria-label', title);
    pg.appendChild(htmlEl('div', '', title)).setAttribute('style', 'font:bold 15px ' + FONT + ';margin:0 0 8px');
    for (const t of tables) {
      if (t.caption) pg.appendChild(htmlEl('div', '', t.caption)).setAttribute('style', 'font:bold 12px ' + FONT + ';margin:12px 0 4px');
      const tb = htmlEl('table', '');
      tb.style.cssText = 'border-collapse:collapse;font:12px ' + FONT;
      const tr0 = tb.appendChild(htmlEl('tr', ''));
      for (const h of t.head) { const th = tr0.appendChild(htmlEl('th', '', h)); th.style.cssText = 'border:1px solid #C8C8C8;background:#F2F2F2;padding:2px 8px'; }
      for (const r of t.rows) {
        const tr = tb.appendChild(htmlEl('tr', ''));
        for (const v of r) { const td = tr.appendChild(htmlEl('td', '', v)); td.style.cssText = 'border:1px solid #DDD;padding:2px 8px;white-space:pre-wrap;vertical-align:top;max-width:640px'; }
      }
      pg.appendChild(tb);
    }
    host.appendChild(pg);
    out.push({ el: pg });
  };
  if (doc.resources.length && !(stale && stale())) {
    const head: Field<PResource>[] = [['ID', r => String(r.id)], ['リソース名', r => r.name], ['略称', r => r.initials], ['最大単位', r => (r.maxUnits === null ? '' : Math.round(r.maxUnits * 100) + '%')]];
    // ファイルのリソースの表があれば、その並びと見出しに (ここに無い列は後ろに)
    const ids: Record<number, number> = { 0: 0, 1: 1, 2: 2, 4: 3 }, used = new Set<number>(), ordered: Field<PResource>[] = [];
    for (const f of doc.tables?.resources || []) {
      const i = ids[f.field];
      if (i === undefined || !f.width || used.has(i)) continue;
      used.add(i);
      ordered.push([f.title || head[i][0], head[i][1]]);
    }
    head.forEach((h, i) => { if (!used.has(i)) ordered.push(h); });
    tablePage('リソース', [sparse(doc.resources, ordered, amountFields<PResource>(doc)) ?? { head: ordered.map(([h]) => h), rows: doc.resources.map(r => ordered.map(([, f]) => f(r))) }]);
  }
  const progress = progressTable(doc);
  if (progress && !(stale && stale())) tablePage('実績と費用', [progress]);
  const userTasks = userTable(doc, doc.tasks, doc.userNames?.tasks || {}, [['ID', t => String(t.id)], ['作業名', t => t.name]]);
  const userRsc = userTable(doc, doc.resources, doc.userNames?.resources || {}, [['ID', r => String(r.id)], ['リソース名', r => r.name]]);
  const userTables = [...(userTasks ? [{ caption: '作業', ...userTasks }] : []), ...(userRsc ? [{ caption: 'リソース', ...userRsc }] : [])];
  if (userTables.length && !(stale && stale())) tablePage('ユーザー設定の列', userTables);
  const memos = [
    ...doc.tasks.filter(t => t.notes).map(t => [String(t.id), t.name, t.notes!]),
    ...doc.resources.filter(r => r.notes).map(r => [String(r.id), 'リソース: ' + r.name, r.notes!]),
    ...(doc.assignmentNotes || []).map(a => [String(a.id), '割り当て: ' + a.name, a.text]),
  ];
  if (memos.length && !(stale && stale())) tablePage('メモ', [{ head: ['ID', '名前', '本文'], rows: memos }]);
  if (doc.calendars && !(stale && stale())) {
    const tables = calendarTables(doc.calendars, doc.calendar);
    if (tables.length) tablePage('カレンダー', tables);
  }
  return out;
}
