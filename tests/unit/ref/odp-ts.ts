// 【凍結 0.9913】0.9912 の src/office-core/odp.ts (読みは rust/kernels/src/odp.rs に移した)。wasm-kernels-9913 の突き合わせに使う。直さない
// =================================================================================================
// 【追加 0.824】OpenDocument のプレゼンテーション (.odp・.otp・.fodp) を読んで描く
//
// スライド (draw:page) ごとに、用紙の大きさ (マスターページのページのレイアウト) の枠を作り、図形を絶対座標で
// 重ねる。文書の表示 (OfficeView の Word の形: ページ・拡大縮小・縮小画像・印刷) にそのまま乗る。
// 同梱のライブラリは増やさない。書式の読み (スタイルの継承・文字の書式・段落・箇条書き) は odt と分け合う。
// 描くもの: 文字の枠 (draw:frame の draw:text-box)、画像 (draw:image)、表 (table:table。文字と罫線)、
//   図形 (draw:rect・draw:ellipse・draw:circle・draw:line・draw:connector・draw:polyline・draw:polygon・draw:path・
//   draw:custom-shape。形は四角・角丸・楕円・三角・ひし形・線を描き分け、知らない形は四角にする)、グループ (draw:g)、
//   回転 (draw:transform)、塗り (単色・グラデーション [線形] ・塗らない)、線 (実線・破線・無し)、図形の中の文字、
//   スライドの背景 (マスターページと各スライド)、マスターページの飾り (プレースホルダーでない図形)。
// 出さないもの: ノート、アニメーション、グラフ・OLE (代わりの枠)、影、図形の矢印の先、複雑な式で決まる形の正確な輪郭。
// 参考にしたもの (コードは写していない): Spuds0588/OpenDocument-Engine-Suite の odp-engine (MIT)。
// =================================================================================================
import { ODP_SHAPES, ODT_DEPTH } from '../../../src/common/limits';
import { ignored } from '../../../src/common/ignore';
import { base64ToBytes } from '../../../src/common/wasm/base64';   // 【追加 0.1821】
import { OfficeError, fontStack, hex6, imagePlaceholder, makeMedia, mediaFromBytes, ooxmlNum, parseXml, svgEl } from '../../../src/office-core/common/prelude';
import { htmlEl } from '../../../src/common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { odfKindOfMime, odfUnsupported, readOdfMeta } from '../../../src/office-core/odf/ods';
import { odfLocalName, odfAttr, odfLenPx, odfChild, odfChildren, odfPath } from '../../../src/office-core/odf/xml';   // 【変更 0.1012】0.1011 までは ods が中継して出していた
import { addProps, applyText, baseOdtRun, collectOdtStyles, listLevel, newProps, odfNumber, papOf } from './odt-ts';
import { embeddedImage } from '../../../src/office-core/odf/math';   // 【変更 0.855】グラフと数式
import type { OfficeMedia, OfficeMediaRef, OfficeUrls, OfficeZip } from '../../../src/office-core/common/prelude';
import type { DocProps } from '../../../src/office-core/common/cfb';
import type { DocChp } from '../../../src/office-core/word/model';
import type { ListLevel, OdtProps, OdtStyles } from './odt-ts';
import { yieldToMain } from '../../../src/common/yield-main';   // 【追加 0.3756】K9

// ---- 模型 ---------------------------------------------------------------------------------------
type Fill = { kind: 'none' } | { kind: 'solid'; color: string } | { kind: 'gradient'; from: string; to: string; angle: number } | { kind: 'image'; href: string };
interface Stroke { color: string; width: number; dash: boolean; }
/** 段落 1 つ (文字の区切り・揃え・字下げ・前の間隔) */
interface OdpRun { text: string; R: DocChp; }
interface OdpPara { runs: OdpRun[]; jc: number; indL: number; indF: number; spB: number; spA: number; line: number | null; }
interface OdpShape {
  kind: 'box' | 'ellipse' | 'roundrect' | 'triangle' | 'diamond' | 'line' | 'poly' | 'path' | 'image' | 'table' | 'object' | 'group';
  x: number; y: number; w: number; h: number; rot: number;   // px と 度 (時計回り)
  fill: Fill; stroke: Stroke | null;
  paras: OdpPara[]; vAlign: string; pad: [number, number, number, number];
  pts?: string; d?: string; vb?: string; closed?: boolean; line?: [number, number, number, number];
  img?: OfficeMediaRef | null; rows?: OdpCell[][]; cols?: number[]; children?: OdpShape[];
}
/** 表のセル 1 つ。【追加 0.874】cs・rs は結合の列の数・行の数 (結合でなければ 1) */
interface OdpCell { paras: OdpPara[]; cs: number; rs: number; }
interface OdpSlide { name: string; bg: Fill; shapes: OdpShape[]; }
export interface OdpModel { w: number; h: number; slides: OdpSlide[]; stats: Record<string, number>; info: DocProps; cut?: boolean; }   // 【追加 0.874】cut: 図形の数の上限で打ち切った

// ---- 読む ---------------------------------------------------------------------------------------
/**
 * 【修正 0.874】グラデーションの角度 (draw:angle) を度にする (0.848 のレビュー D2)。
 * ODF 1.2 までは単位のない 1/10 度 ("900" = 90 度。LibreOffice 6 以前・OpenOffice の書き方)、1.3 からは "90deg"・"100grad"・"1.57rad" と、
 * 単位のない度。0.873 までは "deg" を外すだけで、古い書き方の "900" を 900 度にして向きを 90 度ずらした。
 * legacy は、その書類の office:version が 1.2 以下 (または無い) のとき。LibreOffice 24.2 の読み方と同じ
 */
