// =================================================================================================
// 【追加 0.9824】Access のデータベース (.mdb・.accdb) を読む。0.9823 までは mdb-reader 3.2.2 (MIT、純 JavaScript) で読んでいた。
// ページ・テーブルの定義のページ・使用ページの地図・行・長い値 (メモ・OLE) は rust/kernels/src/office/mdb.rs が読む。
// 列の定義と値 (数・日付・通貨・10 進・文字のデコード) も Rust が作り、ここは並んだ値から物を組むだけ (Jet 3 の 1 バイトの文字は
// TextDecoder、添付ファイルは表をたどる)。値は mdb-reader の data/*.ts と同じ (その元は mdbtools と Jackcess)。mdb.ts が使う所だけを持つ (getTableNames・getTable・getCreationDate、Table の
// name・rowCount・getColumns・getData)。暗号化したデータベースは MdbEncryptedError (パスワードを持たないので読まない)。
// データベースごとに部品 (openKernels) を起こし、ファイルを部品のメモリーに 1 度だけ置く (使い終われば JS のごみ集めで放される)。
// =================================================================================================
import { openKernels, type KernelsExports } from '../../common/wasm/kernels';
import { inflate64 } from '../../common/archive/inflate64';
import { MDB_ATTACHMENT_BYTES } from '../../common/limits';
import { decodeWindows1252 } from './iconv';

/* 暗号化した Access データベースを読もうとしたときの知らせ (mdb.ts が見分ける)。【変更 0.9824】environment.ts から移した */
export class MdbEncryptedError extends Error {
  constructor() { super('パスワードで保護 (暗号化) された Access データベースです。'); this.name = 'MdbEncryptedError'; }
}

export type JetValue = boolean | number | bigint | string | Date | Uint8Array | JetAttachment[] | null;   // 欄の値
export interface JetAttachment { name: string; type: string; data: Uint8Array; url?: string; timestamp?: Date; flags?: number }   // 添付ファイル 1 つ
export interface JetColumn {   // 列の定義
  name: string; type: string; size: number; fixedLength: boolean; nullable: boolean; autoLong: boolean; autoUUID: boolean;
  precision?: number; scale?: number;
}
interface ColumnDef extends JetColumn { code: number; index: number; variableIndex: number; fixedIndex: number; complex?: { typeId: number; tableDefinitionPage: number } }   // 列の定義に、記録の中の置き場を足したもの

const TYPES: Record<number, string> = {
  0x01: 'boolean', 0x02: 'byte', 0x03: 'integer', 0x04: 'long', 0x05: 'currency', 0x06: 'float', 0x07: 'double', 0x08: 'datetime',
  0x09: 'binary', 0x0a: 'text', 0x0b: 'ole', 0x0c: 'memo', 0x0f: 'repid', 0x10: 'numeric', 0x12: 'complex', 0x13: 'bigint', 0x14: 'datetimextended',
};
const int32 = (b: Uint8Array, off: number) => {   // 位置 off の符号つき 32 ビット整数 (外なら投げる)
  if (off < 0 || off + 4 > b.length) throw new RangeError('Attempt to access memory outside buffer bounds');
  return new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(off, true);
};
/* UTF-16 の並びを文字に */
function str16(u: Uint16Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 4096) s += String.fromCharCode(...u.subarray(i, i + 4096));
  return s;
}
// 添付ファイルの中身 (先頭 8 バイトの後が、そのままか zlib で縮めたもの。その頭に見出しの長さ)
function readAttachmentData(b: Uint8Array): Uint8Array {
  if (b.length < 8) throw new Error('Unknown encoded attachment data format');
  const flag = int32(b, 0), dataLen = int32(b, 4);
  let c = b.subarray(8);
  if (flag === 1) {
    const zlib = c.length > 2 && (c[0] & 0x0f) === 8 && ((c[0] << 8) | c[1]) % 31 === 0;
    c = inflate64(zlib ? c.subarray(2) : c, MDB_ATTACHMENT_BYTES, false);
  } else if (flag !== 0) throw new Error('Unknown encoded attachment data type ' + flag);
  if (c.length < 4) throw new Error('Invalid attachment content header');
  const head = int32(c, 0);
  if (head < 4 || head > c.length) throw new Error('Invalid attachment header length');
  const end = Math.min(dataLen, c.length);
  if (head >= end) throw new Error('Invalid attachment header length');
  return c.subarray(head, end);
}

