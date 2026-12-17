import { EMU_PER_PX, OfficeError, diagonalLinesCss, ooxmlAll, ooxmlAttr, fontStack, imagePlaceholder, ooxmlChild, ooxmlChildren, ooxmlNum, onOff, ooxmlPath, ptToPx, readRels, ooxmlRelId, safeUrl, svgEl, ooxmlText } from './prelude';
import { htmlEl } from '../common/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { ommlParaMaths, ommlToMath } from './omml';
import { mathDom } from './odf-math';
import { Dml } from './dml';
import { DocxDoc, fieldKind, mapSymbol, readBorder, readPPr, readRPr, roman, shdFill, simpleFlow, vmlColor, vmlLen, vmlStyle, wBorderCss } from './docx';
import { TWIPS_PER_PT, twPx } from './units';
import type { OfficeRel } from './prelude';
import type { DmlCtx } from './dml';
import type { WBorder, WFlow, WPPr, WRPr } from './docx';
import { yieldToMain } from '../common/yield-main';   // 【追加 0.3756】K9
import { WORD_NEST_DEPTH } from '../common/limits';   // 【追加 0.5381】
// 【追加 0.325】型。セクション (用紙の大きさ・余白・段組み・文書グリッド・ヘッダーとフッターの関係 ID。長さは twip)
interface WSect {
  pgW: number; pgH: number; mT: number; mB: number; mL: number; mR: number; hdr: number; ftr: number; cols: number; colSp: number;
  type: string; titlePg: boolean; vertical: boolean; grid: { type: string; pitch: number } | null;
  headers: Record<string, string | null>; footers: Record<string, string | null>; pgStart: number | null;
}
/** 脚注・文末脚注の参照 */
interface WNoteRef { kind: 'fn' | 'en'; id: string | null; n: number; }
/** 用紙 1 枚 (flow は中身を足す先。段組みなら段の入れ物) */
interface WPage { el: HTMLElement; body: HTMLElement; flow: HTMLElement; sect: WSect; fresh: boolean; notes: WNoteRef[]; firstOfSect: boolean; num?: number; }
/** 読んでいる途中のフィールド (instr は命令の文字、phase は instr → result) */
interface WField { instr: string; phase: string; R: WRPr; skip?: boolean; pushed?: WParaBuilder; }
// 【追加 0.948】フィールドの山の中の「隠す」もの (指示の途中 'instr' か、値を差し替えた skip) の数を、山 (配列) に持つ。
// 0.946 までは字のたびに山の全部を見ており、閉じない begin・separate の組を並べた文書で、組の数の 2 乗の時間がかかった
// (10 万組で 16 秒、本文の描画が止まる。.doc は 0.900 で直した 0.877 のレビューの R7 の docx の側)
type WFieldStack = WField[] & { hidden?: number };
const fldHidden = (fld: WField[], d: number) => { (fld as WFieldStack).hidden = ((fld as WFieldStack).hidden || 0) + d; };
/** 組んでいる段落 (stack はリンクなどの入れ子、cur はいま足す先) */
interface WParaBuilder {
  p: HTMLElement; stack: HTMLElement[]; P: WPPr; geo: { indL: number }; hasContent: boolean;
  lastSpan: HTMLElement | null; lastCss: string | null; split: boolean; readonly cur: HTMLElement;
  fitBox?: { id: string | null; el: HTMLElement } | null;   // 【追加 0.3485】幅を合わせる文字の箱 (w:fitText の同じ組の文字を入れる)
  push(e: HTMLElement): void; pop(): void; add(node: Node, content?: boolean): void; splitPage?: () => Promise<void>;
}
/** 描くときの手がかり (本文・表のセル・脚注・ヘッダーで作り直して渡す) */
interface WRenderCtx {
  rels: Map<string, OfficeRel>; sect: WSect; allowBreaks: boolean; lrpb?: boolean; fld: WField[]; flow: WFlow;
  pageEl: () => HTMLElement; stale?: () => boolean; prev: { el: HTMLElement; sid: string | null; ctxSp: boolean } | null;
  pb?: WParaBuilder; pageNum?: number; numPages?: number; noteNum?: string | number;
  tblP?: WPPr | null; tblR?: WRPr | null; inTable?: boolean; inShape?: boolean;
  dgDepth?: number;   // 【追加 0.948】SmartArt の入れ子の深さ (テキストボックスの中の図へ引き継ぐ)
  tblDepth?: number;  // 【追加 0.5381】表の中の表の深さ (WORD_NEST_DEPTH まで描く)
  deepCut?: boolean;  // 【追加 0.5381】省いた知らせを出した (表のセルごとに 1 度)
}
/** 浮動する図の置き方 (rH・rV は基準、off は基準からのずれ px、al は寄せ方) */
interface WFloatSpec {
  rH: string; offH: number | null; alH: string | null; rV: string; offV: number | null; alV: string | null;
  wrap: string; behind: boolean; dist: { l: number; r: number; t: number; b: number };
}
/** タブ位置を後で合わせる段落 1 つ分 */
interface WTabGroup { P: WPPr; tabs: HTMLElement[]; stops?: { pos: number; val: string | null; leader: string | null }[]; }
// 用紙の並び。改ページ・セクション区切りで次の用紙を作る。
class PageFlow {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare host: HTMLElement;
  declare pages: WPage[];
  declare cur: WPage;
  constructor(host: HTMLElement) { this.host = host; this.pages = []; this.cur = null!; }   // cur は newPage で入れる
  // 新しいページ (用紙・余白・段組) を作って文書の末尾に足し、今のページにする
  newPage(sect: WSect, firstOfSect: boolean) {
    const pg = htmlEl('section', 'ofd-page');
    const body = htmlEl('div', 'ofd-body');
    pg.appendChild(body);
    this.host.appendChild(pg);
    const page: WPage = { el: pg, body, flow: body, sect, fresh: true, notes: [], firstOfSect: !!firstOfSect };
    this.style(page, sect);
    this.pages.push(page);
    this.cur = page;
    return page;
  }
  // ページの大きさ・余白・縦書き・行の格子をセクションの設定から入れる
  style(page: WPage, sect: WSect) {
    const pg = page.el;
    const W = twPx(sect.pgW), H = twPx(sect.pgH);
    pg.style.padding = twPx(sect.mT) + 'px ' + twPx(sect.mR) + 'px ' + twPx(sect.mB) + 'px ' + twPx(sect.mL) + 'px';
    if (sect.vertical) {
      pg.classList.add('ofd-vert');
      pg.style.height = H + 'px';
      pg.style.minWidth = W + 'px';
    } else {
      pg.style.width = W + 'px';
      pg.style.minHeight = H + 'px';
    }
    page.sect = sect;
    this.columns(page, sect);
  }
  // 段組が 2 段以上なら段の入れ物を作り、そこへ流し込むようにする
  columns(page: WPage, sect: WSect) {
    if (sect.cols > 1) {
      const c = htmlEl('div', 'ofd-cols');
      c.style.columnCount = String(sect.cols);
      c.style.columnGap = twPx(sect.colSp) + 'px';
      page.body.appendChild(c);
      page.flow = c;
    } else page.flow = page.body;
  }
  append(el: Node, content?: boolean) {
    this.cur.flow.appendChild(el);
    if (content) this.cur.fresh = false;
  }
  breakPage() {
    if (!this.cur.fresh) this.newPage(this.cur.sect, false);
  }
  section(sect: WSect) {
    if (sect.type === 'continuous' || sect.type === 'nextColumn') { this.columns(this.cur, sect); return; }
    if (this.cur.fresh) { this.style(this.cur, sect); this.cur.firstOfSect = true; }
    else this.newPage(sect, true);
  }
}

