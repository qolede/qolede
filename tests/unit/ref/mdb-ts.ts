// =================================================================================================
// 【凍結 0.9824】0.9823 までの Access の読み取り (mdb-reader 3.2.2 で読む)。tests/unit/wasm-kernels-9824.test.ts が、
// rust/kernels/src/office/mdb.rs と src/office-core/mdb/jet.ts で読むようにした src/office-core/mdb/mdb.ts と比べる答え。
// =================================================================================================
// =================================================================================================
// 【追加 0.3501】Access のデータベース (.mdb・.accdb など) を、Excel のブックと同じ模型 (XlWorkbook) にして表で見せる。
//
// ・読み取りは mdb-reader (MIT、純 JavaScript。Access 97 (Jet 3)・2000〜2003 (Jet 4)・2007〜2019 (ACE) を読む)。
//   展開と文字コードの部品は tools/mdb-shim-plugin.mjs が office-core/mdb/environment.ts・iconv.ts に差し替える。
// ・1 枚目のシート「一覧」に、データベースの形式・作成日と、テーブル (行数・列の名前と型)・リンク テーブル・クエリの名前を並べる。
//   2 枚目からがテーブル 1 つずつ (1 行目が列の名前で、固定する)。テーブルの行は、そのシートを開いたときに読む。
// ・出せないもの: フォーム・レポート・マクロ・モジュール (Access 本体の画面と VBA)、クエリの SQL と結果、リレーションシップの図。
// ・mdb-reader は Node の Buffer を前提に書かれているので、呼ぶ間だけ globalThis.Buffer に npm の buffer (MIT) を置く
//   (ずっと置くと、Buffer の有無で Node かを見分けるほかの部品が Node 向けの道を選ぶおそれがあるため。呼び出しはすべて同期)。
// =================================================================================================
import { Buffer } from 'buffer';
import MDBReader from 'mdb-reader';
import type { Table } from 'mdb-reader';
import { MDB_TABLE_CELLS, MDB_TABLES } from '../../../src/common/limits';
import { ignored } from '../../../src/common/ignore';
import { FormatError } from '../../../src/common/errors';
import { OfficeError } from '../../../src/office-core/common/prelude';
import { MdbEncryptedError } from '../../../src/office-core/mdb/environment';
import type { XlCell, XlFont, XlRow, XlSheet, XlWorkbook, XlXf } from '../../../src/office-core/ooxml/xlsx';
import type { DocProps } from '../../../src/office-core/common/cfb';

/** 先頭が Access のデータベースか (4 バイト目からの "Standard Jet DB" / "Standard ACE DB")。MSISAM (Works) も同じ形 */
export function isMdb(head: Uint8Array): boolean {
  if (head.length < 20 || head[0] !== 0 || head[1] !== 1 || head[2] !== 0 || head[3] !== 0) return false;
  const s = String.fromCharCode(...head.subarray(4, 19));
  return s === 'Standard Jet DB' || s === 'Standard ACE DB' || s === 'MSISAM Database';
}

/** 0x14 の版の番号から形式の名前 (Jackcess の JetFormat と同じ分け方) */
export function mdbVersionName(head: Uint8Array): string {
  const kind = String.fromCharCode(...head.subarray(4, 19));
  if (kind === 'MSISAM Database') return 'Microsoft Works のデータベース (MSISAM)';
  const v = head.length > 0x14 ? head[0x14] : -1;
  const names: Record<number, string> = {
    0: 'Access 97 (Jet 3)', 1: 'Access 2000〜2003 (Jet 4)', 2: 'Access 2007 (ACE 12)', 3: 'Access 2010 (ACE 14)',
    4: 'Access 2013 (ACE 15)', 5: 'Access 2016 (ACE 16)', 6: 'Access 2019 以降 (ACE 17)',
  };
  return names[v] || (kind === 'Standard ACE DB' ? 'Access 2007 以降 (ACE)' : 'Access (Jet)');
}

