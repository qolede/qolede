// =================================================================================================
// 【追加 0.963】要領に沿っているかの下見 (第 1 段)。作者の依頼 (先送りしてきた実装候補_0956 の 6、改良案_0877 の B5、
// 電子納品チェックの実装可否検討 の段階 1 のうち、規則の表が要らないもの)。
//
// 公式の電子納品チェックシステムの代わりではない。開いた成果品の「まずい所」を早めに見つけるための下見。
// チェックシステムに同梱の規則 (CSV・DTD・DLL) は使わない (配布と派生物の作成が禁じられている)。規則の表を起こす代わりに、
//   ・成果品に入っている DTD (管理ファイルと同じフォルダの INDE_C09.DTD など) から、必須の項目を読み取る。
//   ・名前の決まり (半角英大文字・数字・_、8 文字 + 拡張子 3 文字、予約語、パスの長さ) と、日付 (CCYY-MM-DD)・連番・機種依存文字は、
//     どの版の要領にも共通の決まりとして見る。
// 見るもの:
//   1. 管理ファイル (INDEX_C.XML・INDEX_D.XML と、フォルダと同じ名前の XML): XML の書き方、文字コードの宣言 (Shift_JIS)、DTD の有無、
//      DTD で必須の項目の有無・空欄、日付の書式、半角カナ・機種依存文字、シリアル番号の重なり・抜け、メディア番号と総枚数。
//   2. 管理ファイルに書かれたファイル (…ファイル名) が、そのフォルダの下にあるか。
//   3. 管理ファイルに書かれていないファイル (管理ファイルのあるフォルダの下)。
//   4. フォルダ名・ファイル名の文字・長さ・予約語、パスの長さ (255 文字)、要領に無いフォルダ名。
// 画面に触らない (結果は SpecFinding の並び)。DOMParser だけを使う。
// =================================================================================================

export type SpecLevel = 'error' | 'warn' | 'info';
export interface SpecFinding { path: string; level: SpecLevel; msg: string; }
export interface SpecXml { path: string; text: string; encoding: string | null; }
export interface SpecInput {
  files: string[];                       // 成果品の全ファイルの格納パス (区切りは /)
  xmls: SpecXml[];                       // 管理ファイルの中身 (isManagementXml のもの)
  dtds: Map<string, string>;             // DTD の格納パス (大文字) → 中身
  knownFolders: Set<string>;             // 要領に載っているフォルダ名 (大文字)
}
export interface SpecResult { findings: SpecFinding[]; roots: { path: string; spec: string; dtdVersion: string }[]; }

const MAX_PER_KIND = 20;   // 1 つの管理ファイルで、同じ種類の指摘を並べる数 (超えた分は「ほか n 件」)
const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/;
const DATE_TAG = /(年月日|開始日|終了日|日付)$/;
const HANKANA = /[｡-ﾟ]/;
// 機種依存文字: 丸数字・ローマ数字・括弧付き・単位の組文字 (①・Ⅰ・㈱・㎝ など)
const IZON = /[①-⓿Ⅰ-ⅿ㈠-㉟㊀-㏿]/;

const up = (s: string) => s.toUpperCase();
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
/** 管理ファイルか (INDEX_*.XML、またはフォルダと同じ名前の XML) */
export function isManagementXml(path: string): boolean {
  const parts = path.split('/').filter(Boolean);
  const name = up(parts[parts.length - 1] || '');
  if (!name.endsWith('.XML')) return false;
  if (/^INDEX_[A-Z]\.XML$/.test(name)) return true;
  return parts.length >= 2 && up(parts[parts.length - 2]) + '.XML' === name;
}
/** 成果品の根 (INDEX_C.XML・INDEX_D.XML などのあるフォルダ。末尾は /) */
export function specRoots(files: string[]): string[] {
  return Array.from(new Set(files.filter(p => /^INDEX_[A-Z]\.XML$/i.test(baseOf(p))).map(dirOf)));
}

