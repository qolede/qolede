import { imagePlaceholder, svgEl } from '../common/prelude';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { twPx } from '../common/units';
import type { DocImg } from './model';
import { colorrefHex } from '../../common/color';   // 【追加 0.1951】
// -------------------------------------------------------------------------------------------------
// 【追加 0.417】RTF の図形 (\shp・\shpgrp) を読み、用紙の上に重ねて描く
//
// 図形の性質は {\sp{\sn 名前}{\sv 値}} の組 (Office の描画の性質 MS-ODRAW と同じ名前・単位) で書かれている。
// 位置は \shpleft〜\shpbottom (twip) で、横は用紙・余白・段 (\shpbx…)、縦は用紙・余白・段落 (\shpby…) から測る。
// 描くもの: 四角・角の丸い四角・楕円・直線とコネクタ (矢印の先)・かっこ・中かっこ・自由な形 (pVerticies・pSegmentInfo)・
// テキストボックス (中の文字)・図の枠 (pib の図)。グループは中の図形をグループの枠に合わせて広げてから描く。
// 線の色・太さ・破線、塗りの色・塗らない、左右・上下の反転、回転を読む。影・3D・グラデーション・ワードアートは描かない。
// -------------------------------------------------------------------------------------------------

/* 描く図形 1 つ。x・y・w・h は twip (横は bx、縦は by から測る) */
export interface DocShape {
  type: number;
  bx: 'page' | 'margin' | 'column';
  by: 'page' | 'margin' | 'para';
  x: number; y: number; w: number; h: number;
  flipH: boolean; flipV: boolean; rot: number;
  line: { color: string; w: number; dash: number } | null;   // w は px
  fill: string | null;
  path: string | null;                                       // 自由な形 (geo の座標)
  geo: number[];                                             // [左, 上, 右, 下]
  adj: number | null;                                        // 調整値 (角の丸み・かっこの曲がり)
  arrows: [number, number];                                  // [始め, 終わり] の矢印の種類 (0 なし)
  behind: boolean; inCell: boolean; z: number;
  text: string | null; textPt: number; textPad: number[];    // 中の文字・大きさ (pt)・余白 [左, 上, 右, 下] (px)
  img: DocImg | null;
}

/* 読んでいる途中の図形 (\shp・\shpgrp の組 1 つ) */
export interface RtfShapeCtx {
  grp: boolean;
  ctl: Record<string, number | string>;
  props: Record<string, string>;
  children: RtfShapeCtx[];
  text: string; textSz: number;
  img: DocImg | null;
}

const num = (p: Record<string, string>, k: string, d: number) => {   // 図形の値 k の数 (無ければ d)
  const v = p[k];
  if (v === undefined || v === '') return d;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};
// 図形の性質の真偽の値 (無ければ d)
const bool = (p: Record<string, string>, k: string, d: boolean) => (p[k] === undefined ? d : p[k] !== '0' && p[k].toLowerCase() !== 'false');
// 色 (0x00BBGGRR)。上の 1 バイトが 0 でないもの (配色の番号など) は分からないので d
const color = (p: Record<string, string>, k: string, d: string) => {
  const n = num(p, k, -1);
  if (n < 0 || (n >>> 24) !== 0) return d;
  return colorrefHex(n);   // 【変更 0.1951】common/color の colorrefHex (37 回目のレビュー RF2)
};

