// 【追加 0.9911】0.9840 の src/office-core/ods.ts を凍結したもの (ODS の読みを rust/kernels/src/ods.rs に移した版と突き合わせる)
// =================================================================================================
// 【追加 0.614】OpenDocument の表計算 (.ods・.ots・.fods) を読む
//
// LibreOffice などが書く ODF の表計算を、xlsx・xls と同じブックの模型 (XlWorkbook) にして、
// 表の描画は SheetView に任せる。同梱のライブラリは増やさない (ZIP は common/archive/zip.ts、展開は DecompressionStream)。
//   .ods・.ots: ZIP の中の content.xml (シートと自動の書式)・styles.xml (名前の付いた書式と表示形式)・
//               settings.xml (開いていたシート・固定した行と列・枠線)・meta.xml (文書のプロパティ)。
//   .fods     : 同じものが 1 つの XML (office:document) に入っている。画像は base64 で中に入る。
// 読むもの: シート (table:table)、行と列の繰り返し (上限あり)、セルの値の型、表示の文字 (text:p)、数式の文字列、
//   結合 (横と縦)、列の幅・行の高さ、セルの書式 (書体・太字・斜体・下線・取り消し線・色・塗り・罫線・揃え・
//   折り返し・字下げ・文字の向き)、表示形式 (number:*-style を numfmt の書式記号に直す。直せないものは
//   ファイルに書かれた表示の文字をそのまま出す)、非表示のシート・行・列、画像 (draw:frame の draw:image)。
// 数式は再計算しない (xlsx と同じく、保存されている計算結果を出す)。
// 参考にしたもの (コードは写していない): Spuds0588/OpenDocument-Engine-Suite の ods-engine (MIT)、
//   odf-kit (GitHubNewbie0/odf-kit、Apache-2.0) の読みの部分。
// 名前空間の接頭辞は書き手で変わりうるので、要素も属性も局所名で見る。試験用の DOM (happy-dom) は属性の
// localName に接頭辞を付けたまま返すので、属性は接頭辞を落として比べる (odfAttr)。
// =================================================================================================
import { ODS_CELLS, ODS_FRAMES, ODS_MATERIAL_REPEAT, SHEET_COLS, SHEET_LINKS, SHEET_ROWS } from '../../../src/common/limits';
import { ignored } from '../../../src/common/ignore';
import { base64ToBytes } from '../../../src/common/wasm/base64';   // 【追加 0.1821】
import { EMU_PER_PX, OfficeError, cleanFont, hex6, makeMedia, mediaFromBytes, ooxmlNum, parseXml, propDate, safeUrl } from '../../../src/office-core/common/prelude';
import { maxDigitWidth } from '../../../src/office-core/common/sheet-view';
import type { OfficeMedia, OfficeMediaRef, OfficeUrls, OfficeZip } from '../../../src/office-core/common/prelude';
import type { DocProps } from '../../../src/office-core/common/cfb';
import type { XlAlign, XlBorder, XlBorderSide, XlCell, XlCol, XlDrawing, XlFont, XlRow, XlRun, XlSheet, XlSheetEntry, XlWorkbook, XlXf } from '../../../src/office-core/ooxml/xlsx';

// ---- XML の小道具と長さ (【変更 0.854】odf-xml.ts に移した。同じ名前で出し直す) ------------------------
import { odfLocalName, odfAttr, odfDescendants, odfLenPx, odfChild, odfChildren, odfPath, pxToPt } from '../../../src/office-core/odf/xml';
import { embeddedImage } from '../../../src/office-core/odf/math';   // 【変更 0.855】グラフと数式
// 【削除 0.1012】odf-xml の小道具の中継の export (odt・odp は odf-xml から読む。0.1012 のレビュー R2)

// ---- 日付・時刻の値 ------------------------------------------------------------------------------
/** office:date-value (2026-11-06 / 2026-11-06T13:45:00.5) → Excel の 1900 年基準の通し番号 */
export function odfDateSerial(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^\s*(-?\d{1,6})-(\d{1,2})-(\d{1,2})(?:T(\d{1,2}):(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?)?/.exec(s);
  if (!m) return null;
  const sec = m[6] ? Number(m[6]) : 0;
  // 【修正 0.769】年は setUTCFullYear で決める。Date.UTC は 0〜99 年を 1900 年代と読むので、0.766 までは西暦 99 年を 1999 年と出した
  // (0.680 のレビューの FODS の紀元初期の日付)
  const dt = new Date(Date.UTC(2000, 0, 1));
  dt.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
  dt.setUTCHours(m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, Math.floor(sec), Math.round((sec % 1) * 1000));
  const ms = dt.getTime();
  if (!Number.isFinite(ms)) return null;
  // xlsx の t="d" と同じ (1900-03-01 より前は、Excel にだけある 1900-02-29 の分を合わせる)
  return (ms - (ms < Date.UTC(1900, 2, 1) ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30))) / 86400000;
}
/** office:time-value (PT12H30M05S・-PT1H) → 日の割合 */
export function odfTimeFraction(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^\s*(-)?P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?\s*$/.exec(s);
  if (!m) return null;
  const d = (m[2] ? +m[2] : 0) + ((m[3] ? +m[3] : 0) * 3600 + (m[4] ? +m[4] : 0) * 60 + (m[5] ? +m[5] : 0)) / 86400;
  return m[1] ? -d : d;
}