// ---- DTD (要素の宣言から、必須の子と葉を読む) ------------------------------------------------------
interface DtdElem { required: string[]; pcdata: boolean; }
export function parseDtd(text: string): Map<string, DtdElem> {
  const out = new Map<string, DtdElem>();
  const src = text.replace(/<!--[\s\S]*?-->/g, '');
  const re = /<!ELEMENT\s+([^\s>]+)\s+([\s\S]*?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = m[1], model = m[2].trim();
    const pcdata = /#PCDATA/.test(model);
    const required: string[] = [];
    // 一番外の並び (a, b?, c*, (d|e)) の、? と * の付かない名前だけを必須とする。選択 (|) や括弧の中は見ない
    const inner = model.replace(/^\(/, '').replace(/\)[?*+]?$/, '');
    if (!pcdata && !/^(EMPTY|ANY)$/.test(model)) {
      let depth = 0, cur = '';
      const items: string[] = [];
      for (const ch of inner) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) { items.push(cur.trim()); cur = ''; } else cur += ch;
      }
      if (cur.trim()) items.push(cur.trim());
      if (!(items.length === 1 && items[0].includes('|')))
        for (const it of items) if (/^[^\s()|?*,]+\+?$/.test(it)) required.push(it.replace(/\+$/, ''));
    }
    out.set(name, { required, pcdata });
  }
  return out;
}

