// 【追加 0.11231】0.11092 までの TypeScript の控え (src/app/shell/tree-sort.ts の normalizeSerial・parseXmlDate・管理 XML の種類の表 (XML_PROFILES)・
// readRecordKeys・createXmlOrderCollector)。rust/kernels の scan_meta.rs の scan_note・scan_orders と突き合わせる
// (tests/unit/wasm-kernels-order.test.ts)。書き換えたのは冒頭の ZEN_DIGIT・hanDigits の位置だけ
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
/** 【追加 0.11072】管理 XML の種類の表の i 番目 (scan_meta.rs の profile_of が返す番号。0.11071 までの detectXmlProfile は rust/kernels に移した。
 *  控えは tests/unit/ref/folder-scan-ts/items.ts) */
export function xmlProfileAt(i: number): XmlProfile | null { return i >= 0 ? XML_PROFILES[i] || null : null; }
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
