// =================================================================================================
// Visio の図形集 (ステンシル) の一覧。ページに図形が無くマスター (図形の見本) があるとき、
// 見本の絵と名前を格子に並べたページにする。絵は図面と同じ並べ方 (layoutPage) で作り、枠に合わせて縮める。
// =================================================================================================
import { layoutPage } from './model';
import type { DrawItem, DrawPage, DrawText, LayoutOpts, Matrix2D, VDoc, VMaster, VPage } from './model';
import { strokeBox } from './render';

export const STENCIL_COLS = 4, STENCIL_ROWS = 6;
const CELL_W = 190, CELL_H = 170, PAD = 20;                    // 1 つの枠と紙の余白 (px)
const PIC_W = 160, PIC_H = 116, PIC_TOP = 8, NAME_TOP = 130;   // 絵の枠と名前の位置
const MAX_UP = 2;                                              // 小さい見本を大きくする倍率の上限

/* 一覧に出すマスター。絵にできる図形が無くても、名前があれば名前だけ出す */
export const stencilMasters = (doc: VDoc) => [...doc.masters.values()].filter(m => !m.hidden && (m.shapes.length || m.name || m.icon));

/* 描く物を囲む範囲 [左, 上, 右, 下]。何も無ければ null */
export function itemsBox(items: DrawItem[]): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const it of items) {
    if (it.kind === 'path') {
      const b = strokeBox(it.d, 0);
      if (b) { add(b.x, b.y); add(b.x + b.width, b.y + b.height); }
    } else if (it.kind === 'text') {
      add(it.x, it.y); add(it.x + it.w, it.y + it.h);
    } else if (it.kind === 'image') {
      const [a, b, c, d, e, f] = it.m;
      for (const [x, y] of [[0, 0], [it.w, 0], [0, it.h], [it.w, it.h]]) add(a * x + c * y + e, b * x + d * y + f);
    }
  }
  return x1 >= x0 && y1 >= y0 ? [x0, y0, x1, y1] : null;
}

function label(text: string, x: number, y: number): DrawText {
  return {
    kind: 'text', x, y, w: CELL_W - 10, h: CELL_H - NAME_TOP, angle: 0, valign: 0, margin: [0, 0, 0, 0], bg: null, bgOpacity: 1, vertical: false, tabStep: 48, tabs: [],
    paras: [{ align: 1, indent: [0, 0, 0], space: [0, 0, -1.2], bullet: null, runs: [{ text, size: 12, color: '#000000', bold: false, italic: false, underline: false, font: null, deco: 0, pos: 0, scale: 1, spacing: 0, asian: null }] }],
  };
}

/* マスター 1 つを枠 (左上 left, top) に置く描く物 */
function masterItems(doc: VDoc, m: VMaster, i: number, left: number, top: number, opts: LayoutOpts): { items: DrawItem[]; cut: boolean } {
  const page: VPage = { id: -1 - i, name: m.name, background: false, backPage: null, cells: new Map(), sections: new Map(), shapes: m.shapes };
  const d = layoutPage(doc, page, opts);
  const box = itemsBox(d.items);
  const items: DrawItem[] = [label(m.name || '図形 ' + (i + 1), left + 5, top + NAME_TOP)];
  // ファイルに入っているアイコン (32 または 64 点) を大きくした絵
  const icon = (): DrawItem | undefined => {
    if (!m.icon) return undefined;
    const size = 32 * MAX_UP;
    return { kind: 'image', bytes: m.icon, imgKind: m.icon[0] === 0 ? 'ico' : 'svg', m: [1, 0, 0, 1, left + (CELL_W - size) / 2, top + PIC_TOP + (PIC_H - size) / 2], w: size, h: size };
  };
  const alt = icon();
  if (box) {
    const [x0, y0, x1, y1] = box;
    const k = Math.min(MAX_UP, PIC_W / Math.max(x1 - x0, 1), PIC_H / Math.max(y1 - y0, 1));
    const tf: Matrix2D = [k, 0, 0, k, left + CELL_W / 2 - k * (x0 + x1) / 2, top + PIC_TOP + PIC_H / 2 - k * (y0 + y1) / 2];
    // 画像が絵にできず、点線の枠が見本の半分以上を占めるときは、描く側でアイコンに替える
    items.push({ kind: 'group', m: tf, items: d.items, fallback: alt && { item: alt, area: (x1 - x0) * (y1 - y0) / 2 } });
  } else if (alt) items.push(alt);   // 図形を描けないマスター
  return { items, cut: d.cut };
}

/* 一覧のページ (名前と、描くときに作る関数) */
export function stencilPages(doc: VDoc, opts: LayoutOpts): { names: string[]; pages: (() => DrawPage)[] } {
  const masters = stencilMasters(doc), per = STENCIL_COLS * STENCIL_ROWS;
  const names: string[] = [], pages: (() => DrawPage)[] = [];
  for (let from = 0; from < masters.length; from += per) {
    const part = masters.slice(from, from + per);
    const name = '図形の一覧 ' + (from + 1) + '〜' + (from + part.length);
    names.push(name);
    pages.push(() => {
      const items: DrawItem[] = [];
      let cut = false;
      part.forEach((m, n) => {
        const r = masterItems(doc, m, from + n, PAD + (n % STENCIL_COLS) * CELL_W, PAD + Math.floor(n / STENCIL_COLS) * CELL_H, opts);
        items.push(...r.items);
        cut ||= r.cut;
      });
      return { name, w: PAD * 2 + STENCIL_COLS * CELL_W, h: PAD * 2 + Math.ceil(part.length / STENCIL_COLS) * CELL_H, items, cut };
    });
  }
  return { names, pages };
}
