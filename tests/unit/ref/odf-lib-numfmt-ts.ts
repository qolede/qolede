// 【追加 0.9911】0.9840 の src/office-core/odf-lib-numfmt.ts を凍結したもの (表示形式の直しの名前を rust/kernels/src/ods.rs に移した版と突き合わせる)
// =================================================================================================
// 【追加 0.3491】表示用ライブラリで開く ODS の表示形式を、LibreOffice と同じに出す
//
// 原因 (0.3384 の突き合わせの L1〜L4 を確かめた結果):
//   ・変換の部品 (@silurus/ooxml-opendocument 0.91.2、Rust → WASM) は ODS の表示形式を Excel の書式記号に直すとき、
//       漢数字 (number:transliteration-*) を捨てる ([NatNum1]0・[NatNum4]0・[NatNum3]0 がどれも「0」になり、1 つにまとめられる)、
//       元号の略記 (長さの指定の無い number:era) を「gg」(令) にする (LibreOffice は「R」= Excel の「g」)、
//       日本語の午前・午後 (number:language="ja" の number:am-pm) を言語の印の無い「AM/PM」にする。
//   ・描き手 (@silurus/ooxml の number-format) は [DBNum1]〜[DBNum3] も 午前/午後 も知らない (xlsx の [DBNum1] も算用数字のまま)。
//   ・百万単位 (number:display-factor) は、変換の部品が sectionDivisors として渡し、描き手も割って出す (123.5百万)。直しは要らない
//     (0.3384 の報告の文案の「桁がそのまま出る」は誤りだった)。
// 直し方 (どちらの部品の中身も書き換えずに済む所で直す):
//   1. 渡す前の ODS で、直しの要る表示形式 (と、それを条件で使う表示形式) の中身を、内蔵の読み取り (ods.ts の odfFormatCode) が作る
//      書式記号を包んだ 1 つの number:text にする (印 QDNF)。変換の部品は number:text を引用符の文字としてそのまま渡す。
//   2. 描き手の書式の計算の入口に 1 か所の口を足し (src/common/lib-patches.mjs の ooxml-numfmt-hook)、印のある書式と、
//      [DBNum1]〜[DBNum3]・午前/午後 を持つ書式は、内蔵の計算 (numfmt.ts) で出す。
// 直しが要らなければ元のバイト列のまま渡す。ライブラリで開けなかったときの内蔵の読み取りには元のバイト列を渡す (呼ぶ側)。
// =================================================================================================
import { ODS_LIB_NUMFMT_BYTES } from '../../../src/common/limits';
import { base64ToBytes, bytesToBase64 } from '../../../src/common/wasm/base64';
import { ZipReader } from '../../../src/common/archive/zip';
import { storedZip } from '../../../src/office-core/ooxml/flat-opc';
import { odfFormatCode } from './ods-ts';
import { odfAttr, odfChildren, odfLocalName } from '../../../src/office-core/odf/xml';
import { NumFmt } from '../../../src/office-core/common/numfmt';
import { openZip, parseXml } from '../../../src/office-core/common/prelude';

const MARK = 'QDNF:', MARK_END = '';
const DATA_STYLES = /^(number|currency|percentage|date|time|boolean|text)-style$/;
const MARKED = /"QDNF:([A-Za-z0-9+/=]*)"/;
const OURS = /QDNF:|\[DBNum[123]\]|午前\/午後/i;

/** 書式記号を印にする (変換の部品が引用符の文字として渡す形。中に引用符などを持たない base64) */
export function odfLibMark(code: string): string { return MARK + bytesToBase64(new TextEncoder().encode(code)) + MARK_END; }
/** 描き手が受け取った書式記号から、印にした書式記号を取り出す。印でなければ null */
export function odfLibUnmark(formatCode: string): string | null {
  const m = MARKED.exec(formatCode);
  if (!m) return null;
  try { return new TextDecoder().decode(base64ToBytes(m[1])); } catch { return null; }
}