// 自由な形: pVerticies "8;10;(x,y);…" と pSegmentInfo "2;9;16384;…" (MSOPATHINFO: 上 3 ビットが種類、下 13 ビットが数) を SVG の道筋に
function freeform(p: Record<string, string>): string | null {
  const pts: number[][] = [];
  const v = p.pVerticies || '';
  for (const m of v.matchAll(/\((-?\d+),(-?\d+)\)/g)) pts.push([+m[1], +m[2]]);
  if (!pts.length) return null;
  const segs = (p.pSegmentInfo || '').split(';').slice(2).map(Number).filter(Number.isFinite);
  let d = '', k = 0;
  const pt = () => { const q = pts[Math.min(k++, pts.length - 1)]; return q[0] + ',' + q[1]; };   // 次の点を「x,y」の文字に (足りなければ最後の点)
  if (!segs.length) {   // 区切りが無ければ、点を順に結ぶ
    d = 'M' + pts.map(q => q[0] + ',' + q[1]).join(' L');
    return d;
  }
  for (const s of segs) {
    const kind = (s >> 13) & 7, n = s & 0x1FFF;
    if (kind === 0) for (let i = 0; i < Math.max(1, n); i++) d += ' L' + pt();
    else if (kind === 1) for (let i = 0; i < Math.max(1, n); i++) d += ' C' + pt() + ' ' + pt() + ' ' + pt();
    else if (kind === 2) d += ' M' + pt();
    else if (kind === 3) d += ' Z';
    else if (kind === 4) break;
    // 5 (エスケープ)・6 (区切り) は点を使わない
    if (k > pts.length) break;
  }
  return d.trim() || null;
}

// 組 1 つ (と、グループならその中) を描く図形に。box は図形の枠 (twip)。グループの中は、グループの座標から枠へ写す
export function shapesOf(c: RtfShapeCtx, inherit?: { bx: DocShape['bx']; by: DocShape['by']; behind: boolean; inCell: boolean; z: number }, box?: number[]): DocShape[] {
  const p = c.props, ctl = c.ctl;
  const b = box || [Number(ctl.left) || 0, Number(ctl.top) || 0, Number(ctl.right) || 0, Number(ctl.bottom) || 0];
  // 位置の測り方。\shpbxignore・\shpbyignore のときは posrelh・posrelv (0 余白・1 用紙・2 段/段落・3 文字/行)
  const relH = ['margin', 'page', 'column', 'column'] as const, relV = ['margin', 'page', 'para', 'para'] as const;
  const anch = inherit || {
    bx: ctl.bx === 'ignore' || ctl.bx === undefined ? relH[num(p, 'posrelh', 2)] || 'column' : ctl.bx as DocShape['bx'],
    by: ctl.by === 'ignore' || ctl.by === undefined ? relV[num(p, 'posrelv', 2)] || 'para' : ctl.by as DocShape['by'],
    behind: Number(ctl.below) === 1 || bool(p, 'fBehindDocument', false),
    inCell: bool(p, 'fLayoutInCell', true),
    z: Number(ctl.z) || 0
  };
  if (bool(p, 'fHidden', false)) return [];
  if (c.grp) {
    // グループの座標 (groupLeft〜groupBottom) をグループの枠 b に写す
    const gl = num(p, 'groupLeft', 0), gt = num(p, 'groupTop', 0), gr = num(p, 'groupRight', 20000), gb = num(p, 'groupBottom', 20000);
    const sx = (b[2] - b[0]) / ((gr - gl) || 1), sy = (b[3] - b[1]) / ((gb - gt) || 1);
    const out: DocShape[] = [];
    for (const ch of c.children) {
      const q = ch.props;
      const r = [num(q, 'relLeft', 0), num(q, 'relTop', 0), num(q, 'relRight', 0), num(q, 'relBottom', 0)];
      out.push(...shapesOf(ch, anch, [b[0] + (r[0] - gl) * sx, b[1] + (r[1] - gt) * sy, b[0] + (r[2] - gl) * sx, b[1] + (r[3] - gt) * sy]));
    }
    return out;
  }
  const type = num(p, 'shapeType', 1);
  const fLine = bool(p, 'fLine', true);
  const lineW = num(p, 'lineWidth', 9525) / 9525;   // EMU → px
  const dash = num(p, 'lineDashing', 0);
  const isLine = type === 20 || (type >= 32 && type <= 40);
  const fFilled = bool(p, 'fFilled', !isLine && type !== 0);
  const s: DocShape = {
    type, bx: anch.bx, by: anch.by, x: Math.min(b[0], b[2]), y: Math.min(b[1], b[3]), w: Math.abs(b[2] - b[0]), h: Math.abs(b[3] - b[1]),
    flipH: bool(p, 'fFlipH', false) || bool(p, 'fRelFlipH', false), flipV: bool(p, 'fFlipV', false) || bool(p, 'fRelFlipV', false),
    rot: num(p, 'rotation', 0) / 65536,
    line: fLine ? { color: color(p, 'lineColor', '#000000'), w: Math.max(0.5, lineW), dash } : null,
    fill: fFilled ? color(p, 'fillColor', '#ffffff') : null,
    path: type === 0 ? freeform(p) : null,
    geo: [num(p, 'geoLeft', 0), num(p, 'geoTop', 0), num(p, 'geoRight', 21600), num(p, 'geoBottom', 21600)],
    adj: p.adjustValue !== undefined ? num(p, 'adjustValue', 0) : null,
    arrows: [num(p, 'lineStartArrowhead', 0), num(p, 'lineEndArrowhead', 0)],
    behind: anch.behind, inCell: anch.inCell, z: anch.z,
    text: c.text || null, textPt: c.textSz ? c.textSz / 2 : 10.5,
    textPad: [num(p, 'dxTextLeft', 91440), num(p, 'dyTextTop', 45720), num(p, 'dxTextRight', 91440), num(p, 'dyTextBottom', 45720)].map(v => v / 9525),
    img: c.img
  };
  if (num(p, 'fillOpacity', 65536) === 0) s.fill = null;
  return [s];
}

