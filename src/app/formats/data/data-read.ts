// 【変更 0.559】24-data-tree.ts から分けた: 木の型と読み取り (中身は同じ)。画面を作らない。
import { CORE_SCHEMA, NOT_RESOLVED, intCoreTag, loadAll } from 'js-yaml';   // 【変更 0.808】YAML の大きい整数のスキーマ
import { FormatError } from '../../../common/errors';   // 【追加 0.846】
import { xmlErrorText, xmlParserError } from '../../../common/xml-error';   // 【追加 0.1931】
import { JSON_PRETTY_EXTRA_BYTES, JSON_PRETTY_GROWTH } from '../../../common/limits';   // 【追加 0.769】
import { LandXml } from '../landxml/landxml-summary';

/** 木の 1 つの行 (JSON・YAML の値か、XML の節) */
export interface DataNode {
  k: string | null;        // 名前 (JSON の鍵・配列の番号・NDJSON の行)。XML は null
  v: unknown;              // 値 (XML は Node)
  p: string;               // 道筋 (帯に出す・コピーする)
  d: number;               // 深さ (上の段が 0)
  idx?: boolean;           // 配列の番号
  kc?: DataNode[];              // 子 (一度作ったら使い回す)
  el?: HTMLElement;        // 画面の行 (作ったとき)
  bad?: string;            // NDJSON の読み取れない行の理由
  up?: DataNode;                // 親 (検索で当たった行までの並びを作る・循環を見つける)。【追加 0.407】
  loop?: DataNode;              // 祖先と同じ値 (YAML の別名の循環)。開かずに、その祖先を指す 1 行にする。【追加 0.407】
  tree?: boolean;          // 【追加 0.900】値が JSON から作ったもの (循環も共有も無い木)。子に引き継ぎ、循環の見張りを飛ばす
}
export type DataFormat = 'json' | 'yaml' | 'xml' | 'ndjson';
export interface Parsed { fmt: DataFormat; top: DataNode[]; xml: boolean; landxml?: [string, string][] | null;
  /** 【追加 0.785】JSON の同じ名前のキーの数と、最初のものの道筋 */
  dup?: { n: number; first: string } | null; }   // landxml: 【追加 0.479】LandXML の概要

// 拡張子 → 木で見る形式
const EXT_FMT: Record<string, DataFormat> = {
  json: 'json', geojson: 'json', jsonld: 'json', topojson: 'json',
  ndjson: 'ndjson', jsonl: 'ndjson',
  yaml: 'yaml', yml: 'yaml',
  xml: 'xml', xsl: 'xml', xslt: 'xml', xsd: 'xml', kml: 'xml', gml: 'xml', saf: 'xml'
};
export const FMT_NAME: Record<DataFormat, string> = { json: 'JSON', yaml: 'YAML', xml: 'XML', ndjson: 'NDJSON' };

