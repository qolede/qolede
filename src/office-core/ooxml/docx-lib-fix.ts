// =================================================================================================
// 【追加 0.14181】表示用ライブラリへ渡す前の Word (docx) の、ライブラリが仕様どおりに扱わない形を直す (ECMA-376 Part 1)
//   ・17.7.3 切り替えの性質: 段落と文字のスタイルの両方で太字などのとき、重ねると打ち消すが、ライブラリは後のものを使う。
//     食い違うランにだけ直接の書式を足す。表のスタイルが同じ性質を持つ表の中や、docDefaults で入の性質は、手を入れない
//   ・17.13.5 表のセルなどの中の、移動先の段落のまとまり (w:moveTo) が出ないので、ほどく
//   ・17.3.2 向きの指定 (w:dir・w:bdo) の中の字が出ないので、ほどく (0.18501)
//   ・17.16.5.19 EQ の欄 (丸で囲んだ字・ふりがな・分数) と、欄の命令の中の欄は docx-fields (0.18501)
//   ・17.4.22 hMerge (横の結合) を読まないので、gridSpan にする
//   ・17.16.4.3 書式の指定 \* の ROMAN・ARABIC を大文字で書くと効かないので、Roman・Arabic にする
//   ・17.16 結果の字を持たない欄 (MACROBUTTON・GOTOBUTTON・FORMDROPDOWN・SYMBOL) が出ないので、字を足す (docx-fields。0.14481)
//   ・17.18.59 番号の形式: ライブラリが算用数字で出す形 (イロハ・⑶・丙・寅・* †・1st など) は、こちらで数えて番号の字を渡す (0.14481)
// どれにも当たらなければ null (呼ぶ側は元のまま渡す)。内蔵の読み取りには直す前のバイト列を渡す
// =================================================================================================
import { DOCX_LIB_FIX_BYTES } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { ZipReader } from '../../common/archive/zip';
import { storedZip } from './flat-opc';
import { openZip, parseXml } from '../common/prelude';
import { DocxDoc, paraItems } from './docx';
import { RE_EMPTY_FIELDS, fillEmptyFields } from './docx-fields';
import '../common/page-flow';   // DocxDoc.paraProps (段落の番号の指定をスタイルからも引く)

const TOGGLES = ['b', 'i', 'caps', 'smallCaps', 'strike', 'vanish'] as const;
type Toggle = typeof TOGGLES[number];
type Toggles = Partial<Record<Toggle, boolean>>;

const RE_MOVE = /<(?:[\w.-]+:)?moveTo(?:\s[^>]*)?>\s*<(?:[\w.-]+:)?(?:p|tbl)[\s/>]/;
const RE_HMERGE = /<(?:[\w.-]+:)?hMerge[\s/>]/;
const RE_DIR = /<(?:[\w.-]+:)?(?:dir|bdo)[\s>]/;
const RE_UPPER = /\\\*\s*(?:ROMAN|ARABIC)\b/;
const fixSwitch = (s: string) => s.replace(/(\\\*\s*)ROMAN\b/g, '$1Roman').replace(/(\\\*\s*)ARABIC\b/g, '$1Arabic');

const kids = (e: Element, name?: string) => Array.from(e.children).filter(c => !name || c.localName === name);
const kid = (e: Element | null | undefined, name: string) => (e ? Array.from(e.children).find(c => c.localName === name) : undefined);
const val = (e: Element | undefined) => e ? e.getAttribute('w:val') ?? e.getAttribute('val') ?? Array.from(e.attributes).find(a => a.localName === 'val')?.value ?? null : null;
const isOn = (e: Element) => !/^(?:0|false|off|none)$/.test(val(e) ?? '');
const all = (d: Document | Element) => Array.from(d.getElementsByTagName('*'));
const attrOf = (e: Element, name: string) => Array.from(e.attributes).find(a => a.localName === name)?.value;

interface Style { basedOn: string | null; toggles: Toggles; any: Set<Toggle>; }
interface Styles { map: Map<string, Style>; defPara: string | null; defTable: string | null; docOn: Set<Toggle>; para: string[]; chars: string[]; }