// 【変更 0.353】DocxDoc の prototype に足すもの。this を DocxDoc として型を検査する (noImplicitThis)
const docxFlow = {
  // セクションの設定 (sectPr: 用紙・余白・ヘッダーとフッターの位置・段組・縦書き・行の格子・始まりのページ番号) を読む
  parseSect(sp: Element | null): WSect {
    const s: WSect = { pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, hdr: 851, ftr: 992, cols: 1, colSp: 425,
      type: 'nextPage', titlePg: false, vertical: false, grid: null, headers: {}, footers: {}, pgStart: null };
    if (!sp) return s;
    const pz = ooxmlChild(sp, 'pgSz');
    if (pz) { s.pgW = ooxmlNum(ooxmlAttr(pz, 'w'), s.pgW); s.pgH = ooxmlNum(ooxmlAttr(pz, 'h'), s.pgH); }
    const pm = ooxmlChild(sp, 'pgMar');
    if (pm) {
      s.mT = Math.abs(ooxmlNum(ooxmlAttr(pm, 'top'), s.mT)); s.mB = Math.abs(ooxmlNum(ooxmlAttr(pm, 'bottom'), s.mB));
      s.mL = ooxmlNum(ooxmlAttr(pm, 'left') ?? ooxmlAttr(pm, 'start'), s.mL); s.mR = ooxmlNum(ooxmlAttr(pm, 'right') ?? ooxmlAttr(pm, 'end'), s.mR);
      s.hdr = ooxmlNum(ooxmlAttr(pm, 'header'), s.hdr); s.ftr = ooxmlNum(ooxmlAttr(pm, 'footer'), s.ftr);
    }
    const cl = ooxmlChild(sp, 'cols');
    if (cl) { s.cols = Math.max(1, Math.min(6, ooxmlNum(ooxmlAttr(cl, 'num'), 1))); s.colSp = ooxmlNum(ooxmlAttr(cl, 'space'), 425); }
    const ty = ooxmlChild(sp, 'type');
    if (ty) s.type = ooxmlAttr(ty, 'val') || 'nextPage';
    s.titlePg = !!onOff(ooxmlChild(sp, 'titlePg'));
    const td = ooxmlChild(sp, 'textDirection');
    if (td && /tbRl|tbV/.test(ooxmlAttr(td, 'val') || '')) s.vertical = true;
    const dg = ooxmlChild(sp, 'docGrid');
    if (dg) s.grid = { type: ooxmlAttr(dg, 'type') || 'default', pitch: ooxmlNum(ooxmlAttr(dg, 'linePitch'), 360) / TWIPS_PER_PT };
    for (const r of ooxmlChildren(sp, 'headerReference')) s.headers[ooxmlAttr(r, 'type') || 'default'] = ooxmlRelId(r);
    for (const r of ooxmlChildren(sp, 'footerReference')) s.footers[ooxmlAttr(r, 'type') || 'default'] = ooxmlRelId(r);
    const pn = ooxmlChild(sp, 'pgNumType');
    if (pn && ooxmlAttr(pn, 'start') !== null) s.pgStart = ooxmlNum(ooxmlAttr(pn, 'start'), 1);
    return s;
  },
  // 内容コントロール (sdt) などの入れ物をほどいて、段落と表の並びにする
  // 【変更 0.5381】入れ物の入れ子を、呼び出しを重ねずに (自前の積み上げで) ほどく。順は今までと同じ。0.5361 までは入れ物ごとに自分を呼び、
  //   5,000 段の sdt・ins で呼び出しが深すぎて (RangeError) 文書ごと「不具合かもしれません」になった
  flatten(el: Element | null, out: Element[]) {
    const st: { ks: Element[]; i: number }[] = [{ ks: ooxmlChildren(el), i: 0 }];
    while (st.length) {
      const f = st[st.length - 1];
      if (f.i >= f.ks.length) { st.pop(); continue; }
      const c = f.ks[f.i++];
      switch (c.localName) {
        case 'p': case 'tbl': out.push(c); break;
        case 'sdt': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'sdtContent')), i: 0 }); break;
        case 'customXml': case 'ins': case 'moveTo': st.push({ ks: ooxmlChildren(c), i: 0 }); break;
        case 'AlternateContent': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'Choice') || ooxmlChild(c, 'Fallback')), i: 0 }); break;
      }
    }
    return out;
  },
  /**
   * 【追加 0.5381】段落の中の子を、意味を持たない入れ物 (ins・moveTo・smartTag・customXml・dir・bdo・sdt の sdtContent・AlternateContent の
   * Choice か Fallback) をほどいて並べる (renderInline が入れ物ごとに自分を呼んでいたのと同じ順)。5,000 段の ins で RangeError だった
   */
  inlineKids(parent: Element | null): Element[] {
    const out: Element[] = [];
    const st: { ks: Element[]; i: number }[] = [{ ks: ooxmlChildren(parent), i: 0 }];
    while (st.length) {
      const f = st[st.length - 1];
      if (f.i >= f.ks.length) { st.pop(); continue; }
      const c = f.ks[f.i++];
      switch (c.localName) {
        case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'dir': case 'bdo': st.push({ ks: ooxmlChildren(c), i: 0 }); break;
        case 'sdt': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'sdtContent')), i: 0 }); break;
        case 'AlternateContent': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'Choice') || ooxmlChild(c, 'Fallback')), i: 0 }); break;
        default: out.push(c);
      }
    }
    return out;
  },

  // 文書を描く入口。本文をセクションごとに分けてページに流し込み、脚注・文末脚注・ヘッダーとフッターを付ける
  async render(host: HTMLElement, opts: { lrpb?: boolean; stale?: () => boolean }) {
    this.tabItems = [];
    this.noteCount = { fn: 0, en: 0 };
    this.endList = [];
    const body = ooxmlAll(this.doc, 'body')[0];
    if (!body) throw new OfficeError('文書の本文が見つかりませんでした。');
    const blocks = this.flatten(body, []);
    const sects: WSect[] = [];
    for (const b of blocks) if (b.localName === 'p') { const sp = ooxmlPath(b, 'pPr', 'sectPr'); if (sp) sects.push(this.parseSect(sp)); }
    sects.push(this.parseSect(ooxmlChild(body, 'sectPr')));
    // ヘッダー・フッターの指定が無いセクションは、前のセクションのものを使う
    for (let i = 1; i < sects.length; i++) {
      for (const t of ['default', 'first', 'even']) {
        if (!sects[i].headers[t] && sects[i - 1].headers[t]) sects[i].headers[t] = sects[i - 1].headers[t];
        if (!sects[i].footers[t] && sects[i - 1].footers[t]) sects[i].footers[t] = sects[i - 1].footers[t];
      }
    }
    this.sects = sects;
    const flow = new PageFlow(host);
    flow.newPage(sects[0], true);
    const ctx: WRenderCtx = { rels: this.rels, sect: sects[0], allowBreaks: true, lrpb: opts.lrpb !== false, fld: [], flow,
      pageEl: () => flow.cur.el, stale: opts.stale, prev: null };
    let si = 0, n = 0;
    for (const b of blocks) {
      if (opts.stale && opts.stale()) return;
      if (b.localName === 'p') await this.renderPara(b, ctx, flow);
      else { flow.append(await this.renderTable(b, ctx), true); ctx.prev = null; }
      if (b.localName === 'p' && ooxmlPath(b, 'pPr', 'sectPr')) {
        si++;
        const ns = sects[Math.min(si, sects.length - 1)];
        ctx.sect = ns;
        flow.section(ns);
      }
      if (++n % 30 === 0) await yieldToMain();
    }
    // 用紙の終わりが空 (最後の改ページの後ろに何も無い) なら、その用紙は出さない
    if (flow.pages.length > 1 && flow.cur.fresh && !flow.cur.body.textContent.trim() && !flow.cur.body.querySelector('img,svg')) {
      flow.cur.el.remove();
      flow.pages.pop();
      flow.cur = flow.pages[flow.pages.length - 1];
    }
    if (opts.stale && opts.stale()) return;
    for (const pg of flow.pages) await this.renderNotes(pg.notes, pg.el);
    if (this.endList.length) await this.renderNotes(this.endList, flow.cur.el);
    await this.renderHeaders(flow.pages, opts.stale);
    this.pages = flow.pages;
    this.layoutTabs();
  },

  // 段落と表を順に描く。sdt・customXml・AlternateContent・挿入の印の中は開いて並べる
  async renderBlocks(nodes: Element[], ctx: WRenderCtx) {
    const blocks: Element[] = [];
    for (const n of nodes) {
      if (n.localName === 'p' || n.localName === 'tbl') blocks.push(n);
      else if (['sdt', 'customXml', 'AlternateContent', 'ins'].includes(n.localName)) {
        const tmp: Element[] = [];
        this.flatten(n.localName === 'sdt' ? ooxmlChild(n, 'sdtContent') : (n.localName === 'AlternateContent' ? (ooxmlChild(n, 'Choice') || ooxmlChild(n, 'Fallback')) : n), tmp);
        for (const b of tmp) blocks.push(b);   // 【修正 0.506】push(...配列) は要素が十数万を超えると止まる
      }
    }
    for (const b of blocks) {
      if (b.localName === 'p') await this.renderPara(b, ctx, ctx.flow);
      // 【追加 0.5381】表の中の表は WORD_NEST_DEPTH 段まで。それより内側は省いて知らせる (0.5361 までは 1,000 段の入れ子で RangeError になり、文書ごと開けなかった)
      else if ((ctx.tblDepth || 0) >= WORD_NEST_DEPTH) { if (!ctx.deepCut) { ctx.deepCut = true; ctx.flow.append(htmlEl('div', 'oc-note', '表の入れ子が深いため、' + WORD_NEST_DEPTH + ' 段より内側の表は省きました。'), true); } }
      else ctx.flow.append(await this.renderTable(b, ctx), true);
    }
  },

  // ---- 段落 ---------------------------------------------------------------------------------
  paraProps(pPr: Element | null, ctx: WRenderCtx) {
    const sid = ooxmlAttr(ooxmlChild(pPr, 'pStyle'), 'val') || this.defParaStyle;
    const isDef = sid === this.defParaStyle;
    // 表のスタイルは「標準」段落スタイルより強く、他の段落スタイルより弱い (Word と同じ)
    let P = isDef ? Object.assign({}, this.defP, this.styleP(sid), ctx.tblP || {}) : Object.assign({}, this.defP, ctx.tblP || {}, this.styleP(sid));
    const dir = readPPr(pPr, {});
    const numId = dir.numId !== undefined ? dir.numId : P.numId;
    const ilvl = dir.ilvl !== undefined ? dir.ilvl : (P.ilvl || 0);
    let numInfo = null;
    if (numId && numId !== '0') {
      const L = this.lvlOf(numId, ilvl);
      if (L) {
        if (L.lvl.pPr) P = readPPr(L.lvl.pPr, P);
        numInfo = { numId, ilvl, lvl: L.lvl };
      }
    }
    P = readPPr(pPr, P);
    const baseR = isDef ? Object.assign({}, this.defR, this.styleR(sid), ctx.tblR || {}) : Object.assign({}, this.defR, ctx.tblR || {}, this.styleR(sid));
    return { sid, P, baseR, numInfo };
  },
  charPt() {
    if (this._charPt === undefined) this._charPt = this.szOf(Object.assign({}, this.defR, this.styleR(this.defParaStyle)));
    return this._charPt;
  },
  // 段落の書式 (書体・大きさ・行の高さ・字下げ・揃え・前後の空き・枠線・網かけ) を要素の CSS に入れる
  applyP(el: HTMLElement, P: WPPr, markR: WRPr, ctx: WRenderCtx) {
    const st = el.style;
    const sz = this.szOf(markR);
    const fonts = this.fontsOf(markR);
    st.fontSize = sz + 'pt';
    st.fontFamily = fontStack([fonts[0], fonts[1]]);
    st.lineHeight = this.lineHeight(sz, P, ctx.sect, fonts).toFixed(2) + 'pt';
    const jc = P.jc;
    if (jc) {
      const a = ({ left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify',
        thaiDistribute: 'justify', lowKashida: 'justify', mediumKashida: 'justify', highKashida: 'justify' } as Record<string, string>)[jc];
      if (a) st.textAlign = a;
      if (jc === 'distribute') st.textAlignLast = 'justify';
    }
    const cp = this.charPt();
    const indL = P.indLC ? P.indLC / 100 * cp : (P.indL || 0) / TWIPS_PER_PT;
    const indR = P.indRC ? P.indRC / 100 * cp : (P.indR || 0) / TWIPS_PER_PT;
    const indF = P.indFC ? P.indFC / 100 * cp : (P.indF || 0) / TWIPS_PER_PT;
    if (indL) st.marginLeft = indL + 'pt';
    if (indR) st.marginRight = indR + 'pt';
    if (indF) st.textIndent = indF + 'pt';
    const g = ctx.sect?.grid && ctx.sect.grid.type !== 'default' ? ctx.sect.grid.pitch : 12;
    let b = P.autoB ? 14 : (P.spBL ? P.spBL / 100 * g : (P.spB || 0) / TWIPS_PER_PT);
    let a = P.autoA ? 14 : (P.spAL ? P.spAL / 100 * g : (P.spA || 0) / TWIPS_PER_PT);
    if (b) st.paddingTop = b + 'pt';
    if (a) st.paddingBottom = a + 'pt';
    if (P.shd) st.backgroundColor = P.shd;
    if (P.bdr) {
      for (const [k, side] of [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']]) {
        const bd = P.bdr[k];
        if (bd && !bd.none) {
          (st as unknown as Record<string, string>)['border' + side] = wBorderCss(bd);
          (st as unknown as Record<string, string>)['padding' + side] = ((side === 'Top' ? b : side === 'Bottom' ? a : 0) + (bd.space || 0)) + 'pt';
        }
      }
    }
    st.tabSize = (this.defTab / TWIPS_PER_PT) + 'pt';
    return { indL };
  },
  // 段落 1 つを描く。番号・タブ・フィールド・脚注の印・図を含めて行を組み、ページの区切りも見る
  async renderPara(p: Element, ctx: WRenderCtx, flow: WFlow) {
    const pPr = ooxmlChild(p, 'pPr');
    const { sid, P, baseR, numInfo } = this.paraProps(pPr, ctx);
    const markR = readRPr(ooxmlChild(pPr, 'rPr'), baseR);
    if (P.pbb && ctx.allowBreaks && flow.breakPage) flow.breakPage();
    const el = htmlEl('p', 'ofd-p');
    const geo = this.applyP(el, P, markR, ctx);
    // 前の段落と同じスタイルなら間隔を詰める (contextualSpacing)
    if (P.ctxSp && ctx.prev && ctx.prev.sid === sid) {
      el.style.paddingTop = '0';
      if (ctx.prev.ctxSp) ctx.prev.el.style.paddingBottom = '0';
    }
    const pb: WParaBuilder = {
      p: el, stack: [el], P, geo, hasContent: false, lastSpan: null, lastCss: null, split: false,
      get cur() { return this.stack[this.stack.length - 1]; },
      push(e: HTMLElement) { this.cur.appendChild(e); this.stack.push(e); this.lastSpan = null; },
      pop() { if (this.stack.length > 1) this.stack.pop(); this.lastSpan = null; },
      add(node: Node, content = true) { this.cur.appendChild(node); if (content) this.hasContent = true; this.lastSpan = null; }
    };
    pb.splitPage = async () => {
      if (!ctx.allowBreaks || !flow.breakPage) { pb.add(htmlEl('br')); return; }
      if (!pb.hasContent) { flow.breakPage(); return; }
      flow.append(pb.p, true);
      flow.breakPage();
      const np = pb.p.cloneNode(false) as HTMLElement;
      np.style.textIndent = '0';
      np.style.paddingTop = '0';
      const ns = [np];
      for (let i = 1; i < pb.stack.length; i++) { const c = pb.stack[i].cloneNode(false) as HTMLElement; ns[ns.length - 1].appendChild(c); ns.push(c); }
      pb.p = np;
      pb.stack = ns;
      pb.hasContent = false;
      pb.lastSpan = null;
      pb.split = true;
    };
    // 番号・記号
    if (numInfo) {
      const nt = this.nextNumber(numInfo.numId, numInfo.ilvl);
      if (nt?.text) {
        const nr = readRPr(nt.lvl.rPr, Object.assign({}, markR, { u: null, hl: null, shd: null }));
        const s = htmlEl('span', 'ofd-num', nt.text);
        s.style.cssText = this.runCss(nr, P, ctx);
        const indF = P.indFC ? P.indFC / 100 * this.charPt() : (P.indF || 0) / TWIPS_PER_PT;
        if (nt.lvl.suff === 'tab') {
          if (indF < 0) { s.style.display = 'inline-block'; s.style.minWidth = (-indF) + 'pt'; s.style.textIndent = '0'; }
          else s.textContent = nt.text + '\t';
        } else if (nt.lvl.suff === 'space') s.textContent = nt.text + ' ';
        el.appendChild(s);
      }
    }
    ctx.pb = pb;
    await this.renderInline(p, pb, ctx, baseR);
    if (pb.hasContent || !pb.split) {
      if (!pb.hasContent) {
        const z = htmlEl('span', null, '​');
        z.style.cssText = this.runCss(markR, P, ctx);
        pb.p.appendChild(z);
      }
      flow.append(pb.p, pb.hasContent || !pb.split);
    }
    ctx.prev = { el: pb.p, sid, ctxSp: !!P.ctxSp };
  },
  runBase(R0: WRPr, rPr: Element | null) {
    const rs = ooxmlAttr(ooxmlChild(rPr, 'rStyle'), 'val');
    return rs ? Object.assign({}, R0, this.styleR(rs)) : R0;
  },
  // 【変更 0.5381】depth: ハイパーリンク・フィールド (fldSimple) の入れ子の深さ。WORD_NEST_DEPTH より内側は読まない (ほかの入れ物は inlineKids がほどく)
  async renderInline(parent: Element | null, pb: WParaBuilder, ctx: WRenderCtx, R0: WRPr, depth = 0) {
    if (depth > WORD_NEST_DEPTH) return;
    for (const c of this.inlineKids(parent)) {
      switch (c.localName) {
        case 'r': await this.renderRun(c, pb, ctx, R0); break;
        case 'hyperlink': {
          const r = ooxmlRelId(c);
          const rel = r ? ctx.rels.get(r) : null;
          const url = rel?.external ? safeUrl(rel.target) : null;
          const anchor = ooxmlAttr(c, 'anchor');
          if (!url && !anchor) { await this.renderInline(c, pb, ctx, R0, depth + 1); break; }
          const a = htmlEl('a', 'ofd-a');
          if (url) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; } else { a.href = '#'; a.dataset.anchor = anchor || ''; }
          pb.push(a);
          await this.renderInline(c, pb, ctx, R0, depth + 1);
          pb.pop();
          break;
        }
        case 'fldSimple': {
          const instr = ooxmlAttr(c, 'instr') || '';
          const kind = fieldKind(instr);
          if ((kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') && ctx.pageNum !== undefined) {
            const r1 = ooxmlChildren(c, 'r')[0];
            const rPr = ooxmlChild(r1, 'rPr');
            this.text(pb, this.fieldValue(kind, ctx), readRPr(rPr, this.runBase(R0, rPr)), ctx);
            break;
          }
          await this.renderInline(c, pb, ctx, R0, depth + 1);
          break;
        }
        // 【変更 0.5381】ins・moveTo・smartTag・customXml・dir・bdo・sdt・AlternateContent は inlineKids がほどいた
        case 'bookmarkStart': {
          const nm = ooxmlAttr(c, 'name');
          if (nm && nm !== '_GoBack') { const s = htmlEl('span', 'ofd-bm'); s.dataset.bm = nm; pb.add(s, false); }
          break;
        }
        case 'oMath': case 'oMathPara': {
          // 【変更 0.1120】MathML にして描く (分数・上付き・根号・行列など)。0.1119 までは文字をつないで斜体で並べるだけだった
          const ms = c.localName === 'oMathPara' ? ommlParaMaths(c, this.mathLim) : [ommlToMath(c, false, this.mathLim)];   // 【変更 0.3485】上下の位置の既定
          for (const m of ms) {
            const el = mathDom(m);
            el.classList.add('ofd-math');
            pb.add(el, false);
          }
          break;
        }
      }
    }
  },
  fieldValue(kind: string, ctx: WRenderCtx) {
    if (kind === 'PAGE') return String(ctx.pageNum !== undefined ? ctx.pageNum : '');
    return String(ctx.numPages !== undefined ? ctx.numPages : '');
  },
  inHiddenField(ctx: WRenderCtx) {
    return ((ctx.fld as WFieldStack).hidden || 0) > 0;   // 【変更 0.948】数えておいた数で見る
  },
  // フィールドの結果の始まり。PAGE・NUMPAGES はその場の値を書いて、元の結果は飛ばす
  fieldStart(top: WField, pb: WParaBuilder, ctx: WRenderCtx) {
    // 【変更 0.948】数えておいた数で見る。呼ばれるときの top は 'result' で skip でもない (数に入っていない)
    if (((ctx.fld as WFieldStack).hidden || 0) > 0) return;
    const kind = fieldKind(top.instr);
    if ((kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') && ctx.pageNum !== undefined) {
      this.text(pb, this.fieldValue(kind, ctx), top.R, ctx);
      top.skip = true;
      fldHidden(ctx.fld, 1);
    } else if (kind === 'HYPERLINK') {
      const m = /HYPERLINK\s+(?:\\[a-z]\s+)*"([^"]+)"/i.exec(top.instr);
      const url = safeUrl(m && m[1]);
      if (url) {
        const a = htmlEl('a', 'ofd-a');
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        pb.push(a);
        top.pushed = pb;
      }
    }
  },
  // ラン (w:r) の中身 (文字・タブ・改行・図・脚注の印・フィールドの印など) を順に段落へ足す
  async renderRun(r: Element, pb: WParaBuilder, ctx: WRenderCtx, R0: WRPr) {
    const rPr = ooxmlChild(r, 'rPr');
    const R = readRPr(rPr, this.runBase(R0, rPr));
    const fld = ctx.fld;
    for (const c of ooxmlChildren(r)) {
      const n = c.localName;
      if (n === 'rPr') continue;
      if (n === 'fldChar') {
        const t = ooxmlAttr(c, 'fldCharType');
        if (t === 'begin') { fld.push({ instr: '', phase: 'instr', R }); fldHidden(fld, 1); }
        else if (t === 'separate') {
          const top = fld[fld.length - 1];
          if (top && top.phase === 'instr') { top.phase = 'result'; fldHidden(fld, -1); this.fieldStart(top, pb, ctx); }
        } else if (t === 'end') {
          const top = fld.pop();
          if (top && top.phase === 'instr') { top.phase = 'result'; fldHidden(fld, -1); this.fieldStart(top, pb, ctx); }
          if (top?.skip) fldHidden(fld, -1);   // 山から出た skip の分
          if (top && top.pushed === pb) pb.pop();
        }
        continue;
      }
      if (n === 'instrText') {
        const top = fld[fld.length - 1];
        if (top && top.phase === 'instr') top.instr += c.textContent;
        continue;
      }
      if (fld.length && this.inHiddenField(ctx)) continue;
      if (R.vanish && n !== 'lastRenderedPageBreak') continue;
      switch (n) {
        case 't': this.text(pb, c.textContent, R, ctx); break;
        case 'tab': case 'ptab': this.tab(pb, R, ctx); break;
        case 'br': if (ooxmlAttr(c, 'type') === 'page' && pb.splitPage) await pb.splitPage(); else pb.add(htmlEl('br')); break;
        case 'cr': pb.add(htmlEl('br')); break;
        case 'lastRenderedPageBreak': if (ctx.lrpb && pb.splitPage) await pb.splitPage(); break;
        case 'noBreakHyphen': this.text(pb, '‑', R, ctx); break;
        case 'softHyphen': this.text(pb, '­', R, ctx); break;
        case 'sym': this.text(pb, mapSymbol(ooxmlAttr(c, 'font'), parseInt(ooxmlAttr(c, 'char') || '0', 16)), R, ctx); break;
        case 'drawing': await this.drawing(c, pb, ctx); break;
        case 'pict': case 'object': await this.vml(c, pb, ctx); break;
        case 'AlternateContent': {
          const ch = ooxmlChild(c, 'Choice');
          const d = ch ? ooxmlChildren(ch).find(k => k.localName === 'drawing') : null;
          if (d) await this.drawing(d, pb, ctx);
          else {
            const fb = ooxmlChild(c, 'Fallback');
            for (const k of ooxmlChildren(fb)) if (k.localName === 'pict' || k.localName === 'object') await this.vml(k, pb, ctx);
          }
          break;
        }
        case 'footnoteReference': case 'endnoteReference': this.noteRef(c, pb, ctx, R, n === 'footnoteReference' ? 'fn' : 'en'); break;
        case 'footnoteRef': case 'endnoteRef':
          if (ctx.noteNum) this.text(pb, String(ctx.noteNum), Object.assign({}, R, { va: 'superscript' }), ctx);
          break;
        case 'ruby': this.ruby(c, pb, ctx, R0); break;
        case 'pgNum': if (ctx.pageNum !== undefined) this.text(pb, String(ctx.pageNum), R, ctx); break;
        case 'separator': case 'continuationSeparator': pb.add(htmlEl('span', 'ofd-fnsep'), false); break;
      }
    }
  },
  // 文字を段落に足す。縦中横・割注・均等割り付けは textEa に回し、ほかは書式の CSS を付けた span にする
  text(pb: WParaBuilder, s: string, R: WRPr, ctx: WRenderCtx) {
    if (!s) return;
    // 【追加 0.3485】hint="eastAsia" の文字 (英数字を含まないもの) は東アジアの書体を先にする (記号・かっこが和文の書体になる。I6)
    if (R.hintEa && (R.fE || R.fET) && !/[A-Za-z0-9]/.test(s)) R = R._ea || (R._ea = Object.assign({}, R, { fA: R.fE, fAT: R.fET, fH: R.fE, fHT: R.fET, hintEa: false, _css: undefined, _ea: undefined }));
    if (R.eaCombine != null || R.eaVert || R.fitW) { this.textEa(pb, s, R, ctx); return; }
    if (R._css === undefined) R._css = this.runCss(R, pb.P, ctx);
    const css = R._css;
    if (pb.lastSpan && pb.lastSpan.parentNode === pb.cur && pb.lastCss === css) {
      pb.lastSpan.appendChild(document.createTextNode(s));
    } else {
      const sp = htmlEl('span', null, s);
      sp.style.cssText = css;
      pb.cur.appendChild(sp);
      pb.lastSpan = sp;
      pb.lastCss = css;
    }
    pb.hasContent = true;
  },
  /** 【追加 0.3485】東アジアの組み方の文字 (OOXML を OSS と比べた結果_20261212 の I6。0.3484 までは普通の文字として並べた)。
   *  割注 (eastAsianLayout の combine): 文字を 2 行に分けて 1 行の高さに入れ、かっこで囲む。
   *  縦中横 (vert): 縦書きの中で横に並べる (text-combine-upright。横書きの段落では変えない)。
   *  文字の幅を合わせる (fitText): 同じ組 (id) の文字を指定の幅の箱に入れ、両端にそろえる */
  textEa(pb: WParaBuilder, s: string, R: WRPr, ctx: WRenderCtx) {
    if (R._css === undefined) R._css = this.runCss(R, pb.P, ctx);
    const sp = htmlEl('span');
    sp.style.cssText = R._css;
    if (R.eaCombine != null) {
      const br = ({ round: '()', square: '[]', angle: '<>', curly: '{}' } as Record<string, string>)[R.eaCombine] || '';
      const half = Math.ceil(Array.from(s).length / 2), chars = Array.from(s);
      const two = htmlEl('span', 'ofd-warichu');
      two.style.cssText = 'display:inline-flex;flex-direction:column;vertical-align:middle;font-size:50%;line-height:1.05;text-align:justify';
      two.appendChild(htmlEl('span', null, chars.slice(0, half).join('')));
      two.appendChild(htmlEl('span', null, chars.slice(half).join('')));
      if (br) sp.appendChild(document.createTextNode(br[0]));
      sp.appendChild(two);
      if (br) sp.appendChild(document.createTextNode(br[1]));
    } else sp.textContent = s;
    if (R.eaVert) sp.style.textCombineUpright = 'all';
    if (R.fitW) {
      const box = pb.fitBox;
      if (box && box.id === (R.fitId ?? null) && box.el.parentNode === pb.cur && pb.cur.lastChild === box.el) box.el.appendChild(sp);
      else {
        const el = htmlEl('span', 'ofd-fit');
        el.style.cssText = 'display:inline-block;white-space:nowrap;text-align:justify;text-align-last:justify;text-justify:inter-character;width:' + (R.fitW / 20) + 'pt';
        el.appendChild(sp);
        pb.cur.appendChild(el);
        pb.fitBox = { id: R.fitId ?? null, el };
      }
    } else pb.cur.appendChild(sp);
    pb.lastSpan = null;
    pb.lastCss = null;
    pb.hasContent = true;
  },
  // タブ: 位置の指定 (タブ位置) がある段落だけ、後で幅を測って合わせる
  tab(pb: WParaBuilder, R: WRPr, ctx: WRenderCtx) {
    if (pb.P.tabs?.size) {
      const t = htmlEl('span', 'ofd-tab');
      t.style.cssText = R._css !== undefined ? R._css : (R._css = this.runCss(R, pb.P, ctx));
      pb.add(t);
      this.tabItems.push({ span: t, P: pb.P });
    } else this.text(pb, '\t', R, ctx);
  },
  // ルビ (w:ruby) を ruby 要素にする。ルビの字の大きさは rt の書式から
  ruby(c: Element, pb: WParaBuilder, ctx: WRenderCtx, R0: WRPr) {
    const base = ooxmlChild(c, 'rubyBase'), rt = ooxmlChild(c, 'rt');
    const r1 = ooxmlAll(base, 'r')[0];
    const rPr = ooxmlChild(r1, 'rPr');
    const R = readRPr(rPr, this.runBase(R0, rPr));
    const rb = htmlEl('ruby');
    rb.style.cssText = this.runCss(R, pb.P, ctx);
    rb.appendChild(document.createTextNode(ooxmlAll(base, 't').map((x: any) => x.textContent).join('')));
    const rtE = htmlEl('rt', null, ooxmlAll(rt, 't').map((x: any) => x.textContent).join(''));
    rb.appendChild(rtE);
    pb.add(rb);
  },
  // 脚注・文末脚注の印 (上付きの番号) を足し、後で本文を出す一覧に入れる
  noteRef(c: Element, pb: WParaBuilder, ctx: WRenderCtx, R: WRPr, kind: 'fn' | 'en') {
    const id = ooxmlAttr(c, 'id');
    const n = ++this.noteCount[kind];
    const s = htmlEl('sup', 'ofd-noteref', kind === 'en' ? roman(n).toLowerCase() : String(n));
    s.style.fontSize = (this.szOf(R) * 0.65) + 'pt';
    pb.add(s);
    if (kind === 'en') this.endList.push({ kind, id, n });
    else if (ctx.flow?.cur) ctx.flow.cur.notes.push({ kind, id, n });
  },
  async renderNotes(list: WNoteRef[], pageEl: HTMLElement) {   // 【変更 0.1633】使っていなかった kind ('fn'・'en') を外した
    if (!list.length) return;
    const box = htmlEl('div', 'ofd-notes');
    box.appendChild(htmlEl('div', 'ofd-notes-sep'));
    // 【修正 0.185】写しを回す。脚注の中に脚注の参照があると、回しているうちに
    // 一覧 (endList) が伸び続け、自分を参照する文末脚注では止まらなかった。
    for (const it of list.slice()) {
      const el = it.id ? this.notes[it.kind].get(it.id) : undefined;
      if (!el) continue;
      const ctx: WRenderCtx = { rels: this.notes[(it.kind + 'Rels') as 'fnRels' | 'enRels'] || this.rels, sect: this.sects[0], allowBreaks: false, fld: [], flow: simpleFlow(box),
        pageEl: () => pageEl, noteNum: it.kind === 'en' ? roman(it.n).toLowerCase() : it.n, prev: null };
      await this.renderBlocks(ooxmlChildren(el), ctx);
    }
    pageEl.appendChild(box);
  },

  // ---- ヘッダー・フッター ------------------------------------------------------------------------
  async partDoc(rId: string | null) {
    const rel = rId ? this.rels.get(rId) : null;
    if (!rel || rel.external) return null;
    if (this.partCache.has(rel.target)) return this.partCache.get(rel.target);
    const doc = await this.z.xml(rel.target);
    const r = doc ? { doc, rels: await readRels(this.z, rel.target) } : null;
    this.partCache.set(rel.target, r);
    return r;
  },
  // 【変更 0.948】stale を見て、30 ページごとに一息つく。0.946 までは何万ページでも止まらずに描き続け、
  // 別のファイルに移っても止まらなかった (本文の描画と同じ扱いにした)
  async renderHeaders(pages: WPage[], stale?: () => boolean) {
    let num = 0;
    for (const pg of pages) {
      if (pg.firstOfSect && pg.sect.pgStart !== null) num = pg.sect.pgStart - 1;
      pg.num = ++num;
    }
    let n = 0;
    for (const pg of pages) {
      if (stale && stale()) return;
      if (++n % 30 === 0) await yieldToMain();
      const s = pg.sect;
      const kind = (s.titlePg && pg.firstOfSect) ? 'first' : (this.evenOdd && (pg.num || 0) % 2 === 0 ? 'even' : 'default');
      for (const [which, refs] of [['hdr', s.headers], ['ftr', s.footers]] as [string, Record<string, string | null>][]) {
        const part = await this.partDoc(refs[kind]);
        if (!part) continue;
        const box = htmlEl('div', 'ofd-' + which);
        box.style.left = twPx(s.mL) + 'px';
        box.style.right = twPx(s.mR) + 'px';
        if (which === 'hdr') box.style.top = twPx(s.hdr) + 'px'; else box.style.bottom = twPx(s.ftr) + 'px';
        const ctx: WRenderCtx = { rels: part.rels, sect: s, allowBreaks: false, fld: [], flow: simpleFlow(box), pageEl: () => pg.el,
          pageNum: pg.num, numPages: pages.length, prev: null, stale };
        await this.renderBlocks(ooxmlChildren(part.doc.documentElement), ctx);
        pg.el.appendChild(box);
      }
    }
  },

  // ---- 表 -----------------------------------------------------------------------------------
  async renderTable(tbl: Element, ctx: WRenderCtx) {
    const tblPr = ooxmlChild(tbl, 'tblPr');
    const sid = ooxmlAttr(ooxmlChild(tblPr, 'tblStyle'), 'val') || this.defTableStyle;
    const T = this.styleT(sid) || { tblPr: [] as Element[], tcPr: [] as Element[], pPr: {}, rPr: {}, cond: new Map() };
    // 【変更 0.3485】rowBand・colBand: 縞模様の行・列の数 (tblStyleRowBandSize・tblStyleColBandSize)
    const tp: { borders: Record<string, WBorder | null>; mar: Record<string, number>; jc: string | null; ind: number; w: { w: number; type: string | null; pct?: number } | null; layout: string | null; rowBand: number; colBand: number } = { borders: {}, mar: { top: 0, bottom: 0, left: 108, right: 108 }, jc: null, ind: 0, w: null, layout: null, rowBand: 1, colBand: 1 };
    const side = (n: string) => (({ start: 'left', end: 'right' } as Record<string, string>)[n] || n);
    const readTblPr = (el: Element | null) => {
      if (!el) return;
      for (const k of ooxmlChildren(ooxmlChild(el, 'tblBorders'))) tp.borders[side(k.localName)] = readBorder(k);
      for (const k of ooxmlChildren(ooxmlChild(el, 'tblCellMar'))) tp.mar[side(k.localName)] = ooxmlNum(ooxmlAttr(k, 'w'), 0);
      const j = ooxmlChild(el, 'jc'); if (j) tp.jc = ooxmlAttr(j, 'val');
      const ind = ooxmlChild(el, 'tblInd'); if (ind) tp.ind = ooxmlNum(ooxmlAttr(ind, 'w'), 0);
      // 【変更 0.3485】割合の幅は "50%" とも書ける (ECMA-376 17.18.90 ST_MeasurementOrPercent)。今までは 0 と読んだ (I9)
      const tw = ooxmlChild(el, 'tblW');
      if (tw) { const raw = ooxmlAttr(tw, 'w') || ''; tp.w = /%\s*$/.test(raw) ? { w: 0, type: 'pct', pct: parseFloat(raw) || 0 } : { w: ooxmlNum(raw, 0), type: ooxmlAttr(tw, 'type') }; }
      const rb = ooxmlChild(el, 'tblStyleRowBandSize'); if (rb) tp.rowBand = Math.max(1, ooxmlNum(ooxmlAttr(rb, 'val'), 1));
      const cbs = ooxmlChild(el, 'tblStyleColBandSize'); if (cbs) tp.colBand = Math.max(1, ooxmlNum(ooxmlAttr(cbs, 'val'), 1));
      const lay = ooxmlChild(el, 'tblLayout'); if (lay) tp.layout = ooxmlAttr(lay, 'type');
    };
    T.tblPr.forEach(readTblPr);
    readTblPr(tblPr);
    const lk = ooxmlChild(tblPr, 'tblLook');
    const lv = lk ? parseInt(ooxmlAttr(lk, 'val') || '0', 16) || 0 : 0x04A0;
    const flag = (name: string, bit: number) => lk && ooxmlAttr(lk, name) !== null ? ooxmlAttr(lk, name) === '1' : !!(lv & bit);
    const look = { firstRow: flag('firstRow', 0x20), lastRow: flag('lastRow', 0x40), firstCol: flag('firstColumn', 0x80),
      lastCol: flag('lastColumn', 0x100), noH: flag('noHBand', 0x200), noV: flag('noVBand', 0x400) };
    const grid = ooxmlChildren(ooxmlChild(tbl, 'tblGrid'), 'gridCol').map(g => ooxmlNum(ooxmlAttr(g, 'w'), 0));
    const nGrid = grid.length;
    // 行と、各セルの開始列 (グリッド上)
    const rows = [];
    const rowEls: Element[] = [];
    const flatRows = (el: Element | null) => { for (const c of ooxmlChildren(el)) { if (c.localName === 'tr') rowEls.push(c); else if (c.localName === 'sdt') flatRows(ooxmlChild(c, 'sdtContent')); else if (c.localName === 'customXml') flatRows(c); } };
    flatRows(tbl);
    for (const tr of rowEls) {
      const trPr = ooxmlChild(tr, 'trPr');
      if (ooxmlChild(trPr, 'del')) continue;   // 【追加 0.3485】変更履歴で削除した行は出さない (Word の最終版の表示と同じ。I9)
      const before = ooxmlNum(ooxmlAttr(ooxmlChild(trPr, 'gridBefore'), 'val'), 0), after = ooxmlNum(ooxmlAttr(ooxmlChild(trPr, 'gridAfter'), 'val'), 0);
      const cells: { tc: Element; tcPr: Element | null; g: number; span: number; vm: string | null; rs: number; hidden?: boolean }[] = [];
      let g = before;
      const tcs: Element[] = [];
      const flatCells = (el: Element | null) => { for (const c of ooxmlChildren(el)) { if (c.localName === 'tc') tcs.push(c); else if (c.localName === 'sdt') flatCells(ooxmlChild(c, 'sdtContent')); else if (c.localName === 'customXml') flatCells(c); } };
      flatCells(tr);
      for (const tc of tcs) {
        const tcPr = ooxmlChild(tc, 'tcPr');
        const span = Math.max(1, ooxmlNum(ooxmlAttr(ooxmlChild(tcPr, 'gridSpan'), 'val'), 1));
        const vm = ooxmlChild(tcPr, 'vMerge');
        cells.push({ tc, tcPr, g, span, vm: vm ? (ooxmlAttr(vm, 'val') === 'restart' ? 'restart' : 'cont') : null, rs: 1 });
        g += span;
      }
      rows.push({ tr, trPr, before, after, cells, end: g });
    }
    // 縦の結合
    for (let r = 0; r < rows.length; r++) {
      for (const c of rows[r].cells) {
        if (c.vm !== 'restart') continue;
        for (let k = r + 1; k < rows.length; k++) {
          const d = rows[k].cells.find(x => x.g === c.g);
          if (d && d.vm === 'cont') { c.rs++; d.hidden = true; } else break;
        }
      }
    }
    const table = htmlEl('table', 'ofd-tbl');
    const sumTw = grid.reduce((s, v) => s + v, 0);
    if (sumTw > 0) {
      table.style.width = twPx(sumTw) + 'px';
      const cg = htmlEl('colgroup');
      for (const w of grid) { const col = htmlEl('col'); col.style.width = twPx(w) + 'px'; cg.appendChild(col); }
      table.appendChild(cg);
    } else if (tp.w && tp.w.type === 'pct') table.style.width = (tp.w.pct ?? tp.w.w / 50) + '%';
    if (tp.jc === 'center') { table.style.marginLeft = 'auto'; table.style.marginRight = 'auto'; }
    else if (tp.jc === 'right' || tp.jc === 'end') table.style.marginLeft = 'auto';
    else if (tp.ind) table.style.marginLeft = twPx(tp.ind - tp.mar.left) + 'px';
    const tbody = htmlEl('tbody');
    const nRows = rows.length;
    let gEnd = nGrid;   // 【修正 0.185】引数に広げると、行がとても多い表で呼び出しの上限を超えた
    for (const r of rows) if (r.end > gEnd) gEnd = r.end;
    for (let ri = 0; ri < nRows; ri++) {
      const row = rows[ri];
      const tr = htmlEl('tr');
      const th = ooxmlChild(row.trPr, 'trHeight');
      if (th) {
        const v = ooxmlNum(ooxmlAttr(th, 'val'), 0);
        if (v) tr.style.height = twPx(v) + 'px';
        if (ooxmlAttr(th, 'hRule') === 'exact') tr.classList.add('ofd-exact');
      }
      if (row.before) { const td = htmlEl('td', 'ofd-gap'); td.colSpan = row.before; tr.appendChild(td); }
      for (const cell of row.cells) {
        if (cell.hidden) continue;
        const td = htmlEl('td');
        if (cell.span > 1) td.colSpan = cell.span;
        if (cell.rs > 1) td.rowSpan = cell.rs;
        // 条件付きの書式 (見出し行・縞模様・先頭列…)
        const conds = ['wholeTable'];
        const lastRi = ri + cell.rs - 1;
        const bodyRi = ri - (look.firstRow ? 1 : 0);
        // 【変更 0.3485】縞模様は tblStyleRowBandSize・tblStyleColBandSize の数ずつ。四隅のセル (nwCell など) の書式も重ねる (I9)
        const bodyG = cell.g - (look.firstCol ? 1 : 0);
        if (!look.noV && bodyG >= 0) conds.push(Math.floor(bodyG / tp.colBand) % 2 === 0 ? 'band1Vert' : 'band2Vert');
        if (!look.noH && bodyRi >= 0) conds.push(Math.floor(bodyRi / tp.rowBand) % 2 === 0 ? 'band1Horz' : 'band2Horz');
        const isFC = look.firstCol && cell.g === 0, isLC = look.lastCol && cell.g + cell.span >= gEnd;
        const isFR = look.firstRow && ri === 0, isLR = look.lastRow && lastRi === nRows - 1;
        if (isFC) conds.push('firstCol');
        if (isLC) conds.push('lastCol');
        if (isFR) conds.push('firstRow');
        if (isLR) conds.push('lastRow');
        if (isFR && isFC) conds.push('nwCell');
        if (isFR && isLC) conds.push('neCell');
        if (isLR && isFC) conds.push('swCell');
        if (isLR && isLC) conds.push('seCell');
        let cP = Object.assign({}, T.pPr), cR = Object.assign({}, T.rPr);
        const tcPrs = T.tcPr.slice();
        const cb = Object.assign({}, tp.borders);
        for (const k of conds) {
          const cd = T.cond.get(k);
          if (!cd) continue;
          cP = Object.assign(cP, cd.pPr);
          cR = Object.assign(cR, cd.rPr);
          tcPrs.push(...cd.tcPr);
          for (const tpr of cd.tblPr) for (const b of ooxmlChildren(ooxmlChild(tpr, 'tblBorders'))) cb[side(b.localName)] = readBorder(b);
        }
        if (cell.tcPr) tcPrs.push(cell.tcPr);
        // セルの設定 (塗り・罫線・余白・縦位置・文字の向き)
        const tb: Record<string, WBorder | null> = {};
        let shd = null, va = null, dirV = null, mar = Object.assign({}, tp.mar);
        for (const e of tcPrs) {
          for (const b of ooxmlChildren(ooxmlChild(e, 'tcBorders'))) tb[side(b.localName)] = readBorder(b);
          const s = ooxmlChild(e, 'shd');
          if (s) shd = shdFill(s);
          const v = ooxmlChild(e, 'vAlign'); if (v) va = ooxmlAttr(v, 'val');
          const d = ooxmlChild(e, 'textDirection'); if (d) dirV = ooxmlAttr(d, 'val');
          for (const m of ooxmlChildren(ooxmlChild(e, 'tcMar'))) mar[side(m.localName)] = ooxmlNum(ooxmlAttr(m, 'w'), 0);
        }
        const edge = (name: string, outer: string, inner: string, isOuter: boolean) => {
          const b = tb[name] || (isOuter ? cb[outer] : cb[inner]);
          return b ? wBorderCss(b) : 'none';
        };
        td.style.borderTop = edge('top', 'top', 'insideH', ri === 0);
        td.style.borderBottom = edge('bottom', 'bottom', 'insideH', lastRi === nRows - 1);
        td.style.borderLeft = edge('left', 'left', 'insideV', cell.g === 0);
        td.style.borderRight = edge('right', 'right', 'insideV', cell.g + cell.span >= gEnd);
        if (shd) td.style.backgroundColor = shd;
        // 【追加 0.3483】セルの斜線 (tcBorders の tl2br・tr2bl。表の様式の斜線は Word も描かない)。0.3482 までは描かなかった (I5)
        const dg = (b: WBorder | null | undefined) => b && !b.none ? { w: Math.max(0.5, (b.sz || 4) / 8) * 96 / 72, color: b.color || '#000000' } : null;
        if (dg(tb.tl2br) || dg(tb.tr2bl)) td.style.backgroundImage = diagonalLinesCss(dg(tb.tr2bl), dg(tb.tl2br));
        if (va) td.style.verticalAlign = va === 'center' ? 'middle' : (va === 'bottom' ? 'bottom' : 'top');
        td.style.padding = twPx(mar.top) + 'px ' + twPx(mar.right) + 'px ' + twPx(mar.bottom) + 'px ' + twPx(mar.left) + 'px';
        let host: HTMLElement = td;
        if (dirV && /tbRl|tbV|tb/.test(dirV)) td.style.writingMode = 'vertical-rl';
        else if (dirV && /btLr/.test(dirV)) {
          td.style.writingMode = 'vertical-rl';
          host = htmlEl('div', 'ofd-btlr');
          td.appendChild(host);
        }
        const sub = Object.assign({}, ctx, { tblP: cP, tblR: cR, allowBreaks: false, inTable: true, flow: simpleFlow(host), prev: null, tblDepth: (ctx.tblDepth || 0) + 1 });
        await this.renderBlocks(ooxmlChildren(cell.tc), sub);
        tr.appendChild(td);
      }
      if (row.after) { const td = htmlEl('td', 'ofd-gap'); td.colSpan = row.after; tr.appendChild(td); }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  },

  // ---- 図 (DrawingML) ------------------------------------------------------------------------
  dctx(ctx: WRenderCtx): DmlCtx {
    return { theme: this.theme, rels: ctx.rels, media: this.media, z: this.z, defaultSz: 10.5, dgDepth: ctx.dgDepth || 0,
      defaultFont: this.theme.fonts.minorEa,
      renderTxbx: (host: HTMLElement, content: Element | null, dgDepth?: number) => this.renderTxbx(host, content, dgDepth === undefined ? ctx : Object.assign({}, ctx, { dgDepth })) };
  },
  // テキストボックスの中身を描く。フィールドの山と流し込み先は本文と分ける
  async renderTxbx(host: HTMLElement, content: Element | null, ctx: WRenderCtx) {
    if (!content) return;
    // 【修正 0.439】フィールドの山 (fld) は本文と分ける。テキストボックスは本文と並んで描くので、共有すると
    // 中の PAGE などのフィールドの途中で、本文側が「隠れたフィールドの中」と見て後ろの字を飛ばした。
    const sub = Object.assign({}, ctx, { allowBreaks: false, inShape: true, flow: simpleFlow(host), prev: null, tblP: null, tblR: null, fld: [] });
    await this.renderBlocks(ooxmlChildren(content), sub);
  },
  // 図 (w:drawing) を描く。行の中 (inline) か浮かせた図 (anchor) かで置き方を変え、画像・図形・グラフ・テキストボックスを出す
  async drawing(dr: Element, pb: WParaBuilder, ctx: WRenderCtx) {
    const inl = ooxmlChild(dr, 'inline'), anc = ooxmlChild(dr, 'anchor');
    const el = inl || anc;
    if (!el) return;
    const ext = ooxmlChild(el, 'extent');
    const w = ooxmlNum(ooxmlAttr(ext, 'cx'), 0) / EMU_PER_PX, hh = ooxmlNum(ooxmlAttr(ext, 'cy'), 0) / EMU_PER_PX;
    const gd = ooxmlPath(el, 'graphic', 'graphicData');
    const node = ooxmlChildren(gd)[0];
    if (!node) return;
    const dctx = this.dctx(ctx);
    let shape: HTMLElement | null;
    if (node.localName === 'chart') {
      shape = htmlEl('div', 'oc-shape oc-frame');
      shape.appendChild(await Dml.chartBox(ooxmlRelId(node), dctx, { w, h: hh }));   // 【変更 0.961】大きさを渡して描く
    } else if (node.localName === 'relIds') {
      shape = htmlEl('div', 'oc-shape oc-frame');
      shape.appendChild(await Dml.diagramBox(node, dctx));
    } else shape = await Dml.render(node, { x: 0, y: 0, w, h: hh }, dctx);
    if (!shape) return;
    shape.style.left = '0';
    shape.style.top = '0';
    shape.style.width = w + 'px';
    shape.style.height = hh + 'px';
    if (inl) {
      const box = htmlEl('span', 'ofd-inl');
      box.style.width = w + 'px';
      box.style.height = hh + 'px';
      box.appendChild(shape);
      pb.add(box);
      return;
    }
    const posH = ooxmlChild(anc, 'positionH'), posV = ooxmlChild(anc, 'positionV');
    const off = (p: Element | null) => ooxmlChild(p, 'posOffset') ? ooxmlNum(ooxmlText(ooxmlChild(p, 'posOffset')), 0) / EMU_PER_PX : null;
    const wrapEl = ooxmlChildren(anc).find(k => /^wrap/.test(k.localName));
    const wrapName = wrapEl ? wrapEl.localName : 'wrapNone';
    const sp = ooxmlAttr(anc, 'simplePos') === '1' ? ooxmlChild(anc, 'simplePos') : null;
    const spec: WFloatSpec = {
      rH: sp ? 'page' : (ooxmlAttr(posH, 'relativeFrom') || 'column'), offH: sp ? ooxmlNum(ooxmlAttr(sp, 'x'), 0) / EMU_PER_PX : off(posH), alH: ooxmlText(ooxmlChild(posH, 'align')).trim() || null,
      rV: sp ? 'page' : (ooxmlAttr(posV, 'relativeFrom') || 'paragraph'), offV: sp ? ooxmlNum(ooxmlAttr(sp, 'y'), 0) / EMU_PER_PX : off(posV), alV: ooxmlText(ooxmlChild(posV, 'align')).trim() || null,
      wrap: wrapName === 'wrapTopAndBottom' ? 'topBottom' : (wrapName === 'wrapNone' ? 'none' : 'square'),
      behind: ooxmlAttr(anc, 'behindDoc') === '1' || ooxmlAttr(anc, 'behindDoc') === 'true',
      dist: { l: ooxmlNum(ooxmlAttr(anc, 'distL'), 0) / EMU_PER_PX, r: ooxmlNum(ooxmlAttr(anc, 'distR'), 0) / EMU_PER_PX, t: ooxmlNum(ooxmlAttr(anc, 'distT'), 0) / EMU_PER_PX, b: ooxmlNum(ooxmlAttr(anc, 'distB'), 0) / EMU_PER_PX }
    };
    this.placeFloat(spec, shape, w, hh, pb, ctx);
  },
  // 浮動する図 (アンカー) を置く。
  //   文字列の折り返し「上下」→ 段落の先頭にブロックとして
  //   「四角・外周・内部」→ float で左右に寄せる
  //   「前面・背面」→ 用紙または段落を基準に絶対位置で重ねる
  placeFloat(spec: WFloatSpec, shape: HTMLElement, w: number, hh: number, pb: WParaBuilder, ctx: WRenderCtx) {
    const s = ctx.sect;
    const pgW = twPx(s.pgW), pgH = twPx(s.pgH), mL = twPx(s.mL), mR = twPx(s.mR), mT = twPx(s.mT), mB = twPx(s.mB);
    const colW = pgW - mL - mR;
    let refL, refW;
    switch (spec.rH) {
      case 'page': refL = 0; refW = pgW; break;
      case 'leftMargin': case 'insideMargin': refL = 0; refW = mL; break;
      case 'rightMargin': case 'outsideMargin': refL = pgW - mR; refW = mR; break;
      default: refL = mL; refW = colW;
    }
    let x = spec.offH !== null ? refL + spec.offH :
      (spec.alH === 'center' ? refL + (refW - w) / 2 : (spec.alH === 'right' || spec.alH === 'outside' ? refL + refW - w : refL));
    const pLeft = mL + ptToPx(pb.geo ? pb.geo.indL : 0);
    const holder = htmlEl('span', 'ofd-anc');
    holder.style.width = w + 'px';
    holder.style.height = hh + 'px';
    holder.appendChild(shape);
    const inBox = ctx.inTable || ctx.inShape;
    if (inBox) x = (spec.offH || 0) + pLeft;
    const vPara = !['page', 'margin', 'topMargin', 'bottomMargin', 'insideMargin', 'outsideMargin'].includes(spec.rV) || inBox;
    if (spec.wrap === 'topBottom') {
      holder.classList.add('ofd-anc-block');
      holder.style.marginLeft = Math.max(0, x - pLeft) + 'px';
      holder.style.marginTop = (spec.dist.t + (vPara && spec.offV !== null && spec.offV > 0 ? spec.offV : 0)) + 'px';
      holder.style.marginBottom = spec.dist.b + 'px';
      pb.p.insertBefore(holder, pb.p.firstChild);
      pb.hasContent = true;
      return;
    }
    if (spec.wrap === 'square') {
      const right = spec.alH === 'right' || spec.alH === 'outside' || (spec.alH !== 'left' && x + w / 2 > mL + colW / 2);
      holder.classList.add('ofd-anc-float');
      holder.style.float = right ? 'right' : 'left';
      if (right) holder.style.marginRight = Math.max(0, pgW - mR - (x + w)) + 'px';
      else holder.style.marginLeft = Math.max(0, x - pLeft) + 'px';
      holder.style[right ? 'marginLeft' : 'marginRight'] = Math.max(6, spec.dist[right ? 'l' : 'r']) + 'px';
      holder.style.marginTop = (vPara && spec.offV !== null && spec.offV > 0 ? spec.offV : 0) + 'px';
      holder.style.marginBottom = spec.dist.b + 'px';
      pb.p.insertBefore(holder, pb.p.firstChild);
      pb.hasContent = true;
      return;
    }
    holder.classList.add('ofd-anc-abs');
    holder.style.zIndex = spec.behind ? '-1' : '3';
    const page = ctx.pageEl ? ctx.pageEl() : null;
    if (!vPara && page) {
      let refT, refH;
      switch (spec.rV) {
        case 'page': refT = 0; refH = pgH; break;
        case 'topMargin': refT = 0; refH = mT; break;
        case 'bottomMargin': refT = pgH - mB; refH = mB; break;
        default: refT = mT; refH = pgH - mT - mB;
      }
      const y = spec.offV !== null ? refT + spec.offV :
        (spec.alV === 'center' ? refT + (refH - hh) / 2 : (spec.alV === 'bottom' || spec.alV === 'outside' ? refT + refH - hh : refT));
      holder.style.left = x + 'px';
      holder.style.top = y + 'px';
      page.appendChild(holder);
    } else {
      pb.p.style.position = 'relative';
      holder.style.left = (x - pLeft) + 'px';
      holder.style.top = (spec.offV || 0) + 'px';
      pb.p.appendChild(holder);
    }
  },

  // ---- 図 (VML: Word 2003 までの形式から変換された文書に多い) ----------------------------------
  async vml(c: Element, pb: WParaBuilder, ctx: WRenderCtx) {
    for (const s of ooxmlChildren(c)) {
      if (!['shape', 'rect', 'roundrect', 'oval', 'line', 'image', 'group', 'polyline', 'arc'].includes(s.localName)) continue;
      const st = vmlStyle(ooxmlAttr(s, 'style'));
      const el = await this.vmlShape(s, ctx, st);
      if (!el) continue;
      const w = parseFloat(el.style.width) || 0, hh = parseFloat(el.style.height) || 0;
      if (st.position === 'absolute' && !(st['mso-position-horizontal-relative'] === 'char' && !st['mso-position-vertical-relative'])) {
        const wrap = ooxmlAll(s, 'wrap')[0];
        const wt = wrap ? ooxmlAttr(wrap, 'type') : null;
        const rel = (v: string | undefined, d: string) => (({ page: 'page', margin: 'margin', text: d, char: 'character', line: 'line',
          'left-margin-area': 'leftMargin', 'right-margin-area': 'rightMargin', 'top-margin-area': 'topMargin', 'bottom-margin-area': 'bottomMargin' } as Record<string, string>)[v!] || d);
        const spec: WFloatSpec = {
          rH: rel(st['mso-position-horizontal-relative'], 'column'), offH: vmlLen(st['margin-left'] || st.left || '0'),
          alH: st['mso-position-horizontal'] && st['mso-position-horizontal'] !== 'absolute' ? st['mso-position-horizontal'] : null,
          rV: rel(st['mso-position-vertical-relative'], 'paragraph'), offV: vmlLen(st['margin-top'] || st.top || '0'),
          alV: st['mso-position-vertical'] && st['mso-position-vertical'] !== 'absolute' ? st['mso-position-vertical'] : null,
          wrap: wt === 'topAndBottom' ? 'topBottom' : (wt === 'square' || wt === 'tight' || wt === 'through' ? 'square' : 'none'),
          behind: Number(st['z-index']) < 0, dist: { l: 0, r: 0, t: 0, b: 0 }
        };
        if (spec.alH) spec.offH = null;
        if (spec.alV) spec.offV = null;
        el.style.left = '0';
        el.style.top = '0';
        this.placeFloat(spec, el, w, hh, pb, ctx);
      } else {
        const box = htmlEl('span', 'ofd-inl');
        box.style.width = w + 'px';
        box.style.height = hh + 'px';
        el.style.left = '0';
        el.style.top = '0';
        box.appendChild(el);
        pb.add(box);
      }
    }
  },
  // VML の図形 (線・四角・円・角丸・折れ線・画像・テキストボックス) を 1 つ描く。scale はグループの中の縮み
  async vmlShape(s: Element, ctx: WRenderCtx, st: Record<string, string>, scale?: { x: number; y: number }): Promise<HTMLElement> {
    const ln = s.localName;
    let w = vmlLen(st.width) || 0, hh = vmlLen(st.height) || 0;
    if (scale) { w *= scale.x; hh *= scale.y; }
    const el = htmlEl('div', 'oc-shape ofd-vml');
    if (ln === 'line') {
      const fr = (ooxmlAttr(s, 'from') || '0,0').split(','), to = (ooxmlAttr(s, 'to') || '0,0').split(',');
      const x1 = vmlLen(fr[0]) || 0, y1 = vmlLen(fr[1]) || 0, x2 = vmlLen(to[0]) || 0, y2 = vmlLen(to[1]) || 0;
      w = Math.max(1, Math.abs(x2 - x1)); hh = Math.max(1, Math.abs(y2 - y1));
      st['margin-left'] = (Math.min(x1, x2) * 0.75) + 'pt';
      st['margin-top'] = (Math.min(y1, y2) * 0.75) + 'pt';
      const svg = svgEl('svg', { class: 'oc-geo', width: w, height: hh, viewBox: `0 0 ${w} ${hh}` });
      svg.appendChild(svgEl('line', { x1: x1 - Math.min(x1, x2), y1: y1 - Math.min(y1, y2), x2: x2 - Math.min(x1, x2), y2: y2 - Math.min(y1, y2),
        stroke: vmlColor(ooxmlAttr(s, 'strokecolor')) || '#000000', 'stroke-width': vmlLen(ooxmlAttr(s, 'strokeweight') || '0.75pt') || 1 }));
      el.appendChild(svg);
    }
    el.style.width = w + 'px';
    el.style.height = hh + 'px';
    if (st.rotation) el.style.transform = 'rotate(' + parseFloat(st.rotation) + 'deg)';
    if (ln === 'group') {
      const cs = (ooxmlAttr(s, 'coordsize') || '1000,1000').split(',').map(Number);
      const co = (ooxmlAttr(s, 'coordorigin') || '0,0').split(',').map(Number);
      const sx = w / (cs[0] || 1), sy = hh / (cs[1] || 1);
      for (const c of ooxmlChildren(s)) {
        if (!['shape', 'rect', 'roundrect', 'oval', 'line', 'image', 'group', 'polyline'].includes(c.localName)) continue;
        const cst = vmlStyle(ooxmlAttr(c, 'style'));
        const cw = (Number(parseFloat(cst.width)) || 0) * sx, ch = (Number(parseFloat(cst.height)) || 0) * sy;
        const sub = Object.assign({}, cst, { width: cw + 'px', height: ch + 'px' });
        const ce = await this.vmlShape(c, ctx, sub);
        if (!ce) continue;
        ce.style.left = ((Number(parseFloat(cst.left)) || 0) - (co[0] || 0)) * sx + 'px';
        ce.style.top = ((Number(parseFloat(cst.top)) || 0) - (co[1] || 0)) * sy + 'px';
        el.appendChild(ce);
      }
      return el;
    }
    const imd = ooxmlChild(s, 'imagedata');
    if (imd) {
      const id = ooxmlRelId(imd) || ooxmlAttr(imd, 'relid');
      const rel = id ? ctx.rels.get(id) : null;
      const m = rel && !rel.external ? await this.media.get(rel.target) : null;
      if (m?.url) {
        const img = htmlEl('img');
        img.alt = '';
        img.src = m.url;
        img.draggable = false;
        img.style.width = '100%';
        img.style.height = '100%';
        el.appendChild(img);
      } else {
        const ph = imagePlaceholder(m ? m.kind : 'unknown');
        ph.style.width = '100%';
        ph.style.height = '100%';
        el.appendChild(ph);
      }
      return el;
    }
    if (ln !== 'line') {
      const filled = !/^(f|false)$/i.test(ooxmlAttr(s, 'filled') || '');
      const stroked = !/^(f|false)$/i.test(ooxmlAttr(s, 'stroked') || '');
      const fillEl = ooxmlChild(s, 'fill');
      const fc = filled ? (vmlColor(ooxmlAttr(fillEl, 'color')) || vmlColor(ooxmlAttr(s, 'fillcolor')) || '#FFFFFF') : null;
      const sc = stroked ? (vmlColor(ooxmlAttr(ooxmlChild(s, 'stroke'), 'color')) || vmlColor(ooxmlAttr(s, 'strokecolor')) || '#000000') : null;
      const sw = vmlLen(ooxmlAttr(s, 'strokeweight') || '0.75pt') || 1;
      const isText = /t202/.test(ooxmlAttr(s, 'type') || '') || !!ooxmlChild(s, 'textbox');
      const custom = ln === 'shape' && ooxmlAttr(s, 'path') && !isText;
      if ((fc || sc) && !custom && w > 0 && hh > 0) {
        const svg = svgEl('svg', { class: 'oc-geo', width: w, height: hh, viewBox: `0 0 ${w} ${hh}` });
        let g;
        if (ln === 'oval') g = svgEl('ellipse', { cx: w / 2, cy: hh / 2, rx: Math.max(0, w / 2 - sw / 2), ry: Math.max(0, hh / 2 - sw / 2) });
        else {
          const arc = ln === 'roundrect' ? (parseFloat(ooxmlAttr(s, 'arcsize') || '0.2') / (/f$/.test(ooxmlAttr(s, 'arcsize') || '') ? 65536 : 1)) : 0;
          g = svgEl('rect', { x: sw / 2, y: sw / 2, width: Math.max(0, w - sw), height: Math.max(0, hh - sw), rx: Math.min(w, hh) * arc });
        }
        g.setAttribute('fill', fc || 'none');
        const op = ooxmlAttr(fillEl, 'opacity');
        if (op) g.setAttribute('fill-opacity', String(parseFloat(op) / (/f$/.test(op) ? 65536 : 1)));
        g.setAttribute('stroke', sc || 'none');
        g.setAttribute('stroke-width', String(sw));
        svg.appendChild(g);
        el.appendChild(svg);
      }
      const tbx = ooxmlChild(s, 'textbox');
      const content = tbx ? ooxmlAll(tbx, 'txbxContent')[0] : null;
      if (content) {
        const t = htmlEl('div', 'oc-tx');
        const ins = (ooxmlAttr(tbx, 'inset') || '7.2pt,3.6pt,7.2pt,3.6pt').split(',');
        const iv = (i: number, d: string) => vmlLen(ins[i] || d) ?? vmlLen(d);
        t.style.padding = iv(1, '3.6pt') + 'px ' + iv(2, '7.2pt') + 'px ' + iv(3, '3.6pt') + 'px ' + iv(0, '7.2pt') + 'px';
        if (/layout-flow:\s*vertical/.test(ooxmlAttr(tbx, 'style') || '')) t.style.writingMode = 'vertical-rl';
        await this.renderTxbx(t, content, ctx);   // 【変更 0.1152】中身を描き終えるまで待つ (dml の renderShape と同じ)
        el.appendChild(t);
      }
    }
    return el;
  },

  // ---- タブ位置 -----------------------------------------------------------------------------
  // 段落に「タブ位置」の指定 (目次の右寄せ + 点線など) があるときは、
  // 描いた後に文字の位置を測って、タブの幅を決める。
  // 段落ごとに 1 個目のタブ → 2 個目 … の順に、全段落まとめて測ってから
  // まとめて書く (1 個ずつ測ると、そのたびにレイアウトをやり直すため)。
  layoutTabs() {
    const byP = new Map<HTMLElement, WTabGroup>();
    for (const it of this.tabItems) {
      const p = (it.span as HTMLElement).closest<HTMLElement>('.ofd-p');
      if (!p || !p.isConnected) continue;
      let a = byP.get(p);
      if (!a) { a = { P: it.P, tabs: [] }; byP.set(p, a); }
      a.tabs.push(it.span);
    }
    const defPx = twPx(this.defTab) || 48;
    for (let round = 0; round < 16; round++) {
      const work: [HTMLElement, WTabGroup, HTMLElement][] = [];
      for (const [p, a] of byP) if (a.tabs.length > round) work.push([p, a, a.tabs[round]]);
      if (!work.length) break;
      const reads = work.map(([p, a, t]) => {
        const pr = p.getBoundingClientRect();
        const tr = t.getBoundingClientRect();
        const rg = document.createRange();
        rg.setStartAfter(t);
        const next = a.tabs[round + 1];
        if (next && p.contains(next)) rg.setEndBefore(next); else rg.setEnd(p, p.childNodes.length);
        const rects = Array.from(rg.getClientRects()).filter(r => Math.abs(r.top - tr.top) < Math.max(4, tr.height));
        const segW = rects.reduce((s, r) => s + r.width, 0);
        return { x: tr.left - pr.left, segW };
      });
      work.forEach(([, a, t], i) => {
        const { x, segW } = reads[i];
        const indL = ptToPx((a.P.indL || 0) / TWIPS_PER_PT);
        if (!a.stops) a.stops = [...(a.P.tabs || new Map()).values()].filter(s => s.val !== 'clear' && s.val !== 'bar').map(s => ({ pos: twPx(s.pos) - indL, val: s.val, leader: s.leader })).sort((u, v) => u.pos - v.pos);
        const st = a.stops.find(s => s.pos > x + 1);
        let target, kind: string | null = 'left', leader = null;
        if (st) { target = st.pos; kind = st.val; leader = st.leader; }
        else { const base = -indL; target = base + (Math.floor((x - base) / defPx) + 1) * defPx; }
        let w = target - x;
        if (kind === 'right' || kind === 'end' || kind === 'decimal') w -= segW;
        else if (kind === 'center') w -= segW / 2;
        if (w < 2) w = 4;
        t.style.width = w.toFixed(1) + 'px';
        if (leader && leader !== 'none') t.classList.add(leader === 'hyphen' ? 'ofd-ld-dash' : (leader === 'underscore' || leader === 'heavy' ? 'ofd-ld-line' : 'ofd-ld-dot'));
      });
    }
  }
} satisfies ThisType<DocxDoc>;
Object.assign(DocxDoc.prototype, docxFlow);
// 【追加 0.353】型。上で足したもの (docxFlow) と、描くときに覚えておく値
type DocxFlowMethods = typeof docxFlow;
declare module './docx' {
  interface DocxDoc extends DocxFlowMethods {
    tabItems: { span: HTMLElement; P: WPPr }[];
    noteCount: { fn: number; en: number };
    endList: WNoteRef[];
    sects: WSect[];
    _charPt: number | undefined;
  }
}