// ---- 下見 -------------------------------------------------------------------------------------
export function specCheck(inp: SpecInput): SpecResult {
  const findings: SpecFinding[] = [];
  const add = (path: string, level: SpecLevel, msg: string) => findings.push({ path, level, msg });
  const roots = specRoots(inp.files);
  const rootInfo: SpecResult['roots'] = [];
  if (!roots.length) return { findings, roots: rootInfo };
  const rootOf = (p: string) => roots.filter(r => p.startsWith(r)).sort((a, b) => b.length - a.length)[0] || null;
  const filesUp = new Set(inp.files.map(up));
  const byBase = new Map<string, string[]>();   // ファイル名 (大文字) → 格納パス (大文字)
  for (const p of filesUp) { const b = baseOf(p); let a = byBase.get(b); if (!a) byBase.set(b, a = []); a.push(p); }
  // フォルダの下のファイルの名前 (大文字) を、フォルダ (大文字、末尾 /) ごとに
  const declaredFolders = new Set<string>();      // 管理ファイルに書かれたフォルダ名 (大文字)
  const referenced = new Map<string, Set<string>>();   // 管理ファイルのフォルダ (大文字) → 書かれたファイル名 (大文字)

  for (const x of inp.xmls) {
    const root = rootOf(x.path);
    if (!root) continue;
    const kinds = new Map<string, string[]>();
    const note = (kind: string, msg: string) => { let a = kinds.get(kind); if (!a) kinds.set(kind, a = []); a.push(msg); };
    // 文字コードの宣言
    if (x.encoding && !/^(shift_jis|shift-jis|sjis|x-sjis|windows-31j|cp932|ms_kanji)$/i.test(x.encoding)) note('warn:enc', '文字コードの宣言が Shift_JIS ではありません (' + x.encoding + ')');
    // DTD
    const dt = /<!DOCTYPE\s+[^\s>[]+\s+SYSTEM\s+["']([^"']+)["']/i.exec(x.text);
    let dtd: Map<string, DtdElem> | null = null;
    if (!dt) note('warn:dtd', 'DOCTYPE (DTD の指定) がありません');
    else {
      const dp = up(dirOf(x.path) + dt[1].replace(/^.*[\\/]/, ''));
      if (!filesUp.has(dp)) note('error:dtd', 'DTD のファイル ' + dt[1] + ' が同じフォルダにありません');
      else { const t = inp.dtds.get(dp); if (t) dtd = parseDtd(t); }
    }
    // XML の書き方
    const clean = x.text.replace(/^﻿/, '').replace(/<\?xml[^?]*\?>/, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/i, '').replace(/\bxmlns="[^"]*"/g, '');
    const doc = new DOMParser().parseFromString(clean, 'text/xml');
    const perr = doc.getElementsByTagName('parsererror')[0];
    if (perr || !doc.documentElement) {
      add(x.path, 'error', 'XML の書き方に誤りがあります' + (perr ? ' (' + String(perr.textContent || '').trim().split('\n')[0].slice(0, 120) + ')' : ''));
      flush(x.path, kinds, add);
      continue;
    }
    const rootEl = doc.documentElement;
    if (/^INDEX_/i.test(baseOf(x.path))) {
      const spec = leafText(rootEl, '適用要領基準');
      rootInfo.push({ path: x.path, spec, dtdVersion: rootEl.getAttribute('DTD_version') || '' });
      add(x.path, 'info', '適用要領基準 ' + (spec || '(書かれていません)') + (rootEl.getAttribute('DTD_version') ? '・DTD_version ' + rootEl.getAttribute('DTD_version') : ''));
    }
    const folderUp = up(dirOf(x.path));
    let refs = referenced.get(folderUp);
    if (!refs) referenced.set(folderUp, refs = new Set());
    const serials = new Map<string, number[]>();
    let media = NaN, mediaAll = NaN;
    walk(rootEl, el => {
      const name = el.localName || el.nodeName;
      const kids = Array.from(el.children);
      const leaf = !kids.length;
      const v = leaf ? (el.textContent || '').trim() : '';
      // DTD の必須
      const d = dtd ? dtd.get(name) : null;
      if (d) for (const r of d.required) {
        const k = kids.find(c => (c.localName || c.nodeName) === r);
        if (!k) note('error:req', '必須の項目 <' + r + '> がありません (<' + name + '> の中)');
        else if (!k.children.length && !(k.textContent || '').trim() && dtd!.get(r)?.pcdata) note('warn:empty', '必須の項目 <' + r + '> が空です');
      }
      if (!leaf || !v) return;
      if (DATE_TAG.test(name) && !validDate(v)) note('warn:date', '<' + name + '> の日付 「' + v + '」 が CCYY-MM-DD の形ではありません');
      if (HANKANA.test(v)) note('warn:kana', '<' + name + '> に半角カナがあります (「' + v.slice(0, 30) + '」)');
      if (IZON.test(v)) note('warn:izon', '<' + name + '> に機種依存文字があります (「' + (v.match(IZON) || [''])[0] + '」)');
      if (name === 'シリアル番号' && el.parentElement) {
        const n = Number(v);
        const pk = el.parentElement.localName || el.parentElement.nodeName;
        if (Number.isInteger(n)) { let a = serials.get(pk); if (!a) serials.set(pk, a = []); a.push(n); }
      }
      if (name === 'メディア番号') media = Number(v);
      if (name === 'メディア総枚数') mediaAll = Number(v);
      if (/フォルダ名$/.test(name)) for (const seg of v.replace(/\\/g, '/').split('/')) if (seg) declaredFolders.add(up(seg));
      if (/ファイル名$/.test(name) && v.includes('.')) {
        const fn = up(baseOf(v.replace(/\\/g, '/')));
        refs!.add(fn);
        const found = (byBase.get(fn) || []).some(p => p.startsWith(folderUp));
        if (!found) note('error:missing', '<' + name + '> に書かれたファイル ' + v + ' が、このフォルダの下にありません');
      }
    });
    for (const [pk, a] of serials) {
      const seen = new Set<number>(), dup = new Set<number>();
      for (const n of a) { if (seen.has(n)) dup.add(n); seen.add(n); }
      if (dup.size) note('warn:serial', '<' + pk + '> のシリアル番号が重なっています (' + Array.from(dup).slice(0, 5).join('・') + ')');
      const max = Math.max(...a);
      const lack: number[] = [];
      for (let i = 1; i <= max && lack.length < 6; i++) if (!seen.has(i)) lack.push(i);
      if (lack.length && max <= a.length * 2 + 10) note('warn:serial', '<' + pk + '> のシリアル番号に抜けがあります (' + lack.slice(0, 5).join('・') + (lack.length > 5 ? ' ほか' : '') + ')');
    }
    if (isFinite(media) && isFinite(mediaAll) && media > mediaAll) note('warn:media', 'メディア番号 ' + media + ' がメディア総枚数 ' + mediaAll + ' を超えています');
    flush(x.path, kinds, add);
  }

  // ---- 名前・置き場所 ----
  const folderSeen = new Set<string>();
  for (const p of inp.files) {
    const root = rootOf(p);
    if (!root) continue;
    const rel = p.slice(root.length);
    const segs = rel.split('/');
    const file = segs[segs.length - 1];
    const fileUp = up(file);
    // パスの長さ (根のフォルダ名から)
    const rootName = root.split('/').filter(Boolean).pop() || '';
    if ((rootName + '/' + rel).length > 255) add(p, 'error', 'パスが 255 文字を超えています (' + (rootName + '/' + rel).length + ' 文字)');
    // フォルダ名 (1 つのフォルダは 1 回だけ)
    let acc = root;
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      acc += seg + '/';
      if (folderSeen.has(acc)) continue;
      folderSeen.add(acc);
      const s = up(seg);
      const msgs: string[] = [];
      if (seg !== s || !/^[A-Z0-9_]+$/.test(s)) msgs.push('フォルダ名 ' + seg + ' に、半角英大文字・数字・_ 以外の文字があります');
      if (RESERVED.test(s)) msgs.push('フォルダ名 ' + seg + ' は Windows の予約語です');
      if (!inp.knownFolders.has(s) && !declaredFolders.has(s) && !/^(ORG|DRA|PIC|SUB|TEST|LOG|DATA)\d*$/.test(s)) msgs.push('フォルダ名 ' + seg + ' は要領に無く、管理ファイルにも書かれていません');
      for (const m of msgs) add(acc, 'warn', m);
    }
    // ファイル名
    const dot = fileUp.lastIndexOf('.');
    const base = dot >= 0 ? fileUp.slice(0, dot) : fileUp, ext = dot >= 0 ? fileUp.slice(dot + 1) : '';
    const inOrg = segs.slice(0, -1).some(s => /^(ORG\d*|OTHRS)$/i.test(s));
    const inIcon = segs.slice(0, -1).some(s => /^ICON$/i.test(s));
    if (file !== fileUp || !/^[A-Z0-9_\-]+(\.[A-Z0-9]+)?$/.test(fileUp)) add(p, 'warn', 'ファイル名に、半角英大文字・数字・_ 以外の文字があります');
    if (RESERVED.test(base)) add(p, 'error', 'ファイル名 ' + file + ' は Windows の予約語です');
    if (!inIcon && base.length > 8 && !/^INDEX_[A-Z]$/.test(base)) add(p, 'warn', 'ファイル名が 8 文字を超えています (' + base.length + ' 文字)');
    if (!inIcon && !inOrg && ext.length > 3) add(p, 'warn', '拡張子が 3 文字を超えています (' + ext + ')');
    // 管理ファイルに書かれていないファイル
    if (isManagementXml(p) || ext === 'DTD' || ext === 'XSL' || inIcon) continue;
    if (segs.length === 1) { add(p, 'warn', '成果品の根に、管理ファイル・DTD 以外のファイルがあります'); continue; }
    // 根より下の、管理ファイルのある一番近いフォルダ
    let owner: string | null = null;
    for (let i = segs.length - 1; i >= 1 && !owner; i--) {
      const f = up(root + segs.slice(0, i).join('/') + '/');
      if (referenced.has(f)) owner = f;
    }
    if (owner && !referenced.get(owner)!.has(fileUp)) add(p, 'warn', '管理ファイル (' + baseOf(owner.slice(0, -1)) + '.XML) に書かれていないファイルです');
  }
  return { findings, roots: rootInfo };
}

function flush(path: string, kinds: Map<string, string[]>, add: (p: string, l: SpecLevel, m: string) => void) {
  for (const [k, list] of kinds) {
    const level = k.split(':')[0] as SpecLevel;
    for (const m of list.slice(0, MAX_PER_KIND)) add(path, level, m);
    if (list.length > MAX_PER_KIND) add(path, level, '(同じ種類の指摘が、ほかに ' + (list.length - MAX_PER_KIND) + ' 件あります)');
  }
}
function walk(el: Element, f: (e: Element) => void) {
  f(el);
  for (const c of Array.from(el.children)) walk(c, f);
}
function leafText(el: Element, name: string): string {
  let out = '';
  walk(el, e => { if (!out && (e.localName || e.nodeName) === name && !e.children.length) out = (e.textContent || '').trim(); });
  return out;
}
export function validDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}
