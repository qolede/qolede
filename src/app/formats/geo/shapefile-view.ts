// =================================================================================================
// 【追加 0.947】ESRI Shapefile の本体の側 (ShpView・Dbf・Prj・ShpEncoding)。
//   図形 (.shp) は CAD の解析の Worker が読み (src/cad-engine/shapefile.ts)、CAD の図と同じ画面で描く。
//   ここでは同じフォルダの同じ名前の .dbf (属性)・.prj (座標系)・.cpg (文字コード) を読み、属性の欄に行を出す。
//   図形を押すと、その地物を赤く強調し、.dbf のその行 (地物の属性) を属性の欄に出す。.dbf は 1 行ずつ読む (全体は読まない)。
//   .dbf を単独で開いたときは、CSV に直して表で見せる (formats/text/text-view)。
//   文字コード: .cpg → .dbf の言語ドライバ ID (29 バイト目) → 中身から推定 (UTF-8 として正しければ UTF-8、ほかは Shift_JIS)。
// 【変更 0.969】規格書 (1998) との突き合わせ: 面の内側は輪の向きで決まる (右手側が内側。外の輪は時計回り、穴は反時計回り)。
//   塗り・地物の選び方を偶奇 (evenodd) から巻き数 (nonzero) に変えた。正しい向きの面では同じで、穴が外の輪と同じ向き
//   (規格の言う「汚れた面」) のときだけ違い、規格どおり内側が重なるものとして塗る。
// =================================================================================================
import { ignored } from '../../../common/ignore';
import { DBF_MEMO_BYTES, SHP_DBF_SAMPLE_BYTES, SHP_DBF_TABLE_BYTES, SHP_SIDE_HEAD_BYTES } from '../../../common/limits';
import { escapeHtml, safeSanitize } from '../../base/prelude';
import { AppState } from '../../base/app-state';
import { installTapPick, layerShown, selectionStyle } from './geo-pick';   // 【追加 0.1733】
import { segDist } from '../../../cad-engine/cad-pick';   // 【追加 0.1733】
import type { FileRec } from '../../base/file-rec';
import { sniffTextEncoding } from '../../../common/text-encoding';
import { CadPoint, CadPolyline, ShpReader, shpBaseType } from '../../../cad-engine/index';
import { PlaneCoords, zoneOfEpsg } from './plane-coords';   // 【追加 0.972】平面直角座標系の原点 (.prj の投影の数値から系を決める)
import { Gl3d } from '../landxml/landxml-gl';   // 【追加 0.972】Z 付きの 3D の表示
import type { GlTin, Scene } from '../landxml/landxml-gl';
import type { CadDocument, CadEntity } from '../../../cad-engine/index';
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ
import { htmlButton } from '../../../common/html';   // 【追加 0.1733】
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
import { trimEndChars } from '../../../common/text-clip';

const row = (tag: string, val: string, cls = '') => '<div class="attr-row' + (cls ? ' ' + cls : '') + '"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';
// 【変更 0.5181】値は 254 バイトまでなので 1 度に作る (1 字ずつつないでいた)
const latin1 = (u8: Uint8Array) => u8.length <= 4096 ? String.fromCharCode.apply(null, u8 as unknown as number[]) : Array.from(u8, c => String.fromCharCode(c)).join('');
/**
 * 【追加 0.5181】文字の項目の値を文字にする。ASCII (0x80 未満、ESC を除く) だけの値は TextDecoder を通さずに作る
 * (1 値ごとの decode の呼び出しが、30 万行の .dbf を表にする時間の半分だった)。ASCII と同じ字になる文字コード (Shift_JIS・UTF-8・
 * EUC-JP・1 バイトの文字コードなど) のときだけ。UTF-16・ISO-2022-JP (ESC で字が変わる) はいつも decode。後ろの NUL・空白は除く
 */
const ASCII_SAME = (enc: string) => !/^(utf-16|iso-2022-jp|replacement)/i.test(enc);
function fieldText(b: Uint8Array, dec: TextDecoder, ascii: boolean): string {
  if (ascii) {
    let e = b.length;
    while (e > 0 && (b[e - 1] === 0 || b[e - 1] === 0x20)) e--;
    let i = 0;
    while (i < e && b[i] < 0x80 && b[i] !== 0x1B) i++;
    if (i === e) return e ? String.fromCharCode.apply(null, b.subarray(0, e) as unknown as number[]) : '';   // 【変更 0.5241】終わりの 0・空白はバイトで除いた
  }
  return trimEndChars(dec.decode(b), '\0 ');   // 【変更 0.5241】/[\0 ]+$/ は途中の長い空白の並びで字数の 2 乗になった
}