// 【追加 0.649】JSON の数を、書かれたとおりの字面で持つ入れ物 (0.622 の詳細追加レビューの D04)。
// JavaScript の数にすると下の桁が変わる数 (9007199254740993 など) だけをこれにする。木・検索・コピーは raw を使う。
// JSON.stringify では toJSON が JSON.rawJSON (字面のままの JSON) を返す。rawJSON の無いブラウザーでは数にする (今までと同じ)
export class JsonNum {
  readonly raw: string;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(raw: string) { this.raw = raw;}
  toString() { return this.raw; }
  toJSON() {
    const rawJSON = (JSON as unknown as { rawJSON?: (s: string) => unknown }).rawJSON;
    return typeof rawJSON === 'function' ? rawJSON(this.raw) : Number(this.raw);
  }
}
// 下の桁が変わりうる長さの数があるときだけ字面を取る (数字が 16 個以上並ぶもの。間の小数点 1 つは数えない。安全な整数の上限 9007199254740991 が 16 桁。
// ほかは今までどおり速い JSON.parse だけ)。字面を取る道 (reviver) は、20 MB の GeoJSON で JSON.parse の約 7 倍 (0.2 秒 → 1.4 秒) かかる。
// 【変更 0.785】3 桁の指数 (1e400・1e-400 など) も字面を取る。0.762 までは数字が 16 文字に満たないと調べず、1e400 を Infinity (書き出すと null)、
// 1e-400 を 0 にした (0.680 のレビューの JSON の短い指数の精度)
// 【変更 0.826】0.825 までは小数点も 1 文字に数えたので、15 桁の数 (139.123456789012 のような、倍精度でそのまま戻る座標) だけの GeoJSON でも遅い道に入った
const LONG_NUM = /\d(?:\.?\d){15}|\d[eE][+-]?\d{3}/;
/** JSON.parse。数の字面が JavaScript の数と食い違うものは JsonNum にする。字面を取れないブラウザーでは JSON.parse のまま */
export function parseJsonExact(text: string): unknown {
  if (!LONG_NUM.test(text)) return JSON.parse(text);
  const reviver = (_k: string, v: unknown, ctx?: { source?: string }) =>
    typeof v === 'number' && ctx && typeof ctx.source === 'string' && String(v) !== ctx.source ? new JsonNum(ctx.source) : v;
  return (JSON.parse as (t: string, r: (k: string, v: unknown, c?: { source?: string }) => unknown) => unknown)(text, reviver);
}
// 【追加 0.785】YAML の 10 進の整数で JavaScript の数で表せない (安全な整数の範囲の外の) ものは、字面のまま (JsonNum) にする。0.762 までは
// 9007199254740993 を 9007199254740992 と出した (0.701 のレビューの YAML の大きい整数)。ほかは js-yaml の Core Schema の整数のまま
const YAML_SCHEMA = CORE_SCHEMA.withTags({
  ...intCoreTag,
  resolve: (src: string, explicit: boolean, tag: string) => {
    const v = intCoreTag.resolve(src, explicit, tag);
    return typeof v === 'number' && !Number.isSafeInteger(v) && /^[-+]?\d+$/.test(src.trim()) ? new JsonNum(src.trim().replace(/^\+/, '')) as unknown as number : v;
  }
});
void NOT_RESOLVED;
// 【追加 0.785】JSON の同じ名前のキー (JSON.parse は後の値だけを残す) を数える。最初のものの道筋も返す (0.701 のレビューの JSON の重複キー)
export function jsonDupKeys(src: string): { n: number; first: string } | null {
  const stack: { keys: Set<string> | null; path: string; key: string | null; idx: number }[] = [];
  let n = 0, first = '';
  let i = 0, expectKey = false;
  const L = src.length;
  while (i < L) {
    const c = src.charCodeAt(i);
    if (c === 34) {   // "
      let j = i + 1;
      while (j < L && src.charCodeAt(j) !== 34) j += src.charCodeAt(j) === 92 ? 2 : 1;
      const top = stack[stack.length - 1];
      if (top?.keys && expectKey) {
        let k: string;
        try { k = JSON.parse(src.slice(i, j + 1)); } catch (e) { k = src.slice(i + 1, j); }
        if (top.keys.has(k)) { n++; if (!first) first = (top.path ? top.path + '.' : '') + k; }
        else top.keys.add(k);
        top.key = k;
        expectKey = false;
      }
      i = j + 1; continue;
    }
    if (c === 123 || c === 91) {   // { [
      const top = stack[stack.length - 1];
      const path = top ? (top.keys ? (top.path ? top.path + '.' : '') + (top.key ?? '') : top.path + '[' + top.idx + ']') : '';
      stack.push({ keys: c === 123 ? new Set() : null, path, key: null, idx: 0 });
      expectKey = c === 123;
    } else if (c === 125 || c === 93) { stack.pop(); expectKey = false; }
    else if (c === 44) { const top = stack[stack.length - 1]; if (top) { if (top.keys) expectKey = true; else top.idx++; } }
    i++;
  }
  return n ? { n, first } : null;
}
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !(v instanceof Node) && !(v instanceof JsonNum);
const IDENT = /^[A-Za-z_$À-￿][\w$À-￿-]*$/;
const NON_BLANK = /\S/;   // 【追加 0.2181】空白でない文字がある (trim して空でない、と同じ)

