// =================================================================================================
// 【追加 0.1063】検査の印とひとこと (他の電子納品ビューアにある機能_1011 の A1、通しの実装計画の #43a)。画面に触らない部分。
// ファイルごとに「検査済」「指摘あり」の印と、ひとこと (コメント) を残す。市販の電子納品検査システム・写真管理ソフトにある機能。
// 印はブラウザーの中 (localStorage) に成果品ごとに残す (作者の決定 2026-12-05)。別の PC へは CSV で持っていき、読み戻して続きから検査する。
//   ・印の CSV: BOM 付き UTF-8、列は「ファイル・印・ひとこと・更新日時・表題」。Excel が式として動かさないよう = + - @ で始まる値の頭に ' を付け、
//     読み戻すときは外す
//   ・読み戻しは、同じファイルなら更新日時の新しい方を残す (同じなら読んだ方)
// =================================================================================================

export type InspectState = 'done' | 'issue' | '';
export interface InspectMark { path: string; state: InspectState; note: string; at: number; }
export const INSPECT_LABEL: Record<string, string> = { done: '検査済', issue: '指摘あり', '': '未' };

/** 成果品を見分ける鍵 (一番上のフォルダの名前と、工事名称・業務名称) */
export function inspectKey(folder: string, name: string): string {
  return 'qolede-inspect:' + String(folder || '').normalize('NFC') + '|' + String(name || '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** 印も、ひとことも無ければ残さない */
export function isEmptyMark(m: { state: InspectState; note: string }): boolean { return !m.state && !String(m.note || '').trim(); }

function stamp(at: number): string {
  if (!at) return '';
  const d = new Date(at), p = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
function unstamp(s: string): number {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || '').trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime() : 0;
}

/** 印の CSV (title: ファイルの表題。無ければ空) */
export function inspectCsv(marks: InspectMark[], title: (path: string) => string = () => ''): string {
  const q = (s: unknown) => {
    let t = String(s == null ? '' : s);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  };
  const lines = [['ファイル', '印', 'ひとこと', '更新日時', '表題'].map(q).join(',')];
  for (const m of marks) lines.push([m.path, INSPECT_LABEL[m.state] || '未', m.note, stamp(m.at), title(m.path)].map(q).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** CSV を行と列に (引用符・引用符の中の改行・"" に対応) */
export function parseCsvRows(text: string): string[][] {
  const s = String(text || '').replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x !== ''));
}

/** 印の CSV を読む。見出しの行で列を探す (並びが変わっていても読める)。読めない CSV は null */
export function parseInspectCsv(text: string): InspectMark[] | null {
  const rows = parseCsvRows(text);
  if (!rows.length) return null;
  const head = rows[0].map(h => h.trim());
  const col = (name: string) => head.indexOf(name);
  const cp = col('ファイル'), cs = col('印'), cn = col('ひとこと'), ca = col('更新日時');
  if (cp < 0 || cs < 0) return null;
  const un = (v: string | undefined) => String(v == null ? '' : v).replace(/^'(?=[=+\-@\t\r])/, '');
  const out: InspectMark[] = [];
  for (const r of rows.slice(1)) {
    const path = un(r[cp]).trim();
    if (!path) continue;
    const lab = un(r[cs]).trim();
    const state: InspectState = lab === '検査済' ? 'done' : lab === '指摘あり' ? 'issue' : '';
    const note = cn >= 0 ? un(r[cn]) : '';
    if (isEmptyMark({ state, note })) continue;
    out.push({ path, state, note, at: ca >= 0 ? unstamp(r[ca]) : 0 });
  }
  return out;
}

/** 読み戻した印を今の印に重ねる。同じファイルは更新日時の新しい方 (同じなら読んだ方)。数を返す */
export function mergeMarks(cur: Map<string, InspectMark>, incoming: InspectMark[]): { added: number; updated: number; kept: number } {
  const r = { added: 0, updated: 0, kept: 0 };
  for (const m of incoming) {
    const old = cur.get(m.path);
    if (!old) { cur.set(m.path, m); r.added++; }
    else if (m.at >= old.at) { cur.set(m.path, m); r.updated++; }
    else r.kept++;
  }
  return r;
}
