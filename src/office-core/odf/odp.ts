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
import { ODP_SHAPES, ODT_DEPTH } from '../../common/limits';
import { takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9913】
import { ignored } from '../../common/ignore';
import { base64ToBytes } from '../../common/wasm/base64';   // 【追加 0.1821】
import { OfficeError, XML_BROKEN_NOTE, fontStack, imagePlaceholder, makeMedia, mediaFromBytes, parseXml, svgEl } from '../common/prelude';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { metaProps, odfUnsupported } from './ods';
import { embeddedImage } from './math';   // 【変更 0.855】グラフと数式
import type { OfficeMedia, OfficeMediaRef, OfficeUrls, OfficeZip } from '../common/prelude';
import type { DocProps } from '../common/cfb';
import type { DocChp } from '../word/model';
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9

// ---- 模型 ---------------------------------------------------------------------------------------
type Fill = { kind: 'none' } | { kind: 'solid'; color: string } | { kind: 'gradient'; from: string; to: string; angle: number } | { kind: 'image'; href: string };   // 塗り
interface Stroke { color: string; width: number; dash: boolean; }   // 線
/* 段落 1 つ (文字の区切り・揃え・字下げ・前の間隔) */
interface OdpRun { text: string; R: DocChp; }
interface OdpPara { runs: OdpRun[]; jc: number; indL: number; indF: number; spB: number; spA: number; line: number | null; }   // 段落 1 つ
interface OdpShape {   // 図形 1 つ
  kind: 'box' | 'ellipse' | 'roundrect' | 'triangle' | 'diamond' | 'line' | 'poly' | 'path' | 'image' | 'table' | 'object' | 'group';
  x: number; y: number; w: number; h: number; rot: number;   // px と 度 (時計回り)
  skew?: number;   // 回した後の横の傾き (度。CSS の skewX)
  fill: Fill; stroke: Stroke | null;
  paras: OdpPara[]; vAlign: string; pad: [number, number, number, number];
  pts?: string; d?: string; vb?: string; closed?: boolean; line?: [number, number, number, number];
  img?: OfficeMediaRef | null; rows?: OdpCell[][]; cols?: number[]; children?: OdpShape[];
}
/* 表のセル 1 つ。【追加 0.874】cs・rs は結合の列の数・行の数 (結合でなければ 1) */
interface OdpCell { paras: OdpPara[]; cs: number; rs: number; }
interface OdpSlide { name: string; bg: Fill; shapes: OdpShape[]; }   // スライド 1 枚
export interface OdpModel { w: number; h: number; slides: OdpSlide[]; stats: Record<string, number>; info: DocProps; cut?: boolean; }   // 【追加 0.874】cut: 図形の数の上限で打ち切った

// ---- 読む ---------------------------------------------------------------------------------------
// 【変更 0.9913】スタイル・グラデーション・用紙・背景・マスターの飾り・図形・段落と箇条書きの読みは rust/kernels/src/odp.rs に移した
// (0.9912 までの TypeScript は tests/unit/ref/odp-ts.ts)。ここに残すのは、部品の結果 (JSON) を模型にする所と、
// 画像・グラフ・数式の枠を取り出す所 (ZIP の中の画像を引く・グラフを描く) だけ
interface OdpSrc { content: string; styles: string | null; meta: string | null; flat: boolean; media: OfficeMedia | null; urls: OfficeUrls; z?: OfficeZip | null; notes?: string[]; }
/* 部品が返す、取り出しの済んでいない枠 (draw:object の範囲 [始め, 終わり, 名前空間の宣言, 0 = content・1 = styles] と、draw:image ごとの [参照, base64, 要素の番号]) */
interface RawFrame { obj: [number, number | null, string, number] | null; imgs: [string | null, string | null, number][]; }
type RawShape = Omit<OdpShape, 'paras' | 'children' | 'rows'> & { paras: [string, number][][] | RawPara[]; children?: number[]; rows?: { paras: RawPara[]; cs: number; rs: number }[][]; _f?: RawFrame; };   // 部品の返す図形 (中の図形は番号で指す)
type RawPara = Omit<OdpPara, 'runs'> & { runs: [string, number][] };   // 部品の返す段落 (文字と書式の番号の組)
interface RawOdp {   // 部品の返す全体
  broken: boolean; kind?: string; err?: { count?: number; len?: number }; w: number; h: number; cut: boolean; shapes: number; chps: DocChp[];
  list: RawShape[]; slides: { name: string; bg: Fill; shapes: number[] }[]; meta: Record<string, string>;
}
// JSON に書けない数 (NaN・±Infinity) の印を戻す
const revive = (_k: string, v: unknown) => typeof v === 'string' && v.charCodeAt(0) === 0 ? (v === '\0NaN' ? NaN : v === '\0Inf' ? Infinity : v === '\0-Inf' ? -Infinity : v) : v;
// OpenDocument のプレゼンテーション (odp) を読む: 部品がスタイル・マスター・ページごとの図形・文字・表を読み、ここで画像を取り出す
export async function readOdp(src: OdpSrc): Promise<OdpModel> {
  const raw = withKernels((k, put) => {
    const part = (t: string | null) => t ? { ptr: put(utf16Bytes(t)).ptr, len: t.length } : { ptr: 0, len: 0 };   // 文字を UTF-16 で部品のメモリーに置く (無ければ 0)
    const c = part(src.content), s = part(src.styles), m = part(src.meta);
    const lim = put(new Uint8Array(new Float64Array([ODP_SHAPES, ODT_DEPTH]).buffer));
    const rc = k.odp_read(c.ptr, c.len, s.ptr, s.len, m.ptr, m.len, src.flat ? 1 : 0, lim.ptr);
    if (rc === -1) throw new OfficeError((src.flat ? 'fodp' : 'content.xml') + ' を読めませんでした (XML として壊れています)。');
    return { rc, r: JSON.parse(new TextDecoder().decode(takeResult(k)), revive) as RawOdp };
  });
  const r = raw.r;
  if (r.broken && src.flat && src.notes && !src.notes.includes(XML_BROKEN_NOTE)) src.notes.push(XML_BROKEN_NOTE);
  if (raw.rc === -4) throw new OfficeError('OpenDocument のフラット XML として読めませんでした。');
  if (raw.rc === -6) throw new OfficeError(odfUnsupported(r.kind || ''));
  if (raw.rc === -2) throw new OfficeError('OpenDocument のプレゼンテーション・図形描画として読めませんでした (ページがありません)。');
  // 0.9912 までと同じく、空白の数 (text:s の text:c) が負のときは RangeError (同じ操作をしてブラウザーのものを投げる)
  if (r.err) { if (r.err.count !== undefined) ' '.repeat(r.err.count); throw new RangeError('Invalid count value'); }
  // 同じ要素 (draw:image) の埋め込みの画像は 1 回だけ取り出す
  const embedded = new Map<number, OfficeMediaRef>();
  const media = async ([href, bin, id]: [string | null, string | null, number]): Promise<OfficeMediaRef | null> => {
    // パッケージの中の参照は、先頭の ./ を繰り返し外し、IRI の %xx を戻した名前でも探す
    if (href && src.media && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      const rel = href.replace(/^(?:\.\/)+/, '');
      let m = await src.media.get(rel);
      if (!m) { let dec = rel; try { dec = decodeURIComponent(rel); } catch { dec = rel; } if (dec !== rel) m = await src.media.get(dec); }
      return m;
    }
    const hit = embedded.get(id);
    if (hit) return hit;
    let out: OfficeMediaRef = { url: null, kind: 'unknown' };
    if (bin) {
      try { out = mediaFromBytes(base64ToBytes(bin), src.urls, null); } catch (e) { ignored('壊れた base64 の画像は代わりの枠にする', e); }
    }
    embedded.set(id, out);
    return out;
  };
  // draw:object の要素は、元の文字のその範囲を、効いている名前空間の宣言を付けた包みの中で読む (グラフ・数式の読みを移すまでの橋)
  const fragment = ([a, b, decls, which]: [number, number | null, string, number]): Element | null => {
    const text = (which ? src.styles : src.content) || '';
    try {
      const doc = parseXml('<qd-frame' + decls + '>' + text.slice(a, b ?? text.length) + '</qd-frame>', 'odp の枠');
      return Array.from(doc.documentElement?.children ?? []).find(e => e.localName !== 'parsererror') ?? null;
    } catch (e) { ignored('odp の枠の小片を読めない', e); return null; }
  };
  const para = (p: RawPara): OdpPara => ({ ...p, runs: p.runs.map(([text, R]) => ({ text, R: r.chps[R] })) });
  // 図形は子が先に並ぶ (まとまりの子・マスターの飾りは番号で引く。マスターの飾りは同じ物をスライドごとに使う)
  let images = 0;
  const shapes: OdpShape[] = [];
  for (const x of r.list) {
    const s = x as unknown as OdpShape & { _f?: RawFrame };
    s.paras = (x.paras as RawPara[]).map(para);
    if (x.children) s.children = x.children.map(i => shapes[i]);
    if (x.rows) s.rows = x.rows.map(row => row.map(c => ({ paras: c.paras.map(para), cs: c.cs, rs: c.rs })));
    if (s.kind.charCodeAt(0) === 0) s.kind = ({} as Record<string, unknown>)[s.kind.slice(1)] as OdpShape['kind'];   // {} の上の名前 (constructor など) の形
    const f = s._f;
    if (f) {
      delete s._f;
      s.kind = 'object';
      // 埋め込みのグラフ・数式は SVG の絵に
      const el = f.obj ? fragment(f.obj) : null;
      const m = f.obj && el ? await embeddedImage(el, src.z || null, s.w, s.h, src.urls) : null;
      if (m) { images++; s.kind = 'image'; s.img = m; }
      else if (f.imgs.length && !f.obj) {
        // 画像が 2 つ以上あるとき (1 つ目が SVG・2 つ目が PNG など) は、出せる最初のもの
        images++;
        let mm: OfficeMediaRef | null = null;
        for (const im of f.imgs) { mm = await media(im); if (mm && mm.url) break; }
        s.kind = 'image'; s.img = mm;
      }
    }
    shapes.push(s);
  }
  const slides: OdpSlide[] = r.slides.map(sl => ({ name: sl.name, bg: sl.bg, shapes: sl.shapes.map(i => shapes[i]) }));
  return { w: r.w, h: r.h, slides, stats: { slides: slides.length, shapes: r.shapes, images }, cut: r.cut, info: metaProps(r.meta) };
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
    (s.rot || s.skew ? 'transform:rotate(' + s.rot.toFixed(3) + 'deg)' + (s.skew ? ' skewX(' + s.skew.toFixed(3) + 'deg)' : '') + ';transform-origin:0 0;' : '');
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
/* スライドを 1 枚ずつ用紙の形 (ofd-page) で描く */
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
  const content = await z.text('content.xml');
  if (content === null) throw new OfficeError('OpenDocument のプレゼンテーションとして読めませんでした (content.xml がありません)。');
  const optional = (n: string) => z.text(n).catch((e: unknown) => { ignored('odp の ' + n + ' は無くてもスライドを出せる', e); return null; });   // 無くてもよい部品を読む
  const styles = await optional('styles.xml');
  const meta = await optional('meta.xml');
  return readOdp({ content, styles, meta, flat: false, media: makeMedia(z, urls), urls, z });
}
export async function readFlatOdp(text: string, urls: OfficeUrls, notes?: string[]): Promise<OdpModel> {   // 【変更 0.900】notes: 途中で壊れた XML の知らせを受ける (R6)
  return readOdp({ content: text, styles: null, meta: null, flat: true, media: null, urls, notes });
}