// 列の型の名前 (Access の画面の呼び方)
const TYPE_NAME: Record<string, string> = {
  boolean: 'Yes/No', byte: 'バイト型', integer: '整数型', long: '長整数型', currency: '通貨型', float: '単精度浮動小数点型',
  double: '倍精度浮動小数点型', datetime: '日付/時刻型', binary: 'バイナリ型', text: '短いテキスト', ole: 'OLE オブジェクト型',
  memo: '長いテキスト', repid: 'レプリケーション ID 型', numeric: '10 進型', complex: '添付ファイル・複数値', bigint: '大きい数値',
  datetimextended: '拡張した日付/時刻型',
};
const RIGHT = new Set(['byte', 'integer', 'long', 'currency', 'float', 'double', 'numeric', 'bigint']);

/** mdb-reader を呼ぶ間だけ globalThis.Buffer を置く */
function withBuffer<T>(f: () => T): T {
  const g = globalThis as { Buffer?: unknown };
  const had = Object.hasOwn(g, 'Buffer'), prev = g.Buffer;
  if (!had) g.Buffer = Buffer;
  try { return f(); } finally { if (!had) delete g.Buffer; else g.Buffer = prev; }
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** 日付は mdb-reader が UTC の時刻として返す (Access の日付は時差を持たない) ので、UTC の値をそのまま書く */
export function mdbDateText(d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  const day = d.getUTCFullYear() + '/' + pad(d.getUTCMonth() + 1) + '/' + pad(d.getUTCDate());
  const h = d.getUTCHours(), m = d.getUTCMinutes(), s = d.getUTCSeconds();
  return h || m || s ? day + ' ' + pad(h) + ':' + pad(m) + ':' + pad(s) : day;
}
const sizeText = (n: number) => n.toLocaleString('ja-JP') + ' バイト';

/** セルに出す文字 */
export function mdbValueText(v: unknown, type: string): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return mdbDateText(v);
  if (typeof v === 'boolean') return v ? 'はい' : 'いいえ';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) return '(' + (type === 'ole' ? 'OLE オブジェクト' : 'バイナリ') + ' ' + sizeText(v.length) + ')';
  if (Array.isArray(v)) {   // 添付ファイル (名前と大きさ)
    return v.map(a => {
      const x = a as { name?: string; data?: Uint8Array };
      return (x.name || '(名前なし)') + (x.data ? ' (' + sizeText(x.data.length) + ')' : '');
    }).join('、');
  }
  return String(v);
}

const font = (b: boolean): XlFont => ({ name: null, sz: null, b, i: false, u: null, strike: false, color: null, va: null });
// 書式: 0 文字、1 右寄せ (数)、2 折り返し・上揃え (改行のある文字)、3 見出し (太字・灰色の地)
const XFS: XlXf[] = [
  { font: null, fill: null, border: null, align: null, fmt: '@' },
  { font: null, fill: null, border: null, align: { h: 'right', v: null, wrap: false, indent: 0, rot: 0, shrink: false }, fmt: '@' },
  { font: null, fill: null, border: null, align: { h: null, v: 'top', wrap: true, indent: 0, rot: 0, shrink: false }, fmt: '@' },
  { font: font(true), fill: 'FFE8E8E8', border: null, align: null, fmt: '@' },
];

function emptySheet(): XlSheet {
  return { rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false };
}

