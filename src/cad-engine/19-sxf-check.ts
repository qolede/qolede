// 【追加 0.974】SXF の図面確認 (SXF 表示機能及び確認機能要件書 (案) R7.12 の 5 図面確認機能、表 2 定型確認機能) のうち、図面のデータだけで決まるもの。
// CAD 製図基準に沿っているかを一括で確かめ、合わない内容を文で返す (属性の欄に出す)。電子納品チェックシステムの代わりではない。
//   許容差 (要件書 5-1 (1)): 整数は 0。用紙の大きさは ±2 mm (A2〜A4)・±3 mm (A0・A1)、線幅は ±10 %、文字の高さは ±0.01 mm
//   SUV・C-ORD のレイヤ (測量の基準点・座標) は用紙外図形などの確認から外す (要件書 5-2 の注)
import { CadArc, CadCircle, CadHatch, CadLine, CadPolyline, CadText } from './00-model';
import type { CadEntity } from './00-model';
import { SxfConstants } from './02-sxf-constants';

export interface SxfCheckNote { level: 'error' | 'warn' | 'info'; item: string; text: string }
/** 読み取りのときに分かること (SxfFeatureParser.convert が集める) */
export interface SxfParseFacts {
  sheetSeen: boolean; sheetType: number; orient: number; sheetW: number; sheetH: number;
  layers: string[]; userColors: number; userFonts: string[]; userWidths: number[]; usedWidths: number[];
  vertHoriz: number; nonJis: number; version: string;
}

const JIS_A: Array<[string, number, number, number]> = [['A0', 841, 1189, 3], ['A1', 594, 841, 3], ['A2', 420, 594, 2], ['A3', 297, 420, 2], ['A4', 210, 297, 2]];
/** CAD 製図基準のレイヤ名: 責任主体 (S・D・C・M) - 図面オブジェクト - 作図要素 (英大文字・数字)。ユーザ定義の作図要素も同じ形 */
const LAYER_RE = /^[SDCM]-[A-Z0-9]{2,4}(-[A-Z0-9]{1,8})?$/;
const EXCLUDED = /^(SUV|C-ORD)$/i;

