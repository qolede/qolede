// =================================================================================================
// 【追加 0.947】ESRI Shapefile の本体の側 (ShpView・Dbf・Prj・ShpEncoding)。
//   図形 (.shp) は CAD の解析の Worker が読み (src/cad-engine/14-shapefile.ts)、CAD の図と同じ画面で描く。
//   ここでは同じフォルダの同じ名前の .dbf (属性)・.prj (座標系)・.cpg (文字コード) を読み、属性の欄に行を出す。
//   図形を押すと、その地物を赤く強調し、.dbf のその行 (地物の属性) を属性の欄に出す。.dbf は 1 行ずつ読む (全体は読まない)。
//   .dbf を単独で開いたときは、CSV に直して表で見せる (06-text-view)。
//   文字コード: .cpg → .dbf の言語ドライバ ID (29 バイト目) → 中身から推定 (UTF-8 として正しければ UTF-8、ほかは Shift_JIS)。
// 【変更 0.969】規格書 (1998) との突き合わせ: 面の内側は輪の向きで決まる (右手側が内側。外の輪は時計回り、穴は反時計回り)。
//   塗り・地物の選び方を偶奇 (evenodd) から巻き数 (nonzero) に変えた。正しい向きの面では同じで、穴が外の輪と同じ向き
//   (規格の言う「汚れた面」) のときだけ違い、規格どおり内側が重なるものとして塗る。
// =================================================================================================
import { SHP_DBF_SAMPLE_BYTES, SHP_DBF_TABLE_BYTES, SHP_SIDE_HEAD_BYTES } from '../common/limits';
import { escapeHtml, safeSanitize } from './00-prelude';
import { AppState } from './02-app-state';
import type { FileRec } from './02-file-rec';
import { sniffTextEncoding } from './11-file-types-records';
import { CadPoint, CadPolyline, shpBaseType } from '../cad-engine/index';
import type { CadDocument, CadEntity } from '../cad-engine/index';

const row = (tag: string, val: string, cls = '') => '<div class="attr-row' + (cls ? ' ' + cls : '') + '"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';
const latin1 = (u8: Uint8Array) => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return s; };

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
    if (iso) { try { return new TextDecoder('iso-8859-' + iso[1]).encoding; } catch (e) { return null; } }
    const n = /^(?:CP|WINDOWS-?)?(\d{3,5})$/.exec(t);
    // 【追加 0.952】中国語・韓国語・タイ語のコードページは、ブラウザーの知る名前にする (ibm936 などは断られ、Shift_JIS で読んで化けた)
    const CJK: Record<string, string> = { '936': 'gbk', '949': 'euc-kr', '950': 'big5', '874': 'windows-874' };
    const name = n ? (Object.prototype.hasOwnProperty.call(CJK, n[1]) ? CJK[n[1]] : n[1] === '1252' || n[1].length === 4 && n[1].startsWith('125') ? 'windows-' + n[1] : (n[1] === '28591' ? 'iso-8859-1' : 'ibm' + n[1])) : t.toLowerCase();
    try { return new TextDecoder(name).encoding; } catch (e) { return null; }
  },
  /** .dbf の言語ドライバ ID。日本語 (コードページ 932) だけを見る。0x57 (その PC の ANSI) などは分からないとして null */
  fromLdid(b: number): string | null {
    if (b === 0x13 || b === 0x7B) return 'shift_jis';
    return null;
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
    return { enc: s === 'utf-8' ? 'utf-8' : 'shift_jis', why: '中身から推定' + (cpgText !== null ? ' (.cpg の「' + String(cpgText).trim().slice(0, 20) + '」は分からない名前)' : '') };
  }
};

