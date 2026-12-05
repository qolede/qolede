// 【追加 0.1047】図面で測った点から、距離・延長・面積の文を作る (app/formats/cad/cad-measure。使う人の目で通しで使った確認_1011 の #10)。
//   pts は図面の座標。scale は縮尺の分母 (0 は図面の値のまま)。paperMm は座標が用紙の mm (SXF) か。
//   縮尺があるときは、図面の値 × 分母 を mm とみて m・m² で出す (SXF でない図面は、図面の単位が mm のときだけ正しい。そう書き添える)
export function polyLength(pts: [number, number][], closed = false): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (closed && pts.length >= 3) s += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  return s;
}
export function polyArea(pts: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; s += x1 * y2 - x2 * y1; }
  return Math.abs(s) / 2;
}
const num = (v: number, d = 3) => v.toLocaleString('ja-JP', { maximumFractionDigits: d });
export function measureText(pts: [number, number][], scale: number, paperMm: boolean): string[] {
  if (pts.length < 2) return [pts.length ? '次の点を押してください' : '1 つ目の点を押してください'];
  const unit = paperMm ? 'mm (用紙の上)' : '(図面の単位)';
  const len = (v: number) => (scale ? num(v * scale / 1000) + ' m' : num(v) + ' ' + unit);
  const area = (v: number) => (scale ? num(v * scale * scale / 1000 / 1000) + ' m²' : num(v) + ' ' + (paperMm ? 'mm² (用紙の上)' : '(図面の単位の 2 乗)'));
  const n = pts.length, a = pts[n - 2], b = pts[n - 1];
  const out = ['距離 (最後の 2 点): ' + len(Math.hypot(b[0] - a[0], b[1] - a[1]))];
  if (n >= 3) {
    out.push('延長 (' + n + ' 点をつないだ長さ): ' + len(polyLength(pts)));
    out.push('面積 (' + n + ' 点で囲んだ所): ' + area(polyArea(pts)) + '・周の長さ ' + len(polyLength(pts, true)));
  }
  if (scale && !paperMm) out.push('※ 縮尺は、図面の単位が mm のときの実長です');
  return out;
}