/** その表示形式そのものに、変換の部品が落とすものがあるか (漢数字・元号の略記・日本語の午前/午後) */
function needsOwn(st: Element): boolean {
  if (odfAttr(st, 'transliteration-format')) return true;
  const ja = /^ja\b/.test(odfAttr(st, 'language') || '');
  for (const e of odfChildren(st)) {
    const n = odfLocalName(e);
    if (n === 'era' && odfAttr(e, 'style') !== 'long') return true;
    if (n === 'am-pm' && ja) return true;
  }
  return false;
}

/** 表示形式の名前 → 要素 (styles.xml と content.xml の頭の部分から) */
function collectDataStyles(docs: Document[]): Map<string, Element> {
  const out = new Map<string, Element>();
  for (const d of docs) {
    for (const sec of odfChildren(d.documentElement)) {
      const sn = odfLocalName(sec);
      if (sn !== 'styles' && sn !== 'automatic-styles') continue;
      for (const s of odfChildren(sec)) {
        const name = odfAttr(s, 'name');
        if (name && DATA_STYLES.test(odfLocalName(s))) out.set(name, s);
      }
    }
  }
  return out;
}

/** 直す表示形式の名前 → 内蔵の読み取りの書式記号。条件 (style:map) で直しの要る表示形式を使うものも含める */
export function odfLibNumFmtFixes(styles: Map<string, Element>): Map<string, string> {
  const own = new Set<string>();
  for (const [name, st] of styles) if (needsOwn(st)) own.add(name);
  const out = new Map<string, string>();
  if (!own.size) return out;
  const keep = new Set<string>();   // 条件で使う側を直せなかった表示形式 (印にすると、使う側の区画に印が混じる)
  for (const [name, st] of styles) {
    const targets = odfChildren(st, 'map').map(m => odfAttr(m, 'apply-style-name') || '').filter(t => own.has(t));
    if (!own.has(name) && !targets.length) continue;
    const code = odfFormatCode(name, styles);
    if (code !== null) out.set(name, code);
    else for (const t of targets) keep.add(t);
  }
  for (const t of keep) out.delete(t);
  return out;
}

/** 文字の中の表示形式の要素 (名前が fixes にあるもの) の中身を、印の number:text 1 つにする。属性はそのまま */
export function rewriteDataStyles(text: string, fixes: Map<string, string>): string {
  const re = /<([A-Za-z_][\w.-]*:)?(number|currency|percentage|date|time|boolean|text)-style(\s[^>]*?)?(\/?)>/g;
  let out = '', last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const pre = m[1] || '', kind = m[2], attrs = m[3] || '';
    const nm = /\s(?:[A-Za-z_][\w.-]*:)?name\s*=\s*"([^"]*)"/.exec(attrs);
    const code = nm ? fixes.get(unescapeXml(nm[1])) : undefined;
    if (code === undefined) continue;
    const close = '</' + pre + kind + '-style>';
    let end = m.index + m[0].length;
    if (!m[4]) {   // 閉じの札まで (表示形式の要素は入れ子にならない)
      const c = text.indexOf(close, end);
      if (c < 0) continue;
      end = c + close.length;
    }
    out += text.slice(last, m.index) + '<' + pre + kind + '-style' + attrs + '><' + pre + 'text>' + odfLibMark(code) + '</' + pre + 'text>' + close;
    last = end;
    re.lastIndex = end;
  }
  return out + text.slice(last);
}

