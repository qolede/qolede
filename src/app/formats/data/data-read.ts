// 【変更 0.559】24-data-tree.ts から分けた: 木の型と読み取り (中身は同じ)。画面を作らない。
import { YamlError, yamlLoadAll } from './yaml-kernels';   // 【変更 0.9931】YAML は rust/kernels の yaml.rs (0.9925 までは js-yaml)
import { FormatError } from '../../../common/errors';   // 【追加 0.846】
import { xmlErrorText, xmlParserError } from '../../../common/text/xml-error';   // 【追加 0.1931】
import { JSON_PRETTY_EXTRA_BYTES, JSON_PRETTY_GROWTH } from '../../../common/limits';   // 【追加 0.769】
import { kernelsTextExact, openKernels, takeF64, takeResult, utf16Bytes, withKernels, type KernelsExports } from '../../../common/wasm/kernels';   // 【追加 0.11946】
import { LandXml } from '../landxml/landxml-summary';

/* 木の 1 つの行 (JSON・YAML の値か、XML の節) */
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
export type DataFormat = 'json' | 'yaml' | 'xml' | 'ndjson';   // 木で見せるデータの形式
export interface Parsed { fmt: DataFormat; top: DataNode[]; xml: boolean; landxml?: [string, string][] | null;   // データを読んだ結果 (top は一番上の節)
  /* 【追加 0.785】JSON の同じ名前のキーの数と、最初のものの道筋 */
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
  toString() { return this.raw; }   // 書かれたままの数の字
  toJSON() {   // JSON に書かれたままの数で書き出す (できない環境では数に直す)
    const rawJSON = (JSON as unknown as { rawJSON?: (s: string) => unknown }).rawJSON;   // JSON.rawJSON (無いブラウザーでは undefined)
    return typeof rawJSON === 'function' ? rawJSON(this.raw) : Number(this.raw);
  }
}
// 【変更 0.11946】文字をなめる所 (桁が変わりうる数があるか・字面どおりに戻らない数の場所・同じ名前のキー・誤りの場所・字下げ) は rust/kernels の
//   json_check.rs。0.11945 までの TypeScript (LONG_NUM・jsonNumsRoundTrip・jsonFixNums・jsonDupKeys) は tests/unit/ref/small-11946/data-read.ts、
//   同じ結果かは wasm-kernels-11946 が比べる。値を作るのは今までどおりブラウザーの JSON.parse
const KERNEL_TEXT = 4 << 20;   // これより長い文字は、使い回しでない部品 (openKernels) に置く
const encoder = new TextEncoder();
/* 文字を UTF-8 で部品に置いて f を呼ぶ */
function withText<T>(s: string, f: (k: KernelsExports, p: number, n: number) => T): T {
  if (s.length < KERNEL_TEXT) return withKernels((k, put) => { const d = put(encoder.encode(s)); return f(k, d.ptr, d.len); });
  const k = openKernels(), max = s.length * 3;   // 大きな文字は写しを作らず部品のメモリーに直に書く。部品は使い終わったら捨てる
  let b: Uint8Array | null = max > 256 << 20 ? encoder.encode(s) : null;
  const cap = b ? b.length : max, p = k.alloc8(cap) >>> 0, dst = new Uint8Array(k.memory.buffer, p, cap);
  let n = cap;
  if (b) { dst.set(b); b = null; } else n = encoder.encodeInto(s, dst).written;
  return f(k, p, n);
}
/* JSON の文字を 1 回なめた結果 */
export interface JsonScan {
  dup: { n: number; first: string } | null;   // 同じ名前のキーの数と、最初のものの道筋 (JSON.parse は後の値だけを残す)
  long: boolean;                              // 下の桁が変わりうる数がある (数字が 16 個以上並ぶ・指数が 3 桁以上)
  bad: boolean;                               // JavaScript の数にして書き戻すと字面と違う数がある (long のときだけ調べる)
  top: boolean;                               // その数が入れ物の外 (一番上の値) にある
  recs: Float64Array; text: (p: number, n: number) => string;   // 字面どおりに戻らない数の場所 (同じ名前のキーがあれば空)
}
// JSON の文字を部品で調べる (同じキー・長い数・形の誤り・一番上の形と、数の置き換えに要る記録)
export function jsonScan(text: string): JsonScan {
  return withText(text, (k, p, n) => {
    const r = k.json_scan(p, n);
    const t = kernelsTextExact(k), o = takeF64(k);
    k.text_free();
    return { dup: o[0] ? { n: o[0], first: t(o[1], o[2]) } : null, long: !!(r & 1), bad: !!(r & 2), top: !!(r & 4), recs: o.subarray(3), text: t };
  });
}
/* 【追加 0.9571】JSON.parse の reviver が字面 (ctx.source) を渡すか (渡さないブラウザーでは JsonNum を作らない。今までどおり) */
const JSON_SOURCE = (() => {
  try { let ok = false; (JSON.parse as (t: string, r: (k: string, v: unknown, c?: { source?: string }) => unknown) => unknown)('1.0', (_k, v, c) => { if (c?.source === '1.0') ok = true; return v; }); return ok; } catch { return false; }
})();
/*
 * 【追加 0.9571】JSON.parse した値 root の中の、字面どおりに戻らない数を、文書の順にたどって JsonNum に置き換える (場所は jsonScan が見つけたもの)。
 * 同じ名前のキーが無い文書なら、文書の中の値の順と root の中の値は 1 対 1 (配列は番号、オブジェクトはキー)。
 * 一番上が数のとき・引いた値が字面の数と合わないとき (同じ名前のキーがあったなど) は false (呼んだ側が reviver で読み直す)
 */
