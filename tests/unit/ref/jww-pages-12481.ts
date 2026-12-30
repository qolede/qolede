// 【追加 0.12481】用紙の割り付けの新しい決まり (rust/kernels の jww_pages.rs の origin_sheet・frame_outside・CELL_MIN) を、別に TypeScript で書いたもの。
// 控え (jww-9851-ts.ts・jww-pages-9511.ts) に足して、部品と同じ用紙になるかを乱数の図面で比べる
import { Bounds2D, CadEntity, CadLine, PaperLayout } from '../../../src/cad-engine/common/model';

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
/* 図面の用紙は原点を中心にした 1 枚か (es は見える図形、split は今までの分け方の用紙) */
export function originSheet(es: CadEntity[], w: number, h: number, split: () => PaperLayout[]): boolean {
  const bs = es.map(e => e.bounds());
  const out = bs.filter(b => !(b.minX >= -w * 0.52 && b.maxX <= w * 0.52 && b.minY >= -h * 0.52 && b.maxY <= h * 0.52));
  const inside = es.length - out.length;
  if (!es.length) return false;
  if (inside === es.length) return true;
  if (inside < es.length * 0.8 || frameOutside(es, w, h)) return false;
  const span = (list: typeof bs) => [Math.max(...list.map(b => b.maxX)) - Math.min(...list.map(b => b.minX)), Math.max(...list.map(b => b.maxY)) - Math.min(...list.map(b => b.minY))];
  const [sw, sh] = [bs.reduce((m, b) => Math.max(m, b.maxX), -Infinity) - bs.reduce((m, b) => Math.min(m, b.minX), Infinity), bs.reduce((m, b) => Math.max(m, b.maxY), -Infinity) - bs.reduce((m, b) => Math.min(m, b.minY), Infinity)];
  if (sw <= w * 1.1 && sh <= h * 1.1) return true;
  // 今までの分け方のどれかの用紙に、原点の用紙の外の図形が 20 個以上、縦横とも用紙の半分以上に広がっていれば、別の用紙がある
  return !split().some(l => {
    if (added.has(l)) return false;
    const f = l.frameBds!;
    const list = out.filter(b => { const x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2; return b.maxX - b.minX <= w * 1.5 && b.maxY - b.minY <= h * 1.5 && x >= f.minX && x < f.maxX && y >= f.minY && y < f.maxY; });
    if (list.length < 20) return false;
    const [a, c] = span(list);
    return a >= w * 0.5 && c >= h * 0.5;
  });
}
/* 何枚かに分けたとき、原点の用紙の中の見える図形の 20 個以上かつ 2 割以上がどの用紙にも入っていなければ、原点の用紙を先頭に足す */
const added = new WeakSet<PaperLayout>();
export function addOrigin(lays: PaperLayout[], seen: (e: CadEntity) => boolean, es: CadEntity[], w: number, h: number): PaperLayout[] {
  if (!lays.length) return lays;
  const mids = es.filter(seen).map(e => { const b = e.bounds(); return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]; }).filter(([x, y]) => Math.abs(x) <= w / 2 && Math.abs(y) <= h / 2);
  const lost = mids.filter(([x, y]) => !lays.some(l => { const f = l.frameBds!; return x >= f.minX && x <= f.maxX && y >= f.minY && y <= f.maxY; })).length;
  if (lost < 20 || lost < mids.length * 0.2) return lays;
  const box = () => new Bounds2D(-w / 2, -h / 2, w / 2, h / 2);
  const page = new PaperLayout(es.filter(e => { const b = e.bounds(); return b.maxX >= -w / 2 && b.minX <= w / 2 && b.maxY >= -h / 2 && b.minY <= h / 2; }), box(), box(), [], w, h, 0);
  added.add(page);
  return [page, ...lays];
}
/* 決まった升目のうち、中心の入る見える図形が 5 個に届かない升目を捨てる (全部そうなら捨てない) */
export function dropThin(lays: PaperLayout[], seen: (e: CadEntity) => boolean, es: CadEntity[], w: number, h: number): PaperLayout[] {
  if (frameOutside(es.filter(seen), w, h)) return lays;   // 外に用紙の枠があれば捨てない
  const keep = lays.filter(l => {
    const f = l.frameBds!;
    return l.entitiesArr.filter(e => { const b = e.bounds(), x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2; return seen(e) && x >= f.minX && x < f.maxX && y >= f.minY && y < f.maxY; }).length >= 5;
  });
  return keep.length ? keep : lays;
}
