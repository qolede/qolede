// 【0.11011】凍結: 0.11342 の src/common/spec-check.ts (簡易整合確認の管理ファイルの中身を rust/kernels の spec_xml.rs・spec_tables.rs に移す前)。突き合わせ (wasm-kernels-spec.test.ts) の答え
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
// 画面に触らない (結果は SpecFinding の並び)。DOMParser だけを使う。
// =================================================================================================

import { LG_CODES_AS_OF, lgName } from './lg-codes';   // 【追加 0.1066】
import { SOIL_TEST_CODES, SOIL_TEST_RENAMED, soilStdKey } from './soil-test-codes';   // 【追加 0.1192】
import { CAD_EXTS, CAD_FOLDER, CAD_RASTER_EXTS, cadKindName, cadName, cadNameIssues } from './cad-name';   // 【追加 0.1189】(0.1190 cadName・cadKindName)
import { bareXml, xmlPrologEnd } from '../../../../src/common/text/xml-prolog';
import { xmlErrorText, xmlParserError } from '../../../../src/common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { SJIS_WHATWG } from '../sjis-whatwg';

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

const MAX_PER_KIND = 20;
const SPEC_STEP_ELEMS = 20000, SPEC_STEP_FILES = 5000;   // 【追加 0.2141】specCheckSteps の区切り (要素・ファイルの数)   // 1 つの管理ファイルで、同じ種類の指摘を並べる数 (超えた分は「ほか n 件」)
const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/;
const DATE_TAG = /(年月日|開始日|終了日|日付)$/;
const HANKANA = /[｡-ﾟ]/;
// 機種依存文字: 丸数字・ローマ数字・括弧付き・単位の組文字 (①・Ⅰ・㈱・㎝ など)
const IZON = /[①-⓿Ⅰ-ⅿ㈠-㉟㊀-㏿]/;
// 【追加 0.967】JIS X 0208 の文字の集まり (Shift_JIS の 1〜8 区・16〜84 区を、ブラウザーの Shift_JIS の読みで文字にしたもの)。
// 上の IZON は範囲で見るので、NEC 特殊文字の残り (№・℡・∑・∮・∟・⊿・〝・〟)、IBM 拡張文字 (髙・﨑・德 など)、外字、Shift_JIS で
// 書けない文字 (UTF-8 の管理ファイルの 𠮷・✓ など) を見落としていた。ASCII と半角カナ (HANKANA で別に見る) のほかで、この集まりに無い字を機種依存文字とする
let jisSet: Set<number> | null = null;
// JIS X 0208 で書ける文字の集まりを作る (Shift_JIS の 2 バイト文字を全部解いて)
function jisX0208(): Set<number> {
  if (jisSet) return jisSet;
  const set = new Set<number>();
  const dec = SJIS_WHATWG;   // 【凍結】Node の TextDecoder('shift_jis') (ICU) はブラウザーと違うので WHATWG の読み
  const leads: number[] = [];
  for (let b = 0x81; b <= 0x84; b++) leads.push(b);      // 1〜8 区
  for (let b = 0x88; b <= 0x9F; b++) leads.push(b);      // 16〜62 区
  for (let b = 0xE0; b <= 0xEA; b++) leads.push(b);      // 63〜84 区
  const pair = new Uint8Array(2);
  for (const l of leads) for (let t = 0x40; t <= 0xFC; t++) {
    if (t === 0x7F) continue;
    pair[0] = l; pair[1] = t;
    const s = dec.decode(pair);
    if (s.length === 1 && s !== '\uFFFD') set.add(s.charCodeAt(0));
  }
  // 同じ符号を Unicode の別の字で表す組 (〜 と ～、‖ と ∥、− と －、¢ £ ¬ と全角、— と ―、¥ と \、‾ と ~)。どちらで書かれていても同じ字とする
  for (const [a, b] of [[0x301C, 0xFF5E], [0x2016, 0x2225], [0x2212, 0xFF0D], [0x00A2, 0xFFE0], [0x00A3, 0xFFE1], [0x00AC, 0xFFE2], [0x2014, 0x2015], [0x00A5, 0x005C], [0x203E, 0x007E]]) {
    if (set.has(a) || set.has(b) || b < 0x80) { set.add(a); set.add(b); }   // ¥ ‾ は JIS ローマ字の 5C・7E
  }
  return jisSet = set;
}
/** 機種依存文字 (JIS X 0208 に無い字) の最初の 1 字。無ければ '' */
export function machineDependentChar(v: string): string {
  const m = v.match(IZON);
  if (m) return m[0];
  const jis = jisX0208();
  for (const ch of v) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80 || (c >= 0xFF61 && c <= 0xFF9F)) continue;   // ASCII・半角カナ
    if (!jis.has(c)) return ch;
  }
  return '';
}
const SJIS_NAME = /^(shift_jis|shift-jis|sjis|x-sjis|windows-31j|cp932|ms_kanji)$/i;

const up = (s: string) => s.toUpperCase();
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
/** 管理ファイルか (INDEX_*.XML (【変更 0.2951】農林水産省の INDEX_MC・INDEX_EC のような 2 字も)、フォルダと同じ名前の XML、測量の SURV_xxx.XML、地質の COREPIC・GRNDTST・OTHRFLS.XML) */
// 【変更 0.964】測量 (SURV_xxx.XML) と地質・土質調査 (COREPIC.XML・GRNDTST.XML・OTHRFLS.XML) の管理ファイルも読む (ツリーの
// delivery/xml-in-tree の見分けと同じ)。0.963 では読まなかったので、コア写真・試験・測量のファイルが全部「BORING.XML (SURVEY.XML) に
// 書かれていない」と出た (0.963 のレビュー D-1)
export function isManagementXml(path: string): boolean {
  const parts = path.split('/').filter(Boolean);
  const name = up(parts[parts.length - 1] || '');
  if (!name.endsWith('.XML')) return false;
  if (/^INDEX_[A-Z]{1,2}\.XML$/.test(name)) return true;
  if (/^SURV_[A-Z]{3}\.XML$/.test(name) || /^(COREPIC|GRNDTST|OTHRFLS)\.XML$/.test(name)) return true;
  return parts.length >= 2 && up(parts[parts.length - 2]) + '.XML' === name;
}
/** データの XML (LandXML) か。名前が管理ファイルの形 (LANDXML/LANDXML.XML など) でも、管理ファイルとしては見ない */
function isDataXml(text: string): boolean {
  // 【変更 0.1911】前置きは common/xml-prolog で飛ばす (先頭だけを見る。0.1910 までは本文全体を置き換えて、壊れた DOCTYPE で止まることがあった。RF1)
  return /^<(?:[\w.-]+:)?LandXML[\s>/]/i.test(text.slice(xmlPrologEnd(text)));
}
/** 成果品の根 (INDEX_C.XML・INDEX_D.XML・【変更 0.2951】農林水産省の INDEX_MC.XML・INDEX_EC.XML などのあるフォルダ。末尾は /) */
export function specRoots(files: string[]): string[] {
  return Array.from(new Set(files.filter(p => /^INDEX_[A-Z]{1,2}\.XML$/i.test(baseOf(p))).map(dirOf)));
}

// ---- DTD (要素の宣言から、必須の子と葉を読む) ------------------------------------------------------
interface DtdElem { required: string[]; pcdata: boolean; }
// DTD の要素の宣言から、必須の子要素と文字を持つか (#PCDATA) を読む
export function parseDtd(text: string): Map<string, DtdElem> {
  const out = new Map<string, DtdElem>();
  const src = text.replace(/<!--[\s\S]*?-->/g, '');
  const re = /<!ELEMENT\s+([^\s>]+)\s+([\s\S]*?)>/g;
  for (const m of src.matchAll(re)) {
    const name = m[1], model = m[2].trim();
    const pcdata = /#PCDATA/.test(model);
    const required: string[] = [];
    // 一番外の並び (a, b?, c*, (d|e)) の、? と * の付かない名前だけを必須とする。選択 (|) や括弧の中は見ない
    const inner = model.replace(/^\(/, '').replace(/\)[?*+]?$/, '');
    // 【修正 0.964】並び全体に ? か * が付く ((a, b)* など) ときは、どれも必須ではない。0.963 では外して読み、空の要素を
    // 「必須の項目がありません」とした (0.963 のレビュー D-7)。パラメーター実体 (%x;) は名前とみなさない
    const optionalGroup = /\)[?*]$/.test(model);
    if (!pcdata && !optionalGroup && !/^(EMPTY|ANY)$/.test(model)) {
      let depth = 0, cur = '';
      const items: string[] = [];
      for (const ch of inner) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) { items.push(cur.trim()); cur = ''; } else cur += ch;
      }
      if (cur.trim()) items.push(cur.trim());
      if (!(items.length === 1 && items[0].includes('|')))
        for (const it of items) if (/^[^\s()|?*,%]+\+?$/.test(it)) required.push(it.replace(/\+$/, ''));
    }
    out.set(name, { required, pcdata });
  }
  return out;
}