export function jsonFixNums(sc: JsonScan, root: unknown): boolean {
  if (root === null || typeof root !== 'object' || sc.top || sc.dup) return false;
  type Box = Record<string, unknown> | unknown[];   // 入れ物になる値 (物か配列)
  const boxes: (Box | undefined)[] = [undefined, root as Box];   // 部品の付けた入れ物の番号 → 値
  const at = (b: Box | undefined, r: Float64Array, i: number): { b: Box; k: string | number; v: unknown } | null => {   // 記録 i の指す値と、その入れ物・名前 (無ければ null)
    if (!b) return null;
    const k = r[i + 2] < 0 ? r[i + 3] : sc.text(r[i + 2], r[i + 3]);
    return Array.isArray(b) !== (typeof k === 'number') || !Object.hasOwn(b, k) ? null : { b, k, v: (b as Record<string, unknown>)[k] };
  };
  const r = sc.recs;
  for (let i = 0; i < r.length; i += 6) {
    const h = at(boxes[r[i + 1]], r, i);
    if (!h) return false;
    if (r[i] === 0) {   // 入れ物
      if (h.v === null || typeof h.v !== 'object' || Array.isArray(h.v) === !!r[i + 5]) return false;
      boxes[r[i + 4]] = h.v as Box;
    } else {
      const t = sc.text(r[i + 4], r[i + 5]);
      if (typeof h.v !== 'number' || !Object.is(h.v, Number(t))) return false;
      Object.defineProperty(h.b, h.k, { value: new JsonNum(t), writable: true, enumerable: true, configurable: true });   // __proto__ という名前も自分のキーのまま
    }
  }
  return true;
}
/* JSON.parse。数の字面が JavaScript の数と食い違うものは JsonNum にする。字面を取れないブラウザーでは JSON.parse のまま */
// 【変更 0.5821】長い数があっても、どれも字面どおりに戻るなら JSON.parse だけにする (jsonNumsRoundTrip)。0.5661 までは長い数が 1 つでもあると
//   すべての値に reviver を通したので、JavaScript や Python が書いた座標 (17 桁) だけの 36 MB の GeoJSON で 1.8 秒 (今は 0.7 秒)。結果は同じ
// 【変更 0.9571】noDup (同じ名前のキーが文書のどこにも無いと分かっている) なら、JSON.parse の後に、字面どおりに戻らない数だけを文書の順に
//   たどって JsonNum に置き換える (jsonFixNums)。0.9561 までは reviver ですべての値を通し、Python が書いた 18 MB の JSON で JSON.parse の
//   7 倍 (0.9 秒) かかった。結果は reviver と同じ。同じ名前のキーがある文書・一番上が数の文書・字面を取れないブラウザーは今までどおり
// 【変更 0.11946】scan: 先に調べた結果 (jsonScan。無ければここで調べる)。同じ名前のキーが無いかはその結果から分かる
export function parseJsonExact(text: string, scan?: JsonScan): unknown {
  const sc = scan ?? jsonScan(text);
  if (!sc.bad) return JSON.parse(text);
  if (!sc.dup && JSON_SOURCE) {
    const v = JSON.parse(text);
    if (jsonFixNums(sc, v)) return v;
  }
  const reviver = (_k: string, v: unknown, ctx?: { source?: string }) =>   // 数の元の書き方が変わるもの (桁の多い数など) を、元の文字のまま残す
    typeof v === 'number' && ctx && typeof ctx.source === 'string' && String(v) !== ctx.source ? new JsonNum(ctx.source) : v;
  return (JSON.parse as (t: string, r: (k: string, v: unknown, c?: { source?: string }) => unknown) => unknown)(text, reviver);
}
// 【追加 0.785】YAML の 10 進の整数で JavaScript の数で表せない (安全な整数の範囲の外の) ものは、字面のまま (JsonNum) にする。0.762 までは
// 9007199254740993 を 9007199254740992 と出した (0.701 のレビューの YAML の大きい整数)。
// 【変更 0.9931】決めるのは rust/kernels の yaml.rs (字面を返す)。0.9925 までは js-yaml の Core Schema の整数の読みを包んでいた
const yamlBig = (raw: string) => new JsonNum(raw);
// 【追加 0.12241】要素の属性を (名前, 値) の並びで返す。el.attributes を順に読むと、ブラウザーは属性ごとに Attr の物を作り、
// 作るたびに作った物を端から探すので、属性が数万個ある要素で数の 2 乗の時間がかかった (5 万個で約 12 秒、画面が固まる)。
// 名前の並び (getAttributeNames) から値を引くと約 1/5 になる。名前 (接頭辞つき) と値は el.attributes と同じ
export function attrPairs(el: Element): [string, string][] {
  const out: [string, string][] = [];
  for (const n of el.getAttributeNames()) out.push([n, el.getAttribute(n) ?? '']);
  return out;
}
// 中を開ける入れ物 (オブジェクト・配列) か。XML の要素 (Node) と、桁を保った数 (JsonNum) は値として扱う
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
      const sc = jsonScan(text);   // 【追加 0.785】【変更 0.9571】先に同じ名前のキーを数え、無ければ速い道で読む
      dup = sc.dup;
      try { v = parseJsonExact(text, sc); } catch (e) { throw new FormatError(DataRead.jsonError(text, e as Error), { cause: e }); }   // 【変更 0.649】D04
      root = { k: null, v, p: '', d: -1, tree: true };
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
      try { docs = yamlLoadAll(text, yamlBig); } catch (e) {
        // 【変更 0.9931】知らせは yaml.rs の文 (構文の誤りは saphyr-parser の英語の文、値の誤りは js-yaml と同じ英語の文)
        if (e instanceof YamlError) throw new FormatError((e.line + 1) + ' 行 ' + (e.column + 1) + ' 桁: ' + e.message, { cause: e });
        throw e;
      }
      if (docs.length === 1) root = { k: null, v: docs[0], p: '', d: -1 };
      else return { fmt, xml: false, top: docs.map((v, i) => ({ k: '文書 ' + (i + 1), v, p: '文書 ' + (i + 1), d: 0 })) };
    }
    // 上の段が入れ物なら、その中身を上の段として並べる
    if (isObj(root.v) && Object.keys(root.v).length) return { fmt, xml: false, top: DataRead.kids(root), dup };
    return { fmt, xml: false, top: [{ k: null, v: root.v, p: '', d: 0, tree: root.tree }], dup };
  },
  // JSON の誤りの場所 (行・桁) を探す。JSON.parse の知らせには場所が無いことがあるため、頭から辿る (【変更 0.11946】rust の json_check.rs の json_error)
  jsonError(text: string, e: Error) {
    const b = utf16Bytes(text), k = openKernels(), p = k.alloc8(b.length) >>> 0;
    new Uint8Array(k.memory.buffer, p, b.length).set(b);
    k.json_error(p, text.length);
    const [at, line, col] = takeF64(k);
    if (at === undefined) return e.message;
    return line + ' 行 ' + col + ' 桁: ' + (at < text.length ? '「' + text[at] + '」' : 'ファイルの終わり') + ' を読めません';
  },
  xmlEnt(n: Node, base: string, d: number, name: string | null): DataNode {   // XML の要素を木の 1 行にする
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
    const link = (c: DataNode) => {   // 子を親につなぐ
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
          get(t, prop, r) {   // 番号の所の行 (まだ無ければ作る)
            if (typeof prop === 'string' && /^\d+$/.test(prop)) { const i = +prop; if (i < t.length && t[i] === undefined) t[i] = mk(i); return t[i]; }
            return Reflect.get(t, prop, r);
          },
          has(t, prop) { return typeof prop === 'string' && /^\d+$/.test(prop) ? +prop < t.length : Reflect.has(t, prop); },   // 番号の所があるか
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
  isBranch(e: DataNode) {   // 開ける行か
    const v = e.v;
    if (e.bad || e.loop) return false;
    if (v instanceof Node) return (v.nodeType === 1 || v.nodeType === 9) && Xml.leafText(v) === null;
    if (Array.isArray(v)) return v.length > 0;
    return isObj(v) && Object.keys(v).length > 0;
  },
  // 閉じた枝の後ろに出す中身の数 (「… 3 要素」「… 5 件」)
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
    try { JSON.parse(src); } catch { return null; }
    return DataRead.reindentJson(src);
  },
  /* 正しい JSON (JSON.parse を通ったもの) を 2 字下げにする。文字列・数・true などの字面は変えない。空の {} [] はそのまま */
  reindentJson(src: string): string | null {
    // 【変更 0.11946】並べ直しは rust の json_check.rs の json_reindent
    return withText(src, (k, p, n) => k.json_reindent(p, n, src.length * JSON_PRETTY_GROWTH + JSON_PRETTY_EXTRA_BYTES) ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(takeResult(k)) : null);
  },
};