/** 文字の並び (行ごと) からシートを作る。styleOf(行, 列) で書式を選ぶ。列の幅は先頭 2,000 行の文字の幅から */
function gridSheet(rows: string[][], styleOf: (r: number, c: number, v: string) => number, freezeRows: number): XlSheet {
  const sh = emptySheet();
  const widths: number[] = [];
  rows.forEach((r, ri) => {
    const cells = new Map<number, XlCell>();
    let lines = 1;
    r.forEach((v0, ci) => {
      if (v0 === '') return;
      let v = v0, s = styleOf(ri, ci, v0);
      if (/[\r\n]/.test(v)) {
        v = v.replace(/\r\n?/g, '\n');
        lines = Math.max(lines, Math.min(20, v.split('\n').length));
        if (s === 0) s = 2;
      }
      cells.set(ci + 1, { v, t: 's', s, rich: null });
      if (ri < 2000) {
        let w = 0;
        for (let k = 0; k < v.length && w < 80; k++) w += v.charCodeAt(k) > 0xFF ? 2 : 1;
        if (!(widths[ci] >= w)) widths[ci] = w;
      }
    });
    const row: XlRow = { ht: lines > 1 ? lines * 13.5 : null, hidden: false, s: null, cells };
    sh.rows.set(ri + 1, row);
  });
  widths.forEach((w, ci) => {
    if (w) sh.cols.push({ min: ci + 1, max: ci + 1, width: Math.min(60, Math.max(8.43, w * 0.95 + 1.2)), hidden: false, s: 0 });
  });
  if (freezeRows) sh.freeze = { rows: freezeRows, cols: 0 };
  return sh;
}

export interface MdbInfo {
  version: string; created: Date | null; tables: number; linked: number; queries: number;
  /** 表で全部を出せなかったテーブル (名前 → 出した行数) */
  cut: Map<string, number>;
}

/** テーブル 1 つを表にする (セルが MDB_TABLE_CELLS を超える分は読まない) */
function tableSheet(t: Table, info: MdbInfo): XlSheet {
  const cols = t.getColumns();
  const names = cols.map(c => c.name);
  const types = cols.map(c => c.type as string);
  const limit = Math.max(1, Math.floor(MDB_TABLE_CELLS / Math.max(1, cols.length)));
  const n = Math.min(t.rowCount, limit);
  const data = n ? t.getData({ rowLimit: n }) : [];
  if (t.rowCount > n) info.cut.set(t.name, n);
  const rows: string[][] = [names];
  for (const rec of data) rows.push(names.map((c, i) => mdbValueText((rec as Record<string, unknown>)[c], types[i])));
  // 読まなかった行があれば、表の下に書く (セルの上限。CSV の表と同じ数)
  const last = rows.length;
  if (t.rowCount > n) rows.push(['(全部で ' + t.rowCount.toLocaleString('ja-JP') + ' 行のうち、先頭の ' + n.toLocaleString('ja-JP') + ' 行だけを表示しています)']);
  return gridSheet(rows, (r, c) => r === 0 ? 3 : (r >= last ? 0 : (RIGHT.has(types[c]) ? 1 : 0)), 1);
}

/** クエリ・リンク テーブルの名前を MSysObjects から読む (読めなければ空) */
function sysObjects(r: MDBReader): { queries: string[]; linked: string[] } {
  const out = { queries: [] as string[], linked: [] as string[] };
  try {
    const t = r.getTable('MSysObjects');
    for (const o of t.getData({ columns: ['Name', 'Type'] }) as { Name: unknown; Type: unknown }[]) {
      const name = typeof o.Name === 'string' ? o.Name : '';
      if (!name || name.startsWith('~') || name.startsWith('MSys')) continue;
      if (o.Type === 5) out.queries.push(name);
      else if (o.Type === 4 || o.Type === 6) out.linked.push(name);
    }
  } catch (e) { ignored('MSysObjects が読めなければクエリ・リンクの名前は出さない', e); }
  const cmp = (a: string, b: string) => a.localeCompare(b, 'ja');
  out.queries.sort(cmp);
  out.linked.sort(cmp);
  return out;
}

/** 暗号化したデータベースで出る知らせか。mdb-reader は、パスワードの違い (Wrong password)・対応しない暗号の方式
 *  (Not implemented yet・... encryption ...) を Error の文で知らせるので、文で見分ける (暗号の解除を呼べば MdbEncryptedError) */
