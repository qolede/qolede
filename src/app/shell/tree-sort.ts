// 【追加 0.768】左ツリーのファイルの並べ替え (左ツリーソート_実装仕様書（統合版）_20261115)。ここは画面を触らない部品だけ。
//   ・管理 XML の種類 (写真・打合せ簿・図面・その他資料・施工計画書) の見分けと、ファイルごとの順序の情報 (記載の位置・管理番号・日付) の取り出し
//   ・同じフォルダ (実フォルダ・分類の仮想フォルダ) の直下のファイルだけを並べ替えた表示用の木を作る (元の木は変えない)
// 画面との接続 (選択欄・保存・ツリーの組み直し・EXIF の時刻) は shell/file-order.ts。
import type { TreeDataNode } from './tree-view';
import { xmlParserError } from '../../common/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
// -------------------------------------------------------------------------------------------------
/** ファイルの順序 (内部名)。初期値は scan (読み込み順) */
// 【変更 0.951】「表題（図面名）順」(title) を足し、ファイル名順 (name) は「実ファイル名順」に戻した (作者の依頼。両方欲しい)
export type FileOrderMode = 'scan' | 'xml' | 'serial' | 'title' | 'name' | 'date-desc' | 'date-asc';
const FILE_ORDER_MODES: FileOrderMode[] = ['scan', 'xml', 'serial', 'title', 'name', 'date-desc', 'date-asc'];
export const FILE_ORDER_LABEL: Record<FileOrderMode, string> = {
  scan: '読み込み順', xml: '管理XMLに書かれた順', serial: '管理番号順', title: '表題（図面名）順', name: '実ファイル名順',
  'date-desc': '日付順（新しい順）', 'date-asc': '日付順（古い順）'
};
export function isFileOrderMode(v: unknown): v is FileOrderMode {
  return typeof v === 'string' && (FILE_ORDER_MODES as string[]).includes(v);
}
/** 管理 XML の中の記載の位置 (xml: XML の相対パスの小文字、rec: レコードの出現位置、child: レコードの中のファイルの出現位置) */
interface XmlOrderKey { xml: string; rec: number; child: number; }
/** 1 ファイルの並べ替えの材料 (ファイルの id ごとに 1 つ) */
export interface SortMeta {
  name: string;                 // 実ファイル名 (FileRec.name。表示ラベル・表題ではない)
  scanOrder: number;            // 走査の順 (読み込み順)
  xml?: XmlOrderKey | null;     // 管理 XML の記載の位置
  serial?: number | null;       // 管理番号 (写真・打合せ簿などのシリアル番号、図面番号)
  serialTag?: string;           // 採った番号の要素の名前
  day?: number | null;          // 管理 XML の日付 (UTC のその日の 0 時のミリ秒)
  dateTag?: string;             // 採った日付の要素の名前
  dateRaw?: string;             // 日付の原文
  mtime?: number | null;        // ファイルの更新日時 (File.lastModified)
  exifTime?: number | null;     // 写真の EXIF の撮影時刻 (その日の秒。日付の部分は使わない)。undefined はまだ読んでいない
  profile?: string;             // 管理 XML の種類 (photo・meet・drawings・othrs・plan)
  dup?: boolean;                // 正式な管理 XML を決められない重複の記載 (記載の位置・番号・XML の日付を使わない)
}
// -------------------------------------------------------------------------------------------------
// 数値・日付の正規化
const ZEN_DIGIT = /[０-９]/g;
function hanDigits(s: string) { return s.replace(ZEN_DIGIT, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)); }
/** 管理番号を数にする。全角数字は半角に直す。空・負数・数字以外は null (欠損) */
export function normalizeSerial(v: string | null | undefined): number | null {
  if (v == null) return null;
  const s = hanDigits(String(v)).replace(/[\s　]/g, '');
  if (!/^\d{1,15}$/.test(s)) return null;
  return Number(s);
}
/** 管理 XML の日付を、その日の UTC 0 時のミリ秒にする。許す形は YYYY-MM-DD・YYYY/MM/DD・YYYY.MM.DD・YYYYMMDD・YYYY年M月D日 だけ。
 *  実在しない日付 (2月30日など) は null。Date.parse の環境ごとの読み方には頼らない */
