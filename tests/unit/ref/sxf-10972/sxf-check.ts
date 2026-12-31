// 【試験のため 0.10972】0.10971 の src/cad-engine/sxf-check.ts の写し (import の先だけ変えた)
// 【追加 0.974】SXF の図面確認 (SXF 表示機能及び確認機能要件書 (案) R7.12 の 5 図面確認機能、表 2 定型確認機能) のうち、図面のデータだけで決まるもの。
// CAD 製図基準に沿っているかを一括で確かめ、合わない内容を文で返す (属性の欄に出す)。電子納品チェックシステムの代わりではない。
//   許容差 (要件書 5-1 (1)): 整数は 0。用紙の大きさは ±2 mm (A2〜A4)・±3 mm (A0・A1)、線幅は ±10 %、文字の高さは ±0.01 mm
//   SUV・C-ORD のレイヤ (測量の基準点・座標) は用紙外図形などの確認から外す (要件書 5-2 の注)
import { Bounds2D, CadArc, CadCircle, CadHatch, CadInsert, CadLine, CadPolyline, CadSpline, CadText, Point2D } from '../../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../../src/cad-engine/common/model';
import { SxfConstants } from '../sxf-10971/sxf-constants';
import { p21DecodeStepString } from '../cad-11944/p21-text';   // 【追加 0.2544】

export interface SxfCheckNote { level: 'error' | 'warn' | 'info'; item: string; text: string }
/** 読み取りのときに分かること (SxfFeatureParser.convert が集める) */
export interface SxfParseFacts {
  sheetSeen: boolean; sheetType: number; orient: number; sheetW: number; sheetH: number;
  layers: string[]; userColors: number; userFonts: string[]; userWidths: number[]; usedWidths: number[];
  vertHoriz: number; nonJis: number; version: string;
}

const JIS_A: Array<[string, number, number, number]> = [['A0', 841, 1189, 3], ['A1', 594, 841, 3], ['A2', 420, 594, 2], ['A3', 297, 420, 2], ['A4', 210, 297, 2]];
// 【変更 0.1096】レイヤ名は CAD 製図基準 R7.12 の 1-5-7 と要件書 R7.12 の 5-2 (1) に合わせた (layerNameProblem)。0.1095 までは 3 段目を英大文字と数字の
//  1〜8 字に限ったので、R7.12 の土木の形 (責任主体-図面オブジェクト-ユーザ定義領域。ユーザ定義領域は日本語も使える。例 D-STR-A1橋台) を誤って警告した
/** 図面オブジェクトが SUV (測量) のレイヤは判定の対象外 (要件書 5-1 (5))。C-ORD (発注用) も今までどおり用紙外図形などから外す */
const EXCLUDED = /^(SUV|[SDCM]-SUV(-.*)?|C-ORD(-.*)?)$/i;
/** 半角に換算した長さ (全角 1 字 = 半角 2 字。半角カナは 1) */
const halfLen = (s: string) => { let n = 0; for (const ch of s) { const c = ch.codePointAt(0)!; n += c < 0x80 || (c >= 0xFF61 && c <= 0xFF9F) ? 1 : 2; } return n; };
/** A 列の名前 (許容差つき)。当たらなければ '' */
const aSize = (w: number, h: number) => { const a = JIS_A.find(j => Math.abs(Math.min(w, h) - j[1]) <= j[3] && Math.abs(Math.max(w, h) - j[2]) <= j[3]); return a ? a[0] : ''; };
/** 輪郭線を探すレイヤ: 図面オブジェクトが TTL (要件書 5-2 (7)(8) の「TTL レイヤ」) */
const TTL_RE = /^([SDCM]-)?TTL(-.*)?$/i;

