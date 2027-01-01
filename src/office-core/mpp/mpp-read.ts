// =================================================================================================
// 【追加 0.9825】MS Project の計画 (.mpp) を読む。読むのは rust/kernels/src/office/mpp.rs。ここは OLE の器から流れを取り出して渡し、
// 結果の数と文字から物を組むだけ。0.9824 までは mppwriter の readProject と extras.ts。
// 【変更 0.12321】Project 2010 以降 (MPP14) に加えて、2007 (MPP12)・2000〜2003 (MPP9) も読む。
// =================================================================================================
import type { Cfb } from '../common/cfb';
import { takeResult, withKernels } from '../../common/wasm/kernels';
import { OfficeError } from '../common/prelude';
import type { MppProject, TableColumn, TaskExtra, UserValue } from './model';
import { money, mppCalendar, rtfPlain, toAmounts } from './extra';

// rust/kernels/src/office/mpp.rs の流れの番号と同じ順
const KLASS = ['FixedMeta', 'FixedData', 'Fixed2Meta', 'Fixed2Data', 'VarMeta', 'Var2Data'];
const NAMES: string[][] = [['Props'], ...['TBkndTask', 'TBkndRsc', 'TBkndAssn'].flatMap(s => KLASS.map(n => [s, n])), ['TBkndCons', 'FixedMeta'], ['TBkndCons', 'FixedData'], ...['FixedMeta', 'FixedData', 'VarMeta', 'Var2Data'].map(n => ['TBkndCal', n])];
const UNITS = ['m', 'h', 'd', 'w', 'mo', 'em', 'eh', 'ed', 'ew', 'emo'];
/* 中身のフォルダーの名前と形式の番号 (Project 2010 以降・2007・2000〜2003) */
const VERSIONS: [string, number][] = [['   114', 14], ['   112', 12], ['   19', 9]];
const LINKS = ['FF', 'FS', 'SF', 'SS'] as const;

