// =================================================================================================
// Visio の線の端の矢印の形 (BeginArrow・EndArrow の番号)。座標は大きさ 1 の単位で、先 (線の端) が原点、x の負の側が線の側。
// 番号ごとの形の種類は libvisio (MPL-2.0) の読みを手がかりにした (座標は自前)。知らない番号 (254 の利用者の形も) は塗りの三角。
// =================================================================================================
export type ArrowPart =
  | { kind: 'fill' | 'hollow' | 'line'; path: (string | number)[][] }   // path は [命令, x, y, …]
  | { kind: 'fill' | 'hollow' | 'line'; circle: [number, number, number] };   // 中心 x・y と半径
type Kind = ArrowPart['kind'];

const poly = (kind: Kind, ...p: number[][]): ArrowPart => ({ kind, path: [...p.map((q, i) => [i ? 'L' : 'M', q[0], q[1]]), ...(kind === 'line' ? [] : [['Z']])] });
const circle = (kind: Kind, x: number, r: number): ArrowPart => ({ kind, circle: [x, 0, r] });
const open = (len: number, half: number) => poly('line', [-len, half], [0, 0], [-len, -half]);
const tri = (kind: Kind, len: number, half: number) => poly(kind, [0, 0], [-len, half], [-len, -half]);
const notch = (kind: Kind) => poly(kind, [0, 0], [-1.2, 0.5], [-0.8, 0], [-1.2, -0.5]);                       // 後ろがくぼむ
const bulge = (kind: Kind): ArrowPart => ({ kind, path: [['M', 0, 0], ['L', -0.9, 0.45], ['Q', -1.3, 0, -0.9, -0.45], ['Z']] });   // 後ろがふくらむ
const tick = (x: number) => poly('line', [x, 0.5], [x, -0.5]);
const crow = () => [poly('line', [0, 0.5], [-0.9, 0], [0, -0.5])];                                            // 鳥足 (線の側で 1 点に集まる)

export function arrowShape(n: number): ArrowPart[] {
  switch (n) {
    case 1: return [open(0.7, 0.4)];
    case 3: return [open(1, 0.45)];
    case 4: return [tri('fill', 1.4, 0.45)];
    case 5: return [notch('fill')];
    case 6: return [bulge('fill')];
    case 7: return [{ kind: 'line', path: [['M', -1, 0.55], ['Q', -0.6, 0.1, 0, 0], ['Q', -0.6, -0.1, -1, -0.55]] }];
    case 8: return [{ kind: 'fill', path: [['M', 0, 0], ['L', -1.2, 0.5], ['Q', -0.6, 0, -1.2, -0.5], ['Z']] }];
    case 9: return [poly('line', [-0.35, -0.5], [0.35, 0.5])];
    case 10: return [circle('fill', 0, 0.45)];
    case 11: return [poly('fill', [-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4])];
    case 12: return [open(1.4, 0.45)];
    case 13: return [tri('fill', 1.6, 0.4)];
    case 14: return [tri('hollow', 1.6, 0.4)];
    case 15: return [tri('hollow', 1, 0.45)];
    case 16: return [tri('hollow', 1.4, 0.45)];
    case 17: return [notch('hollow')];
    case 18: return [bulge('hollow')];
    case 19: return [{ kind: 'hollow', path: [['M', 0, 0], ['Q', -0.6, 0.15, -1.1, 0.55], ['L', -1.1, -0.55], ['Q', -0.6, -0.15, 0, 0], ['Z']] }];
    case 20: return [circle('hollow', 0, 0.45)];
    case 21: return [poly('hollow', [-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4])];
    case 22: return [poly('hollow', [0, 0], [-0.7, 0.4], [-1.4, 0], [-0.7, -0.4])];
    case 23: return [poly('line', [-0.85, -0.5], [-0.15, 0.5])];
    case 24: return [tick(-0.5)];
    case 25: return [tick(-0.45), tick(-0.75)];
    case 27: return crow();
    case 28: return [...crow(), tick(-1.1)];
    case 29: return [...crow(), circle('hollow', -1.25, 0.3)];
    case 30: return [tick(-0.45), circle('hollow', -1.05, 0.3)];
    case 35: return [tick(-1.05), circle('fill', -0.45, 0.35)];
    case 41: return [circle('hollow', -0.45, 0.45)];
    case 42: return [circle('fill', -0.45, 0.45)];
    default: return [tri('fill', 1, 0.45)];
  }
}
