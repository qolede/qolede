// 【追加】図形の記録がある一部の .xls は、表示用ライブラリが「対応している範囲の外」と断り、ブック全体が簡易表示になってグラフも読めない。
// 断られたときは、図形の記録 (MsoDrawingGroup・MsoDrawing・Obj・TxO と続きの記録) を読み飛ばされる種類に書き換えた写しを渡し直す。
// 長さは変えない。グラフの中身 (系列・軸など) の記録は変えない。
import { readCfb } from '../common/cfb';
import { sectorsOf } from '../word/hyphen';

const BOF = 0x0809, EOF = 0x000A, CONTINUE = 0x003C, FILEPASS = 0x002F, CHART_SHEET = 0x0020, UNUSED = 0x0FFF;
const DRAWING = new Set([0x00EB, 0x00EC, 0x005D, 0x01B6]);

/** 図形の記録を書き換えた写し。all でなければグラフシートの中だけ。書き換える所が無い (読めない) ときは null */
export function withoutXlsDrawings(buf: ArrayBuffer, all: boolean): ArrayBuffer | null {
  try {
    const cfb = readCfb(buf);
    const name = cfb.has('Workbook') ? 'Workbook' : 'Book';
    const s = cfb.stream(name);
    if (!s) return null;
    const dv = new DataView(s.buffer, s.byteOffset, s.byteLength);
    const hits: number[] = [];   // 流れの中の、記録の種類の位置
    let depth = 0, sheet = 0, dropping = false;
    for (let p = 0; p + 4 <= s.length;) {
      const id = dv.getUint16(p, true), n = dv.getUint16(p + 2, true);
      if (p + 4 + n > s.length) break;
      if (id === FILEPASS) return null;
      if (id === BOF && depth++ === 0 && n >= 4) sheet = dv.getUint16(p + 6, true);
      if (id === EOF && depth > 0) depth--;
      dropping = (DRAWING.has(id) || (dropping && id === CONTINUE)) && (all || sheet === CHART_SHEET);
      if (dropping) hits.push(p);
      p += 4 + n;
    }
    if (!hits.length) return null;
    const out = new Uint8Array(buf.slice(0)), list = sectorsOf(out, name, s.length);
    if (!list) return null;
    const sec = 1 << new DataView(out.buffer).getUint16(30, true);
    for (const h of hits) for (const [o, b] of [[h, UNUSED & 255], [h + 1, UNUSED >> 8]] as const) out[list[Math.floor(o / sec)]! + (o % sec)] = b;
    return out.buffer;
  } catch { return null; }
}