/* 作業・リソース・割り当て・関係と、作業の ID・印 (UID → 値)。読めなければ OfficeError */
export function readMpp(cfb: Pick<Cfb, 'at' | 'has'>): { project: MppProject; extras: Map<number, TaskExtra> } {
  const ver = VERSIONS.find(v => cfb.has(v[0])) || VERSIONS[0];
  const parts = [...NAMES.map(n => cfb.at(ver[0], ...n)), cfb.at('Props' + ver[1]), cfb.at(ver[0], 'TBkndTask', 'Props'), cfb.at(ver[0], 'TBkndRsc', 'Props'),
    ...KLASS.filter(n => !n.startsWith('Fixed2')).map(n => cfb.at(ver[0], 'TBkndOutlCode', n)),
    ...['FixedData', 'VarMeta', 'Var2Data'].map(n => cfb.at('   2' + ver[0].trim().slice(1), 'CTable', n))];   // 根の Props (合言葉の印) と、列の別名の Props
  const head = parts.length * 8;
  const all = new Uint8Array(head + parts.reduce((s, p) => s + (p ? p.length : 0), 0));
  const dv = new DataView(all.buffer);
  let pos = head;
  parts.forEach((p, i) => {
    dv.setUint32(i * 8, pos, true);
    dv.setUint32(i * 8 + 4, p ? p.length : 0xFFFFFFFF, true);
    if (p) { all.set(p, pos); pos += p.length; }
  });
  return withKernels((k, put) => {
    const s = put(all);
    const rc = k.mpp_read(s.ptr, s.len, ver[1]);
    const res = takeResult(k);
    if (rc === -2) throw new OfficeError('合言葉つきの MS Project の計画 (.mpp) です。Project で合言葉を外して保存し直すと表示できます。');
    if (rc !== 0) throw new OfficeError('MS Project の計画 (.mpp) として読めませんでした (' + new TextDecoder().decode(res) + ')。');
    const strs = new Uint16Array(res.buffer, res.byteOffset, res.length >> 1);
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    let i = 0;
    const num = () => v[i++];   // 並びの次の数
    const str = () => { const o = num(), n = num(); let t = ''; for (let j = o; j < o + n; j += 8192) t += String.fromCharCode(...strs.subarray(j, Math.min(o + n, j + 8192))); return t; };   // 並びの次の文字 (位置と長さ)
    const date = () => { const t = num(); return Number.isNaN(t) ? null : new Date(t); };   // 並びの次の日時 (無ければ null)
    const title = str(), start = num(), nT = num(), nR = num(), nA = num(), nL = num();
    const extras = new Map<number, TaskExtra>();
    const project: MppProject = { title, start: new Date(Number.isNaN(start) ? Date.now() : start), tasks: [], resources: [], assignments: [], relations: [] };
    for (let t = 0; t < nT; t++) {
      const uid = num(), name = str(), st = date(), fi = date(), durationDays = num(), outlineLevel = num(), parentUid = num();
      const durationUnits = UNITS[num()], estimated = num() === 1, percentComplete = num(), manual = num() === 1;
      extras.set(uid, { id: num(), milestone: num() === 1, summary: num() === 1 });
      project.tasks.push({ uid, name, start: st, finish: fi, durationDays, outlineLevel, parentUid, durationUnits, estimated, percentComplete, manual });
    }
    for (let r = 0; r < nR; r++) project.resources.push({ uid: num(), name: str(), initials: str(), maxUnits: num() });
    for (let a = 0; a < nA; a++) project.assignments.push({ taskUid: num(), resourceUid: num(), units: num() });
    for (let l = 0; l < nL; l++) project.relations.push({ predUid: num(), succUid: num(), type: LINKS[num()], lagDays: num() });
    // 追加の項目 (作業ごと・リソースごと・割り当てごと・カレンダー)
    const opt = (x: number) => (Number.isNaN(x) ? undefined : x);
    const bytes = () => Uint8Array.from(str(), c => c.charCodeAt(0));
    const memo = () => rtfPlain(bytes());
    for (const t of project.tasks) {
      const wbs = str(), notes = memo(), priority = opt(num()), ctype = opt(num()), cdate = date(), deadline = date(), cal = opt(num()), bs = date(), bf = date();
      Object.assign(t, { wbs, notes, priority, constraint: ctype, constraintDate: cdate, deadline, calendarUid: cal, baselineStart: bs, baselineFinish: bf });
    }
    for (const r of project.resources) r.notes = memo();
    for (const a of project.assignments) a.notes = memo();
    num();   // 2013 以降の順かの印
    const defName = str(), baseData = bytes();
    project.calendars = [];
    for (let c = num(); c > 0; c--) {
      const uid = num(), base = num(), resourceUid = num(), name = str(), data = bytes();
      project.calendars.push(mppCalendar(uid, base, resourceUid, name, data.length ? data : base <= 0 || base === uid ? baseData : data, ver[1]));
    }
    project.calendarName = defName;
    // 実績・作業時間・費用
    const symbol = str(), digits = opt(num());
    project.currency = { symbol, digits: digits ?? 2 };
    const amounts = () => toAmounts(Array.from({ length: 6 }, num));
    for (const t of project.tasks) {
      const actualStart = date(), actualFinish = date(), pctWork = opt(num()), baselineDuration = opt(num()), fixed = num();
      Object.assign(t, { actualStart, actualFinish, pctWork, baselineDuration: baselineDuration && baselineDuration > 0 ? baselineDuration : undefined, fixedCost: money(fixed), ...amounts() });
    }
    for (const r of project.resources) Object.assign(r, amounts());
    // 非アクティブの作業と、ユーザー設定の列
    for (const t of project.tasks) if (num() === 1) t.inactive = true;
    const names = () => { const m: Record<number, string> = {}; for (let n = num(); n > 0; n--) { const code = num(); m[code] = str(); } return m; };
    project.userNames = { tasks: names(), resources: names() };
    const values = () => {
      const out: UserValue[] = [];
      for (let n = num(); n > 0; n--) {
        const code = num(), kind = Math.floor(code / 100);
        out.push([code, kind === 0 || kind === 8 ? str() : kind === 6 ? [num(), UNITS[num()]] : kind >= 3 && kind <= 5 ? new Date(num()) : num()]);
      }
      return out;
    };
    for (const t of project.tasks) { const u = values(); if (u.length) t.user = u; }
    for (const r of project.resources) { const u = values(); if (u.length) r.user = u; }
    // 表の列の並び
    const columns = () => {
      const out: TableColumn[] = [];
      for (let n = num(); n > 0; n--) out.push({ field: num(), width: num(), align: num(), title: str() });
      return out;
    };
    project.tables = { tasks: columns(), resources: columns() };
    return { project, extras };
  });
}