export function odfGradientAngle(raw: string | null | undefined, legacy: boolean): number {
  const m = /^\s*(-?[\d.]+(?:[eE][+-]?\d+)?)\s*(deg|grad|rad)?\s*$/.exec(raw || '');
  if (!m) return 0;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return 0;
  if (m[2] === 'deg') return v;
  if (m[2] === 'grad') return v * 0.9;
  if (m[2] === 'rad') return v * 180 / Math.PI;
  return legacy ? v / 10 : v;
}
const legacyAngle = (el: Element) => {
  const root = el.ownerDocument ? el.ownerDocument.documentElement : null;
  const v = parseFloat(odfAttr(root, 'version') || '');
  return !(v >= 1.3);
};
interface OdpSrc { content: Document; styles: Document | null; media: OfficeMedia | null; urls: OfficeUrls; z?: OfficeZip | null; }   // 【変更 0.854】z: 埋め込みのグラフを読む器
// ODF の長さ (cm・mm・in・pt など) を画素に。読めなければ 0
const px = (s: string | null | undefined) => odfLenPx(s) || 0;
// OpenDocument のプレゼンテーション (odp) を読む: スタイルとマスターを集め、ページごとに図形・文字・表・画像を読む
export async function readOdp(src: OdpSrc): Promise<Omit<OdpModel, 'info'>> {
  const st: OdtStyles = { byFamily: new Map(), defaults: new Map(), lists: new Map(), layouts: new Map(), masters: new Map(), fonts: new Map(), firstMaster: null };
  const sroot = src.styles ? src.styles.documentElement : null, croot = src.content.documentElement;
  if (sroot && sroot !== croot) collectOdtStyles(st, sroot);
  collectOdtStyles(st, croot);
  // グラデーションと、スタイルの中に入った箇条書きのスタイル (プレゼンテーションのスタイルが持つ)
  const gradients = new Map<string, Element>();
  for (const root of [sroot, croot]) {
    if (!root) continue;
    for (const sec of odfChildren(root)) {
      if (odfLocalName(sec) !== 'styles' && odfLocalName(sec) !== 'automatic-styles') continue;
      for (const s of odfChildren(sec)) {
        if (odfLocalName(s) === 'gradient' && odfAttr(s, 'name')) gradients.set(odfAttr(s, 'name') || '', s);
        if (odfLocalName(s) === 'style') for (const ls of odfChildren(s, 'list-style')) { const n = odfAttr(ls, 'name'); if (n && !st.lists.has(n)) st.lists.set(n, ls); }
      }
    }
  }
  // 【追加 0.824】図形描画 (odg) も、同じ draw:page の並び (office:drawing の下) なので同じ描き方で出す
  // 画像文書 (odi) は office:image の下に枠 (draw:frame) が直に並ぶので、それを 1 ページとして出す
  const pres = odfPath(croot, 'body', 'presentation') || odfPath(croot, 'body', 'drawing');
  const imageBody = pres ? null : odfPath(croot, 'body', 'image');
  if (!pres && !imageBody) throw new OfficeError('OpenDocument のプレゼンテーション・図形描画として読めませんでした (ページがありません)。');
  const pages = imageBody ? [imageBody] : odfChildren(pres, 'page');
  // スライドの大きさ: 最初のスライドのマスターページのページのレイアウト
  const masterOf = (name: string | null) => st.masters.get(name || '') || (st.firstMaster ? st.masters.get(st.firstMaster) : undefined);
  const m0 = masterOf(pages[0] ? odfAttr(pages[0], 'master-page-name') : null);
  const lay = m0 ? st.layouts.get(odfAttr(m0, 'page-layout-name') || '') : undefined;
  const pp = odfChild(lay, 'page-layout-properties');
  let W = px(odfAttr(pp, 'page-width')) || 960, H = px(odfAttr(pp, 'page-height')) || 720;
  if (imageBody && !pp) {
    // 用紙の無い画像文書は、枠の右端・下端までの大きさにする
    let r = 0, b = 0;
    for (const f of odfChildren(imageBody)) { r = Math.max(r, px(odfAttr(f, 'x')) + px(odfAttr(f, 'width'))); b = Math.max(b, px(odfAttr(f, 'y')) + px(odfAttr(f, 'height'))); }
    if (r > 0 && b > 0) { W = r; H = b; }
  }
  let shapeCount = 0, images = 0;
  let cut = false;   // 【追加 0.874】図形の数の上限 (ODP_SHAPES) で打ち切った (0.848 のレビュー D3)
  // 書式の重ね合わせ (graphic の既定 → graphic・presentation のスタイル)
  const merge = (a: OdtProps, b: OdtProps) => { for (const k of Object.keys(a) as (keyof OdtProps)[]) Object.assign(a[k], b[k]); return a; };
  const gCache = new Map<string, OdtProps>();
  const graphicProps = (el: Element): OdtProps => {
    const g = styleAttr(el, 'drawing'), p = styleAttr(el, 'presentation');
    const key = (g || '') + '|' + (p || '');
    const hit = gCache.get(key);
    if (hit) return hit;
    const out = newProps();
    const def = st.defaults.get('graphic');
    if (def) addProps(out, def);
    if (p) merge(out, chainProps('presentation', p));
    if (g) merge(out, chainProps('graphic', g));
    gCache.set(key, out);
    return out;
  };
  // draw:style-name と presentation:style-name は局所名が同じなので、名前空間 (無ければ接頭辞) で見分ける
  function styleAttr(el: Element, ns: 'drawing' | 'presentation'): string | null {
    for (let i = 0; i < el.attributes.length; i++) {
      const a = el.attributes[i];
      const n = a.name;
      if (!/(^|:)style-name$/.test(n) || /text-style-name$/.test(n)) continue;
      const uri = a.namespaceURI || '';
      if (uri ? uri.includes(':' + ns + ':') : n.startsWith(ns === 'drawing' ? 'draw:' : 'presentation:')) return a.value;
    }
    return null;
  }
  // スタイルの継承 (parent-style-name) をたどり、元から順に書式を重ねる
  function chainProps(family: string, name: string): OdtProps {
    const out = newProps();
    const fam = st.byFamily.get(family);
    const chain: Element[] = [];
    const seen = new Set<string>();
    let cur: string | null = name;
    while (cur && fam && !seen.has(cur) && chain.length < 16) { seen.add(cur); const s = fam.get(cur); if (!s) break; chain.unshift(s); cur = odfAttr(s, 'parent-style-name'); }
    for (const s of chain) { addProps(out, s); const ls = odfChild(s, 'list-style'); if (ls && odfAttr(ls, 'name')) out.style['list-style-name'] = odfAttr(ls, 'name') || ''; const lsn = odfAttr(s, 'list-style-name'); if (lsn) out.style['list-style-name'] = lsn; }
    return out;
  }
  const fillOf = (g: Record<string, string>): Fill => {
    const f = g['fill'];
    if (f === 'none') return { kind: 'none' };
    if (f === 'gradient') {
      const gr = gradients.get(g['fill-gradient-name'] || '');
      if (gr) return { kind: 'gradient', from: hex6(odfAttr(gr, 'start-color')) || '#FFFFFF', to: hex6(odfAttr(gr, 'end-color')) || '#000000', angle: odfGradientAngle(odfAttr(gr, 'angle'), legacyAngle(gr)) };
    }
    if (f === 'bitmap') return { kind: 'solid', color: hex6(g['fill-color']) || '#DDDDDD' };   // 模様の画像は描かず、色で
    if (f === 'solid' || f === 'gradient') return { kind: 'solid', color: hex6(g['fill-color']) || '#729FCF' };
    return { kind: 'none' };
  };
  const strokeOf = (g: Record<string, string>): Stroke | null => {
    const s = g['stroke'];
    if (!s || s === 'none') return null;
    return { color: hex6(g['stroke-color']) || '#000000', width: Math.max(0.75, px(g['stroke-width'])), dash: s === 'dash' };
  };
  // 文字 (段落) を読む。base は枠の書式 (graphic の文字の書式)
  const textCache = new Map<string, Record<string, string>>();
  const textStyle = (name: string) => {
    const hit = textCache.get(name);
    if (hit) return hit;
    const fam = st.byFamily.get('text');
    const t: Record<string, string> = {};
    const s = fam ? fam.get(name) : undefined;
    if (s) addProps({ ...newProps(), text: t }, s);
    textCache.set(name, t);
    return t;
  };
  // 段落スタイルの名前から、親をたどった書式 (名前が無ければ空の書式)
  const paraStyle = (name: string | null): OdtProps => name ? chainProps('paragraph', name) : newProps();
  // 文字の箱 (draw:text-box など) の中の段落・箇条書きを読む。gp は図形の書式、textStyleName は図形の文字のスタイル
  const readParas = (box: Element, gp: OdtProps, textStyleName: string | null): OdpPara[] => {
    const out: OdpPara[] = [];
    const base = baseOdtRun();
    applyText(st, base, gp.text);
    const frameP = paraStyle(textStyleName);
    applyText(st, base, frameP.text);
    const counters = new Map<string, number[]>();
    // 段落 1 つを読む (lv・label は箇条書きの段と印)
    const para = (p: Element, lv: ListLevel | null, label: string | null) => {
      const ps = paraStyle(odfAttr(p, 'style-name'));
      const R0: DocChp = { ...base };
      applyText(st, R0, ps.text);
      const P = papOf({ ...gp.para, ...frameP.para, ...ps.para });
      const runs: OdpRun[] = [];
      if (label) runs.push({ text: label + ' ', R: R0 });
      const walk = (e: Element, R: DocChp, depth: number) => {
        if (depth > ODT_DEPTH) return;
        for (let n = e.firstChild; n; n = n.nextSibling) {
          if (n.nodeType === 3) { const t = (n.nodeValue || '').replace(/[ \t\r\n]+/g, ' '); if (t) runs.push({ text: t, R }); continue; }
          if (n.nodeType !== 1) continue;
          const c = n as Element, k = odfLocalName(c);
          if (k === 's') runs.push({ text: ' '.repeat(Math.min(1000, ooxmlNum(odfAttr(c, 'c'), 1))), R });
          else if (k === 'tab') runs.push({ text: '\t', R });
          else if (k === 'line-break') runs.push({ text: '\n', R });
          else if (k === 'span') { const sn = odfAttr(c, 'style-name'); const R2 = sn ? { ...R } : R; if (sn) applyText(st, R2, textStyle(sn)); walk(c, R2, depth + 1); }
          else if (k === 'annotation' || k === 'bookmark' || k === 'note') continue;
          else walk(c, R, depth + 1);
        }
      };
      walk(p, R0, 0);
      const tw = (t: number | undefined) => (t || 0) / 15;   // twip → px
      out.push({ runs: runs.filter(r => !r.R.vanish), jc: P.jc || 0, indL: lv && lv.indL !== null ? tw(lv.indL) : tw(P.indL), indF: lv && lv.indF !== null ? tw(lv.indF) : tw(P.indF),
        spB: tw(P.spB), spA: tw(P.spA), line: P.line && P.mult ? P.line / 240 : null });
    };
    // 段落・見出し・箇条書き (text:list) を読み、箇条書きは段を 1 つ深くして中へ進む
    const block = (el: Element, list: { style: string | null; level: number } | null, depth: number) => {
      if (depth > ODT_DEPTH) return;
      const k = odfLocalName(el);
      if (k === 'p' || k === 'h') {
        let lv: ListLevel | null = null, label: string | null = null;
        if (list) {
          lv = listLevel(st, list.style, list.level);
          if (lv && lv.kind === 'bullet') label = lv.bullet;
          else if (lv && lv.kind === 'number') {
            const key = list.style || '';
            const c = counters.get(key) || [];
            c[list.level - 1] = (c[list.level - 1] || (lv.start - 1)) + 1;
            c.length = list.level;
            counters.set(key, c);
            label = lv.prefix + odfNumber(c[list.level - 1], lv.fmt) + lv.suffix;
          }
        }
        para(el, lv, label);
        return;
      }
      if (k === 'list') {
        const style = odfAttr(el, 'style-name') || (list ? list.style : null) || gp.style['list-style-name'] || null;
        const level = list ? list.level + 1 : 1;
        for (const item of odfChildren(el)) {
          if (odfLocalName(item) !== 'list-item' && odfLocalName(item) !== 'list-header') continue;
          let first = true;
          for (const c of odfChildren(item)) {
            if (odfLocalName(c) === 'list') block(c, { style, level }, depth + 1);
            else { block(c, first && odfLocalName(item) === 'list-item' ? { style, level } : null, depth + 1); first = false; }
          }
        }
      }
    };
    for (const c of odfChildren(box)) block(c, null, 0);
    return out;
  };
  // 位置と回転 (draw:transform="rotate (a) translate (x y)" のときは svg:x・svg:y が無い)
  const placeOf = (el: Element) => {
    let x = px(odfAttr(el, 'x')), y = px(odfAttr(el, 'y')), rot = 0;
    const tf = odfAttr(el, 'transform');
    if (tf) {
      const r = /rotate\s*\(\s*(-?[\d.eE+-]+)\s*\)/.exec(tf);
      const t = /translate\s*\(\s*(-?[\d.]+[a-z]*)\s*,?\s*(-?[\d.]+[a-z]*)\s*\)/.exec(tf);
      if (r) rot = -Number(r[1]) * 180 / Math.PI;   // ODF は反時計回りのラジアン
      if (t) { x = px(t[1]); y = px(t[2]); }
    }
    return { x, y, w: px(odfAttr(el, 'width')), h: px(odfAttr(el, 'height')), rot };
  };
  // 【修正 0.874】(0.848 のレビュー D5) 同じ要素 (draw:image) の埋め込みの画像は 1 回だけ取り出す。0.873 までは、フラット形式 (fodp・fodg) の
  // マスターページの画像を、スライドの数だけ base64 から解いて Blob を作った (fods は 0.860 で直してある)。
  // パッケージの中の参照は、odt (0.784) と同じく、先頭の ./ を繰り返し外し、IRI の %xx を戻した名前でも探す。0.873 までは %20 などで書かれた画像が出なかった
  const embedded = new Map<Element, OfficeMediaRef>();
  const media = async (img: Element): Promise<OfficeMediaRef | null> => {
    const href = odfAttr(img, 'href');
    if (href && src.media && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      const rel = href.replace(/^(?:\.\/)+/, '');
      let m = await src.media.get(rel);
      if (!m) { let dec = rel; try { dec = decodeURIComponent(rel); } catch { dec = rel; } if (dec !== rel) m = await src.media.get(dec); }
      return m;
    }
    const hit = embedded.get(img);
    if (hit) return hit;
    const bin = odfChild(img, 'binary-data');
    let out: OfficeMediaRef = { url: null, kind: 'unknown' };
    if (bin?.textContent) {
      try {
        out = mediaFromBytes(base64ToBytes(bin.textContent), src.urls, null);   // 【変更 0.1821】common/base64 (F1)
      } catch (e) { ignored('壊れた base64 の画像は代わりの枠にする', e); }
    }
    embedded.set(img, out);
    return out;
  };
  const GEOM: Record<string, OdpShape['kind']> = {
    ellipse: 'ellipse', 'ooxml-ellipse': 'ellipse', circle: 'ellipse', 'ooxml-flowChartConnector': 'ellipse',
    'round-rectangle': 'roundrect', 'ooxml-roundRect': 'roundrect', 'round-quadrat': 'roundrect',
    'isosceles-triangle': 'triangle', 'ooxml-triangle': 'triangle', diamond: 'diamond', 'ooxml-diamond': 'diamond', 'ooxml-flowChartDecision': 'diamond'
  };
  // 図形 1 つ (枠・図形・線・まとまり・表・画像など) を読む。数が多すぎる・入れ子が深すぎるときは null
  const shape = async (el: Element, depth: number): Promise<OdpShape | null> => {
    if (shapeCount > ODP_SHAPES) { cut = true; return null; }
    if (depth > ODT_DEPTH) return null;
    const k = odfLocalName(el);
    const gp = graphicProps(el);
    const g = gp.graphic;
    const pl = placeOf(el);
    const pad: [number, number, number, number] = [px(g['padding-top']), px(g['padding-right']), px(g['padding-bottom']), px(g['padding-left'])];
    const base: OdpShape = { kind: 'box', ...pl, fill: fillOf(g), stroke: strokeOf(g), paras: [], vAlign: g['textarea-vertical-align'] || 'top', pad };
    const tsn = odfAttr(el, 'text-style-name');
    switch (k) {
      case 'frame': {
        shapeCount++;
        const tb = odfChild(el, 'text-box'), img = odfChild(el, 'image'), obj = odfChild(el, 'object') || odfChild(el, 'object-ole'), tbl = odfChild(el, 'table');
        if (tb) return { ...base, paras: readParas(tb, gp, tsn) };
        if (tbl) {
          // 【修正 0.874】(0.848 のレビュー D4) 結合セル (number-columns-spanned・number-rows-spanned) を colSpan・rowSpan にし、
          // 列の幅 (table:table-column のスタイルの column-width) も読む。0.873 までは結合を読まずにセルを左へ詰め、
          // 結合の右のセルが 1 列左の見出しの下に出た (結合に隠れるセル covered-table-cell は今までどおり出さない)
          const rows: OdpCell[][] = [];
          const span = (c: Element, name: string) => Math.max(1, Math.min(200, Math.floor(ooxmlNum(odfAttr(c, name), 1)) || 1));
          for (const r of odfChildren(tbl, 'table-row').slice(0, 200)) rows.push(odfChildren(r).filter(c => odfLocalName(c) === 'table-cell').slice(0, 50)
            .map(c => ({ paras: readParas(c, gp, null), cs: span(c, 'number-columns-spanned'), rs: span(c, 'number-rows-spanned') })));
          const cols: number[] = [];
          const colFam = st.byFamily.get('table-column');
          for (const c of odfChildren(tbl, 'table-column')) {
            const cs = colFam ? colFam.get(odfAttr(c, 'style-name') || '') : undefined;
            const cw = px(odfAttr(odfChild(cs, 'table-column-properties'), 'column-width'));
            for (let i = span(c, 'number-columns-repeated'); i > 0 && cols.length < 50; i--) cols.push(cw);
          }
          return { ...base, kind: 'table', rows, cols };
        }
        // 【追加 0.854】埋め込みのグラフは SVG の絵にする
        if (obj) { const m = await embeddedImage(obj, src.z || null, pl.w, pl.h, src.urls); if (m) { images++; return { ...base, kind: 'image', img: m }; } }   // 【変更 0.855】数式も
        if (img && !obj) {
          // 【変更 0.3384】画像が 2 つ以上あるとき (1 つ目が SVG・2 つ目が PNG など) は、出せる最初のもの (突き合わせ E8)
          images++;
          let m: OfficeMediaRef | null = null;
          for (const im of odfChildren(el, 'image')) { m = await media(im); if (m && m.url) break; }
          return { ...base, kind: 'image', img: m };
        }
        return { ...base, kind: 'object', img: null };
      }
      case 'rect': case 'custom-shape': case 'ellipse': case 'circle': {
        shapeCount++;
        let kind: OdpShape['kind'] = k === 'ellipse' || k === 'circle' ? 'ellipse' : 'box';
        if (k === 'rect' && odfAttr(el, 'corner-radius')) kind = 'roundrect';
        if (k === 'custom-shape') { const eg = odfChild(el, 'enhanced-geometry'); kind = GEOM[odfAttr(eg, 'type') || ''] || 'box'; }
        return { ...base, kind, paras: readParas(el, gp, tsn) };
      }
      case 'line': case 'connector': {
        shapeCount++;
        const x1 = px(odfAttr(el, 'x1')), y1 = px(odfAttr(el, 'y1')), x2 = px(odfAttr(el, 'x2')), y2 = px(odfAttr(el, 'y2'));
        return { ...base, kind: 'line', x: 0, y: 0, w: 0, h: 0, line: [x1, y1, x2, y2], stroke: base.stroke || { color: '#000000', width: 1, dash: false } };
      }
      case 'polyline': case 'polygon': {
        shapeCount++;
        return { ...base, kind: 'poly', pts: odfAttr(el, 'points') || '', vb: odfAttr(el, 'viewBox') || ('0 0 ' + pl.w + ' ' + pl.h), closed: k === 'polygon', paras: readParas(el, gp, tsn) };
      }
      case 'path': {
        shapeCount++;
        return { ...base, kind: 'path', d: odfAttr(el, 'd') || '', vb: odfAttr(el, 'viewBox') || ('0 0 ' + pl.w + ' ' + pl.h), paras: readParas(el, gp, tsn) };
      }
      case 'g': {
        const children: OdpShape[] = [];
        for (const c of odfChildren(el)) { const s = await shape(c, depth + 1); if (s) children.push(s); }
        return { ...base, kind: 'group', x: 0, y: 0, w: 0, h: 0, rot: 0, children };
      }
      default: return null;
    }
  };
  const PLACEHOLDER = /^(title|outline|subtitle|text|notes|date-time|footer|header|page-number|graphic|object|chart|table|orgchart|page|handout)$/;
  const bgOf = (styleName: string | null): Fill | null => {
    if (!styleName) return null;
    const s = (st.byFamily.get('drawing-page') || new Map()).get(styleName);
    const dp = odfChild(s, 'drawing-page-properties');
    if (!dp || !odfAttr(dp, 'fill')) return null;
    const g: Record<string, string> = {};
    for (let i = 0; i < dp.attributes.length; i++) { let n = dp.attributes[i].localName || dp.attributes[i].name; const c = n.indexOf(':'); if (c >= 0) n = n.slice(c + 1); g[n] = dp.attributes[i].value; }
    return fillOf(g);
  };
  // 【修正 0.874】(0.848 のレビュー D3) マスターページの飾りは、マスターごとに 1 回だけ読んで数える。0.873 まではスライドごとに読み直して
  // 数えたので、飾りの多いマスターでスライドの多い資料は上限に早く届き、後ろのスライドが飾りも本文も無い白紙になった
  const masterShapes = new Map<Element, OdpShape[]>();
  const decoOf = async (master: Element): Promise<OdpShape[]> => {
    const hit = masterShapes.get(master);
    if (hit) return hit;
    const out: OdpShape[] = [];
    for (const c of odfChildren(master)) {
      if (odfLocalName(c) === 'notes' || PLACEHOLDER.test(odfAttr(c, 'class') || '')) continue;
      const s = await shape(c, 0);
      if (s) out.push(s);
    }
    masterShapes.set(master, out);
    return out;
  };
  const slides: OdpSlide[] = [];
  for (const pg of pages) {
    const master = masterOf(odfAttr(pg, 'master-page-name'));
    const dps = (st.byFamily.get('drawing-page') || new Map()).get(odfAttr(pg, 'style-name') || '');
    const dpp = odfChild(dps, 'drawing-page-properties');
    const bg = bgOf(odfAttr(pg, 'style-name')) || bgOf(master ? odfAttr(master, 'style-name') : null) || { kind: 'solid', color: '#FFFFFF' };
    const shapes: OdpShape[] = [];
    // マスターページの飾り (プレースホルダーでないもの)
    if (master && odfAttr(dpp, 'background-objects-visible') !== 'false') {
      for (const s of await decoOf(master)) shapes.push(s);
    }
    for (const c of odfChildren(pg)) {
      if (odfLocalName(c) === 'notes' || odfLocalName(c) === 'forms' || odfLocalName(c) === 'animations') continue;
      // 空のプレースホルダー (文字の無い枠) は、編集のための案内なので描かない
      if (odfAttr(c, 'placeholder') === 'true') continue;
      const s = await shape(c, 0);
      if (s) shapes.push(s);
    }
    slides.push({ name: odfAttr(pg, 'name') || '', bg, shapes });
  }
  return { w: W, h: H, slides, stats: { slides: slides.length, shapes: shapeCount, images }, cut };
}