// ---- XML の節の扱い ----
export const Xml = {
  // 空白だけの文字は出さない
  // 【変更 0.2181】子は兄弟でたどり、空白だけかは /\S/ で見る (0.2161 までは childNodes を配列に写し、文字ごとに trim した文字を作っていた。
  //   PC の実物の測りで、LandXML 1 件の属性の欄 (概要) に 0.13 秒)。/\S/ の空白と trim が外す空白は同じ文字 (ECMAScript の WhiteSpace と LineTerminator)
  kids(n: Node) {
    const out: Node[] = [];
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && !NON_BLANK.test(c.nodeValue || '')) continue;
      out.push(c);
    }
    return out;
  },
  // 【追加 0.694】xml:space="preserve" の中か (自分か祖先)。その葉の値は前後の空白も値として写す (0.653 のレビューの X33)
  preserve(n: Node): boolean {
    for (let e: Node | null = n; e && e.nodeType === 1; e = e.parentNode) {
      const v = (e as Element).getAttribute('xml:space');
      if (v) return v === 'preserve';
    }
    return false;
  },
  // 子が文字 (CDATA を含む) 1 つだけの要素は「名前 : 値」の 1 行にまとめる
  // 【変更 0.2181】空白でない子を 2 つ見つけたら、そこでやめる (枝かどうかを見るたびに子を全部並べていた。答えは同じ)
  leafText(n: Node) {
    if (n.nodeType !== 1) return null;
    let one: Node | null = null;
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && !NON_BLANK.test(c.nodeValue || '')) continue;
      if (one) return null;
      one = c;
    }
    if (!one) return '';
    if (one.nodeType === 3 || one.nodeType === 4) return (one.nodeValue || '').trim();
    return null;
  },
  // ブラウザが読み取りの誤りを入れた parsererror から、行・桁と理由を取り出す
  // 【変更 0.694】ブラウザーが入れる parsererror だけを読み取りの誤りとする (名前空間で見分ける)。0.680 までは名前が parsererror の要素なら
  // 正しい XML の中のデータの要素でも誤りとしていた (0.653 のレビューの X44)。ブラウザーの名前空間は、わざと壊した XML を読んで調べる
  // 【変更 0.1931】見分けと文は common/xml-error に (36 回目のレビュー R1・RF1)。0.1911 までは理由の後ろに Chromium の
  // 「Below is a rendering of the page up to the first error.」が付いていた (textContent に改行が無いため)
  errorOf(doc: Document) {
    const pe = xmlParserError(doc);
    return pe ? xmlErrorText(pe) : null;
  }
};

