// =================================================================================================
// 【追加 0.963】簡易整合確認 (第 1 段)。作者の依頼 (先送りしてきた実装候補_0956 の 6、改良案_0877 の B5、
// 電子納品チェックの実装可否検討 の段階 1 のうち、規則の表が要らないもの)。
//
// 公式の電子納品チェックシステムの代わりではない。開いた成果品の「まずい所」を早めに見つけるための簡易整合確認。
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
// 画面に触らない (結果は SpecFinding の並び)。
// 【変更 0.11011】管理ファイルの中身を見る所 (1 の全部と 2) と表 (住所コード・試験コード・図面のファイル名・JIS X 0208・DTD) は rust/kernels の
//   spec_xml.rs・spec_tables.rs (0.11342 までの TypeScript は tests/unit/ref/spec-check-ts/)。DOMParser は、XML の書き方の誤りの理由の字を出すときだけ使う
// 【変更 0.11012】3・4 と要領の版・直し方の文も rust/kernels の spec_names.rs。ここは部品を呼んで結果を並べるだけ
// =================================================================================================

import { bareXml } from './xml-prolog';
import { openKernels, takeResult, utf16Bytes, withKernels, type Placed } from './kernels';   // 【追加 0.11011】
import { SpecOp, specProbe } from './spec-probe';   // 【追加 0.11011】
import { xmlErrorText, xmlParserError } from './xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)

type SpecLevel = 'error' | 'warn' | 'info';
// 【変更 0.989】fix: 直し方の一文 (指摘の種類ごとの定型文。fixFor で付ける。無いものもある)
export interface SpecFinding { path: string; level: SpecLevel; msg: string; fix?: string; }
// encoding は XML 宣言に書かれた文字コードの名前 (無ければ null)。bom はファイルの先頭の BOM (【追加 0.967】無ければ null か省く)
export interface SpecXml { path: string; text: string; encoding: string | null; bom?: string | null; }
export interface SpecInput {
  files: string[];                       // 成果品の全ファイルの格納パス (区切りは /)
  xmls: SpecXml[];                       // 管理ファイルの中身 (isManagementXml のもの)
  dtds: Map<string, string>;             // DTD の格納パス (大文字) → 中身
  knownFolders: Set<string>;             // 要領に載っているフォルダ名 (大文字)
  unread?: { path: string; why: string }[];   // 【追加 0.967】読まなかった (大きすぎる・読めない) 管理ファイルと、その理由
  docs?: Map<SpecXml, Document>;          // 【追加 0.2141】解析した管理ファイルの控え (photo-check の photoPlan に同じ物を渡すと 2 回読まない)
}
export interface SpecResult { findings: SpecFinding[]; roots: { path: string; spec: string; dtdVersion: string }[]; }

/** 機種依存文字 (JIS X 0208 に無い字) の最初の 1 字。無ければ ''。【変更 0.11011】spec_tables.rs の machine_dep */
export function machineDependentChar(v: string): string { return specProbe<string>(SpecOp.MachineDep, v); }

// 【変更 0.11012】根・管理ファイルの名前の打ち間違い・管理ファイルか・要領の版・直し方の文・名前と置き場所・フォルダの中身は rust/kernels の
//   spec_names.rs (0.11011 までの TypeScript は tests/unit/ref/spec-check-ts/spec-check.ts)
/** 管理ファイルか (INDEX_*.XML (農林水産省の INDEX_MC・INDEX_EC のような 2 字も)、フォルダと同じ名前の XML、測量の SURV_xxx.XML、地質の COREPIC・GRNDTST・OTHRFLS.XML) */
export function isManagementXml(path: string): boolean { return specProbe<boolean>(SpecOp.IsMgmt, path); }
/** 成果品の根 (INDEX_C.XML・INDEX_D.XML・INDEX_MC.XML などのあるフォルダ。末尾は /) */
export function specRoots(files: string[]): string[] { return specList<string[]>(1, files); }

// ---- DTD (要素の宣言から、必須の子と葉を読む。【変更 0.11011】spec_tables.rs の parse_dtd_list) ---------------------------------
interface DtdElem { required: string[]; pcdata: boolean; }
/** DTD の要素の宣言から、必須の子要素と文字を持つか (#PCDATA) を読む */
export function parseDtd(text: string): Map<string, DtdElem> {
  const m = new Map<string, DtdElem>();
  for (const [name, required, pcdata] of specProbe<[string, string[], boolean][]>(SpecOp.Dtd, text)) m.set(name, { required, pcdata });
  return m;
}