// ---- 簡易整合確認 -------------------------------------------------------------------------------------
export function specCheck(inp: SpecInput): SpecResult {
  const it = specCheckSteps(inp);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
/** 【追加 0.2141】specCheck を区切って進める形 (44 回目のレビュー、速さ)。yield のところで呼ぶ側が手を離してよい (画面を止めない)。
 *  区切りは、管理ファイル 1 つの後・管理ファイルの要素 SPEC_STEP_ELEMS 個ごと・ファイル SPEC_STEP_FILES 個ごと。
 *  0.2140 までは成果品を開いた後に 1 つのタスクで全部を見て、写真 3 万枚の成果品では画面が 3〜4 秒 (写真の確かめの段取りと合わせて 6〜7 秒) 止まった。
 *  結果は区切らずに回したとき (specCheck) と同じ */
export function* specCheckSteps(inp: SpecInput): Generator<void, SpecResult, void> {
  const findings: SpecFinding[] = [];
  // 見つけたことを足す (直し方の案内があれば付ける)
  const add = (path: string, level: SpecLevel, msg: string) => { const fix = fixFor(msg); findings.push(fix ? { path, level, msg, fix } : { path, level, msg }); };
  const roots = specRoots(inp.files);
  const rootInfo: SpecResult['roots'] = [];
  // 【追加 0.989】管理ファイルの名前の打ち間違い (INDEX_C.XLM・INDEX-C.XML など)。根が 1 つも無いときにも出す
  for (const t of indexTypos(inp.files)) add(t.path, 'error', t.msg);
  if (!roots.length) return { findings, roots: rootInfo };
  // パスがどの根 (管理ファイルのある所) の下か (いちばん深い根)
  const rootOf = (p: string) => roots.filter(r => p.startsWith(r)).sort((a, b) => b.length - a.length)[0] || null;
  const filesUp = new Set(inp.files.map(up));
  const byBase = new Map<string, string[]>();   // ファイル名 (大文字) → 格納パス (大文字)
  for (const p of filesUp) { const b = baseOf(p); let a = byBase.get(b); if (!a) byBase.set(b, a = []); a.push(p); }
  // フォルダの下のファイルの名前 (大文字) を、フォルダ (大文字、末尾 /) ごとに
  const declaredFolders = new Set<string>();      // 管理ファイルに書かれたフォルダ名 (大文字)
  const orgFolders = new Set<string>();           // 【追加 0.964】…オリジナルファイルフォルダ名 に書かれたフォルダ (拡張子の長さを見ない)
  const dataXml = new Set<string>();              // 【追加 0.964】管理ファイルの形の名前でも LandXML だったもの (格納パス、大文字)
  // 【追加 0.964】分けて納めた成果品 (メディア総枚数が 2 以上) では、書かれたファイルがほかのメディアにあるかもしれない (0.963 のレビュー D-6)
  let split = false;
  for (const x of inp.xmls) if (/^INDEX_/i.test(baseOf(x.path))) { const m = /<メディア総枚数>\s*(\d+)\s*</.exec(x.text); if (m && +m[1] > 1) split = true; }
  const referenced = new Map<string, Set<string>>();   // 管理ファイルのフォルダ (大文字) → 書かれたファイル名 (大文字)
  const editions = new Map<string, SpecEdition>();     // 【追加 0.991】成果品の根 → DTD から分かった要領の版
  // 【追加 0.2951】官庁営繕の成果品の根 (INDEX_C.XML の DTD が IDXC_B04.DTD などの IDXC_B)。営繕工事電子納品要領の図面のファイル名は
  //   8 文字以内・半角英大文字・数字・_ の決まりだけ (例 DRAW008.P21) で、土木の CAD 製図基準の形 (001D0PL1-平面図.P21) は求めない。
  //   0.2401 までは営繕の図面すべてに「CAD 製図基準の形に合いません」の注意が出た
  const eizenRoots = new Set<string>();

  // 【追加 0.967】大きすぎて (SPEC_XML_BYTES を超える) 読まなかった・読めなかった管理ファイルを知らせる。0.966 までは黙って飛ばし、
  // その管理ファイルの指摘も、書かれていないファイルの指摘も出ないまま「誤り 0」と見えた (写真 3 万枚ほどの PHOTO.XML は 20 MB を超える)
  for (const u of inp.unread || []) if (rootOf(u.path)) add(u.path, 'warn', '管理ファイルを簡易整合確認で読んでいません (' + u.why + ')。この管理ファイルの項目と、書かれたファイルの有無は見ていません');
  for (const x of inp.xmls) {
    const root = rootOf(x.path);
    if (!root) continue;
    if (!/^INDEX_/i.test(baseOf(x.path)) && isDataXml(x.text)) { dataXml.add(up(x.path)); continue; }
    const kinds = new Map<string, string[]>();
    const note = (kind: string, msg: string) => { let a = kinds.get(kind); if (!a) kinds.set(kind, a = []); a.push(msg); };
    // 文字コードの宣言
    // 【変更 0.967】宣言が無い・宣言に encoding が無い (XML の決まりでは UTF-8 とみなされる)・先頭に BOM がある (中身が UTF-8 か UTF-16) ことも知らせる。
    // 0.966 までは宣言の encoding が Shift_JIS 以外のときだけ知らせ、宣言の無い管理ファイルや、encoding="UTF-16" の宣言 (名前を読み取りに
    // 使わないので null になっていた) は何も出なかった
    const decl = /^\uFEFF?\s*<\?xml\b([^?]*)\?>/.exec(x.text);
    const declEnc = decl ? (/\bencoding\s*=\s*["']([^"']*)["']/.exec(decl[1]) || [])[1] || null : null;
    const enc = (x.encoding || declEnc || '').trim();
    if (!decl && !x.encoding) note('warn:enc', 'XML 宣言 (<?xml version="1.0" encoding="Shift_JIS"?>) がありません');
    else if (!enc) note('warn:enc', 'XML 宣言に文字コード (encoding) が書かれていません (XML の決まりでは UTF-8 とみなされます)');
    else if (!SJIS_NAME.test(enc)) note('warn:enc', '文字コードの宣言が Shift_JIS ではありません (' + enc + ')');
    else if (x.bom) note('warn:enc', '宣言は Shift_JIS ですが、先頭に ' + x.bom.toUpperCase() + ' の BOM があります (中身は ' + x.bom.toUpperCase() + ')');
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
    const doc = specDoc(x, inp.docs);   // 【変更 0.2141】写真の確かめ (photo-check の photoPlan) と同じ解析を使い回す
    const perr = xmlParserError(doc);
    if (perr || !doc.documentElement) {
      add(x.path, 'error', 'XML の書き方に誤りがあります' + (perr ? ' (' + xmlErrorText(perr, 120) + ')' : ''));   // 【変更 0.1931】0.1911 までは Chromium の英語の前置き「This page contains the following errors:」から出ていた (R1)
      flush(x.path, kinds, add);
      continue;
    }
    const rootEl = doc.documentElement;
    if (/^INDEX_/i.test(baseOf(x.path))) {
      const spec = leafText(rootEl, '適用要領基準');
      rootInfo.push({ path: x.path, spec, dtdVersion: rootEl.getAttribute('DTD_version') || '' });
      // 【変更 0.991】DTD のファイル名から要領の版が分かれば、その版の決まりでも見る (specEdition)
      // 【変更 0.2951】版の決まり (国交省の工事・業務の要領) は INDEX_C・INDEX_D だけに当てる。農林水産省の機械設備・電気通信設備の
      //   工事 (INDEX_MC.XML・INDEX_EC.XML) は 0.2401 まで根と見なさず、簡易整合確認が何も見なかった
      const cd = /^INDEX_[CD]\.XML$/i.test(baseOf(x.path));
      if (cd && dt && dirOf(x.path) === root && /^IDXC_B\d*\.DTD$/i.test(dt[1].replace(/^.*[\\/]/, ''))) eizenRoots.add(root);
      const ed = cd && dt && dirOf(x.path) === root ? specEdition(dt[1], spec) : null;   // 【変更 0.1109】適用要領基準も見る
      if (ed) editions.set(root, ed);
      const mis = cd && dt ? specMismatch(dt[1], spec, rootEl.getAttribute('DTD_version') || '') : '';   // 【追加 0.1109】
      if (mis) add(x.path, 'warn', mis);
      add(x.path, 'info', '適用要領基準 ' + (spec || '(書かれていません)') + (rootEl.getAttribute('DTD_version') ? '・DTD_version ' + rootEl.getAttribute('DTD_version') : '') + (ed ? ' (' + ed.label + ' のフォルダ構成でも見ています)' : ''));
    }
    const folderUp = up(dirOf(x.path));
    let refs = referenced.get(folderUp);
    if (!refs) referenced.set(folderUp, refs = new Set());
    const serials = new Map<string, number[]>();
    let media = NaN, mediaAll = NaN;
    // 【追加 0.1190】図面管理ファイルで足した図面種類の略語 (<追加図面種類…> の 2 字)
    const extraKinds = new Set<string>();
    // 【変更 0.2141】文字 (textContent) は、名前の合う葉だけで取る。0.2140 は要素ごとに取り、根では管理ファイルの文字全部をつないだ
    //   (写真 3 万枚の PHOTO.XML で 0.8 秒)
    walk(rootEl, el => { if (el.firstElementChild || !/追加図面種類/.test(el.localName || el.nodeName)) return; const t = (el.textContent || '').trim(); if (/^[0-9A-Z]{2}$/.test(t)) extraKinds.add(t); });
    yield;
    // 管理ファイルの XML の要素を順に見て、項目の値と必須の項目を調べる
    const visit = (el: Element) => {
      const name = el.localName || el.nodeName;
      const leaf = !el.firstElementChild;   // 【変更 0.2141】子の並び (Array.from(el.children)) は、DTD で必須の項目を見るときだけ作る
      const v = leaf ? (el.textContent || '').trim() : '';
      // DTD の必須
      const d = dtd ? dtd.get(name) : null;
      const kids = d && d.required.length ? Array.from(el.children) : [];
      if (d) for (const r of d.required) {
        const k = kids.find(c => (c.localName || c.nodeName) === r);
        if (!k) note('error:req', '必須の項目 <' + r + '> がありません (<' + name + '> の中)');
        else if (!k.firstElementChild && !(k.textContent || '').trim() && dtd!.get(r)?.pcdata) note('warn:empty', '必須の項目 <' + r + '> が空です');
      }
      // 【追加 0.1190】図面管理ファイルの 図面情報: 図面番号と、図面ファイル名の先頭 3 字 (CAD 製図基準 1-5-2) の食い違い。完成図の改訂履歴。
      // 図面種類の略語が基準の表にも 追加図面種類 にも無いもの
      if (name === '図面情報') {
        const fn = baseOf(leafText(el, '図面ファイル名').replaceAll('\\', '/')), no = leafText(el, '図面番号').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
        const n = fn ? cadName(fn) : null;
        if (n) {
          if (/^\d{1,3}$/.test(no) && Number(no) !== Number(n.number)) note('warn:cadno', '<図面番号> 「' + no + '」 と図面ファイル名 ' + fn + ' の図面番号 (先頭の 3 字 ' + n.number + ') が合いません');
          if (/DRAWINGF\/$/.test(folderUp) && n.rev !== 'Z') note('info:cadrev', '完成図 ' + fn + ' の改訂履歴が ' + n.rev + ' です (CAD 製図基準では最終成果は Z)');
          if (!cadKindName(n.kind, /(^|\/)BORING\//.test(folderUp)) && !extraKinds.has(n.kind)) note('info:cadkind', '図面ファイル名 ' + fn + ' の図面種類 ' + n.kind + ' が、CAD 製図基準の表にも <追加図面種類> にもありません');
        }
      }
      // 【追加 0.1192】地質の試験コード (土質試験及び地盤調査管理ファイル)。要領 R8.2 の表 4-2〜4-6 に無いコード、表と違う規格・基準の番号
      if (name === '試験コード' && leaf && v && /(^|\/)BORING\//.test(folderUp)) {
        const code = v.toUpperCase(), row = SOIL_TEST_CODES[code];
        if (!row) note('warn:soilcode', '<試験コード> 「' + v + '」 が、地質・土質調査成果電子納品要領 R8.2 の試験コードの表にありません');
        else {
          const sib = (t: string) => { const p = el.parentElement; const k = p ? Array.from(p.children).find(c => (c.localName || c.nodeName) === t) : null; return k ? (k.textContent || '').trim() : ''; };
          for (const [t, want] of [['規格番号', row[1]], ['基準番号', row[2]]] as const) {
            const got = sib(t);
            if (got && want && soilStdKey(got) && soilStdKey(got) !== soilStdKey(want)) note('warn:soilstd', '<' + t + '> 「' + got + '」 が、試験コード ' + code + ' (' + row[0] + ') の ' + want + ' と合いません');
          }
          const nm = sib('試験名称');
          if (SOIL_TEST_RENAMED[code] && nm && nm.includes(SOIL_TEST_RENAMED[code].slice(0, 6))) note('info:soilcode', '試験コード ' + code + ' は、R8.2 の正誤表 (2026-09-04) で「' + SOIL_TEST_RENAMED[code] + '」を消し、「' + row[0] + '」のコードになりました');
        }
      }
      if (!leaf || !v) return;
      if (DATE_TAG.test(name) && !validDate(v)) note('warn:date', '<' + name + '> の日付 「' + v + '」 が CCYY-MM-DD の形ではありません');
      if (HANKANA.test(v)) note('warn:kana', '<' + name + '> に半角カナがあります (「' + v.slice(0, 30) + '」)');
      const iz = machineDependentChar(v);   // 【変更 0.967】IBM 拡張文字 (髙・﨑 など)・NEC 特殊文字の残り・Shift_JIS で書けない字も
      if (iz) note('warn:izon', '<' + name + '> に機種依存文字があります (「' + iz + '」)');
      // 【変更 0.964】打合せ簿の 関連資料 のシリアル番号 (写真など、ほかの資料の番号) は、連番として見ない (0.963 のレビュー D-2)
      const inRelated = closestName(el, '関連資料');
      if (name === 'シリアル番号' && el.parentElement && !inRelated) {
        const n = Number(v);
        const pk = el.parentElement.localName || el.parentElement.nodeName;
        if (Number.isInteger(n)) { let a = serials.get(pk); if (!a) serials.set(pk, a = []); a.push(n); }
      }
      if (name === 'メディア番号') media = Number(v);
      if (name === 'メディア総枚数') mediaAll = Number(v);
      // 【変更 0.964】…フォルダ名称 (図面の 追加サブフォルダ名称 など) もフォルダ名として集める (0.963 のレビュー D-3)
      if (/フォルダ名(称)?$/.test(name)) for (const seg of v.replaceAll('\\', '/').split('/')) if (seg) {
        declaredFolders.add(up(seg));
        if (/オリジナルファイルフォルダ名(称)?$/.test(name)) orgFolders.add(up(seg));
      }
      if (/ファイル名$/.test(name) && v.includes('.')) {
        const fn = up(baseOf(v.replaceAll('\\', '/')));
        refs!.add(fn);
        // 【変更 0.964】関連資料 (打合せ簿から図面などを名指しする) は、成果品の中のどこかにあればよい (0.963 のレビュー D-2)
        const where = inRelated ? up(root) : folderUp;
        const found = (byBase.get(fn) || []).some(p => p.startsWith(where));
        if (!found) {
          if (split) note('warn:missing', '<' + name + '> に書かれたファイル ' + v + ' が、このメディアにありません (ほかのメディアにあるかもしれません)');
          else note('error:missing', '<' + name + '> に書かれたファイル ' + v + ' が、' + (inRelated ? '成果品の中に' : 'このフォルダの下に') + 'ありません');
        }
      }
    };
    let seenEls = 0;
    for (let el: Element | null = rootEl; el; el = nextInTree(el, rootEl)) {   // 【変更 0.2141】walk と同じ順 (前から・親が先)。区切って進める
      visit(el);
      if (++seenEls % SPEC_STEP_ELEMS === 0) yield;
    }
    if (/^INDEX_[CD]\.XML$/i.test(baseOf(x.path))) indexValues(rootEl, note);   // 【追加 0.989】INDEX_C・INDEX_D の中身どうしの整合
    for (const [pk, a] of serials) {
      const seen = new Set<number>(), dup = new Set<number>();
      for (const n of a) { if (seen.has(n)) dup.add(n); seen.add(n); }
      if (dup.size) note('warn:serial', '<' + pk + '> のシリアル番号が重なっています (' + Array.from(dup).slice(0, 5).join('・') + ')');
      let max = 0, min = Infinity;   // 【修正 0.966】Math.max(...a) は番号が十数万を超えると RangeError になる
      for (const n of a) { if (n > max) max = n; if (n < min) min = n; }
      // 【変更 0.1321】分けて納めた成果品 (メディア総枚数が 2 以上) では、2 枚目からのメディアの番号は前のメディアの続き (501〜 など) から
      // 始まるので、いちばん小さい番号から数える。0.1301 までは 1 から数え、2 枚目の PHOTO.XML に「抜けがあります (1・2・3・4・5 ほか)」と
      // 出た (0.964 の D-8 の見直し。18 回目のレビューの R3)。1 枚で納めたものは今までどおり 1 から数える
      const from = split && Number.isFinite(min) ? Math.max(1, min) : 1;
      const lack: number[] = [];
      for (let i = from; i <= max && lack.length < 6; i++) if (!seen.has(i)) lack.push(i);
      if (lack.length && max - from + 1 <= a.length * 2 + 10) note('warn:serial', '<' + pk + '> のシリアル番号に抜けがあります (' + lack.slice(0, 5).join('・') + (lack.length > 5 ? ' ほか' : '') + ')');
    }
    if (Number.isFinite(media) && Number.isFinite(mediaAll) && media > mediaAll) note('warn:media', 'メディア番号 ' + media + ' がメディア総枚数 ' + mediaAll + ' を超えています');
    flush(x.path, kinds, add);
    yield;
  }

  // ---- 名前・置き場所 ----
  const folderSeen = new Set<string>();
  // 【追加 0.964】ファイルの名前の指摘は、同じフォルダの同じ種類を MAX_PER_KIND 件まで並べ、残りはフォルダに件数だけ出す。
  // 0.963 では写真 3 万枚の名前が全部小文字だと 3 万行になり、一覧を開くのに 30 秒ほど止まった (0.963 のレビュー D-5)
  const perFolder = new Map<string, { n: number; level: SpecLevel; dir: string; kind: string }>();
  const addFile = (path: string, level: SpecLevel, kind: string, msg: string) => {
    const dir = dirOf(path), k = dir + '\n' + kind;
    let c = perFolder.get(k);
    if (!c) perFolder.set(k, c = { n: 0, level, dir, kind });
    if (++c.n <= MAX_PER_KIND) add(path, level, msg);
  };
  let seenFiles = 0;
  for (const p of inp.files) {
    if (++seenFiles % SPEC_STEP_FILES === 0) yield;
    const root = rootOf(p);
    if (!root) continue;
    const rel = p.slice(root.length);
    const segs = rel.split('/');
    const file = segs[segs.length - 1];
    const fileUp = up(file);
    // パスの長さ (根のフォルダ名から)
    const rootName = root.split('/').filter(Boolean).pop() || '';
    if ((rootName + '/' + rel).length > 255) addFile(p, 'error', 'path', 'パスが 255 文字を超えています (' + (rootName + '/' + rel).length + ' 文字)');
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
      if (!inp.knownFolders.has(s) && !declaredFolders.has(s) && !inBimcim(segs.slice(0, i)) && !/^(ORG|DRA|PIC|SUB|TEST|LOG|DATA)\d*$/.test(s) && !/^(BRG|SIT)\d{4}$/.test(s)) msgs.push('フォルダ名 ' + seg + ' は要領に無く、管理ファイルにも書かれていません');
      for (const m of msgs) add(acc, 'warn', m);
    }
    // ファイル名
    const dot = fileUp.lastIndexOf('.');
    const base = dot >= 0 ? fileUp.slice(0, dot) : fileUp, ext = dot >= 0 ? fileUp.slice(dot + 1) : '';
    const inOrg = segs.slice(0, -1).some(s => /^(ORG\d*|OTHRS)$/i.test(s) || orgFolders.has(up(s)));
    // 【変更 0.964】BIM/CIM のフォルダ (BIMCIM) の下は、ICON と同じく 8.3 の名前の決まりを見ない (0.963 のレビュー D-3)
    const inIcon = segs.slice(0, -1).some(s => /^ICON$/i.test(s)) || inBimcim(segs.slice(0, -1));
    // 【追加 0.964】オンライン電子納品の ZIP の、PRODUCT の外のチェック結果 (chkres.pdf) は成果品の一部として見ない (0.963 のレビュー D-4)
    if (segs.length === 1 && fileUp === 'CHKRES.PDF') continue;
    // 【変更 0.1189】図面 (P21・P2Z・SFC・SFZ・SAF と、図面のフォルダの TIF・JPG) の名前は、要領の 8 字の決まりでなく CAD 製図基準の形
    // (common/delivery/cad-name) で見る。0.1188 までは基準どおりの 001C0PL1-全体平面図.P21 に「半角以外の文字」「8 文字を超えています」が出た
    const isCad = !eizenRoots.has(root) && (CAD_EXTS.has(ext) || (CAD_RASTER_EXTS.has(ext) && segs.slice(0, -1).some(s => CAD_FOLDER.test(s))));   // 【変更 0.2951】営繕は 8 文字の決まりで見る
    if (isCad) {
      if (file !== fileUp && /[a-z]/.test(file.slice(0, 8) + file.slice(file.lastIndexOf('.')))) addFile(p, 'warn', 'chars', 'ファイル名に、半角英大文字・数字・_ 以外の文字があります');
      for (const m of cadNameIssues(file, machineDependentChar)) addFile(p, 'warn', 'cad', m);
    } else {
      if (file !== fileUp || !/^[A-Z0-9_\-]+(\.[A-Z0-9]+)?$/.test(fileUp)) addFile(p, 'warn', 'chars', 'ファイル名に、半角英大文字・数字・_ 以外の文字があります');
      if (!inIcon && base.length > 8 && !/^INDEX_[A-Z]{1,2}$/.test(base)) addFile(p, 'warn', 'len', 'ファイル名が 8 文字を超えています (' + base.length + ' 文字)');
    }
    if (RESERVED.test(base)) addFile(p, 'error', 'reserved', 'ファイル名 ' + file + ' は Windows の予約語です');
    if (!inIcon && !inOrg && ext.length > 3) addFile(p, 'warn', 'ext', '拡張子が 3 文字を超えています (' + ext + ')');
    // 管理ファイルに書かれていないファイル
    if ((isManagementXml(p) && !dataXml.has(up(p))) || ext === 'DTD' || ext === 'XSL' || inIcon) continue;
    if (segs.length === 1) { addFile(p, 'warn', 'root', '成果品の根に、管理ファイル・DTD 以外のファイルがあります'); continue; }
    // 根より下の、管理ファイルのある一番近いフォルダ
    // 【変更 0.964】その上の管理ファイル (根の INDEX_C.XML を含む) に書かれていれば、書かれたものとする (特記仕様書のオリジナル
    // ファイルは DRAWINGS/SPEC にあり、INDEX_C.XML に書く。0.963 のレビュー D-3)
    let owner: string | null = null, written = false;
    for (let i = segs.length - 1; i >= 0; i--) {
      const f = up(root + segs.slice(0, i).join('/') + (i ? '/' : ''));
      const r = referenced.get(f);
      if (!r) continue;
      if (i >= 1 && !owner) owner = f;
      if (r.has(fileUp)) { written = true; break; }
    }
    // 【追加 0.1044】版の決まりで名前の決まったファイル (工事 R8.2 の REGISTER/PRE-PIC.JPG・POST-PIC.JPG) は管理ファイルに書かないので、書かれていないとは言わない (#7)
    const edNow = editions.get(root);
    if (edNow?.files.some(f => up(f.path) === up(p.slice(root.length)))) continue;
    if (owner && !written) addFile(p, 'warn', 'unlisted', '管理ファイル (' + baseOf(owner.slice(0, -1)) + '.XML) に書かれていないファイルです');
  }
  for (const c of perFolder.values()) if (c.n > MAX_PER_KIND)
    add(c.dir, c.level, '(このフォルダのファイルに、同じ種類の指摘がほかに ' + (c.n - MAX_PER_KIND) + ' 件あります)');
  for (const root of roots) folderContents(root, inp.files.filter(p => rootOf(p) === root), add, editions.get(root) || null, inp.knownFolders);   // 【追加 0.989】
  return { findings, roots: rootInfo };
}

function flush(path: string, kinds: Map<string, string[]>, add: (p: string, l: SpecLevel, m: string) => void) {
  for (const [k, list] of kinds) {
    const level = k.split(':')[0] as SpecLevel;
    for (const m of list.slice(0, MAX_PER_KIND)) add(path, level, m);
    if (list.length > MAX_PER_KIND) add(path, level, '(同じ種類の指摘が、ほかに ' + (list.length - MAX_PER_KIND) + ' 件あります)');
  }
}
function closestName(el: Element, name: string): boolean {
  for (let p: Element | null = el.parentElement; p; p = p.parentElement) if ((p.localName || p.nodeName) === name) return true;
  return false;
}
/** BIM/CIM のフォルダ (BIMCIM) の下か (segs は根からのフォルダ名) */
function inBimcim(segs: string[]): boolean {
  return segs.some(s => /^BIMCIM$/i.test(s));
}
// 【変更 0.2141】子は兄弟のつながり (firstElementChild・nextElementSibling) でたどる。0.2140 は要素ごとに Array.from(el.children) を作り、
//   写真 3 万枚の PHOTO.XML (42 万要素) をたどるだけで 0.5 秒かかった (兄弟でたどると 0.04 秒)。順は同じ
function walk(el: Element, f: (e: Element) => void) {
  for (let e: Element | null = el; e; e = nextInTree(e, el)) f(e);
}
/** 【追加 0.2141】根 top の下を前から (親が先) たどったときの el の次。終わりなら null */
export function nextInTree(el: Element, top: Element): Element | null {
  const first = el.firstElementChild;
  if (first) return first;
  for (let e: Element | null = el; e && e !== top; e = e.parentElement) {
    const n = e.nextElementSibling;
    if (n) return n;
  }
  return null;
}
/** 【追加 0.2141】管理ファイルを DOMParser で読む (前置きと既定の名前空間を外す)。docs を渡せば、同じ管理ファイルの 2 回目からは同じ解析を返す
 *  (簡易整合確認と写真の確かめ (photo-check) が同じ PHOTO.XML を読んでいた。写真 3 万枚で 1 回 1.2 秒) */
export function specDoc(x: SpecXml, docs?: Map<SpecXml, Document>): Document {
  let d = docs?.get(x);
  if (!d) { d = new DOMParser().parseFromString(bareXml(x.text, true), 'text/xml'); docs?.set(x, d); }
  return d;
}
function leafText(el: Element, name: string): string {
  let out = '';
  walk(el, e => { if (!out && (e.localName || e.nodeName) === name && !e.firstElementChild) out = (e.textContent || '').trim(); });
  return out;
}
export function validDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

// ---- 【追加 0.989】INDEX_C・INDEX_D の中身どうしの整合 ------------------------------------------------
// 国の要領の管理項目で、版に依らず言えることだけを見る (機関ごとの運用の決まりは入れない)。
//   ・工期 (履行期間) の始まりが終わりより後 (誤り)
//   ・境界座標: 度 3 桁・分 2 桁・秒 2 桁の 7 桁の数字か、分・秒が 60 未満か、西 ≦ 東・南 ≦ 北か、日本のおおよその範囲か
//   ・住所コード 5 桁、発注者コード 8 桁 (版で変わりうるので注意)
//   ・発注年度が工期開始日の会計年度 (4 月始まり) と違う (繰越などで正しくても違うことがあるので注意)
const JP_LON = [122, 154], JP_LAT = [20, 46];
// 管理ファイルの値 (工期・座標の範囲・年度など) が筋の通ったものかを確かめる
function indexValues(rootEl: Element, note: (kind: string, msg: string) => void) {
  const v = (name: string) => leafText(rootEl, name);
  for (const [a, b, what] of [['工期開始日', '工期終了日', '工期'], ['履行期間-着手', '履行期間-完了', '履行期間']]) {
    const s = v(a), e = v(b);
    if (validDate(s) && validDate(e) && s > e) note('error:term', what + 'の始まり (' + s + ') が終わり (' + e + ') より後になっています');
  }
  const ac = v('住所コード');
  if (ac && !/^\d{5}$/.test(ac)) note('warn:code', '<住所コード> 「' + ac + '」 が 5 桁の数字ではありません');
  // 【追加 0.1066】住所コードを地方公共団体コードの表 (common/lg-codes) で市区町村名に引き、同じ組の <住所> に、その名前があるかを見る
  //   (他の電子納品ビューアにある機能_1011 の B4)。国の要領の住所コードは 5 桁 (検査数字なし)。00000・99999 などの「不明」は見ない
  walk(rootEl, el => {
    // 子の要素 n の字 (無ければ null)
    const kid = (n: string) => { const k = Array.from(el.children).find(c => (c.localName || c.nodeName) === n); return k ? (k.textContent || '').trim() : null; };
    const code = kid('住所コード');
    if (code === null || !/^\d{5}$/.test(code) || /^(0+|9+)$/.test(code)) return;
    const hit = lgName(code);
    if (!hit) { note('warn:lgcode', '<住所コード> が地方公共団体コードの表 (' + LG_CODES_AS_OF + '現在) にありません (' + code + ')'); return; }
    const addr = kid('住所');
    const name = hit.pref + hit.city;
    if (!addr) return;
    // 見比べのために全角・半角をそろえ、空白を除く
    const n = (s: string) => s.normalize('NFKC').replace(/[\s　]/g, '');
    const a = n(addr);
    const city = hit.city, ward = /^(.+?市)(.+区)$/.exec(city);
    const ok = city ? (a.includes(n(city)) || (!!ward && (a.includes(n(ward[2])) && a.includes(n(ward[1]))))) : a.includes(n(hit.pref));
    if (!ok) note('warn:lgcode', '<住所コード> の市区町村と <住所> が合いません (' + code + ' = ' + name + '・<住所> ' + addr.slice(0, 40) + ')');   // 値は末尾の括弧に (種類の札でまとまるように)
  });
  const oc = v('発注者コード');
  if (oc && !/^\d{8}$/.test(oc)) note('warn:code', '<発注者コード> 「' + oc + '」 が 8 桁の数字ではありません');
  const fy = v('発注年度'), sd = v('工期開始日') || v('履行期間-着手');
  if (fy && validDate(sd)) {
    const y = fiscalYear(fy), [yy, mm] = sd.split('-').map(Number), want = mm >= 4 ? yy : yy - 1;
    if (y === null) note('warn:year', '<発注年度> 「' + fy + '」 が西暦 4 桁の年ではありません');
    else if (y !== want) note('warn:year', '<発注年度> ' + fy + ' が、工期の始まり (' + sd + ') の年度 (' + want + ' 年度) と違います');
  }
  // 境界座標: 西側境界座標経度 などを子に持つ要素ごとに
  walk(rootEl, el => {
    const kid = (n: string) => { const k = Array.from(el.children).find(c => (c.localName || c.nodeName) === n); return k ? (k.textContent || '').trim() : ''; };
    const w = kid('西側境界座標経度'), e = kid('東側境界座標経度'), s = kid('南側境界座標緯度'), n = kid('北側境界座標緯度');
    if (!w && !e && !s && !n) return;
    const deg: Record<string, number> = {};
    for (const [name, val, lat] of [['西側境界座標経度', w, false], ['東側境界座標経度', e, false], ['南側境界座標緯度', s, true], ['北側境界座標緯度', n, true]] as [string, string, boolean][]) {
      if (!val) continue;
      // 【変更 0.6731】不明・該当なしのときに 9 を並べる書き方は、桁数を見る前に除く。発注者の要領には 8 桁の 99999999 と書くものがあり
      //   (作者の見本の工事完成図書もこれ)、0.6521 までは「7 桁の数字ではありません」の注意を 4 つ出した
      if (/^9+$/.test(val)) continue;
      if (!/^\d{7}$/.test(val)) { note('warn:coord', '<' + name + '> 「' + val + '」 が 7 桁の数字 (度 3 桁・分 2 桁・秒 2 桁) ではありません'); continue; }
      const d = +val.slice(0, 3), m = +val.slice(3, 5), sec = +val.slice(5, 7);
      if (m >= 60 || sec >= 60) { note('error:coord', '<' + name + '> 「' + val + '」 の分か秒が 60 以上です'); continue; }
      deg[name] = d + m / 60 + sec / 3600;
      const [lo, hi] = lat ? JP_LAT : JP_LON;
      if (deg[name] < lo || deg[name] > hi) note('warn:coord', '<' + name + '> 「' + val + '」 (' + d + ' 度) が日本のおおよその範囲 (' + (lat ? '北緯' : '東経') + ' ' + lo + '〜' + hi + ' 度) の外です');
    }
    if (deg['西側境界座標経度'] !== undefined && deg['東側境界座標経度'] !== undefined && deg['西側境界座標経度'] > deg['東側境界座標経度'])
      note('error:coord', '西側境界座標経度 (' + w + ') が東側境界座標経度 (' + e + ') より東になっています');
    if (deg['南側境界座標緯度'] !== undefined && deg['北側境界座標緯度'] !== undefined && deg['南側境界座標緯度'] > deg['北側境界座標緯度'])
      note('error:coord', '南側境界座標緯度 (' + s + ') が北側境界座標緯度 (' + n + ') より北になっています');
  });
}
/** 発注年度の値を西暦の年に (「2025」「2025年度」。和暦や 2 桁は null) */
export function fiscalYear(v: string): number | null {
  const m = /^(\d{4})(年度?)?$/.exec(v.replace(/[\s　]/g, '').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)));
  return m ? +m[1] : null;
}

