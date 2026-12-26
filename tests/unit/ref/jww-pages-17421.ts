// 【追加 0.17421】用紙の割り付けの新しい決まり (rust/kernels の jww_pages.rs の origin_sheet・frame_outside・CELL_MIN) を、別に TypeScript で書いたもの。
// 控え (jww-9851-ts.ts・jww-pages-9511.ts) に足して、部品と同じ用紙になるかを乱数の図面で比べる
import { CadEntity, CadLine, PaperLayout } from '../../../src/cad-engine/model';

/* 原点の用紙の外に、用紙の枠らしい形 (横線の両端に縦線が付く) があるか */
function frameOutside(es: CadEntity[], w: number, h: number): boolean {
  const ls = es.filter((e): e is CadLine => e instanceof CadLine).map(e => ({ x1: e.startPt.x, y1: e.startPt.y, x2: e.endPt.x, y2: e.endPt.y }));
  const vs = ls.filter(l => Math.abs(l.x2 - l.x1) < 1 && Math.abs(l.y2 - l.y1) >= h * 0.6 && Math.abs(l.y2 - l.y1) <= h * 1.5);
  const hs = ls.filter(l => !(Math.abs(l.x2 - l.x1) < 1 && Math.abs(l.y2 - l.y1) >= h * 0.6 && Math.abs(l.y2 - l.y1) <= h * 1.5) && Math.abs(l.y2 - l.y1) < 1 && Math.abs(l.x2 - l.x1) >= w * 0.6 && Math.abs(l.x2 - l.x1) <= w * 1.5);
  const mids = (x: number, y: number) => vs.flatMap(v => [[v.x1, v.y1], [v.x2, v.y2]].filter(([a, b]) => Math.abs(a - x) <= 2 && Math.abs(b - y) <= 2).map(() => (v.y1 + v.y2) / 2));
  return hs.some(l => {
    const y = (l.y1 + l.y2) / 2, a = Math.min(l.x1, l.x2), b = Math.max(l.x1, l.x2), right = mids(b, y);
    return mids(a, y).some(m => (Math.abs((a + b) / 2) > w / 2 || Math.abs(m) > h / 2) && right.some(q => Math.abs(q - m) <= 2));
  });
}
/* 図面の用紙は原点を中心にした 1 枚か (es は見える図形) */
export function originSheet(es: CadEntity[], w: number, h: number): boolean {
  const inside = es.filter(e => { const b = e.bounds(); return b.minX >= -w * 0.52 && b.maxX <= w * 0.52 && b.minY >= -h * 0.52 && b.maxY <= h * 0.52; }).length;
  if (!es.length) return false;
  if (inside === es.length) return true;
  return inside >= es.length * 0.8 && (es.length - inside < 20 || !frameOutside(es, w, h));
}
/* 決まった升目のうち、中心の入る見える図形が 5 個に届かない升目を捨てる (全部そうなら捨てない) */
export function dropThin(lays: PaperLayout[], seen: (e: CadEntity) => boolean): PaperLayout[] {
  const keep = lays.filter(l => {
    const f = l.frameBds!;
    return l.entitiesArr.filter(e => { const b = e.bounds(), x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2; return seen(e) && x >= f.minX && x < f.maxX && y >= f.minY && y < f.maxY; }).length >= 5;
  });
  return keep.length ? keep : lays;
}