// 長さ (u32、null は 0xFFFFFFFF) を前に付けて UTF-16 の字を並べる (spec_xml.rs の unpack)
function packU16(strs: (string | null)[]): Uint8Array {
  let n = 0;
  for (const s of strs) n += 2 + (s ? s.length : 0);
  const a = new Uint16Array(n);
  let i = 0;
  for (const s of strs) {
    if (s === null) { a[i++] = 0xFFFF; a[i++] = 0xFFFF; continue; }
    a[i++] = s.length >>> 16; a[i++] = s.length & 0xFFFF;
    for (let k = 0; k < s.length; k++) a[i++] = s.charCodeAt(k);
  }
  return new Uint8Array(a.buffer);
}
/** 字の並びを渡して引く (spec_xml.rs の spec_list) */
function specList<T>(op: number, strs: string[]): T {
  return withKernels((k, put) => {
    const b = put(packU16(strs));
    if (k.spec_list(op, b.ptr, b.len / 2) !== 0) throw new Error('spec_list ' + op);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as T;
  });
}
type Found = [string, SpecLevel, string, string?];   // [path, level, msg, fix]
interface SpecXmlRead { skip?: 1; data?: 1; broken?: 1; index?: { spec: string; ver: string }; notes: Found[] }
// 成果品のファイルの一覧と DTD を部品に 1 度だけ渡し、管理ファイルを 1 つずつ見る (end で放す)。
// 【変更 0.11012】部品はこの確かめのために起こす (openKernels)。0.11011 は共有の部品で、大きな管理ファイルを置いて部品が膨らむと起こし直され、会が消えた
function specSession(files: string[], dtds: Map<string, string>) {
  const k = openKernels();
  const call = <T>(f: (put: (b: Uint8Array) => Placed) => T): T => {   // バイト列を部品のメモリーに置いて f を呼び、終わったら置いた所を返す
    const placed: Placed[] = [];
    try {
      return f(b => { const ptr = k.alloc8(b.length) >>> 0; new Uint8Array(k.memory.buffer, ptr, b.length).set(b); const p = { ptr, len: b.length }; placed.push(p); return p; });
    } finally { for (const p of placed) k.free8(p.ptr, p.len); }
  };
  const json = <T>(rc: number, what: string): T => {   // 部品が書いた JSON を読む (rc が負なら例外)
    if (rc < 0) throw new Error(what);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as T;
  };
  const dl: string[] = [];
  for (const [key, v] of dtds) dl.push(key, v);
  const id = call(put => { const f = put(packU16(files)), d = put(packU16(dl)); return k.spec_begin(f.ptr, f.len / 2, d.ptr, d.len / 2); });
  return {
    /** 管理ファイルの名前の打ち間違い (根が無くても) と、読まなかった管理ファイル */
    head(known: Set<string>, unread: { path: string; why: string }[]): { roots: number; f: Found[] } {
      return call(put => {
        const kb = put(packU16([...known])), ub = put(packU16(unread.flatMap(u => [u.path, u.why])));
        return json(k.spec_head(id, kb.ptr, kb.len / 2, ub.ptr, ub.len / 2), 'spec_head');
      });
    },
    index(text: string) { call(put => { const b = put(utf16Bytes(text)); k.spec_index(id, b.ptr, text.length); }); },   // 管理ファイル (INDEX) の文字を部品に渡す
    xml(x: SpecXml): SpecXmlRead {   // 管理 XML 1 つを部品で読む
      return call(put => {
        const b = put(packU16([x.path, x.text, x.encoding ?? null, x.bom ?? null]));
        return json<SpecXmlRead>(k.spec_xml(id, b.ptr, b.len / 2), 'spec_xml');
      });
    },
    /** 名前・置き場所・フォルダの中身 (ファイル 5,000 個ごとに done = false で返る) */
    walk(): { done: boolean; f: Found[] } {
      const rc = k.spec_walk(id);
      return { done: rc === 1, f: json<Found[]>(rc, 'spec_walk') };
    },
    end() { k.spec_end(id); },   // 部品の中の物を放す
  };
}

// ---- 簡易整合確認 -------------------------------------------------------------------------------------
/** 成果品を簡易整合確認する (一度に全部) */
export function specCheck(inp: SpecInput): SpecResult {
  const g = specCheckSteps(inp);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}