// ---- 【追加 0.989】管理ファイルの名前の打ち間違い ------------------------------------------------
// INDEX_C.XML が無いフォルダに、名前の近いファイル (INDEX_C.XLM・INDEX-C.XML・INDEXC.XML・INDEX_C.XML.TXT など) があれば知らせる。
// 根が見つからないと簡易整合確認そのものが走らないので、ここだけは根の外も見る
export function indexTypos(files: string[]): { path: string; msg: string }[] {
  const out: { path: string; msg: string }[] = [];
  const has = new Set(files.filter(p => /^INDEX_[A-Z]{1,2}\.XML$/i.test(baseOf(p))).map(p => up(dirOf(p))));
  for (const p of files) {
    const b = up(baseOf(p));
    if (/^INDEX_[A-Z]{1,2}\.XML$/.test(b) || has.has(up(dirOf(p)))) continue;
    const m = /^INDEX[-_ ]?([CD])(\.[A-Z]{3,4})*$/.exec(b);
    if (!m || /^INDEX_[CD]\.(DTD|XSL)$/.test(b)) continue;
    if (/\.(JPG|PDF|PNG|TIF|DOCX?|XLSX?)$/.test(b)) continue;
    out.push({ path: p, msg: '管理ファイルの名前が INDEX_' + m[1] + '.XML ではありません (' + baseOf(p) + ')。このフォルダには INDEX_' + m[1] + '.XML がありません' });
  }
  return out;
}

