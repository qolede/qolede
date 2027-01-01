// =================================================================================================
// 【追加 0.3502】Visio の図面のページ (model.ts の DrawPage) を、ページ 1 枚ずつ用紙の形の SVG にして描く。
// 文書と同じ表示 (section.ofd-page を縦に並べる) に乗せるので、拡大・縮小・印刷・縮小画像・本文で探す はほかの文書と同じ。
// ・文字は SVG の text (選べて探せる)。枠の幅で折り返す (幅は canvas の measureText で測る。無ければ文字の種類で見積もる)。
// ・貼った画像は PNG・JPEG などはそのまま、EMF・WMF は一太郎・RTF と同じ読み取り (Jtd.emfSvg・wmfSvg) で SVG にして貼る。
// =================================================================================================
import { htmlEl } from '../../common/text/html';
import { EMF_RECORDS_RTF } from '../../common/limits';
import { IMG_MIME, svgEl } from '../common/prelude';
import type { OfficeUrls } from '../common/prelude';
import { Jtd } from '../jtd/entry';
import type { DrawImage, DrawItem, DrawPage, DrawPara, DrawPath, DrawRun, DrawText } from './model';
import { arrowShape } from './arrows';
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9

const FONT_FALLBACK = '"Yu Gothic UI","Meiryo","MS PGothic",sans-serif';
let measureCtx: CanvasRenderingContext2D | null | undefined;
// 文字の幅を測る (canvas が使えなければ全角 1 文字 = 大きさ、ほかは 0.55 倍で見積もる)
function measure(text: string, font: string, size: number): number {
  if (measureCtx === undefined) {
    try { measureCtx = document.createElement('canvas').getContext('2d'); } catch { measureCtx = null; }
  }
  if (measureCtx) { measureCtx.font = font; const w = measureCtx.measureText(text).width; if (w > 0 || !text) return w; }
  let w = 0;
  for (const ch of text) w += /[\u2E80-\uFFEF]/.test(ch) ? size : size * 0.55;
  return w;
}
// 書体の並び (欧文の書体に無い字は東アジアの字の書体で出る)
const quoted = (f: string | null) => (f ? '"' + f.replace(/["\\]/g, '') + '",' : '');
const family = (r: DrawRun) => quoted(r.font) + quoted(r.asian) + FONT_FALLBACK;
// 上付き・下付きは字を小さくする
const sizeOf = (r: DrawRun) => (r.pos === 1 || r.pos === 2 ? r.size * 0.67 : r.size);
const fontCss = (r: DrawRun) =>   // 文字の書体の CSS
  (r.italic ? 'italic ' : '') + (r.deco & 16 ? 'small-caps ' : '') + (r.bold ? 'bold ' : '') + sizeOf(r).toFixed(2) + 'px ' + family(r);
const widthOf = (t: string, r: DrawRun) => (measure(t, fontCss(r), sizeOf(r)) + r.spacing * [...t].length) * r.scale;   // 字幅の倍率と字送りを入れた幅

type Piece = { text: string; r: DrawRun; w: number; x: number };   // 同じ書式の文字の切れ端 (w は幅、x は行の中の左端)
interface Line { pieces: Piece[]; w: number; h: number; left: number; avail: number; align: number; before: number; after: number; sp: number; mark: { text: string; x: number; r: DrawRun } | null }

/* 次のタブの位置 (x より右)。指定が無ければ既定の間隔 */
function nextTab(t: DrawText, x: number): [number, number] {
  for (const s of t.tabs) if (s[0] > x + 0.01) return s;
  return [(Math.floor(x / t.tabStep + 1e-6) + 1) * t.tabStep, 0];
}
/* 段落を枠の幅で行に分ける。x は段落の左の端 (字下げの前) からの位置 */
function wrapPara(t: DrawText, p: DrawPara, width: number): Line[] {
  const lines: Line[] = [];
  const [first, left, right] = p.indent;
  const bulletRun = p.runs[0];
  // 箇条書きは、印を 1 行目の字下げの所に置き、本文は左の字下げ (印の幅より狭ければ印の後ろ) から始める
  const markW = p.bullet && bulletRun ? widthOf(p.bullet + ' ', bulletRun) : 0;
  let line: Piece[] = [], x = 0, h = 0;
  let start = p.bullet ? Math.max(left, left + first + markW) : left + first;
  let avail = Math.max(1, width - start - right);
  let tabAt: { from: number; stop: [number, number] } | null = null;   // 中央・右揃えのタブ (後ろの文字の幅で位置が決まる)
  const closeTab = () => {
    if (!tabAt) return;
    const { from, stop } = tabAt;
    const rest = line.slice(from);
    if (rest.length) {
      const w = x - rest[0].x;
      const dot = rest.find(pc => pc.text.includes('.'));
      const before = stop[1] === 3 && dot ? dot.x - rest[0].x + widthOf(dot.text.slice(0, dot.text.indexOf('.')), dot.r) : stop[1] === 1 ? w / 2 : w;
      const shift = Math.max(0, stop[0] - start - before) - rest[0].x;
      if (shift > -rest[0].x) for (const pc of rest) pc.x += shift;
      x += shift;
    }
    tabAt = null;
  };
  const push = () => {   // 今の行を閉じる
    closeTab();
    lines.push({ pieces: line, w: x, h: h || (p.runs[0]?.size ?? 12), left: start, avail, align: p.align, before: 0, after: 0, sp: p.space[2], mark: null });
    line = []; x = 0; h = 0; start = left; avail = Math.max(1, width - start - right);
  };
  for (const r of p.runs) {
    // 英数字は語ごと、日本語は 1 字ずつ折り返せる
    const toks = r.text.match(/\t|[A-Za-z0-9\u00C0-\u024F.,:;!?'"()\-]+[^\S\t]*|[^\S\t]+|[^]/gu) || [];
    for (const tok of toks) {
      if (tok === '\t') {
        closeTab();
        const stop = nextTab(t, start + x);
        if (stop[1] === 0) x = Math.max(x, stop[0] - start); else tabAt = { from: line.length, stop };
        h = Math.max(h, r.size);
        continue;
      }
      const tw = widthOf(tok, r);
      if (x + tw > avail && line.length && avail > r.size) push();
      const last = line[line.length - 1];
      if (last && last.r === r && Math.abs(last.x + last.w - x) < 0.01 && !(tabAt && tabAt.from === line.length)) { last.text += tok; last.w += tw; } else line.push({ text: tok, r, w: tw, x });
      x += tw;
      h = Math.max(h, r.size);
    }
  }
  if (line.length || !lines.length) push();
  lines[0].before = p.space[0];
  lines[lines.length - 1].after = p.space[1];
  if (p.bullet && bulletRun) lines[0].mark = { text: p.bullet, x: left + first, r: bulletRun };
  return lines;
}
const lineHeight = (l: Line) => (l.sp > 0 ? l.sp : l.h * -l.sp);
// 1 つの切れ端を text の要素にする
function pieceText(r: DrawRun, text: string, x: number, y: number): SVGElement {
  const lines = [r.underline || r.deco & 4 ? 'underline' : '', r.deco & 3 ? 'line-through' : '', r.deco & 8 ? 'overline' : ''].filter(Boolean).join(' ');
  const dy = r.pos === 1 ? -r.size * 0.35 : r.pos === 2 ? r.size * 0.15 : 0;
  const te = svgEl('text', {
    x: x.toFixed(2), y: (y + dy).toFixed(2), 'xml:space': 'preserve', fill: r.color, 'font-size': sizeOf(r).toFixed(2), 'font-family': family(r),
    'font-weight': r.bold ? 'bold' : null, 'font-style': r.italic ? 'italic' : null, 'letter-spacing': r.spacing ? r.spacing.toFixed(2) : null,
    'text-decoration': lines || null, transform: r.scale !== 1 ? 'matrix(' + r.scale + ' 0 0 1 ' + (x * (1 - r.scale)).toFixed(2) + ' 0)' : null,
  });
  if (r.deco & 6 && lines) (te as SVGElement).style.textDecorationStyle = 'double';
  if (r.deco & 16) (te as SVGElement).style.fontVariant = 'small-caps';
  te.textContent = text;
  return te;
}
// 文字の枠を行に分け、縦の揃えと回転を付けて SVG の text にする
function drawText(svg: SVGSVGElement, t: DrawText) {
  // 縦書きは枠の縦横を入れ替えて組み、90 度回して行を右から左に並べる
  const bw = t.vertical ? t.h : t.w, bh = t.vertical ? t.w : t.h;
  const [ml, mr, mt, mb] = t.vertical ? [t.margin[2], t.margin[3], t.margin[1], t.margin[0]] : t.margin;
  const innerW = Math.max(1, bw - ml - mr);
  const lines = t.paras.flatMap(p => wrapPara(t, p, innerW));
  const total = lines.reduce((a, l) => a + lineHeight(l) + l.before + l.after, 0);
  const innerH = bh - mt - mb;
  let y = mt + (t.valign === 0 ? 0 : t.valign === 2 ? innerH - total : (innerH - total) / 2);
  let tf = 'translate(' + t.x.toFixed(2) + ' ' + t.y.toFixed(2) + ') rotate(' + (t.angle * 180 / Math.PI).toFixed(3) + ')';
  if (t.vertical) tf += ' translate(' + t.w.toFixed(2) + ' 0) rotate(90)';
  const g = svgEl('g', { transform: tf });
  for (const l of lines) {
    y += l.before;
    const lh = lineHeight(l);
    const x = ml + l.left + (l.align === 0 || l.align === 3 ? 0 : l.align === 2 ? l.avail - l.w : (l.avail - l.w) / 2);
    const base = y + l.h * 0.95 + (lh - l.h * 1.2) / 2;
    if (t.bg && l.w > 0) g.appendChild(svgEl('rect', { x: x.toFixed(2), y: (base - l.h * 0.95).toFixed(2), width: l.w.toFixed(2), height: (l.h * 1.2).toFixed(2), fill: t.bg, 'fill-opacity': t.bgOpacity < 1 ? t.bgOpacity.toFixed(3) : null }));
    if (l.mark) g.appendChild(pieceText(l.mark.r, l.mark.text, ml + l.mark.x, base));
    for (const pc of l.pieces) g.appendChild(pieceText(pc.r, pc.text, x + pc.x, base));
    y += lh + l.after;
  }
  svg.appendChild(g);
}
/* EMF・WMF を SVG の画像の URL に (読めなければ null) */
function metafileUrl(bytes: Uint8Array, kind: string, w: number, h: number, urls: OfficeUrls): string | null {
  let v = null;
  if (kind === 'emf') v = Jtd.emfSvg(bytes, 0, bytes.length, EMF_RECORDS_RTF, true);
  else if (kind === 'wmf') {
    let body = bytes;
    if (body.length > 22 && body[0] === 0xD7 && body[1] === 0xCD && body[2] === 0xC6 && body[3] === 0x9A) body = body.subarray(22);
    // 一太郎の図形と同じ "METAFILE" の包装 (+36・+40 に 0.01 mm の幅・高さ) を付けて読む
    const wrap = new Uint8Array(48 + body.length);
    wrap.set([0x4D, 0x45, 0x54, 0x41, 0x46, 0x49, 0x4C, 0x45]);
    const dv = new DataView(wrap.buffer);
    dv.setUint32(32, 8, true);
    dv.setUint32(36, Math.max(1, Math.round(w / 96 * 2540)), true);
    dv.setUint32(40, Math.max(1, Math.round(h / 96 * 2540)), true);
    wrap.set(body, 48);
    // Office の表やグラフの WMF は中に EMF を注釈 (WMFC) で持つ。その形は wmfSvg が読まないので、一太郎の貼った図と同じ読みにする
    v = Jtd.wmfSvg(wrap) || Jtd.parseEmbeddedPress(wrap);
  }
  if (!v || urls.closed) return null;
  const u = URL.createObjectURL(new Blob([v.svg], { type: IMG_MIME.svg }));
  urls.push(u);
  return u;
}
// 同じ絵 (マスターの絵は置いた数だけ出る) は URL を 1 つにする。別々の URL だと、同じ中身でもブラウザーが 1 枚ずつ読み直す
type ImageUrls = Map<Uint8Array, Map<string, string | null>>;
function imageUrl(it: DrawImage, urls: OfficeUrls, made: ImageUrls): string | null {
  let sizes = made.get(it.bytes);
  if (!sizes) made.set(it.bytes, sizes = new Map());
  const key = it.imgKind === 'wmf' ? it.imgKind + ' ' + it.w + ' ' + it.h : it.imgKind;   // wmf だけは変換に大きさを使う
  let url = sizes.get(key);
  if (url === undefined) {
    url = null;
    if (IMG_MIME[it.imgKind] && !urls.closed) {
      url = URL.createObjectURL(new Blob([it.bytes as Uint8Array<ArrayBuffer>], { type: IMG_MIME[it.imgKind] }));
      urls.push(url);
    } else if (it.imgKind === 'emf' || it.imgKind === 'wmf') url = metafileUrl(it.bytes, it.imgKind, it.w, it.h, urls);
    sizes.set(key, url);
  }
  return url;
}

let paintSeq = 0;   // 塗りの定義の id の続き番号 (1 つの画面に図面が並んでも重ならない)
/* 【追加 0.12324】グラデーション・模様の定義を足し、fill に書く値を返す (形は visio/layout.rs の paint_of の注釈) */
function paintDef(svg: SVGSVGElement, paint: string, color: string, opacity: number): string {
  const [head, ...rest] = paint.split('|');
  const [tag, ...v] = head.split(' ');
  const id = 'vsd-paint-' + (++paintSeq);
  let el: SVGElement;
  if (tag === 'H') {
    const lines = +v[0], n = +v[1], [bg, bo] = rest[0].split(' ');
    el = svgEl('pattern', { id, patternUnits: 'userSpaceOnUse', width: n, height: n });
    el.appendChild(svgEl('rect', { width: n, height: n, fill: bg, 'fill-opacity': bo }));
    const h = n / 2;
    // 斜めの線は、隣の升にはみ出す角も描いて継ぎ目を無くす
    const d = (lines & 1 ? `M0 ${h}H${n}` : '') + (lines & 2 ? `M${h} 0V${n}` : '')
      + (lines & 4 ? `M-1 1L1 -1M0 ${n}L${n} 0M${n - 1} ${n + 1}L${n + 1} ${n - 1}` : '') + (lines & 8 ? `M-1 ${n - 1}L1 ${n + 1}M0 0L${n} ${n}M${n - 1} -1L${n + 1} 1` : '');
    if (d) el.appendChild(svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 0.75, 'stroke-opacity': opacity }));
    if (lines & 16) for (const p of [n / 4, n * 3 / 4]) el.appendChild(svgEl('rect', { x: p - 0.6, y: p - 0.6, width: 1.2, height: 1.2, fill: color, 'fill-opacity': opacity }));
  } else {
    el = tag === 'R'
      ? svgEl('radialGradient', { id, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: 1, gradientTransform: 'matrix(' + v.join(' ') + ')' })
      : svgEl('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: v[0], y1: v[1], x2: v[2], y2: v[3] });
    for (const s of rest) { const [offset, c, op] = s.split(' '); el.appendChild(svgEl('stop', { offset, 'stop-color': c, 'stop-opacity': op })); }
  }
  svg.appendChild(el);
  return 'url(#' + id + ')';
}
// 線の端の矢印を足す (形は arrows.ts)
function drawArrow(svg: SVGSVGElement, it: DrawPath, a: DrawPath['arrows'][number]) {
  const c = Math.cos(a.ang), n = Math.sin(a.ang);
  const pt = (x: number, y: number) => (a.x + (x * c - y * n) * a.size).toFixed(2) + ' ' + (a.y + (x * n + y * c) * a.size).toFixed(2);   // 回転した座標の点を文字に
  const color = it.stroke || '#000000';
  const op = it.strokeOpacity < 1 ? it.strokeOpacity.toFixed(3) : null;
  const sw = Math.max(0.5, Math.min(it.width, a.size / 4)).toFixed(2);
  for (const part of arrowShape(a.shape)) {
    let d = '';
    if ('circle' in part) {
      const [x, y, r] = part.circle;
      const rr = (r * a.size).toFixed(2);
      d = 'M' + pt(x - r, y) + 'A' + rr + ' ' + rr + ' 0 1 0 ' + pt(x + r, y) + 'A' + rr + ' ' + rr + ' 0 1 0 ' + pt(x - r, y) + 'Z';
    } else {
      d = part.path.map(([cmd, ...v]) => { let o = String(cmd); for (let i = 0; i < v.length; i += 2) o += (i ? ' ' : '') + pt(v[i] as number, v[i + 1] as number); return o; }).join('');
    }
    svg.appendChild(svgEl('path', part.kind === 'fill' ? { d, fill: color, 'fill-opacity': op }
      : { d, fill: part.kind === 'hollow' ? '#FFFFFF' : 'none', stroke: color, 'stroke-width': sw, 'stroke-opacity': op, 'stroke-linejoin': 'miter', 'stroke-linecap': 'round' }));
  }
}
/* 道 (M・L・A・Z だけ。office/visio/layout.rs の path_d) を囲む範囲を pad だけ広げたもの。座標が数でなければ null。
   弧は、始めの点から長いほうの直径までの所に収まる (半径が足りないときは SVG の決まりで広げた半径) */
export function strokeBox(d: string, pad: number): { x: number; y: number; width: number; height: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, px = 0, py = 0;
  const add = (x: number, y: number, r: number) => { x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); };
  for (const seg of d.match(/[MLA][^MLAZ]*/g) ?? []) {
    const v = seg.slice(1).trim().split(/\s+/).map(Number);
    const x = v[v.length - 2]!, y = v[v.length - 1]!;
    if (seg[0] === 'A') {
      const rx = Math.abs(v[0]!), ry = Math.abs(v[1]!), a = v[2]! * Math.PI / 180;
      const hx = (px - x) / 2, hy = (py - y) / 2, u = Math.cos(a) * hx + Math.sin(a) * hy, w = Math.cos(a) * hy - Math.sin(a) * hx;
      const r = 2 * Math.max(rx, ry) * Math.sqrt(Math.max(1, (rx ? (u / rx) ** 2 : 0) + (ry ? (w / ry) ** 2 : 0)));
      add(px, py, r);
    }
    add(x, y, 0);
    px = x; py = y;
  }
  const at = (v: number) => Math.floor((v - pad) / 4) * 4, to = (v: number) => Math.ceil((v + pad) / 4) * 4;   // 4 px の目に合わせる
  const box = { x: at(x0), y: at(y0), width: to(x1) - at(x0), height: to(y1) - at(y0) };
  return Object.values(box).every(Number.isFinite) ? box : null;
}
// 描く部品 1 つ (path・画像・文字) を SVG に足す
function drawItem(svg: SVGSVGElement, it: DrawItem, urls: OfficeUrls, made: ImageUrls) {
  if (it.kind === 'group') {
    // 中の物は自分の座標のまま描き、まとまりごと移して縮める (塗り・型の定義も中の座標)
    const g = svgEl('g', { transform: 'matrix(' + it.m.map(x => x.toFixed(5)).join(' ') + ')' }) as SVGElement as SVGSVGElement;
    for (const x of it.items) drawItem(g, x, urls, made);
    // 絵にできない画像の点線の枠が大きく、ほかに画像が無ければ、代わりの絵 (図形集のアイコン) にする
    const fb = it.fallback;
    if (fb && !g.querySelector('image') && [...g.querySelectorAll('.ofd-noimg')].some(c => Number(c.getAttribute('width')) * Number(c.getAttribute('height')) >= fb.area)) drawItem(svg, fb.item, urls, made);
    else svg.appendChild(g);
    return;
  }
  if (it.kind === 'path') {
    const paint = it.fill && it.paint ? paintDef(svg, it.paint, it.fill, it.fillOpacity) : null;
    const cap = it.cap === 1 ? 'butt' : it.cap === 2 ? 'square' : 'round';
    // 二重線・三重線は、線の中ほどを抜いた形の型で切り抜く (太い・細いの組も二重線で描く)
    let mask: string | null = null;
    if (it.stroke && it.compound && it.width > 0) {
      const id = 'vsd-mask-' + (++paintSeq);
      // 【変更 0.14011】型の範囲は線のまわりだけにする (0.14001 まではページ全体。二重線が 3,000 本の図面で、描き直しのたびに数秒かかった)
      const size = strokeBox(it.d, it.width * 2 + 2) ?? { x: 0, y: 0, width: svg.getAttribute('width') ?? '100%', height: svg.getAttribute('height') ?? '100%' };
      const m = svgEl('mask', { id, maskUnits: 'userSpaceOnUse', ...size });
      const cut = (color: string, w: number) => m.appendChild(svgEl('path', { d: it.d, fill: 'none', stroke: color, 'stroke-width': w.toFixed(2), 'stroke-linejoin': 'round', 'stroke-linecap': cap }));
      m.appendChild(svgEl('rect', { ...size, fill: '#FFFFFF' }));
      cut('#000000', it.width * (it.compound === 4 ? 0.6 : 0.34));
      if (it.compound === 4) cut('#FFFFFF', it.width * 0.2);
      svg.appendChild(m);
      mask = 'url(#' + id + ')';
    }
    const p = svgEl('path', {
      mask,
      d: it.d, fill: paint || it.fill || 'none', 'fill-opacity': !paint && it.fill && it.fillOpacity < 1 ? it.fillOpacity.toFixed(3) : null, 'fill-rule': 'evenodd',
      stroke: it.stroke || 'none', 'stroke-width': it.stroke ? it.width.toFixed(2) : null, 'stroke-opacity': it.stroke && it.strokeOpacity < 1 ? it.strokeOpacity.toFixed(3) : null,
      'stroke-dasharray': it.dash, 'stroke-linejoin': 'round', 'stroke-linecap': cap,
    });
    svg.appendChild(p);
    for (const a of it.arrows) drawArrow(svg, it, a);
    return;
  }
  if (it.kind === 'text') { drawText(svg, it); return; }
  const url = imageUrl(it, urls, made);
  const m = it.m;
  const tf = 'matrix(' + m.map(x => x.toFixed(5)).join(' ') + ')';
  if (url) svg.appendChild(svgEl('image', { href: url, x: 0, y: 0, width: it.w.toFixed(2), height: it.h.toFixed(2), preserveAspectRatio: 'none', transform: tf }));
  else svg.appendChild(svgEl('rect', { x: 0, y: 0, width: it.w.toFixed(2), height: it.h.toFixed(2), fill: '#F0F0F0', stroke: '#B0B0B0', 'stroke-dasharray': '4 3', transform: tf, class: 'ofd-noimg' }));
}

/* ページを描いて host に足す。返り値はページの要素 (文書の表示と同じ形) */
export async function renderVisio(pages: (() => DrawPage)[], names: string[], host: HTMLElement, urls: OfficeUrls, notes: string[], stale?: () => boolean) {
  const out: { el: HTMLElement }[] = [];
  const made: ImageUrls = new Map();
  for (const n of notes) host.appendChild(htmlEl('div', 'oc-note', n));
  for (let i = 0; i < pages.length; i++) {
    if (stale && stale()) break;
    let dp: DrawPage;
    try { dp = pages[i](); } catch (e) {
      const pg = htmlEl('section', 'ofd-page');
      pg.appendChild(htmlEl('div', 'oc-note', 'ページ「' + names[i] + '」を描けませんでした (' + String((e as Error)?.message || e) + ')。'));
      host.appendChild(pg);
      out.push({ el: pg });
      continue;
    }
    const w = Math.max(16, Math.min(20000, dp.w)), h = Math.max(16, Math.min(20000, dp.h));
    const pg = htmlEl('section', 'ofd-page');
    pg.style.cssText = 'position:relative;overflow:hidden;padding:0;box-sizing:border-box;background:#FFFFFF;width:' + w.toFixed(0) + 'px;height:' + h.toFixed(0) + 'px;min-height:' + h.toFixed(0) + 'px';
    pg.setAttribute('aria-label', 'ページ ' + (i + 1) + ' ' + dp.name);
    const svg = svgEl('svg', { width: w.toFixed(0), height: h.toFixed(0), viewBox: '0 0 ' + w.toFixed(2) + ' ' + h.toFixed(2) });
    svg.style.cssText = 'position:absolute;left:0;top:0;overflow:hidden';
    for (const it of dp.items) drawItem(svg, it, urls, made);
    pg.appendChild(svg);
    if (dp.cut) pg.appendChild(htmlEl('div', 'oc-note', '図形が多いため、このページは途中までを描いています。'));
    host.appendChild(pg);
    out.push({ el: pg });
    if (out.length % 4 === 0) await yieldToMain();
  }
  return out;
}
