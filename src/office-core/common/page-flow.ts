import { OfficeError, diagonalLinesCss, ooxmlAll, fontStack, imagePlaceholder, ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlPath, ptToPx, readRels, safeUrl, svgEl } from './prelude';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { ommlParaMaths, ommlToMath } from '../dml/omml';
import { mathDom } from '../odf/math';
import { Dml } from '../dml/render';
import { DocxDoc, applyProps, blocksOf, descendants, fieldKind, fmtListNum, toggleInto, paraItems, readDrawing, readRPr, readSectPr, readTbl, TBL_COND_NAMES, tblConds, runItems, simpleFlow, tblLookOf, tblPrInto, tcPrInto, readVml, wBorderCss } from '../ooxml/docx';
import { TWIPS_PER_PT, twPx } from './units';
import type { OfficeRel } from './prelude';
import type { DmlCtx } from '../dml/render';
import type { PageBorders, ParaHead, ParaItem, RunHead, SectProps, RunItem, RunRuby, VmlNode, TblProps, TblState, TcProps, TcState, WBorder, WFlow, WPPr, WRPr } from '../ooxml/docx';
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9
import { WORD_NEST_DEPTH } from '../../common/limits';   // 【追加 0.5381】
// 【追加 0.325】型。セクション (用紙の大きさ・余白・段組み・文書グリッド・ヘッダーとフッターの関係 ID。長さは twip)
interface WSect {
  pgW: number; pgH: number; mT: number; mB: number; mL: number; mR: number; hdr: number; ftr: number; cols: number; colSp: number;
  type: string; titlePg: boolean; vertical: boolean; grid: { type: string; pitch: number } | null; pgFmt?: string; fnFmt?: string; fnStart?: number; enFmt?: string; enStart?: number; va?: 'center' | 'bottom'; pgb?: PageBorders;
  headers: Record<string, string | null>; footers: Record<string, string | null>; pgStart: number | null;
}
/* 脚注・文末脚注の参照 */
interface WNoteRef { kind: 'fn' | 'en'; id: string | null; n: string; }   // n は番号の字
/* 用紙 1 枚 (flow は中身を足す先。段組みなら段の入れ物) */
interface WPage { el: HTMLElement; body: HTMLElement; flow: HTMLElement; sect: WSect; fresh: boolean; notes: WNoteRef[]; firstOfSect: boolean; num?: number; }
/* 読んでいる途中のフィールド (instr は命令の文字、phase は instr → result) */
interface WField { instr: string; phase: string; R: WRPr; skip?: boolean; pushed?: WParaBuilder; }
// 【追加 0.948】フィールドの山の中の「隠す」もの (指示の途中 'instr' か、値を差し替えた skip) の数を、山 (配列) に持つ。
// 0.946 までは字のたびに山の全部を見ており、閉じない begin・separate の組を並べた文書で、組の数の 2 乗の時間がかかった
// (10 万組で 16 秒、本文の描画が止まる。.doc は 0.900 で直した 0.877 のレビューの R7 の docx の側)
type WFieldStack = WField[] & { hidden?: number };
const fldHidden = (fld: WField[], d: number) => { (fld as WFieldStack).hidden = ((fld as WFieldStack).hidden || 0) + d; };   // フィールドの隠す数を d だけ増やす
/* 組んでいる段落 (stack はリンクなどの入れ子、cur はいま足す先) */
interface WParaBuilder {
  p: HTMLElement; stack: HTMLElement[]; P: WPPr; geo: { indL: number }; hasContent: boolean;
  lastSpan: HTMLElement | null; lastCss: string | null; split: boolean; readonly cur: HTMLElement;
  fitBox?: { id: string | null; el: HTMLElement } | null;   // 【追加 0.3485】幅を合わせる文字の箱 (w:fitText の同じ組の文字を入れる)
  push(e: HTMLElement): void; pop(): void; add(node: Node, content?: boolean): void; splitPage?: (column?: boolean) => Promise<void>;
}
/* 描くときの手がかり (本文・表のセル・脚注・ヘッダーで作り直して渡す) */
interface WRenderCtx {
  rels: Map<string, OfficeRel>; sect: WSect; allowBreaks: boolean; lrpb?: boolean; fld: WField[]; flow: WFlow;
  pageEl: () => HTMLElement; stale?: () => boolean; prev: { el: HTMLElement; sid: string | null; ctxSp: boolean } | null;
  pb?: WParaBuilder; pageNum?: number; numPages?: number; noteNum?: string | number;
  tblP?: WPPr | null; tblR?: WRPr | null; inTable?: boolean; inShape?: boolean;
  dgDepth?: number;   // 【追加 0.948】SmartArt の入れ子の深さ (テキストボックスの中の図へ引き継ぐ)
  tblDepth?: number;  // 【追加 0.5381】表の中の表の深さ (WORD_NEST_DEPTH まで描く)
  deepCut?: boolean;  // 【追加 0.5381】省いた知らせを出した (表のセルごとに 1 度)
}
/* 浮動する図の置き方 (rH・rV は基準、off は基準からのずれ px、al は寄せ方) */
interface WFloatSpec {
  rH: string; offH: number | null; alH: string | null; rV: string; offV: number | null; alV: string | null;
  wrap: string; behind: boolean; dist: { l: number; r: number; t: number; b: number };
}
/* タブ位置を後で合わせる段落 1 つ分 */
interface WTabGroup { P: WPPr; tabs: HTMLElement[]; stops?: { pos: number; val: string | null; leader: string | null }[]; }
// 【追加 0.14171】同じ行の矩形を合わせた幅 (左端から右端まで)。範囲の矩形は、span の箱と中の字の箱が重なって返るので、
// 幅を足すと 2 倍になり、中央・右のタブで後ろの字がずれた
export function lineSpan(rects: { left: number; right: number }[]) {
  return rects.length ? Math.max(...rects.map(r => r.right)) - Math.min(...rects.map(r => r.left)) : 0;
}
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
    // 【追加 0.14381】本文の上下の中央・下寄せ (w:vAlign。17.6.23)。縦書きの用紙では見ない
    const va = sect.vertical ? undefined : sect.va;
    page.body.style.marginTop = va ? 'auto' : '';
    page.body.style.marginBottom = va === 'center' ? 'auto' : '';
    this.borders(page, sect);
    this.columns(page, sect);
  }
  // 【追加 0.14381】ページの罫線 (w:pgBorders。17.6.10)。用紙の端か本文の端から space (pt) の所に引く。絵柄の罫線は実線になる
  borders(page: WPage, sect: WSect) {
    page.el.querySelector(':scope > .ofd-pgb')?.remove();
    const b = sect.pgb;
    if (!b || (b.show === 'firstPage' && !page.firstOfSect) || (b.show === 'notFirstPage' && page.firstOfSect)) return;
    const box = htmlEl('div', 'ofd-pgb');
    box.style.position = 'absolute';
    box.style.pointerEvents = 'none';
    for (const [side, margin] of [['top', sect.mT], ['left', sect.mL], ['bottom', sect.mB], ['right', sect.mR]] as const) {
      const e = b[side], space = (e?.space || 0) * 4 / 3;
      box.style.setProperty(side, Math.max(0, b.from === 'page' ? space : twPx(margin) - space) + 'px');
      if (e && !e.none) box.style.setProperty('border-' + side, wBorderCss(e));
    }
    page.el.appendChild(box);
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
  append(el: Node, content?: boolean) {   // 今のページに要素を足す (content なら中身のあるページにする)
    this.cur.flow.appendChild(el);
    if (content) this.cur.fresh = false;
  }
  breakPage() {   // 改ページする (何も無いページでは何もしない)
    if (!this.cur.fresh) this.newPage(this.cur.sect, false);
  }
  section(sect: WSect) {   // 区切り (セクション) を始める
    if (sect.type === 'continuous' || sect.type === 'nextColumn') { this.columns(this.cur, sect); return; }
    if (this.cur.fresh) { this.cur.firstOfSect = true; this.style(this.cur, sect); }
    else this.newPage(sect, true);
  }
}