/* 開いたデータベース */
export class JetReader {
  readonly k: KernelsExports;
  readonly jet3: boolean;
  readonly sys: { name: string; type: number | null; page: number; flags: number }[];
  /* 添付ファイルの列ごとの、平らなテーブルの外部キーの列と行 (行ごとに読み直さない。読めなければその知らせ) */
  readonly flat = new Map<string, { fk: string; rows: Record<string, JetValue>[] } | Error>();
  constructor(buf: Uint8Array) {
    this.k = openKernels();
    const ptr = this.k.alloc8(buf.length) >>> 0;
    new Uint8Array(this.k.memory.buffer, ptr, buf.length).set(buf);
    // メモリーを先に広げておく (読みながら少しずつ広げると、そのたびに写し直して遅い)。借りて返した所は次から使い回される
    const room = Math.min(256 << 20, buf.length) + (8 << 20);
    this.k.free8(this.k.alloc8(room) >>> 0, room);
    const st = this.k.mdb_open(ptr, buf.length);
    if (st === 1) throw new MdbEncryptedError();
    if (st !== 0) throw new Error(this.message());
    this.jet3 = buf[0x14] === 0;
    const rows = new JetTable('MSysObjects', this, 2).getData({ columns: ['Id', 'Name', 'Type', 'Flags'] });
    const known = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 0x0b]);
    this.sys = rows.map(r => {
      const t = (r.Type as number) & 0x7f;
      return { name: r.Name as string, type: known.has(t) ? t : null, page: (r.Id as number) & 0xffffff, flags: r.Flags as number };
    });
  }
  /* RESULT を写して放す */
  take(): Uint8Array {
    const p = this.k.result_ptr() >>> 0, n = this.k.result_len() >>> 0;
    const out = new Uint8Array(n);
    out.set(new Uint8Array(this.k.memory.buffer, p, n));
    this.k.result_clear();
    return out;
  }
  /* f64 の置き場を写して放す */
  takeF64(): Float64Array {
    const v = new Float64Array(this.k.memory.buffer, this.k.f64_ptr() >>> 0, this.k.f64_len() >>> 0).slice();
    this.k.f64_free();
    return v;
  }
  /* 文字の置き場 */
  strs(): Uint16Array { return new Uint16Array(this.k.memory.buffer, this.k.mdb_strs_ptr() >>> 0, this.k.mdb_strs_len() >>> 0).slice(); }
  message(): string { return new TextDecoder().decode(this.take()); }   // 部品の誤りの文
  getCreationDate(): Date | null { const t = this.k.mdb_created(); return this.jet3 ? null : new Date(t); }   // 作られた日時 (Jet 3 は無し)
  /* 利用者のテーブルの名前 (システムのものとリンクは除く) */
  getTableNames(): string[] {
    return this.sys.filter(o => o.type === 1 && ((o.flags & 0x80000002) === 0)).map(o => o.name);
  }
  getTable(name: string): JetTable {   // 名前の表を取り出す (無ければ投げる)
    const o = this.sys.find(x => x.type === 1 && x.name === name);
    if (!o) throw new Error('Could not find table with name ' + name);
    return new JetTable(name, this, o.page);
  }
}