// 図形 1 つを用紙に重ねる。para は図形を置いた段落、indL はその段落の左の字下げ (px)。
// 縦を段落から測る図形は段落の中に置く (段落を基準にすれば、画面に出す前でも位置が決まる)。用紙・余白から測る図形は用紙に置く。
// 横は、段落の中に置くときは段落の左端 (余白 + 字下げ。表のセルの中ならセルの左端 + 字下げ) から引き戻して測る
export function drawShape(s: DocShape, para: HTMLElement, page: HTMLElement, marginPx: { l: number; t: number }, indL: number) {
  const inPara = s.by === 'para';
  // 表のセルの中の段落: セルの左端 (td の data-x。余白から測った px)。fLayoutInCell の図形はセルから、ほかは余白・用紙から測る
  const cell = para.closest('td') as HTMLElement | null;
  const cellX = cell ? parseFloat(cell.dataset.x || '0') || 0 : 0;
  const fromCell = !!cell && s.inCell && s.bx !== 'page';
  const x0 = inPara ? (fromCell ? 0 : -cellX - (s.bx === 'page' ? marginPx.l : 0)) - indL : (s.bx === 'page' ? 0 : marginPx.l);
  // 【追加 0.423】用紙・余白から測る図形は、段落のある「ページ」の高さまで下げる。renderDoc は高さでは改ページしないので、
  //   Word が自分で改ページした文書では 1 つの用紙が何ページ分にも伸び、0.417〜0.421 では 2 ページ目以降の段落の図形も
  //   1 ページ目の上に出ていた。段落の上端が用紙 1 枚の高さ (minHeight) の何枚分の所にあるかで数える (原本の改ページの位置とは
  //   少しずれる)。表のセルの中の段落は、表を組み終えるまで用紙に入っていないので 0 枚目のまま
  let pageTop = 0;
  if (!inPara && para.isConnected && page.contains(para)) {
    let top = 0;
    for (let e: HTMLElement | null = para; e && e !== page; e = e.offsetParent as HTMLElement | null) top += e.offsetTop;
    const pgH = parseFloat(page.style.minHeight) || 0;
    if (pgH > 0 && top > 0) pageTop = Math.floor(top / pgH) * pgH;
  }
  const y0 = inPara ? 0 : pageTop + (s.by === 'page' ? 0 : marginPx.t);
  const L = x0 + twPx(s.x), T = y0 + twPx(s.y), W = Math.max(1, twPx(s.w)), H = Math.max(1, twPx(s.h));
  const box = htmlEl('div', 'ofd-shape');
  box.style.cssText = `left:${L.toFixed(2)}px;top:${T.toFixed(2)}px;width:${W.toFixed(2)}px;height:${H.toFixed(2)}px;z-index:${s.behind ? -1 : 2}`;
  const tf: string[] = [];
  if (s.rot) tf.push(`rotate(${s.rot}deg)`);
  if (s.flipH && !isLineType(s.type)) tf.push('scaleX(-1)');
  if (s.flipV && !isLineType(s.type)) tf.push('scaleY(-1)');
  if (tf.length) box.style.transform = tf.join(' ');
  if (s.img) {
    if (s.img.url) {
      const img = htmlEl('img');
      img.alt = '';
      img.src = s.img.url;
      img.style.cssText = 'width:100%;height:100%;display:block';
      box.appendChild(img);
    } else box.appendChild(imagePlaceholder(s.img.kind, W, H));
  }
  const svg = shapeSvg(s, W, H);
  if (svg) box.appendChild(svg);
  if (s.text) {
    const t = htmlEl('div', 'ofd-shape-text', s.text);
    t.style.cssText = `padding:${s.textPad.map(v => v.toFixed(1) + 'px').join(' ')};font-size:${s.textPt}pt`;
    box.appendChild(t);
  }
  if (inPara) { para.style.position = 'relative'; para.appendChild(box); } else page.appendChild(box);
}
// 線の図形の種類か (20 は線、32〜40 はコネクタ)
const isLineType = (t: number) => t === 20 || (t >= 32 && t <= 40);

