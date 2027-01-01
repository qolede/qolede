// =================================================================================================
// 【追加 0.3504】MS Project の計画を、表とガントチャートに出すための形 (PDoc) にする。
// ・.mpp (Project 2000 以降) は mpp-read.ts (読むのは rust/kernels/src/office/mpp.rs。【変更 0.9825】0.9824 までは mppwriter (MIT) の readProject と extras.ts。【変更 0.12321】2000〜2007 も読む)。
// ・Project の XML (MSPDI、Microsoft が書式を公開: https://learn.microsoft.com/office-project/xml-data-interchange/) は自前で読む。
// 日時は、ファイルの中の「時計の時刻」(時差なし) を UTC の Date に入れて扱う (mppwriter と同じ)。
// =================================================================================================
import { MPP_TASKS } from '../../common/limits';
import type { PCalendar, PException, Times, Week } from './extra';

/* 【追加 0.9825】.mpp から読んだ計画 (mppwriter の Project のうち、ここで使う値。形は同じ) */
import type { Amounts } from './extra';
export interface MppProject {
  title: string; start: Date;
  tasks: (PMore & PProgress & { uid: number; name: string; start: Date | null; finish: Date | null; durationDays: number; outlineLevel: number; parentUid: number; durationUnits: string; estimated: boolean; percentComplete: number; manual: boolean })[];
  resources: (Amounts & { uid: number; name: string; initials: string; maxUnits: number; notes?: string; user?: UserValue[] })[];
  userNames?: UserNames;
  tables?: TableColumns;
  currency?: PCurrency;
  assignments: { taskUid: number; resourceUid: number; units: number; notes?: string }[];
  calendars?: PCalendar[]; calendarName?: string;
  relations: { predUid: number; succUid: number; type: 'FF' | 'FS' | 'SF' | 'SS'; lagDays: number }[];
}
/* 作業の追加の項目 (無いものは省く)。constraint は 0 できるだけ早く〜7 (Project の番号) */
export interface PMore {
  wbs?: string; notes?: string; priority?: number; constraint?: number; constraintDate?: Date | null; deadline?: Date | null;
  calendarUid?: number; baselineStart?: Date | null; baselineFinish?: Date | null;
  inactive?: boolean; user?: UserValue[];
}
/* ユーザー設定の列の値。番号は 種類 (0 Text〜7 Flag) × 100 + 何番目。Duration は [日数, 単位] */
export type UserValue = [number, string | number | Date | [number, string]];
export interface UserNames { tasks: Record<number, string>; resources: Record<number, string>; }
/* ファイルの表の列 1 つ。field は項目の番号 (ユーザー設定の列は 10000 + 番号)、width は文字数、align は 0 左・1 中央・ほか右、title は空なら既定の名前 */
export interface TableColumn { field: number; width: number; align: number; title: string; }
export interface TableColumns { tasks: TableColumn[]; resources: TableColumn[]; }
/* 作業の実績と費用 (無いものは省く)。baselineDuration は日数 */
export interface PProgress extends Amounts { actualStart?: Date | null; actualFinish?: Date | null; pctWork?: number; baselineDuration?: number; fixedCost?: number; }
export interface PCurrency { symbol: string; digits: number; }
/* 作業の行の番号 (ID)・マイルストーン・サマリーの印 (【変更 0.9825】extras.ts から移した) */
export interface TaskExtra { id: number; milestone: boolean; summary: boolean; }

export interface PTask extends PMore, PProgress {   // 作業 1 つ
  calendar?: string; constraintText?: string;
  id: number; uid: number; name: string; level: number; summary: boolean; milestone: boolean;
  start: Date | null; finish: Date | null; duration: string; pct: number; preds: string; resources: string; manual: boolean;
}
export interface PLink { from: number; to: number; type: 'FS' | 'SS' | 'FF' | 'SF'; }   // 作業のつながり 1 つ
type PLinkLag = PLink & { lag?: number; lagUnit?: string };   // lag は日数 (lagUnit があればその単位の数)
export interface PResource extends Amounts { id: number; name: string; initials: string; maxUnits: number | null; notes?: string; user?: UserValue[]; }   // 資源 1 つ
export interface PDoc { title: string; start: Date | null; finish: Date | null; tasks: PTask[]; links: PLink[]; resources: PResource[]; notes: string[];
  calendars?: PCalendar[]; calendar?: number;   // calendar はプロジェクトのカレンダーの UID
  currency?: PCurrency;
  userNames?: UserNames;   // ユーザー設定の列の別名
  tables?: TableColumns;   // ファイルの表 (Entry) の列
  assignmentNotes?: { id: number; name: string; text: string }[];
}   // 工程表の全体

