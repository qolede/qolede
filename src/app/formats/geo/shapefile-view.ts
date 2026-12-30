// =================================================================================================
// 【追加 0.947】ESRI Shapefile の本体の側 (ShpView・Dbf・Prj・ShpEncoding)。
//   図形 (.shp) は CAD の解析の Worker が読み (src/cad-engine/geo/shapefile.ts)、CAD の図と同じ画面で描く。
//   ここでは同じフォルダの同じ名前の .dbf (属性)・.prj (座標系)・.cpg (文字コード) を読み、属性の欄に行を出す。
//   図形を押すと、その地物を赤く強調し、.dbf のその行 (地物の属性) を属性の欄に出す。.dbf は 1 行ずつ読む (全体は読まない)。
//   .dbf を単独で開いたときは、CSV に直して表で見せる (formats/text/text-view)。
//   文字コード: .cpg → .dbf の言語ドライバ ID (29 バイト目) → 中身から推定 (UTF-8 として正しければ UTF-8、ほかは Shift_JIS)。
// 【変更 0.969】規格書 (1998) との突き合わせ: 面の内側は輪の向きで決まる (右手側が内側。外の輪は時計回り、穴は反時計回り)。
//   塗り・地物の選び方を偶奇 (evenodd) から巻き数 (nonzero) に変えた。正しい向きの面では同じで、穴が外の輪と同じ向き
//   (規格の言う「汚れた面」) のときだけ違い、規格どおり内側が重なるものとして塗る。
// =================================================================================================
import { ignored } from '../../../common/ignore';
import { kernelsF64, kernelsText, openKernels, takeF64, takeResult, utf16Bytes, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.9431】【変更 0.9721】
import type { KernelsExports, Placed } from '../../../common/wasm/kernels';
import { DBF_MEMO_BYTES, SHP_DBF_SAMPLE_BYTES, SHP_DBF_TABLE_BYTES, SHP_SIDE_HEAD_BYTES } from '../../../common/limits';
import { escapeHtml, safeSanitize } from '../../base/prelude';
import { AppState } from '../../base/app-state';
import { installTapPick, layerShown, selectionStyle } from './geo-pick';   // 【追加 0.1733】
import { ShpColor } from './shp-color';   // 【追加 0.13441】属性で塗り分ける
import type { FileRec } from '../../base/file-rec';
import { sniffTextEncoding } from '../../../common/text/encoding';
import { CadPoint, CadPolyline, ShpReader, shpBaseType } from '../../../cad-engine/index';
import { Gl3d } from '../landxml/landxml-gl';   // 【追加 0.972】Z 付きの 3D の表示
import type { GlTin, Scene } from '../landxml/landxml-gl';
import type { CadDocument, CadEntity } from '../../../cad-engine/index';
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ
import { htmlButton } from '../../../common/text/html';   // 【追加 0.1733】
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
import { trimEndChars } from '../../../common/text/clip';

// 属性の欄の 1 行の HTML
const row = (tag: string, val: string, cls = '') => '<div class="attr-row' + (cls ? ' ' + cls : '') + '"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';
// -------------------------------------------------------------------------------------------------
// 文字コード
// 【変更 0.9721】.cpg の名前の読み方・言語ドライバ ID の表・決め方の順と理由の文は rust/kernels (shp_view.rs) に移した (作者の方針 2026-12-18:
//   直すのが Rust の 1 か所で済むように)。ここに残すのはブラウザーにしか分からない所 (TextDecoder がその名前を知っているか・
//   Shift_JIS として正しく読めるか) と、中身から推し量る sniffTextEncoding (ほかの形式と共通) を呼ぶ所だけ。
//   0.9720 までの TypeScript は tests/unit/ref/shp-view-ts.ts に凍結し、wasm-kernels-9721-shp-view.test.ts が前と同じかを比べる
/* TextDecoder の知る名前ならその正式な名前、知らなければ null */
const decoderName = (n: string) => { try { return new TextDecoder(n).encoding; } catch { return null; } };
/* 部品の文の置き場の全部 */
const allText = (k: KernelsExports) => kernelsText(k)(0, k.text_len() >>> 0);
export const ShpEncoding = {
  /* .cpg の中身 (UTF-8・SJIS・932・CP932・ANSI 932 など) を TextDecoder の名前にする。分からなければ null */
  fromCpg(text: string): string | null {
    const c = withKernels((k, put) => { const t = put(utf16Bytes(String(text || ''))); const r = k.shp_cpg(t.ptr, t.len / 2) ? allText(k) : null; k.text_free(); return r; });
    return c === null ? null : decoderName(c);
  },
  label(enc: string): string {   // 文字コードの表示の名前
    return withKernels((k, put) => { const t = put(utf16Bytes(enc)); k.shp_enc_label(t.ptr, t.len / 2); const r = allText(k); k.text_free(); return r; });
  },
  /* 決めた文字コードと、その理由 */
  resolve(cpgText: string | null, ldid: number, sample: Uint8Array): { enc: string; why: string } {
    const cpg = cpgText !== null ? 1 : 0;
    const cpgEnc = cpgText !== null ? ShpEncoding.fromCpg(cpgText) || '' : '';
    let sniff: string | null = null, sjis = -1;
    for (;;) {
      const r = withKernels((k, put) => {
        const ce = put(utf16Bytes(cpgEnc)), cr = put(utf16Bytes(cpgText ?? '')), sn = put(utf16Bytes(sniff ?? ''));
        const st = k.shp_encoding(cpg, ce.ptr, ce.len / 2, cr.ptr, cr.len / 2, ldid, sniff === null ? 0 : 1, sn.ptr, sn.len / 2, sjis);
        if (st) return st;
        const v = kernelsF64(k), text = kernelsText(k);
        const out = { enc: text(v[0], v[1]), why: text(v[2], v[3]) };
        k.f64_free();
        k.text_free();
        return out;
      });
      if (typeof r !== 'number') return r;
      if (r === 3) sniff = sniffTextEncoding(sample);
      else {
        try { new TextDecoder('shift_jis', { fatal: true }).decode(sample); sjis = 1; } catch { sjis = 0; }
      }
    }
  }
};

// -------------------------------------------------------------------------------------------------
// dBASE の表 (.dbf)
// 【変更 0.9431】ヘッダー・行の値・メモの読み方と知らせの文は、すべて rust/kernels (dbf.rs) に移した (作者の方針 2026-12-18: 直すのが
//   Rust の 1 か所で済むように)。ここは部品の返す値の種類と位置から字を作る (文字コードで読む TextDecoder と CSV の引用だけ)。
//   0.9430 までの TypeScript の版は tests/unit/ref/dbf-ts.ts に凍結し、tests/unit/wasm-kernels-9431-dbf.test.ts が乱数の見本と実物で
//   前と同じかを比べる。
// 【変更 0.1714】nullBit・varBit: VFP の隠しの項目 _NullFlags の中の、この項目の「値なし (NULL)」の印と「長さが短い」の印のビットの番号
interface DbfField { raw: Uint8Array; name: string; type: string; len: number; dec: number; off: number; nullBit?: number; varBit?: number }
// 【変更 0.1711】vfp: Visual FoxPro の表 (先頭のバイトが 0x30〜0x32)。hidden: 隠しの項目 (VFP の _NullFlags など) の数 (fields には入れない)。
// memo: 項目にメモ (M・G・P、VFP でない B) があるか
// 【変更 0.1714】nulls: VFP の _NullFlags の行の中の場所と長さ (無ければ null)
export interface DbfHead { version: number; records: number; headerLen: number; recordLen: number; ldid: number; fields: DbfField[]; updated: string;
  vfp: boolean; hidden: number; memo: boolean; nulls: { off: number; len: number } | null }
/* 【追加 0.1711】メモのファイル (.dbt・.fpt) と表の版。【変更 0.9431】中身の読み方は dbf.rs (0.9430 までは番号から中身を返す関数) */
export interface DbfMemo { bytes: Uint8Array; kind: 'fpt' | 'dbt'; version: number }
/* 【追加 0.9431】表にするとき 1 度に部品から受け取る数 (i32。1 行は 1 + 3 × 項目の数) */
const DBF_ROWS_I32 = 1 << 20;
/* 【追加 0.9431】dbf_head の結果の並びの、項目の欄の始まりと 1 項目の数 (dbf.rs の HEAD と同じ) */
const DBF_HEAD = 16, DBF_FIELD = 10;
/* 【追加 0.13851】部品に渡す項目の定義の、1 項目のバイト数 (i32 が 5 つ) */
const DBF_DESC = 20;
/* 【追加 0.9431】部品に渡す項目の並び (項目ごとに i32 が 5 つ: 型の番号・行の中の場所・長さ・値なしのビット・長さのビット)。Dbf.head が作る */
const dbfDesc = new WeakMap<DbfHead, Uint8Array>();
function descOf(h: DbfHead): Uint8Array {   // Dbf.head が覚えた項目の定義を引く
  const d = dbfDesc.get(h);
  if (!d) throw new Error('Dbf.head で読んだヘッダーではありません');
  return d;
}
/* 【追加 0.5181】ASCII と同じ字になる文字コードか (Shift_JIS・UTF-8・EUC-JP・1 バイトの文字コードなど)。UTF-16・ISO-2022-JP (ESC で字が変わる) は違う */
const ASCII_SAME = (enc: string) => !/^(utf-16|iso-2022-jp|replacement)/i.test(enc);
/* 1 バイト 1 文字 (値は 254 バイトまで) */
const latin1 = (u8: Uint8Array) => u8.length <= 4096 ? String.fromCharCode.apply(null, u8 as unknown as number[]) : Array.from(u8, c => String.fromCharCode(c)).join('');
/*
 * 【追加 0.9431】行の値を部品 (dbf_rows) で読み、行ごとに each(削除の印, 値の並び) を呼ぶ。data は表 (または 1 行) のバイトで、
 * start から count 行。値の種類 (dbf.rs の K_*): 0 空・1 1 バイト 1 文字・2 文字コードで読み後ろの NUL・空白を除く・3 それと前後の空白も・
 * 4 部品が作った文・5 メモのファイルを文字コードで読み後ろの NUL・0x1A を除く
 */
// 【変更 0.13851】only: その番号の項目だけを読む (値の並びは 1 つになる。塗り分けで、使わない項目まで字にしない)
function dbfRows(h: DbfHead, data: Uint8Array, start: number, count: number, dec: TextDecoder, memo: DbfMemo | null | undefined, each: (deleted: boolean, vals: string[]) => void, only?: number) {
  const nf = only === undefined ? h.fields.length : 1, per = Math.max(1, Math.floor(DBF_ROWS_I32 / (1 + 3 * nf)));
  const mb = memo ? memo.bytes : null;
  withKernels((k, put) => {
    const d = put(data), fd = put(only === undefined ? descOf(h) : descOf(h).subarray(only * DBF_DESC, (only + 1) * DBF_DESC)), m = mb ? put(mb) : { ptr: 0, len: 0 };
    const ascii = ASCII_SAME(dec.encoding) ? 1 : 0;
    for (let i0 = 0; i0 < count; i0 += per) {
      const n = Math.min(per, count - i0);
      k.dbf_rows(d.ptr, d.len, start + i0 * h.recordLen, h.recordLen, n, fd.ptr, nf, h.nulls ? h.nulls.off : -1, h.nulls ? h.nulls.len : 0, h.vfp ? 1 : 0,
        m.ptr, m.len, memo ? (memo.kind === 'fpt' ? 1 : 2) : 0, memo ? memo.version : 0, ascii);
      const text = kernelsText(k);
      const v = new Int32Array(k.memory.buffer, k.i32_ptr() >>> 0, k.i32_len() >>> 0);   // 写さずに読む (次に部品を呼ぶまで)
      for (let r = 0, j = 0; r < n; r++) {
        const deleted = v[j++] === 1, vals: string[] = [];
        for (let c = 0; c < nf; c++, j += 3) {
          const a = v[j + 1], b = v[j + 2];
          switch (v[j]) {
            case 1: vals.push(latin1(data.subarray(a, b))); break;
            case 2: vals.push(trimEndChars(dec.decode(data.subarray(a, b)), '\0 ')); break;
            case 3: vals.push(trimEndChars(dec.decode(data.subarray(a, b)), '\0 ').trim()); break;
            case 4: vals.push(text(a, b)); break;
            case 5: vals.push(trimEndChars(dec.decode(mb!.subarray(a, b)), '\0\x1a')); break;
            default: vals.push('');
          }
        }
        each(deleted, vals);
      }
    }
    k.i32_free();
    k.text_free();
  });
}
export const Dbf = {
  /* ヘッダーを読む (head は先頭から headerLen バイト以上)。項目名は decodeNames で文字にする。【変更 0.9431】dbf.rs の dbf_head */
  head(head: Uint8Array): DbfHead {
    const r = withKernels((k, put) => {
      const d = put(head);
      k.dbf_head(d.ptr, d.len);
      const v = kernelsF64(k), text = kernelsText(k);
      if (v[0]) return new Error(text(v[1], v[2]));
      const fields: DbfField[] = [], desc = new Int32Array(5 * v[13]);
      for (let q = 0, j = DBF_HEAD; q < v[13]; q++, j += DBF_FIELD) {
        const f: DbfField = { raw: head.slice(v[j], v[j + 1]), name: '', type: text(v[j + 2], v[j + 3]), len: v[j + 4], dec: v[j + 5], off: v[j + 6] };
        if (v[j + 8] >= 0) f.varBit = v[j + 8];
        if (v[j + 7] >= 0) f.nullBit = v[j + 7];
        fields.push(f);
        desc.set([v[j + 9], v[j + 6], v[j + 4], v[j + 7], v[j + 8]], 5 * q);
      }
      const h: DbfHead = { version: v[3], records: v[4], headerLen: v[5], recordLen: v[6], ldid: v[7], fields, updated: text(v[14], v[15]), vfp: v[8] === 1,
        hidden: v[9], memo: v[10] === 1, nulls: v[11] >= 0 ? { off: v[11], len: v[12] } : null };
      dbfDesc.set(h, new Uint8Array(desc.buffer));
      k.f64_free();
      k.text_free();
      return h;
    });
    if (r instanceof Error) throw r;
    return r;
  },
  /*
   * 【追加 0.1714】文字コードを推し量る見本から、文字の項目 (C・V) でない所を除く (整数・実数・日時などの 2 進の値で UTF-8 の表を
   * Shift_JIS と推し量らないように)。文字の項目が 1 つも無い・全部が文字の項目なら、そのまま返す。【変更 0.9431】dbf.rs の dbf_text_bytes
   */
  textBytes(h: DbfHead, rows: Uint8Array): Uint8Array {
    return withKernels((k, put) => {
      const d = put(rows), fd = put(descOf(h));
      return k.dbf_text_bytes(d.ptr, d.len, h.recordLen, fd.ptr, h.fields.length, h.hidden) === 1 ? rows : takeResult(k);
    });
  },
  decodeNames(h: DbfHead, dec: TextDecoder) {   // 項目の名前を文字にする
    for (const f of h.fields) f.name = dec.decode(f.raw).trim() || '(名前なし)';
  },
  /* 1 行 (削除の印を含む recordLen バイト) を [項目名, 値] の並びにする */
  // 【変更 0.1711】memo: メモのファイル (Dbf.memoReader)。あればメモの項目に中身を出す (無ければ今までどおり番号)
  values(h: DbfHead, rec: Uint8Array, dec: TextDecoder, memo?: DbfMemo | null): { deleted: boolean; vals: string[] } {
    let r = { deleted: false, vals: [] as string[] };
    dbfRows(h, rec, 0, 1, dec, memo, (deleted, vals) => { r = { deleted, vals }; });
    return r;
  },
  /* 【追加 0.1711】メモのファイル (.dbt・.fpt) を表の版と組にする (読み方は dbf.rs の memo_at) */
  memoReader(bytes: Uint8Array, kind: 'fpt' | 'dbt', version: number): DbfMemo {
    return { bytes, kind, version };
  },
  /* 【追加 0.13441】i 番の項目の、行の順の値 (削除の印の付いた行は空)。rows は行だけのバイト (ヘッダーを除く) */
  column(h: DbfHead, rows: Uint8Array, i: number, dec: TextDecoder): string[] {
    const out: string[] = [];
    const count = Math.min(h.records, Math.max(0, Math.floor(rows.length / h.recordLen)));
    dbfRows(h, rows, 0, count, dec, null, (del, vals) => { out.push(del ? '' : vals[0].trim()); }, i);
    return out;
  },
  /* 表全体を CSV (UTF-8 の文字) にする。削除の印の付いた行は除く。【変更 0.1711】memo: メモのファイル */
  // 【変更 0.9431】表は部品に 1 度だけ置き、DBF_ROWS_I32 ずつ行の値を読んでもらう
  toCsv(u8: Uint8Array, enc: string, memo?: DbfMemo | null): { csv: string; head: DbfHead; deleted: number; rows: number } {
    const h = Dbf.head(u8);
    const dec = new TextDecoder(enc);
    Dbf.decodeNames(h, dec);
    const q = (s: string) => /[",\r\n]|^\s|\s$/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;   // 【変更 0.5181】正規表現を 1 つに
    const lines = [h.fields.map(f => q(f.name)).join(',')];
    let deleted = 0;
    const count = Math.min(h.records, Math.max(0, Math.floor((u8.length - h.headerLen) / h.recordLen)));
    dbfRows(h, u8, h.headerLen, count, dec, memo, (del, vals) => { if (del) deleted++; else lines.push(vals.map(q).join(',')); });
    return { csv: lines.join('\r\n') + '\r\n', head: h, deleted, rows: lines.length - 1 };
  }
};

// -------------------------------------------------------------------------------------------------
// 座標系の定義 (.prj。中身は WKT)
// 【変更 0.9721】WKT の読み (名前・測地系・EPSG の番号・平面直角座標系の系・投影の数値) とラベルの文は rust/kernels (shp_view.rs) に移した。
//   系の原点と EPSG の番号の表は plane.rs。0.9720 までの TypeScript は tests/unit/ref/shp-view-ts.ts
export const Prj = {
  /* WKT から、人が読める座標系の名前を作る。分からないときは WKT の名前のまま */
  describe(wkt: string): { label: string; name: string; geographic: boolean; zone: number } {
    return withKernels((k, put) => {
      const t = put(utf16Bytes(String(wkt || '')));
      k.prj_describe(t.ptr, t.len / 2);
      const v = kernelsF64(k), text = kernelsText(k);
      const r = { label: text(v[2], v[3]), name: text(v[4], v[5]), geographic: v[0] === 1, zone: v[1] };
      k.f64_free();
      k.text_free();
      return r;
    });
  },
  /* 【追加 0.972】WKT の投影の数値から平面直角座標系の系 (1〜19) を決める。合わなければ 0。WKT 1 (PARAMETER) と WKT 2 の名前を読む */
  zoneFromParams(wkt: string): number {
    return withKernels((k, put) => { const t = put(utf16Bytes(wkt)); return k.prj_zone_from_params(t.ptr, t.len / 2); });
  }
};

// -------------------------------------------------------------------------------------------------
/* 【追加 0.969】閉じた輪 pts (始点を繰り返さない) の、点 (x, y) の周りの巻き数 (反時計回り +1・時計回り -1)。
 *  Shapefile の面は輪の向きで内側が決まるので、輪ぜんぶの巻き数の和が 0 でなければ内側 (規格の「右手側が内側」と同じ)。
 *  【変更 0.9721】数えるのは rust/kernels (shp_view.rs の winding) */
export function windingOf(pts: { x: number; y: number }[], x: number, y: number): number {
  const n = pts.length;
  if (!n) return 0;
  const xy = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) { xy[2 * i] = pts[i].x; xy[2 * i + 1] = pts[i].y; }
  return withKernels((k, put) => k.shp_winding(put(new Uint8Array(xy.buffer)).ptr, n, x, y));
}

/*
 * 【追加 0.9721】地物の選び方 (rust/kernels の shp_pick) のために、記録ごとの図形を数の並びにして部品に置いたもの。最初に押したときに作り、
 * 同じ図面のあいだは使い回す (部品は図面ごとに別に起こし、図面を閉じれば一緒に捨てられる)。並びの形は shp_view.rs の shp_pick の説明
 */
interface PickGeom { k: KernelsExports; g: Placed; gn: number; layers: string[]; vis: Placed }
const pickGeoms = new WeakMap<object, PickGeom>();
function pickGeomOf(st: { byRec: Map<number, CadEntity[]> }): PickGeom {   // 選ぶための図形の並びを部品に置く (図面ごとに 1 度だけ)
  let pg = pickGeoms.get(st);
  if (pg) return pg;
  const layers: string[] = [], layerNo = new Map<string, number>();
  const lay = (name: string) => { let i = layerNo.get(name); if (i === undefined) { layerNo.set(name, i = layers.length); layers.push(name); } return i; };   // レイヤ名に番号を振る (初めてなら足す)
  const g: number[] = [];
  for (const [rec, ents] of st.byRec) {
    const at = g.length;
    g.push(rec, 0);
    let n = 0;
    for (const e of ents) {
      if (e instanceof CadPoint) { g.push(1, lay(e.properties().layerName), e.pos.x, e.pos.y); n++; }
      else if (e instanceof CadPolyline) {
        const vs = e.vertices();
        g.push(2, lay(e.properties().layerName), e.closed() ? 1 : 0, vs.length);
        for (const v of vs) g.push(v.point.x, v.point.y);
        n++;
      }
    }
    g[at + 1] = n;
  }
  const k = openKernels();
  const gb = new Float64Array(g), ptr = k.alloc8(gb.byteLength) >>> 0;
  new Float64Array(k.memory.buffer, ptr, gb.length).set(gb);
  const vptr = k.alloc8(Math.max(1, layers.length)) >>> 0;
  pg = { k, g: { ptr, len: gb.byteLength }, gn: gb.length, layers, vis: { ptr: vptr, len: layers.length } };
  pickGeoms.set(st, pg);
  return pg;
}

// -------------------------------------------------------------------------------------------------
// 同じフォルダの同じ名前の関連ファイル
const SHP_SIDE_EXTS = ['shx', 'dbf', 'prj', 'cpg', 'sbn', 'sbx', 'qix', 'fix', 'shp.xml'];
interface ShpState {   // 開いている Shapefile の表示の状態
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
type ShpMetaLike = NonNullable<CadDocument['_shp']>;   // 図面に付いた Shapefile の情報
export const ShpView = {
  PICK_PX: 6,               // 線・点を拾う距離 (画面の画素)
  seq: 0,
  installed: false,
  find(fileData: FileRec, ext: string): FileRec | null { return ShpView.findSibling(fileData, ext); },   // 同じ名前で拡張子が ext のファイル
  async text(r: FileRec | null, max = SHP_SIDE_HEAD_BYTES): Promise<string | null> {   // 横のファイルの頭を文字で読む (無ければ null)
    if (!r || !r.file) return null;
    const u8 = new Uint8Array(await r.file.slice(0, max).arrayBuffer());
    return new TextDecoder(sniffTextEncoding(u8)).decode(u8);
  },
  /* .dbf のヘッダーと文字コードを決める。dbfFile が無ければ null */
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
  /* 図面を開いたときに呼ぶ。属性の欄の HTML (エスケープ済み) を返し、図形を押せるようにする */
  // 【変更 0.1153】alive が偽 (.prj・.cpg・.dbf を読む間に別のファイルへ移った) なら、図面に付けず「3D」も出さない (0.1153 のレビューの R1)。
  //   0.1152 までは移った後でも offer3d が「3D」のボタンを出し、移った先 (写真・PDF など) に前の Shapefile の 3D が開けた
  async prepare(fileData: FileRec, doc: CadDocument, renderer: any, alive: () => boolean = () => true): Promise<string> {
    const m = doc._shp;
    if (!m) return '';
    const seq = ++ShpView.seq;
    let h = '';
    h += row('Shapefile', m.typeName + '、図形 ' + m.records.toLocaleString('ja-JP') + ' 件' + (m.nulls ? ' (うち「なし」' + m.nulls.toLocaleString('ja-JP') + ' 件)' : '') + '、頂点 ' + m.points.toLocaleString('ja-JP') + ' 個');
    const f = (v: number) => Number.isFinite(v) ? (Math.round(v * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) : '?';   // 数を小数 3 桁までの文字にする (数でなければ ?)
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
    if (st.dbf && st.head && st.dec) ShpView.offerColor(renderer, st.dbf, st.head, st.dec, st);   // 【追加 0.13441】
    ShpView.install(renderer.canvas);
    if (m.zRange) ShpView.offer3d(renderer, st);   // 【追加 0.972】
    return h;
  },
  /* 【追加 0.13441】属性で塗り分ける欄を出す (メモの項目は中身を読まないので選べない) */
  offerColor(renderer: any, dbf: Blob, head: DbfHead, dec: TextDecoder, st: ShpState) {
    const fields = head.fields.map((f, i) => ({ i, name: f.name, type: f.type })).filter(f => !/^[MGPB]$/.test(f.type) || (head.vfp && f.type === 'B'));
    ShpColor.offer(renderer, {
      fields: fields.map(f => ({ name: f.name, numeric: /^[NFIOBY+]$/.test(f.type) })),
      byRec: st.byRec,
      area: st.base === 5 || st.base === 31,
      async column(n: number) {
        const cut = dbf.size > SHP_DBF_TABLE_BYTES;
        const rows = new Uint8Array(await dbf.slice(head.headerLen, cut ? SHP_DBF_TABLE_BYTES : dbf.size).arrayBuffer());
        return { values: Dbf.column(head, rows, fields[n].i, dec), cut };
      }
    });
  },
  // 図形を押したことを拾う (キャンバスは図面ごとに使い回すので、1 回だけ付ける。今の Renderer に shpState があるときだけ動く)
  install(canvas: HTMLCanvasElement | null) {
    if (ShpView.installed || !canvas) return;
    ShpView.installed = true;
    installTapPick(canvas, r => !!r.shpState, (r, sx, sy) => { void ShpView.pickAt(r, sx, sy); });   // 【変更 0.1733】押したことを拾うのは geo-pick に
  },
  /* 画面の点 (キャンバスの左上から CSS 画素) で地物を選ぶ */
  async pickAt(r: any, sx: number, sy: number) {
    const st: ShpState = r.shpState;
    const [vx, vy] = r._toVirtual(sx, sy);
    const [wx, wy] = r._screenToWorld(vx, vy);
    const k = ShpView.pick(st, wx, wy, ShpView.PICK_PX / r.view.scale, layerShown(r));
    st.sel = k;
    r._queueOverlay ? r._queueOverlay() : r._queueDraw();   // 【変更 0.1169】選んだ印だけ描き直す
    await ShpView.showRow(r, st, k);
  },
  /* 世界座標の点 (wx, wy) にある記録の番号。線・点は tol 以内で最も近いもの、無ければ点を含む面 (いちばん小さいもの)。無ければ -1 */
  // 【変更 0.9721】近さ・巻き数・面積で選ぶ所は rust/kernels (shp_view.rs の shp_pick)。ここは図形を数の並びにして置き、表示している画層を渡すだけ
  pick(st: Pick<ShpState, 'byRec' | 'base'>, wx: number, wy: number, tol: number, visible: (layer: string) => boolean = () => true): number {
    const pg = pickGeomOf(st);
    const vis = new Uint8Array(pg.k.memory.buffer, pg.vis.ptr, pg.vis.len);
    pg.layers.forEach((l, i) => { vis[i] = visible(l) ? 1 : 0; });
    return pg.k.shp_pick(pg.g.ptr, pg.gn, pg.vis.ptr, pg.vis.len, wx, wy, tol, st.base);
  },
  /* 選んだ記録の .dbf の行を属性の欄に出す */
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
        const g = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 });   // 数を小数 3 桁までの文字にする
        const rg = (r: number[]) => r[0] === r[1] ? g(r[0]) : g(r[0]) + ' 〜 ' + g(r[1]);   // 範囲の文字 (両端が同じなら 1 つだけ)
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
    ShpColor.paint(ctx, r);   // 【追加 0.13441】塗り分けの色は、選んだ印の下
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
  pathOf(ctx: CanvasRenderingContext2D, r: any, e: CadPolyline) {   // 折れ線の道筋を画面の座標で作る
    const vs = e.vertices();
    vs.forEach((v, i) => { const p = r.toScreen(v.point.x, v.point.y); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
    if (e.closed()) ctx.closePath();
  },
  /* 【追加 0.1711】同じフォルダの同じ名前のメモのファイル (.fpt・.dbt) を読む。無ければ番号のまま出す旨の注記 */
  async memoOf(fileData: FileRec, h: DbfHead): Promise<{ memo: DbfMemo | null; note: string }> {
    const r = ShpView.findSibling(fileData, 'fpt') || ShpView.findSibling(fileData, 'dbt');
    if (!r?.file) return { memo: null, note: '。メモの項目の中身は、メモのファイル (.dbt・.fpt) が同じフォルダに無いので番号だけを出しています' };
    const kind = /\.fpt$/i.test(r.name) ? 'fpt' : 'dbt';
    const cut = r.file.size > DBF_MEMO_BYTES;
    const u8 = new Uint8Array(await (cut ? r.file.slice(0, DBF_MEMO_BYTES) : r.file).arrayBuffer());
    return { memo: Dbf.memoReader(u8, kind, h.version), note: '。メモの項目は ' + r.name + ' から読みました' + (cut ? ' (先頭の ' + mbText(DBF_MEMO_BYTES) + ' まで)' : '') };
  },
  /* .dbf を単独で開いたとき: 同じフォルダの .cpg を見て、CSV (UTF-8) に直す (【変更 0.1714】0.1711 で上の memoOf の注釈と入れ違っていた) */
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
  /* 【追加 0.977】3D を開く前に地図 (formats/geo/geo-overlay) を閉じる。地図の側が入れる (互いに隠した表示を覚え合って、閉じたあと両方が出ていた) */
  beforeOpen3d: null as null | (() => void),
  offer3d(_r: any, st: ShpState) {   // 3D にできる図形の用意をする
    ShpView.dispose3d();
    ShpView.s3 = { st, open: false, gl: null, hidden: [], key: null };
    ShpView.sync3dButton();
  },
  sync3dButton() {   // 3D のボタンを今の状態に合わせる
    const b = document.getElementById('tb-shp-3d');
    if (!b) return;
    const s3 = ShpView.s3;
    b.hidden = !s3;
    b.classList.toggle('active', !!s3?.open);
    b.setAttribute('aria-pressed', String(!!s3?.open));
    b.title = s3?.open ? '3D を閉じて元の図に戻る (Esc)' : 'Z (高さ) を持つ Shapefile を立体で見る';
  },
  toggle3d() { const s3 = ShpView.s3; if (!s3) return; if (s3.open) ShpView.close3d(); else void ShpView.open3d(); },   // 3D の表示を開く・閉じる
  /* read3d の結果から Gl3d の場面を作る (DOM に触れない。試験から呼ぶ)。経緯度なら m に直す */
  scene3d(d: { lines: number[][][]; tris: number[][]; pts: number[][] }, geographic: boolean): Scene | null {
    // 【変更 0.11972】範囲・位置の計算は rust/kernels の view_calc.rs の shp_scene (0.11971 までの TypeScript は tests/unit/ref/view-11972/view.ts)
    const nl = d.lines.reduce((s, l) => s + l.length, 0), nt = d.tris.length - d.tris.length % 3, np = d.pts.length;
    const b = new Float64Array((nl + d.tris.length + np) * 3);
    let o = 0;
    const put3 = (p: number[]) => { b[o++] = p[0]; b[o++] = p[1]; b[o++] = p[2]; };   // 点 1 つを並びに足す
    for (const l of d.lines) l.forEach(put3);
    d.tris.forEach(put3);
    d.pts.forEach(put3);
    const r = withKernels((k, put) => k.shp_scene(put(new Uint8Array(b.buffer)).ptr, nl, d.tris.length, np, geographic ? 1 : 0) ? { f: takeF64(k), pos: new Float32Array(takeResult(k).buffer as ArrayBuffer) } : null);
    if (!r) return null;
    const [, , z0, z1, w, h] = r.f;
    let at = 6;
    const en = (): [number, number] => { at += 2; return [r.f[at - 2], r.f[at - 1]]; };   // 次の点の (東, 北)
    const lines = d.lines.map((l, i) => ({ name: String(i), en: l.map(en), z: l.map(p => p[2]) }));
    const cg = d.pts.map((p, i) => { const [e, n] = en(); return { name: String(i), code: '', e, n, z: p[2] }; });
    const tins: GlTin[] = [];
    if (nt) tins.push({ pos: r.pos.subarray(0, nt * 3), idx: Uint32Array.from({ length: nt }, (_, i) => i), zmin: 0, zmax: z1 - z0, nPts: nt, nTri: nt / 3 });
    const zr = Math.max(z1 - z0, 1e-6);
    return { org: [0, 0], zBase: z0, tins, zr: [0, zr], box: { w, h, z0: 0, z1: zr, x0: 0, y0: 0 },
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
  close3d() {   // 3D の表示を閉じる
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
  /* 別のファイルを開くとき (shell/show-preview の先頭・shell/preview-strategies)。3D を閉じてボタンを隠す (前のファイルの表示は呼ぶ側が隠す) */
  dispose3d() {
    ShpColor.dispose();   // 【追加 0.13441】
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
  findSibling(fileData: FileRec, ext: string): FileRec | null {   // 同じフォルダーの、同じ名前で拡張子が ext のファイル (無ければ null)
    const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
    const base = fileData.name.toLowerCase().replace(/\.[^.]*$/, '');
    for (const i of AppState.fileNameAll.get(base + '.' + ext) || []) {
      const r = AppState.files[i];
      if (r?.file && r.id.slice(0, r.id.lastIndexOf('/') + 1) === dir) return r;
    }
    return null;
  }
};
