// 【追加】Excel 5.0 / 95 (BIFF5) のシートの図形は、MsoDrawing でなく OBJ の記録だけで持つ。線・四角・楕円・文字の箱・ボタンを描き、
// ほかの種類 (図・グラフなど) は名前を書いた箱にする。並びは LibreOffice の xiescher.cxx (ImplReadObj5) の読み方を参考に自前で書いた。
import type { XlDrawing } from '../ooxml/xlsx';

const HIDDEN = 0x0100, GROUP = 0, LINE = 1, RECT = 2, OVAL = 3, CHART = 5, TEXT = 6, BUTTON = 7, PICTURE = 8, NOTE = 25;

/** OBJ の記録 1 つ (d は中身) を図にする。描かないもの (まとまり・隠したもの・読めないもの) は null */
export function biff5Drawing(d: Uint8Array, color: (icv: number) => string | null, dec: TextDecoder): XlDrawing | null {
  if (d.length < 34) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), u = (o: number) => v.getUint16(o, true);
  const type = u(4);
  if (type === GROUP || type === NOTE || u(8) & HIDDEN) return null;   // まとまりの中の図形は、それぞれの記録にある
  const at = (o: number) => ({ c: u(o), cOff: 0, cFrac: Math.min(1, u(o + 2) / 1024), r: u(o + 4), rOff: 0, rFrac: Math.min(1, u(o + 6) / 256) });
  const out: XlDrawing = { kind: 'twoCellAnchor', from: at(10), to: at(18), ext: null, pos: null };
  const stroke = (o: number) => {   // 線 (色の番号・線の種類・太さ・自動の印)
    const auto = d[o + 3]! & 1, style = d[o + 1]!;
    if (!auto && style === 255) return null;
    return { color: (auto ? null : color(d[o]!)) || '#000000', dash: !auto && style > 0 && style <= 4, width: auto ? 1 : Math.max(1, d[o + 2]!) };
  };
  if (type === LINE) {
    if (d.length < 41) return null;
    const s = stroke(34);
    if (!s) return null;
    // 始点の角 (0 左上・1 右上・2 右下・3 左下)。終点は向かいの角
    const ends: [number, number, number, number] = [[0, 0, 1, 1], [1, 0, 0, 1], [1, 1, 0, 0], [0, 1, 1, 0]][d[40]! & 3] as [number, number, number, number];
    out.diag = { style: s.dash ? 4 : Math.min(3, s.width), color: s.color, ends, ...(u(38) & 15 ? { arrow: (u(38) & 15) >= 3 ? 3 : 2 } : {}) };
    return out;
  }
  const label = type === CHART ? 'グラフ' : type === PICTURE ? '図' : '図形';
  if (![RECT, OVAL, TEXT, BUTTON].includes(type) || d.length < 44) return { ...out, text: label };
  // 塗り (背景の色・模様の色・模様の番号・自動の印) と枠線
  const auto = d[37]! & 1, pattern = d[36]!;
  const fill = auto ? '#FFFFFF' : pattern === 0 ? undefined : (color(d[pattern === 1 ? 35 : 34]!) ?? undefined);
  const s = stroke(38);
  let text = '';
  if ((type === TEXT || type === BUTTON) && d.length >= 70) {
    let p = 70;
    if (u(30) && p < d.length) { p += 1 + d[p]!; p += p & 1; }   // 名前
    p += u(26);   // マクロ
    text = dec.decode(d.subarray(p, p + u(44))).replace(/\r\n?/g, '\n');
  }
  out.text = text;
  if (type === BUTTON) out.button = true;
  else out.box = { fill, border: s ? `${s.width}px ${s.dash ? 'dashed' : 'solid'} ${s.color}` : undefined, ...(type === OVAL ? { radius: '50%' } : {}) };
  return out;
}