/* テーブル 1 つ */
const flatByKey = new WeakMap<object, Map<JetValue, Record<string, JetValue>[]>>();
export class JetTable {
  readonly name: string;
  readonly db: JetReader;
  readonly first: number;
  readonly rowCount: number;
  private cols: ColumnDef[] | null = null;
  constructor(name: string, db: JetReader, first: number) {
    this.name = name; this.db = db; this.first = first;
    if (db.k.mdb_table(first >>> 0) !== 0) throw new Error(db.message().replaceAll('{T}', name));
    this.rowCount = db.takeF64()[0];
  }
  // 種類 4 = 文字の置き場、9 = Jet 3 の 1 バイトの文字 (RESULT のバイト)
  private text(kind: number, a: number, n: number, strs: Uint16Array, blob: Uint8Array): string {
    return kind === 9 ? decodeWindows1252(blob.subarray(a, a + n)) : str16(strs.subarray(a, a + n));
  }
  private defs(): ColumnDef[] {   // 列の定義を読む (1 度だけ)
    if (this.cols) return this.cols;
    const db = this.db;
    const n = db.k.mdb_columns(this.first >>> 0);
    if (n < 0) throw new Error(db.message().replaceAll('{T}', this.name));
    const v = db.takeF64(), strs = db.strs(), blob = db.take();
    const cols: ColumnDef[] = [];
    for (let i = 0; i < n; i++) {
      const e = i * 12, code = v[e], flags = v[e + 5], type = TYPES[code];
      const c: ColumnDef = {
        name: this.text(v[e + 9], v[e + 10], v[e + 11], strs, blob), type, code, index: v[e + 1], variableIndex: v[e + 2],
        size: v[e + 4], fixedIndex: v[e + 3], fixedLength: !!(flags & 1), nullable: !!(flags & 2), autoLong: !!(flags & 4), autoUUID: !!(flags & 0x40),
      };
      if (type === 'numeric') { c.precision = v[e + 6]; c.scale = v[e + 7]; }
      if (type === 'complex') c.complex = { typeId: v[e + 8], tableDefinitionPage: this.first };
      cols.push(c);
    }
    return (this.cols = cols);
  }
  getColumns(): JetColumn[] {   // 列の並び (定義の順)
    return this.defs().toSorted((a, b) => a.index - b.index).map(({ code: _c, index: _i, variableIndex: _v, fixedIndex: _f, complex: _x, ...rest }) => rest);
  }
  /* 行を読む (columns があればその名前の列だけ、rowLimit 行まで) */
  getData(o: { columns?: readonly string[]; rowLimit?: number } = {}): Record<string, JetValue>[] {
    const all = this.defs();
    const want = all.map((c, i) => [c, i] as const).filter(([c]) => o.columns === undefined || o.columns.includes(c.name));
    const db = this.db, k = db.k;
    const wp = k.alloc8(want.length * 4) >>> 0;
    new Uint32Array(k.memory.buffer, wp, want.length).set(want.map(w => w[1]));
    let n: number;
    try { n = k.mdb_rows(this.first >>> 0, wp, want.length, o.rowLimit ?? Infinity); } finally { k.free8(wp, want.length * 4); }
    if (n < 0) throw new Error(db.message().replaceAll('{T}', this.name));
    const ev = db.takeF64(), strs = db.strs(), blob = db.take();
    const order = want.map(([c], i) => [c, i] as const).sort((a, b) => a[0].index - b[0].index);
    const out: Record<string, JetValue>[] = [];
    for (let r = 0; r < n; r++) {
      const rec: Record<string, JetValue> = {};
      for (const [c, i] of order) {
        const e = (r * want.length + i) * 3, kind = ev[e], a = ev[e + 1], b = ev[e + 2];
        let v: JetValue;
        switch (kind) {
          case 0: v = null; break;
          case 1: v = true; break;
          case 2: v = false; break;
          case 3: v = a; break;
          case 4: case 9: v = this.text(kind, a, b, strs, blob); break;
          case 5: v = blob.subarray(a, a + b); break;   // blob は写したもの (値ごとには写さない)
          case 6: v = new Date(a); break;
          case 7: v = BigInt(str16(strs.subarray(a, a + b))); break;
          default: v = this.complex(a, c);
        }
        rec[c.name] = v;
      }
      out.push(rec);
    }
    return out;
  }
  // 添付ファイル: MSysComplexColumns から平らなテーブルを探し、外部キーの合う行のファイルを返す (mdb-reader の data/complex と同じ)
  private complex(fk: number, c: ColumnDef): JetAttachment[] {
    try {
      if (fk <= 0) throw new Error('Foreign key value is not valid');
      const key = c.complex!.tableDefinitionPage + ':' + c.complex!.typeId + ':' + c.name;
      let f = this.db.flat.get(key);
      if (!f) {
        try { f = this.flatTable(c); } catch (e) { f = e instanceof Error ? e : new Error(String(e)); }
        this.db.flat.set(key, f);
      }
      if (f instanceof Error) throw f;
      const fkName = f.fk;
      // 【変更】添付のある行ごとに平らな表を全部なめていたので、外部キー → 行の表を 1 回作る
      let byKey = flatByKey.get(f);
      if (!byKey) {
        byKey = new Map();
        for (const r of f.rows) { const list = byKey.get(r[fkName]); if (list) list.push(r); else byKey.set(r[fkName], [r]); }
        flatByKey.set(f, byKey);
      }
      return (byKey.get(fk) ?? []).map(r => {
        const at: JetAttachment = { name: r.FileName as string, type: r.FileType as string, data: readAttachmentData(r.FileData as Uint8Array) };
        if (r.FileURL) at.url = r.FileURL as string;
        if (r.FileTimeStamp) at.timestamp = r.FileTimeStamp as Date;
        if (r.FileFlags) at.flags = r.FileFlags as number;
        return at;
      });
    } catch (e) { throw new Error('Failed to read complex column', { cause: e }); }
  }
  // 添付ファイルの列の平らなテーブル (MSysComplexColumns から探す)
  private flatTable(c: ColumnDef): { fk: string; rows: Record<string, JetValue>[] } {
    {
      const sysRows = new JetTable('MSysObjects', this.db, 2).getData({ columns: ['Id', 'Name'] });
      const cc = sysRows.find(r => r.Name === 'MSysComplexColumns');
      if (!cc) throw new Error('MSysComplexColumns table not found in MSysObjects table');
      const ccRows = new JetTable('MSysComplexColumns', this.db, (cc.Id as number) & 0xffffff).getData();
      const tdp = c.complex!.tableDefinitionPage & 0xffffff;
      let flat: { name: string; page: number } | null = null;
      for (const row of ccRows) {
        const ft = row.FlatTableID;
        if (!ft) continue;
        if (!(typeof row.ConceptualTableID === 'number' && row.ConceptualTableID === tdp)) continue;
        const id = c.complex!.typeId;
        const ok = (typeof row.ComplexTypeObjectID === 'number' && row.ComplexTypeObjectID === id) || (typeof row.ComplexID === 'number' && row.ComplexID === id) ||
          (typeof row.ColumnName === 'string' && row.ColumnName.toLowerCase() === c.name.toLowerCase());
        if (!ok) continue;
        const fid = (ft as number) & 0xffffff;
        const fr = sysRows.find(r => ((r.Id as number) & 0xffffff) === fid);
        if (!fr) throw new Error('Flat table not found for complex column ' + c.name);
        flat = { name: fr.Name as string, page: fid };
        break;
      }
      if (!flat) throw new Error('Flat table not found for complex column ' + c.name);
      const t = new JetTable(flat.name, this.db, flat.page);
      const NAMES = new Set(['FileName', 'FileType', 'FileData', 'FileURL', 'FileTimeStamp', 'FileFlags']);
      const fkCol = t.getColumns().find(x => x.type === 'long' && !x.autoLong && !NAMES.has(x.name));
      if (!fkCol) throw new Error('Foreign key column not found');
      return { fk: fkCol.name, rows: t.getData() };
    }
  }
}