const UNIT_JA: Record<string, [number, string]> = {
  m: [1 / 480, '分'], h: [1 / 8, '時間'], d: [1, '日'], w: [5, '週'], mo: [20, 'か月'],
  em: [1 / 1440, '経過分'], eh: [1 / 24, '経過時間'], ed: [1, '経過日'], ew: [7, '経過週'], emo: [30, '経過月'],
};
/* 期間 (日数) を、入力の単位で「5 日」「2 週」の形に */
export function durationText(days: number, unit: string | undefined, estimated: boolean) {
  const [k, name] = UNIT_JA[unit || 'd'] || UNIT_JA.d;
  const v = Math.round(days / k * 100) / 100;
  return v + ' ' + name + (estimated ? '?' : '');
}
// ずらしを「+2日」「+1経過日」「+50%」のような字に (0 なら空)。unit が無ければ lag は日数、あれば unit の数そのもの
function lagText(lag: number, unit?: string) {
  if (!lag) return '';
  const name = unit === '%' ? '%' : (UNIT_JA[unit || 'd'] || UNIT_JA.d)[1];
  return (lag > 0 ? '+' : '') + Math.round(lag * 100) / 100 + name;
}

/* 子の数でサマリーを決め、表の順 (ID の順) に並べる */
function finish(tasks: PTask[], links: PLink[], notes: string[], title: string, pStart: Date | null, resources: PResource[]): PDoc {
  tasks.sort((a, b) => a.id - b.id || a.uid - b.uid);
  if (tasks.length > MPP_TASKS) { notes.push('作業が多いため、' + MPP_TASKS.toLocaleString('ja-JP') + ' 件までを表示しています。'); tasks.length = MPP_TASKS; }
  const ix = new Map(tasks.map((t, i) => [t.uid, i] as const));
  const ls = links.filter(l => ix.has(l.from) && ix.has(l.to)).map(l => ({ ...l, from: ix.get(l.from)!, to: ix.get(l.to)! }));
  // 先行の列 (ID + 種類 + ずれ)
  const byTo = new Map<number, string[]>();
  for (const l of links) {
    const ti = ix.get(l.to), fi = ix.get(l.from);
    if (ti === undefined || fi === undefined) continue;
    const s = tasks[fi].id + (l.type !== 'FS' || (l as { lag?: number }).lag ? l.type : '') + lagText((l as PLinkLag).lag || 0, (l as PLinkLag).lagUnit);
    (byTo.get(ti) || byTo.set(ti, []).get(ti)!).push(s);
  }
  byTo.forEach((v, i) => { tasks[i].preds = v.join(','); });
  // 【修正 0.5521】いちばん早い・遅い日時は 1 つずつ比べて取る。0.5511 までは Math.min(...並び) で、作業 5 万件 (MPP_TASKS) では並びが 10 万になり、
  //   呼び出しの深さによっては引数の数の上限 (V8 で 12 万〜15 万、Worker や深い呼び出しではもっと少ない) を超えて RangeError になった
  let t0 = Infinity, t1 = -Infinity;
  for (const t of tasks) for (const d of [t.start, t.finish]) if (d) { const v = d.getTime(); if (v < t0) t0 = v; if (v > t1) t1 = v; }
  return {
    title, tasks, links: ls, resources, notes,
    start: pStart || (t0 !== Infinity ? new Date(t0) : null),
    finish: t1 !== -Infinity ? new Date(t1) : null,
  };
}