// ---- 描く ---------------------------------------------------------------------------------------
let gradSeq = 0;
// 文字の書式を CSS の文字にする (書体・大きさ・太字・斜体・下線・取り消し線・色・上付き下付き)
const runCss = (R: DocChp) => {
  const d: string[] = ['font-family:' + fontStack([R.fA, R.fE], /明朝|Mincho|Century/.test((R.fE || '') + (R.fA || '')))];
  d.push('font-size:' + (R.va ? R.sz / 2 * 0.65 : R.sz / 2) + 'pt');
  if (R.b) d.push('font-weight:bold');
  if (R.i) d.push('font-style:italic');
  const deco: string[] = [];
  if (R.u) deco.push('underline');
  if (R.strike) deco.push('line-through');
  if (deco.length) d.push('text-decoration-line:' + deco.join(' '));
  d.push('color:' + (R.color || '#000000'));
  if (R.hl) d.push('background-color:' + R.hl);
  if (R.va) d.push('vertical-align:' + (R.va === 1 ? 'super' : 'sub'));
  return d.join(';');
};
// 図形の中の文字の箱 (縦の揃えと内側の余白つき) を作り、段落を並べる
function textBox(paras: OdpPara[], vAlign: string, pad: [number, number, number, number]) {
  const box = htmlEl('div');
  box.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;' +
    'justify-content:' + (vAlign === 'middle' ? 'center' : (vAlign === 'bottom' ? 'flex-end' : 'flex-start')) + ';padding:' + pad.map(v => v + 'px').join(' ');
  for (const p of paras) {
    const e = htmlEl('p');
    e.style.cssText = 'margin:0;white-space:pre-wrap;overflow-wrap:anywhere;text-align:' + (['left', 'center', 'right', 'justify', 'justify'][p.jc] || 'left') +
      ';padding-left:' + p.indL + 'px;text-indent:' + p.indF + 'px;padding-top:' + p.spB + 'px;padding-bottom:' + p.spA + 'px' + (p.line ? ';line-height:' + (p.line * 1.15).toFixed(2) : ';line-height:1.15');
    if (!p.runs.length) e.textContent = '​';
    let maxPt = 0;
    for (const r of p.runs) { const s = htmlEl('span', null, r.text); s.style.cssText = runCss(r.R); e.appendChild(s); maxPt = Math.max(maxPt, r.R.sz / 2); }
    if (maxPt) e.style.fontSize = maxPt + 'pt';
    box.appendChild(e);
  }
  return box;
}
// 図形の塗りを SVG の fill の値にする (単色、グラデーションは defs に足して url(#…))
function fillAttr(svg: SVGSVGElement, f: Fill): string {
  if (f.kind === 'none') return 'none';
  if (f.kind === 'solid') return f.color;
  if (f.kind === 'gradient') {
    // ODF の角度は「上から下」が 0 度で反時計回り。SVG の線形グラデーションの向きに直す
    // 【修正 0.874】(0.848 のレビュー D1) 横の向きの符号が逆で、90 度 (LibreOffice は始まりの色が左) を右から始めていた。
    // スライドの背景 (renderOdp の linear-gradient) とも食い違っていた。0 度・180 度は変わらない
    const id = 'odpg' + (++gradSeq);
    const a = f.angle * Math.PI / 180;
    const dx = Math.sin(a), dy = Math.cos(a);
    const lg = svgEl('linearGradient', { id, x1: 0.5 - dx / 2, y1: 0.5 - dy / 2, x2: 0.5 + dx / 2, y2: 0.5 + dy / 2 });
    lg.appendChild(svgEl('stop', { offset: 0, 'stop-color': f.from }));
    lg.appendChild(svgEl('stop', { offset: 1, 'stop-color': f.to }));
    const defs = svgEl('defs');
    defs.appendChild(lg);
    svg.appendChild(defs);
    return 'url(#' + id + ')';
  }
  return '#DDDDDD';
}
// スライドの図形 1 つを描く (グループ・枠・線・形・画像・表)
function drawShape(s: OdpShape): HTMLElement | SVGSVGElement | null {
  if (s.kind === 'group') {
    const g = htmlEl('div');
    g.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:visible';
    for (const c of s.children || []) { const e = drawShape(c); if (e) g.appendChild(e); }
    return g;
  }
  if (s.kind === 'line' && s.line) {
    const [x1, y1, x2, y2] = s.line;
    const l = Math.min(x1, x2) - 4, t = Math.min(y1, y2) - 4;
    const svg = svgEl('svg', { width: Math.abs(x2 - x1) + 8, height: Math.abs(y2 - y1) + 8 });
    svg.style.cssText = 'position:absolute;overflow:visible;left:' + l + 'px;top:' + t + 'px';
    const st = s.stroke || { color: '#000000', width: 1, dash: false };
    svg.appendChild(svgEl('line', { x1: x1 - l, y1: y1 - t, x2: x2 - l, y2: y2 - t, stroke: st.color, 'stroke-width': st.width, 'stroke-dasharray': st.dash ? '6 4' : null }));
    return svg;
  }
  const wrap = htmlEl('div');
  wrap.style.cssText = 'position:absolute;left:' + s.x + 'px;top:' + s.y + 'px;width:' + s.w + 'px;height:' + s.h + 'px;' +
    (s.rot ? 'transform:rotate(' + s.rot.toFixed(3) + 'deg);transform-origin:0 0;' : '');
  if (s.kind === 'image') {
    if (s.img?.url) {
      const img = htmlEl('img');
      img.alt = '';
      img.src = s.img.url;
      img.style.cssText = 'display:block;width:100%;height:100%';
      wrap.appendChild(img);
    } else {
      const ph = imagePlaceholder(s.img ? s.img.kind : 'unknown');
      ph.style.width = '100%'; ph.style.height = '100%';
      wrap.appendChild(ph);
    }
    return wrap;
  }
  if (s.kind === 'object') {
    const ph = htmlEl('div', 'oc-ph', 'グラフ・埋め込みの部品 (表示に対応していません)');
    ph.style.cssText = 'width:100%;height:100%';
    wrap.appendChild(ph);
    return wrap;
  }
  if (s.kind === 'table' && s.rows) {
    const t = htmlEl('table');
    t.style.cssText = 'width:100%;height:100%;border-collapse:collapse;table-layout:fixed';
    // 【追加 0.874】列の幅 (全部の列で分かるときだけ。表の幅に対する割合にする)
    const cols = s.cols || [];
    const colSum = cols.reduce((a, b) => a + b, 0);
    if (cols.length && cols.every(v => v > 0)) {
      const cg = htmlEl('colgroup');
      for (const v of cols) { const col = htmlEl('col'); col.style.width = (v / colSum * 100).toFixed(3) + '%'; cg.appendChild(col); }
      t.appendChild(cg);
    }
    for (const r of s.rows) {
      const tr = htmlEl('tr');
      for (const c of r) {
        const td = htmlEl('td');
        td.style.cssText = 'border:1px solid #000;position:relative;vertical-align:top;padding:0';
        if (c.cs > 1) td.colSpan = c.cs;   // 【追加 0.874】結合
        if (c.rs > 1) td.rowSpan = c.rs;
        const inner = textBox(c.paras, 'top', [2, 4, 2, 4]);
        inner.style.position = 'relative';
        td.appendChild(inner);
        tr.appendChild(td);
      }
      t.appendChild(tr);
    }
    wrap.appendChild(t);
    return wrap;
  }
  // 形 (SVG) と、その上の文字
  const w = Math.max(1, s.w), hh = Math.max(1, s.h);
  const geo = s.kind !== 'box' || s.fill.kind !== 'none' || s.stroke;
  if (geo) {
    const svg = svgEl('svg', { width: w, height: hh, viewBox: s.kind === 'poly' || s.kind === 'path' ? s.vb : '0 0 ' + w + ' ' + hh, preserveAspectRatio: 'none' });
    svg.style.cssText = 'position:absolute;left:0;top:0;overflow:visible';
    const fill = fillAttr(svg, s.fill);
    const stroke = s.stroke ? s.stroke.color : 'none';
    const sw = s.stroke ? s.stroke.width : 0;
    const common = { fill, stroke, 'stroke-width': sw, 'stroke-dasharray': s.stroke?.dash ? '6 4' : null, 'vector-effect': 'non-scaling-stroke' };
    let el: SVGElement;
    if (s.kind === 'ellipse') el = svgEl('ellipse', { cx: w / 2, cy: hh / 2, rx: w / 2, ry: hh / 2, ...common });
    else if (s.kind === 'roundrect') el = svgEl('rect', { x: 0, y: 0, width: w, height: hh, rx: Math.min(w, hh) / 6, ...common });
    else if (s.kind === 'triangle') el = svgEl('polygon', { points: [w / 2, 0, w, hh, 0, hh].join(' '), ...common });
    else if (s.kind === 'diamond') el = svgEl('polygon', { points: [w / 2, 0, w, hh / 2, w / 2, hh, 0, hh / 2].join(' '), ...common });
    else if (s.kind === 'poly') el = svgEl(s.closed ? 'polygon' : 'polyline', { points: s.pts, ...common, fill: s.closed ? fill : 'none' });
    else if (s.kind === 'path') el = svgEl('path', { d: s.d, ...common });
    else el = svgEl('rect', { x: 0, y: 0, width: w, height: hh, ...common });
    svg.appendChild(el);
    wrap.appendChild(svg);
  }
  if (s.paras.length && s.paras.some(p => p.runs.length)) {
    // 楕円・三角・ひし形の文字は、形の内側の四角 (文字の領域) に置く (楕円は外の四角の約 15% 内側)
    const k = s.kind === 'ellipse' ? 0.146 : (s.kind === 'triangle' || s.kind === 'diamond' ? 0.25 : 0);
    const pad: [number, number, number, number] = k ? [s.pad[0] + hh * k, s.pad[1] + w * k, s.pad[2] + hh * k, s.pad[3] + w * k] : s.pad;
    wrap.appendChild(textBox(s.paras, s.vAlign, pad));
  }
  return wrap;
}
/** スライドを 1 枚ずつ用紙の形 (ofd-page) で描く */
export async function renderOdp(model: OdpModel, host: HTMLElement, stale?: () => boolean) {
  const pages: { el: HTMLElement }[] = [];
  // 【追加 0.874】(0.848 のレビュー D3) 図形の数の上限で打ち切ったことを知らせる。0.873 までは何も出さず、欠けていることに気付けなかった
  if (model.cut) host.appendChild(htmlEl('div', 'oc-note', '図形が多いため、' + ODP_SHAPES.toLocaleString('en-US') + ' 個までを表示しています (それより後ろの図形と文字は出ていません)。'));
  for (const sl of model.slides) {
    if (stale && stale()) break;
    const pg = htmlEl('section', 'ofd-page');
    pg.style.cssText = 'position:relative;overflow:hidden;padding:0;box-sizing:border-box;width:' + model.w + 'px;height:' + model.h + 'px;min-height:' + model.h + 'px';
    if (sl.bg.kind === 'solid') pg.style.background = sl.bg.color;
    else if (sl.bg.kind === 'gradient') pg.style.background = 'linear-gradient(' + (180 - sl.bg.angle) + 'deg,' + sl.bg.from + ',' + sl.bg.to + ')';
    else pg.style.background = '#FFFFFF';
    pg.setAttribute('aria-label', 'スライド ' + (pages.length + 1) + (sl.name ? ' ' + sl.name : ''));
    for (const s of sl.shapes) { const e = drawShape(s); if (e) pg.appendChild(e); }
    host.appendChild(pg);
    pages.push({ el: pg });
    if (pages.length % 10 === 0) await yieldToMain();
  }
  return pages;
}