// -------------------------------------------------------------------------------------------------
// dBASE の表 (.dbf)
export interface DbfField { raw: Uint8Array; name: string; type: string; len: number; dec: number; off: number }
export interface DbfHead { version: number; records: number; headerLen: number; recordLen: number; ldid: number; fields: DbfField[]; updated: string }
export const Dbf = {
  /** ヘッダーを読む (head は先頭から headerLen バイト以上)。項目名は decodeNames で文字にする */
  head(head: Uint8Array): DbfHead {
    if (head.length < 32) throw new Error('.dbf のヘッダーが短すぎます');
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const version = head[0];
    const records = dv.getUint32(4, true), headerLen = dv.getUint16(8, true), recordLen = dv.getUint16(10, true);
    if (headerLen < 33 || recordLen < 1) throw new Error('.dbf のヘッダーの値が不正です');
    const fields: DbfField[] = [];
    const desc: { p: number; e: number; type: string; len: number; dec: number }[] = [];
    for (let p = 32; p + 32 <= Math.min(head.length, headerLen) && head[p] !== 0x0D; p += 32) {
      let e = p; while (e < p + 11 && head[e] !== 0) e++;
      desc.push({ p, e, type: String.fromCharCode(head[p + 11]).toUpperCase(), len: head[p + 16], dec: head[p + 17] });
    }
    // 文字の項目は 17 バイト目も長さの上位 (Clipper・FoxPro の長い文字の項目)。
    // 【変更 0.969】dBASE の規格では文字の項目の小数の桁は 0。上位として読んだ長さの合計が 1 行の長さに合わないときは、
    // 規格どおり 16 バイト目だけを長さにする (小数の桁に 0 でない値を書くソフトで、項目の位置が全部ずれた)
    const sumWith = (ext: boolean) => desc.reduce((n, d) => n + (ext && d.type === 'C' ? d.len + d.dec * 256 : d.len), 1);
    const ext = desc.some(d => d.type === 'C' && d.dec) ? sumWith(true) === recordLen || sumWith(false) !== recordLen : false;
    let off = 1;   // 先頭の 1 バイトは削除の印
    for (const d of desc) {
      const flen = ext && d.type === 'C' ? d.len + d.dec * 256 : d.len;
      fields.push({ raw: head.slice(d.p, d.e), name: '', type: d.type, len: flen, dec: d.type === 'C' ? 0 : d.dec, off });
      off += flen;
    }
    if (!fields.length) throw new Error('.dbf に項目がありません');
    const y = head[1], updated = y || head[2] ? (1900 + y) + '-' + String(head[2]).padStart(2, '0') + '-' + String(head[3]).padStart(2, '0') : '';
    return { version, records, headerLen, recordLen, ldid: head[29], fields, updated };
  },
  decodeNames(h: DbfHead, dec: TextDecoder) {
    for (const f of h.fields) f.name = dec.decode(f.raw).trim() || '(名前なし)';
  },
  /** 1 行 (削除の印を含む recordLen バイト) を [項目名, 値] の並びにする */
  values(h: DbfHead, rec: Uint8Array, dec: TextDecoder): { deleted: boolean; vals: string[] } {
    const vals: string[] = [];
    for (const f of h.fields) {
      const b = rec.subarray(f.off, Math.min(rec.length, f.off + f.len));
      let v: string;
      if (f.type === 'C' || f.type === 'V') v = dec.decode(b).replace(/[\0 ]+$/, '');
      // 【変更 0.969】日付の「値なし」(00000000) は空にする (0000-00-00 と出した)
      else if (f.type === 'D') { const t = latin1(b).replace(/\0/g, '').trim(); v = /^0{8}$/.test(t) ? '' : /^\d{8}$/.test(t) ? t.slice(0, 4) + '-' + t.slice(4, 6) + '-' + t.slice(6) : t; }
      else if (f.type === 'L') { const t = latin1(b).trim().toUpperCase(); v = /^[TY]$/.test(t) ? '真' : /^[FN]$/.test(t) ? '偽' : ''; }
      else if (f.type === 'N' || f.type === 'F') { const t = latin1(b).replace(/\0/g, '').trim(); v = /^\*+$/.test(t) ? '' : t; }
      else if (f.type === 'I' && b.length === 4) v = String(new DataView(b.buffer, b.byteOffset, 4).getInt32(0, true));
      else if (f.type === 'O' && b.length === 8) v = String(new DataView(b.buffer, b.byteOffset, 8).getFloat64(0, true));
      else if (f.type === 'M' || f.type === 'G' || f.type === 'B') { const t = latin1(b).replace(/\0/g, '').trim(); v = t && t !== '0' ? '(メモ ' + t + ')' : ''; }
      else v = dec.decode(b).replace(/[\0 ]+$/, '').trim();
      vals.push(v);
    }
    return { deleted: rec[0] === 0x2A, vals };
  },
  /** 表全体を CSV (UTF-8 の文字) にする。削除の印の付いた行は除く */
  toCsv(u8: Uint8Array, enc: string): { csv: string; head: DbfHead; deleted: number; rows: number } {
    const h = Dbf.head(u8);
    const dec = new TextDecoder(enc);
    Dbf.decodeNames(h, dec);
    const q = (s: string) => /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    const lines = [h.fields.map(f => q(f.name)).join(',')];
    let deleted = 0;
    for (let i = 0; i < h.records; i++) {
      const at = h.headerLen + i * h.recordLen;
      if (at + h.recordLen > u8.length) break;
      const r = Dbf.values(h, u8.subarray(at, at + h.recordLen), dec);
      if (r.deleted) { deleted++; continue; }
      lines.push(r.vals.map(q).join(','));
    }
    return { csv: lines.join('\r\n') + '\r\n', head: h, deleted, rows: lines.length - 1 };
  }
};

