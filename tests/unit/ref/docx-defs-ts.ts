// 【凍結 0.10783】0.10782 までの src/office-core/docx.ts の DocxDoc のスタイルと番号の定義の読み (parseStyles・chain・styleP・styleR・styleT・
// parseNumbering・lvlOf・nextNumber)。試験で rust/kernels/src/office/ooxml/docx.rs の docx_defs を通した DocxDoc と比べる。直さない
import { ooxmlAll, ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum, onOff, ooxmlPath } from '../../../src/office-core/common/prelude';
import type { WPPr, WRPr, WTableStyle } from '../../../src/office-core/ooxml/docx';
import { readPPr, readRPr, ilvlOf } from './docx-props-ts';
import { fmtListNum, mapSymbol } from './docx-numfmt-ts';
interface WStyle {
  type: string | null; basedOn: string | null; pPr: Element | null; rPr: Element | null; tblPr: Element | null; tcPr: Element | null;
  cond: Map<string, { pPr: Element | null; rPr: Element | null; tblPr: Element | null; tcPr: Element | null; trPr: Element | null }>; name: string;
}
interface WLvl { start: number; fmt: string; text: string; suff: string; restart: number | null; isLgl: boolean; jc: string | null; pPr: Element | null; rPr: Element | null; }
interface WNum { abs: string | null; ov: Map<number, { start: number | null; lvl: WLvl | null }>; }
export class RefDefs {
  defP!: WPPr; defR!: WRPr; styles!: Map<string, WStyle>; defParaStyle!: string | null; defTableStyle!: string | null;
  cacheP!: Map<string, WPPr>; cacheR!: Map<string, WRPr>; cacheT!: Map<string, WTableStyle>;
  abs!: Map<string, { lvls: Map<number, WLvl>; link: string | null }>; nums!: Map<string, WNum>;
  counters!: Map<string, (number | null)[]>; numStarted!: Set<string>;
  parseStyles(doc: Document | null) {
    this.defP = {};
    this.defR = { sz: 21 };
    this.styles = new Map();
    this.defParaStyle = null;
    this.defTableStyle = null;
    this.cacheP = new Map();
    this.cacheR = new Map();
    this.cacheT = new Map();
    if (!doc) return;
    const dd = ooxmlAll(doc, 'docDefaults')[0];
    if (dd) {
      this.defR = readRPr(ooxmlPath(dd, 'rPrDefault', 'rPr'), { sz: 20 });
      this.defP = readPPr(ooxmlPath(dd, 'pPrDefault', 'pPr'), {});
    } else this.defR = { sz: 20 };
    for (const s of ooxmlChildren(doc.documentElement, 'style')) {
      const id = ooxmlAttr(s, 'styleId');
      const type = ooxmlAttr(s, 'type');
      const cond: WStyle['cond'] = new Map();
      for (const c of ooxmlChildren(s, 'tblStylePr')) cond.set(ooxmlAttr(c, 'type') || '', { pPr: ooxmlChild(c, 'pPr'), rPr: ooxmlChild(c, 'rPr'), tblPr: ooxmlChild(c, 'tblPr'), tcPr: ooxmlChild(c, 'tcPr'), trPr: ooxmlChild(c, 'trPr') });
      if (!id) continue;   // 【変更 0.382】番号の無いスタイルは引けないので入れない
      this.styles.set(id, { type, basedOn: ooxmlAttr(ooxmlChild(s, 'basedOn'), 'val'), pPr: ooxmlChild(s, 'pPr'), rPr: ooxmlChild(s, 'rPr'), tblPr: ooxmlChild(s, 'tblPr'), tcPr: ooxmlChild(s, 'tcPr'), cond,
        name: ooxmlAttr(ooxmlChild(s, 'name'), 'val') || '' });
      const isDef = ooxmlAttr(s, 'default') === '1' || ooxmlAttr(s, 'default') === 'true';
      if (isDef && type === 'paragraph') this.defParaStyle = id;
      if (isDef && type === 'table') this.defTableStyle = id;
    }
  }
  // スタイルの継承 (basedOn) をたどり、いちばん元のスタイルから順の並びにする (循環と 32 段を超えるものは止める)
  chain(id: string | null) {
    const out: WStyle[] = [];
    const seen = new Set<string>();
    let s: WStyle | undefined;
    while (id && (s = this.styles.get(id)) && !seen.has(id) && out.length < 32) {
      seen.add(id);
      out.unshift(s);
      id = s.basedOn;
    }
    return out;
  }
  // スタイルの段落の書式 (継承を重ねたもの)。作ったものは覚えて使い回す
  styleP(id: string | null): WPPr {
    if (!id) return {};
    let P = this.cacheP.get(id);
    if (!P) {
      P = {};
      for (const s of this.chain(id)) P = readPPr(s.pPr, P);
      this.cacheP.set(id, P);
    }
    return P;
  }
  // スタイルの文字の書式 (継承を重ねたもの)。作ったものは覚えて使い回す
  styleR(id: string | null): WRPr {
    if (!id) return {};
    let R = this.cacheR.get(id);
    if (!R) {
      R = {};
      for (const s of this.chain(id)) R = readRPr(s.rPr, R);
      this.cacheR.set(id, R);
    }
    return R;
  }
  // 表のスタイル: 表全体の設定と、条件付きの書式 (見出し行・縞模様など)
  styleT(id: string | null): WTableStyle | null {
    if (!id) return null;
    let T = this.cacheT.get(id);
    if (T) return T;
    T = { tblPr: [], tcPr: [], pPr: {}, rPr: {}, cond: new Map() };
    for (const s of this.chain(id)) {
      if (s.tblPr) T.tblPr.push(s.tblPr);
      if (s.tcPr) T.tcPr.push(s.tcPr);
      T.pPr = readPPr(s.pPr, T.pPr);
      T.rPr = readRPr(s.rPr, T.rPr);
      for (const [k, v] of s.cond) {
        const cur = T.cond.get(k) || { pPr: {}, rPr: {}, tblPr: [], tcPr: [] };
        cur.pPr = readPPr(v.pPr, cur.pPr);
        cur.rPr = readRPr(v.rPr, cur.rPr);
        if (v.tblPr) cur.tblPr.push(v.tblPr);
        if (v.tcPr) cur.tcPr.push(v.tcPr);
        T.cond.set(k, cur);
      }
    }
    this.cacheT.set(id, T);
    return T;
  }