/** 【追加 0.7902】長さ寸法 1 つ: 測る 2 点の寸法線の向きの間隔 (部分図の中の座標) と、書かれた数字 */
export interface SxfDimFact { len: number; text: string }
/** 寸法の数字として読む形: 前に R・φ・□ が付いてもよい数 (3 桁の区切りの , を許す) */
const DIM_NUM = /^(?:[Rrφ∅ØΦ□]\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/;
/** 数字に掛けて図形の長さに合わせる倍率 (mm で描いた図に m・cm で書いた数字、m で描いた図に mm で書いた数字) */
const DIM_UNITS = [1, 1000, 10, 0.001];

const EXT: Array<[string, number, number]> = [['A0×2', 1189, 1682], ['A0×3', 1189, 2523], ['A1×3', 841, 1783], ['A1×4', 841, 2378], ['A2×3', 594, 1261], ['A2×4', 594, 1682], ['A2×5', 594, 2102],
  ['A3×3', 420, 891], ['A3×4', 420, 1189], ['A3×5', 420, 1486], ['A3×6', 420, 1783], ['A3×7', 420, 2080], ['A4×3', 297, 630], ['A4×4', 297, 841], ['A4×5', 297, 1051], ['A4×6', 297, 1261], ['A4×7', 297, 1471], ['A4×8', 297, 1682], ['A4×9', 297, 1892]];
const STD_COLORS = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [255, 255, 255], [192, 0, 128], [192, 128, 64], [255, 128, 0], [128, 192, 128], [0, 128, 255], [128, 64, 255], [192, 192, 192], [128, 128, 128]];
/** ユーザ定義線種の模様が CAD 製図基準の線種に当てはまるか (要件書 5-1 (2) の表 7) */
function patternOk(p: number[], tol: number): boolean {
  const eq = (a: number, b: number) => Math.abs(a - b) <= tol + 1e-9;
  const line = p.filter((_, i) => i % 2 === 0).map(Math.abs), gap = p.filter((_, i) => i % 2 === 1).map(Math.abs);
  const all = (v: number[]) => v.every(x => eq(x, v[0]));
  if (p.length === 2 || p.length === 4) return true;
  if (p.length === 6) return [0, 1, 2].some(k => eq(line[(k + 1) % 3], line[(k + 2) % 3]) && !eq(line[k], line[(k + 1) % 3])) || (all(line) && all(gap));
  if (p.length === 8) return [0, 1, 2, 3].some(k => { const o = [1, 2, 3].map(j => line[(k + j) % 4]); return all(o) && line[k] > o[0] + tol; }) || [0, 1].some(k => eq(line[k], line[k + 1]) && eq(line[k + 2], line[(k + 3) % 4])) || (all(line) && all(gap));
  return false;
}

/** 【追加 0.14381】本体と同じ: 文字は文字範囲の矩形を回した所、ベジェのスプラインは曲線の上の点で範囲を取る */
function sheetBounds(e: CadEntity) {
  if (e instanceof CadText && e.fitW > 0) {
    const w = e.isVert ? e.h : e.fitW, h = e.isVert ? e.fitW : e.h, x0 = -w * (e.ha === 1 ? 0.5 : e.ha === 2 ? 1 : 0), y0 = -h * (e.va === 2 ? 0.5 : e.va === 3 ? 1 : 0);
    const a = e.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return Bounds2D.ofPoints([[x0, y0], [x0 + w, y0], [x0, y0 + h], [x0 + w, y0 + h]].map(([x, y]) => new Point2D(e.pos.x + x * c - y * s, e.pos.y + x * s + y * c)));
  }
  if (e instanceof CadSpline && e.cpts.length >= 4) {
    const c = e.cpts, pts = [c[0]];
    for (let k = 0; k + 3 < c.length; k += 3) for (let i = 1; i <= 16; i++) {
      const t = i / 16, u = 1 - t, q = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      pts.push(new Point2D(q.reduce((s, v, j) => s + v * c[k + j].x, 0), q.reduce((s, v, j) => s + v * c[k + j].y, 0)));
    }
    return Bounds2D.ofPoints(pts);
  }
  return e.bounds();
}

