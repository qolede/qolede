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
// encoding は XML 宣言に書かれた文字コードの名前 (無ければ null)。bom はファイルの先頭の BOM (【追加 0.967】無ければ null か省く)
export interface SpecXml { path: string; text: string; encoding: string | null; bom?: string | null; }
export interface SpecInput {
  files: string[];                       // 成果品の全ファイルの格納パス (区切りは /)
  xmls: SpecXml[];                       // 管理ファイルの中身 (isManagementXml のもの)
  dtds: Map<string, string>;             // DTD の格納パス (大文字) → 中身
  knownFolders: Set<string>;             // 要領に載っているフォルダ名 (大文字)
  unread?: { path: string; why: string }[];   // 【追加 0.967】読まなかった (大きすぎる・読めない) 管理ファイルと、その理由
}
export interface SpecResult { findings: SpecFinding[]; roots: { path: string; spec: string; dtdVersion: string }[]; }

const MAX_PER_KIND = 20;   // 1 つの管理ファイルで、同じ種類の指摘を並べる数 (超えた分は「ほか n 件」)
const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/;
const DATE_TAG = /(年月日|開始日|終了日|日付)$/;
const HANKANA = /[｡-ﾟ]/;
// 機種依存文字: 丸数字・ローマ数字・括弧付き・単位の組文字 (①・Ⅰ・㈱・㎝ など)
const IZON = /[①-⓿Ⅰ-ⅿ㈠-㉟㊀-㏿]/;
// 【追加 0.967】JIS X 0208 の文字の集まり (Shift_JIS の 1〜8 区・16〜84 区を、ブラウザーの Shift_JIS の読みで文字にしたもの)。
// 上の IZON は範囲で見るので、NEC 特殊文字の残り (№・℡・∑・∮・∟・⊿・〝・〟)、IBM 拡張文字 (髙・﨑・德 など)、外字、Shift_JIS で
// 書けない文字 (UTF-8 の管理ファイルの 𠮷・✓ など) を見落としていた。ASCII と半角カナ (HANKANA で別に見る) のほかで、この集まりに無い字を機種依存文字とする
let jisSet: Set<number> | null = null;
function jisX0208(): Set<number> {
  if (jisSet) return jisSet;
  const set = new Set<number>();
  const dec = new TextDecoder('shift_jis');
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
export function izonChar(v: string): string {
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
/** 管理ファイルか (INDEX_*.XML、フォルダと同じ名前の XML、測量の SURV_xxx.XML、地質の COREPIC・GRNDTST・OTHRFLS.XML) */
// 【変更 0.964】測量 (SURV_xxx.XML) と地質・土質調査 (COREPIC.XML・GRNDTST.XML・OTHRFLS.XML) の管理ファイルも読む (ツリーの
// 24-xml-in-tree の見分けと同じ)。0.963 では読まなかったので、コア写真・試験・測量のファイルが全部「BORING.XML (SURVEY.XML) に
// 書かれていない」と出た (0.963 のレビュー D-1)
export function isManagementXml(path: string): boolean {
  const parts = path.split('/').filter(Boolean);
  const name = up(parts[parts.length - 1] || '');
  if (!name.endsWith('.XML')) return false;
  if (/^INDEX_[A-Z]\.XML$/.test(name)) return true;
  if (/^SURV_[A-Z]{3}\.XML$/.test(name) || /^(COREPIC|GRNDTST|OTHRFLS)\.XML$/.test(name)) return true;
  return parts.length >= 2 && up(parts[parts.length - 2]) + '.XML' === name;
}
/** データの XML (LandXML) か。名前が管理ファイルの形 (LANDXML/LANDXML.XML など) でも、管理ファイルとしては見ない */
function isDataXml(text: string): boolean {
  const body = text.replace(/^\uFEFF/, '').replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, '');
  return /^\s*<(?:[\w.-]+:)?LandXML[\s>/]/i.test(body);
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
  const orgFolders = new Set<string>();           // 【追加 0.964】…オリジナルファイルフォルダ名 に書かれたフォルダ (拡張子の長さを見ない)
  const dataXml = new Set<string>();              // 【追加 0.964】管理ファイルの形の名前でも LandXML だったもの (格納パス、大文字)
  // 【追加 0.964】分けて納めた成果品 (メディア総枚数が 2 以上) では、書かれたファイルがほかのメディアにあるかもしれない (0.963 のレビュー D-6)
  let split = false;
  for (const x of inp.xmls) if (/^INDEX_/i.test(baseOf(x.path))) { const m = /<メディア総枚数>\s*(\d+)\s*</.exec(x.text); if (m && +m[1] > 1) split = true; }
  const referenced = new Map<string, Set<string>>();   // 管理ファイルのフォルダ (大文字) → 書かれたファイル名 (大文字)

  // 【追加 0.967】大きすぎて (SPEC_XML_BYTES を超える) 読まなかった・読めなかった管理ファイルを知らせる。0.966 までは黙って飛ばし、
  // その管理ファイルの指摘も、書かれていないファイルの指摘も出ないまま「誤り 0」と見えた (写真 3 万枚ほどの PHOTO.XML は 20 MB を超える)
  for (const u of inp.unread || []) if (rootOf(u.path)) add(u.path, 'warn', '管理ファイルを下見で読んでいません (' + u.why + ')。この管理ファイルの項目と、書かれたファイルの有無は見ていません');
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
      const iz = izonChar(v);   // 【変更 0.967】IBM 拡張文字 (髙・﨑 など)・NEC 特殊文字の残り・Shift_JIS で書けない字も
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
      if (/フォルダ名(称)?$/.test(name)) for (const seg of v.replace(/\\/g, '/').split('/')) if (seg) {
        declaredFolders.add(up(seg));
        if (/オリジナルファイルフォルダ名(称)?$/.test(name)) orgFolders.add(up(seg));
      }
      if (/ファイル名$/.test(name) && v.includes('.')) {
        const fn = up(baseOf(v.replace(/\\/g, '/')));
        refs!.add(fn);
        // 【変更 0.964】関連資料 (打合せ簿から図面などを名指しする) は、成果品の中のどこかにあればよい (0.963 のレビュー D-2)
        const where = inRelated ? up(root) : folderUp;
        const found = (byBase.get(fn) || []).some(p => p.startsWith(where));
        if (!found) {
          if (split) note('warn:missing', '<' + name + '> に書かれたファイル ' + v + ' が、このメディアにありません (ほかのメディアにあるかもしれません)');
          else note('error:missing', '<' + name + '> に書かれたファイル ' + v + ' が、' + (inRelated ? '成果品の中に' : 'このフォルダの下に') + 'ありません');
        }
      }
    });
    for (const [pk, a] of serials) {
      const seen = new Set<number>(), dup = new Set<number>();
      for (const n of a) { if (seen.has(n)) dup.add(n); seen.add(n); }
      if (dup.size) note('warn:serial', '<' + pk + '> のシリアル番号が重なっています (' + Array.from(dup).slice(0, 5).join('・') + ')');
      let max = 0;   // 【修正 0.966】Math.max(...a) は番号が十数万を超えると RangeError になる
      for (const n of a) if (n > max) max = n;
      const lack: number[] = [];
      for (let i = 1; i <= max && lack.length < 6; i++) if (!seen.has(i)) lack.push(i);
      if (lack.length && max <= a.length * 2 + 10) note('warn:serial', '<' + pk + '> のシリアル番号に抜けがあります (' + lack.slice(0, 5).join('・') + (lack.length > 5 ? ' ほか' : '') + ')');
    }
    if (isFinite(media) && isFinite(mediaAll) && media > mediaAll) note('warn:media', 'メディア番号 ' + media + ' がメディア総枚数 ' + mediaAll + ' を超えています');
    flush(x.path, kinds, add);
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
  for (const p of inp.files) {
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
    if (file !== fileUp || !/^[A-Z0-9_\-]+(\.[A-Z0-9]+)?$/.test(fileUp)) addFile(p, 'warn', 'chars', 'ファイル名に、半角英大文字・数字・_ 以外の文字があります');
    if (RESERVED.test(base)) addFile(p, 'error', 'reserved', 'ファイル名 ' + file + ' は Windows の予約語です');
    if (!inIcon && base.length > 8 && !/^INDEX_[A-Z]$/.test(base)) addFile(p, 'warn', 'len', 'ファイル名が 8 文字を超えています (' + base.length + ' 文字)');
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
    if (owner && !written) addFile(p, 'warn', 'unlisted', '管理ファイル (' + baseOf(owner.slice(0, -1)) + '.XML) に書かれていないファイルです');
  }
  for (const c of perFolder.values()) if (c.n > MAX_PER_KIND)
    add(c.dir, c.level, '(このフォルダのファイルに、同じ種類の指摘がほかに ' + (c.n - MAX_PER_KIND) + ' 件あります)');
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