// ---- 【追加 0.989】フォルダの中身 (0 件・形式・書庫) --------------------------------------------------
// 根の直下のフォルダについて、
//   ・管理ファイル (フォルダと同じ名前の XML) が無い (中にファイルがあるのに)
//   ・PHOTO があるのに PIC に写真が 1 枚も無い、DRAWINGF (DRAWING) に図面 (SXF) が 1 つも無い
//   ・PIC の写真が JPEG でない、DRA の参考図が JPEG・TIFF でない (協議で決めた形式なら問題ない)
//   ・書庫 (ZIP・LZH など) のまま納められている
// を注意として出す。形式は拡張子で見る (中身の照合は「形式の照合」が別に見る)
const OWN_XML = new Set(['MEET', 'PLAN', 'PHOTO', 'DRAWING', 'DRAWINGF', 'OTHRS', 'REPORT', 'BORING', 'SURVEY', 'REGISTER', 'OPENREP']);   // 【変更 0.991】REGISTER・OPENREP (R8.2)
const ARCHIVE_EXT = /\.(ZIP|LZH|LHA|7Z|RAR|GZ|TGZ|TAR|CAB|ISO|UDF)$/;   // 【変更 0.4843】ISO・UDF (ディスクのイメージ)
// フォルダの構成 (決まったフォルダ・ファイル名・書庫の有無・版の違い) を確かめる
function folderContents(root: string, files: string[], add: (p: string, l: SpecLevel, m: string) => void, ed: SpecEdition | null = null, known: Set<string> = new Set()) {
  const rel = files.map(p => ({ p, r: up(p.slice(root.length)) }));
  const tops = new Set(rel.map(x => x.r.split('/')).filter(a => a.length > 1).map(a => a[0]));
  // 【追加 0.991】版の決まり: その版のフォルダ構成に無い (ほかの版の) フォルダ、決まった名前のファイルが無い
  if (ed) {
    for (const t of tops) if (known.has(t) && !ed.folders.includes(t)) {
      // 【変更 0.1044】工事の PHOTO は写真管理基準で同じ媒体に納めることが多いので、注意にせず参考として言い方を変える (使う人の目で通しで使った確認_1011 の #7)
      if (t === 'PHOTO' && ed.folders.includes('MEET')) add(root + t + '/', 'info', 'フォルダ PHOTO は ' + ed.label + ' の工事完成図書の要領のフォルダ構成にはありません (写真管理基準に沿って工事写真を同じ媒体で納めているのなら問題ありません)');
      else add(root + t + '/', 'warn', 'フォルダ ' + t + ' は ' + ed.label + ' の要領のフォルダ構成にありません');
    }
    for (const f of ed.files) if (!rel.some(x => x.r === f.path)) add(root, 'warn', ed.label + ' の要領で決まった ' + f.what + ' (' + f.path + ') がありません');
    // 【追加 0.1109】BIM/CIM の実施計画書 (BIMCIMPLAnn_mm.PDF。nn は変更回数で当初 00) と実施報告書 (BIMCIMREP_mm.PDF) の名前 (R5.3 から)。
    // ほかの BIM/CIM の書類は名前を決めていない
    if (ed.bimcimNames) for (const x of rel) {
      if (!x.r.startsWith('BIMCIM/')) continue;
      const b = baseOf(x.r);
      if (/^BIMCIMPLA/.test(b) && !/^BIMCIMPLA\d{2}_\d{2}\.PDF$/.test(b)) add(x.p, 'warn', 'BIM/CIM 実施計画書の名前が ' + ed.label + ' の要領の決まり (BIMCIMPLAnn_mm.PDF) と違います');
      else if (/^BIMCIMREP/.test(b) && !/^BIMCIMREP_\d{2}\.PDF$/.test(b)) add(x.p, 'warn', 'BIM/CIM 実施報告書の名前が ' + ed.label + ' の要領の決まり (BIMCIMREP_mm.PDF) と違います');
    }
  }
  for (const t of tops) {
    const inT = rel.filter(x => x.r.startsWith(t + '/'));
    if (OWN_XML.has(t) && !inT.some(x => x.r === t + '/' + t + '.XML') && inT.some(x => !/\.(DTD|XSL)$/.test(x.r)))
      add(root + t + '/', 'warn', 'フォルダ ' + t + ' に管理ファイル ' + t + '.XML がありません');
    if (t === 'PHOTO') {
      const pic = inT.filter(x => x.r.startsWith('PHOTO/PIC/')), dra = inT.filter(x => x.r.startsWith('PHOTO/DRA/'));
      if (!pic.length) add(root + 'PHOTO/', 'warn', 'PHOTO/PIC に写真が 1 枚もありません');
      const badPic = pic.filter(x => !/\.(JPG|JPEG)$/.test(x.r)), badDra = dra.filter(x => !/\.(JPG|JPEG|TIF|TIFF)$/.test(x.r));
      if (badPic.length) add(root + 'PHOTO/PIC/', 'warn', 'PHOTO/PIC に JPEG でないファイルが ' + badPic.length + ' 個あります (' + badPic.slice(0, 3).map(x => baseOf(x.p)).join('・') + (badPic.length > 3 ? ' ほか' : '') + ')');
      if (badDra.length) add(root + 'PHOTO/DRA/', 'warn', 'PHOTO/DRA に JPEG・TIFF でない参考図が ' + badDra.length + ' 個あります (' + badDra.slice(0, 3).map(x => baseOf(x.p)).join('・') + (badDra.length > 3 ? ' ほか' : '') + ')');
    }
    if ((t === 'DRAWINGF' || t === 'DRAWING') && !inT.some(x => /\.(P21|SFC|P2Z|SFZ)$/.test(x.r)))
      add(root + t + '/', 'warn', 'フォルダ ' + t + ' に図面 (SXF の P21・SFC・P2Z・SFZ) が 1 つもありません');
  }
  const arch = rel.filter(x => ARCHIVE_EXT.test(x.r));
  for (const x of arch.slice(0, MAX_PER_KIND)) add(x.p, 'warn', '書庫 (' + x.r.slice(x.r.lastIndexOf('.') + 1) + ') のまま納められています');
  if (arch.length > MAX_PER_KIND) add(root, 'warn', '(書庫のまま納められたファイルが、ほかに ' + (arch.length - MAX_PER_KIND) + ' 個あります)');
}