/** 【変更 0.14401】重なりを比べる鍵 ('' は比べない)。group = 定義ごとの確認 (配置とそのほかの形も比べる) */
function dupKey(e: CadEntity, group: boolean): string {
  const r6 = (v: number) => Math.round(v * 1e4) / 1e4;
  const j = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  let key = '';
  if (e instanceof CadText) key = 'T' + r6(e.h) + ',' + r6(e.pos.x) + ',' + r6(e.pos.y) + ',' + r6(e.rot) + ',' + JSON.stringify([e.txt, e.style, e.ha, e.va, e.isVert, e.fitW, e.fitSp, e.oblique]);
  else if (e instanceof CadLine) {
    const s0 = e.startPt, t0 = e.endPt, swap = (t0.x - s0.x || t0.y - s0.y) < 0, s = swap ? t0 : s0, t = swap ? s0 : t0;
    key = 'L' + r6(s.x) + ',' + r6(s.y) + ',' + r6(t.x) + ',' + r6(t.y);
  } else if (e instanceof CadArc) key = 'A' + r6(Number(e.centerPt.x)) + ',' + r6(Number(e.centerPt.y)) + ',' + r6(Number(e.r)) + ',' + r6(Number(e.sa)) + ',' + r6(Number(e.ea)) + ',' + (e.isCw ? 1 : 0);
  else if (e instanceof CadCircle) key = 'C' + r6(e.centerPt.x) + ',' + r6(e.centerPt.y) + ',' + r6(e.r);
  else if (e instanceof CadPolyline && e.verticesArr.length >= 2 && e.verticesArr.length <= 64) key = 'P' + e.verticesArr.map(q => r6(q.point.x) + ',' + r6(q.point.y)).join(';');
  else if (group && e instanceof CadInsert) key = 'I' + e.blockName() + '\u0001' + [e.pos.x, e.pos.y, e.sx, e.sy, e.rot].map(r6).join(',');
  else if (group && !(e instanceof CadPolyline && e.verticesArr.length < 2)) key = 'O' + JSON.stringify(e, (k, v) => (k === '_props' ? undefined : v));
  if (!key) return '';
  const p = e.properties(), c = p.color;
  return key + '|' + j(p.layerName) + '|' + (c ? String(c.r) + ',' + c.g + ',' + c.b : '') + '|' + j(p.lineTypeName) + '|' + j(p.lineWeightMm);
}