function unescapeXml(s: string) {
  return s.replace(/&(lt|gt|quot|apos|amp);/g, (_m, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[e]);
}

/** content.xml の本文 (office:body) の始まりの位置と、それより前 (自動のスタイル) を根の要素で閉じて読める文字にしたもの */
function contentHead(text: string): { head: string; bodyAt: number } | null {
  const root = /<([A-Za-z_][\w.-]*:)?document-content[\s>]/.exec(text);
  if (!root) return null;
  const b = /<([A-Za-z_][\w.-]*:)?body[\s>]/.exec(text);
  if (!b) return { head: text, bodyAt: text.length };
  return { head: text.slice(0, b.index) + '</' + (root[1] || '') + 'document-content>', bodyAt: b.index };
}

/**
 * 表示用ライブラリへ渡す ODS (ZIP) の表示形式を直した ZIP (圧縮しない) を返す。直しが要らない・読めない・大きすぎるときは null
 * (呼ぶ側は元のまま渡す)。content.xml は本文の前の部分だけを読み、置き換えも本文の前だけで行う
 */
export async function odfLibNumFmtZip(buf: ArrayBuffer): Promise<Uint8Array | null> {
  try {
    const z = await openZip(buf);
    if (z.size('content.xml') > ODS_LIB_NUMFMT_BYTES) return null;
    const content = await z.text('content.xml');
    const stylesXml = (await z.text('styles.xml')) || '';
    if (!content) return null;
    // 直しの要る印 (transliteration・era・am-pm) が文字に無ければ、XML を読まずに終える
    const ch = contentHead(content);
    if (!ch) return null;
    const head = ch.head;
    const probe = /transliteration-format|:era[\s/>]|:am-pm[\s/>]/;
    if (!probe.test(head) && !probe.test(stylesXml)) return null;
    const docs: Document[] = [];
    for (const t of [stylesXml, head]) {
      if (!t) continue;
      try { docs.push(parseXml(t)); } catch { /* 読めない部品は見ない (ライブラリか内蔵の読み取りが知らせる) */ }
    }
    const fixes = odfLibNumFmtFixes(collectDataStyles(docs));
    if (!fixes.size) return null;
    const bodyAt = ch.bodyAt;
    const newContent = rewriteDataStyles(content.slice(0, bodyAt), fixes) + content.slice(bodyAt);
    const newStyles = stylesXml ? rewriteDataStyles(stylesXml, fixes) : '';
    const enc = new TextEncoder();
    const files: { name: string; data: Uint8Array }[] = [];
    // mimetype を先頭に (ライブラリは先頭の mimetype で種類を見る)。名前は元の大きさの文字のまま
    const names = ZipReader.listEntries(buf).map(e => e.name.replaceAll('\\', '/').replace(/^\/+/, '')).filter(n => !n.endsWith('/'));
    names.sort((a, b) => Number(!/^mimetype$/i.test(a)) - Number(!/^mimetype$/i.test(b)));
    for (const name of names) {
      if (/^content\.xml$/i.test(name)) files.push({ name, data: enc.encode(newContent) });
      else if (/^styles\.xml$/i.test(name) && newStyles) files.push({ name, data: enc.encode(newStyles) });
      else { const b = await z.bytes(name); if (b) files.push({ name, data: b }); }
    }
    return storedZip(files);
  } catch {
    return null;   // 読めないものは元のまま渡す (ライブラリか内蔵の読み取りが知らせを出す)
  }
}

/**
 * 描き手 (@silurus/ooxml の number-format) の書式の計算の入口から呼ばれる (src/common/lib-patches.mjs の ooxml-numfmt-hook)。
 * 印のある書式、[DBNum1]〜[DBNum3]・午前/午後 を持つ書式だけを内蔵の計算で出し、それ以外は undefined (描き手の計算のまま)。
 * divisors: 区画ごとの割る数 (百万単位など)。1 以外があれば、内蔵の計算では区画を選べないので描き手に任せる (印の書式には付かない)
 */
export function odfLibFormat(value: number, formatCode: string, date1904?: boolean, divisors?: number[]): { text: string; color?: string } | undefined {
  if (typeof formatCode !== 'string' || !OURS.test(formatCode)) return undefined;
  const own = odfLibUnmark(formatCode);
  if (own === null && (formatCode.includes(MARK) || divisors?.some(d => d !== 1))) return undefined;
  try {
    const r = NumFmt.format(value, own ?? formatCode, { date1904: !!date1904 });
    return r.color ? { text: r.text, color: r.color } : { text: r.text };
  } catch {
    return undefined;
  }
}