export function parseXmlDate(v: string | null | undefined): number | null {
  if (v == null) return null;
  const s = hanDigits(String(v)).replace(/[\s　]/g, '').replace(/[－‐―ー／．]/g, c => (c === '／' ? '/' : c === '．' ? '.' : '-'));
  const m = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(s) || /^(\d{4})()(\d{2})(\d{2})$/.exec(s) || /^(\d{4})年()(\d{1,2})月(\d{1,2})日$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[3]), d = Number(m[4]);
  if (y < 1000 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}
/** EXIF の DateTimeOriginal (「YYYY:MM:DD HH:MM:SS」) から時刻の部分だけを秒にする。読めなければ null */
export function exifTimeOfDay(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = /^\s*\d{4}:\d{2}:\d{2}[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(v));
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]), s = Number(m[3]);
  if (h > 23 || mi > 59 || s > 59) return null;
  return h * 3600 + mi * 60 + s;
}
// -------------------------------------------------------------------------------------------------
// 管理 XML の種類 (実物の見本 6 件で実測した対応表。仕様書 4.1)。種類はファイル名ではなくルート要素と DTD で見分ける。
// ここに無い管理 XML は未対応 (推測でタグを採らない)。
export interface XmlProfile {
  key: string; label: string;
  root: string;            // ルート要素の名前
  dtd: RegExp;             // DOCTYPE があるときの DTD の名前 (PHOTO05.DTD など)
  record: string[];        // 親レコードの要素 (空ならシリアル番号を直下に持ついちばん近い祖先)
  fileTags: string[];      // ファイル名の要素
  serial: string[][];      // 管理番号の要素 (親レコードからの道筋。上から順に探す)
  dates: string[][];       // 日付の要素 (親レコードからの道筋。優先の順)
  stopAt?: string[];       // record が空のとき、ここより上の祖先は親レコードにしない
  byDtd?: boolean;         // 【追加 0.992】ルート要素の名前が違っても、DTD の名前が合えばこの種類とする
}
const XML_PROFILES: XmlProfile[] = [
  { key: 'photo', label: '写真', root: 'photodata', dtd: /^PHOTO/i, record: ['写真情報'], fileTags: ['写真ファイル名'],
    // 実物は 写真ファイル情報/ の下、古い版と試験の見本は 写真情報 の直下にある
    serial: [['写真ファイル情報', 'シリアル番号'], ['シリアル番号']],
    dates: [['撮影情報', '撮影年月日'], ['撮影年月日']] },
  // 打合せ簿のシリアル番号はレコードの直下のものだけ (関連資料/シリアル番号 は関連する図面・写真を指す別の番号)
  { key: 'meet', label: '打合せ簿', root: 'meetdata', dtd: /^MEET/i, record: ['打合せ簿情報'], fileTags: ['打合せ簿オリジナルファイル名'],
    serial: [['シリアル番号']], dates: [['発行日付'], ['受理日付'], ['完了日付']] },
  { key: 'drawings', label: '図面', root: 'drawingdata', dtd: /^DRAW/i, record: ['図面情報'], fileTags: ['図面ファイル名'],
    serial: [['図面番号']], dates: [] },
  // その他資料のシリアル番号はファイルごと (サブフォルダをまたいで連番)
  { key: 'othrs', label: 'その他資料', root: 'othrsdata', dtd: /^OTHRS/i, record: [], fileTags: ['オリジナルファイル名'],
    serial: [['シリアル番号']], dates: [], stopAt: ['サブフォルダ情報'] },
  { key: 'plan', label: '施工計画書', root: 'plandata', dtd: /^PLAN/i, record: ['施工計画書情報'], fileTags: ['施工計画書オリジナルファイル名'],
    serial: [['シリアル番号']], dates: [] },
  // 【追加 0.992】台帳 (REGISTER.XML。工事 R8.2 の REGIST06.DTD・業務 R8.2 の REGIST07.DTD)。手元に実物が無いので、ルート要素の名前は
  // ほかの管理ファイルにならった registerdata とし、DTD の名前 (REGISTnn.DTD) が合えばルート要素の名前に依らず採る (byDtd)。
  // 台帳情報 の下に オリジナルファイル情報 (シリアル番号・オリジナルファイル名) が並ぶ形
  { key: 'register', label: '台帳', root: 'registerdata', dtd: /^REGIST\d*\.DTD$/i, byDtd: true, record: ['台帳情報'], fileTags: ['オリジナルファイル名'],
    serial: [['オリジナルファイル情報', 'シリアル番号'], ['シリアル番号']], dates: [] }
];
/** 管理 XML の種類を見分ける。対応表に無いもの (INDEX_C.XML など) は null */
export function detectXmlProfile(doc: Document | null | undefined): XmlProfile | null {
  const root = doc && doc.documentElement;
  if (!root) return null;
  if (xmlParserError(doc!)) return null;   // 読めなかった XML
  const name = root.nodeName.toLowerCase();
  // DOCTYPE があれば DTD の名前も合うこと (無い XML もあるので、無いときはルート要素だけで決める)
  const dt = doc!.doctype;
  const sys = dt?.systemId ? String(dt.systemId).split(/[\\/]/).pop() || '' : '';
  const p = XML_PROFILES.find(x => x.root === name) || (sys ? XML_PROFILES.find(x => x.byDtd && x.dtd.test(sys)) : undefined);   // 【変更 0.992】
  if (!p) return null;
  if (sys && !p.dtd.test(sys)) return null;
  return p;
}
// 【変更 0.2141】兄弟のつながりでたどる (Array.from(el.children) を作らない。写真 3 万枚の成果品を開くとき 0.25 秒 → ほぼ 0)
function childByName(el: Element, name: string): Element | null {
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (c.nodeName === name) return c;
  return null;
}
function textAt(rec: Element, path: string[]): { tag: string; text: string } | null {
  let cur: Element | null = rec;
  for (const n of path) { cur = cur ? childByName(cur, n) : null; if (!cur) return null; }
  const t = (cur!.textContent || '').trim();
  return t ? { tag: path.join('/'), text: t } : null;
}
/** ファイル名の要素から、その親レコードを探す */
function profileRecordOf(leaf: Element, p: XmlProfile): Element | null {
  const root = leaf.ownerDocument ? leaf.ownerDocument.documentElement : null;
  if (p.record.length) {
    for (let e = leaf.parentElement; e && e !== root; e = e.parentElement) if (p.record.includes(e.nodeName)) return e;
    return null;
  }
  const first = p.serial.map(x => x[0]);
  for (let e = leaf.parentElement; e && e !== root; e = e.parentElement) {
    if (p.stopAt?.includes(e.nodeName)) break;
    if (first.some(n => childByName(e!, n))) return e;
  }
  return leaf.parentElement;
}
/** 1 件の記載から、番号と日付を採る (そのファイルを含むレコードの範囲だけ) */
export function readRecordKeys(rec: Element, p: XmlProfile) {
  let serial: number | null = null, serialTag = '';
  for (const path of p.serial) {
    const t = textAt(rec, path);
    if (!t) continue;
    serialTag = t.tag;
    serial = normalizeSerial(t.text);
    break;   // 要素があれば、数として読めなくてもそれを採る (欠損として扱う)
  }
  let day: number | null = null, dateTag = '', dateRaw = '';
  for (const path of p.dates) {
    const t = textAt(rec, path);
    if (!t) continue;
    const d = parseXmlDate(t.text);
    if (d === null) continue;   // 読めない日付は次の候補へ
    day = d; dateTag = t.tag; dateRaw = t.text;
    break;
  }
  return { serial, serialTag, day, dateTag, dateRaw };
}
/** 管理 XML のファイルの記載を集める。XML の葉を文書の順にたどりながら note を呼ぶ */
export interface XmlOrderRec {
  xml: string; xmlDir: string; rec: number; child: number; profile: string;
  serial: number | null; serialTag: string; day: number | null; dateTag: string; dateRaw: string;
  dup?: boolean;
}
// XML (管理ファイル) に書かれた順と表題を、ファイルの道筋ごとに集める
export function createXmlOrderCollector() {
  const info = new Map<string, XmlOrderRec>();   // 実ファイルのパス (小文字) → 記載
  const recPos = new Map<Element, number>();
  const childPos = new Map<Element, number>();
  const recCount = new Map<string, number>();
  return {
    info,
    /** leaf: ファイル名の要素、xml: XML の相対パス (小文字)、xmlDir: XML のあるフォルダ (小文字・末尾 /)、fileKey: 実ファイルのパス (小文字) */
    note(p: XmlProfile, leaf: Element, xml: string, xmlDir: string, fileKey: string) {
      if (!p.fileTags.includes(leaf.nodeName)) return false;
      const rec = profileRecordOf(leaf, p);
      if (!rec) return false;
      let rp = recPos.get(rec);
      if (rp === undefined) { rp = recCount.get(xml) || 0; recCount.set(xml, rp + 1); recPos.set(rec, rp); }
      const cp = childPos.get(rec) || 0;
      childPos.set(rec, cp + 1);
      const k = readRecordKeys(rec, p);
      const next: XmlOrderRec = { xml, xmlDir, rec: rp, child: cp, profile: p.key, ...k };
      const prev = info.get(fileKey);
      if (!prev) { info.set(fileKey, next); return true; }
      if (prev.xml === xml) return false;   // 同じ XML に 2 度目の記載: 初めのものを採る
      // 別の XML にも記載がある: ファイルの上のフォルダにある XML (近いほう) を正式な管理 XML とする。決められなければ重複
      const under = (r: XmlOrderRec) => fileKey.startsWith(r.xmlDir) ? r.xmlDir.length : -1;
      const a = under(prev), b = under(next);
      if (a < 0 && b < 0 || a === b) { prev.dup = true; return false; }
      if (b > a) info.set(fileKey, prev.dup ? { ...next, dup: false } : next);
      return true;
    }
  };
}
// -------------------------------------------------------------------------------------------------
// 比べ方
const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });   // 一度だけ作って使い回す
// 【変更 0.950】名前は「拡張子の前」を先に比べ、同じなら拡張子を比べる (エクスプローラーと同じ。「図.pdf」が「図 (1).pdf」より先)。
// 0.949 までは拡張子の点も 1 文字として比べたので、「図 (1).pdf」〜「図 (9).pdf」の後に「図.pdf」が並んだ
function splitExt(s: string): [string, string] {
  const i = s.lastIndexOf('.');
  // 【変更 0.952】拡張子は英字で始まる 1〜5 文字だけ。表題の「No.9+15.5」「No.10」の「.5」「.10」を拡張子とみなし、No.9 → No.10 → No.11 → No.9+15.5 と並んだ
  return (i > 0 && /^\.[A-Za-z][A-Za-z0-9]{0,4}$/.test(s.slice(i))) ? [s.slice(0, i), s.slice(i + 1)] : [s, ''];
}
export function compareFileName(a: string, b: string) {
  const [ab, ae] = splitExt(a), [bb, be] = splitExt(b);
  return collator.compare(ab, bb) || collator.compare(ae, be) || collator.compare(a, b);
}
/** 【追加 0.950】ツリーの行に出している名前 (表題があれば表題)。行末の印 (🗺️ 参考図あり・📷n 参照している写真の枚数) は除く */
export function shownNameOf(n: TreeDataNode): string {
  return String(n.text == null ? '' : n.text).replace(/(\s*(🗺️|🗺|📷\s*\d+))+\s*$/u, '').trim();
}
function xmlOk(m: SortMeta | undefined): m is SortMeta & { xml: XmlOrderKey } { return !!(m?.xml && !m.dup); }
function serialOk(m: SortMeta | undefined) { return !!(m && !m.dup && m.serial != null); }
/** 日付の並べ替えの値 (本物の時刻のミリ秒)。XML の日付 (写真は同じ日の中を EXIF の時刻で) → ファイルの更新日時。どちらも無ければ null。
 *  【変更 0.939】どちらも同じ本物の時刻の軸で比べる (938-02)。更新日時はそのまま、XML の日付と EXIF の時刻は「この PC の時刻帯での
 *  その日・その時刻」として本物の時刻に直す (localEpochOf)。0.938 は逆に更新日時を時計の読みに直したので、夏時間の終わりで時計が
 *  戻る時刻帯では、後から更新したファイルが先に並んだ。日本時間のように時計が動かない所では、0.938 と同じ順になる */