export const SxfCheck = {
  /**
   * 【追加 0.7902】長さ寸法の数字と、図形の上で測った長さが合うか (document-svg の SXF_FIDELITY.md にある考え。図面確認の欄に「参考」で出す)。
   *   合うとみなすのは、数字 × (1・1000・10・0.001) と測った長さの差が、数字の最後の桁の 1 つ分 (× 倍率) までのもの。
   *   数字で読めない寸法 (「L」「2@1500=3000」など) は比べない。縮尺どおりに描いていない図 (ノンスケール) は合わないので、誤りとは限らない
   */
  dimNote(dims: SxfDimFact[]): SxfCheckNote | null {
    let checked = 0;
    const bad: string[] = [];
    let nBad = 0;
    for (const d of dims) {
      const m = DIM_NUM.exec(String(d.text || '').normalize('NFKC').replace(/\s+/g, ''));
      if (!m || !Number.isFinite(d.len)) continue;
      const v = Number(m[1].replace(/,/g, '') + (m[2] ? '.' + m[2] : ''));
      if (!(v > 0)) continue;
      checked++;
      const unit = m[2] ? 10 ** -m[2].length : 1;
      if (DIM_UNITS.some(k => Math.abs(v * k - d.len) <= unit * k + 1e-6 * Math.max(1, d.len))) continue;
      nBad++;
      if (bad.length < 6) bad.push('「' + d.text + '」は ' + (Math.round(d.len * 1000) / 1000).toLocaleString('ja-JP'));
    }
    if (!nBad) return null;
    return { level: 'info', item: '寸法の値', text: '長さ寸法 ' + checked.toLocaleString('ja-JP') + ' 個のうち ' + nBad.toLocaleString('ja-JP') + ' 個は、数字と図形の上の長さ (補助線の間) が合いません。例: ' +
      bad.join('、') + (nBad > bad.length ? ' ほか' : '') + '。縮尺どおりに描いていない図 (ノンスケール) では合わないことがあります' };
  },
  /**
   * 【追加 0.2544】属性付加機構の背景色 (作図グループの名前 $$ATRU$$番号$$背景色$$色$$R_G_B。作図した CAD の画面の地の色) を、図面確認の欄に知らせる。
   *   Qolédé は図面の背景を設定 (白・黒) で決め、色は背景に合わせて見やすくするので、描き方には使わない (bdf は暗い地のときの地の色に使う)。
   *   text はファイルの中身 (P21 の名前は \X2\…\X0\ のまま)。無ければ null
   */
  backgroundNote(text: string): SxfCheckNote | null {
    const re = /\$\$ATRU\$\$\d+\$\$([^$'\n]{1,80})\$\$[^$'\n]{0,40}\$\$(\d{1,3})_(\d{1,3})_(\d{1,3})/g;
    for (let m = re.exec(text), n = 0; m && n < 64; m = re.exec(text), n++) {
      if (p21DecodeStepString(m[1]) !== '背景色') continue;
      const [r, g, b] = [m[2], m[3], m[4]].map(Number);
      const nm = r === 0 && g === 0 && b === 0 ? '黒' : r === 255 && g === 255 && b === 255 ? '白' : 'RGB';
      return { level: 'info', item: '背景色', text: '作図した CAD の画面の背景色は ' + nm + ' (' + r + ', ' + g + ', ' + b + ') です (属性付加機構の「背景色」)。画面ではこの色を地にして表示し、印刷は白い紙にします' };
    }
    return null;
  },
  /** 読み取りで分かる確認 (表 2 の 1・5・6・9・11・12・14・15・16) */
  atParse(f: SxfParseFacts): SxfCheckNote[] {
    const out: SxfCheckNote[] = [];
    if (!f.sheetSeen) out.push({ level: 'error', item: '用紙', text: '用紙フィーチャがありません (SFC 編 1-4-2: 用紙が無い図面は、図形が無いのと同じ扱い。図形はそのまま表示しています)' });
    else {
      const a = JIS_A.find(j => Math.abs(Math.min(f.sheetW, f.sheetH) - j[1]) <= j[3] && Math.abs(Math.max(f.sheetW, f.sheetH) - j[2]) <= j[3]);
      // 【変更 0.14381】本体と同じ: 特別延長・例外延長 (要件書 表 10)・協議の大きさ
      const near = (v: number, want: number) => Math.abs(v - want) <= (want > 600 ? 3 : 2);
      const lo = Math.min(f.sheetW, f.sheetH), hi = Math.max(f.sheetW, f.sheetH);
      const name = a ? a[0] : EXT.find(j => near(lo, j[1]) && near(hi, j[2]))?.[0];
      const side = (v: number) => [210, 297, 420, 594, 841, 1189].some(q => near(v, q));
      const why = name ? '' : (side(f.sheetW) || side(f.sheetH)) && f.sheetW > 0 && f.sheetH > 0 && hi <= 2526 ? ' (A 列・特別延長・例外延長の大きさではありません。協議による大きさか確かめてください)' : ' (CAD 製図基準の図面の大きさではありません)';
      out.push({ level: name ? 'info' : 'warn', item: '図面の大きさ', text: (name ? name + ' ' : '') + Math.round(f.sheetW) + ' × ' + Math.round(f.sheetH) + ' mm' + why });
      // 【変更 0.1096】R7.12 の 1-4-2: 横長が正位。高い構造物などは関係者の協議で縦長にできる (要件書 5-2 (6) は目視確認)
      if (f.sheetW < f.sheetH) out.push({ level: 'warn', item: '図面の正位', text: '用紙が縦長です (横長が正位。高い構造物などで協議して縦長にした図面なら問題ありません)' });
    }
    const bad = f.layers.filter(n => !EXCLUDED.test(n) && SxfCheck.layerNameProblem(n));
    if (bad.length) out.push({ level: 'warn', item: 'レイヤ名', text: '命名の規則 (責任主体-図面オブジェクト-ユーザ定義領域。CAD 製図基準 R7.12 の 1-5-7) に合わない名前 ' + bad.length + ' 個: ' +
      bad.slice(0, 8).map(n => n + ' (' + SxfCheck.layerNameProblem(n) + ')').join('、') + (bad.length > 8 ? ' ほか' : '') });
    const odd = f.usedWidths.filter(w => !SxfConstants.LINE_WIDTHS.some(v => Math.abs(v - w) <= v * 0.1));
    if (odd.length) out.push({ level: 'warn', item: '線幅', text: '0.13〜2 mm の 9 種類以外の線幅: ' + odd.slice(0, 8).map(w => w + ' mm').join('、') });
    // 【変更 0.14381】本体と同じ: 要件書 表 11 の組合せ
    const std = SxfConstants.LINE_WIDTHS.filter(v => f.usedWidths.some(w => SxfConstants.LINE_WIDTHS.find(x => Math.abs(x - w) <= x * 0.1) === v));
    const rows = [[0.13, 0.25, 0.5], [0.18, 0.35, 0.7], [0.25, 0.5, 1], [0.35, 0.7, 1.4], [0.5, 1, 2]];
    if (![[], [0.13], [1.4], [0.13, 1.4]].some((skip: number[]) => rows.some(r => std.every(v => skip.includes(v) || r.includes(v))))) {
      out.push({ level: 'info', item: '線幅の比率', text: '太さの組合せ ' + std.map(w => w + ' mm').join('、') + ' は、1:2:4 の組合せ (要件書 表 11) に収まりません (寸法線・引出線・輪郭線の太さを除いて見てください)' });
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
  afterLayout(ents: CadEntity[], sheetW: number, sheetH: number, bg = 0xffffff, patterns: Record<string, number[]> = {}, defs: CadEntity[][] = []): SxfCheckNote[] {
    const out: SxfCheckNote[] = [];
    let outside = 0, small = 0, big = 0, dup = 0, oddColor = 0, sameBg = 0;
    const oddLt: string[] = [], stubs: [string, string][] = [];
    const bgc = [(bg >> 16) & 255, (bg >> 8) & 255, bg & 255];
    const seen = new Set<string>();
    const r6 = (v: number) => Math.round(v * 1e4) / 1e4;   // 座標を小数 4 桁で丸める
    for (const e of ents) {
      const p = e.properties();
      if (EXCLUDED.test(p.layerName || '')) continue;
      if (sheetW > 0 && sheetH > 0 && !(e instanceof CadHatch && !e.boundariesArr.length)) {
        let b = typeof (e as { bounds?: unknown }).bounds === 'function' ? sheetBounds(e) : null;
        // 【追加 0.14401】画像の枠は、一部でも用紙の中にあれば用紙の中
        if (b && typeof p.rasterIdx === 'number' && b.maxX >= 0 && b.minX <= sheetW && b.maxY >= 0 && b.minY <= sheetH) b = null;
        if (b && Number.isFinite(b.minX) && (b.minX < -0.5 || b.minY < -0.5 || b.maxX > sheetW + 0.5 || b.maxY > sheetH + 0.5)) outside++;
      }
      const col = p.color, lw = p.lineWeightMm, lt = p.lineTypeName || '';
      if (col) {
        const same = (c: number[]) => Math.abs(col.r - c[0]) <= 5 && Math.abs(col.g - c[1]) <= 5 && Math.abs(col.b - c[2]) <= 5;
        if (!STD_COLORS.some(same)) oddColor++;
        if (same(bgc)) sameBg++;
      }
      if (lt.startsWith('SXF_USER_') && patterns[lt]?.length && !patternOk(patterns[lt], (lw && lw > 0 ? lw : 0.13) * 0.1) && !oddLt.includes(lt)) oddLt.push(lt);
      if (e instanceof CadText && !e.isVert) {
        if (e.h < 0.6 - 0.01) small++;
        else if (e.h > 20 + 0.01) big++;
      }
      if (e instanceof CadLine) {
        if (Math.hypot(e.endPt.x - e.startPt.x, e.endPt.y - e.startPt.y) < 0.01) stubs.push([r6(e.startPt.x) + ',' + r6(e.startPt.y), r6(e.endPt.x) + ',' + r6(e.endPt.y)]);
      } else if (e instanceof CadPolyline) {
        const v = e.verticesArr;
        if (v.length === 2 && Math.hypot(v[1].point.x - v[0].point.x, v[1].point.y - v[0].point.y) < 0.01) stubs.push([r6(v[0].point.x) + ',' + r6(v[0].point.y), r6(v[1].point.x) + ',' + r6(v[1].point.y)]);
      }
      const key = dupKey(e, false);
      if (key) { if (seen.has(key)) dup++; else seen.add(key); }
    }
    // 【追加 0.14401】重複図形は、用紙と複合図形の定義ごとに判定する (要件書 5-2 (3))
    if (defs.length) {
      dup = 0;
      for (const g of defs) {
        const s = new Set<string>();
        for (const e of g) {
          if (EXCLUDED.test(e.properties().layerName || '')) continue;
          const key = dupKey(e, true);
          if (key) { if (s.has(key)) dup++; else s.add(key); }
        }
      }
    }
    if (outside) out.push({ level: 'warn', item: '用紙外図形', text: '用紙の外にはみ出す図形が ' + outside.toLocaleString('ja-JP') + ' 個あります' });
    if (dup) out.push({ level: 'warn', item: '重複図形', text: '同じ位置・同じ属性の図形が ' + dup.toLocaleString('ja-JP') + ' 個あります' });
    const ends = new Map<string, number>();
    for (const [a, b] of stubs) { ends.set(a, (ends.get(a) || 0) + 1); if (a !== b) ends.set(b, (ends.get(b) || 0) + 1); }
    const shortV = stubs.filter(([a, b]) => ends.get(a)! > 1 || ends.get(b)! > 1).length;
    if (shortV) out.push({ level: 'info', item: 'ショートベクトル', text: '長さ 0.01 mm 未満の線分が 2 つ以上続いている所があります (' + shortV.toLocaleString('ja-JP') + ' 個)' });
    if (oddColor) out.push({ level: 'warn', item: '色', text: '既定義の 16 色以外の色の図形が ' + oddColor.toLocaleString('ja-JP') + ' 個あります' });
    if (sameBg) out.push({ level: 'warn', item: '背景同色', text: '背景色と同じ色の図形が ' + sameBg.toLocaleString('ja-JP') + ' 個あります' });
    if (oddLt.length) out.push({ level: 'warn', item: '線種', text: 'CAD 製図基準の線種に当てはまらないユーザ定義線種: ' + oddLt.slice(0, 8).join('、') });
    if (small || big) out.push({ level: 'warn', item: '文字の大きさ', text: '0.6〜20 mm の範囲外の文字が ' + (small + big).toLocaleString('ja-JP') + ' 個あります (小さい ' + small + '・大きい ' + big + ')' });
    out.push(...SxfCheck.outline(ents, sheetW, sheetH));   // 【追加 0.1096】輪郭線・余白 (表 2 の 7・8)
    return out;
  },
  /**
   * 【追加 0.1096】レイヤ名が命名の規則に合わないとき、その理由 (合えば '')。CAD 製図基準 R7.12 の 1-5-7・要件書 R7.12 の 5-2 (1):
   *  責任主体 (S・D・C・M、半角英大文字 1 字) - 図面オブジェクト (半角英大文字 3 字。電気は 4 字も可) [- 作図要素 (電気・機械。半角英数大文字 4 字以下)] [- ユーザ定義領域]。
   *  ユーザ定義領域は全角文字か半角英数大文字で、半角に換算して 250 字以下 (土木。電気・機械は 245)。全体は半角 256 字以下。作図要素とユーザ定義領域は省ける。
   *  作図要素は半角英数大文字なので、ユーザ定義領域と同じ字の決まりの中に入る (どちらかは見分けない)。付属資料のレイヤ名一覧との照合はしない (要件書のとおり)
   */
  layerNameProblem(name: string): string {
    const m = /^([^-]*)-([^-]*)(?:-([\s\S]*))?$/.exec(name);
    if (!m) return '責任主体と図面オブジェクトをハイフンでつないでいません';
    if (!/^[SDCM]$/.test(m[1])) return '責任主体が S・D・C・M でありません';
    if (!/^[A-Z]{3,4}$/.test(m[2])) return '図面オブジェクトが半角英大文字 3 字でありません';
    const rest = m[3];
    if (rest !== undefined) {
      if (rest === '') return 'ハイフンの後が空です';
      for (const ch of rest) {
        const c = ch.codePointAt(0)!;
        if (c < 0x20 || c === 0x7F) return '制御文字があります';
        if (c < 0x80 ? !/[A-Z0-9-]/.test(ch) : (c >= 0xFF61 && c <= 0xFF9F)) return '半角英数大文字・全角文字のほかの字 (' + ch + ') があります';
      }
      if (halfLen(rest) > 250) return 'ユーザ定義領域が長すぎます (半角に換算して 250 字まで)';
    }
    if (halfLen(name) > 256) return '全体が長すぎます (半角に換算して 256 字まで)';
    return '';
  },
  /**
   * 【追加 0.1096】輪郭線と余白 (要件書 R7.12 の 5-2 (7)(8)、CAD 製図基準 R7.12 の 1-4-3 表 1-2)。輪郭線は TTL レイヤの線分か折線で作った長方形。
   *  用紙の縁に沿う長い辺 (用紙の辺の半分以上) のうち一番外側の上下左右を輪郭線とみる。線種は実線。太さ (1.4 mm) と余白 (20 mm 以上) を判定するのは A1 のときだけ。
   *  余白は線幅を考えずに中心線と用紙の端の離れで測り、許容差は ±0.01 mm (要件書 5-1 (1) 表 5)。ents は用紙の座標 (mm) の図形
   */
  outline(ents: CadEntity[], sheetW: number, sheetH: number): SxfCheckNote[] {
    if (!(sheetW > 0 && sheetH > 0)) return [];
    type Seg = { horiz: boolean; at: number; lt: string; w: number };
    const segs: Seg[] = [];
    let ttl = false;
    const tol = 0.01;
    const push = (x1: number, y1: number, x2: number, y2: number, lt: string, w: number) => {
      if (Math.abs(y1 - y2) <= tol && Math.abs(x2 - x1) >= sheetW / 2) segs.push({ horiz: true, at: (y1 + y2) / 2, lt, w });
      else if (Math.abs(x1 - x2) <= tol && Math.abs(y2 - y1) >= sheetH / 2) segs.push({ horiz: false, at: (x1 + x2) / 2, lt, w });
    };
    for (const e of ents) {
      const p = e.properties();
      if (!TTL_RE.test(p.layerName || '')) continue;
      ttl = true;
      const lt = p.lineTypeName || '', w = p.lineWeightMm || 0;
      if (e instanceof CadLine) push(e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y, lt, w);
      else if (e instanceof CadPolyline) {
        const v = e.verticesArr;
        for (let i = 1; i < v.length; i++) push(v[i - 1].point.x, v[i - 1].point.y, v[i].point.x, v[i].point.y, lt, w);
        if (e.closedFlag && v.length > 2) push(v[v.length - 1].point.x, v[v.length - 1].point.y, v[0].point.x, v[0].point.y, lt, w);
      }
    }
    const pick = (horiz: boolean, low: boolean) => {
      let best: Seg | null = null;
      for (const g of segs) if (g.horiz === horiz && (!best || (low ? g.at < best.at : g.at > best.at))) best = g;
      return best;
    };
    const b = pick(true, true), t = pick(true, false), l = pick(false, true), r = pick(false, false);
    if (!b || !t || !l || !r || b === t || l === r) {
      return [{ level: 'warn', item: '輪郭線', text: ttl ? 'TTL レイヤに、用紙に沿った長方形の輪郭線が見つかりません' : '輪郭線を置く TTL レイヤがありません (輪郭線は TTL レイヤの線分か折線の長方形)' }];
    }
    const out: SxfCheckNote[] = [];
    const sides = [b, t, l, r];
    const notSolid = sides.filter(g => g.lt && !/^continuous$/i.test(g.lt));
    const a = aSize(sheetW, sheetH);
    let text = '線分か折線の長方形 (' + Math.round(r.at - l.at) + ' × ' + Math.round(t.at - b.at) + ' mm)';
    let level: SxfCheckNote['level'] = 'info';
    if (notSolid.length) { level = 'warn'; text += '。実線でない辺があります (' + notSolid[0].lt + ')'; }
    if (a === 'A1') {
      const thin = sides.filter(g => Math.abs(g.w - 1.4) > 1.4 * 0.1);
      if (thin.length) { level = 'warn'; text += '。A1 の輪郭線の太さは 1.4 mm (この図面は ' + [...new Set(thin.map(g => g.w))].map(w => w + ' mm').join('・') + ')'; }
    }
    out.push({ level, item: '輪郭線', text });
    const m = [l.at, b.at, sheetW - r.at, sheetH - t.at];   // 左・下・右・上
    // 許容差が 0.01 mm なので 0.01 mm まで出す (19.96 mm を 20.0 と出すと、なぜ警告なのか分からない)
    const f = (v: number) => String(Math.round(v * 100) / 100);
    const mt = '左 ' + f(m[0]) + '・下 ' + f(m[1]) + '・右 ' + f(m[2]) + '・上 ' + f(m[3]) + ' mm';
    if (a === 'A1') out.push(m.some(v => v < 20 - tol) ? { level: 'warn', item: '余白', text: mt + ' (A1 の余白は 20 mm 以上)' } : { level: 'info', item: '余白', text: mt });
    else out.push({ level: 'info', item: '余白', text: mt + (a ? ' (' + a + ' の余白は判定の対象外。CAD 製図基準 表 1-2 の標準は A0 28・A2 14・A3 10 mm 以上)' : '') });
    return out;
  },
  /** 【変更 0.14381】本体と同じ: ASCII と JIS X 0208 の 1〜8 区・16〜84 区のほかの字があるか (半角カナも使えない) */
  nonJis(s: string): boolean {
    for (const ch of s) if (ch.codePointAt(0)! >= 0x80 && !jisSet().has(ch)) return true;
    return false;
  }
};
/** JIS X 0208 の 1〜8 区・16〜84 区の字 (ブラウザーの Shift_JIS の読み) と、同じ符号を別の字で表す組 */
let JIS: Set<string> | null = null;
function jisSet(): Set<string> {
  if (JIS) return JIS;
  const set = new Set<string>(), dec = new TextDecoder('shift_jis');
  for (let l = 0x81; l <= 0xEA; l++) {
    if (!(l <= 0x84 || (l >= 0x88 && l <= 0x9F) || l >= 0xE0)) continue;
    for (let t = 0x40; t <= 0xFC; t++) {
      if (t === 0x7F) continue;
      const u = dec.decode(new Uint8Array([l, t]));
      if (u.length === 1 && u !== '\ufffd') set.add(u);
    }
  }
  for (const [a, b] of [[0x301C, 0xFF5E], [0x2016, 0x2225], [0x2212, 0xFF0D], [0xA2, 0xFFE0], [0xA3, 0xFFE1], [0xAC, 0xFFE2], [0x2014, 0x2015], [0xA5, 0x5C], [0x203E, 0x7E]]) {
    const x = String.fromCodePoint(a), y = String.fromCodePoint(b);
    if (set.has(x) || set.has(y) || b < 0x80) { set.add(x); set.add(y); }
  }
  return (JIS = set);
}