  // ---- 箇条書きの番号 -------------------------------------------------------------------------
  parseNumbering(doc: Document | null) {
    this.abs = new Map();
    this.nums = new Map();
    this.counters = new Map();
    this.numStarted = new Set();
    if (!doc) return;
    const readLvl = (l: Element): WLvl => ({
      start: ooxmlNum(ooxmlAttr(ooxmlChild(l, 'start'), 'val'), 1),
      fmt: ooxmlAttr(ooxmlChild(l, 'numFmt'), 'val') || 'decimal',
      text: ooxmlChild(l, 'lvlText') ? (ooxmlAttr(ooxmlChild(l, 'lvlText'), 'val') || '') : '',
      suff: ooxmlAttr(ooxmlChild(l, 'suff'), 'val') || 'tab',
      restart: ooxmlChild(l, 'lvlRestart') ? ooxmlNum(ooxmlAttr(ooxmlChild(l, 'lvlRestart'), 'val'), null) : null,
      isLgl: !!onOff(ooxmlChild(l, 'isLgl')),
      jc: ooxmlAttr(ooxmlChild(l, 'lvlJc'), 'val'),
      pPr: ooxmlChild(l, 'pPr'),
      rPr: ooxmlChild(l, 'rPr')
    });
    for (const a of ooxmlChildren(doc.documentElement, 'abstractNum')) {
      const lv = new Map<number, WLvl>();
      for (const l of ooxmlChildren(a, 'lvl')) lv.set(ilvlOf(ooxmlAttr(l, 'ilvl')), readLvl(l));
      const aid = ooxmlAttr(a, 'abstractNumId');
      if (aid) this.abs.set(aid, { lvls: lv, link: ooxmlAttr(ooxmlChild(a, 'numStyleLink'), 'val') });
    }
    for (const n of ooxmlChildren(doc.documentElement, 'num')) {
      const ov: WNum['ov'] = new Map();
      for (const o of ooxmlChildren(n, 'lvlOverride')) {
        const so = ooxmlChild(o, 'startOverride'), l = ooxmlChild(o, 'lvl');
        ov.set(ilvlOf(ooxmlAttr(o, 'ilvl')), { start: so ? ooxmlNum(ooxmlAttr(so, 'val'), null) : null, lvl: l ? readLvl(l) : null });
      }
      const nid = ooxmlAttr(n, 'numId');
      if (nid) this.nums.set(nid, { abs: ooxmlAttr(ooxmlChild(n, 'abstractNumId'), 'val'), ov });
    }
  }
  // 番号付けの定義 (numId) と段 (ilvl) から、その段の書式 (番号の形・字下げなど) を引く。スタイルにつないだ定義 (numStyleLink) もたどる
  lvlOf(numId: string, ilvl: number) {
    const n = this.nums.get(numId);
    if (!n) return null;
    let absId = n.abs;
    let a = absId ? this.abs.get(absId) : undefined;
    // numStyleLink: スタイル側の番号定義を使う
    for (let g = 0; a?.link && g < 4; g++) {
      const P = this.styleP(a.link);
      const n2 = P.numId ? this.nums.get(P.numId) : null;
      if (!n2) break;
      absId = n2.abs;
      a = absId ? this.abs.get(absId) : undefined;
    }
    if (!a) return null;
    const o = n.ov.get(ilvl);
    const lvl = o?.lvl || a.lvls.get(ilvl);
    return lvl ? { lvl, absId, a, ov: o, n } : null;
  }
  // 番号を 1 つ進めて文字を返す
  nextNumber(numId: string, ilvl: number) {
    const L = this.lvlOf(numId, ilvl);
    if (!L) return null;
    const { lvl, a } = L;
    const absId = L.absId || '';
    let cs = this.counters.get(absId);
    if (!cs) { cs = new Array<number | null>(9).fill(null); this.counters.set(absId, cs); }
    const key = numId + ':' + ilvl;
    if (L.ov && L.ov.start !== null && !this.numStarted.has(key)) { cs[ilvl] = null; this.numStarted.add(key); }
    const startOf = (k: number) => {
      const o = L.n.ov.get(k);
      if (o && o.start !== null) return o.start;
      const l = o?.lvl || a.lvls.get(k);
      return l ? l.start : 1;
    };
    cs[ilvl] = cs[ilvl] === null ? startOf(ilvl) : cs[ilvl] + 1;
    for (let k = ilvl + 1; k < 9; k++) {
      const l = a.lvls.get(k);
      if (!l || l.restart === null || l.restart === undefined || l.restart > ilvl) cs[k] = null;
    }
    let text = lvl.text;
    if (lvl.fmt === 'bullet') {
      const R = readRPr(lvl.rPr, {});
      const font = R.fA || R.fH || '';
      text = Array.from(text).map(ch => /symbol|wingdings/i.test(font) || ch.charCodeAt(0) >= 0xF000 ? mapSymbol(font, ch.charCodeAt(0)) : ch).join('');
    } else {
      text = text.replace(/%([1-9])/g, (_m: string, d: string) => {
        const k = Number(d) - 1;
        const v = cs[k] === null ? startOf(k) : cs[k];
        const ok = L.n.ov.get(k);
        const l = ok?.lvl || a.lvls.get(k) || lvl;
        // 【変更 0.3485】法令の番号 (isLgl) はその段の番号も算用数字にする (ECMA-376 17.9.4)。0.3484 までは上の段だけだった (E5)
        return fmtListNum(v, lvl.isLgl && k <= ilvl ? 'decimal' : l.fmt);
      });
    }
    return { text, lvl };
  }

}