// ---- 入口 ---------------------------------------------------------------------------------------
export async function readOdpZip(z: OfficeZip, urls: OfficeUrls): Promise<OdpModel> {
  const content = await z.xml('content.xml');
  if (!content) throw new OfficeError('OpenDocument のプレゼンテーションとして読めませんでした (content.xml がありません)。');
  const optional = (n: string) => z.xml(n).catch((e: unknown) => { ignored('odp の ' + n + ' は無くてもスライドを出せる', e); return null; });
  const styles = await optional('styles.xml');
  const meta = await optional('meta.xml');
  const m = await readOdp({ content, styles, media: makeMedia(z, urls), urls, z });
  return Object.assign(m, { info: readOdfMeta(meta) });
}
export async function readFlatOdp(text: string, urls: OfficeUrls, notes?: string[]): Promise<OdpModel> {   // 【変更 0.900】notes: 途中で壊れた XML の知らせを受ける (R6)
  const doc = parseXml(text, 'fodp', notes);
  const root = doc.documentElement;
  if (odfLocalName(root) !== 'document') throw new OfficeError('OpenDocument のフラット XML として読めませんでした。');
  const kind = odfKindOfMime(odfAttr(root, 'mimetype'));
  if (kind && kind !== 'odp' && kind !== 'odg' && kind !== 'odi') throw new OfficeError(odfUnsupported(kind));
  const m = await readOdp({ content: doc, styles: doc, media: null, urls });
  return Object.assign(m, { info: readOdfMeta(doc) });
}
