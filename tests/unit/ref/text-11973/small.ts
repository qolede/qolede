// 【追加 0.11973】0.11951 までの TypeScript をそのまま写した控え (rust/kernels の text_calc.rs・ifc_detail.rs・epub_book.rs との突き合わせ用。直さない)
import { specRoots } from '../../../../src/common/delivery/spec-check';
import { parseIfcArgs, ifcValueText } from './ifc-read';
import type { DiffPairs } from '../../../../src/common/delivery/diff';
import type { CadEntity } from '../../../../src/cad-engine/common/model';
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

/** XML の文字参照を戻す (範囲の外の番号はそのまま残す)。【変更 0.1151】common/office-diff も使う */
export const decodeXmlEntities = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
  const k = e.toLowerCase();
  if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
  const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return Number.isFinite(n) && n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : m;
});
/** 【追加 0.1871】段落 (<ns:p>) ごとの文字 (<ns:t> をつなぐ)。入れ子の段落は別の段落にし、段落の始まりの順に返す。空の段落は除く。
 *  tab: <ns:tab/> を \t にする (Word)。common/delivery/office-diff の docxParagraphs と pptxSlideText が使う */
export function xmlParagraphs(xml: string, ns: string, tab: boolean): string[] {
  // 1: 段落の始まり (2: 空の段落の /)・3: 段落の終わり・4: 文字・5: タブ
  const re = new RegExp('(<' + ns + ':p(?=[\\s/>])[^>]*?(/)?>)|(</' + ns + ':p>)|<' + ns + ':t(?:\\s[^>]*)?>([^<]*)</' + ns + ':t>|(<' + ns + ':tab/>)', 'g');
  const done: { at: number; text: string }[] = [];
  const open: { at: number; buf: string[] }[] = [];
  const close = (p: { at: number; buf: string[] } | undefined) => { if (p) { const t = p.buf.join('').trim(); if (t) done.push({ at: p.at, text: t }); } };
  for (const m of xml.matchAll(re)) {
    if (m[1]) { if (!m[2]) open.push({ at: m.index!, buf: [] }); }   // 空の段落 (<w:p/>) は数えない
    else if (m[3]) close(open.pop());
    else if (open.length) open[open.length - 1].buf.push(m[5] ? (tab ? '\t' : '') : decodeXmlEntities(m[4]));
  }
  while (open.length) close(open.pop());   // 途中で切れた XML の閉じていない段落
  return done.sort((a, b) => a.at - b.at).map(d => d.text);
}
/** PowerPoint のスライドの XML の文字 (段落ごとに改行)。
 *  【変更 0.1871】段落の読み方を xmlParagraphs に (Word と同じ)。0.1870 までは「<a:p から次の </a:p> まで」で、
 *  空の段落 (<a:p/>) があると次の段落とつながって 1 行になり、属性付きの <a:t> の文字を拾わなかった (33 回目のレビュー R3) */