// -------------------------------------------------------------------------------------------------
// 座標系の定義 (.prj。中身は WKT)
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX'];
const KANJI_ZONE = (n: number) => '第' + ROMAN[n] + '系';
export const Prj = {
  /** WKT から、人が読める座標系の名前を作る。分からないときは WKT の名前のまま */
  describe(wkt: string): { label: string; name: string; geographic: boolean; zone: number } {
    const t = String(wkt || '').replace(/^﻿/, '').trim();
    const head = /^\s*(PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS|COMPD_CS|COMPOUNDCRS)\s*\[\s*"([^"]*)"/i.exec(t);
    const kind = head ? head[1].toUpperCase() : '';
    const name = head ? head[2] : '';
    const all = t.toUpperCase().replace(/[\s_-]+/g, '');
    const datum = /JGD2011/.test(all) ? 'JGD2011' : /JGD2000/.test(all) ? 'JGD2000' : /TOKYO/.test(all) ? '日本測地系 (旧)' : /WGS1984|WGS84/.test(all) ? 'WGS84' : '';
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
    for (const first of [6669, 2443, 30161]) if (!zone && epsg - first >= 0 && epsg - first < 19) zone = epsg - first + 1;
    if (zone < 1 || zone > 19) zone = 0;
    const geographic = /^GEOG|^GEOD/.test(kind);
    const ds = datum ? ' (' + datum + ')' : '';
    let label: string;
    if (zone) label = '平面直角座標系 ' + KANJI_ZONE(zone) + ds;
    else if (geographic) label = '経緯度' + ds;
    else {
      const um = /UTMZONE(\d{1,2})([NS]?)/.exec(all);
      label = um ? 'UTM 座標系 第 ' + um[1] + ' 帯' + (um[2] === 'S' ? ' (南半球)' : '') + ds : (name || '名前の分からない座標系');
    }
    if (epsg) label += '、EPSG:' + epsg;
    return { label, name, geographic, zone };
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
export const SHP_SIDE_EXTS = ['shx', 'dbf', 'prj', 'cpg', 'sbn', 'sbx', 'qix', 'fix', 'shp.xml'];
interface ShpState {
  fileData: FileRec;
  dbf: Blob | null; head: DbfHead | null; dec: TextDecoder | null;
  byRec: Map<number, CadEntity[]>;   // 記録の番号 → 図形
  base: number;                      // 基本の図形の種類 (1・3・5・8・31)
  sel: number;                       // 選んでいる記録 (-1 = なし)
  baseRows: string;                  // 属性の欄の、選ぶ前の行
  seq: number;
}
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
    const sample = new Uint8Array(await dbfFile.slice(h.headerLen, h.headerLen + sampleLen).arrayBuffer());
    const names = new Uint8Array(h.fields.reduce((n, f) => n + f.raw.length + 1, 0));
    let p = 0; for (const f of h.fields) { names.set(f.raw, p); p += f.raw.length + 1; names[p - 1] = 0x20; }
    const both = new Uint8Array(names.length + sample.length); both.set(names); both.set(sample, names.length);
    const r = ShpEncoding.resolve(cpgText, h.ldid, both);
    const dec = new TextDecoder(r.enc);
    Dbf.decodeNames(h, dec);
    return { head: h, dec, enc: r.enc, why: r.why };
  },
  /** 図面を開いたときに呼ぶ。属性の欄の HTML (エスケープ済み) を返し、図形を押せるようにする */
  async prepare(fileData: FileRec, doc: CadDocument, renderer: any): Promise<string> {
    const m = doc._shp;
    if (!m) return '';
    const seq = ++ShpView.seq;
    let h = '';
    h += row('Shapefile', m.typeName + '、図形 ' + m.records.toLocaleString() + ' 件' + (m.nulls ? ' (うち「なし」' + m.nulls.toLocaleString() + ' 件)' : '') + '、頂点 ' + m.points.toLocaleString() + ' 個');
    const f = (v: number) => Number.isFinite(v) ? (Math.round(v * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) : '?';
    if (m.bbox.every(Number.isFinite)) h += row('範囲', 'X ' + f(m.bbox[0]) + ' 〜 ' + f(m.bbox[2]) + '、Y ' + f(m.bbox[1]) + ' 〜 ' + f(m.bbox[3]));
    if (m.zRange && m.zRange.every(Number.isFinite)) h += row('Z の範囲', f(m.zRange[0]) + ' 〜 ' + f(m.zRange[1]));
    // 【追加 0.969】M (計測値) の範囲。規格の「値なし」(-10^38 より小さい) は「値なし」と書く
    // Z 付き・マルチパッチの M は省ける (省いたファイルは 0 〜 0 が多い) ので、0 〜 0 なら出さない
    if (m.mRange && ((m.shapeType >= 21 && m.shapeType <= 28) || m.mRange.some(v => v !== 0))) h += row('M の範囲', m.mRange.every(v => v === null) ? '値なし' : m.mRange.map(v => v === null ? '値なし' : f(v)).join(' 〜 '));
    // 【追加 0.969】規格 (ESRI の技術資料) に合わない所。描くのは今までどおりで、知らせるだけ
    const bad = [
      m.typeMismatch ? 'ヘッダーの種類 (' + m.typeName + ') と違う種類の図形 ' + m.typeMismatch.toLocaleString() + ' 件' : '',
      m.numberGaps ? '記録の番号が 1 からの続き番号でない記録 ' + m.numberGaps.toLocaleString() + ' 件 (属性は順番で対応させています)' : '',
      m.openRings ? '始点と終点が違う (閉じていない) 輪 ' + m.openRings.toLocaleString() + ' 個 (閉じて描いています)' : ''
    ].filter(Boolean);
    if (bad.length) h += row('規格に合わない所', '⚠ ' + bad.join('、'), 'attr-warn');
    // 座標系
    const prj = ShpView.find(fileData, 'prj');
    let prjNote = '';
    try {
      const wkt = await ShpView.text(prj);
      if (wkt !== null) {
        const d = Prj.describe(wkt);
        h += row('座標系', d.label + (d.name && d.label.indexOf(d.name) < 0 ? ' (' + d.name + ')' : ''));
        if (d.zone) prjNote = 'X は東西 (測量の Y)、Y は南北 (測量の X)';
        if (d.geographic) prjNote = 'X は経度、Y は緯度 (度)。図は縦横の縮尺をそろえて描くので、東西に伸びて見えます';
      } else h += row('座標系', '定義のファイル (.prj) がありません');
    } catch (e) { h += row('座標系', (prj ? prj.name : '.prj') + ' を読めませんでした'); }
    if (prjNote) h += row('座標の向き', prjNote);
    // 属性
    const dbfRec = ShpView.find(fileData, 'dbf'), cpgRec = ShpView.find(fileData, 'cpg');
    const st: ShpState = { fileData, dbf: null, head: null, dec: null, byRec: new Map(), base: shpBaseType(m.shapeType), sel: -1, baseRows: '', seq };
    if (dbfRec && dbfRec.file) {
      try {
        const cpg = await ShpView.text(cpgRec, 256);
        const o = await ShpView.openDbf(dbfRec.file, cpg);
        st.dbf = dbfRec.file; st.head = o.head; st.dec = o.dec;
        const names = o.head.fields.map(x => x.name);
        h += row('属性 (.dbf)', o.head.records.toLocaleString() + ' 行、項目 ' + names.length + ' 個: ' + names.slice(0, 20).join('、') + (names.length > 20 ? ' ほか ' + (names.length - 20) + ' 個' : ''));
        if (o.head.records !== m.records) h += row('属性の行数', '⚠ 図形の数 (' + m.records.toLocaleString() + ') と .dbf の行数 (' + o.head.records.toLocaleString() + ') が違います。順番で対応させています', 'attr-warn');
        h += row('文字コード', ShpEncoding.label(o.enc) + ' (' + o.why + ')');
      } catch (e) { h += row('属性 (.dbf)', dbfRec.name + ' を読めませんでした (' + ((e as Error).message || e) + ')'); }
    } else h += row('属性 (.dbf)', '属性のファイル (.dbf) がありません');
    const side = SHP_SIDE_EXTS.map(x => ShpView.find(fileData, x)).filter(Boolean).map(r => (r as FileRec).name);
    h += row('関連ファイル', side.length ? side.join('、') : 'ありません (.shp だけ)');
    if (st.head) h += row('地物の属性', '図形を押すと、その地物の属性をここに出します');
    st.baseRows = h;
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
    return h;
  },
  // 図形を押したことを拾う (キャンバスは図面ごとに使い回すので、1 回だけ付ける。今の Renderer に shpState があるときだけ動く)
  install(canvas: HTMLCanvasElement | null) {
    if (ShpView.installed || !canvas) return;
    ShpView.installed = true;
    let downX = 0, downY = 0, down = false;
    canvas.addEventListener('pointerdown', e => { downX = e.clientX; downY = e.clientY; down = true; });
    canvas.addEventListener('click', e => {
      const r: any = window.currentCadRenderer;
      if (!down || !r || !r.shpState || r.canvas !== canvas) return;
      down = false;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;   // ドラッグ (図を動かした) は選ばない
      const b = canvas.getBoundingClientRect();
      void ShpView.pickAt(r, e.clientX - b.left, e.clientY - b.top);
    });
  },
  /** 画面の点 (キャンバスの左上から CSS 画素) で地物を選ぶ */
  async pickAt(r: any, sx: number, sy: number) {
    const st: ShpState = r.shpState;
    const [vx, vy] = r._toVirtual(sx, sy);
    const [wx, wy] = r._screenToWorld(vx, vy);
    const k = ShpView.pick(st, wx, wy, ShpView.PICK_PX / r.view.scale, (name: string) => { const l = r.doc && r.doc.layers()[name]; return !l || l.visible !== false; });
    st.sel = k;
    r._queueDraw();
    await ShpView.showRow(r, st, k);
  },
  /** 世界座標の点 (wx, wy) にある記録の番号。線・点は tol 以内で最も近いもの、無ければ点を含む面 (いちばん小さいもの)。無ければ -1 */
  pick(st: ShpState, wx: number, wy: number, tol: number, visible: (layer: string) => boolean = () => true): number {
    let best = -1, bestD = tol;
    const segD = (ax: number, ay: number, bx: number, by: number) => {
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((wx - ax) * dx + (wy - ay) * dy) / l2)) : 0;
      return Math.hypot(wx - ax - t * dx, wy - ay - t * dy);
    };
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
            const d = segD(a.x, a.y, b.x, b.y);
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
      h += '<div class="attr-row attr-header shp-pick">地物 ' + (k + 1).toLocaleString() + ' 番の属性</div>';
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
    ctx.setLineDash([]);
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ff3b30';
    ctx.fillStyle = 'rgba(255,59,48,0.25)';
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
  /** .dbf を単独で開いたとき: 同じフォルダの .cpg を見て、CSV (UTF-8) に直す */
  async dbfAsCsv(fileData: FileRec, f: Blob): Promise<{ bytes: Uint8Array; note: string }> {
    try {
      const cpg = await ShpView.text(ShpView.findSibling(fileData, 'cpg'), 256);
      const o = await ShpView.openDbf(f, cpg);
      const cut = f.size > SHP_DBF_TABLE_BYTES;
      const u8 = new Uint8Array(await (cut ? f.slice(0, SHP_DBF_TABLE_BYTES) : f).arrayBuffer());
      const r = Dbf.toCsv(u8, o.enc);
      const note = 'dBASE の表 (.dbf) を表にしています。' + r.head.records.toLocaleString() + ' 行・項目 ' + r.head.fields.length + ' 個、文字コードは ' + ShpEncoding.label(o.enc) + ' (' + o.why + ')' +
        (r.deleted ? '。削除の印の付いた ' + r.deleted.toLocaleString() + ' 行は除きました' : '') +
        (cut ? '。大きなファイルのため、先頭の ' + Math.round(SHP_DBF_TABLE_BYTES / 1048576) + ' MB に入る ' + r.rows.toLocaleString() + ' 行だけを出しています' :
          // 【追加 0.952】途中で切れたファイルは、出せた行の数を添える (黙って行が少なかった)
          r.rows + r.deleted < r.head.records ? '。ファイルが途中で切れているため、' + r.rows.toLocaleString() + ' 行だけを出しています' : '');
      return { bytes: new TextEncoder().encode(r.csv), note };
    } catch (e) {
      return { bytes: new TextEncoder().encode('dBASE の表 (.dbf) を読めませんでした: ' + ((e as Error).message || e)), note: '.dbf を読めませんでした' };
    }
  },
  findSibling(fileData: FileRec, ext: string): FileRec | null {
    const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
    const base = fileData.name.toLowerCase().replace(/\.[^.]*$/, '');
    for (const i of AppState.fileNameAll.get(base + '.' + ext) || []) {
      const r = AppState.files[i];
      if (r && r.file && r.id.slice(0, r.id.lastIndexOf('/') + 1) === dir) return r;
    }
    return null;
  }
};