export const DataRead = {
  // 拡張子が木で見られる形式か
  // 【修正 0.948】拡張子は表そのものの名前だけを見る (x.constructor・x.toString を木の形式と見ない)
  formatOf(ext: string): DataFormat | null { return Object.hasOwn(EXT_FMT, ext) ? EXT_FMT[ext] : null; },
  formatName(ext: string) { const f = DataRead.formatOf(ext); return f ? FMT_NAME[f] : ''; },
  // ---- 読み取り (読み取れなければ投げる) ----
  parse(text: string, fmt: DataFormat): Parsed {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (fmt === 'xml') {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const err = Xml.errorOf(doc);
      if (err) throw new FormatError(err);
      return { fmt, xml: true, landxml: LandXml.summary(doc),
        top: Xml.kids(doc).map(n => DataRead.xmlEnt(n, '', 0, n.nodeType === 1 ? n.nodeName : null)) };
    }
    let root: DataNode;
    let dup: { n: number; first: string } | null = null;
    if (fmt === 'json') {
      let v: unknown;
      try { v = parseJsonExact(text); } catch (e) { throw new FormatError(DataRead.jsonError(text, e as Error), { cause: e }); }   // 【変更 0.649】D04
      root = { k: null, v, p: '', d: -1, tree: true };
      dup = jsonDupKeys(text);   // 【追加 0.785】
    } else if (fmt === 'ndjson') {
      const rows: DataNode[] = [];
      const lines = text.split(/\r\n|\n|\r/);
      let good = 0;
      lines.forEach((l, i) => {
        if (!l.trim()) return;
        const e: DataNode = { k: (i + 1) + ' 行', v: null, p: (i + 1) + ' 行', d: 0, tree: true };
        try { e.v = parseJsonExact(l); good++; } catch (err) {   // 【変更 0.649】D04
          e.bad = (err as Error).message; e.v = l; }
        rows.push(e);
      });
      if (rows.length && !good) throw new FormatError('どの行も JSON として読み取れません');
      return { fmt, xml: false, top: rows };
    } else {
      let docs: unknown[];
      try { docs = loadAll(text, { schema: YAML_SCHEMA }); } catch (e: any) {
        const m = e && e.mark;
        throw new FormatError(m ? (m.line + 1) + ' 行 ' + (m.column + 1) + ' 桁: ' + (e.reason || e.message) : String(e && e.message || e));
      }
      if (docs.length === 1) root = { k: null, v: docs[0], p: '', d: -1 };
      else return { fmt, xml: false, top: docs.map((v, i) => ({ k: '文書 ' + (i + 1), v, p: '文書 ' + (i + 1), d: 0 })) };
    }
    // 上の段が入れ物なら、その中身を上の段として並べる
    if (isObj(root.v) && Object.keys(root.v).length) return { fmt, xml: false, top: DataRead.kids(root), dup };
    return { fmt, xml: false, top: [{ k: null, v: root.v, p: '', d: 0, tree: root.tree }], dup };
  },
  // JSON の誤りの場所 (行・桁) を探す。JSON.parse の知らせには場所が無いことがあるため、自前で頭から辿る
  jsonError(text: string, e: Error) {
    let i = 0;
    const ws = () => { while (i < text.length && ' \t\r\n'.indexOf(text[i]) >= 0) i++; };
    const fail = (): never => { throw i; };
    const value = (): void => {
      ws();
      const c = text[i];
      if (c === '{' || c === '[') {
        const close = c === '{' ? '}' : ']';
        i++; ws();
        if (text[i] === close) { i++; return; }
        for (;;) {
          if (c === '{') { ws(); if (text[i] !== '"') fail(); value(); ws(); if (text[i] !== ':') fail(); i++; }
          value(); ws();
          if (text[i] === ',') { i++; ws(); if (text[i] === close) fail(); continue; }
          if (text[i] === close) { i++; return; }
          fail();
        }
      }
      if (c === '"') {
        for (i++; i < text.length && text[i] !== '"'; i++) { if (text[i] === '\\') i++; else if (text[i] < ' ') fail(); }
        if (i >= text.length) fail();
        i++;
        return;
      }
      const m = /^(true|false|null|-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?)/.exec(text.slice(i, i + 400));
      if (!m) fail();
      else i += m[0].length;
    };
    try { value(); ws(); if (i < text.length) fail(); } catch (at) {
      if (typeof at !== 'number') return e.message;
      const before = text.slice(0, at);
      const line = before.split('\n').length, col = at - before.lastIndexOf('\n');
      const ch = at < text.length ? '「' + text[at] + '」' : 'ファイルの終わり';
      return line + ' 行 ' + col + ' 桁: ' + ch + ' を読めません';
    }
    return e.message;
  },
  xmlEnt(n: Node, base: string, d: number, name: string | null): DataNode {
    return { k: null, v: n, p: name ? (base ? base + '/' : '') + name : base, d };
  },
  // ---- 子 ----
  // 【追加 0.407】子は親を覚える。子の値が祖先のどれかと同じ (YAML の別名の循環) なら印を付け、枝にしない。
  //   0.406 までは a: &a { next: *a } を a.next.next… と際限なく開き、検索・属性の欄の集計が上限まで辿っていた。
  //   別の枝から同じ値を指すだけ (循環でない共有) は、今までどおりどちらでも開ける。
  kids(e: DataNode): DataNode[] {
    if (e.kc) return e.kc;
    let out: DataNode[] = [];
    const v = e.v;
    const link = (c: DataNode) => {
      c.up = e;
      // 【修正 0.900】JSON・NDJSON の値は循環を作れないので、祖先を辿る見張りを飛ばす。0.887 までは子を 1 つ作るたびに根まで辿り、
      // 深さ 10 万の入れ子の JSON (200 KB) で 1 分半固まった (0.877 のレビュー R9)。YAML は今までどおり見張る
      if (e.tree) { c.tree = true; return c; }
      const x = c.v;
      if (x !== null && typeof x === 'object' && !(x instanceof Node)) {
        for (let a: DataNode | undefined = e; a; a = a.up) if (a.v === x) { c.loop = a; break; }
      }
      return c;
    };
    if (v instanceof Node) {
      if (Xml.leafText(v) === null) {
        const ks = Xml.kids(v);
        // 同じ名前の兄弟が 2 つ以上あれば、道筋に [番号] を付ける
        const cnt = new Map<string, number>(), seen = new Map<string, number>();
        for (const c of ks) if (c.nodeType === 1) cnt.set(c.nodeName, (cnt.get(c.nodeName) || 0) + 1);
        out = ks.map(c => {
          let nm: string | null = null;
          if (c.nodeType === 1) {
            const i = (seen.get(c.nodeName) || 0) + 1;
            seen.set(c.nodeName, i);
            nm = c.nodeName + ((cnt.get(c.nodeName) || 0) > 1 ? '[' + i + ']' : '');
          } else {
            // 【追加 0.785】文字・注釈・処理命令にも、種類と同じ種類の中の番号の道筋を付ける (XPath の text()[1]・comment()[1] の形)。
            // 0.762 までは親と同じ道筋になり、別の行と区別できなかった (0.701 のレビューの XML の混在内容の道筋)
            const kind = c.nodeType === 8 ? 'comment()' : c.nodeType === 7 ? 'processing-instruction()' : 'text()';
            const i = (seen.get(kind) || 0) + 1;
            seen.set(kind, i);
            nm = kind + '[' + i + ']';
          }
          return link(DataRead.xmlEnt(c, e.p, e.d + 1, nm));
        });
      }
    } else if (Array.isArray(v)) {
      const mk = (i: number) => link({ k: String(i), idx: true, v: v[i], p: e.p + '[' + i + ']', d: e.d + 1 });
      // 【変更 0.785】1,000 件を超える配列は、読まれた番号の子だけを作る (表示は 1,000 件ずつ)。0.762 までは開いたときに全部の子を作り、
      // 50 万件の配列で 90 MB ほどを使った (0.701 のレビューのデータツリーの配列のメモリー)
      if (v.length > 1000) {
        const arr: DataNode[] = new Array(v.length);
        out = new Proxy(arr, {
          get(t, prop, r) {
            if (typeof prop === 'string' && /^\d+$/.test(prop)) { const i = +prop; if (i < t.length && t[i] === undefined) t[i] = mk(i); return t[i]; }
            return Reflect.get(t, prop, r);
          },
          has(t, prop) { return typeof prop === 'string' && /^\d+$/.test(prop) ? +prop < t.length : Reflect.has(t, prop); },
        });
      } else out = v.map((_x, i) => mk(i));
    } else if (isObj(v)) {
      out = Object.keys(v).map(k => link({ k, v: v[k], d: e.d + 1,
        p: IDENT.test(k) ? (e.p ? e.p + '.' : '') + k : e.p + '[' + JSON.stringify(k) + ']' }));
    }
    e.kc = out;
    return out;
  },
  // 【追加 0.407】子の数 (子の行を作らずに数える)
  kidCount(e: DataNode) {
    const v = e.v;
    if (v instanceof Node) return Xml.leafText(v) === null ? Xml.kids(v).length : 0;
    if (Array.isArray(v)) return v.length;
    return isObj(v) ? Object.keys(v).length : 0;
  },
  // 【追加 0.407】行の並び (上の段から e まで)。見えない根 (d < 0) は含めない
  chainOf(e: DataNode) {
    const out: DataNode[] = [];
    for (let a: DataNode | undefined = e; a && a.d >= 0; a = a.up) out.push(a);
    return out.reverse();
  },
  isBranch(e: DataNode) {
    const v = e.v;
    if (e.bad || e.loop) return false;
    if (v instanceof Node) return (v.nodeType === 1 || v.nodeType === 9) && Xml.leafText(v) === null;
    if (Array.isArray(v)) return v.length > 0;
    return isObj(v) && Object.keys(v).length > 0;
  },
  summary(e: DataNode) {
    const v = e.v;
    if (v instanceof Node) {
      const n = (v as Element).childElementCount || 0;
      return n ? '… ' + n.toLocaleString('ja-JP') + ' 要素' : '…';
    }
    if (Array.isArray(v)) return '[ ' + v.length.toLocaleString('ja-JP') + ' 件 ]';
    // 閉じた入れ物には、最初の幾つかの「名前: 値」を添える (どの行か見分けやすいように)
    const o = v as Record<string, unknown>, ks = Object.keys(o);
    const pre: string[] = [];
    let len = 0;
    for (const k of ks) {
      const x = o[k];
      if (x !== null && typeof x === 'object' && !(x instanceof JsonNum)) continue;   // 【変更 0.649】字面の数は値として添える
      const t = k + ': ' + (typeof x === 'string' ? x : String(x));
      if (len + t.length > 60) break;
      pre.push(t); len += t.length;
      if (pre.length >= 3) break;
    }
    return '{ ' + ks.length.toLocaleString('ja-JP') + ' 項目 }' + (pre.length ? '  ' + pre.join(', ') : '');
  },
  // ---- 文字の表示 (JSON は字下げして整える) ----
  // 【変更 0.604】字面を保ったまま字下げする。JSON.stringify(JSON.parse()) では、安全な整数を超える数 (9007199254740993 など) の
  // 下の桁が変わって見えていた (第 3 回の別レビューの R8)。正しい JSON かは JSON.parse で確かめ、並べ直しは文字を写すだけにする
  pretty(text: string, fmt: DataFormat) {
    if (fmt !== 'json') return null;
    const src = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
    try { JSON.parse(src); } catch (e) { return null; }
    return DataRead.reindentJson(src);
  },
  /** 正しい JSON (JSON.parse を通ったもの) を 2 字下げにする。文字列・数・true などの字面は変えない。空の {} [] はそのまま */
  reindentJson(src: string): string | null {
    const out: string[] = [];
    let depth = 0, i = 0, size = 0;
    // 【追加 0.769】字下げで増える量に上限を置く (元の大きさの JSON_PRETTY_GROWTH 倍まで)。超えたら字下げをやめて null (元の文字のまま出す)。
    // 0.766 までは深い入れ子で、数 KB の JSON が数 MB 以上になった (0.680 のレビューの JSON 自動字下げ)
    const budget = src.length * JSON_PRETTY_GROWTH + JSON_PRETTY_EXTRA_BYTES;
    const nl = () => { size += 1 + depth * 2; return '\n' + '  '.repeat(depth); };
    const ws = (c: number) => c === 0x20 || c === 9 || c === 10 || c === 13;
    const nextNonWs = (k: number) => { while (k < src.length && ws(src.charCodeAt(k))) k++; return k; };
    while (i < src.length) {
      const c = src[i];
      if (ws(src.charCodeAt(i))) { i++; continue; }
      if (c === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
        out.push(src.slice(i, j + 1));
        i = j + 1;
      } else if (c === '{' || c === '[') {
        const k = nextNonWs(i + 1);
        if (src[k] === (c === '{' ? '}' : ']')) { out.push(c + src[k]); i = k + 1; continue; }
        depth++;
        out.push(c + nl());
        i++;
        if (size > budget) return null;
      } else if (c === '}' || c === ']') {
        depth--;
        out.push(nl() + c);
        i++;
      } else if (c === ',') { out.push(',' + nl()); i++; if (size > budget) return null; }
      else if (c === ':') { out.push(': '); i++; }
      else {
        let j = i;
        while (j < src.length && !ws(src.charCodeAt(j)) && !',:]}'.includes(src[j])) j++;
        out.push(src.slice(i, j));
        i = j;
      }
    }
    return out.join('');
  },
};