export const SxfCheck = {
  /** 読み取りで分かる確認 (表 2 の 1・5・6・9・11・12・14・15・16) */
  atParse(f: SxfParseFacts): SxfCheckNote[] {
    const out: SxfCheckNote[] = [];
    if (!f.sheetSeen) out.push({ level: 'error', item: '用紙', text: '用紙フィーチャがありません (SFC 編 1-4-2: 用紙が無い図面は、図形が無いのと同じ扱い。図形はそのまま表示しています)' });
    else {
      const a = JIS_A.find(j => Math.abs(Math.min(f.sheetW, f.sheetH) - j[1]) <= j[3] && Math.abs(Math.max(f.sheetW, f.sheetH) - j[2]) <= j[3]);
      out.push({ level: a ? 'info' : 'warn', item: '図面の大きさ', text: (a ? a[0] + ' ' : '') + Math.round(f.sheetW) + ' × ' + Math.round(f.sheetH) + ' mm' + (a ? '' : ' (A 列の大きさではありません。特別延長・例外延長・協議による大きさか確かめてください)') });
      if (f.sheetW < f.sheetH) out.push({ level: 'warn', item: '図面の正位', text: '用紙が縦長です (CAD 製図基準では横長が基本)' });
    }
    const bad = f.layers.filter(n => !LAYER_RE.test(n) && !EXCLUDED.test(n));
    if (bad.length) out.push({ level: 'warn', item: 'レイヤ名', text: '命名の形 (責任主体-図面オブジェクト-作図要素) に合わない名前 ' + bad.length + ' 個: ' + bad.slice(0, 8).join('、') + (bad.length > 8 ? ' ほか' : '') });
    if (f.userColors) out.push({ level: 'warn', item: '色', text: '既定義の 16 色以外の色 (ユーザ定義色) が ' + f.userColors + ' 個定義されています' });
    if (f.userFonts.length) out.push({ level: 'warn', item: '線種', text: '既定義の 15 種類以外の線種 (ユーザ定義線種): ' + f.userFonts.slice(0, 8).join('、') });
    const odd = f.usedWidths.filter(w => !SxfConstants.LINE_WIDTHS.some(v => Math.abs(v - w) <= v * 0.1));
    if (odd.length) out.push({ level: 'warn', item: '線幅', text: '0.13〜2 mm の 9 種類以外の線幅: ' + odd.slice(0, 8).map(w => w + ' mm').join('、') });
    // 太さの比率 1:2:4 (細線・太線・極太線)。使われた幅のうち基準の 9 種類について、組み合わせが 1:2:4 に乗るか
    const std = [...new Set(f.usedWidths.filter(w => SxfConstants.LINE_WIDTHS.some(v => Math.abs(v - w) <= v * 0.1)).map(w => SxfConstants.LINE_WIDTHS.find(v => Math.abs(v - w) <= v * 0.1)!))].sort((p, q) => p - q);
    if (std.length >= 2) {
      const base = std[0];
      const off = std.filter(w => ![1, 2, 4].some(k => Math.abs(w - base * k) <= base * k * 0.1 + 0.03));
      if (off.length) out.push({ level: 'info', item: '線幅の比率', text: '細線 ' + base + ' mm に対して 1:2:4 でない幅: ' + off.map(w => w + ' mm').join('、') + ' (細線の取り方によっては合っています)' });
    }
    if (f.nonJis) out.push({ level: 'warn', item: '文字コード', text: 'JIS X 0208 に無い文字を含む文字列が ' + f.nonJis + ' 個あります' });
    if (f.vertHoriz) out.push({ level: 'warn', item: '文字配置', text: '縦書きフォント (@ で始まる名前) で横書きの文字が ' + f.vertHoriz + ' 個あります' });
    if (f.version) out.push({ level: /^3\.[01]$/.test(f.version) ? 'info' : 'warn', item: 'SXF の版', text: 'Ver.' + f.version });
    return out;
  },
  /**
   * 用紙に並べた後で分かる確認 (表 2 の 2・3・4・13)。ents は用紙の座標 (mm) の図形、layerOf は図形のレイヤ名
   *  用紙外図形: 用紙の外にはみ出す図形 / 重複図形: 同じ形・同じ属性の線・円・円弧 / ショートベクトル: 長さ 0.01 mm 未満の線分 / 文字の大きさ: 0.6〜20 mm
   */
  afterLayout(ents: CadEntity[], sheetW: number, sheetH: number): SxfCheckNote[] {
    const out: SxfCheckNote[] = [];
    let outside = 0, small = 0, big = 0, shortV = 0, dup = 0;
    const seen = new Set<string>();
    const r6 = (v: number) => Math.round(v * 1e4) / 1e4;
    for (const e of ents) {
      const p = e.properties();
      if (EXCLUDED.test(p.layerName || '')) continue;
      if (sheetW > 0 && sheetH > 0 && !(e instanceof CadHatch && !e.boundariesArr.length)) {
        const b = typeof (e as { bounds?: () => { minX: number; minY: number; maxX: number; maxY: number } }).bounds === 'function' ? (e as unknown as { bounds(): { minX: number; minY: number; maxX: number; maxY: number } }).bounds() : null;
        if (b && isFinite(b.minX) && (b.minX < -0.5 || b.minY < -0.5 || b.maxX > sheetW + 0.5 || b.maxY > sheetH + 0.5)) outside++;
      }
      if (e instanceof CadText) {
        if (e.h < 0.6 - 0.01) small++;
        else if (e.h > 20 + 0.01) big++;
      }
      let key = '';
      const a = [p.layerName, p.color ? String(p.color.r) + ',' + p.color.g + ',' + p.color.b : '', p.lineTypeName, p.lineWeightMm].join('|');
      if (e instanceof CadLine) {
        if (Math.hypot(e.endPt.x - e.startPt.x, e.endPt.y - e.startPt.y) < 0.01) shortV++;
        const [s, t] = [e.startPt, e.endPt].sort((m, n) => m.x - n.x || m.y - n.y);
        key = 'L' + [s.x, s.y, t.x, t.y].map(r6).join(',');
      } else if (e instanceof CadArc) key = 'A' + [e.centerPt.x, e.centerPt.y, e.r, e.sa, e.ea, e.isCw ? 1 : 0].map(Number).map(r6).join(',');
      else if (e instanceof CadCircle) key = 'C' + [e.centerPt.x, e.centerPt.y, e.r].map(r6).join(',');
      else if (e instanceof CadPolyline && e.verticesArr.length >= 2) {
        const v = e.verticesArr;
        for (let i = 1; i < v.length; i++) if (Math.hypot(v[i].point.x - v[i - 1].point.x, v[i].point.y - v[i - 1].point.y) < 0.01) { shortV++; break; }
        if (v.length <= 64) key = 'P' + v.map(q => r6(q.point.x) + ',' + r6(q.point.y)).join(';');
      }
      if (key) { key += '|' + a; if (seen.has(key)) dup++; else seen.add(key); }
    }
    if (outside) out.push({ level: 'warn', item: '用紙外図形', text: '用紙の外にはみ出す図形が ' + outside.toLocaleString() + ' 個あります' });
    if (dup) out.push({ level: 'warn', item: '重複図形', text: '同じ位置・同じ属性の図形が ' + dup.toLocaleString() + ' 個あります' });
    if (shortV) out.push({ level: 'info', item: 'ショートベクトル', text: '長さ 0.01 mm 未満の線分を含む図形が ' + shortV.toLocaleString() + ' 個あります' });
    if (small || big) out.push({ level: 'warn', item: '文字の大きさ', text: '0.6〜20 mm の範囲外の文字が ' + (small + big).toLocaleString() + ' 個あります (小さい ' + small + '・大きい ' + big + ')' });
    return out;
  },
  /** JIS X 0208 (と ASCII・半角カナ) で表せない文字があるか。Shift_JIS の表に無い文字 (機種依存文字を含む) を数える */
  nonJis(s: string): boolean {
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c < 0x80 || (c >= 0xFF61 && c <= 0xFF9F)) continue;
      // 機種依存文字 (丸数字・ローマ数字・単位記号など NEC 特殊文字) と、BMP の外
      if (c > 0xFFFF || (c >= 0x2460 && c <= 0x24FF) || (c >= 0x2160 && c <= 0x217F) || (c >= 0x3300 && c <= 0x33FF) || (c >= 0x3200 && c <= 0x32FF)) return true;
    }
    return false;
  }
};