// RTF の図形 (\shp) の線と塗りを SVG にする (四角・円・線・折れ線など)。線も塗りも無ければ描かない
function shapeSvg(s: DocShape, W: number, H: number): SVGSVGElement | null {
  if (!s.line && !s.fill) return null;
  // 【変更 0.860】式を、していることのとおりに書き直した (動きは同じ)。0.859 までの「s.type === 75 || s.type === 202 && !s.line && !s.fill」は、&& が先に結び付き、
  //   後ろ半分は上の行で済んでいるので、「図の枠 (75) は描かない」だけが働いていた (0.418 のレビュー R5)。図の枠の線は、RTF では線の既定が「あり」なので、
  //   描くと線を指定していない図の全部に枠が付く。描かないままにする。
  if (s.type === 75) return null;
  const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'ofd-shape-svg' });
  const lw = s.line ? s.line.w : 0;
  const style = (e: SVGElement, closed: boolean) => {   // 塗りと線を要素に付ける
    e.setAttribute('fill', closed && s.fill ? s.fill : 'none');
    if (s.line) {
      e.setAttribute('stroke', s.line.color);
      e.setAttribute('stroke-width', String(lw));
      const d = ({ 1: [4, 3], 2: [1, 1], 3: [4, 3, 1, 3], 4: [4, 3, 1, 3, 1, 3], 5: [8, 3], 6: [8, 3], 7: [8, 3, 1, 3], 8: [8, 3, 1, 3, 1, 3], 9: [3, 1], 10: [1, 1] } as Record<number, number[]>)[s.line.dash];
      if (d) e.setAttribute('stroke-dasharray', d.map(v => v * Math.max(1, lw)).join(' '));
    } else e.setAttribute('stroke', 'none');
    e.setAttribute('vector-effect', 'non-scaling-stroke');
    return e;
  };
  const add = (tag: 'path' | 'rect' | 'ellipse' | 'line', attrs: Record<string, string | number>, closed: boolean) => {   // 図形を 1 つ足す
    const e = svgEl(tag, attrs);
    svg.appendChild(style(e, closed));
    return e;
  };
  const t = s.type;
  if (isLineType(t)) {
    let [x1, y1, x2, y2] = [0, 0, W, H];
    if (s.flipH) [x1, x2] = [x2, x1];
    if (s.flipV) [y1, y2] = [y2, y1];
    const ln = add('line', { x1, y1, x2, y2 }, false);
    if (s.line && (s.arrows[0] || s.arrows[1])) {
      const defs = svgEl('defs');
      const mk = (id: string) => {   // 矢印の頭の印を作る
        const m = svgEl('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse', markerUnits: 'strokeWidth' });
        const p = svgEl('path', { d: 'M0,0 L10,5 L0,10 Z', fill: s.line!.color });
        m.appendChild(p);
        return m;
      };
      const id = 'ofdarr' + Math.random().toString(36).slice(2, 9);
      defs.appendChild(mk(id));
      svg.insertBefore(defs, svg.firstChild);
      if (s.arrows[1]) ln.setAttribute('marker-end', `url(#${id})`);
      if (s.arrows[0]) ln.setAttribute('marker-start', `url(#${id})`);
    }
    svg.setAttribute('overflow', 'visible');
    return svg;
  }
  const r = Math.min(W, H);
  // 調整値 (指定が無ければ d) を 1 を 21600 とした割合に
  const adj = (d: number) => (s.adj === null ? d : s.adj) / 21600;
  switch (t) {
    case 0:
      if (s.path) {
        const [gl, gt, gr, gb] = s.geo;
        svg.setAttribute('viewBox', `${gl} ${gt} ${(gr - gl) || 1} ${(gb - gt) || 1}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        add('path', { d: s.path }, /Z/.test(s.path));
      }
      break;
    case 2: add('rect', { x: lw / 2, y: lw / 2, width: Math.max(0, W - lw), height: Math.max(0, H - lw), rx: r * adj(3600) }, true); break;
    case 3: add('ellipse', { cx: W / 2, cy: H / 2, rx: Math.max(0, W / 2 - lw / 2), ry: Math.max(0, H / 2 - lw / 2) }, true); break;
    case 85: case 86: {   // 左かっこ・右かっこ
      const ry = Math.min(H / 2, H * adj(1800));
      const xr = t === 85 ? W : 0, xl = t === 85 ? 0 : W;
      add('path', { d: `M${xr},0 Q${xl},0 ${xl},${ry} L${xl},${H - ry} Q${xl},${H} ${xr},${H}` }, false);
      break;
    }
    case 185: {   // かっこの組
      const ry = Math.min(H / 2, r * adj(3600)), rx = Math.min(W / 2, ry);
      add('path', { d: `M${rx},0 Q0,0 0,${ry} L0,${H - ry} Q0,${H} ${rx},${H} M${W - rx},0 Q${W},0 ${W},${ry} L${W},${H - ry} Q${W},${H} ${W - rx},${H}` }, false);
      break;
    }
    case 87: case 88: case 186: {   // 中かっこ
      const brace = (x0: number, x1: number) => {   // x0 が開く側、x1 が尖る側
        const m = (x0 + x1) / 2, q = H / 4;
        return `M${x0},0 Q${m},0 ${m},${q * 0.5} L${m},${H / 2 - q * 0.5} Q${m},${H / 2} ${x1},${H / 2} Q${m},${H / 2} ${m},${H / 2 + q * 0.5} L${m},${H - q * 0.5} Q${m},${H} ${x0},${H}`;
      };
      const d = t === 87 ? brace(W, 0) : t === 88 ? brace(0, W) : brace(W * 0.15, 0) + ' ' + brace(W * 0.85, W);
      add('path', { d }, false);
      break;
    }
    default:   // 四角 (1)・テキストボックス (202)・分からない形は四角で
      add('rect', { x: lw / 2, y: lw / 2, width: Math.max(0, W - lw), height: Math.max(0, H - lw) }, true);
  }
  return svg;
}