// ---- 表示形式 (number:*-style → Excel の書式記号) -----------------------------------------------
const digits = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(30, Math.floor(v))) : 0);   // 【追加 0.760】桁数 (0〜30)
// 書式記号の文字の囲み (中の " は除く)
const quoteLit = (s: string) => s ? '"' + s.replaceAll('"', '') + '"' : '';
const FMT_COLORS: Record<string, string> = { '#FF0000': '[Red]', '#0000FF': '[Blue]', '#00FF00': '[Green]', '#000000': '[Black]', '#FFFFFF': '[White]', '#FFFF00': '[Yellow]', '#FF00FF': '[Magenta]', '#00FFFF': '[Cyan]' };
/** 表示形式 1 つ (map を含まない) の書式記号。直せない要素があれば null */
function dataStyleCode(st: Element): string | null {
  const kind = odfLocalName(st);
  let out = '';
  const color = hex6(odfAttr(odfChild(st, 'text-properties'), 'color'));
  if (color && FMT_COLORS[color]) out += FMT_COLORS[color];
  // 和暦 (元号) の暦を使う要素か
  const calGengou = (e: Element) => /gengou/i.test(odfAttr(e, 'calendar') || '');
  let gengou = false;
  for (const e of odfChildren(st)) {
    const n = odfLocalName(e);
    const long = odfAttr(e, 'style') === 'long';
    switch (n) {
      case 'text-properties': case 'map': break;
      case 'text': {
        const t = e.textContent || '';
        if (kind === 'percentage-style') out += t.split('%').map(quoteLit).join('%');
        else out += quoteLit(t);
        break;
      }
      case 'fill-character': break;
      case 'number': {
        // 【修正 0.760】桁数は 0〜30 に切る (Excel の上限)。0.755 までは number:decimal-places="300000000" で 3 億文字の書式記号を作った
        const dec = digits(ooxmlNum(odfAttr(e, 'decimal-places'), 0));
        const minDec = digits(ooxmlNum(odfAttr(e, 'min-decimal-places'), dec));
        const minInt = ooxmlNum(odfAttr(e, 'min-integer-digits'), 1);
        const group = odfAttr(e, 'grouping') === 'true';
        // 【追加 0.3384】空白で埋める桁 (Excel の ?)。整数部は loext:max-blank-integer-digits の桁、小数部は number:decimal-replacement=" " の
        // ときの省ける桁。LibreOffice は ?.??? をこう書く。0.3383 までは 0.### にして、1.5 を「1.5  」でなく「1.5」と出し、桁が揃わなかった
        // (OpenDocument を読むオープンソースとの突き合わせ E6)
        const blank = group ? 0 : Math.max(0, Math.min(minInt, 30, ooxmlNum(odfAttr(e, 'max-blank-integer-digits'), 0)));
        const spaceDec = odfAttr(e, 'decimal-replacement') === ' ';
        let ip = ('?'.repeat(blank) + '0'.repeat(Math.max(0, Math.min(minInt, 30) - blank))) || '#';
        if (group) ip = minInt <= 0 ? '#,###' : (minInt === 1 ? '#,##0' : '#,' + ip);
        let fp = '';
        if (dec > 0) fp = '.' + '0'.repeat(Math.min(dec, minDec)) + (spaceDec ? '?' : '#').repeat(Math.max(0, dec - minDec));
        const factor = ooxmlNum(odfAttr(e, 'display-factor'), 1);
        let scale = '';
        if (factor === 1000) scale = ',';
        else if (factor === 1000000) scale = ',,';
        // 【修正 0.769】1・1000・100 万のほかの表示用の除数 (100 など) は書式記号で表せないので、書かれた表示の文字を使う。
        // 0.766 までは除数を捨て、100 で割って見せる数量が 100 倍に見えた (0.680 のレビューの FODS の表示用除数)
        else if (factor !== 1) return null;
        // 【修正 0.1119】小数の桁の指定が無く、1 桁以上・桁区切りなし・間の文字なしの number:number は LibreOffice の「標準」
        // (Excel の General を LibreOffice が書く形。min-integer-digits="1" だけを持つ)。0.1118 までは小数 0 桁にしたので 1.5 が 2 になった
        if (odfAttr(e, 'decimal-places') === null && odfAttr(e, 'min-decimal-places') === null && odfAttr(e, 'min-integer-digits') !== null && !group && minInt === 1 && factor === 1 && !odfChildren(e, 'embedded-text').length) {
          out += 'General';
          break;
        }
        // 【修正 0.769】数字の間に置く文字 (number:position は小数点から左へ数えた桁)。0.766 までは位置を見ずに後ろに足した (0.680 のレビューの FODS の区切り文字)
        const emb = odfChildren(e, 'embedded-text').map(t => ({ pos: Math.max(0, Math.min(30, ooxmlNum(odfAttr(t, 'position'), 0))), s: quoteLit(t.textContent || '') }));
        if (emb.length && !group) {
          // 【変更 0.820】文字の左にも桁の置き場を 1 つ残す (pos + 1 桁)。0.819 までは pos 桁にしたので、文字が頭に来て
          // 12345 の位置 3 の - が「-12345」になった (0.680 のレビューの FODS の区切り文字。旧 0.795 の直し)
          const width = Math.max(ip === '#' ? 1 : ip.length, ...emb.map(x => x.pos + 1));
          const ipDigits = ip === '#' ? ['#'] : ip.split('');
          while (ipDigits.length < width) ipDigits.unshift('#');
          // 右から pos 桁目の左に入れる (pos 0 は整数部の右端)
          let built = '';
          for (let k = 0; k < ipDigits.length; k++) {
            const fromRight = ipDigits.length - k;
            for (const x of emb) if (x.pos === fromRight && x.pos > 0) built += x.s;
            built += ipDigits[k];
          }
          for (const x of emb) if (x.pos === 0) built += x.s;
          out += built + fp + scale;
        } else {
          out += ip + fp + scale;
          for (const t of emb) out += t.s;   // 桁区切りと一緒のときは、今までどおり後ろに足す
        }
        break;
      }
      case 'scientific-number': {
        const dec = digits(ooxmlNum(odfAttr(e, 'decimal-places'), 2));
        const exp = digits(ooxmlNum(odfAttr(e, 'min-exponent-digits'), 2));
        // 【修正 0.769】指数の間隔 (exponent-interval。工学表記の 3 など) と指数の符号 (forced-exponent-sign)。
        // 0.766 までは読まず、指数をいつも 1 刻み・+ 付きで出した (0.680 のレビューの FODS の指数間隔)
        const iv = Math.max(1, Math.min(9, ooxmlNum(odfAttr(e, 'exponent-interval'), 1)));
        const sign = odfAttr(e, 'forced-exponent-sign') === 'false' ? 'E-' : 'E+';
        out += '#'.repeat(iv - 1) + '0' + (dec > 0 ? '.' + '0'.repeat(Math.min(30, dec)) : '') + sign + '0'.repeat(Math.max(1, Math.min(9, exp)));
        break;
      }
      case 'fraction': {
        // 【修正 0.3384】整数部は number:min-integer-digits があれば出す ("0" でも)。LibreOffice は # ?/? を min-integer-digits="0"、
        // ?/? を属性なしで書く。0.3383 までは 1 以上のときだけ出したので、# ?/? の 22/7 が「3 1/7」でなく「22/7」になった (突き合わせ E1)
        const hasInt = odfAttr(e, 'min-integer-digits') !== null;
        const mi = ooxmlNum(odfAttr(e, 'min-integer-digits'), 0);
        const dv = odfAttr(e, 'denominator-value');
        const nd = Math.max(1, Math.min(9, ooxmlNum(odfAttr(e, 'min-numerator-digits'), 1)));
        let dd = Math.max(1, Math.min(9, ooxmlNum(odfAttr(e, 'min-denominator-digits'), 1)));
        // 【修正 0.769】分母の上限 (max-denominator-value)。9・99・999・9999 は桁数で表せる。それ以外 (4 など) は書式記号で表せないので、
        // 書かれた表示の文字を使う。0.766 までは上限を見ず、上限より大きい分母で出した (0.680 のレビューの FODS の分母の上限)
        const maxDen = odfAttr(e, 'max-denominator-value');
        if (!dv && maxDen) {
          const md = ooxmlNum(maxDen, 0);
          const k = [9, 99, 999, 9999].indexOf(md);
          if (k < 0) return null;
          dd = k + 1;
        }
        out += (hasInt ? (mi > 0 ? '0'.repeat(Math.min(mi, 30)) : '#') + ' ' : '') + '?'.repeat(nd) + '/' + (dv ? dv : '?'.repeat(dd));
        break;
      }
      case 'currency-symbol': out += quoteLit((e.textContent || '').trim() || '¥'); break;
      case 'year':
        if (calGengou(e)) { gengou = true; out += long ? 'ee' : 'e'; }
        else out += long ? 'yyyy' : 'yy';
        break;
      case 'era': gengou = true; out += long ? 'ggg' : 'g'; break;
      case 'month': {
        const textual = odfAttr(e, 'textual') === 'true';
        out += textual ? (long ? 'mmmm' : 'mmm') : (long ? 'mm' : 'm');
        break;
      }
      case 'day': out += long ? 'dd' : 'd'; break;
      case 'day-of-week': out += calGengou(e) || /ja/.test(odfAttr(st, 'language') || '') ? (long ? 'aaaa' : 'aaa') : (long ? 'dddd' : 'ddd'); break;
      case 'quarter': return null;
      case 'week-of-year': return null;
      case 'hours': {
        const over = kind === 'time-style' && odfAttr(st, 'truncate-on-overflow') === 'false';
        out += over ? (long ? '[hh]' : '[h]') : (long ? 'hh' : 'h');
        break;
      }
      case 'minutes': {
        // 【修正 0.769】時の無い経過時間 (truncate-on-overflow="false") は分から積む ([mm])。0.766 までは 60 分で 0 に戻し、90 分を 30 分と出した。
        // 時も秒も無い分だけの書式は、書式記号では月と読まれるので (Excel の m)、書かれた表示の文字を使う。0.766 までは 45 分を月の 12 と出した
        // (0.680 のレビューの FODS の累積分・単独の分)
        const kinds = odfChildren(st).map(odfLocalName);
        const before = kinds.slice(0, kinds.indexOf('minutes'));
        const over = kind === 'time-style' && odfAttr(st, 'truncate-on-overflow') === 'false';
        if (over && !before.includes('hours')) { out += long ? '[mm]' : '[m]'; break; }
        if (!kinds.includes('hours') && !kinds.includes('seconds')) return null;
        out += long ? 'mm' : 'm';   // 時・秒と並ぶので分と読まれる
        break;
      }
      case 'seconds': {
        const dec = digits(ooxmlNum(odfAttr(e, 'decimal-places'), 0));
        const kinds = odfChildren(st).map(odfLocalName);
        const before = kinds.slice(0, kinds.indexOf('seconds'));
        const over = kind === 'time-style' && odfAttr(st, 'truncate-on-overflow') === 'false';
        const el = over && !before.includes('hours') && !before.includes('minutes');   // 【修正 0.769】秒から始まる経過時間も積む
        out += (el ? (long ? '[ss]' : '[s]') : (long ? 'ss' : 's')) + (dec > 0 ? '.' + '0'.repeat(Math.min(3, dec)) : '');
        break;
      }
      // 【変更 0.3384】日本語の表示形式は 午前/午後 (LibreOffice と同じ。突き合わせ E5)。0.3383 までは AM・PM と出した
      case 'am-pm': out += /^ja\b/.test(odfAttr(st, 'language') || '') ? '午前/午後' : 'AM/PM'; break;
      case 'boolean': return 'General';
      case 'text-content': out += '@'; break;
      default: return null;   // 知らない部品 (直さずに表示の文字を使う)
    }
  }
  if (kind === 'text-style' && !/@/.test(out)) out += '@';
  if (!out) return kind === 'number-style' ? 'General' : null;
  if (gengou) out = '[$-411]' + out;
  return out;
}
/** 表示形式の名前 → 書式記号 (style:map の条件は Excel の区画に直す)。直せなければ null */
export function odfFormatCode(name: string, styles: Map<string, Element>, depth = 0): string | null {
  const st = styles.get(name);
  if (!st || depth > 3) return null;
  let main = dataStyleCode(st);
  if (main === null) return null;
  // 【追加 0.1119】漢数字・大字・全角数字 (number:transliteration-format="一"・"壱"・"１")。LibreOffice は Excel の [DBNum] をこれで書く。
  // transliteration-style="long" は位取り (千二百三十四)、short は 1 字ずつ
  const tf = odfAttr(st, 'transliteration-format');
  const dbn = tf === '一' || tf === '〇' ? 1 : tf === '壱' ? 2 : tf === '１' ? 3 : 0;
  // 【変更 0.3384】long の位取りは LibreOffice の書き方 (十・百の前の一は省き、千・万の前は書く: 一千二百三十四・十万。突き合わせ E4)。
  // medium (LibreOffice の NatNum7・8) は万で区切って 1 字ずつ (一万二三四五)。0.3383 までは long を Excel の [DBNum1] の位取り (千二百三十四)、
  // medium を 1 字ずつ (一二三四五) にしていた
  const tsty = odfAttr(st, 'transliteration-style');
  if (dbn) main = '[DBNum' + dbn + '][QdLo]' + (tsty === 'long' ? '[QdPlace]' : tsty === 'medium' ? '[QdMan]' : '') + main;
  const maps = odfChildren(st, 'map');
  if (!maps.length) return main;
  const parts: string[] = [];
  for (const m of maps.slice(0, 2)) {
    const cond = /^\s*value\(\)\s*(>=|<=|>|<|=|!=)\s*(-?[\d.]+)\s*$/.exec(odfAttr(m, 'condition') || '');
    const target = odfAttr(m, 'apply-style-name');
    if (!cond || !target) return main;
    const code = odfFormatCode(target, styles, depth + 1);
    if (code === null) return null;
    // 「0 以上」「0 より大きい」で正の数の区画と負の数の区画に分ける、よくある形はそのまま区画にする
    // 【修正 0.769】2 区画の書式は 1 つ目が正と 0、2 つ目が負の数 (符号は書式の文字で出す)。そのまま区画にできるのは「0 以上」で、
    // 元の書式が - や ( を文字に持つ (負の数の見た目を自分で書いている) ときだけ。「0 より大きい」は 0 の行き先が変わり、
    // 符号の文字の無い元の書式は負の数の符号が消えるので、書かれた表示の文字を使う (0.680 のレビューの FODS の条件付き数値書式)
    if (maps.length === 1 && cond[2] === '0' && (cond[1] === '>=' || cond[1] === '>')) {
      return cond[1] === '>=' && /"[^"]*[-(−][^"]*"/.test(main) ? code + ';' + main : null;
    }
    if (cond[1] === '!=') return main;
    parts.push('[' + (cond[1] === '=' ? '=' : cond[1]) + cond[2] + ']' + code);
  }
  return parts.join(';') + ';' + main;
}

// ---- 書式 (style:style の継承をたどって XlXf にする) -----------------------------------------------
interface OdsProps { cell: Record<string, string>; para: Record<string, string>; text: Record<string, string>; data: string | null; }
interface OdsStyleSet {
  cell: Map<string, Element>;       // family="table-cell" の名前 → 要素
  text: Map<string, Element>;       // family="text" (文字の一部の書式)
  table: Map<string, Element>; col: Map<string, Element>; row: Map<string, Element>;
  data: Map<string, Element>;       // 表示形式
  defaults: Map<string, Element>;   // style:default-style (family ごと)
  fonts: Map<string, string>;       // style:font-face の名前 → 書体名
}
function newStyleSet(): OdsStyleSet {
  return { cell: new Map(), text: new Map(), table: new Map(), col: new Map(), row: new Map(), data: new Map(), defaults: new Map(), fonts: new Map() };
}
const DATA_STYLES = /^(number|currency|percentage|date|time|boolean|text)-style$/;
// 書式の要素 (書体の宣言・セルの書式・数の表示形式) を集める
function collectStyles(set: OdsStyleSet, root: Element | null | undefined) {
  if (!root) return;
  for (const sec of odfChildren(root)) {
    const n = odfLocalName(sec);
    if (n === 'font-face-decls') {
      for (const f of odfChildren(sec, 'font-face')) {
        const nm = odfAttr(f, 'name');
        const fam = (odfAttr(f, 'font-family') || nm || '').replace(/^['"]|['"]$/g, '');
        if (nm) set.fonts.set(nm, fam);
      }
    } else if (n === 'styles' || n === 'automatic-styles') {
      for (const s of odfChildren(sec)) {
        const sn = odfLocalName(s), name = odfAttr(s, 'name');
        if (sn === 'default-style') { const fam = odfAttr(s, 'family'); if (fam) set.defaults.set(fam, s); continue; }
        if (!name) continue;
        if (DATA_STYLES.test(sn)) { set.data.set(name, s); continue; }
        if (sn !== 'style') continue;
        const fam = odfAttr(s, 'family');
        if (fam === 'table-cell') set.cell.set(name, s);
        else if (fam === 'text') set.text.set(name, s);
        else if (fam === 'table') set.table.set(name, s);
        else if (fam === 'table-column') set.col.set(name, s);
        else if (fam === 'table-row') set.row.set(name, s);
      }
    }
  }
}
// 要素の属性を、名前空間を外した名前 → 値で into に重ねる
export function attrsOf(el: Element | null, into: Record<string, string>) {
  if (!el || !el.attributes) return;
  for (let i = 0; i < el.attributes.length; i++) {
    let n = el.attributes[i].localName || el.attributes[i].name;
    const k = n.indexOf(':');
    if (k >= 0) n = n.slice(k + 1);
    // 4 辺まとめての罫線 (fo:border) は、親の書式の辺ごとの罫線を上書きする
    if (n === 'border') for (const side of ['border-left', 'border-right', 'border-top', 'border-bottom']) delete into[side];
    into[n] = el.attributes[i].value;
  }
}
/** セルの書式を、既定 → 親 → 子の順に重ねる */
function cellProps(set: OdsStyleSet, name: string | null): OdsProps {
  const chain: Element[] = [];
  const seen = new Set<string>();
  let cur = name;
  while (cur && !seen.has(cur) && chain.length < 16) {
    seen.add(cur);
    const s = set.cell.get(cur);
    if (!s) break;
    chain.unshift(s);
    cur = odfAttr(s, 'parent-style-name');
  }
  const p: OdsProps = { cell: {}, para: {}, text: {}, data: null };
  const def = set.defaults.get('table-cell');
  for (const s of def ? [def, ...chain] : chain) {
    attrsOf(odfChild(s, 'table-cell-properties'), p.cell);
    attrsOf(odfChild(s, 'paragraph-properties'), p.para);
    attrsOf(odfChild(s, 'text-properties'), p.text);
    const ds = odfAttr(s, 'data-style-name');
    if (ds) p.data = ds;
  }
  return p;
}
// 書式の文字の値から書体 (名前・日本語の書体・大きさ・太字・斜体・下線・色) を作る
function fontOf(set: OdsStyleSet, t: Record<string, string>): XlFont {
  const nm = t['font-name'] ? (set.fonts.get(t['font-name']) || t['font-name']) : (t['font-family'] || null);
  // 【追加 0.3384】日本語の書体 (font-name-asian)。0.3383 までは見ず、日本語の文字も欧文の書体の名前 (Liberation Sans など) で描いた (突き合わせ E7)
  const ea = t['font-name-asian'] ? (set.fonts.get(t['font-name-asian']) || t['font-name-asian']) : (t['font-family-asian'] || null);
  const szPx = t['font-size'] && !/%/.test(t['font-size']) ? odfLenPx(t['font-size']) : null;   // 割合 (120%) は見ない
  const sz = szPx === null ? null : Math.round(pxToPt(szPx) * 100) / 100;
  const ul = t['text-underline-style'];
  const strike = t['text-line-through-style'];
  const pos = t['text-position'] || '';
  const color = t['use-window-font-color'] === 'true' && !t['color'] ? null : hex6(t['color']);
  const lift = /^super/.test(pos) ? 1 : (/^sub/.test(pos) ? -1 : Math.sign(parseFloat(pos) || 0));
  return {
    name: cleanFont(nm), nameEa: ea ? cleanFont(ea) : null, sz, b: t['font-weight'] === 'bold' || ooxmlNum(t['font-weight'], 0) >= 600, i: t['font-style'] === 'italic' || t['font-style'] === 'oblique',
    u: ul && ul !== 'none' ? (t['text-underline-type'] === 'double' ? 'double' : 'single') : null,
    strike: !!strike && strike !== 'none', color,
    va: lift > 0 ? 'superscript' : (lift < 0 ? 'subscript' : null)
  };
}
/** 罫線 1 辺 ("0.74pt solid #000000" / "none") */
export function odfBorder(s: string | null | undefined): XlBorderSide | null {
  if (!s || /^\s*none\s*$/i.test(s) || /hidden/i.test(s)) return null;
  const parts = s.trim().split(/\s+/);
  let w = 0.75, style = 'solid', color = '#000000';
  for (const x of parts) {
    const px = odfLenPx(x);
    if (px !== null && /\d/.test(x)) { w = pxToPt(px); continue; }
    if (/^#/.test(x)) { color = hex6(x) || color; continue; }
    if (/^(solid|double|dotted|dashed|dash-dot|dash-dot-dot|groove|ridge|inset|outset|fine-dashed|wave)$/i.test(x)) style = x.toLowerCase();
  }
  if (w <= 0) return null;
  let xs: string;
  if (style === 'double') xs = 'double';
  else if (style === 'dotted') xs = w > 1.2 ? 'mediumDashDotDot' : 'dotted';
  else if (/dash/.test(style)) xs = w > 1.2 ? 'mediumDashed' : 'dashed';
  else xs = w >= 2.3 ? 'thick' : (w > 1.2 ? 'medium' : 'thin');
  return { style: xs, color };
}
const H_ALIGN: Record<string, string> = { start: 'left', left: 'left', end: 'right', right: 'right', center: 'center', justify: 'justify' };
const V_ALIGN: Record<string, string> = { top: 'top', middle: 'center', bottom: 'bottom' };
// セルの書式 (背景・罫線・揃え・折り返し・表示形式) を、Excel と同じ形 (XlXf) にする
function xfOf(set: OdsStyleSet, p: OdsProps, fmtCode: string | null): XlXf {
  const c = p.cell;
  const bg = c['background-color'];
  const fill = bg && bg !== 'transparent' ? hex6(bg) : null;
  const all4 = odfBorder(c['border']);
  const border: XlBorder = {
    l: c['border-left'] !== undefined ? odfBorder(c['border-left']) : all4,
    r: c['border-right'] !== undefined ? odfBorder(c['border-right']) : all4,
    t: c['border-top'] !== undefined ? odfBorder(c['border-top']) : all4,
    b: c['border-bottom'] !== undefined ? odfBorder(c['border-bottom']) : all4
  };
  // 【追加 0.3483】斜線 (style:diagonal-bl-tr・style:diagonal-tl-br)
  const up = c['diagonal-bl-tr'] ? odfBorder(c['diagonal-bl-tr']) : null, down = c['diagonal-tl-br'] ? odfBorder(c['diagonal-tl-br']) : null;
  if (up) border.up = up;
  if (down) border.down = down;
  const hasBorder = !!(border.l || border.r || border.t || border.b || border.up || border.down);
  const ta = p.para['text-align'];
  const fix = c['text-align-source'] !== 'value-type';
  const h = ta && fix ? (H_ALIGN[ta] || null) : null;
  const v = c['vertical-align'] ? (V_ALIGN[c['vertical-align']] || null) : null;
  const wrap = c['wrap-option'] === 'wrap';
  const indentPx = odfLenPx(p.para['margin-left']) || 0;
  const rotDeg = ooxmlNum(c['rotation-angle'], 0);
  const vert = c['direction'] === 'ttb' || p.para['writing-mode'] === 'tb-rl';
  let rot = 0;
  if (vert) rot = 255;
  else if ((p.para['writing-mode'] || c['writing-mode']) === 'bt-lr') rot = 90;   // 【追加 0.1119】ODF 1.4 の下から上へ読む縦書き = 左へ 90 度回した文字
  else if (rotDeg) { const d = ((Math.round(rotDeg) % 360) + 360) % 360; rot = d <= 90 ? d : (d >= 270 ? 90 + (360 - d) : 0); }
  const align: XlAlign | null = (h || v || wrap || indentPx || rot || c['shrink-to-fit'] === 'true')
    ? { h, v, wrap, indent: Math.round(indentPx / 9), rot, shrink: c['shrink-to-fit'] === 'true' } : null;
  return { font: fontOf(set, p.text), fill, border: hasBorder ? border : null, align, fmt: fmtCode || 'General' };
}

// ---- ブック -------------------------------------------------------------------------------------
interface OdsSources {
  content: Document; styles: Document | null; settings: Document | null;
  media: OfficeMedia | null;     // ZIP の中の画像 (fods は null。base64 を読む)
  urls: OfficeUrls; format: string;
  z?: OfficeZip | null;          // 【追加 0.854】埋め込みのグラフ (Object N/content.xml) を読むための器
}
interface OdsSettings { active: string | null; tables: Map<string, Record<string, string>>; showGrid: boolean | null; }
// settings.xml の表示の設定 (開くシート、シートごとの設定、枠線を出すか) を読む
function readSettings(doc: Document | null): OdsSettings {
  const out: OdsSettings = { active: null, tables: new Map(), showGrid: null };
  if (!doc) return out;
  const root = doc.documentElement;
  const settings = odfChild(root, 'settings');   // settings.xml も fods も office:settings の下
  for (const set of odfDescendants(settings, 'config-item-set')) {
    if (odfAttr(set, 'name') !== 'ooo:view-settings') continue;
    const views = odfChildren(set, 'config-item-map-indexed').find(m => odfAttr(m, 'name') === 'Views');
    const view = views ? odfChild(views, 'config-item-map-entry') : null;
    if (!view) break;
    for (const it of odfChildren(view, 'config-item')) {
      if (odfAttr(it, 'name') === 'ActiveTable') out.active = it.textContent;
      if (odfAttr(it, 'name') === 'ShowGrid') out.showGrid = it.textContent === 'true';
    }
    const tables = odfChildren(view, 'config-item-map-named').find(m => odfAttr(m, 'name') === 'Tables');
    for (const e of odfChildren(tables, 'config-item-map-entry')) {
      const name = odfAttr(e, 'name');
      if (!name) continue;
      const rec: Record<string, string> = {};
      for (const it of odfChildren(e, 'config-item')) { const k = odfAttr(it, 'name'); if (k) rec[k] = it.textContent || ''; }
      out.tables.set(name, rec);
    }
    break;
  }
  return out;
}
// OpenDocument の表計算 (ods・fods) を読み、Excel と同じ形の帳簿 (XlWorkbook) にする
export async function readOds(src: OdsSources): Promise<XlWorkbook> {
  const set = newStyleSet();
  const sroot = src.styles ? src.styles.documentElement : null;
  const croot = src.content.documentElement;
  if (sroot && sroot !== croot) collectStyles(set, sroot);
  collectStyles(set, croot);   // 自動の書式は content (fods は同じ要素で全部)
  const sheetEl = odfPath(croot, 'body', 'spreadsheet');
  if (!sheetEl) throw new OfficeError('OpenDocument の表計算として読めませんでした (シートの本体がありません)。');
  const settings = readSettings(src.settings);
  // 【追加 0.769】日付の基準 (table:calculation-settings の table:null-date)。1904-01-01 なら数の 0 は 1904 年 1 月 1 日 (Excel の 1904 年基準と同じ)。
  // 0.766 までは見ずに 1899-12-30 として、数で持つ日付が 1462 日ずれた (0.740 のレビューの ODF 日付基準)。ほかの基準は今までどおり 1899-12-30 で読む
  const nullDate = odfAttr(odfChild(odfChild(sheetEl, 'calculation-settings'), 'null-date'), 'date-value');
  // 【修正 0.857】空白は \s。0.769 の式は s (文字の s) になっていて、前後に空白のある値と、時差の付いた値 (1904-01-01Z) を 1904 年基準と認めなかった (0.802 のレビューの D8)
  const date1904 = /^\s*1904-0?1-0?1(?:T|Z|[+-]\d|\s*$)/.test(nullDate || '');
  // 書式の表 (xfs)。0 番は Default
  const xfs: XlXf[] = [];
  const xfIdx = new Map<string, number>();
  const rawXf = new Set<number>();   // 数の表示形式を直せなかった書式 (書かれた表示の文字をそのまま出す)
  const xfFor = (styleName: string | null, forceRight = false): number => {
    const key = (styleName || '') + (forceRight ? '\u0001R' : '');
    const hit = xfIdx.get(key);
    if (hit !== undefined) return hit;
    const p = cellProps(set, styleName || 'Default');
    let code: string | null = null;
    if (p.data) { try { code = odfFormatCode(p.data, set.data); } catch { code = null; } }
    const xf = xfOf(set, p, code);
    if (forceRight) xf.align = Object.assign({ v: null, wrap: false, indent: 0, rot: 0, shrink: false }, xf.align || {}, { h: (xf.align && xf.align.h) || 'right' });
    xfs.push(xf);
    xfIdx.set(key, xfs.length - 1);
    if (p.data && code === null) rawXf.add(xfs.length - 1);
    return xfs.length - 1;
  };
  xfFor('Default');
  const dp = cellProps(set, 'Default');
  const df = fontOf(set, dp.text);
  const defaultFont = { name: df.name || 'Liberation Sans', sz: df.sz || 10 };
  const mdw = maxDigitWidth(defaultFont.name, defaultFont.sz);
  const sheets: XlSheetEntry[] = [];
  let active = 0;
  odfChildren(sheetEl, 'table').forEach((t, i) => {
    const name = odfAttr(t, 'name') || ('Sheet' + (i + 1));
    const ts = set.table.get(odfAttr(t, 'style-name') || '');
    const display = odfAttr(odfChild(ts, 'table-properties'), 'display');
    if (settings.active === name) active = i;
    const cfg = settings.tables.get(name) || {};
    sheets.push({ name, state: display === 'false' ? 'hidden' : 'visible', kind: 'sheet',
      load: async () => readOdsTable(t, set, { xfFor, xfs, rawXf, dateShift: date1904 ? -1462 : 0 }, mdw, cfg, settings.showGrid, src) });
  });
  if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
  if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
  return { format: src.format, date1904, sheets, active, xfs, defaultFont };
}

// ---- セルの文字 ----------------------------------------------------------------------------------
interface CellText { text: string; runs: XlRun[] | null; link: string | null; }
// セルの文字を読む (段落・書式付きの区切り・リンク。非表示の書式の文字は出さない)
function cellText(cell: Element, set: OdsStyleSet): CellText {
  const runs: XlRun[] = [];
  let link: string | null = null, styled = false;
  const fontCache = new Map<string, XlFont>();
  const hiddenStyle = new Set<string>();
  // 【修正 0.769】文字の書式は親 (style:parent-style-name) から順に重ねる。0.766 までは子の書式だけを見て、親の赤・太字が消えた
  // (0.720 のレビューの FODS 文字スタイル継承)。非表示 (text:display="none") の書式の文字は出さない (0.720 のレビューの FODS 非表示文字)
  const spanFont = (name: string | null): XlFont | null => {
    if (!name) return null;
    const hit = fontCache.get(name);
    if (hit) return hit;
    const chain: Element[] = [];
    const seen = new Set<string>();
    // 【変更 0.818】親は、親の無いスタイルか、一度たどったスタイル (循環) まで全部たどる。0.769 までは 16 段で打ち切り、17 段目から上の
    // 太字・非表示 (text:display="none") を落とした (0.795 のレビューの文字スタイル継承深度。ODF 1.3 の親の探し方に段の上限は無い)。
    // たどる数は文字のスタイルの数を超えない
    for (let cur: string | null = name; cur && !seen.has(cur);) {
      seen.add(cur);
      const st = set.text.get(cur);
      if (!st) break;
      chain.unshift(st);
      cur = odfAttr(st, 'parent-style-name');
    }
    if (!chain.length) return null;
    const t: Record<string, string> = {};
    for (const st of chain) attrsOf(odfChild(st, 'text-properties'), t);
    if (t['display'] === 'none') hiddenStyle.add(name);
    const f = fontOf(set, t);
    fontCache.set(name, f);
    return f;
  };
  const push = (s: string, f: XlFont | null) => {
    if (!s) return;
    const last = runs[runs.length - 1];
    if (last && last.font === f) last.text += s; else runs.push({ text: s, font: f });
  };
  const walk = (el: Element, f: XlFont | null, depth: number) => {
    if (depth > 20) return;
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { push((n.nodeValue || '').replace(/[ \t\r\n]+/g, ' '), f); continue; }   // ODF の空白は 1 つにまとめる (続く空白は text:s で書かれる)
      if (n.nodeType !== 1) continue;
      const e = n as Element, k = odfLocalName(e);
      if (k === 's') push(' '.repeat(Math.min(1000, ooxmlNum(odfAttr(e, 'c'), 1))), f);
      else if (k === 'tab') push('\t', f);
      else if (k === 'line-break') push('\n', f);
      else if (k === 'span') {
        const sn = odfAttr(e, 'style-name');
        const sf = spanFont(sn);
        if (sn && hiddenStyle.has(sn)) continue;
        if (sf) styled = true;
        walk(e, sf || f, depth + 1);
      }
      else if (k === 'a') { if (!link) link = safeUrl(odfAttr(e, 'href')); walk(e, f, depth + 1); }
      else if (k === 'annotation' || k === 'note' || k === 'bookmark' || k === 'bookmark-start' || k === 'bookmark-end' || k === 'soft-page-break') continue;
      else walk(e, f, depth + 1);
    }
  };
  let first = true;
  for (const p of odfChildren(cell)) {
    const k = odfLocalName(p);
    if (k !== 'p' && k !== 'h') continue;
    if (!first) push('\n', null);
    first = false;
    walk(p, null, 0);
  }
  const text = runs.map(r => r.text).join('');
  return { text, runs: styled ? runs : null, link };
}

// ---- シート -------------------------------------------------------------------------------------
interface XfTable { xfFor: (styleName: string | null, forceRight?: boolean) => number; xfs: XlXf[]; rawXf: Set<number>; dateShift: number; }
/** 属性の値を、同じ局所名のものまで全部 (office:value-type と calcext:value-type など) */
function oaAll(el: Element, name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < el.attributes.length; i++) {
    let n = el.attributes[i].localName || el.attributes[i].name;
    const k = n.indexOf(':');
    if (k >= 0) n = n.slice(k + 1);
    if (n === name) out.push(el.attributes[i].value);
  }
  return out;
}
/** ODF の数式 (of:=[.B2]*[$表2.C3];…) を、見せるための A1 の形 (=B2*表2!C3,…) にする */
export function odfFormulaText(f: string) {
  const s = f.replace(/^[a-z]+:/i, '');
  // 【修正 0.769】引用符の中の文字列は書き換えない。0.766 までは文字列定数の中の [ ] と ; も参照・区切りとして書き換えた (0.680 のレビューの FODS の数式ヒント)
  return s.split(/("(?:[^"]|"")*"?)/).map((part, i) => i % 2 ? part : part.replace(/\[([^\]]*)\]/g, (_m, inner: string) => inner.split(':').map(p => {
    const k = p.lastIndexOf('.');
    const sheet = k > 0 ? p.slice(0, k).replace(/^\$/, '').replace(/^'(.*)'$/, '$1') : '';
    return (sheet ? sheet + '!' : '') + p.slice(k + 1);
  }).join(':')).replaceAll(';', ',')).join('');
}
// 表 1 枚を、Excel と同じ形のシート (行・列の幅・結合・リンク・図・固定した行と列) にする
function readOdsTable(t: Element, set: OdsStyleSet, X: XfTable, mdw: number, cfg: Record<string, string>, showGrid: boolean | null, src: OdsSources): Promise<XlSheet> {
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: cfg['ShowGrid'] ? cfg['ShowGrid'] === 'true' : (showGrid === null ? true : showGrid), showZeros: cfg['ShowZeroValues'] !== 'false',
    defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  // 固定した行と列 (分割の種類 2 = 固定)
  const hFix = cfg['HorizontalSplitMode'] === '2', vFix = cfg['VerticalSplitMode'] === '2';
  if (hFix || vFix) {
    const cols = hFix ? ooxmlNum(cfg['HorizontalSplitPosition'], 0) : 0, rows = vFix ? ooxmlNum(cfg['VerticalSplitPosition'], 0) : 0;
    if (cols > 0 || rows > 0) sh.freeze = { rows, cols };
  }
  // 列 (列ごとの既定の書式は、書式の書かれていないセルに使う)
  const colDefault: (string | null)[] = [];   // 0 始まり。描くのは先頭の ODS_MATERIAL_REPEAT 列まで
  let c0 = 0;
  // 【修正 0.769】グループの非表示 (table:display="false") を中の列・行に引き継ぐ。0.766 までは見ず、畳んだ内訳や補助の列も出た
  // (0.701 のレビューの FODS 非表示グループ)
  const groupOff = (e: Element) => odfLocalName(e).endsWith('-group') && odfAttr(e, 'display') === 'false';
  const readCols = (parent: Element, gh = false) => {
    for (const e of odfChildren(parent)) {
      if (c0 >= SHEET_COLS) return;
      const k = odfLocalName(e);
      if (k === 'table-columns' || k === 'table-header-columns' || k === 'table-column-group') { readCols(e, gh || groupOff(e)); continue; }
      if (k !== 'table-column') continue;
      const rep = Math.max(1, Math.min(SHEET_COLS, ooxmlNum(odfAttr(e, 'number-columns-repeated'), 1)));
      const cs = set.col.get(odfAttr(e, 'style-name') || '');
      const wPx = odfLenPx(odfAttr(odfChild(cs, 'table-column-properties'), 'column-width'));
      const vis = odfAttr(e, 'visibility');
      const dcs = odfAttr(e, 'default-cell-style-name');
      const col: XlCol = { min: c0 + 1, max: Math.min(SHEET_COLS, c0 + rep), width: wPx !== null ? wPx / mdw : null,
        hidden: gh || vis === 'collapse' || vis === 'filter', s: dcs && dcs !== 'Default' ? X.xfFor(dcs) : 0 };
      sh.cols.push(col);
      for (let c = col.min; c <= Math.min(col.max, ODS_MATERIAL_REPEAT); c++) colDefault[c - 1] = dcs;
      c0 += rep;
    }
  };
  readCols(t);
  // 塗りか罫線のある書式 (空のセルでも見える) か
  const visibleXf = (s: number) => { const x = X.xfs[s]; return !!x && !!(x.fill || x.border); };
  const anchors: { el: Element; r: number; c: number }[] = [];
  let r0 = 0, cells = 0;
  // 行 1 つ (繰り返しの数を含む) のセルを読む。gh は畳んで隠した行の組 (table-row-group) の中か
  const readRow = (row: Element, gh: boolean) => {
    const r = r0 + 1;   // この行 (繰り返しの 1 回目) の番号
    const rep0 = Math.max(1, ooxmlNum(odfAttr(row, 'number-rows-repeated'), 1));
    const rp = odfChild(set.row.get(odfAttr(row, 'style-name') || ''), 'table-row-properties');
    const hPx = odfLenPx(odfAttr(rp, 'row-height'));
    const vis = odfAttr(row, 'visibility');
    const hidden = gh || vis === 'collapse' || vis === 'filter';
    const rowDefault = odfAttr(row, 'default-cell-style-name');
    const built = new Map<number, XlCell>();
    const rowLinks: [number, string][] = [];
    const rowMerges: { c: number; sr: number; sc: number }[] = [];   // 【追加 0.769】繰り返しの 2 行目からも同じ結合を置く
    let cc = 0, hasContent = false;
    for (const ce of odfChildren(row)) {
      if (cc >= SHEET_COLS) break;
      const k = odfLocalName(ce);
      if (k !== 'table-cell' && k !== 'covered-table-cell') continue;
      const rep = Math.max(1, ooxmlNum(odfAttr(ce, 'number-columns-repeated'), 1));
      if (k === 'covered-table-cell') { cc += rep; continue; }   // 結合に覆われたセル (値が残っていても出さない)
      const styleName = odfAttr(ce, 'style-name') || rowDefault || colDefault[cc] || null;
      const types = oaAll(ce, 'value-type');   // office:value-type と calcext:value-type
      const vt = types[0] || null;
      const ct = cellText(ce, set);
      const formula = odfAttr(ce, 'formula');
      let v: XlCell['v'] = null, kind = 'n';
      if (types.includes('error')) { v = ct.text || '#N/A'; kind = 'e'; }
      else switch (vt) {
        case 'float': case 'percentage': case 'currency': v = ooxmlNum(odfAttr(ce, 'value'), null); break;
        case 'date': { const d = odfDateSerial(odfAttr(ce, 'date-value')); v = d === null ? null : d + X.dateShift; break; }
        case 'time': v = odfTimeFraction(odfAttr(ce, 'time-value')); break;
        case 'boolean': { const b = odfAttr(ce, 'boolean-value'); v = b === null ? null : (b === 'true' || b === '1'); kind = 'b'; break; }
        case 'string': v = odfAttr(ce, 'string-value') ?? ct.text; kind = 's'; break;
        default: if (ct.text) { v = ct.text; kind = 's'; }
      }
      let s = styleName && styleName !== 'Default' ? X.xfFor(styleName) : 0;
      // 数・日付・時刻の表示形式を直せなかったとき (と、値が読めなかったとき) は、書かれた表示の文字を右に寄せて出す
      // 日付・時刻・割合・通貨で表示形式が無い (General の) ときも、LibreOffice の既定の見た目 (表示の文字) にする
      const general = vt !== 'float' && (X.xfs[s] || X.xfs[0]).fmt === 'General';
      // 【追加 0.769】1900 年より前の日付は書式で出せないので、書かれた表示の文字にする
      const early = vt === 'date' && typeof v === 'number' && v < (X.dateShift ? 0 : 1);
      if (kind === 'n' && ct.text && (v === null || X.rawXf.has(s) || general || early)) { v = ct.text; kind = 's'; s = X.xfFor(styleName, true); }
      const rich = kind === 's' && ct.runs && ct.runs.length ? ct.runs : null;
      const spanC = Math.max(1, ooxmlNum(odfAttr(ce, 'number-columns-spanned'), 1));
      const spanR = Math.max(1, ooxmlNum(odfAttr(ce, 'number-rows-spanned'), 1));
      const frames = odfChildren(ce, 'frame');
      const any = v !== null && v !== '';
      const keep = any || (s !== 0 && visibleXf(s)) || spanC > 1 || spanR > 1 || frames.length > 0;
      // 中身のあるセルは上限まで並べる。書式だけのセルが広く繰り返されている (行の残り全部の塗りなど) ときは並べない
      const n = !keep ? 0 : (any ? Math.min(rep, ODS_MATERIAL_REPEAT) : (rep > ODS_MATERIAL_REPEAT ? 0 : rep));
      for (let i = 0; i < n && cc + i < SHEET_COLS; i++) {
        const col = cc + i + 1;
        const cell: XlCell = { v, t: kind, s, rich };
        if (formula) cell.f = odfFormulaText(formula);
        built.set(col, cell);
        if (any) hasContent = true;
        // 【修正 0.5551】結合の範囲はシートの端で抑えるだけにする (大きすぎる結合は xlsx と同じく表 sheet-view が使わない。XML スプレッドシートと同じ直し)
        if (spanC > 1 || spanR > 1) rowMerges.push({ c: col, sr: Math.min(spanR, SHEET_ROWS), sc: Math.min(spanC, SHEET_COLS) });
        if (ct.link) rowLinks.push([col, ct.link]);
        for (const fr of frames) anchors.push({ el: fr, r, c: col });
      }
      cc += rep;
    }
    // 行の繰り返し: 中身のある行は上限まで並べる。書式だけの行は少ない繰り返しだけ。空の行は高さ・非表示だけを残す
    // 【変更 0.820】中身のある行は、シートのセルの数の上限 (ODS_CELLS。下で数える) まで並べる。0.819 までは 1,024 回までにし、
    // 1,025 行目からの値を読み落とした (0.680 のレビューの FODS の繰り返しの行。旧 0.795 の直し)
    const times = !built.size ? 0 : (hasContent ? rep0 : (rep0 > ODS_MATERIAL_REPEAT ? 0 : rep0));
    const custom = hPx !== null || hidden;
    const ht = hPx !== null ? Math.round(pxToPt(hPx) * 100) / 100 : null;
    for (let i = 0; i < rep0 && r + i <= SHEET_ROWS; i++) {
      if (i < times && cells <= ODS_CELLS) {
        cells += built.size;
        sh.rows.set(r + i, { ht, hidden, s: null, cells: i === 0 ? built : new Map(built) } as XlRow);
        for (const [c, url] of rowLinks) if (sh.links.size < SHEET_LINKS) sh.links.set((r + i) + ',' + c, url);
        // 【修正 0.769】繰り返しの行の結合。0.766 までは 1 行目にだけ置き、2 行目からは横の結合が消えた (0.680 のレビューの FODS 繰り返し行の結合)
        for (const m of rowMerges) sh.merges.push({ r1: r + i, c1: m.c, r2: r + i + m.sr - 1, c2: m.c + m.sc - 1 });
      } else if (custom && i < ODS_MATERIAL_REPEAT) sh.rows.set(r + i, { ht, hidden, s: null, cells: new Map() });
      else {
        // 【追加 0.818】中身の無い高さ・非表示の行が ODS_MATERIAL_REPEAT 行を超えて続くときは、残りを 1 つの続いた行として持つ。
        // 0.769 までは 1,025 行目から行の情報が無く、非表示のグループの空の行が既定の高さで出た (0.795 のレビューの非表示繰返し行)
        if (custom && i >= times) (sh.rowRuns || (sh.rowRuns = [])).push({ r1: r + i, r2: Math.min(r + rep0 - 1, SHEET_ROWS), ht, hidden });
        break;
      }
    }
    r0 += rep0;
  };
  const readRows = (parent: Element, gh = false) => {
    for (const e of odfChildren(parent)) {
      if (r0 >= SHEET_ROWS || cells > ODS_CELLS) return;
      const k = odfLocalName(e);
      if (k === 'table-rows' || k === 'table-header-rows' || k === 'table-row-group') { readRows(e, gh || groupOff(e)); continue; }
      if (k === 'table-row') readRow(e, gh);
    }
  };
  readRows(t);
  return placeFrames(sh, t, anchors, src);
}

