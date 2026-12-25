// =================================================================================================
// 【追加 0.3502】Visio の図面のページ (model.ts の DrawPage) を、ページ 1 枚ずつ用紙の形の SVG にして描く。
// 文書と同じ表示 (section.ofd-page を縦に並べる) に乗せるので、拡大・縮小・印刷・縮小画像・本文で探す はほかの文書と同じ。
// ・文字は SVG の text (選べて探せる)。枠の幅で折り返す (幅は canvas の measureText で測る。無ければ文字の種類で見積もる)。
// ・貼った画像は PNG・JPEG などはそのまま、EMF・WMF は一太郎・RTF と同じ読み取り (Jtd.emfSvg・wmfSvg) で SVG にして貼る。
// =================================================================================================
import { htmlEl } from '../../common/html';
import { EMF_RECORDS_RTF } from '../../common/limits';
import { IMG_MIME, svgEl } from '../prelude';
import type { OfficeUrls } from '../prelude';
import { Jtd } from '../jtd';
import type { DrawItem, DrawPage, DrawText } from './model';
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
const fontCss = (r: DrawText['paras'][number]['runs'][number]) =>   // 文字の書体の CSS
  (r.italic ? 'italic ' : '') + (r.bold ? 'bold ' : '') + r.size.toFixed(2) + 'px ' + (r.font ? '"' + r.font.replace(/["\\]/g, '') + '",' : '') + FONT_FALLBACK;

/** 段落を枠の幅で行に分ける (行 = 続きの並び) */
function wrapPara(p: DrawText['paras'][number], width: number) {
  type Piece = { text: string; r: DrawText['paras'][number]['runs'][number]; w: number };   // 同じ書式の文字の切れ端 (w は幅)
  const lines: { pieces: Piece[]; w: number; h: number }[] = [];
  let line: Piece[] = [], lw = 0, lh = 0;
  const push = () => { lines.push({ pieces: line, w: lw, h: lh || (p.runs[0]?.size ?? 12) }); line = []; lw = 0; lh = 0; };   // 今の行を閉じる
  for (const r of p.runs) {
    const font = fontCss(r);
    // 英数字は語ごと、日本語は 1 字ずつ折り返せる
    const toks = r.text.match(/[A-Za-z0-9\u00C0-\u024F.,:;!?'"()\-]+\s*|\s+|[^]/gu) || [];
    for (const t of toks) {
      const tw = measure(t, font, r.size);
      if (lw + tw > width && line.length && width > r.size) push();
      const last = line[line.length - 1];
      if (last && last.r === r) { last.text += t; last.w += tw; } else line.push({ text: t, r, w: tw });
      lw += tw;
      lh = Math.max(lh, r.size);
    }
  }
  if (line.length || !lines.length) push();
  return lines;
}
// 文字の枠を行に分け、縦の揃えと回転を付けて SVG の text にする
function drawText(svg: SVGSVGElement, t: DrawText) {
  const innerW = Math.max(1, t.w - t.margin[0] - t.margin[1]);
  const lines = t.paras.flatMap(p => wrapPara(p, innerW).map(l => ({ ...l, align: p.align })));
  const total = lines.reduce((a, l) => a + l.h * 1.2, 0);
  const innerH = t.h - t.margin[2] - t.margin[3];
  let y = t.margin[2] + (t.valign === 0 ? 0 : t.valign === 2 ? innerH - total : (innerH - total) / 2);
  const g = svgEl('g', { transform: 'translate(' + t.x.toFixed(2) + ' ' + t.y.toFixed(2) + ') rotate(' + (t.angle * 180 / Math.PI).toFixed(3) + ')' });
  for (const l of lines) {
    y += l.h * 0.95;
    const x = t.margin[0] + (l.align === 0 ? 0 : l.align === 2 ? innerW - l.w : (innerW - l.w) / 2);
    const te = svgEl('text', { x: x.toFixed(2), y: y.toFixed(2), 'xml:space': 'preserve' });
    for (const pc of l.pieces) {
      const ts = svgEl('tspan', {
        fill: pc.r.color, 'font-size': pc.r.size.toFixed(2), 'font-family': (pc.r.font ? '"' + pc.r.font.replace(/["\\]/g, '') + '",' : '') + FONT_FALLBACK,
        'font-weight': pc.r.bold ? 'bold' : null, 'font-style': pc.r.italic ? 'italic' : null, 'text-decoration': pc.r.underline ? 'underline' : null,
      });
      ts.textContent = pc.text;
      te.appendChild(ts);
    }
    g.appendChild(te);
    y += l.h * 0.25;
  }
  svg.appendChild(g);
}
/** EMF・WMF を SVG の画像の URL に (読めなければ null) */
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
    v = Jtd.wmfSvg(wrap);
  }
  if (!v || urls.closed) return null;
  const u = URL.createObjectURL(new Blob([v.svg], { type: IMG_MIME.svg }));
  urls.push(u);
  return u;
}
let paintSeq = 0;   // 塗りの定義の id の続き番号 (1 つの画面に図面が並んでも重ならない)
/** 【追加 0.16704】グラデーション・模様の定義を足し、fill に書く値を返す (形は vsd_layout.rs の paint_of の注釈) */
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
// 描く部品 1 つ (path・画像・文字) を SVG に足す
function drawItem(svg: SVGSVGElement, it: DrawItem, urls: OfficeUrls) {
  if (it.kind === 'path') {
    const paint = it.fill && it.paint ? paintDef(svg, it.paint, it.fill, it.fillOpacity) : null;
    const p = svgEl('path', {
      d: it.d, fill: paint || it.fill || 'none', 'fill-opacity': !paint && it.fill && it.fillOpacity < 1 ? it.fillOpacity.toFixed(3) : null, 'fill-rule': 'evenodd',
      stroke: it.stroke || 'none', 'stroke-width': it.stroke ? it.width.toFixed(2) : null, 'stroke-opacity': it.stroke && it.strokeOpacity < 1 ? it.strokeOpacity.toFixed(3) : null,
      'stroke-dasharray': it.dash, 'stroke-linejoin': 'round', 'stroke-linecap': it.dash ? 'butt' : 'round',
    });
    svg.appendChild(p);
    for (const a of it.arrows) {
      const s = a.size, c = Math.cos(a.ang), n = Math.sin(a.ang);
      const pt = (dx: number, dy: number) => (a.x + dx * c - dy * n).toFixed(2) + ' ' + (a.y + dx * n + dy * c).toFixed(2);   // 回転した座標の点を文字に
      svg.appendChild(svgEl('path', { d: 'M' + pt(0, 0) + 'L' + pt(-s, s * 0.45) + 'L' + pt(-s, -s * 0.45) + 'Z', fill: it.stroke || '#000000', 'fill-opacity': it.strokeOpacity < 1 ? it.strokeOpacity.toFixed(3) : null }));
    }
    return;
  }
  if (it.kind === 'text') { drawText(svg, it); return; }
  let url: string | null = null;
  if (IMG_MIME[it.imgKind] && !urls.closed) {
    url = URL.createObjectURL(new Blob([it.bytes as Uint8Array<ArrayBuffer>], { type: IMG_MIME[it.imgKind] }));
    urls.push(url);
  } else if (it.imgKind === 'emf' || it.imgKind === 'wmf') url = metafileUrl(it.bytes, it.imgKind, it.w, it.h, urls);
  const m = it.m;
  const tf = 'matrix(' + m.map(x => x.toFixed(5)).join(' ') + ')';
  if (url) svg.appendChild(svgEl('image', { href: url, x: 0, y: 0, width: it.w.toFixed(2), height: it.h.toFixed(2), preserveAspectRatio: 'none', transform: tf }));
  else svg.appendChild(svgEl('rect', { x: 0, y: 0, width: it.w.toFixed(2), height: it.h.toFixed(2), fill: '#F0F0F0', stroke: '#B0B0B0', 'stroke-dasharray': '4 3', transform: tf }));
}

/** ページを描いて host に足す。返り値はページの要素 (文書の表示と同じ形) */
export async function renderVisio(pages: (() => DrawPage)[], names: string[], host: HTMLElement, urls: OfficeUrls, notes: string[], stale?: () => boolean) {
  const out: { el: HTMLElement }[] = [];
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
    for (const it of dp.items) drawItem(svg, it, urls);
    pg.appendChild(svg);
    if (dp.cut) pg.appendChild(htmlEl('div', 'oc-note', '図形が多いため、このページは途中までを描いています。'));
    host.appendChild(pg);
    out.push({ el: pg });
    if (out.length % 4 === 0) await yieldToMain();
  }
  return out;
}