/** 【追加 0.2141】簡易整合確認を少しずつ (管理ファイル 1 つ・ファイル 5,000 個ごとに yield。画面が止まらないように) */
export function* specCheckSteps(inp: SpecInput): Generator<void, SpecResult, void> {
  const findings: SpecFinding[] = [];
  const take = (list: Found[]) => { for (const [path, level, msg, fix] of list) findings.push(fix ? { path, level, msg, fix } : { path, level, msg }); };   // 部品が見つけたことを指摘の並びに足す
  const rootInfo: SpecResult['roots'] = [];
  const sess = specSession(inp.files, inp.dtds);
  try {
    // 管理ファイルの名前の打ち間違い (INDEX_C.XLM・INDEX-C.XML など。根が 1 つも無いときにも出す) と、大きすぎて読まなかった管理ファイル
    const h = sess.head(inp.knownFolders, inp.unread || []);
    take(h.f);
    if (!h.roots) return { findings, roots: rootInfo };
    // 分けて納めた成果品 (メディア総枚数が 2 以上) では、書かれたファイルがほかのメディアにあるかもしれない
    for (const x of inp.xmls) if (/^INDEX_/i.test(baseOf(x.path))) sess.index(x.text);
    for (const x of inp.xmls) {
      const r = sess.xml(x);
      if (r.skip || r.data) continue;   // 根の下でない・管理ファイルの形の名前でも LandXML
      if (r.broken) {
        // 理由の字はブラウザーの parsererror から (写真の確かめ (photo-check の photoPlan) と同じ解析を使い回す)
        const perr = xmlParserError(specDoc(x, inp.docs));
        const msg = 'XML の書き方に誤りがあります' + (perr ? ' (' + xmlErrorText(perr, 120) + ')' : '');   // 【変更 0.1931】0.1911 までは Chromium の英語の前置き「This page contains the following errors:」から出ていた (R1)
        take([[x.path, 'error', msg, fixFor(msg)]]);
        take(r.notes);
        continue;
      }
      if (r.index) rootInfo.push({ path: x.path, spec: r.index.spec, dtdVersion: r.index.ver });
      take(r.notes);
      yield;
    }
    // 名前・置き場所・フォルダの中身
    for (;;) {
      const r = sess.walk();
      take(r.f);
      if (r.done) break;
      yield;
    }
  } finally { sess.end(); }
  return { findings, roots: rootInfo };
}

const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);   // 道筋の最後の名前
/** 【追加 0.2141】管理ファイルを DOMParser で読む (前置きと既定の名前空間を外す)。docs を渡せば、同じ管理ファイルの 2 回目からは同じ解析を返す
 *  (簡易整合確認と写真の確かめ (photo-check) が同じ PHOTO.XML を読んでいた。写真 3 万枚で 1 回 1.2 秒) */
export function specDoc(x: SpecXml, docs?: Map<SpecXml, Document>): Document {
  let d = docs?.get(x);
  if (!d) { d = new DOMParser().parseFromString(bareXml(x.text, true), 'text/xml'); docs?.set(x, d); }
  return d;
}
/** CCYY-MM-DD のありうる日付か。【変更 0.11011】spec_tables.rs の valid_date */
export function validDate(v: string): boolean { return specProbe<boolean>(SpecOp.ValidDate, v); }
/** 発注年度の値を西暦の年に (「2025」「2025年度」。和暦や 2 桁は null)。【変更 0.11011】spec_tables.rs の fiscal_year */
export function fiscalYear(v: string): number | null { return specProbe<number | null>(SpecOp.FiscalYear, v); }
/** 【追加 0.989】管理ファイルの名前の打ち間違い (INDEX_C.XLM・INDEX-C.XML・INDEXC.XML・INDEX_C.XML.TXT など)。根の外も見る */
export function indexTypos(files: string[]): { path: string; msg: string }[] {
  return specList<[string, string][]>(2, files).map(([path, msg]) => ({ path, msg }));
}
/** 【追加 0.989】指摘の文の形から、直し方の一文 (表の上から最初に合ったもの。無ければ '') */
export function fixFor(msg: string): string { return specProbe<string>(SpecOp.FixFor, msg); }

// ---- 【追加 0.991】要領の版ごとの決まり (表と出典は spec_names.rs) -------------------------------------------------
export interface SpecEdition { label: string; folders: string[]; files: { path: string; what: string }[]; dtd: string; code: string; bimcimNames: boolean; }
/** 適用要領基準 (土木202303-01 など) の年月 (6 桁)。形が違えば '' */
export function specCode(spec: string): string { return specProbe<string>(SpecOp.SpecCode, String(spec || '')); }
/** DTD のファイル名 (パスでもよい) と、分かれば適用要領基準から要領の版。表に無ければ null */
export function specEdition(dtdName: string, spec = ''): SpecEdition | null { return specList<SpecEdition | null>(3, [String(dtdName || ''), spec]); }
/** 【追加 0.1109】適用要領基準・DOCTYPE の DTD・DTD_version の食い違い。無ければ '' */
export function specMismatch(dtdName: string, spec: string, dtdVersion: string): string { return specList<string>(4, [String(dtdName || ''), spec, dtdVersion]); }