function isEncryptedError(e: unknown): boolean {
  return e instanceof MdbEncryptedError || /password|encryption|Not implemented yet/i.test(String((e as Error)?.message));
}

/** Access のデータベースを読む。暗号化・壊れは OfficeError / FormatError で断る */
export function readMdb(buf: ArrayBuffer): { wb: XlWorkbook; props: DocProps; info: MdbInfo } {
  const head = new Uint8Array(buf, 0, Math.min(64, buf.byteLength));
  const info: MdbInfo = { version: mdbVersionName(head), created: null, tables: 0, linked: 0, queries: 0, cut: new Map() };
  let reader: MDBReader;
  let names: string[];
  try {
    ({ reader, names } = withBuffer(() => {
      const rd = new MDBReader(Buffer.from(buf));
      return { reader: rd, names: rd.getTableNames() };
    }));
  } catch (e) {
    if (isEncryptedError(e)) throw new OfficeError(new MdbEncryptedError().message + 'パスワードが無いと中身を読めません。Access で開いてください。', { cause: e });
    throw new FormatError('Access のデータベースとして読めませんでした (壊れているか、対応していない形です): ' + String((e as Error)?.message || e), { cause: e });
  }
  try { info.created = withBuffer(() => reader.getCreationDate()); } catch (e) { ignored('作成日は無くてもよい', e); }
  const sys = withBuffer(() => sysObjects(reader));
  const shown = names.slice(0, MDB_TABLES);
  info.tables = names.length;
  info.linked = sys.linked.length;
  info.queries = sys.queries.length;
  // 1 枚目「一覧」: テーブルごとの行数・列 (名前と型)
  const list: string[][] = [['種類', '名前', '行数', '列の数', '列 (名前: 型)']];
  const tables = new Map<string, Table>();
  for (const nm of shown) {
    try {
      const t = withBuffer(() => reader.getTable(nm));
      tables.set(nm, t);
      const cols = withBuffer(() => t.getColumns());
      list.push(['テーブル', nm, t.rowCount.toLocaleString('ja-JP'), String(cols.length),
        cols.map(c => c.name + ': ' + (TYPE_NAME[c.type as string] || c.type)).join('、')]);
    } catch (e) {
      list.push(['テーブル', nm, '', '', '読めませんでした (' + String((e as Error)?.message || e) + ')']);
    }
  }
  if (names.length > shown.length) list.push(['', '(ほか ' + (names.length - shown.length).toLocaleString('ja-JP') + ' 個のテーブルは省きました)', '', '', '']);
  for (const nm of sys.linked) list.push(['リンク テーブル', nm, '', '', '別のデータベースにあるため、中身はここにありません']);
  for (const nm of sys.queries) list.push(['クエリ', nm, '', '', 'クエリの SQL と結果は表示しません']);
  if (list.length === 1) list.push(['', '(テーブルがありません)', '', '', '']);
  const listSheet = gridSheet(list, (r, c) => r === 0 ? 3 : (c === 2 || c === 3 ? 1 : 0), 1);
  const wb: XlWorkbook = {
    format: 'mdb', date1904: false, active: 0, defaultFont: { name: 'ＭＳ Ｐゴシック', sz: 11 }, xfs: XFS,
    sheets: [{ name: '一覧', state: 'visible', kind: 'sheet', load: async () => listSheet }],
  };
  for (const [nm, t] of tables) {
    let cache: XlSheet | null = null;
    wb.sheets.push({ name: nm, state: 'visible', kind: 'sheet', load: async () => {
      if (cache) return cache;
      try { cache = withBuffer(() => tableSheet(t, info)); }
      catch (e) { cache = gridSheet([['このテーブルは読めませんでした (' + String((e as Error)?.message || e) + ')']], () => 0, 0); }
      return cache;
    } });
  }
  const props: DocProps = { application: 'Microsoft Access (' + info.version + ')', created: info.created || undefined };
  return { wb, props, info };
}