const CONSTRAINT = ['', 'できるだけ遅く', '指定日に開始', '指定日に終了', '指定日以後に開始', '指定日以前に開始', '指定日以後に終了', '指定日以前に終了'];
const dayText = (d: Date | null | undefined) => (d ? d.getUTCFullYear() + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0') : '');
/* 追加の項目のうち、値のあるものだけを作業に付ける (無ければ列も印も増やさない) */
function addMore(task: PTask, m: PMore, cals: PCalendar[]) {
  if (m.inactive) task.inactive = true;
  if (m.user) task.user = m.user;
  if (m.wbs) task.wbs = m.wbs;
  if (m.notes) task.notes = m.notes;
  if (m.priority !== undefined && m.priority !== 500 && m.priority <= 1000) task.priority = m.priority;
  if (m.constraint && CONSTRAINT[m.constraint]) task.constraintText = CONSTRAINT[m.constraint] + (m.constraintDate ? ' ' + dayText(m.constraintDate) : '');
  if (m.deadline) task.deadline = m.deadline;
  const cal = m.calendarUid !== undefined && m.calendarUid > 0 ? cals.find(c => c.uid === m.calendarUid) : undefined;
  if (cal) task.calendar = cal.name;
  if (m.baselineStart && m.baselineFinish) { task.baselineStart = m.baselineStart; task.baselineFinish = m.baselineFinish; }
}
const PROGRESS = ['actualStart', 'actualFinish', 'pctWork', 'baselineDuration', 'fixedCost', 'work', 'actualWork', 'baselineWork', 'cost', 'actualCost', 'baselineCost'] as const;
/* 値のある (0 でない) 実績と費用だけを写す */
function addProgress(to: PProgress, from: PProgress) {
  for (const k of PROGRESS) if (from[k]) (to as Record<string, unknown>)[k] = from[k];
}

const AMOUNTS = ['work', 'actualWork', 'baselineWork', 'cost', 'actualCost', 'baselineCost'] as const;
function amountsOf(from: Amounts): Amounts {
  const out: Amounts = {};
  for (const k of AMOUNTS) if (from[k]) out[k] = from[k];
  return out;
}

/* .mpp から読んだ計画から */
export function fromMpp(p: MppProject, extras: Map<number, TaskExtra>): PDoc {
  const notes: string[] = [];
  const parents = new Set(p.tasks.map(t => t.parentUid || 0));
  const resName = new Map((p.resources || []).map(r => [r.uid, r.name] as const));
  const resOf = new Map<number, string[]>();
  for (const a of p.assignments || []) {
    const n = resName.get(a.resourceUid);
    if (n) (resOf.get(a.taskUid) || resOf.set(a.taskUid, []).get(a.taskUid)!).push(n + (a.units !== undefined && a.units !== 1 ? '[' + Math.round(a.units * 100) + '%]' : ''));
  }
  const cals = p.calendars || [];
  // リソースのカレンダーは、保存された名前が古いことがあるのでリソースの名前にする
  for (const c of cals) if (c.resourceUid > 0) c.name = resName.get(c.resourceUid) || c.name;
  const tasks: PTask[] = p.tasks.map((t, i) => {
    const ex = extras.get(t.uid);
    const days = t.durationDays ?? 0;
    const task: PTask = {
      id: ex?.id || i + 1, uid: t.uid, name: t.name || '', level: t.outlineLevel || 1,
      summary: ex ? ex.summary || parents.has(t.uid) : parents.has(t.uid), milestone: ex ? ex.milestone : days === 0,
      start: t.start, finish: t.finish, duration: durationText(days, t.durationUnits, !!t.estimated),
      pct: t.percentComplete || 0, preds: '', resources: (resOf.get(t.uid) || []).join(','), manual: !!t.manual,
    };
    addMore(task, t, cals);
    addProgress(task, t);
    return task;
  });
  const links = (p.relations || []).map(r => ({ from: r.predUid, to: r.succUid, type: r.type || 'FS', lag: r.lagDays || 0 })) as PLink[];
  const resources = (p.resources || []).map((r, i) => ({ id: i + 1, name: r.name, initials: r.initials || '', maxUnits: r.maxUnits ?? null, ...(r.notes ? { notes: r.notes } : {}), ...(r.user ? { user: r.user } : {}), ...amountsOf(r) }));   // 資源の一覧 (番号は並びの順)
  const doc = finish(tasks, links, notes, p.title || '', p.start || null, resources);
  if (p.currency) doc.currency = p.currency;
  if (p.userNames) doc.userNames = p.userNames;
  if (p.tables) doc.tables = p.tables;
  const byUid = new Map(doc.tasks.map(t => [t.uid, t] as const));
  addExtras(doc, cals, cals.find(c => c.resourceUid <= 0 && c.name === p.calendarName)?.uid ?? cals.find(c => c.resourceUid <= 0)?.uid,
    (p.assignments || []).flatMap(a => { const t = byUid.get(a.taskUid), r = resName.get(a.resourceUid); return a.notes && t && r ? [{ id: t.id, name: t.name + ' / ' + r, text: a.notes }] : []; }));
  return doc;
}

/* カレンダーと割り当てのメモを、あるときだけ付ける */
function addExtras(doc: PDoc, cals: PCalendar[], calendar: number | undefined, assignmentNotes: NonNullable<PDoc['assignmentNotes']>) {
  if (cals.length) { doc.calendars = cals; doc.calendar = calendar; }
  if (assignmentNotes.length) doc.assignmentNotes = assignmentNotes;
}

// ---- MSPDI (Project の XML) --------------------------------------------------------------------
const kid = (el: Element, name: string) => { for (const c of el.children) if (c.localName === name) return c; return null; };
const kids = (el: Element | null, name: string) => (el ? [...el.children].filter(c => c.localName === name) : []);   // 直下の子のうち name のもの
const txt = (el: Element, name: string) => kid(el, name)?.textContent?.trim() ?? '';   // 子 name の文字
const int = (el: Element, name: string, d = 0) => { const v = parseInt(txt(el, name), 10); return Number.isFinite(v) ? v : d; };   // 子 name の整数 (読めなければ d)
/* XML の費用は 100 倍の数。作業時間は ISO 8601 の時間 */
const xmlMoney = (el: Element, name: string) => { const v = parseFloat(txt(el, name)); return v ? v / 100 : undefined; };
const xmlHours = (el: Element, name: string) => isoHours(txt(el, name)) || undefined;
function xmlAmounts(el: Element, base: Element | undefined): Amounts {
  return { work: xmlHours(el, 'Work'), actualWork: xmlHours(el, 'ActualWork'), cost: xmlMoney(el, 'Cost'), actualCost: xmlMoney(el, 'ActualCost'),
    baselineWork: base ? xmlHours(base, 'Work') : undefined, baselineCost: base ? xmlMoney(base, 'Cost') : undefined };
}
/* 2026-12-12T08:00:00 (時差なし) → UTC の Date に同じ時刻 */
function xmlDate(s: string): Date | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/.exec(s);
  if (!m) return null;
  // 【修正 0.8451】0〜99 年は setUTCFullYear で入れる (Date.UTC は 1900〜1999 年にし、0001-01-01 が 1901/01/01 と出た)
  const d = new Date(Date.UTC(2000, +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
  d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
  return d;
}
/* PT8H0M0S → 時間 */
function isoHours(s: string): number {
  const m = /^-?P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s);
  if (!m) return 0;
  // i 番目の数 (無ければ 0)
  const n = (i: number) => (m[i] ? parseFloat(m[i]) : 0);
  return (n(1) * 365 + n(2) * 30 + n(3)) * 24 + n(4) + n(5) / 60 + n(6) / 3600;
}
const DUR_FMT: Record<number, string> = { 3: 'm', 4: 'em', 5: 'h', 6: 'eh', 7: 'd', 8: 'ed', 9: 'w', 10: 'ew', 11: 'mo', 12: 'emo' };
/* 経過の単位の 1 は何分か (暦の時間。1 日 = 1440 分、1 か月 = 30 日) */
const ELAPSED_MIN: Record<string, number> = { em: 1, eh: 60, ed: 1440, ew: 10080, emo: 43200 };
const LINK_T: Record<number, PLink['type']> = { 0: 'FF', 1: 'FS', 2: 'SF', 3: 'SS' };

/* 08:00:00 → 0 時からの分 */
const clock = (s: string) => { const m = /^(\d\d):(\d\d)/.exec(s); return m ? +m[1] * 60 + +m[2] : 0; };
const xmlTimes = (el: Element): Times => (txt(el, 'DayWorking') === '1' ? kids(kid(el, 'WorkingTimes'), 'WorkingTime').map(w => {
  const a = clock(txt(w, 'FromTime')), b = clock(txt(w, 'ToTime'));
  return [a, b <= a ? 1440 : b] as [number, number];
}) : []);
const day0 = (s: string) => { const d = xmlDate(s); return d ? new Date(Math.floor(d.getTime() / 86400000) * 86400000) : null; };
// 曜日ごとの指定 (DayType 1 日〜7 土)
function xmlWeek(el: Element | null): Week {
  const week: Week = Array<Times | null>(7).fill(null);
  for (const d of kids(el, 'WeekDay')) { const k = int(d, 'DayType', 0); if (k >= 1 && k <= 7) week[k - 1] = xmlTimes(d); }
  return week;
}
/* MSPDI のカレンダー */
function xmlCalendar(c: Element): PCalendar {
  const period = (e: Element) => { const p = kid(e, 'TimePeriod'); return p ? [day0(txt(p, 'FromDate')), day0(txt(p, 'ToDate'))] : [null, null]; };
  const exceptions: PException[] = [];
  const list = kids(kid(c, 'Exceptions'), 'Exception');
  // 古い書き方の例外は WeekDay の DayType 0
  for (const e of list.length ? list : kids(kid(c, 'WeekDays'), 'WeekDay').filter(d => int(d, 'DayType', -1) === 0)) {
    const [from, to] = period(e);
    if (from && to) exceptions.push({ name: txt(e, 'Name'), from, to, times: xmlTimes(e), kind: 1, a: 0, b: 0, c: 0 });
  }
  const weeks = kids(kid(c, 'WorkWeeks'), 'WorkWeek').flatMap(w => { const [from, to] = period(w); return from && to ? [{ name: txt(w, 'Name'), from, to, week: xmlWeek(kid(w, 'WeekDays')) }] : []; });
  return { uid: int(c, 'UID', -1), base: int(c, 'BaseCalendarUID', -1), resourceUid: -1, name: txt(c, 'Name'), week: xmlWeek(kid(c, 'WeekDays')), exceptions, weeks };
}

/* MSPDI の XML 文書から */
export function fromMspdi(doc: Document): PDoc {
  const root = doc.documentElement;
  const notes: string[] = [];
  const minPerDay = int(root, 'MinutesPerDay', 480) || 480;
  const minPerWeek = int(root, 'MinutesPerWeek', 2400) || 2400;
  const daysPerMonth = int(root, 'DaysPerMonth', 20) || 20;
  // 表示の単位 1 つ分の分。経過でない日・週・月は計画の設定による
  const unitMin: Record<string, number> = { ...ELAPSED_MIN, m: 1, h: 60, d: minPerDay, w: minPerWeek, mo: minPerDay * daysPerMonth };
  const tasks: PTask[] = [];
  const links: PLinkLag[] = [];
  let n = 0;
  const cals = kids(kid(root, 'Calendars'), 'Calendar').slice(0, 2000).map(xmlCalendar);
  for (const t of kids(kid(root, 'Tasks'), 'Task')) {
    const uid = int(t, 'UID', -1);
    if (uid <= 0 && int(t, 'OutlineLevel', 1) === 0) continue;   // UID 0 はプロジェクトのサマリーの行
    if (txt(t, 'IsNull') === '1') continue;
    if (++n > MPP_TASKS + 1) break;
    let df = int(t, 'DurationFormat', 7);
    const dfEst = df >= 35;   // 35〜44 は「見積もり」(?) の付いた 3〜12
    if (dfEst) df -= 32;
    const fmt = DUR_FMT[df] || 'd';
    const minutes = isoHours(txt(t, 'Duration')) * 60;
    tasks.push({
      id: int(t, 'ID', n), uid, name: txt(t, 'Name'), level: int(t, 'OutlineLevel', 1) || 1,
      summary: txt(t, 'Summary') === '1', milestone: txt(t, 'Milestone') === '1',
      start: xmlDate(txt(t, 'Start')), finish: xmlDate(txt(t, 'Finish')),
      duration: Math.round(minutes / unitMin[fmt] * 100) / 100 + ' ' + UNIT_JA[fmt][1] + (dfEst || txt(t, 'Estimated') === '1' ? '?' : ''), pct: int(t, 'PercentComplete', 0),
      preds: '', resources: '', manual: txt(t, 'Manual') === '1', ...(txt(t, 'Active') === '0' ? { inactive: true } : {}),
    });
    const base = kids(t, 'Baseline').find(b => int(b, 'Number', 0) === 0);
    addMore(tasks[tasks.length - 1], {
      wbs: txt(t, 'WBS'), notes: txt(t, 'Notes'), priority: txt(t, 'Priority') ? int(t, 'Priority') : undefined,
      constraint: int(t, 'ConstraintType', 0), constraintDate: xmlDate(txt(t, 'ConstraintDate')), deadline: xmlDate(txt(t, 'Deadline')),
      calendarUid: int(t, 'CalendarUID', -1), baselineStart: base ? xmlDate(txt(base, 'Start')) : null, baselineFinish: base ? xmlDate(txt(base, 'Finish')) : null,
    }, cals);
    const baseMin = base ? isoHours(txt(base, 'Duration')) * 60 : 0;
    addProgress(tasks[tasks.length - 1], {
      actualStart: xmlDate(txt(t, 'ActualStart')), actualFinish: xmlDate(txt(t, 'ActualFinish')), pctWork: int(t, 'PercentWorkComplete', 0),
      baselineDuration: baseMin > 0 ? baseMin / minPerDay : undefined, fixedCost: xmlMoney(t, 'FixedCost'), ...xmlAmounts(t, base),
    });
    for (const p of kids(t, 'PredecessorLink')) {
      let lagFmt = int(p, 'LagFormat', 7);
      if (lagFmt >= 35) lagFmt -= 32;   // 見積もりの印
      const raw = int(p, 'LinkLag', 0);   // 0.1 分単位。割合 (19・20。見積もりは 51・52) のときは百分率の数とみる
      const u = DUR_FMT[lagFmt];
      const lag = lagFmt === 19 || lagFmt === 20 ? { lag: raw, lagUnit: '%' }
        : u && ELAPSED_MIN[u] ? { lag: raw / 10 / ELAPSED_MIN[u], lagUnit: u }
        : { lag: raw / 10 / minPerDay };
      links.push({ from: int(p, 'PredecessorUID', -1), to: uid, type: LINK_T[int(p, 'Type', 1)] || 'FS', ...lag });
    }
  }
  const resources: PResource[] = [];
  const resName = new Map<number, string>();
  for (const r of kids(kid(root, 'Resources'), 'Resource')) {
    const uid = int(r, 'UID', -1), name = txt(r, 'Name');
    if (uid <= 0 && !name) continue;
    resName.set(uid, name);
    const mu = parseFloat(txt(r, 'MaxUnits'));
    resources.push({ id: int(r, 'ID', resources.length + 1), name, initials: txt(r, 'Initials'), maxUnits: Number.isFinite(mu) ? mu : null, ...(txt(r, 'Notes') ? { notes: txt(r, 'Notes') } : {}), ...amountsOf(xmlAmounts(r, kids(r, 'Baseline').find(b => int(b, 'Number', 0) === 0))) });
  }
  const byUid = new Map(tasks.map(t => [t.uid, t] as const));
  const asnNotes: NonNullable<PDoc['assignmentNotes']> = [];
  for (const a of kids(kid(root, 'Assignments'), 'Assignment')) {
    const t = byUid.get(int(a, 'TaskUID', -1)), nm = resName.get(int(a, 'ResourceUID', -1));
    if (!t || !nm) continue;
    const u = parseFloat(txt(a, 'Units'));
    t.resources += (t.resources ? ',' : '') + nm + (Number.isFinite(u) && u !== 1 ? '[' + Math.round(u * 100) + '%]' : '');
    if (txt(a, 'Notes')) asnNotes.push({ id: t.id, name: t.name + ' / ' + nm, text: txt(a, 'Notes') });
  }
  const out = finish(tasks, links, notes, txt(root, 'Title') || txt(root, 'Name'), xmlDate(txt(root, 'StartDate')), resources);
  addExtras(out, cals, int(root, 'CalendarUID', -1), asnNotes);
  out.currency = { symbol: txt(root, 'CurrencySymbol'), digits: int(root, 'CurrencyDigits', 2) };
  return out;
}