// ---- 【追加 0.989】直し方 -----------------------------------------------------------------------
// 指摘の文の形から、直し方の一文を選ぶ。表の上から最初に合ったもの。直し方の決まらない指摘 (知らせ・件数のまとめ) には付けない
const FIXES: [RegExp, string][] = [
  [/^管理ファイルの名前が INDEX_/, '名前を INDEX_C.XML (業務は INDEX_D.XML) に直し、成果品の根に置いてください'],
  [/^管理ファイルを簡易整合確認で読んでいません/, '公式の電子納品チェックシステムで、この管理ファイルを確かめてください'],
  [/^XML 宣言 \(/, '先頭に <?xml version="1.0" encoding="Shift_JIS"?> を書き、Shift_JIS で保存し直してください'],
  [/^XML 宣言に文字コード/, 'XML 宣言に encoding="Shift_JIS" を書き、Shift_JIS で保存し直してください'],
  [/^文字コードの宣言が Shift_JIS ではありません/, '電子納品作成ソフトで、Shift_JIS の管理ファイルとして作り直してください'],
  [/の BOM があります/, '電子納品作成ソフトで、Shift_JIS の管理ファイルとして作り直してください'],
  [/^DOCTYPE \(/, '<!DOCTYPE … SYSTEM "DTD のファイル名"> を書き、要領の版に合う DTD を同じフォルダに置いてください'],
  [/^適用要領基準 .* と DTD .* の版が合いません/, '契約で決まった要領の版に合わせて、適用要領基準か DTD (DOCTYPE とファイル) のどちらかを直してください (電子納品作成ソフトの要領の版の設定を確かめる)'],   // 【追加 0.1109】
  [/^DTD_version .* の版番号が合いません/, 'INDEX の DTD_version の値を、DTD のファイル名の版番号 (INDE_C09.DTD なら 09) に合わせてください'],
  [/^BIM\/CIM 実施(計画|報告)書の名前が/, '実施計画書は BIMCIMPLAnn_mm.PDF (nn は変更回数で当初 00、mm は連番 01〜99)、実施報告書は BIMCIMREP_mm.PDF にしてください'],
  [/^DTD のファイル .* が同じフォルダにありません/, '要領の版に合う DTD のファイルを、管理ファイルと同じフォルダに置いてください'],
  [/^XML の書き方に誤りがあります/, '電子納品作成ソフトで管理ファイルを作り直すか、タグの閉じ忘れ・使えない文字 (& < など) を直してください'],
  [/^必須の項目 <.*> がありません/, '要領の管理項目の表を見て、この項目を書き足してください'],
  [/^必須の項目 <.*> が空です/, '要領の管理項目の表を見て、値を書いてください (書くことが無い項目でも、決まった書き方があるものがあります)'],
  [/の日付 .* が CCYY-MM-DD の形ではありません/, '西暦の年 4 桁・月 2 桁・日 2 桁をハイフンでつないで書いてください (例 2026-04-01)。ありえない日付も直してください'],
  [/に半角カナがあります/, '全角のカタカナに直してください'],
  [/に機種依存文字があります/, '①は (1)、㈱は (株)、㎝は cm のように、JIS の文字に書き換えてください'],
  [/のシリアル番号が重なっています/, 'シリアル番号を 1 から重ならないように振り直してください'],
  [/のシリアル番号に抜けがあります/, 'シリアル番号を 1 から抜けなく振り直すか、抜けた番号のデータが漏れていないか確かめてください'],
  [/^メディア番号 .* がメディア総枚数/, 'メディア番号とメディア総枚数を、実際の枚数に合わせてください'],
  [/^<.*> に書かれたファイル .* が、このメディアにありません/, 'ほかのメディアにそのファイルがあるか確かめてください'],
  [/^<.*> に書かれたファイル .* が、/, 'ファイルを書かれた場所に置くか、管理ファイルの記載を実際のファイル名に合わせてください'],
  [/^(工期|履行期間)の始まり/, '契約書の工期 (履行期間) のとおりに、始まりと終わりの日付を直してください'],
  [/^<住所コード> が地方公共団体コードの表/, '総務省の全国地方公共団体コードの頭 5 桁と見比べてください。表の後にできた市区町村 (合併など) なら、そのままでかまいません'],   // 【追加 0.1066】
  [/^<住所コード> の市区町村と <住所> が合いません/, '住所コードと住所のどちらが正しいか確かめ、同じ市区町村にそろえてください'],   // 【追加 0.1066】
  [/^<住所コード>/, '施工場所の住所コード (都道府県と市区町村の 5 桁のコード) を書いてください'],
  [/^<発注者コード>/, '発注者のコード (8 桁) を、発注者に確かめて書いてください'],
  [/^<発注年度> .* が西暦 4 桁の年ではありません/, '西暦の年 4 桁で書いてください (例 2026)'],
  [/^<発注年度>/, '契約の年度を確かめてください。繰越などで工期の始まりの年度と違うのが正しいときは、そのままでかまいません'],
  [/境界座標.* が 7 桁の数字/, '度 3 桁・分 2 桁・秒 2 桁の 7 桁で、頭の 0 を省かずに書いてください (例 東経 139 度 5 分 3 秒は 1390503)'],
  [/境界座標.* の分か秒が 60 以上です/, '度・分・秒 (60 進) で書いてください。10 進の度のままではありませんか'],
  [/境界座標.* が日本のおおよその範囲/, '経度と緯度を取り違えていないか、度の桁がずれていないか確かめてください'],
  [/^(西側|南側)境界座標/, '西と東 (南と北) を取り違えていないか確かめてください'],
  [/^フォルダ名 .* に、半角英大文字/, 'フォルダ名を半角英大文字・数字・_ に直してください (管理ファイルの記載も合わせて)'],
  [/^フォルダ名 .* は Windows の予約語です/, 'フォルダ名を別の名前に直してください'],
  [/^フォルダ名 .* は要領に無く/, '要領のフォルダ構成に合わせるか、オリジナルファイルのフォルダなら管理ファイルにフォルダ名を書いてください'],
  [/^パスが 255 文字を超えています/, 'フォルダやファイルの名前を短くしてください'],
  [/^ファイル名に、半角英大文字/, 'ファイル名を半角英大文字・数字・_ に直してください (管理ファイルの記載も合わせて)'],
  [/^ファイル名 .* は Windows の予約語です/, 'ファイル名を別の名前に直してください'],
  [/^ファイル名が 8 文字を超えています/, '要領のファイル名の決まり (8 文字 + 拡張子 3 文字) に合わせてください。オリジナルファイルなら、置き場所が ORG などのフォルダか確かめてください'],
  [/^拡張子が 3 文字を超えています/, '拡張子を 3 文字にしてください (例 .JPEG は .JPG)。オリジナルファイルなら、置き場所が ORG などのフォルダか確かめてください'],
  [/^成果品の根に、管理ファイル・DTD 以外/, '要領で決まったフォルダに移し、管理ファイルに書いてください'],
  [/^管理ファイル \(.*\) に書かれていないファイルです/, '管理ファイルに書き足すか、要らないファイルなら成果品から外してください'],
  [/^フォルダ .* に管理ファイル .* がありません/, '電子納品作成ソフトで、このフォルダの管理ファイルと DTD を作って置いてください'],
  [/^PHOTO\/PIC に写真が 1 枚もありません/, '写真を PHOTO/PIC に入れ、PHOTO.XML に書いてください。写真が無い工事なら PHOTO フォルダごと要るか確かめてください'],
  [/^PHOTO\/PIC に JPEG でないファイル/, '写真は JPEG で納めます。ほかの形式を協議で決めたのなら、そのままでかまいません'],
  [/^PHOTO\/DRA に JPEG・TIFF でない参考図/, '参考図は JPEG か TIFF で納めます。ほかの形式を協議で決めたのなら、そのままでかまいません'],
  [/に図面 \(SXF の/, '図面を SXF (P21・SFC など) で入れるか、協議で決めた形式か確かめてください'],
  [/^フォルダ .* は .* の要領のフォルダ構成にありません/, '古い版のフォルダ構成のまま作っていないか、適用要領基準と DTD の版 (INDEX_C.XML の DOCTYPE) を確かめてください'],
  [/ の要領で決まった .* がありません$/, '要領で決まった名前のファイルを、決まった場所に置いてください'],
  [/^書庫 \(.*\) のまま納められています/, '要領では原則として圧縮しないで納めます。展開して納めるか、圧縮のまま納めることを協議で決めたか確かめてください'],
];
// 【追加 0.1044】PDF の簡易整合確認の直し方 (#21)。写真の分 (#6) は 0.1062 から common/photo-check が指摘に直し方を付ける
FIXES.push(
  // 【追加 0.1192】
  [/^<試験コード> .* の試験コードの表にありません/, '要領の表 4-2〜4-6 の 5 字の試験コードを書いてください。表に無い試験は 99999 (上記以外の試験)'],
  [/^<(規格|基準)番号> .* と合いません/, '試験コードと規格・基準の番号のどちらかが誤っていないか、要領の表 4-2〜4-6 で確かめてください'],
  // 【追加 0.1190】
  [/^<図面番号> .* と図面ファイル名/, '表題欄の図面番号に合わせて、<図面番号> か図面ファイル名の先頭 3 字のどちらかを直してください'],
  [/^完成図 .* の改訂履歴が/, '完成図として納める最終の図面なら、ファイル名の 8 字目 (改訂履歴) を Z にしてください'],
  [/^図面ファイル名 .* の図面種類 .* が、CAD 製図基準の表にも/, '基準の表に無い図面種類を使うときは、図面管理ファイルの <追加図面種類> に略語と概要を書いてください'],
  // 【追加 0.1189】
  [/^図面のファイル名/, 'CAD 製図基準 (1-5-2〜1-5-4) の形に直してください。例 001D0PL1-○○区間平面図.P21 (図面番号 3 字・ライフサイクル S/D/C/M・整理番号・図面種類 2 字・改訂履歴、続けて「-」と図面名。全体 64 字以下)'],
  [/^PDF のフォントが埋め込まれていません/, 'PDF を作るときにフォントを埋め込む設定にしてください']
);
export function fixFor(msg: string): string {
  for (const [re, fix] of FIXES) if (re.test(msg)) return fix;
  return '';
}

// ---- 【追加 0.991】要領の版ごとの決まり -----------------------------------------------------------------
// INDEX_C.XML・INDEX_D.XML の DOCTYPE に書かれた DTD のファイル名から版を決め、その版のフォルダ構成と、決まった名前のファイルを見る。
// 必須の項目・文字種は成果品に入っている DTD から読むので (版に依らず正しい)、ここに載せるのはフォルダとファイルだけ。
// 出典は国の要領の本編 (工事完成図書の電子納品等要領 R8.2・土木設計業務等の電子納品要領 R8.2。reports/電子納品データの対応可否検討_0510.md)。
// 載っていない版 (古い版・ほかの機関) は、この決まりでは見ない。版が増えたら、この表に足す
// 【変更 0.1109】版の表を H31.3〜R8.2 にした (0.1108 までは R8.2 だけ。オンライン電子納品はまだ R4.3〜も受け付ける)。版は 適用要領基準 (土木YYYYMM-01) で
// 決め、無いか表に無いときは DTD のファイル名で決める。同じ DTD を使う版がある (工事 R5.3 と R8.2 は INDE_C09、業務 R5.3・R6.3・R8.2 は INDE_D08、
// 工事 R2.3 と R3.3 は INDE_C07) ので、DTD だけで決めたときは版を並べて出す (同じ DTD の版はフォルダ構成も同じ)。
// 出典: cals-ed.go.jp の各版の要領の本編 (3 フォルダ構成・6 ファイルの命名規則・改定履歴) と「DTD・XML記入例」(INDEX_C.XML・INDEX_D.XML の DOCTYPE と適用要領基準)。2026-12-05 に確かめた
export interface SpecEdition { label: string; folders: string[]; files: { path: string; what: string }[]; dtd: string; code: string; bimcimNames: boolean; }
const PICS = [{ path: 'REGISTER/PRE-PIC.JPG', what: '着手前の写真' }, { path: 'REGISTER/POST-PIC.JPG', what: '完成の写真' }];
const C_FOLDERS = ['MEET', 'PLAN', 'DRAWINGF', 'REGISTER', 'BORING', 'OTHRS', 'ICON'];
const D_FOLDERS = ['REPORT', 'REGISTER', 'DRAWING', 'PHOTO', 'SURVEY', 'BORING', 'ICON'];
// [種類, 版, 適用要領基準の年月, DTD, BIMCIM (と業務の OPENREP) があるか, 着手前・完成の写真 (工事), BIM/CIM の実施計画書・報告書の名前の決まり]
const ED_ROWS: ReadonlyArray<readonly ['C' | 'D', string, string, string, boolean, boolean, boolean]> = [
  ['C', 'H31.3', '201903', 'INDE_C06.DTD', false, false, false],
  ['C', 'R2.3', '202003', 'INDE_C07.DTD', false, true, false],
  ['C', 'R3.3', '202103', 'INDE_C07.DTD', false, true, false],
  ['C', 'R4.3', '202203', 'INDE_C08.DTD', true, true, false],
  ['C', 'R5.3', '202303', 'INDE_C09.DTD', true, true, true],
  ['C', 'R8.2', '202602', 'INDE_C09.DTD', true, true, true],
  ['D', 'H31.3', '201903', 'INDE_D05.DTD', false, false, false],
  ['D', 'R2.3', '202003', 'INDE_D06.DTD', false, false, false],
  ['D', 'R4.3', '202203', 'INDE_D07.DTD', true, false, false],
  ['D', 'R5.3', '202303', 'INDE_D08.DTD', true, false, true],
  ['D', 'R6.3', '202403', 'INDE_D08.DTD', true, false, true],
  ['D', 'R8.2', '202602', 'INDE_D08.DTD', true, false, true],
];
const EDITIONS: SpecEdition[] = ED_ROWS.map(([k, v, code, dtd, bim, pics, names]) => ({
  label: (k === 'C' ? '工事 ' : '業務 ') + v, code, dtd, bimcimNames: names, files: pics ? PICS : [],
  folders: k === 'C' ? [...C_FOLDERS, ...(bim ? ['BIMCIM'] : [])] : [...D_FOLDERS, ...(bim ? ['OPENREP', 'BIMCIM'] : [])],
}));
/** 適用要領基準 (土木202303-01 など) の年月 (6 桁)。形が違えば '' */
export function specCode(spec: string): string {
  const m = /土木\s*(\d{6})(?:-\d+)?/.exec(String(spec || '').normalize('NFKC'));
  return m ? m[1] : '';
}
/** DTD のファイル名 (パスでもよい) と、分かれば適用要領基準から要領の版。表に無ければ null。
 *  適用要領基準が表にあれば、その版 (DTD が合わなくても。食い違いは specMismatch が言う)。無ければ DTD の名前で、同じ DTD の版を並べた名前にする */
export function specEdition(dtdName: string, spec = ''): SpecEdition | null {
  const b = baseOf(String(dtdName || '').replaceAll('\\', '/')).toUpperCase();
  const kind = /^INDE_C/.test(b) ? '工事' : /^INDE_D/.test(b) ? '業務' : '';
  const code = specCode(spec);
  const byCode = code ? EDITIONS.find(e => e.code === code && (!kind || e.label.startsWith(kind))) : undefined;
  if (byCode) return byCode;
  const same = EDITIONS.filter(e => e.dtd === b);
  if (!same.length) return null;
  const last = same[same.length - 1];
  return same.length === 1 ? last : { ...last, label: last.label.split(' ')[0] + ' ' + same.map(e => e.label.split(' ')[1]).join('・') };
}
/** 【追加 0.1109】適用要領基準・DOCTYPE の DTD・DTD_version の食い違い。無ければ '' */
export function specMismatch(dtdName: string, spec: string, dtdVersion: string): string {
  const b = baseOf(String(dtdName || '').replaceAll('\\', '/')).toUpperCase();
  const code = specCode(spec);
  const kind = /^INDE_C/.test(b) ? '工事' : /^INDE_D/.test(b) ? '業務' : '';
  const ed = code ? EDITIONS.find(e => e.code === code && (!kind || e.label.startsWith(kind))) : undefined;
  if (ed && ed.dtd !== b) {
    const other = specEdition(b);
    return '適用要領基準 (' + spec.trim() + ' = ' + ed.label + ') と DTD (' + b + (other ? ' = ' + other.label : '') + ') の版が合いません (' + ed.label + ' の DTD は ' + ed.dtd + ')';
  }
  const num = /^INDE_[CD](\d{2})\.DTD$/.exec(b);
  if (num && /^\d{1,2}$/.test(dtdVersion.trim()) && Number(dtdVersion) !== Number(num[1]))
    return 'DTD_version (' + dtdVersion.trim() + ') と DTD のファイル名 (' + b + ') の版番号が合いません';
  return '';
}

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