// -------------------------------------------------------------------------------------------------
// 文字コード
export const ShpEncoding = {
  /** .cpg の中身 (UTF-8・SJIS・932・CP932・ANSI 932 など) を TextDecoder の名前にする。分からなければ null */
  fromCpg(text: string): string | null {
    const t = String(text || '').replace(/^﻿/, '').trim().toUpperCase().replace(/^ANSI\s*/, '');
    if (!t) return null;
    if (/^(UTF-?8|65001)$/.test(t)) return 'utf-8';
    if (/^(S(HIFT)?[-_]?JIS|(CP|MS|WINDOWS-?)?932|WINDOWS-31J|X-SJIS)$/.test(t)) return 'shift_jis';
    if (/^(EUC[-_]?JP|20932|51932)$/.test(t)) return 'euc-jp';
    if (/^(ISO[-_]?2022[-_]?JP|50220|50221|50222)$/.test(t)) return 'iso-2022-jp';
    if (/^(UTF-?16(LE)?|1200)$/.test(t)) return 'utf-16le';
    // 【追加 0.969】ISO 8859 の書き方 (88591・8859-1・8859_1・ISO-8859-1)
    const iso = /^(?:ISO[-_ ]?)?8859[-_ ]?(\d{1,2})$/.exec(t);
    if (iso) { try { return new TextDecoder('iso-8859-' + iso[1]).encoding; } catch { return null; } }
    const n = /^(?:CP|WINDOWS-?)?(\d{3,5})$/.exec(t);
    // 【追加 0.952】中国語・韓国語・タイ語のコードページは、ブラウザーの知る名前にする (ibm936 などは断られ、Shift_JIS で読んで化けた)
    const CJK: Record<string, string> = { '936': 'gbk', '949': 'euc-kr', '950': 'big5', '874': 'windows-874' };
    const name = n ? (Object.hasOwn(CJK, n[1]) ? CJK[n[1]] : n[1] === '1252' || n[1].length === 4 && n[1].startsWith('125') ? 'windows-' + n[1] : (n[1] === '28591' ? 'iso-8859-1' : 'ibm' + n[1])) : t.toLowerCase();
    try { return new TextDecoder(name).encoding; } catch { return null; }
  },
  /** .dbf の言語ドライバ ID。日本語 (コードページ 932) だけを見る。0x57 (その PC の ANSI) などは分からないとして null */
  fromLdid(b: number): string | null {
    if (b === 0x13 || b === 0x7B) return 'shift_jis';
    return null;
  },
  /** 【追加 0.972】日本語でない言語ドライバ ID のコードページ (ブラウザーが読めるものだけ)。分からなければ null */
  LDID_OTHER: { 0x03: 'windows-1252', 0x57: '', 0x58: 'windows-1252', 0x59: 'windows-1252', 0x26: 'ibm866', 0x65: 'ibm866',
    0x4D: 'gbk', 0x7A: 'gbk', 0x4E: 'euc-kr', 0x79: 'euc-kr', 0x4F: 'big5', 0x78: 'big5', 0x50: 'windows-874', 0x7C: 'windows-874',
    0x7D: 'windows-1255', 0x7E: 'windows-1256', 0xC8: 'windows-1250', 0xC9: 'windows-1251', 0xCA: 'windows-1254', 0xCB: 'windows-1253',
    0xCC: 'windows-1257', 0x96: 'x-mac-cyrillic' } as Record<number, string>,
  fromLdidOther(b: number): string | null {
    const n = ShpEncoding.LDID_OTHER[b];
    if (!n) return null;
    try { return new TextDecoder(n).encoding; } catch { return null; }
  },
  label(enc: string) {
    return ({ 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS', 'euc-jp': 'EUC-JP', 'iso-2022-jp': 'ISO-2022-JP', 'utf-16le': 'UTF-16' } as Record<string, string>)[enc] || enc;
  },
  /** 決めた文字コードと、その理由 */
  resolve(cpgText: string | null, ldid: number, sample: Uint8Array): { enc: string; why: string } {
    if (cpgText !== null) {
      const c = ShpEncoding.fromCpg(cpgText);
      if (c) return { enc: c, why: '.cpg による' };
    }
    const l = ShpEncoding.fromLdid(ldid);
    if (l) return { enc: l, why: '.dbf の言語ドライバ ID 0x' + ldid.toString(16).toUpperCase().padStart(2, '0') + ' による' };
    const s = sniffTextEncoding(sample);
    const cpgNote = cpgText !== null ? ' (.cpg の「' + String(cpgText).trim().slice(0, 20) + '」は分からない名前)' : '';
    // 【追加 0.972】日本語でない言語ドライバ ID (1252・中国語・韓国語など)。日本のソフトが既定の値 (0x03 など) のまま Shift_JIS で
    // 書くことがあるので、中身が UTF-8 か Shift_JIS として正しく読めるときはそちらを先にし、どちらでも読めないときだけ ID に従う
    const o = ShpEncoding.fromLdidOther(ldid);
    const hex = '0x' + ldid.toString(16).toUpperCase().padStart(2, '0');
    // 【追加 0.977】中国語・韓国語や、ラテン文字でない言語の ID は、日本のソフトが既定値として書くことはまず無い。
    // 一方、その中身は Shift_JIS としても読めてしまう (GBK の「北京市」が半角カナになった) ので、UTF-8 でなければ ID に従う
    // 【追加 0.2501】中身が EUC-JP・JIS と見分けられたときは、ID より先にそれを使う (0.2500 までは中身を UTF-8 か Shift_JIS としか見なかった。E1)
    const sl = s.toLowerCase();
    // 中国語・韓国語の ID は今までどおり ID に従う (GBK の 2 バイトの字は EUC-JP としても読めてしまう)
    if ((sl === 'euc-jp' || sl === 'iso-2022-jp') && (!o || /^windows-125[0247]$/.test(o))) return { enc: sl, why: '中身から推定' + (o ? ' (言語ドライバ ID ' + hex + ' は ' + ShpEncoding.label(o) + ')' : '') + cpgNote };
    if (o && s !== 'utf-8' && !/^windows-125[0247]$/.test(o)) return { enc: o, why: '.dbf の言語ドライバ ID ' + hex + ' による' + cpgNote };
    if (o && s !== 'utf-8') {
      let sj = true;
      try { new TextDecoder('shift_jis', { fatal: true }).decode(sample); } catch { sj = false; }
      if (!sj) return { enc: o, why: '.dbf の言語ドライバ ID ' + hex + ' による' + cpgNote };
      return { enc: 'shift_jis', why: '中身から推定 (言語ドライバ ID ' + hex + ' は ' + ShpEncoding.label(o) + ' だが、Shift_JIS として読める)' + cpgNote };
    }
    // 【変更 0.2501】推し量った文字コードをそのまま (UTF-16 の BOM もそのとおりに。0.2500 までは UTF-8 以外を全部 Shift_JIS にした)
    return { enc: sl === 'shift_jis' ? 'shift_jis' : sl, why: '中身から推定' + cpgNote };
  }
};

// -------------------------------------------------------------------------------------------------
// dBASE の表 (.dbf)
// 【変更 0.1714】nullBit・varBit: VFP の隠しの項目 _NullFlags の中の、この項目の「値なし (NULL)」の印と「長さが短い」の印のビットの番号
interface DbfField { raw: Uint8Array; name: string; type: string; len: number; dec: number; off: number; nullBit?: number; varBit?: number }
// 【変更 0.1711】vfp: Visual FoxPro の表 (先頭のバイトが 0x30〜0x32)。hidden: 隠しの項目 (VFP の _NullFlags など) の数 (fields には入れない)。
// memo: 項目にメモ (M・G・P、VFP でない B) があるか
// 【変更 0.1714】nulls: VFP の _NullFlags の行の中の場所と長さ (無ければ null)
export interface DbfHead { version: number; records: number; headerLen: number; recordLen: number; ldid: number; fields: DbfField[]; updated: string;
  vfp: boolean; hidden: number; memo: boolean; nulls: { off: number; len: number } | null }
/** 【追加 0.1711】メモのファイル (.dbt・.fpt) から番号の中身を取り出す。無い・読めない番号は null */
export type DbfMemo = (index: number) => Uint8Array | null;
export const Dbf = {
  /** ヘッダーを読む (head は先頭から headerLen バイト以上)。項目名は decodeNames で文字にする */
  head(head: Uint8Array): DbfHead {
    if (head.length < 32) throw new Error('.dbf のヘッダーが短すぎます');
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const version = head[0];
    const records = dv.getUint32(4, true), headerLen = dv.getUint16(8, true), recordLen = dv.getUint16(10, true);
    if (headerLen < 33 || recordLen < 1) throw new Error('.dbf のヘッダーの値が不正です');
    const fields: DbfField[] = [];
    const desc: { p: number; e: number; type: string; len: number; dec: number; sys: boolean; flags: number }[] = [];
    for (let p = 32; p + 32 <= Math.min(head.length, headerLen) && head[p] !== 0x0D; p += 32) {
      let e = p; while (e < p + 11 && head[e] !== 0) e++;
      // 【追加 0.1711】VFP の項目の印 (18 バイト目) の 0x01 は隠しの項目 (_NullFlags。型 0)。行の中の場所は取るが列には出さない (dbfread と同じ)
      desc.push({ p, e, type: String.fromCharCode(head[p + 11]).toUpperCase(), len: head[p + 16], dec: head[p + 17], sys: head[p + 11] === 0x30 || (version >= 0x30 && version <= 0x32 && (head[p + 18] & 1) === 1), flags: head[p + 18] });
    }
    // 文字の項目は 17 バイト目も長さの上位 (Clipper・FoxPro の長い文字の項目)。
    // 【変更 0.969】dBASE の規格では文字の項目の小数の桁は 0。上位として読んだ長さの合計が 1 行の長さに合わないときは、
    // 規格どおり 16 バイト目だけを長さにする (小数の桁に 0 でない値を書くソフトで、項目の位置が全部ずれた)
    const sumWith = (ext: boolean) => desc.reduce((n, d) => n + (ext && d.type === 'C' ? d.len + d.dec * 256 : d.len), 1);
    const ext = desc.some(d => d.type === 'C' && d.dec) ? sumWith(true) === recordLen || sumWith(false) !== recordLen : false;
    let off = 1, hidden = 0;   // 先頭の 1 バイトは削除の印
    // 【追加 0.1714】VFP の _NullFlags のビットの割り当て (Microsoft の Table File Structure): 項目の並びの順に、Varchar・Varbinary (V・Q) は
    // 「長さが短い」のビットを 1 つ、値なしにできる項目 (印の 0x02) は「値なし」のビットを 1 つ (V・Q では長さのビットの次)。0.1713 までは
    // 見ておらず、短い V の値の後ろに長さのバイト (制御文字) が付き、値なし (NULL) の項目に空白や 0 を出した (27 回目のレビューの R4)
    const vfpTable = version >= 0x30 && version <= 0x32;
    let bit = 0, nulls: { off: number; len: number } | null = null;
    for (const d of desc) {
      const flen = ext && d.type === 'C' ? d.len + d.dec * 256 : d.len;
      if (d.sys) { hidden++; if (vfpTable && d.type === '0' && !nulls) nulls = { off, len: flen }; }
      else {
        const f: DbfField = { raw: head.slice(d.p, d.e), name: '', type: d.type, len: flen, dec: d.type === 'C' ? 0 : d.dec, off };
        if (vfpTable && (d.type === 'V' || d.type === 'Q')) f.varBit = bit++;
        if (vfpTable && (d.flags & 2)) f.nullBit = bit++;
        fields.push(f);
      }
      off += flen;
    }
    if (!fields.length) throw new Error('.dbf に項目がありません');
    const y = head[1], updated = y || head[2] ? (1900 + y) + '-' + String(head[2]).padStart(2, '0') + '-' + String(head[3]).padStart(2, '0') : '';
    const vfp = vfpTable;
    const memo = fields.some(f => f.type === 'M' || f.type === 'G' || f.type === 'P' || (f.type === 'B' && !vfp));
    return { version, records, headerLen, recordLen, ldid: head[29], fields, updated, vfp, hidden, memo, nulls: nulls && bit ? nulls : null };
  },
  /**
   * 【追加 0.1714】文字コードを推し量る見本から、文字の項目 (C・V) でない所を除く。整数・実数・日時・通貨・メモの番号 (I・O・B・T・Y・
   * VFP の M など) は 2 進の値で、0x80 以上のバイトが UTF-8 として読めないので、言語ドライバ ID の無い UTF-8 の表を Shift_JIS と
   * 推し量り、字が全部化けた (27 回目のレビューの R5)。文字の項目が 1 つも無ければ、そのまま返す
   */
  textBytes(h: DbfHead, rows: Uint8Array): Uint8Array {
    const tf = h.fields.filter(f => f.type === 'C' || f.type === 'V');
    if (!tf.length || tf.length === h.fields.length && !h.hidden) return rows;
    const per = tf.reduce((n, f) => n + f.len + 1, 0), n = Math.floor(rows.length / h.recordLen);
    const out = new Uint8Array(n * per);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const at = i * h.recordLen;
      for (const f of tf) { out.set(rows.subarray(at + f.off, Math.min(at + h.recordLen, at + f.off + f.len)), p); p += f.len; out[p++] = 0x20; }
    }
    return out.subarray(0, p);
  },
  decodeNames(h: DbfHead, dec: TextDecoder) {
    for (const f of h.fields) f.name = dec.decode(f.raw).trim() || '(名前なし)';
  },
  /** 1 行 (削除の印を含む recordLen バイト) を [項目名, 値] の並びにする */
  // 【変更 0.1711】memo: メモのファイルの読み手 (Dbf.memoReader)。あればメモの項目に中身を出す (無ければ今までどおり番号)
  values(h: DbfHead, rec: Uint8Array, dec: TextDecoder, memo?: DbfMemo | null): { deleted: boolean; vals: string[] } {
    const vals: string[] = [];
    const ascii = ASCII_SAME(dec.encoding);   // 【追加 0.5181】
    const nf = h.nulls, flag = (k: number | undefined) => nf != null && k !== undefined && (k >> 3) < nf.len && ((rec[nf.off + (k >> 3)] ?? 0) >> (k & 7) & 1) === 1;
    for (const f of h.fields) {
      // 【追加 0.1714】VFP の値なし (NULL) は空。短い V・Q は最後のバイトが値の長さ (27 回目のレビューの R4)
      if (flag(f.nullBit)) { vals.push(''); continue; }
      let b = rec.subarray(f.off, Math.min(rec.length, f.off + f.len));
      if (flag(f.varBit) && b.length) b = b.subarray(0, Math.min(b.length - 1, b[b.length - 1]));
      const dv = () => new DataView(b.buffer, b.byteOffset, b.length);
      let v: string;
      // 【追加 0.1711】Visual FoxPro の型 (dbfread の field_parser と同じ読み方): T 日時 (ユリウス日 + 午前 0 時からのミリ秒)、
      // Y 通貨 (8 バイトの整数 ÷ 10000)、B は VFP では 8 バイトの実数 (dBASE ではメモの番号)。0.1710 までは文字として読み、化けた
      if (f.type === 'T' && b.length === 8) { vals.push(Dbf.dateTime(dv().getUint32(0, true), dv().getUint32(4, true))); continue; }
      if (f.type === 'Y' && b.length === 8) { vals.push(Dbf.currency(dv().getBigInt64(0, true))); continue; }
      if (f.type === 'B' && h.vfp && b.length === 8) { vals.push(String(dv().getFloat64(0, true))); continue; }
      if ((f.type === 'M' || f.type === 'G' || f.type === 'P' || f.type === 'B') && memo) {
        // メモの番号: VFP は 4 バイトの整数、dBASE は 10 桁の数字 (dbfread の _parse_memo_index)
        const t = latin1(b).replaceAll('\0', '').trim();
        const n = b.length === 4 ? dv().getUint32(0, true) : /^\d+$/.test(t) ? Number(t) : 0;
        const m = n > 0 ? memo(n) : null;
        vals.push(!m ? '' : f.type === 'M' ? trimEndChars(dec.decode(m), '\0\x1a') : '(' + (f.type === 'P' ? '画像' : f.type === 'G' ? 'OLE の物' : '2 進') + ' ' + m.length.toLocaleString('ja-JP') + ' バイト)');
        continue;
      }
      if (f.type === 'C' || f.type === 'V') v = fieldText(b, dec, ascii);   // 【変更 0.5181】ASCII だけなら decode を通さない
      // 【変更 0.969】日付の「値なし」(00000000) は空にする (0000-00-00 と出した)
      else if (f.type === 'D') { const t = latin1(b).replaceAll('\0', '').trim(); v = /^0{8}$/.test(t) ? '' : /^\d{8}$/.test(t) ? t.slice(0, 4) + '-' + t.slice(4, 6) + '-' + t.slice(6) : t; }
      else if (f.type === 'L') { const t = latin1(b).trim().toUpperCase(); v = /^[TY]$/.test(t) ? '真' : /^[FN]$/.test(t) ? '偽' : ''; }
      else if (f.type === 'N' || f.type === 'F') { const t = latin1(b).replaceAll('\0', '').trim(); v = /^\*+$/.test(t) ? '' : t; }
      else if (f.type === 'I' && b.length === 4) v = String(new DataView(b.buffer, b.byteOffset, 4).getInt32(0, true));
      else if (f.type === 'O' && b.length === 8) v = String(new DataView(b.buffer, b.byteOffset, 8).getFloat64(0, true));
      // 【変更 0.1711】VFP のメモの番号は 4 バイトの整数 (文字として読んで化けた)。P (画像) も
      else if (f.type === 'M' || f.type === 'G' || f.type === 'B' || f.type === 'P') { const t = b.length === 4 ? String(dv().getUint32(0, true)) : latin1(b).replaceAll('\0', '').trim(); v = t && t !== '0' ? '(メモ ' + t + ')' : ''; }
      else v = fieldText(b, dec, ascii).trim();   // 【変更 0.5181】
      vals.push(v);
    }
    return { deleted: rec[0] === 0x2A, vals };
  },
  /** 【追加 0.1711】VFP の日時 (T): ユリウス日と午前 0 時からのミリ秒。日が 0 なら空 */
  dateTime(day: number, ms: number): string {
    if (!day) return '';
    const d = new Date((day - 2440588) * 86400000 + ms);   // 2440588 = 1970-01-01 のユリウス日
    if (!Number.isFinite(d.getTime())) return '';
    // 2 桁にそろえる
    const p = (n: number) => String(n).padStart(2, '0');
    const t = p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
    return String(d.getUTCFullYear()).padStart(4, '0') + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + (ms ? ' ' + t : '');
  },
  /** 【追加 0.1711】VFP の通貨 (Y): 8 バイトの整数を 10000 で割る (小数 4 桁。後ろの 0 は省く) */
  currency(v: bigint): string {
    const neg = v < 0n, a = neg ? -v : v;
    const frac = String(a % 10000n).padStart(4, '0').replace(/0+$/, '');
    return (neg ? '-' : '') + String(a / 10000n) + (frac ? '.' + frac : '');
  },
  /**
   * 【追加 0.1711】メモのファイルの読み手を作る (dbfread の memo.py と同じ決まり)。
   * .fpt (FoxPro): 見出しの 6〜7 バイト目が区画の大きさ (大きい方が先)、区画ごとに 種類 4 バイト・長さ 4 バイト (大きい方が先) と中身。
   * .dbt: dBASE III (先頭 0x83 の表) は 512 バイトの区画で 0x1A まで。dBASE IV は区画の先頭が FF FF 08 00 と長さ (小さい方が先)。
   *   区画の大きさは dBASE IV では見出しの 20〜21 バイト目 (0 なら 512)。
   */
  memoReader(bytes: Uint8Array, kind: 'fpt' | 'dbt', version: number): DbfMemo {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (kind === 'fpt') {
      const bs = bytes.length >= 8 ? dv.getUint16(6, false) || 512 : 512;
      return (i: number) => {
        const at = i * bs;
        if (at + 8 > bytes.length) return null;
        const len = dv.getUint32(at + 4, false);
        return at + 8 + len <= bytes.length ? bytes.subarray(at + 8, at + 8 + len) : null;
      };
    }
    const db4bs = bytes.length >= 22 ? dv.getUint16(20, true) : 0;
    return (i: number) => {
      const bs = version === 0x83 ? 512 : db4bs || 512;
      const at = i * bs;
      if (at >= bytes.length) return null;
      if (version !== 0x83 && at + 8 <= bytes.length && dv.getUint32(at, true) === 0x0008FFFF) {
        const len = dv.getUint32(at + 4, true);   // 長さは見出しの 8 バイトを含む
        const body = bytes.subarray(at + 8, Math.min(bytes.length, at + Math.max(8, len)));
        const e = body.indexOf(0x1F);
        return e >= 0 ? body.subarray(0, e) : body;
      }
      const rest = bytes.subarray(at);
      const e = rest.indexOf(0x1A);
      return e >= 0 ? rest.subarray(0, e) : rest;
    };
  },
  /** 表全体を CSV (UTF-8 の文字) にする。削除の印の付いた行は除く。【変更 0.1711】memo: メモのファイルの読み手 */
  toCsv(u8: Uint8Array, enc: string, memo?: DbfMemo | null): { csv: string; head: DbfHead; deleted: number; rows: number } {
    const h = Dbf.head(u8);
    const dec = new TextDecoder(enc);
    Dbf.decodeNames(h, dec);
    const q = (s: string) => /[",\r\n]|^\s|\s$/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;   // 【変更 0.5181】正規表現を 1 つに
    const lines = [h.fields.map(f => q(f.name)).join(',')];
    let deleted = 0;
    for (let i = 0; i < h.records; i++) {
      const at = h.headerLen + i * h.recordLen;
      if (at + h.recordLen > u8.length) break;
      const r = Dbf.values(h, u8.subarray(at, at + h.recordLen), dec, memo);
      if (r.deleted) { deleted++; continue; }
      lines.push(r.vals.map(q).join(','));
    }
    return { csv: lines.join('\r\n') + '\r\n', head: h, deleted, rows: lines.length - 1 };
  }
};

// -------------------------------------------------------------------------------------------------
// 座標系の定義 (.prj。中身は WKT)
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX'];
// 第 N 系 (ローマ数字)
const KANJI_ZONE = (n: number) => '第' + ROMAN[n] + '系';
export const Prj = {
  /** WKT から、人が読める座標系の名前を作る。分からないときは WKT の名前のまま */
  describe(wkt: string): { label: string; name: string; geographic: boolean; zone: number } {
    const t = String(wkt || '').replace(/^﻿/, '').trim();
    const head = /^\s*(PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS|COMPD_CS|COMPOUNDCRS)\s*\[\s*"([^"]*)"/i.exec(t);
    const kind = head ? head[1].toUpperCase() : '';
    const name = head ? head[2] : '';
    const all = t.toUpperCase().replace(/[\s_-]+/g, '');
    const datum = /JGD2024/.test(all) ? 'JGD2024' : /JGD2011/.test(all) ? 'JGD2011' : /JGD2000/.test(all) ? 'JGD2000' : /TOKYO/.test(all) ? '日本測地系 (旧)' : /WGS1984|WGS84/.test(all) ? 'WGS84' : '';
    // 座標系そのものの EPSG 番号。【変更 0.952】外側の括弧のすぐ内の AUTHORITY・ID だけを見る (外側に無い WKT で、内側の単位の
    // EPSG:9001 (メートル) を座標系の番号として出した)
    const depthAt: number[] = [];
    { let d = 0, q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (c === '"') q = !q; else if (!q && (c === '[' || c === '(')) d++; else if (!q && (c === ']' || c === ')')) d--; depthAt[i] = d; } }
    const ids = Array.from(t.matchAll(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/gi)).filter(m => (m.index || 0) > 0 && depthAt[(m.index || 0) - 1] === 1).map(m => Number(m[1]));
    const epsg = ids.length ? ids[ids.length - 1] : 0;
    let zone = 0;
    const zm = /JAPAN(?:PLANERECTANGULARCS|ZONE)([IVX]+|\d{1,2})(?![IVX\d])/.exec(all);
    if (zm) zone = /^\d+$/.test(zm[1]) ? Number(zm[1]) : ROMAN.indexOf(zm[1]);
    // EPSG の番号から: 第 I 系の番号 (JGD2011・JGD2000・旧日本測地系)。どれも第 XIX 系まで続き番号
    // 【変更 0.1107】JGD2024 の平面直角 + 標高の複合の座標系 (10162〜・11319〜) も (zoneOfEpsg)
    if (!zone && epsg) { const ez = zoneOfEpsg(epsg); if (ez) zone = ez.zone; }
    if (zone < 1 || zone > 19) zone = 0;
    // 【追加 0.972】名前・EPSG の番号で分からないときは、投影の数値 (横メルカトル・縮尺係数 0.9999・原点の緯度経度・偽の東距と北距 0)
    // が平面直角座標系のどの系の原点と同じかで決める
    let fromParams = false;
    if (!zone) { const z = Prj.zoneFromParams(t); if (z) { zone = z; fromParams = true; } }
    const geographic = /^GEOG|^GEOD/.test(kind);
    const ds = datum ? ' (' + datum + ')' : '';
    let label: string;
    if (zone) label = '平面直角座標系 ' + KANJI_ZONE(zone) + ds + (fromParams ? ' (投影の数値から)' : '');
    else if (geographic) label = '経緯度' + ds;
    else {
      const um = /UTMZONE(\d{1,2})([NS]?)/.exec(all);
      label = um ? 'UTM 座標系 第 ' + um[1] + ' 帯' + (um[2] === 'S' ? ' (南半球)' : '') + ds : (name || '名前の分からない座標系');
    }
    if (epsg) label += '、EPSG:' + epsg;
    return { label, name, geographic, zone };
  },
  /** 【追加 0.972】WKT の投影の数値から平面直角座標系の系 (1〜19) を決める。合わなければ 0。WKT 1 (PARAMETER) と WKT 2 の名前を読む */
  zoneFromParams(wkt: string): number {
    const up = wkt.toUpperCase();
    if (!/PROJECTION\s*\[\s*"TRANSVERSE[_ ]MERCATOR"|METHOD\s*\[\s*"TRANSVERSE MERCATOR"/.test(up)) return 0;
    const ps = new Map<string, number>();
    for (const m of wkt.matchAll(/PARAMETER\s*\[\s*"([^"]+)"\s*,\s*(-?[\d.]+(?:[eE][-+]?\d+)?)/gi)) ps.set(m[1].toLowerCase().replace(/[\s_]+/g, ''), Number(m[2]));
    // パラメーターの名前の候補を順に引く (どれも無ければ NaN)
    const get = (...names: string[]) => { for (const n of names) if (ps.has(n)) return ps.get(n) as number; return NaN; };
    const lat = get('latitudeoforigin', 'latitudeofnaturalorigin'), lon = get('centralmeridian', 'longitudeofnaturalorigin');
    const k = get('scalefactor', 'scalefactoratnaturalorigin');
    const fe = get('falseeasting'), fn = get('falsenorthing');
    if (!(Math.abs(k - 0.9999) < 1e-9) || (Number.isFinite(fe) && fe !== 0) || (Number.isFinite(fn) && fn !== 0)) return 0;
    const i = PlaneCoords.ORIGIN.findIndex(o => Math.abs(o[0] - lat) < 1e-6 && Math.abs(o[1] - lon) < 1e-6);
    return i + 1;
  }
};

// -------------------------------------------------------------------------------------------------
/** 【追加 0.969】閉じた輪 pts (始点を繰り返さない) の、点 (x, y) の周りの巻き数 (反時計回り +1・時計回り -1)。
 *  Shapefile の面は輪の向きで内側が決まるので、輪ぜんぶの巻き数の和が 0 でなければ内側 (規格の「右手側が内側」と同じ) */
export function windingOf(pts: { x: number; y: number }[], x: number, y: number): number {
  let w = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const cross = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
    if (a.y <= y) { if (b.y > y && cross > 0) w++; }
    else if (b.y <= y && cross < 0) w--;
  }
  return w;
}

// -------------------------------------------------------------------------------------------------
// 同じフォルダの同じ名前の関連ファイル
const SHP_SIDE_EXTS = ['shx', 'dbf', 'prj', 'cpg', 'sbn', 'sbx', 'qix', 'fix', 'shp.xml'];
interface ShpState {
  fileData: FileRec;
  dbf: Blob | null; head: DbfHead | null; dec: TextDecoder | null;
  byRec: Map<number, CadEntity[]>;   // 記録の番号 → 図形
  base: number;                      // 基本の図形の種類 (1・3・5・8・31)
  sel: number;                       // 選んでいる記録 (-1 = なし)
  baseRows: string;                  // 属性の欄の、選ぶ前の行
  seq: number;
  shp: Blob | null;                  // 【追加 0.972】本体 (.shp)。地物を押したとき、その記録の Z・M を読む
  meta: ShpMetaLike;                 // 【追加 0.972】
  geographic: boolean;               // 【追加 0.972】経緯度 (3D で東西・南北を m に直す)
}
type ShpMetaLike = NonNullable<CadDocument['_shp']>;
export const ShpView = {
  PICK_PX: 6,               // 線・点を拾う距離 (画面の画素)
  seq: 0,
  installed: false,
  find(fileData: FileRec, ext: string): FileRec | null { return ShpView.findSibling(fileData, ext); },
  async text(r: FileRec | null, max = SHP_SIDE_HEAD_BYTES): Promise<string | null> {
    if (!r || !r.file) return null;
    const u8 = new Uint8Array(await r.file.slice(0, max).arrayBuffer());
    return new TextDecoder(sniffTextEncoding(u8)).decode(u8);
  },
  /** .dbf のヘッダーと文字コードを決める。dbfFile が無ければ null */
  async openDbf(dbfFile: Blob, cpgText: string | null) {
    let u8 = new Uint8Array(await dbfFile.slice(0, SHP_SIDE_HEAD_BYTES).arrayBuffer());
    let h = Dbf.head(u8);
    if (h.headerLen > u8.length) { u8 = new Uint8Array(await dbfFile.slice(0, h.headerLen).arrayBuffer()); h = Dbf.head(u8); }
    // 【変更 0.952】見本は行の切れ目で切る (字の途中で切れると、UTF-8 の表が Shift_JIS と推し量られて全部化けた)
    const sampleLen = h.recordLen > 0 ? Math.max(h.recordLen, Math.floor(SHP_DBF_SAMPLE_BYTES / h.recordLen) * h.recordLen) : SHP_DBF_SAMPLE_BYTES;
    const sample = Dbf.textBytes(h, new Uint8Array(await dbfFile.slice(h.headerLen, h.headerLen + sampleLen).arrayBuffer()));   // 【変更 0.1714】
    const names = new Uint8Array(h.fields.reduce((n, f) => n + f.raw.length + 1, 0));
    let p = 0; for (const f of h.fields) { names.set(f.raw, p); p += f.raw.length + 1; names[p - 1] = 0x20; }
    const both = new Uint8Array(names.length + sample.length); both.set(names); both.set(sample, names.length);
    const r = ShpEncoding.resolve(cpgText, h.ldid, both);
    const dec = new TextDecoder(r.enc);
    Dbf.decodeNames(h, dec);
    return { head: h, dec, enc: r.enc, why: r.why };
  },
  /** 図面を開いたときに呼ぶ。属性の欄の HTML (エスケープ済み) を返し、図形を押せるようにする */
  // 【変更 0.1153】alive が偽 (.prj・.cpg・.dbf を読む間に別のファイルへ移った) なら、図面に付けず「3D」も出さない (0.1153 のレビューの R1)。
  //   0.1152 までは移った後でも offer3d が「3D」のボタンを出し、移った先 (写真・PDF など) に前の Shapefile の 3D が開けた
  async prepare(fileData: FileRec, doc: CadDocument, renderer: any, alive: () => boolean = () => true): Promise<string> {
    const m = doc._shp;
    if (!m) return '';
    const seq = ++ShpView.seq;
    let h = '';
    h += row('Shapefile', m.typeName + '、図形 ' + m.records.toLocaleString('ja-JP') + ' 件' + (m.nulls ? ' (うち「なし」' + m.nulls.toLocaleString('ja-JP') + ' 件)' : '') + '、頂点 ' + m.points.toLocaleString('ja-JP') + ' 個');
    const f = (v: number) => Number.isFinite(v) ? (Math.round(v * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) : '?';
    if (m.bbox.every(Number.isFinite)) h += row('範囲', 'X ' + f(m.bbox[0]) + ' 〜 ' + f(m.bbox[2]) + '、Y ' + f(m.bbox[1]) + ' 〜 ' + f(m.bbox[3]));
    if (m.zRange?.every(Number.isFinite)) h += row('Z の範囲', f(m.zRange[0]) + ' 〜 ' + f(m.zRange[1]));
    // 【追加 0.969】M (計測値) の範囲。規格の「値なし」(-10^38 より小さい) は「値なし」と書く
    // Z 付き・マルチパッチの M は省ける (省いたファイルは 0 〜 0 が多い) ので、0 〜 0 なら出さない
    if (m.mRange && ((m.shapeType >= 21 && m.shapeType <= 28) || m.mRange.some(v => v !== 0))) h += row('M の範囲', m.mRange.every(v => v === null) ? '値なし' : m.mRange.map(v => v === null ? '値なし' : f(v)).join(' 〜 '));
    // 【追加 0.969】規格 (ESRI の技術資料) に合わない所。描くのは今までどおりで、知らせるだけ
    const bad = [
      m.typeMismatch ? 'ヘッダーの種類 (' + m.typeName + ') と違う種類の図形 ' + m.typeMismatch.toLocaleString('ja-JP') + ' 件' : '',
      m.numberGaps ? '記録の番号が 1 からの続き番号でない記録 ' + m.numberGaps.toLocaleString('ja-JP') + ' 件 (属性は順番で対応させています)' : '',
      m.openRings ? '始点と終点が違う (閉じていない) 輪 ' + m.openRings.toLocaleString('ja-JP') + ' 個 (閉じて描いています)' : ''
    ].filter(Boolean);
    if (bad.length) h += row('規格に合わない所', '⚠ ' + bad.join('、'), 'attr-warn');
    // 座標系
    const prj = ShpView.find(fileData, 'prj');
    let prjNote = '';
    try {
      const wkt = await ShpView.text(prj);
      if (wkt !== null) {
        const d = Prj.describe(wkt);
        h += row('座標系', d.label + (d.name && !d.label.includes(d.name) ? ' (' + d.name + ')' : ''));
        if (d.zone) prjNote = 'X は東西 (測量の Y)、Y は南北 (測量の X)';
        if (d.geographic) prjNote = 'X は経度、Y は緯度 (度)。図は縦横の縮尺をそろえて描くので、東西に伸びて見えます';
      } else h += row('座標系', '定義のファイル (.prj) がありません');
    } catch { h += row('座標系', (prj ? prj.name : '.prj') + ' を読めませんでした'); }
    if (prjNote) h += row('座標の向き', prjNote);
    // 【追加 0.972】索引 (.shx)
    if (m.index === 'shx') h += row('索引 (.shx)', '記録の位置を索引から読みました');
    else if (m.index === 'shx-bad') h += row('索引 (.shx)', '⚠ ' + m.indexNote + '。索引は使わず、本体を頭から順に読みました', 'attr-warn');
    // 属性
    const dbfRec = ShpView.find(fileData, 'dbf'), cpgRec = ShpView.find(fileData, 'cpg');
    const st: ShpState = { fileData, dbf: null, head: null, dec: null, byRec: new Map(), base: shpBaseType(m.shapeType), sel: -1, baseRows: '', seq,
      shp: fileData.file || null, meta: m, geographic: /^X は経度/.test(prjNote) };
    const hasZM = !!(m.zRange || m.mRange);
    if (dbfRec?.file) {
      try {
        const cpg = await ShpView.text(cpgRec, 256);
        const o = await ShpView.openDbf(dbfRec.file, cpg);
        st.dbf = dbfRec.file; st.head = o.head; st.dec = o.dec;
        const names = o.head.fields.map(x => x.name);
        h += row('属性 (.dbf)', o.head.records.toLocaleString('ja-JP') + ' 行、項目 ' + names.length + ' 個: ' + names.slice(0, 20).join('、') + (names.length > 20 ? ' ほか ' + (names.length - 20) + ' 個' : ''));
        if (o.head.records !== m.records) h += row('属性の行数', '⚠ 図形の数 (' + m.records.toLocaleString('ja-JP') + ') と .dbf の行数 (' + o.head.records.toLocaleString('ja-JP') + ') が違います。順番で対応させています', 'attr-warn');
        h += row('文字コード', ShpEncoding.label(o.enc) + ' (' + o.why + ')');
      } catch (e) { h += row('属性 (.dbf)', dbfRec.name + ' を読めませんでした (' + ((e as Error).message || e) + ')'); }
    } else h += row('属性 (.dbf)', '属性のファイル (.dbf) がありません');
    const side = SHP_SIDE_EXTS.map(x => ShpView.find(fileData, x)).filter(Boolean).map(r => (r as FileRec).name);
    h += row('関連ファイル', side.length ? side.join('、') : 'ありません (.shp だけ)');
    if (st.head || hasZM) h += row('地物の属性', '図形を押すと、その地物の属性' + (hasZM ? (st.head ? 'と ' : '') + (m.zRange ? 'Z・' : '') + 'M の値' : '') + 'をここに出します');
    if (m.zRange) h += row('3D', '右下の操作盤の「3D」で、Z (高さ) を使って立体で見られます');
    st.baseRows = h;
    if (!alive()) return h;
    // 記録の番号 → 図形 (handle が記録の番号)
    for (const e of doc.entities()) {
      const k = Number(e.properties().handle);
      if (!Number.isInteger(k)) continue;
      let a = st.byRec.get(k);
      if (!a) st.byRec.set(k, a = []);
      a.push(e);
    }
    renderer.shpState = st;
    renderer.overlay = ShpView.overlay;
    ShpView.install(renderer.canvas);
    if (m.zRange) ShpView.offer3d(renderer, st);   // 【追加 0.972】
    return h;
  },
  // 図形を押したことを拾う (キャンバスは図面ごとに使い回すので、1 回だけ付ける。今の Renderer に shpState があるときだけ動く)
  install(canvas: HTMLCanvasElement | null) {
    if (ShpView.installed || !canvas) return;
    ShpView.installed = true;
    installTapPick(canvas, r => !!r.shpState, (r, sx, sy) => { void ShpView.pickAt(r, sx, sy); });   // 【変更 0.1733】押したことを拾うのは geo-pick に
  },
  /** 画面の点 (キャンバスの左上から CSS 画素) で地物を選ぶ */
  async pickAt(r: any, sx: number, sy: number) {
    const st: ShpState = r.shpState;
    const [vx, vy] = r._toVirtual(sx, sy);
    const [wx, wy] = r._screenToWorld(vx, vy);
    const k = ShpView.pick(st, wx, wy, ShpView.PICK_PX / r.view.scale, layerShown(r));
    st.sel = k;
    r._queueOverlay ? r._queueOverlay() : r._queueDraw();   // 【変更 0.1169】選んだ印だけ描き直す
    await ShpView.showRow(r, st, k);
  },
  /** 世界座標の点 (wx, wy) にある記録の番号。線・点は tol 以内で最も近いもの、無ければ点を含む面 (いちばん小さいもの)。無ければ -1 */
  pick(st: ShpState, wx: number, wy: number, tol: number, visible: (layer: string) => boolean = () => true): number {
    let best = -1, bestD = tol;
    let inBest = -1, inArea = Infinity;
    for (const [k, ents] of st.byRec) {
      // 【変更 0.969】内側は巻き数で決める (規格: 輪の向きの右手側が内側)。面積は向き付きの和 (穴は引く)。
      // マルチパッチの三角形は向きがそろわないので、輪ごとの面積の大きさを足す
      let winding = 0, area = 0, poly = false;
      for (const e of ents) {
        if (!visible(e.properties().layerName)) continue;
        if (e instanceof CadPoint) {
          const d = Math.hypot(e.pos.x - wx, e.pos.y - wy);
          if (d <= bestD) { bestD = d; best = k; }
        } else if (e instanceof CadPolyline) {
          const vs = e.vertices(), n = vs.length, closed = e.closed();
          let ringArea = 0;
          for (let i = 0; i < n - (closed ? 0 : 1); i++) {
            const a = vs[i].point, b = vs[(i + 1) % n].point;
            const d = segDist(wx, wy, a.x, a.y, b.x, b.y);
            if (d <= bestD) { bestD = d; best = k; }
            if (closed) ringArea += a.x * b.y - b.x * a.y;
          }
          if (closed) { poly = true; winding += windingOf(vs.map(v => v.point), wx, wy); area += st.base === 31 ? Math.abs(ringArea) : ringArea; }
        }
      }
      if (poly && (st.base === 5 || st.base === 31) && winding !== 0) {
        const a = Math.abs(area) / 2;
        if (a < inArea) { inArea = a; inBest = k; }
      }
    }
    return best >= 0 ? best : inBest;
  },
  /** 選んだ記録の .dbf の行を属性の欄に出す */
  async showRow(r: any, st: ShpState, k: number) {
    let h = '';
    if (k < 0) h = row('地物の属性', 'この位置に地物はありません', 'shp-pick');
    else {
      h += '<div class="attr-row attr-header shp-pick">地物 ' + (k + 1).toLocaleString('ja-JP') + ' 番の属性</div>';
      // 【追加 0.972】記録の番号が順番と違うときは書いておく (属性の行は仕様どおり順番で引く)
      const no = st.meta.recNos ? st.meta.recNos[k] : k + 1;
      if (no !== k + 1) h += row('記録の番号', no + ' (ファイルの中の ' + (k + 1).toLocaleString('ja-JP') + ' 番目。属性は順番で対応させています)', 'shp-pick attr-warn');
      // 【追加 0.972】Z・M を持つ種類は、その地物の Z・M の範囲 (.shp を読み直す)
      if ((st.meta.zRange || st.meta.mRange) && st.shp && st.meta.offsets[k] !== undefined) {
        const off = st.meta.offsets[k];
        const hb = await st.shp.slice(off, off + 8).arrayBuffer().then(b => new DataView(b), () => null);
        const len = hb && hb.byteLength === 8 ? hb.getInt32(4, false) * 2 : -1;
        const rb = len >= 4 && len <= 64 * 1048576 ? await st.shp.slice(off, off + 8 + len).arrayBuffer().catch((e: unknown) => { ignored('読めなければ Z・M を出さない', e); return null; }) : null;
        const zm = rb ? ShpReader.recordZM(new DataView(rb), 0) : null;
        const g = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 });
        const rg = (r: number[]) => r[0] === r[1] ? g(r[0]) : g(r[0]) + ' 〜 ' + g(r[1]);
        if (zm) {
          if (st.meta.zRange) h += row('Z (高さ)', zm.z ? rg(zm.z) + (zm.n > 1 ? ' (頂点 ' + zm.n.toLocaleString('ja-JP') + ' 個)' : '') : 'なし', 'shp-pick');
          if (st.meta.mRange) h += row('M (計測値)', zm.m ? rg(zm.m) : zm.mNoData ? '値なし' : 'なし (省かれています)', 'shp-pick');
        }
      }
      if (r.shpState !== st || st.sel !== k || window.currentCadRenderer !== r) return;   // 読む間に別の地物・図面へ移った
      if (!st.head || !st.dbf || !st.dec) h += row('属性', '属性のファイル (.dbf) がありません', 'shp-pick');
      else if (k >= st.head.records) h += row('属性', '.dbf にこの番号の行がありません', 'shp-pick');
      else {
        const at = st.head.headerLen + k * st.head.recordLen;
        // 【変更 0.952】読めないとき (移動・削除) は欄にそう書く (黙って前の地物の属性が残った)
        const rec = await st.dbf.slice(at, at + st.head.recordLen).arrayBuffer().then(b => new Uint8Array(b), () => null);
        // 読む間に別の地物・図面へ移った (図面を閉じても r は残るので、今の図面かも見る)
        if (r.shpState !== st || st.sel !== k || window.currentCadRenderer !== r) return;
        if (!rec) h += row('属性', '⚠ 属性のファイル (.dbf) を読めませんでした (移動・削除されたかもしれません)', 'shp-pick attr-warn');
        else {
          const v = Dbf.values(st.head, rec, st.dec);
          if (v.deleted) h += row('属性', '⚠ この行には削除の印が付いています', 'shp-pick attr-warn');
          st.head.fields.forEach((f, i) => { h += row(f.name, v.vals[i], 'shp-pick'); });
        }
      }
    }
    r.sxfRows = st.baseRows.replace(/<div class="attr-row"><span class="attr-tag">地物の属性<\/span>[^<]*<\/div>/, '') + h;
    const el = document.getElementById('overlay-attr');
    if (!el || r.fileData !== st.fileData) return;
    el.querySelectorAll('.shp-pick').forEach(x => x.remove());
    for (const x of Array.from(el.querySelectorAll('.attr-row'))) {
      const t = x.querySelector('.attr-tag');
      if (t && t.textContent === '地物の属性') x.remove();
    }
    el.insertAdjacentHTML('beforeend', safeSanitize(h));
    const first = el.querySelector('.shp-pick');
    if (first && el.classList.contains('show')) (first as HTMLElement).scrollIntoView({ block: 'nearest' });
  },
  // 選んだ地物を赤く太く重ねて描く (CadRenderer.draw の最後に呼ばれる)
  overlay(ctx: CanvasRenderingContext2D, r: any) {
    const st: ShpState | undefined = r.shpState;
    if (!st || st.sel < 0) return;
    const ents = st.byRec.get(st.sel);
    if (!ents) return;
    ctx.save();
    selectionStyle(ctx);   // 【変更 0.1733】
    const fillPoly = st.base === 5 || st.base === 31;
    if (fillPoly) {
      ctx.beginPath();
      for (const e of ents) if (e instanceof CadPolyline) ShpView.pathOf(ctx, r, e);
      ctx.fill('nonzero');   // 【変更 0.969】規格どおり輪の向きで内側を決める (evenodd から)
    }
    for (const e of ents) {
      if (e instanceof CadPolyline) { ctx.beginPath(); ShpView.pathOf(ctx, r, e); ctx.stroke(); }
      else if (e instanceof CadPoint) {
        const p = r.toScreen(e.pos.x, e.pos.y);
        ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
  },
  pathOf(ctx: CanvasRenderingContext2D, r: any, e: CadPolyline) {
    const vs = e.vertices();
    vs.forEach((v, i) => { const p = r.toScreen(v.point.x, v.point.y); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
    if (e.closed()) ctx.closePath();
  },
  /** 【追加 0.1711】同じフォルダの同じ名前のメモのファイル (.fpt・.dbt) を読む。無ければ番号のまま出す旨の注記 */
  async memoOf(fileData: FileRec, h: DbfHead): Promise<{ memo: DbfMemo | null; note: string }> {
    const r = ShpView.findSibling(fileData, 'fpt') || ShpView.findSibling(fileData, 'dbt');
    if (!r?.file) return { memo: null, note: '。メモの項目の中身は、メモのファイル (.dbt・.fpt) が同じフォルダに無いので番号だけを出しています' };
    const kind = /\.fpt$/i.test(r.name) ? 'fpt' : 'dbt';
    const cut = r.file.size > DBF_MEMO_BYTES;
    const u8 = new Uint8Array(await (cut ? r.file.slice(0, DBF_MEMO_BYTES) : r.file).arrayBuffer());
    return { memo: Dbf.memoReader(u8, kind, h.version), note: '。メモの項目は ' + r.name + ' から読みました' + (cut ? ' (先頭の ' + mbText(DBF_MEMO_BYTES) + ' まで)' : '') };
  },
  /** .dbf を単独で開いたとき: 同じフォルダの .cpg を見て、CSV (UTF-8) に直す (【変更 0.1714】0.1711 で上の memoOf の注釈と入れ違っていた) */
  async dbfAsCsv(fileData: FileRec, f: Blob): Promise<{ bytes: Uint8Array; note: string }> {
    try {
      const cpg = await ShpView.text(ShpView.findSibling(fileData, 'cpg'), 256);
      const o = await ShpView.openDbf(f, cpg);
      const cut = f.size > SHP_DBF_TABLE_BYTES;
      const u8 = new Uint8Array(await (cut ? f.slice(0, SHP_DBF_TABLE_BYTES) : f).arrayBuffer());
      const m = o.head.memo ? await ShpView.memoOf(fileData, o.head) : { memo: null, note: '' };
      const r = Dbf.toCsv(u8, o.enc, m.memo);
      const note = (o.head.vfp ? 'Visual FoxPro' : 'dBASE') + ' の表 (.dbf) を表にしています。' + r.head.records.toLocaleString('ja-JP') + ' 行・項目 ' + r.head.fields.length + ' 個、文字コードは ' + ShpEncoding.label(o.enc) + ' (' + o.why + ')' + m.note +
        (r.deleted ? '。削除の印の付いた ' + r.deleted.toLocaleString('ja-JP') + ' 行は除きました' : '') +
        (cut ? '。大きなファイルのため、先頭の ' + mbText(SHP_DBF_TABLE_BYTES) + ' に入る ' + r.rows.toLocaleString('ja-JP') + ' 行だけを出しています' :
          // 【追加 0.952】途中で切れたファイルは、出せた行の数を添える (黙って行が少なかった)
          r.rows + r.deleted < r.head.records ? '。ファイルが途中で切れているため、' + r.rows.toLocaleString('ja-JP') + ' 行だけを出しています' : '');
      return { bytes: new TextEncoder().encode(r.csv), note };
    } catch (e) {
      return { bytes: new TextEncoder().encode('dBASE の表 (.dbf) を読めませんでした: ' + ((e as Error).message || e)), note: '.dbf を読めませんでした' };
    }
  },
  // ---- 【追加 0.972】Z 付きの Shapefile の 3D (操作盤の「3D」、#view-shp3d) ----
  //   線・面の輪は線、マルチパッチの三角形の帯・扇は面、点は点で描く (LandXML・グリッドと同じ Gl3d)。
  //   経緯度のときは、東西・南北を範囲の真ん中の緯度で m に直す。高さの倍率を選べる。Esc・「閉じる」・もう一度「3D」で元の図に戻る。
  s3: null as null | { st: ShpState; open: boolean; gl: Gl3d | null; hidden: [HTMLElement, string][]; key: ((e: KeyboardEvent) => void) | null; gen?: number },
  /** 【追加 0.977】3D を開く前に地図 (formats/geo/geo-overlay) を閉じる。地図の側が入れる (互いに隠した表示を覚え合って、閉じたあと両方が出ていた) */
  beforeOpen3d: null as null | (() => void),
  offer3d(_r: any, st: ShpState) {
    ShpView.dispose3d();
    ShpView.s3 = { st, open: false, gl: null, hidden: [], key: null };
    ShpView.sync3dButton();
  },
  sync3dButton() {
    const b = document.getElementById('tb-shp-3d');
    if (!b) return;
    const s3 = ShpView.s3;
    b.hidden = !s3;
    b.classList.toggle('active', !!s3?.open);
    b.setAttribute('aria-pressed', String(!!s3?.open));
    b.title = s3?.open ? '3D を閉じて元の図に戻る (Esc)' : 'Z (高さ) を持つ Shapefile を立体で見る';
  },
  toggle3d() { const s3 = ShpView.s3; if (!s3) return; if (s3.open) ShpView.close3d(); else void ShpView.open3d(); },
  /** read3d の結果から Gl3d の場面を作る (DOM に触れない。試験から呼ぶ)。経緯度なら m に直す */
  scene3d(d: { lines: number[][][]; tris: number[][]; pts: number[][] }, geographic: boolean): Scene | null {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const all = (f: (p: number[]) => void) => { for (const l of d.lines) l.forEach(f); d.tris.forEach(f); d.pts.forEach(f); };
    all(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); });
    if (!(x0 <= x1)) return null;
    const lat = (y0 + y1) / 2 * Math.PI / 180;
    const kx = geographic ? 111320 * Math.cos(lat) : 1, ky = geographic ? 110574 : 1;
    const E = (p: number[]) => (p[0] - x0) * kx, N = (p: number[]) => (p[1] - y0) * ky;
    const lines = d.lines.map((l, i) => ({ name: String(i), en: l.map(p => [E(p), N(p)] as [number, number]), z: l.map(p => p[2]) }));
    const cg = d.pts.map((p, i) => ({ name: String(i), code: '', e: E(p), n: N(p), z: p[2] }));
    const tins: GlTin[] = [];
    if (d.tris.length >= 3) {
      const n = d.tris.length - d.tris.length % 3, pos = new Float32Array(n * 3), idx = new Uint32Array(n);
      for (let i = 0; i < n; i++) { const p = d.tris[i]; pos[i * 3] = E(p); pos[i * 3 + 1] = -N(p); pos[i * 3 + 2] = p[2] - z0; idx[i] = i; }
      tins.push({ pos, idx, zmin: 0, zmax: z1 - z0, nPts: n, nTri: n / 3 });
    }
    const zr = Math.max(z1 - z0, 1e-6);
    return { org: [0, 0], zBase: z0, tins, zr: [0, zr], box: { w: Math.max((x1 - x0) * kx, 1e-6), h: Math.max((y1 - y0) * ky, 1e-6), z0: 0, z1: zr, x0: 0, y0: 0 },
      lines, cg, zone: null, datum: '', csText: '' };
  },
  // Shapefile の 3D を開く (読み込み中に閉じて開き直しても、前の分は捨てる)
  async open3d() {
    const s3 = ShpView.s3, host = document.getElementById('view-shp3d');
    if (!s3 || s3.open || !host || !s3.st.shp) return;
    if (ShpView.beforeOpen3d) ShpView.beforeOpen3d();
    s3.open = true;
    // 【追加 0.977】開くごとの番号。読み込み中に閉じて開き直すと、前の open も 3D を作り、片付けられずに残った
    const gen = s3.gen = (s3.gen || 0) + 1;
    s3.hidden = [];
    document.querySelectorAll<HTMLElement>('.viewer-element').forEach(el => {
      if (el !== host && el.style.display && el.style.display !== 'none') { s3.hidden.push([el, el.style.display]); el.style.display = 'none'; }
    });
    host.textContent = '';
    host.style.display = 'flex';
    ShpView.sync3dButton();
    const bar = document.createElement('div');
    bar.className = 's3-bar';
    const btn = (label: string, title: string, fn: () => void) => bar.appendChild(htmlButton(label, title, fn));   // 【変更 0.1733】htmlButton
    btn('閉じる', '3D を閉じて元の図に戻る (Esc)', () => ShpView.close3d());
    btn('全体', '全体が入る向きと大きさに戻す', () => { if (s3.gl) s3.gl.fit(); });
    const lab = document.createElement('label');
    lab.textContent = '高さの倍率 ';
    const sel = document.createElement('select');
    for (const v of [1, 2, 5, 10, 20, 50]) { const o = document.createElement('option'); o.value = String(v); o.textContent = '× ' + v; sel.appendChild(o); }
    sel.value = '1';
    sel.addEventListener('change', () => { if (s3.gl) s3.gl.setVex(Number(sel.value)); });
    lab.appendChild(sel);
    bar.appendChild(lab);
    const info = document.createElement('span');
    info.textContent = '読み込み中…';
    bar.appendChild(info);
    const view = document.createElement('div');
    view.className = 's3-view';
    host.appendChild(bar);
    host.appendChild(view);
    s3.key = (e: KeyboardEvent) => { if (e.key === 'Escape' && ShpView.s3 === s3 && s3.open) { e.preventDefault(); e.stopPropagation(); ShpView.close3d(); } };
    document.addEventListener('keydown', s3.key, true);
    try {
      const buf = await s3.st.shp.arrayBuffer();
      if (ShpView.s3 !== s3 || !s3.open || s3.gen !== gen) return;
      const d = ShpReader.read3d(buf, 300000, s3.st.meta.index === 'shx' ? s3.st.meta.offsets : null);   // 【変更 0.977】索引で読んだ位置も渡す
      const scene = d ? ShpView.scene3d(d, s3.st.geographic) : null;
      if (!d || !scene) { info.textContent = 'Z (高さ) を持つ図形がありません'; return; }
      const gl = new Gl3d(view, scene, document.createElement('div'));
      if (!gl.ok) { gl.dispose(); info.textContent = GlNote.unavailable('3D', gl.err); return; }   // 【変更 0.1017】
      s3.gl = gl;
      gl.setVex(1);
      const z = s3.st.meta.zRange;
      info.textContent = 'ドラッグで回転 ・ Shift+ドラッグで移動 ・ ホイールで拡大縮小' + (z ? ' ・ Z ' + z.map(v => (Math.round(v * 1000) / 1000).toLocaleString('ja-JP')).join(' 〜 ') : '') +
        (s3.st.geographic ? ' ・ 経緯度を m に直して描いています' : '') + (d.cut ? ' ・ 頂点が多いので途中まで描いています' : '');
    } catch (e) {
      info.textContent = '3D を描けませんでした (' + ((e as Error).message || e) + ')';
    }
  },
  close3d() {
    const s3 = ShpView.s3;
    if (!s3 || !s3.open) return;
    s3.open = false;
    s3.gen = (s3.gen || 0) + 1;
    if (s3.key) { document.removeEventListener('keydown', s3.key, true); s3.key = null; }
    if (s3.gl) { s3.gl.dispose(); s3.gl = null; }
    const host = document.getElementById('view-shp3d');
    if (host) { host.style.display = 'none'; host.textContent = ''; }
    for (const [el, d] of s3.hidden) el.style.display = d;
    s3.hidden = [];
    const r: any = window.currentCadRenderer;
    if (r && typeof r._queueDraw === 'function') { try { r.resize?.(); } catch { /* 大きさの合わせ直しは無くてもよい */ } r._queueDraw(); }
    ShpView.sync3dButton();
  },
  /** 別のファイルを開くとき (shell/show-preview の先頭・shell/preview-strategies)。3D を閉じてボタンを隠す (前のファイルの表示は呼ぶ側が隠す) */
  dispose3d() {
    const s3 = ShpView.s3;
    if (s3) {
      if (s3.key) document.removeEventListener('keydown', s3.key, true);
      if (s3.gl) s3.gl.dispose();
      const host = document.getElementById('view-shp3d');
      if (host) { host.style.display = 'none'; host.textContent = ''; }
      ShpView.s3 = null;
    }
    ShpView.sync3dButton();
  },
  findSibling(fileData: FileRec, ext: string): FileRec | null {
    const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
    const base = fileData.name.toLowerCase().replace(/\.[^.]*$/, '');
    for (const i of AppState.fileNameAll.get(base + '.' + ext) || []) {
      const r = AppState.files[i];
      if (r?.file && r.id.slice(0, r.id.lastIndexOf('/') + 1) === dir) return r;
    }
    return null;
  }
};
