// 0.9521 の DGN の円弧の直し (dgn-v7 tightenDgnArcs) と補助線の除き (dgn-v8 dropInfiniteLines) をそのまま写したもの。0.9531 と比べる試験用
import { DGN_INFINITE_LINE } from '../../../src/common/limits';
import { CadArc, CadDocument, CadEntity, CadLine, CadPolyline, ParseWarn, Point2D } from '../../../src/cad-engine/common/model';
type Xy = [number, number];
export function tightenDgnArcs(ents: CadEntity[]) {
  const pts = (a: CadArc) => {
    const c = a.center(), r = a.radius(), n = Math.max(4, Math.ceil((a.endAngle() - a.startAngle()) / 360 * 128)), o: Xy[] = [];
    for (let i = 0; i <= n; i++) { const t = (a.startAngle() + (a.endAngle() - a.startAngle()) * i / n) * Math.PI / 180; o.push([c.x + r * Math.cos(t), c.y + r * Math.sin(t)]); }
    return o;
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { if (Number.isFinite(x) && Number.isFinite(y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } };
  for (const e of ents) {
    if (e instanceof CadArc) for (const p of pts(e)) add(p[0], p[1]);
    else { const b = e.bounds(); add(b.minX, b.minY); add(b.maxX, b.maxY); }
  }
  const m = Math.max(x1 - x0, y1 - y0) * 0.25;   // 普通の円弧は描き方を変えない
  return ents.map(e => {
    if (!(e instanceof CadArc)) return e;
    const b = e.bounds();
    if (b.minX >= x0 - m && b.minY >= y0 - m && b.maxX <= x1 + m && b.maxY <= y1 + m) return e;
    return new CadPolyline(pts(e).map(p => new CadPolyline.Vertex(new Point2D(p[0], p[1]))), false, e.properties());
  });
}
export function dropInfiniteLines(ents: CadEntity[]) {
  // 【変更 0.9501】図形の広がり (範囲の幅と高さの大きいほう) は 1 度だけ求める。0.9491 までは広がりの並びのほか、長い線かを見るたびに
  //   (線でない図形も) 範囲を求め直し、補助線のある図面ではすべての図形の範囲を 3 回求めていた (曲線は頂点を作り直す)
  const size = ents.map(e => { const b = e.bounds(); return Math.max(b.width(), b.height()); });
  // 図形 i が長さ limit を超える線か
  const isLong = (i: number, limit: number) => ents[i] instanceof CadLine && size[i] > limit;
  let top = -Infinity, finite = 0;
  for (const v of size) if (isFinite(v)) { finite++; if (v > top) top = v; }
  if (finite < 2 || !(top > DGN_INFINITE_LINE)) return ents;
  let lim = DGN_INFINITE_LINE;
  const rest = ents.filter((_, i) => !isLong(i, lim));
  if (!rest.length) return ents;
  const bd = new CadDocument({}, {}, {}, rest, [], {}).bounds();
  lim = Math.max(lim, 1000 * Math.max(bd.width(), bd.height()));
  const kept = ents.filter((_, i) => !isLong(i, lim));
  if (kept.length < ents.length) ParseWarn.skip('DGN V8', new Error('無限に伸びた補助線 ' + (ents.length - kept.length) + ' 本は描いていません'));
  return kept;
}