export function dateKeyOf(m: SortMeta | undefined): number | null {
  if (!m) return null;
  if (!m.dup && m.day != null) return localEpochOf(m.day, m.exifTime || 0);
  if (m.mtime != null && Number.isFinite(m.mtime) && m.mtime > 0) return m.mtime;
  return null;
}
/** 【追加 0.939】XML の日付 (その日の UTC 0 時のミリ秒) と、その日の中の秒 (EXIF の時刻。時刻帯は書かれていない) を、この PC の時刻帯の
 *  日時として本物の時刻に直す。時計が戻って同じ読みが 2 回ある時刻は先の方、時計が進んで存在しない時刻はその分だけ後ろへずれた時刻になる
 *  (どちらも Date の決まりどおり)。0.937 までは日付を UTC のまま更新日時と比べたので、日本時間では 9 時間ずれた (937-08) */
export function localEpochOf(day: number, sec: number): number {
  const d = new Date(day);
  const ms = Math.round(sec * 1000);
  const t0 = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();   // その日の 0 時
  const date = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, ms);
  const t = date.getTime();
  if (!Number.isFinite(t) || !Number.isFinite(t0)) return day + sec * 1000;
  // 【修正 0.943】夏時間の始まりで時計が飛ぶ、存在しない時刻 (ニューヨークの 3 月の 02:00〜03:00 など) は、時計が飛ぶ瞬間に置き、その中は
  // 時計の読みの順に並べる (939-01)。0.942 までは Date の決まりどおり飛んだ分だけ後ろへずらしたので、02:50 の写真が 03:10 の写真の後に並んだ。
  // 置き方: 飛ぶ瞬間 T の直前の 1 秒 (T - 1000ms から T) に、飛んだ区間の中での位置の割合で入れる。飛ぶ前の最後の 1 秒の写真や
  // 更新日時とは前後することがあるが、飛んだ区間の中どうしと、その前後の時刻との順は保たれる。値は 1 ファイルにつき 1 つで、比べる相手で変わらない
  const wall = date.getHours() * 3600000 + date.getMinutes() * 60000 + date.getSeconds() * 1000 + date.getMilliseconds();
  const dayMs = 24 * 3600 * 1000;
  if (ms < 0 || !(ms < dayMs) || wall === ms) return t;   // 時計の読みが頼んだとおりなら、そのまま
  // 時計が飛んだ: t の手前で時差が変わる瞬間を二分探索で探す (1 日に 1 回のことなので、0 時から t の間)
  const off = (x: number) => new Date(x).getTimezoneOffset();
  const target = off(t);
  let lo = t0, hi = t;
  if (off(lo) === target) return t;   // 0 時にはもう変わっている (ここへは来ないはず)
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (off(mid) === target) hi = mid; else lo = mid; }
  const at = new Date(hi);
  const wallT = at.getHours() * 3600000 + at.getMinutes() * 60000 + at.getSeconds() * 1000 + at.getMilliseconds();   // 飛んだ先の時計の読み
  const gap = wall - ms;                  // 飛んだ長さ (ふつうは 1 時間)
  if (!(gap > 0) || !(wallT - gap <= ms)) return t;    // 見立てと合わなければ Date の決まりのまま
  const frac = Math.min(1, Math.max(0, (ms - (wallT - gap)) / gap));
  return hi - 1000 + 0.2 + frac * 999.6;
}
/** 日付の出所 */
export function dateSourceOf(m: SortMeta | undefined): 'xml' | 'mtime' | '' {
  if (!m) return '';
  if (!m.dup && m.day != null) return 'xml';
  return dateKeyOf(m) === null ? '' : 'mtime';
}
function cmpXml(a: XmlOrderKey, b: XmlOrderKey) {
  return a.xml < b.xml ? -1 : a.xml > b.xml ? 1 : (a.rec - b.rec) || (a.child - b.child);
}
interface Entry { n: TreeDataNode; i: number; m: SortMeta | undefined; }
/** 欠損は両方向とも末尾 (ある方を先に) */
function missLast(ha: boolean, hb: boolean) { return ha === hb ? 0 : ha ? -1 : 1; }
// 【修正 0.950】【変更 0.951 で表題（図面名）順に】ツリーの行に見えている名前 (管理 XML の表題・図面名など。無ければ実ファイル名) で並べ、同じなら実ファイル名で並べる。
// 0.949 までは実ファイル名 (D0001Z.P21 など、行には出ない名前) だけで並べたので、表題の出る図面・写真・打合せ簿では、見えている名前が
// 管理番号の順などのばらばらな順に並び、「ファイル名順」を選んでも名前の順にならなかった (作者の報告。発注図の対象工種 001 で 005〜017、
// 修正018、020、025、021… の順)
function byShownName(a: Entry, b: Entry) {
  return compareFileName(shownNameOf(a.n), shownNameOf(b.n)) || tail(a, b);
}
function tail(a: Entry, b: Entry) {
  return compareFileName(a.m ? a.m.name : '', b.m ? b.m.name : '') || ((a.m ? a.m.scanOrder : a.i) - (b.m ? b.m.scanOrder : b.i)) || (a.n.id < b.n.id ? -1 : a.n.id > b.n.id ? 1 : 0);
}
// 同値のときの後続キー。1 本の辞書順 (XML の相対パス → 管理番号 → レコード・子の位置 → 実ファイル名 → 元順 → id) で、欠損は各段で末尾。
// 段ごとに「両方にあるときだけ比べる」形にすると三つ巴で循環する (比較が推移律を満たさない) ので、必ず欠損の有無を先に比べる
function xmlThenTail(a: Entry, b: Entry) {
  const xa = xmlOk(a.m), xb = xmlOk(b.m);
  const c1 = missLast(xa, xb);
  if (c1) return c1;
  if (xa && xb) { const p = a.m!.xml!.xml, q = b.m!.xml!.xml; if (p !== q) return p < q ? -1 : 1; }
  const sa = serialOk(a.m), sb = serialOk(b.m);
  const c2 = missLast(sa, sb);
  if (c2) return c2;
  if (sa && sb && a.m!.serial !== b.m!.serial) return a.m!.serial! - b.m!.serial!;
  if (xa && xb) { const r = (a.m!.xml!.rec - b.m!.xml!.rec) || (a.m!.xml!.child - b.m!.xml!.child); if (r) return r; }
  return tail(a, b);
}
// 並べ方 (表題・名前・XML の順・日時・大きさ・種類) の比べ方を返す
function comparatorFor(mode: FileOrderMode): (a: Entry, b: Entry) => number {
  switch (mode) {
    case 'title': return byShownName;   // 【追加 0.951】見えている名前 (表題・図面名) → 実ファイル名
    case 'name': return tail;           // 【変更 0.951】実ファイル名 (0.949 までと同じ。0.950 の拡張子の比べ方は使う)
    case 'xml': return (a, b) => {
      const xa = xmlOk(a.m), xb = xmlOk(b.m);
      return missLast(xa, xb) || (xa && xb ? cmpXml(a.m!.xml!, b.m!.xml!) : 0) || tail(a, b);   // XML の相対パス → レコード → 子 → 実ファイル名 → 元順 → id
    };
    case 'serial': return (a, b) => {
      const ha = serialOk(a.m), hb = serialOk(b.m);
      return missLast(ha, hb) || (ha && hb ? a.m!.serial! - b.m!.serial! : 0) || xmlThenTail(a, b);
    };
    case 'date-desc': case 'date-asc': {
      const dir = mode === 'date-desc' ? -1 : 1;
      return (a, b) => {
        const ka = dateKeyOf(a.m), kb = dateKeyOf(b.m);
        const c = missLast(ka !== null, kb !== null) || (ka !== null && kb !== null ? dir * (ka - kb) : 0);
        if (c) return c;
        // 同じ日時: 後続キー (xmlThenTail)
        return xmlThenTail(a, b);
      };
    }
    default: return (a, b) => a.i - b.i;
  }
}
/** ファイルの行か (フォルダ・分類の行でない) */
function isFileNode(n: TreeDataNode) { return !n.children?.length && n.icon !== '📁'; }
/**
 * 同じ親 (実フォルダ・分類の仮想フォルダ) の直下のファイルだけを並べ替えた表示用の木を返す。
 * フォルダ・分類の行の位置と親子関係は変えない (ファイルが入っていた枠の中だけで入れ替える)。元の木 (nodes) は変えない。
 * 読み込み順 (scan) は元の木そのものを返す。
 */