// ---- 画像 (draw:frame の draw:image) --------------------------------------------------------------
async function frameMedia(fr: Element, src: OdsSources): Promise<OfficeMediaRef | null> {
  // 【追加 0.854】埋め込みのグラフは SVG の絵にする (読めなければ、下の代わりの画像か枠)
  const obj = odfChild(fr, 'object');
  if (obj) {
    const m = await embeddedImage(obj, src.z || null, odfLenPx(odfAttr(fr, 'width')) || 0, odfLenPx(odfAttr(fr, 'height')) || 0, src.urls);   // 【変更 0.855】数式も
    if (m) return m;
  }
  // 【変更 0.3384】画像が 2 つ以上あるとき (1 つ目が SVG・2 つ目が PNG など) は、出せる最初のもの (突き合わせ E8)
  const imgs = odfChildren(fr, 'image');
  if (!imgs.length) return null;
  let last: OfficeMediaRef | null = null;
  for (const img of imgs) {
    last = await frameImage(img, src);
    if (last && last.url) return last;
  }
  return last;
}
// 画像の枠 (draw:image) の中身を引く: 包みの中のファイルか、埋め込んだ base64 か
async function frameImage(img: Element, src: OdsSources): Promise<OfficeMediaRef | null> {
  const href = odfAttr(img, 'href');
  if (href && src.media && !/^[a-z][a-z0-9+.-]*:/i.test(href)) return src.media.get(href.replace(/^\.\//, ''));
  const bin = odfChild(img, 'binary-data');
  if (bin?.textContent) {
    try {
      return mediaFromBytes(base64ToBytes(bin.textContent), src.urls, null);   // 【変更 0.1821】common/base64 (F1)
    } catch { return { url: null, kind: 'unknown' }; }
  }
  return { url: null, kind: 'unknown' };
}
/** "Sheet1.E10" / "'表 1'.E10" / "$Sheet1.$E$10" → { r, c } (1 始まり) */
export function odfCellAddress(s: string | null | undefined): { r: number; c: number } | null {
  if (!s) return null;
  const m = /\.?\$?([A-Za-z]{1,3})\$?(\d{1,7})\s*$/.exec(s);
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: +m[2], c };
}
// 図・グラフの枠 (draw:frame) を、つないだセルの位置からシートの図 (XlDrawing) にする
async function placeFrames(sh: XlSheet, t: Element, anchors: { el: Element; r: number; c: number }[], src: OdsSources): Promise<XlSheet> {
  const emu = (px: number | null) => Math.round((px || 0) * EMU_PER_PX);
  const theme = { colors: {}, fonts: { majorLatin: null, majorEa: null, minorLatin: null, minorEa: null }, lineW: [EMU_PER_PX] };
  // 【修正 0.860】同じ枠 (draw:frame の要素) の画像は 1 回だけ取り出す。0.859 までは、画像の入ったセルを number-columns-repeated で繰り返した fods で、
  //   繰り返しの数だけ base64 を解いて Blob を作った (4 MB の画像 × 1,000 回。0.802 のレビューの D7)
  const medias = new Map<Element, Promise<OfficeMediaRef | null>>();
  const push = async (fr: Element, kind: string, from: XlDrawing['from'], to: XlDrawing['to'], pos: XlDrawing['pos']) => {
    let got = medias.get(fr);
    if (!got) medias.set(fr, got = frameMedia(fr, src));
    const pic = await got;
    if (!pic) return;   // 画像の無い枠 (文字の枠など) は描かない
    const w = odfLenPx(odfAttr(fr, 'width')), hh = odfLenPx(odfAttr(fr, 'height'));
    sh.drawings.push({ kind, from, to, ext: w !== null && hh !== null ? { cx: emu(w), cy: emu(hh) } : null, pos, node: fr, ctx: { theme }, pic });
  };
  for (const a of anchors.slice(0, ODS_FRAMES)) {
    // セルに付いた枠。svg:x・svg:y はそのセルの中のずれ。終わりのセル (table:end-cell-address) があれば、そこまでの大きさにする
    const from = { c: a.c - 1, cOff: emu(odfLenPx(odfAttr(a.el, 'x'))), r: a.r - 1, rOff: emu(odfLenPx(odfAttr(a.el, 'y'))) };
    const end = odfCellAddress(odfAttr(a.el, 'end-cell-address'));
    if (end) await push(a.el, 'twoCellAnchor', from, { c: end.c - 1, cOff: emu(odfLenPx(odfAttr(a.el, 'end-x'))), r: end.r - 1, rOff: emu(odfLenPx(odfAttr(a.el, 'end-y'))) }, null);
    else await push(a.el, 'oneCellAnchor', from, null, null);
  }
  // シートに付いた枠 (table:shapes。位置はシートの左上から)
  for (const fr of odfChildren(odfChild(t, 'shapes'), 'frame').slice(0, ODS_FRAMES)) {
    await push(fr, 'absoluteAnchor', null, null, { x: emu(odfLenPx(odfAttr(fr, 'x'))), y: emu(odfLenPx(odfAttr(fr, 'y'))) });
  }
  return sh;
}

// ---- 入口 ---------------------------------------------------------------------------------------
/** ZIP の mimetype (無ければ manifest) から OpenDocument の種類を見る。ods・odt・odp・odg・odf・odc か null */
export async function odfKindOfZip(z: OfficeZip): Promise<string | null> {
  let mt: string | null = null;
  try { if (z.has('mimetype')) mt = ((await z.text('mimetype')) || '').trim(); } catch { mt = null; }
  if (!mt && z.has('content.xml') && z.has('META-INF/manifest.xml')) {
    try {
      const m = await z.text('META-INF/manifest.xml');
      const x = m ? /full-path="\/"[^>]*media-type="([^"]+)"|media-type="([^"]+)"[^>]*full-path="\/"/.exec(m) : null;
      mt = x ? (x[1] || x[2]) : null;
    } catch { mt = null; }
  }
  return odfKindOfMime(mt);
}
export function odfKindOfMime(mt: string | null | undefined): string | null {
  const m = /^application\/vnd\.oasis\.opendocument\.([a-z]+(?:-master)?)(-template)?/.exec((mt || '').trim());
  if (!m) return null;
  return ({ spreadsheet: 'ods', text: 'odt', presentation: 'odp', graphics: 'odg', formula: 'odf', chart: 'odc', image: 'odi', 'text-master': 'odm', database: 'odb' } as Record<string, string>)[m[1]] || 'odf';   // 【変更 0.824】image・text-master・database
}
/** 文書のプロパティ (meta.xml、fods は office:meta) */
export function readOdfMeta(doc: Document | null): DocProps {
  const out: DocProps = {};
  if (!doc) return out;
  const root = doc.documentElement;
  const meta = odfChild(root, 'meta');
  if (!meta) return out;
  // tx は meta.xml の項目 n の字。dt はその日時
  const tx = (n: string) => { const e = odfChild(meta, n); return e?.textContent ? e.textContent.trim() : ''; };
  // 【変更 0.2261】日付だけ (2026-12-11) は、その日の PC の時刻の 0 時に (40 回目のレビューの見送りの見直し)。
  // 【変更 0.2281】読み方は prelude の propDate (OOXML の core.xml・XML スプレッドシート 2003 と分け合う。48 回目のレビュー R2)
  const dt = (n: string) => propDate(tx(n));
  if (tx('title')) out.title = tx('title');
  if (tx('subject')) out.subject = tx('subject');
  if (tx('initial-creator')) out.creator = tx('initial-creator');
  if (tx('creator')) out.lastModifiedBy = tx('creator');
  if (!out.creator && out.lastModifiedBy) out.creator = out.lastModifiedBy;
  out.created = dt('creation-date');
  out.modified = dt('date');
  if (!out.created) delete out.created;
  if (!out.modified) delete out.modified;
  if (tx('generator')) out.application = tx('generator');
  return out;
}
/** ZIP の ods を読む (open から呼ぶ) */
export async function readOdsZip(z: OfficeZip, urls: OfficeUrls, format: string) {
  const content = await z.xml('content.xml');
  if (!content) throw new OfficeError('OpenDocument の表計算として読めませんでした (content.xml がありません)。');
  // 書式・設定・プロパティは無くても (壊れていても) 表は出せる
  const optional = (n: string) => z.xml(n).catch((e: unknown) => { ignored('ods の ' + n + ' は無くても表を出せる', e); return null; });
  const styles = await optional('styles.xml');
  const settings = await optional('settings.xml');
  const meta = await optional('meta.xml');
  const wb = await readOds({ content, styles, settings, media: makeMedia(z, urls), urls, format, z });
  return { wb, props: readOdfMeta(meta) };
}
/** 1 つの XML の ods (.fods) を読む */
export async function readFlatOds(text: string, urls: OfficeUrls, notes?: string[]) {   // 【変更 0.900】notes: 途中で壊れた XML の知らせを受ける (R6)
  const doc = parseXml(text, 'fods', notes);
  const root = doc.documentElement;
  if (odfLocalName(root) !== 'document') throw new OfficeError('OpenDocument のフラット XML として読めませんでした。');
  const kind = odfKindOfMime(odfAttr(root, 'mimetype'));
  if (kind && kind !== 'ods') throw new OfficeError(odfUnsupported(kind));
  const wb = await readOds({ content: doc, styles: doc, settings: doc, media: null, urls, format: 'fods' });
  return { wb, props: readOdfMeta(doc) };
}
/** 1 つの XML が OpenDocument か (先頭の 1 KB を見る) */
export function looksFlatOdf(head: string) {
  return /<office:document[\s>]/.test(head) || /urn:oasis:names:tc:opendocument:xmlns:office/.test(head);
}
// 【変更 0.824】odt (0.684)・odp と odg (0.824) も読むので、残りの種類 (データベースの odb など) の案内だけ。【変更 0.856】マスター文書の odm も読む。【変更 0.854】グラフの odc、【変更 0.855】数式の odf も読む
export function odfUnsupported(kind: string) {
  return 'この種類の OpenDocument (' + kind + ') の表示には対応していません (表計算の ods・文書の odt・プレゼンテーションの odp・図形描画の odg・グラフの odc・数式の odf・マスター文書の odm は表示できます)。';
}