// ---- 【削除 0.1062】0.1044 の写真の中身の簡易整合確認 (photoFindings・photoDates・workPeriod) は common/photo-check の photoSpecFindings にまとめた
// ---- 【追加 0.1044】PDF の簡易整合確認 (#21)。保護・フォントの埋め込み・しおり (報告書) を、PdfFacts の拾った事実から ---------------
export interface PdfFact { path: string; encrypted: boolean; fonts: number; fontFiles: number; outlines: boolean; compressed: boolean; fontsMissing?: number; }
// PDF の保護・書体の埋め込み・しおりの確かめの結果を所見にする
export function pdfFindings(pdfs: PdfFact[]): SpecFinding[] {
  const out: SpecFinding[] = [];
  for (const p of pdfs) {
    // 【変更 0.1061】保護 (暗号化・パスワード・権限) と報告書のしおりは、PDFium で開いて確かめる (pdfSpecFindings) ので、ここではフォントの埋め込みだけを見る
    // 圧縮された部分 (オブジェクトストリーム) があると、そこにある印は見えないので、埋め込みは言わない
    // 【変更 0.3951】数は埋め込まれていないフォントの数 (fontsMissing) で。0.3941 までは /Type /Font の数で、Type0 と中の CID フォントを 2 つと数えていた
    if (!p.compressed && p.fonts > 0 && p.fontFiles === 0) out.push({ path: p.path, level: 'warn', msg: 'PDF のフォントが埋め込まれていません (' + (p.fontsMissing || p.fonts) + ' 個)' });
    // 【追加 0.3951】埋め込んだフォントと埋め込んでいないフォントが混ざったもの (0.3941 までは /FontFile が 1 つあれば言わなかった)
    else if (!p.compressed && p.fontFiles > 0 && (p.fontsMissing ?? 0) > 0) out.push({ path: p.path, level: 'warn', msg: 'PDF のフォントが埋め込まれていません (' + p.fontsMissing + ' 個。ほかは埋め込み済み)' });
  }
  for (const f of out) f.fix = fixFor(f.msg);
  return out;
}
// =================================================================================================
// 【追加 0.1061】PDF の確かめ (他の電子納品ビューアにある機能_1011 の B1、通しの実装計画の #12b)。PDFium で開いて分かったことから指摘を作る。
// 国の電子納品チェックシステムの PDF のチェック (パスワード・印刷や変更などの制限・報告書のしおり) と同じ観点。読むのは呼ぶ側 (spec-check-view)。
//   needPassword … 開くのにパスワードが要った。revision … 暗号化の版 (暗号化していなければ -1)。perms … 許可のビット (/P)
//   outline … しおりの数。pages … ページ数
// しおりは、業務の報告書 (REPORT フォルダの直下) の 2 ページ以上の PDF だけを見る (要領で報告書にしおりを付けることになっているもの)
export interface SpecPdfInfo { needPassword?: boolean; revision?: number; perms?: number; outline?: number; pages?: number }
const PDF_PERMS: [number, string][] = [[0x4, '印刷'], [0x8, '変更'], [0x10, '内容の写し (コピー)'], [0x20, '注釈の追加'], [0x100, 'フォームの入力'],
  [0x200, '読み上げなどのための内容の取り出し'], [0x400, 'ページの組み立て'], [0x800, '高い品質での印刷']];
// PDFium で開いた PDF の情報 (パスワード・権限・しおり) から所見を作る
export function pdfSpecFindings(path: string, info: SpecPdfInfo): SpecFinding[] {
  const out: SpecFinding[] = [];
  if (info.needPassword) {
    out.push({ path, level: 'error', msg: '開くのにパスワードが要る PDF です', fix: 'パスワード (セキュリティ) を設定しないで PDF を作り直してください' });
    return out;
  }
  if (typeof info.revision === 'number' && info.revision >= 0) {
    const perms = typeof info.perms === 'number' ? info.perms >>> 0 : 0xFFFFFFFF;
    const denied = PDF_PERMS.filter(([bit]) => !(perms & bit)).map(([, name]) => name);
    out.push(denied.length
      ? { path, level: 'warn', msg: 'セキュリティが設定され、' + denied.join('・') + 'が禁止されています', fix: 'セキュリティ (権限のパスワード) を外して PDF を作り直してください' }
      : { path, level: 'warn', msg: 'セキュリティ (暗号化) が設定されています (禁止されている操作はありません)', fix: 'セキュリティを外して PDF を作り直してください' });
  }
  const segs = path.toUpperCase().split('/');
  if (segs.length >= 2 && segs[segs.length - 2] === 'REPORT' && (info.pages || 0) >= 2 && info.outline === 0) {   // REPORT の直下だけ (ORG の原本は見ない)
    out.push({ path, level: 'warn', msg: '報告書の PDF にしおりがありません', fix: '章・節などの見出しにしおり (ブックマーク) を付けてください' });
  }
  return out;
}