export function sortFolderFileChildren(nodes: TreeDataNode[], mode: FileOrderMode, metaOf: (id: string) => SortMeta | undefined): TreeDataNode[] {
  if (mode === 'scan') return nodes;
  const cmp = comparatorFor(mode);
  const sortList = (list: TreeDataNode[]): TreeDataNode[] => {
    const out = list.map(n => (n.children?.length) ? { ...n, children: sortList(n.children) } : n);
    const slots: number[] = [];
    const files: Entry[] = [];
    out.forEach((n, i) => { if (isFileNode(n)) { slots.push(i); files.push({ n, i, m: metaOf(n.id) }); } });
    if (files.length < 2) return out;
    files.sort(cmp);
    slots.forEach((s, k) => { out[s] = files[k].n; });
    return out;
  };
  return sortList(nodes);
}
/** 木のファイルの id を先行順に並べる (試験と件数の確かめに使う) */
export function fileIdsInOrder(nodes: TreeDataNode[]): string[] {
  const out: string[] = [];
  const walk = (l: TreeDataNode[]) => { for (const n of l) { if (isFileNode(n)) out.push(n.id); if (n.children) walk(n.children); } };
  walk(nodes);
  return out;
}
/** その並べ方で、値の無いファイルの数 (末尾に回るもの) */
export function missingCount(mode: FileOrderMode, metas: Iterable<SortMeta>): number {
  let n = 0;
  for (const m of metas) {
    if (mode === 'xml' && !xmlOk(m)) n++;
    else if (mode === 'serial' && !serialOk(m)) n++;
    else if ((mode === 'date-desc' || mode === 'date-asc') && dateKeyOf(m) === null) n++;
  }
  return n;
}
/** その並べ方に使える値が 1 件でもあるか (無ければ選択肢を無効にする) */
export function modeAvailable(mode: FileOrderMode, metas: Iterable<SortMeta>): boolean {
  if (mode === 'scan' || mode === 'name' || mode === 'title') return true;
  for (const m of metas) {
    if (mode === 'xml' && xmlOk(m)) return true;
    if (mode === 'serial' && serialOk(m)) return true;
    if ((mode === 'date-desc' || mode === 'date-asc') && dateKeyOf(m) !== null) return true;
  }
  return false;
}