function readStyles(d: Document): Styles {
  const out: Styles = { map: new Map(), defPara: null, defTable: null, docOn: new Set(), para: [], chars: [] };
  for (const e of kids(d.documentElement)) {
    if (e.localName === 'docDefaults') {
      for (const t of kids(kid(kid(e, 'rPrDefault'), 'rPr') ?? e)) if ((TOGGLES as readonly string[]).includes(t.localName) && isOn(t)) out.docOn.add(t.localName as Toggle);
      continue;
    }
    if (e.localName !== 'style') continue;
    const id = attrOf(e, 'styleId'), type = attrOf(e, 'type');
    if (!id) continue;
    const toggles: Toggles = {};
    for (const t of TOGGLES) { const x = kid(kid(e, 'rPr'), t); if (x) toggles[t] = isOn(x); }
    // any: 表のスタイルの条件付きの書式 (tblStylePr) の中も含めて、性質の指定があるか
    const any = new Set(all(e).filter(x => x.parentElement?.localName === 'rPr' && (TOGGLES as readonly string[]).includes(x.localName)).map(x => x.localName as Toggle));
    out.map.set(id, { basedOn: val(kid(e, 'basedOn')), toggles, any });
    const def = /^(?:1|true|on)$/.test(attrOf(e, 'default') ?? '');
    if (type === 'paragraph') { out.para.push(id); if (def) out.defPara = id; }
    else if (type === 'character') out.chars.push(id);
    else if (type === 'table' && def) out.defTable = id;
  }
  return out;
}
/* basedOn をたどって、先に見つかった値 */
function chain(s: Styles, id: string | null, t: Toggle): boolean | undefined {
  for (let i = 0, x = id ? s.map.get(id) : undefined; x && i < 32; i++, x = x.basedOn ? s.map.get(x.basedOn) : undefined) {
    if (x.toggles[t] !== undefined) return x.toggles[t];
  }
  return undefined;
}
function chainHas(s: Styles, id: string | null, t: Toggle): boolean {
  for (let i = 0, x = id ? s.map.get(id) : undefined; x && i < 32; i++, x = x.basedOn ? s.map.get(x.basedOn) : undefined) {
    if (x.any.has(t)) return true;
  }
  return false;
}
/* 食い違いが起きうる文字のスタイル (段落のスタイルが入で、文字のスタイルに指定がある性質があるもの) */
function clashingChars(s: Styles): Set<string> {
  const on = TOGGLES.filter(t => !s.docOn.has(t) && s.para.some(p => chain(s, p, t) === true));
  return new Set(s.chars.filter(c => on.some(t => chain(s, c, t) !== undefined)));
}

function fixToggles(doc: Document, s: Styles, chars: Set<string>): number {
  let n = 0;
  for (const rs of all(doc).filter(e => e.localName === 'rStyle' && chars.has(val(e) ?? ''))) {
    const rPr = rs.parentElement, r = rPr?.parentElement;
    if (!rPr || !r || r.localName !== 'r') continue;
    let p: Element | null = r.parentElement;
    while (p && p.localName !== 'p') p = p.parentElement;
    if (!p) continue;
    const pStyle = val(kid(kid(p, 'pPr'), 'pStyle')) ?? s.defPara;
    const tables: (string | null)[] = [];
    for (let a = p.parentElement; a; a = a.parentElement) if (a.localName === 'tbl') tables.push(val(kid(kid(a, 'tblPr'), 'tblStyle')) ?? s.defTable);
    for (const t of TOGGLES) {
      const c = chain(s, val(rs), t);
      if (c === undefined || s.docOn.has(t) || kid(rPr, t) || chain(s, pStyle, t) !== true || tables.some(id => chainHas(s, id, t))) continue;
      const e = doc.createElementNS(rPr.namespaceURI, rPr.prefix ? rPr.prefix + ':' + t : t);
      e.setAttributeNS(rPr.namespaceURI, rPr.prefix ? rPr.prefix + ':val' : 'val', c ? '0' : '1');
      rPr.insertBefore(e, rs.nextSibling);
      n++;
    }
  }
  return n;
}
function fixStructure(doc: Document): number {
  let n = 0;
  for (const e of all(doc)) {
    // 【追加 0.18501】向きの指定 (w:dir・w:bdo、17.3.2) の中の字が出ないので、ほどく
    if ((e.localName === 'moveTo' && kids(e).some(c => c.localName === 'p' || c.localName === 'tbl')) || e.localName === 'dir' || e.localName === 'bdo') {
      e.replaceWith(...Array.from(e.childNodes));
      n++;
    } else if (e.localName === 'tr') {
      let head: Element | null = null;
      for (const tc of kids(e, 'tc')) {
        const tcPr = kid(tc, 'tcPr'), h = kid(tcPr, 'hMerge');
        if (!h) { head = null; continue; }
        if (val(h) === 'restart') { head = tc; h.remove(); n++; continue; }
        if (!head) continue;
        const headPr = kid(head, 'tcPr')!;
        let span = kid(headPr, 'gridSpan');
        const width = (x: Element | undefined) => Number(val(x)) || 1;
        const total = width(span) + width(kid(tcPr, 'gridSpan'));
        if (!span) {
          span = doc.createElementNS(headPr.namespaceURI, headPr.prefix ? headPr.prefix + ':gridSpan' : 'gridSpan');
          headPr.insertBefore(span, kid(headPr, 'tcW')?.nextSibling ?? headPr.firstChild);
        }
        span.setAttributeNS(headPr.namespaceURI, headPr.prefix ? headPr.prefix + ':val' : 'val', String(total));
        tc.remove();
        n++;
      }
    }
  }
  return n;
}
function fixFields(doc: Document): number {
  let n = 0;
  for (const e of all(doc)) {
    if (e.localName === 'instrText') {
      const t = e.textContent || '', u = fixSwitch(t);
      if (u !== t) { e.textContent = u; n++; }
    } else if (e.localName === 'fldSimple') {
      for (const a of Array.from(e.attributes)) if (a.localName === 'instr') { const u = fixSwitch(a.value); if (u !== a.value) { a.value = u; n++; } }
    }
  }
  return n;
}