/* 【追加 0.13901】フィールドの書式の指定 \* (17.16.4.3) を番号の形式の名前に。大文字で書けば大文字 (roman → ii、ROMAN・Roman → II) */
export function fieldNumFmt(instr: string | undefined): string | undefined {
  let fmt: string | undefined;
  for (const [, w] of (instr || '').matchAll(/\\\*\s*([A-Za-z]+)/g)) {
    const u = w.toUpperCase(), up = w[0] === u[0];
    if (u === 'ROMAN') fmt = up ? 'upperRoman' : 'lowerRoman';
    else if (u === 'ALPHABETIC') fmt = up ? 'upperLetter' : 'lowerLetter';
    else if (u === 'ARABIC') fmt = 'decimal';
    else if (u === 'DBCHAR') fmt = 'decimalFullWidth';
    else if (u === 'CIRCLENUM') fmt = 'decimalEnclosedCircle';
  }
  return fmt;
}
// 【変更 0.353】DocxDoc の prototype に足すもの。this を DocxDoc として型を検査する (noImplicitThis)
const docxFlow = {
  // セクションの設定 (sectPr: 用紙・余白・ヘッダーとフッターの位置・段組・縦書き・行の格子・始まりのページ番号) を読む
  parseSect(sp: Element | null): WSect { return this.sectOf(sp ? readSectPr(sp) : null); },
  // 【変更 0.11033】読んだ設定 (sect_json。段落の中の w:sectPr は para_items の頭が読む) を受ける
  sectOf(so: SectProps | null): WSect {
    const s: WSect = { pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, hdr: 851, ftr: 992, cols: 1, colSp: 425,
      type: 'nextPage', titlePg: false, vertical: false, grid: null, headers: {}, footers: {}, pgStart: null };
    if (!so) return s;
    // 【変更 0.10784】読みは rust/kernels/src/office/ooxml/docx.rs の sect_json。ヘッダーとフッターの関係 Id は前と同じ順に入れる
    const { hdrs, ftrs, ...o } = so;
    Object.assign(s, o);
    if (o.grid) s.grid = { ...o.grid };
    for (const [t, id] of hdrs) s.headers[t] = id;
    for (const [t, id] of ftrs) s.footers[t] = id;
    return s;
  },
  // 文書を描く入口。本文をセクションごとに分けてページに流し込み、脚注・文末脚注・ヘッダーとフッターを付ける
  async render(host: HTMLElement, opts: { lrpb?: boolean; stale?: () => boolean }) {
    this.tabItems = [];
    this.noteCount = { fn: 0, en: 0 };
    this.endList = [];
    const body = ooxmlAll(this.doc, 'body')[0];
    if (!body) throw new OfficeError('文書の本文が見つかりませんでした。');
    const blocks = blocksOf(body, true);   // 【変更 0.11161】入れ物をほどいた段落と表の並びは rust/kernels/src/docx.rs の blocks_json (0.11131 までは flatten。tests/unit/ref/docx-blocks-ts.ts)
    const sects: WSect[] = [];
    // 【変更 0.11033】段落の w:pPr の w:sectPr は para_items の頭が読む
    for (const b of blocks) if (b.localName === 'p') { const so = paraItems(b)[0][4]; if (so) sects.push(this.sectOf(so)); }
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
      if (b.localName === 'p' && paraItems(b)[0][4]) {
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
  async renderBlocks(el: Element, ctx: WRenderCtx) {
    const blocks = blocksOf(el);
    for (const b of blocks) {
      if (b.localName === 'p') await this.renderPara(b, ctx, ctx.flow);
      // 【追加 0.5381】表の中の表は WORD_NEST_DEPTH 段まで。それより内側は省いて知らせる (0.5361 までは 1,000 段の入れ子で RangeError になり、文書ごと開けなかった)
      else if ((ctx.tblDepth || 0) >= WORD_NEST_DEPTH) { if (!ctx.deepCut) { ctx.deepCut = true; ctx.flow.append(htmlEl('div', 'oc-note', '表の入れ子が深いため、' + WORD_NEST_DEPTH + ' 段より内側の表は省きました。'), true); } }
      else ctx.flow.append(await this.renderTable(b, ctx), true);
    }
  },

  // ---- 段落 ---------------------------------------------------------------------------------
  // 【変更 0.11033】段落スタイルと w:pPr の重ね方は para_items の頭 (0.11032 までは w:pPr の要素を読んでいた。tests/unit/ref/docx-para-ts.ts)
  paraProps(head: ParaHead, ctx: WRenderCtx) {
    const ops = head[2];
    const sid = head[1] || this.defParaStyle;
    const isDef = sid === this.defParaStyle;
    // 表のスタイルは「標準」段落スタイルより強く、他の段落スタイルより弱い (Word と同じ)
    let P = isDef ? { ...this.defP, ...this.styleP(sid), ...ctx.tblP } : { ...this.defP, ...ctx.tblP, ...this.styleP(sid) };
    const dir = applyProps({} as WPPr, ops);
    const numId = dir.numId !== undefined ? dir.numId : P.numId;
    const ilvl = dir.ilvl !== undefined ? dir.ilvl : (P.ilvl || 0);
    let numInfo = null;
    if (numId && numId !== '0') {
      const L = this.lvlOf(numId, ilvl);
      if (L) {
        if (L.lvl.pPr) P = applyProps(P, L.lvl.pPr);   // 【変更 0.10783】段の書式は部品が読んだ重ね方の並び
        numInfo = { numId, ilvl, lvl: L.lvl };
      }
    }
    P = applyProps(P, ops);
    const baseR = isDef ? { ...this.defR, ...this.styleR(sid), ...ctx.tblR } : { ...this.defR, ...ctx.tblR, ...this.styleR(sid) };
    // 【追加 0.13901】段落スタイルと表のスタイルの切り替えの性質は排他的論理和 (17.7.3)
    if (ctx.tblR) toggleInto(baseR, this.defR, this.styleR(sid), ctx.tblR);
    for (const k of ['b', 'i', 'caps', 'smallCaps', 'strike', 'vanish'] as const) if (this.defR[k]) baseR[k] = true;
    return { sid, P, baseR, numInfo };
  },
  charPt() {   // 標準の文字の大きさ pt (1 度だけ求める)
    if (this._charPt === undefined) this._charPt = this.szOf({ ...this.defR, ...this.styleR(this.defParaStyle) });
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
    const head = paraItems(p)[0];
    const { sid, P, baseR, numInfo } = this.paraProps(head, ctx);
    // 【追加 0.18001】段落記号の文字スタイル (17.3.1.29)。番号の字と空の段落の高さに効く
    const mrs = ooxmlAttr(ooxmlPath(p, 'pPr', 'rPr', 'rStyle'), 'val');
    const markR = applyProps(this.runBase(baseR, mrs), head[3]);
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
      get cur() { return this.stack[this.stack.length - 1]; },   // 今足している要素
      push(e: HTMLElement) { this.cur.appendChild(e); this.stack.push(e); this.lastSpan = null; },   // 要素を足し、その中へ入る
      pop() { if (this.stack.length > 1) this.stack.pop(); this.lastSpan = null; },   // 今の要素から出る (いちばん外からは出ない)
      add(node: Node, content = true) { this.cur.appendChild(node); if (content) this.hasContent = true; this.lastSpan = null; }   // 今の要素に足す (content なら中身ありの印を付ける)
    };
    // 【変更 0.13901】column なら段区切り (17.3.3.1 の w:br type="column")。段組みでなければ改ページと同じ。0.17700 までは段区切りが改行になった
    pb.splitPage = async (column?: boolean) => {
      if (!ctx.allowBreaks || !flow.breakPage) { pb.add(htmlEl('br')); return; }
      const col = !!column && ctx.sect.cols > 1;
      if (!pb.hasContent) { if (col) pb.p.style.breakBefore = 'column'; else flow.breakPage(); return; }
      flow.append(pb.p, true);
      if (!col) flow.breakPage();
      const np = pb.p.cloneNode(false) as HTMLElement;
      np.style.textIndent = '0';
      np.style.paddingTop = '0';
      np.style.breakBefore = col ? 'column' : '';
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
        const nr = applyProps({ ...markR, u: null, hl: null, shd: null } as WRPr, nt.lvl.rPr);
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
  // 【変更 0.11032】文字スタイルの名前 (w:rStyle の val) を受ける。0.11031 までは w:rPr の要素を読んでいた
  runBase(R0: WRPr, rs: string | null) {
    if (!rs) return R0;
    const cs = this.styleR(rs);
    const R: WRPr = { ...R0, ...cs };
    toggleInto(R, this.defR, R0, cs);   // 【追加 0.13901】文字スタイルの切り替えの性質 (17.7.3)
    return R;
  },
  // 【変更 0.11031】段落の中の並び (ハイパーリンク・フィールド・しおり・数式と、ins・sdt などの入れ物のほどき、入れ子の深さ WORD_NEST_DEPTH まで) の読みは
  //   rust/kernels/src/office/ooxml/docx.rs の para_items。ここは並びのとおりに描くだけ。0.10962 までの inlineKids・renderInline は tests/unit/ref/docx-inline-ts.ts
  async renderInline(p: Element, pb: WParaBuilder, ctx: WRenderCtx, R0: WRPr) {
    const ops = paraItems(p);
    let els: Element[] | null = null;
    const el = (i: number) => (els ??= descendants(p))[i];   // 段落の中の i 番目の要素 (並びは初めて要るときに作る)
    await this.inlineOps(ops, 1, ops.length, el, pb, ctx, R0);   // 【変更 0.11033】頭 (段落の書式) は飛ばす
  },
  async inlineOps(ops: (ParaHead | ParaItem)[], from: number, to: number, el: (i: number) => Element, pb: WParaBuilder, ctx: WRenderCtx, R0: WRPr) {   // 段落の中身 [from, to) を順に要素にする
    for (let i = from; i < to; i++) {
      const o = ops[i] as ParaItem;
      switch (o[0]) {
        case 'r': await this.renderRun(el(o[1]), pb, ctx, R0); break;
        case 'h': {
          const [, r, anchor, n] = o;
          const rel = r ? ctx.rels.get(r) : null;
          const url = rel?.external ? safeUrl(rel.target) : null;
          if (!url && !anchor) break;   // 中の並びはそのまま続けて描く
          const a = htmlEl('a', 'ofd-a');
          if (url) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; } else { a.href = '#'; a.dataset.anchor = anchor || ''; }
          pb.push(a);
          await this.inlineOps(ops, i + 1, i + 1 + n, el, pb, ctx, R0);
          pb.pop();
          i += n;
          break;
        }
        case 'f': {
          const [, kind, ri, rs, n, instr] = o;
          if ((kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') && ctx.pageNum !== undefined) {
            this.text(pb, this.fieldValue(kind, ctx, instr), readRPr(ri >= 0 ? el(ri) : null, this.runBase(R0, rs)), ctx);
            i += n;
          }
          break;
        }
        case 'b': { const s = htmlEl('span', 'ofd-bm'); s.dataset.bm = o[1]; pb.add(s, false); break; }
        case 'm': {
          // 【変更 0.1120】MathML にして描く (分数・上付き・根号・行列など)。0.1119 までは文字をつないで斜体で並べるだけだった
          const c = el(o[1]);
          const ms = o[2] ? ommlParaMaths(c, this.mathLim) : [ommlToMath(c, false, this.mathLim)];   // 【変更 0.3485】上下の位置の既定
          for (const m of ms) {
            const me = mathDom(m);
            me.classList.add('ofd-math');
            pb.add(me, false);
          }
          break;
        }
      }
    }
  },
  // PAGE・NUMPAGES の値の字。【変更 0.13901】書式の指定 (\* roman など。17.16.4.3) と、節のページ番号の形式 (w:pgNumType の fmt。17.6.12) を当てる
  fieldValue(kind: string, ctx: WRenderCtx, instr?: string) {
    const v = kind === 'PAGE' ? ctx.pageNum : ctx.numPages;
    if (v === undefined) return '';
    const fmt = fieldNumFmt(instr) || (kind === 'PAGE' ? ctx.sect?.pgFmt : undefined);
    return fmt ? fmtListNum(v, fmt) : String(v);
  },
  inHiddenField(ctx: WRenderCtx) {   // 隠すフィールドの中か
    return ((ctx.fld as WFieldStack).hidden || 0) > 0;   // 【変更 0.948】数えておいた数で見る
  },
  // フィールドの結果の始まり。PAGE・NUMPAGES はその場の値を書いて、元の結果は飛ばす
  fieldStart(top: WField, pb: WParaBuilder, ctx: WRenderCtx) {
    // 【変更 0.948】数えておいた数で見る。呼ばれるときの top は 'result' で skip でもない (数に入っていない)
    if (((ctx.fld as WFieldStack).hidden || 0) > 0) return;
    const kind = fieldKind(top.instr);
    if ((kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') && ctx.pageNum !== undefined) {
      this.text(pb, this.fieldValue(kind, ctx, top.instr), top.R, ctx);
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
    // 【変更 0.10831】子の読み (文字・フィールドの印・記号の字など) は rust/kernels/src/office/ooxml/docx.rs の run_items。
    // 【変更 0.11032】書式 (w:rPr・rStyle)・図 (AlternateContent の選び)・脚注の参照・ルビも run_items が読む。要素が要る図だけ子孫の番号で引く
    //   (0.11031 までの renderRun・ruby・noteRef は tests/unit/ref/docx-run2-ts.ts)
    const items = runItems(r);
    const [, ops, rs] = items[0] as RunHead;
    const R = applyProps(this.runBase(R0, rs), ops);
    const fld = ctx.fld;
    let els: Element[] | null = null;
    const el = (i: number) => (els ??= descendants(r))[i];   // 文字の続きの中の i 番目の要素
    for (let ii = 1; ii < items.length; ii++) {
      const it = items[ii] as RunItem;
      const n = it[0];
      if (n === 'f') {
        const t = it[1];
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
      if (n === 'i') {
        const top = fld[fld.length - 1];
        if (top && top.phase === 'instr') top.instr += it[1];
        continue;
      }
      if (fld.length && this.inHiddenField(ctx)) continue;
      if (R.vanish && n !== 'lrpb') continue;
      switch (n) {
        case 't': case 'x': this.text(pb, it[1], R, ctx); break;
        case 'tab': this.tab(pb, R, ctx); break;
        case 'br': if (it[1] && pb.splitPage) await pb.splitPage(it[1] === 'column'); else pb.add(htmlEl('br')); break;
        case 'cr': pb.add(htmlEl('br')); break;
        case 'lrpb': if (ctx.lrpb && pb.splitPage) await pb.splitPage(); break;
        case 'd': await this.drawing(el(it[1]), pb, ctx); break;
        case 'v': await this.vml(el(it[1]), pb, ctx); break;
        case 'n': this.noteRef(it[2], pb, ctx, R, it[1]); break;
        case 'ruby': this.ruby(it, pb, ctx, R0); break;
        case 'nr':
          if (ctx.noteNum) this.text(pb, String(ctx.noteNum), { ...R, va: 'superscript' }, ctx);
          break;
        case 'pg': if (ctx.pageNum !== undefined) this.text(pb, this.fieldValue('PAGE', ctx), R, ctx); break;
        case 'sep': pb.add(htmlEl('span', 'ofd-fnsep'), false); break;
      }
    }
  },
  // 文字を段落に足す。縦中横・割注・均等割り付けは textEa に回し、ほかは書式の CSS を付けた span にする
  text(pb: WParaBuilder, s: string, R: WRPr, ctx: WRenderCtx) {
    if (!s) return;
    // 【追加 0.3485】hint="eastAsia" の文字 (英数字を含まないもの) は東アジアの書体を先にする (記号・かっこが和文の書体になる。I6)
    if (R.hintEa && (R.fE || R.fET) && !/[A-Za-z0-9]/.test(s)) R = { ...R, fA: R.fE, fAT: R.fET, fH: R.fE, fHT: R.fET, hintEa: false };
    if (R.eaCombine != null || R.eaVert || R.fitW) { this.textEa(pb, s, R, ctx); return; }
    const css = this.cssOf(R, pb.P, ctx);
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
  /* 【追加 0.3485】東アジアの組み方の文字 (OOXML を OSS と比べた結果_20261212 の I6。0.3484 までは普通の文字として並べた)。
   *  割注 (eastAsianLayout の combine): 文字を 2 行に分けて 1 行の高さに入れ、かっこで囲む。
   *  縦中横 (vert): 縦書きの中で横に並べる (text-combine-upright。横書きの段落では変えない)。
   *  文字の幅を合わせる (fitText): 同じ組 (id) の文字を指定の幅の箱に入れ、両端にそろえる */
  textEa(pb: WParaBuilder, s: string, R: WRPr, ctx: WRenderCtx) {
    const sp = htmlEl('span');
    sp.style.cssText = this.cssOf(R, pb.P, ctx);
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
      t.style.cssText = this.cssOf(R, pb.P, ctx);
      pb.add(t);
      this.tabItems.push({ span: t, P: pb.P });
    } else this.text(pb, '\t', R, ctx);
  },
  // ルビ (w:ruby) を ruby 要素にする。ルビの字の大きさは rt の書式から
  // 【変更 0.11032】読みは run_items (親字の最初のランの書式と文字スタイル・親字・ルビの字)
  ruby(it: RunRuby, pb: WParaBuilder, ctx: WRenderCtx, R0: WRPr) {
    const [, ops, rs, baseText, rtText] = it;
    const R = applyProps(this.runBase(R0, rs), ops);
    const rb = htmlEl('ruby');
    rb.style.cssText = this.runCss(R, pb.P, ctx);
    rb.appendChild(document.createTextNode(baseText));
    rb.appendChild(htmlEl('rt', null, rtText));
    pb.add(rb);
  },
  // 脚注・文末脚注の印 (上付きの番号) を足し、後で本文を出す一覧に入れる
  // 【変更 0.11032】id は run_items が読んだ w:id
  noteRef(id: string | null, pb: WParaBuilder, ctx: WRenderCtx, R: WRPr, kind: 'fn' | 'en') {
    // 【変更 0.13901】番号の形式と始まりは節の指定、無ければ settings.xml の指定 (17.11)。どちらも無ければ脚注は算用数字、文末脚注は小文字のローマ数字 (Word と同じ)
    const st = (kind === 'fn' ? ctx.sect?.fnStart ?? this.notePr?.fnStart : ctx.sect?.enStart ?? this.notePr?.enStart) ?? 1;
    const fmt = (kind === 'fn' ? ctx.sect?.fnFmt ?? this.notePr?.fnFmt : ctx.sect?.enFmt ?? this.notePr?.enFmt) ?? (kind === 'fn' ? 'decimal' : 'lowerRoman');
    const n = fmtListNum(++this.noteCount[kind] + st - 1, fmt);
    const s = htmlEl('sup', 'ofd-noteref', n);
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
        pageEl: () => pageEl, noteNum: it.n, prev: null };
      await this.renderBlocks(el, ctx);
    }
    pageEl.appendChild(box);
  },

  // ---- ヘッダー・フッター ------------------------------------------------------------------------
  async partDoc(rId: string | null) {
    const rel = rId ? this.rels.get(rId) : null;
    if (!rel || rel.external) return null;
    if (this.partCache.has(rel.target)) return this.partCache.get(rel.target);
    const doc = await this.xml(rel.target);   // 【変更 0.10781】書式の要素を部品にまとめて読ませる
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
        await this.renderBlocks(part.doc.documentElement, ctx);
        pg.el.appendChild(box);
      }
    }
  },

  // ---- 表 -----------------------------------------------------------------------------------
  async renderTable(tbl: Element, ctx: WRenderCtx) {
    // 【変更 0.10784】表・行・セルの設定の読みは rust/kernels/src/office/ooxml/docx.rs (tblpr_json・trpr_json・tcpr_json)。ここは前と同じ順に重ねるだけ
    // 【変更 0.11035】行・セルの並び (sdt・customXml の中をほどく)・列の幅・設定は rust/kernels/src/docx.rs の tbl_json (0.11034 までは tests/unit/ref/docx-tbl-ts.ts)
    const tr0 = readTbl(tbl);
    let tels: Element[] | null = null;
    const tel = (i: number) => (tels ??= descendants(tbl))[i];   // 表の中の i 番目の要素
    const tblP = tr0.t;
    const sid = tblP?.sid || this.defTableStyle;
    const T = this.styleT(sid) || { tblPr: [] as TblProps[], tcPr: [] as TcProps[], pPr: {}, rPr: {}, cond: new Map() };
    // 【変更 0.3485】rowBand・colBand: 縞模様の行・列の数 (tblStyleRowBandSize・tblStyleColBandSize)
    const tp: TblState = { borders: {}, mar: { top: 0, bottom: 0, left: 108, right: 108 }, jc: null, ind: 0, w: null, layout: null, rowBand: 1, colBand: 1 };
    for (const P of T.tblPr) tblPrInto(tp, P);
    tblPrInto(tp, tblP);
    // 表の見た目の選び (w:tblLook)
    const look = tblLookOf(tblP);
    const grid = tr0.g;
    // 【変更 0.11101】削除した行を除く・各セルの開始列・縦の結合 (rs・hidden)・列の数は rust/kernels/src/docx.rs の tbl_json (0.11043 までは tests/unit/ref/docx-tbl2-ts.ts)
    const rows = tr0.r.map(rd => ({
      tr: tel(rd.k), trPr: rd.p, before: rd.b, after: rd.a, end: rd.e,
      cells: rd.c.map(([ti, tcPr, g, span, rs, hidden]) => ({ tc: tel(ti), tcPr, g, span, rs, hidden: hidden === 1 })),
    }));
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
    const gEnd = tr0.ge;
    // 【変更 0.11131】セルごとの条件付き書式の当たりは rust/kernels/src/docx.rs の docx_tbl_conds (0.11101 までは tests/unit/ref/docx-conds-ts.ts)
    const shown: number[] = [];
    rows.forEach((r, i) => { for (const c of r.cells) if (!c.hidden) shown.push(i, c.g, c.span, c.rs); });
    const marks = tblConds(new Float64Array(shown), look, tp.rowBand, tp.colBand, gEnd, nRows);
    let ci = 0;
    for (let ri = 0; ri < nRows; ri++) {
      const row = rows[ri];
      const tr = htmlEl('tr');
      const th = row.trPr?.h;
      if (th) {
        const v = th[0];
        if (v) tr.style.height = twPx(v) + 'px';
        if (th[1]) tr.classList.add('ofd-exact');
      }
      if (row.before) { const td = htmlEl('td', 'ofd-gap'); td.colSpan = row.before; tr.appendChild(td); }
      for (const cell of row.cells) {
        if (cell.hidden) continue;
        const td = htmlEl('td');
        if (cell.span > 1) td.colSpan = cell.span;
        if (cell.rs > 1) td.rowSpan = cell.rs;
        // 条件付きの書式 (見出し行・縞模様・先頭列…)
        const mk = marks[ci++];
        const conds = ['wholeTable'];
        for (let b = 0; b < 12; b++) if (mk & (1 << b)) conds.push(TBL_COND_NAMES[b]);
        let cP = { ...T.pPr }, cR = { ...T.rPr };
        const tcPrs = T.tcPr.slice();
        const cb = { ...tp.borders };
        for (const k of conds) {
          const cd = T.cond.get(k);
          if (!cd) continue;
          cP = Object.assign(cP, cd.pPr);
          cR = Object.assign(cR, cd.rPr);
          tcPrs.push(...cd.tcPr);
          for (const tpr of cd.tblPr) for (const [k, b] of tpr.bdr) cb[k] = { ...b };
        }
        if (cell.tcPr) tcPrs.push(cell.tcPr);
        // セルの設定 (塗り・罫線・余白・縦位置・文字の向き)
        const cs: TcState = { tb: {}, shd: null, va: null, dirV: null, mar: { ...tp.mar } };
        for (const e of tcPrs) tcPrInto(cs, e);
        const { tb, shd, va, dirV, mar } = cs;
        const edge = (name: string, outer: string, inner: string, isOuter: boolean) => {   // セルの辺の罫線。自分の指定が無ければ表の外枠か内側の線
          const b = tb[name] || (isOuter ? cb[outer] : cb[inner]);
          return b ? wBorderCss(b) : 'none';
        };
        td.style.borderTop = edge('top', 'top', 'insideH', !!(mk & 4096));
        td.style.borderBottom = edge('bottom', 'bottom', 'insideH', !!(mk & 8192));
        td.style.borderLeft = edge('left', 'left', 'insideV', !!(mk & 16384));
        td.style.borderRight = edge('right', 'right', 'insideV', !!(mk & 32768));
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
        const sub = { ...ctx, tblP: cP, tblR: cR, allowBreaks: false, inTable: true, flow: simpleFlow(host), prev: null, tblDepth: (ctx.tblDepth || 0) + 1 };
        await this.renderBlocks(cell.tc, sub);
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
      renderTxbx: (host: HTMLElement, content: Element | null, dgDepth?: number) => this.renderTxbx(host, content, dgDepth === undefined ? ctx : { ...ctx, dgDepth }) };
  },
  // テキストボックスの中身を描く。フィールドの山と流し込み先は本文と分ける
  async renderTxbx(host: HTMLElement, content: Element | null, ctx: WRenderCtx) {
    if (!content) return;
    // 【修正 0.439】フィールドの山 (fld) は本文と分ける。テキストボックスは本文と並んで描くので、共有すると
    // 中の PAGE などのフィールドの途中で、本文側が「隠れたフィールドの中」と見て後ろの字を飛ばした。
    const sub = { ...ctx, allowBreaks: false, inShape: true, flow: simpleFlow(host), prev: null, tblP: null, tblR: null, fld: [] };
    await this.renderBlocks(content, sub);
  },
  // 図 (w:drawing) を描く。行の中 (inline) か浮かせた図 (anchor) かで置き方を変え、画像・図形・グラフ・テキストボックスを出す
  async drawing(dr: Element, pb: WParaBuilder, ctx: WRenderCtx) {
    // 【変更 0.11034】どの要素か (inline・anchor・図の中身・関係 Id) の読みも rust/kernels/src/docx.rs の drawing_json。0.11033 までは tests/unit/ref/docx-drawing-ts.ts
    const dp = readDrawing(dr);
    const ap = dp.a;
    if (!ap || dp.n < 0) return;
    const w = ap.w, hh = ap.h;
    const dctx = this.dctx(ctx);
    let shape: HTMLElement | null;
    if (dp.c === 'chart') {
      shape = htmlEl('div', 'oc-shape oc-frame');
      shape.appendChild(await Dml.chartBox(dp.r, dctx, { w, h: hh }));   // 【変更 0.961】大きさを渡して描く
    } else if (dp.c === 'dgm') {
      shape = htmlEl('div', 'oc-shape oc-frame');
      shape.appendChild(await Dml.diagramBox(dp.m, dctx));
    } else shape = await Dml.render(descendants(dr)[dp.n], { x: 0, y: 0, w, h: hh }, dctx);
    if (!shape) return;
    shape.style.left = '0';
    shape.style.top = '0';
    shape.style.width = w + 'px';
    shape.style.height = hh + 'px';
    if (dp.i) {
      const box = htmlEl('span', 'ofd-inl');
      box.style.width = w + 'px';
      box.style.height = hh + 'px';
      box.appendChild(shape);
      pb.add(box);
      return;
    }
    const f = ap.f!;
    const spec: WFloatSpec = { ...f, dist: { ...f.dist } };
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
  // 【変更 0.10881】VML の図形の読み (style・長さ・色・グループの縮み・浮動の置き方) は rust/kernels/src/office/ooxml/docx.rs の vml_json。ここは読んだ節から
  //   要素を作って置くだけ (大きさは前と同じく、要素の style に入れた幅・高さを読み戻して使う)。0.10832 までの読みは tests/unit/ref/docx-vml-ts.ts
  async vml(c: Element, pb: WParaBuilder, ctx: WRenderCtx) {
    const kids = ooxmlChildren(c);
    for (const top of readVml(c)) {
      const el = await this.vmlShape(kids[top.k], top.n, ctx);
      const w = parseFloat(el.style.width) || 0, hh = parseFloat(el.style.height) || 0;
      if (top.f) {
        const spec: WFloatSpec = { ...top.f, dist: { ...top.f.dist } };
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
  // VML の図形 (線・四角・円・角丸・折れ線・画像・テキストボックス) を節の並びから作る (グループは子を中に置く)
  async vmlShape(s0: Element, nodes: VmlNode[], ctx: WRenderCtx): Promise<HTMLElement> {
    const els: HTMLElement[] = [], srcs: Element[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const s = n.p < 0 ? s0 : ooxmlChildren(srcs[n.p])[n.k];
      srcs.push(s);
      const el = htmlEl('div', 'oc-shape ofd-vml');
      els.push(el);
      if (n.line) {
        const [x1, y1, x2, y2, stroke, sw] = n.line;
        const svg = svgEl('svg', { class: 'oc-geo', width: n.w, height: n.h, viewBox: `0 0 ${n.w} ${n.h}` });
        svg.appendChild(svgEl('line', { x1, y1, x2, y2, stroke, 'stroke-width': sw }));
        el.appendChild(svg);
      }
      el.style.width = n.w + 'px';
      el.style.height = n.h + 'px';
      if (n.rot !== undefined) el.style.transform = 'rotate(' + n.rot + 'deg)';
      if (n.p >= 0) {
        el.style.left = n.pos![0] + 'px';
        el.style.top = n.pos![1] + 'px';
        els[n.p].appendChild(el);
      }
      if (n.grp) continue;
      if (n.img !== undefined) {
        const rel = n.img ? ctx.rels.get(n.img) : null;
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
        continue;
      }
      if (n.g) {
        const svg = svgEl('svg', { class: 'oc-geo', width: n.w, height: n.h, viewBox: `0 0 ${n.w} ${n.h}` });
        const g = n.g[0] === 'ellipse' ? svgEl('ellipse', { cx: n.g[1], cy: n.g[2], rx: n.g[3], ry: n.g[4] })
          : svgEl('rect', { x: n.g[1], y: n.g[2], width: n.g[3], height: n.g[4], rx: n.g[5] });
        g.setAttribute('fill', n.fc || 'none');
        if (n.op !== undefined) g.setAttribute('fill-opacity', String(n.op));
        g.setAttribute('stroke', n.sc || 'none');
        g.setAttribute('stroke-width', String(n.sw));
        svg.appendChild(g);
        el.appendChild(svg);
      }
      const tbx = n.tbx ? ooxmlChild(s, 'textbox') : null;
      const content = tbx ? ooxmlAll(tbx, 'txbxContent')[0] : null;
      if (content) {
        const t = htmlEl('div', 'oc-tx');
        const [pt, pr, pB, pl, vert] = n.tbx!;
        t.style.padding = pt + 'px ' + pr + 'px ' + pB + 'px ' + pl + 'px';
        if (vert) t.style.writingMode = 'vertical-rl';
        await this.renderTxbx(t, content, ctx);   // 【変更 0.1152】中身を描き終えるまで待つ (dml の renderShape と同じ)
        el.appendChild(t);
      }
    }
    return els[0];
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
        const segW = lineSpan(rects);
        return { x: tr.left - pr.left, segW, pw: pr.width };
      });
      work.forEach(([, a, t], i) => {
        const { x, segW, pw } = reads[i];
        const indL = ptToPx((a.P.indL || 0) / TWIPS_PER_PT);
        if (!a.stops) a.stops = [...(a.P.tabs || new Map()).values()].filter(s => s.val !== 'clear' && s.val !== 'bar').map(s => ({ pos: twPx(s.pos) - indL, val: s.val, leader: s.leader })).sort((u, v) => u.pos - v.pos);
        const st = a.stops.find(s => s.pos > x + 1);
        let target, kind: string | null = 'left', leader = null;
        if (st) { target = st.pos; kind = st.val; leader = st.leader; }
        else { const base = -indL; target = base + (Math.floor((x - base) / defPx) + 1) * defPx; }
        let w = target - x;
        if (kind === 'right' || kind === 'end' || kind === 'decimal') w -= segW;
        else if (kind === 'center') w -= segW / 2;
        // 【追加 0.14171】右端の位置のタブで、丸めや右の字下げより外の位置のために、後ろの字だけが次の行へ折り返さないように、行の幅に収める
        if (kind !== 'left' && segW > 0 && pw > 0) w = Math.min(w, pw - x - segW - 0.5);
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
declare module '../ooxml/docx' {
  interface DocxDoc extends DocxFlowMethods {   // 描く間に覚えておく値
    tabItems: { span: HTMLElement; P: WPPr }[];
    noteCount: { fn: number; en: number };
    endList: WNoteRef[];
    sects: WSect[];
    _charPt: number | undefined;
  }
}
