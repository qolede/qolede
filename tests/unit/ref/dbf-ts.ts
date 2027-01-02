// 【追加 0.9431】0.9430 までの dBASE の表 (.dbf) の読み取り (src/app/formats/geo/shapefile-view.ts の Dbf) を凍結したもの。
// rust/kernels の dbf.rs と結果を比べる (wasm-kernels-9431-dbf.test.ts)。直さない
import { trimEndChars } from '../../../src/common/text/clip';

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
    const used = tf.filter(f => f.off < h.recordLen).map(f => ({ off: f.off, len: Math.min(f.len, h.recordLen - f.off) })).filter(f => f.len > 0);
    const per = used.reduce((n, f) => n + f.len + 1, 0), n = h.recordLen ? Math.floor(rows.length / h.recordLen) : 0;
    const out = new Uint8Array(n * per);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const at = i * h.recordLen;
      for (const f of used) { out.set(rows.subarray(at + f.off, Math.min(at + h.recordLen, at + f.off + f.len)), p); p += f.len; out[p++] = 0x20; }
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