// ---- 【追加 0.14481】番号の形式 (17.18.59) -------------------------------------------------------
/* 表示用ライブラリが算用数字で出す形式 */
const LIB_NO_FMT = new Set(['iroha', 'irohaFullWidth', 'chicago', 'hex', 'ideographEnclosedCircle', 'ordinal', 'decimalEnclosedParen', 'decimalEnclosedFullstop',
  'ideographTraditional', 'ideographZodiac', 'ideographZodiacTraditional']);
const RE_NUMFMT = new RegExp('numFmt\\s[^>]*val\\s*=\\s*["\'](?:' + [...LIB_NO_FMT, 'decimalEnclosedCircle'].join('|') + ')["\']');

/* 上の形式を使う番号の定義の段落を、番号の字をそのまま持つ番号 (bullet) に付け替える。ほかの段落の数え方が変わらないように、その定義の段落はすべて付け替える。
 *  本文 (document.xml) だけを扱う。doc と num を書き換えて、付け替えた数を返す */
function fixNumbers(doc: Document, num: Document, stylesText: string | null, numText: string): number {
  const d = Object.create(DocxDoc.prototype) as DocxDoc;
  d.parseDefs(stylesText, 'styles.xml', numText, 'numbering.xml');
  const items: { p: Element; absId: string; numId: string; ilvl: number; text: string }[] = [];
  const need = new Set<string>();
  for (const p of all(doc)) {
    if (p.localName !== 'p' || !/wordprocessingml/.test(p.namespaceURI || '')) continue;
    let fb = p.parentElement;   // 代わりの中身 (mc:Fallback) は同じ段落の写しなので数えない
    while (fb && fb.localName !== 'Fallback') fb = fb.parentElement;
    if (fb) continue;
    const info = d.paraProps(paraItems(p)[0], {} as never).numInfo;
    if (!info) continue;
    const L = d.lvlOf(info.numId, info.ilvl), r = d.nextNumber(info.numId, info.ilvl);
    if (!L || !r) continue;
    const absId = L.absId || '';
    items.push({ p, absId, numId: info.numId, ilvl: info.ilvl, text: r.text });
    if (r.lvl.fmt === 'bullet') continue;
    // この番号の字が参照する段の形式と、その値
    for (const m of r.lvl.text.matchAll(/%([1-9])/g)) {
      const k = Number(m[1]) - 1, fmt = r.lvl.isLgl && k <= info.ilvl ? 'decimal' : (L.n.ov.get(k)?.lvl || L.a.lvls.get(k) || r.lvl).fmt;
      if (LIB_NO_FMT.has(fmt) || (fmt === 'decimalEnclosedCircle' && (d.counters.get(absId)?.[k] ?? 0) > 20)) need.add(absId);
    }
  }
  if (!need.size) return 0;
  const root = num.documentElement, ns = root.namespaceURI, pre = root.prefix ? root.prefix + ':' : '';
  const el = (name: string, attrs: Record<string, string>) => {
    const e = num.createElementNS(ns, pre + name);
    for (const [k, v] of Object.entries(attrs)) e.setAttributeNS(ns, pre + k, v);
    return e;
  };
  const abstracts = new Map(kids(root, 'abstractNum').map(a => [attrOf(a, 'abstractNumId')!, a]));
  const nums = new Map(kids(root, 'num').map(n => [attrOf(n, 'numId')!, n]));
  const firstNum = kids(root, 'num')[0] ?? null;
  const made = new Map<string, string>();
  // 足す番号は、今ある abstractNumId・numId より後ろから
  let next = [...abstracts.keys(), ...nums.keys()].reduce((m, x) => Math.max(m, Number(x) || 0), 0) + 1, n = 0;
  for (const it of items) {
    if (!need.has(it.absId)) continue;
    const key = it.numId + ':' + it.ilvl + ':' + it.text;
    let id = made.get(key);
    if (!id) {
      const ov = kids(nums.get(it.numId)!, 'lvlOverride').find(o => attrOf(o, 'ilvl') === String(it.ilvl));
      const src = kid(ov, 'lvl') ?? kids(abstracts.get(d.lvlOf(it.numId, it.ilvl)!.absId || '')!, 'lvl').find(l => attrOf(l, 'ilvl') === String(it.ilvl));
      if (!src) continue;
      id = String(next++);
      const lvl = src.cloneNode(true) as Element;
      for (const c of kids(lvl)) if (['numFmt', 'lvlText', 'lvlRestart', 'isLgl', 'pStyle'].includes(c.localName)) c.remove();
      const after = kid(lvl, 'start')?.nextSibling ?? lvl.firstChild;
      lvl.insertBefore(el('numFmt', { val: 'bullet' }), after);
      lvl.insertBefore(el('lvlText', { val: it.text }), after);
      const a = el('abstractNum', { abstractNumId: id });
      a.appendChild(lvl);
      root.insertBefore(a, firstNum);
      const nn = el('num', { numId: id });
      nn.appendChild(el('abstractNumId', { val: id }));
      root.appendChild(nn);
      made.set(key, id);
    }
    // 段落の w:pPr に番号を直接書く
    const wns = it.p.namespaceURI, wp = it.p.prefix ? it.p.prefix + ':' : '';
    const make = (name: string, v?: string) => { const e = doc.createElementNS(wns, wp + name); if (v !== undefined) e.setAttributeNS(wns, wp + 'val', v); return e; };
    let pPr = kid(it.p, 'pPr');
    if (!pPr) { pPr = make('pPr'); it.p.insertBefore(pPr, it.p.firstChild); }
    kid(pPr, 'numPr')?.remove();
    const numPr = make('numPr');
    numPr.append(make('ilvl', String(it.ilvl)), make('numId', id));
    const before = kids(pPr).find(c => !['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl'].includes(c.localName));
    pPr.insertBefore(numPr, before ?? null);
    n++;
  }
  return n;
}