export function pptxSlideText(xml: string): string {
  return xmlParagraphs(String(xml || ''), 'a', false).join('\n');
}
/** ppt/slides/slideN.xml の名前を N の順に */
export function pptxSlideNames(names: string[]): string[] {
  return names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
}
export function resolvePart(base: string, target: string): string {
  const t = target.replaceAll('\\', '/').split('#')[0];
  const segs = t.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const x of t.replace(/^\/+/, '').split('/')) { if (x === '..') segs.pop(); else if (x && x !== '.') segs.push(x); }
  return segs.map(x => { try { return decodeURIComponent(x); } catch { return x; } }).join('/');
}
interface DiffSide<T> { path: string; key: string; item: T; }
/** 比べるときの基準のフォルダ (末尾 /)。INDEX_C.XML などのある成果品の根があればそこ (いちばん浅いもの)、無ければ全部に共通の先頭のフォルダ */
export function diffBase(paths: string[]): string {
  const roots = specRoots(paths).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b, 'ja'));
  if (roots.length) return roots[0];
  if (!paths.length) return '';
  const first = paths[0].split('/');
  let n = first.length - 1;
  for (const p of paths) {
    const s = p.split('/');
    let k = 0;
    while (k < n && k < s.length - 1 && s[k] === first[k]) k++;
    n = k;
  }
  return n ? first.slice(0, n).join('/') + '/' : '';
}
/** 基準のフォルダから下の道筋で、大文字・小文字を区別せずに組にする。基準の外のファイルは比べない */
export function pairFiles<T>(a: { path: string; item: T }[], b: { path: string; item: T }[]): DiffPairs<T> {
  const baseA = diffBase(a.map(x => x.path)), baseB = diffBase(b.map(x => x.path));
  const side = (list: { path: string; item: T }[], base: string) => {
    const m = new Map<string, DiffSide<T>>();
    let out = 0;
    for (const x of list) if (x.path.startsWith(base)) { const key = x.path.slice(base.length).toUpperCase(); if (!m.has(key)) m.set(key, { path: x.path, key, item: x.item }); } else out++;
    return { m, out };
  };
  const sa = side(a, baseA), sb = side(b, baseB), ma = sa.m, mb = sb.m;
  const coll = new Intl.Collator('ja', { numeric: true });
  const out: DiffPairs<T> = { onlyA: [], onlyB: [], both: [], baseA, baseB, outA: sa.out, outB: sb.out };
  for (const [k, x] of ma) { const y = mb.get(k); if (y) out.both.push([x, y]); else out.onlyA.push(x); }
  for (const [k, y] of mb) if (!ma.has(k)) out.onlyB.push(y);
  // 鍵 (パス) の日本語の順
  const by = (p: DiffSide<T>, q: DiffSide<T>) => coll.compare(p.key, q.key);
  out.onlyA.sort(by); out.onlyB.sort(by); out.both.sort((p, q) => by(p[0], q[0]));
  return out;
}
export interface StepHead { schema: string; name: string[]; desc: string[]; complete?: boolean; tooLong?: boolean }
function p21Statements(t: string, from: number, max: number): { stmts: string[]; end: number } {
  const stmts: string[] = [];
  let cur = '', i = from;
  while (i < t.length && stmts.length < max) {
    const c = t[i];
    if (c === "'") {
      const st = i;
      for (i++; i < t.length; i++) { if (t[i] === "'") { if (t[i + 1] === "'") i++; else break; } }
      cur += t.slice(st, i + 1); i++; continue;
    }
    if (c === '/' && t[i + 1] === '*') { const e = t.indexOf('*/', i + 2); if (e < 0) { i = t.length; break; } cur += ' '; i = e + 2; continue; }
    if (c === ';') { stmts.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  return { stmts, end: i };
}

/** 先頭の文字から HEADER を読む。ISO 10303-21 でなければ null */
export function readStepHead(text: string): StepHead | null {
  const t = text.replace(/^﻿/, '');
  if (!/^\s*ISO-10303-21\s*;/.test(t)) return null;
  const head: StepHead = { schema: '', name: [], desc: [], complete: false };
  // 文で見る: ISO-10303-21; の次が HEADER; (決まりの位置)。その後 ENDSEC; までの文が見出しの項目
  const { stmts } = p21Statements(t, t.indexOf(';') + 1, 64);
  if (!/^HEADER$/i.test(stmts[0] || '')) return head;
  for (const s of stmts.slice(1)) {
    if (/^ENDSEC$/i.test(s)) { head.complete = true; break; }
    const m = /^(FILE_DESCRIPTION|FILE_NAME|FILE_SCHEMA)\s*\(([\s\S]*)\)$/i.exec(s);
    if (!m) continue;
    let args: unknown[];
    try { args = parseIfcArgs(m[2]); } catch { continue; }
    // 入れ子の並びを平たい字の並びにする
    const flat = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(flat) : [ifcValueText(v)];
    const k = m[1].toUpperCase();
    if (k === 'FILE_SCHEMA') head.schema = flat(args[0]).filter(Boolean).join(', ');
    else if (k === 'FILE_NAME') head.name = args.map(a => flat(a).filter(Boolean).join(', '));
    else head.desc = args.map(a => flat(a).filter(Boolean).join(', '));
  }
  return head;
}
export function expandHdd6(cps: number[], total: number, sepFlags: number, sectFlags: number[]): number[] {
  const c = cps.map(x => Math.min(x >>> 0, Math.max(0, total - 1)));
  const out: number[] = [];
  let k = 0, cursor = 0;
  for (const f of [sepFlags, ...sectFlags]) {
    for (let bit = 0; bit < 6; bit++) {
      if (!(f & (1 << bit)) || k + 1 >= c.length || c[k] < cursor || c[k + 1] < c[k]) { out.push(cursor); continue; }
      out.push(c[k]);
      cursor = c[k + 1];
      k++;
    }
  }
  out.push(Math.max(0, total - 1), total);
  return out;
}
export interface SortTable { owner: string; sort: Map<string, bigint> }

// ハンドルの字を大文字の 16 進にそろえる (16 進でなければ '')
const hex = (s: string) => { const t = String(s || '').trim().toUpperCase(); return /^[0-9A-F]{1,16}$/.test(t) ? t : ''; };

export const SortEnts = {
  /** 図形の列を描く順に並べ替える (その場で)。順が変わったら true。ハンドルの無い図形 (寸法の展開など) は前の図形に付いて動く */
  apply(list: CadEntity[], t: SortTable): boolean {
    if (!list.length || !t.sort.size) return false;
    const keys: bigint[] = [];
    let last = -1n;
    for (const e of list) {
      const pr = typeof e.properties === 'function' ? e.properties() : (e as { _props?: { handle?: string } })._props;   // 用紙空間の列にはビューポート (properties を持たない) も入る
      const h = hex(String(pr?.handle ?? ''));
      if (h) last = t.sort.get(h) ?? BigInt('0x' + h);
      keys.push(last);
    }
    const idx = list.map((_, i) => i);
    idx.sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : a - b));
    if (idx.every((v, i) => v === i)) return false;
    const copy = list.slice();
    for (let i = 0; i < idx.length; i++) list[i] = copy[idx[i]];
    return true;
  }
};
type ScanFile = { name: string; customPath?: string };
export function pickIndexXml(xmlFiles: ScanFile[]) {
  // depthOf はパスの段の数 (ルート直下のファイルは 2)。isIndex は INDEX_*.XML か。byPath はパスの日本語の順
  const depthOf = (f: ScanFile) => (f.customPath || f.name).split('/').filter(p => p !== '').length;
  const isIndex = (f: ScanFile) => f.name.toUpperCase().startsWith('INDEX_') && f.name.toLowerCase().endsWith('.xml');   // 管理ファイル (INDEX_….XML) か
  const byPath = (a: ScanFile, b: ScanFile) => (a.customPath || a.name).localeCompare(b.customPath || b.name, 'ja');   // パスの順に並べる比べ
  return xmlFiles.filter(f => depthOf(f) === 2 && isIndex(f)).sort(byPath)[0]
    || xmlFiles.filter(isIndex).sort((a, b) => depthOf(a) - depthOf(b) || byPath(a, b))[0]
    || xmlFiles.filter(f => depthOf(f) === 2 && f.name.toLowerCase().endsWith('.xml')).sort(byPath)[0];
}
const PLAIN_RECORDS = new Set([0x0809, 0x002F, 0x0194, 0x0195, 0x00E1, 0x0196, 0x0138]);
const BOUNDSHEET8 = 0x0085;
export function xlsMarks(wb: Uint8Array) {
  const out = wb.slice();
  const mark = new Uint8Array(wb.length);
  let p = 0;
  while (p + 4 <= wb.length) {
    const type = wb[p] | (wb[p + 1] << 8), len = wb[p + 2] | (wb[p + 3] << 8);
    const s = p + 4, e = Math.min(wb.length, s + len);
    if (type === 0x002F) { out[p] = out[p + 1] = 0; out.fill(0, s, e); }   // FILEPASS は消す (種類 0・中身 0。長さは残す)
    else if (PLAIN_RECORDS.has(type)) { /* そのまま */ }
    else if (type === BOUNDSHEET8) mark.fill(2, Math.min(e, s + 4), e);
    else mark.fill(1, s, e);
    p = s + len;
  }
  return { out, mark };
}