/* ライブラリへ渡す docx (ZIP)。直す所が無い・読めない・大きすぎるときは null (呼ぶ側は元のまま渡す) */
export async function docxLibFixZip(buf: ArrayBuffer): Promise<Uint8Array | null> {
  try {
    const z = await openZip(buf);
    const names = ZipReader.listEntries(buf).map(e => e.name.replaceAll('\\', '/').replace(/^\/+/, '')).filter(x => !x.endsWith('/'));
    const parts = names.filter(x => /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i.test(x));
    if (parts.reduce((s, x) => s + z.size(x.toLowerCase()), z.size('word/styles.xml')) > DOCX_LIB_FIX_BYTES) return null;
    const stylesText = await z.text('word/styles.xml');
    const styles = stylesText ? readStyles(parseXml(stylesText, 'styles.xml')) : null;
    const chars = styles ? clashingChars(styles) : new Set<string>();
    const used = chars.size ? new RegExp('rStyle\\s[^>]*val\\s*=\\s*["\'](?:' + [...chars].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')["\']') : null;
    const out = new Map<string, Uint8Array>();
    const numText = await z.text('word/numbering.xml');
    const numbering = !!numText && RE_NUMFMT.test(numText);
    for (const name of parts) {
      const text = await z.text(name.toLowerCase());
      if (!text) continue;
      const toggle = !!used && used.test(text), structure = RE_MOVE.test(text) || RE_HMERGE.test(text) || RE_DIR.test(text), field = RE_UPPER.test(text);
      const list = numbering && /^word\/document\.xml$/i.test(name);
      const empty = RE_EMPTY_FIELDS.test(text);
      if (!toggle && !structure && !field && !list && !empty) continue;
      const doc = parseXml(text, name);
      if (doc.getElementsByTagName('parsererror').length) continue;   // 途中で壊れた部品は書き直さない (読めた所だけになる)
      let n = 0;
      if (toggle) n += fixToggles(doc, styles!, chars);
      if (structure) n += fixStructure(doc);
      if (field) n += fixFields(doc);
      if (empty) n += fillEmptyFields(doc, false);
      if (list) {
        const num = parseXml(numText!, 'numbering.xml');
        const m = fixNumbers(doc, num, stylesText || null, numText!);
        if (m) out.set('word/numbering.xml', new TextEncoder().encode(new XMLSerializer().serializeToString(num)));
        n += m;
      }
      if (n) out.set(name, new TextEncoder().encode(new XMLSerializer().serializeToString(doc)));
    }
    if (!out.size) return null;
    const files: { name: string; data: Uint8Array }[] = [];
    for (const name of names) {
      const data = out.get(name) ?? await z.bytes(name.toLowerCase());
      if (data) files.push({ name, data });
    }
    return storedZip(files);
  } catch (e) {
    ignored('直せない docx は元のまま渡す', e);
    return null;
  }
}
