// 【変更 0.559】24-data-tree.ts から分けた: 木の型と読み取り (中身は同じ)。画面を作らない。
import { YamlError, yamlLoadAll } from './yaml-kernels';   // 【変更 0.9931】YAML は rust/kernels の yaml.rs (0.9925 までは js-yaml)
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
  toString() { return this.raw; }   // 書かれたままの数の字
  toJSON() {   // JSON に書かれたままの数で書き出す (できない環境では数に直す)
    const rawJSON = (JSON as unknown as { rawJSON?: (s: string) => unknown }).rawJSON;   // JSON.rawJSON (無いブラウザーでは undefined)
    return typeof rawJSON === 'function' ? rawJSON(this.raw) : Number(this.raw);
  }
}
// 下の桁が変わりうる長さの数があるときだけ字面を取る (数字が 16 個以上並ぶもの。間の小数点 1 つは数えない。安全な整数の上限 9007199254740991 が 16 桁。
// ほかは今までどおり速い JSON.parse だけ)。字面を取る道 (reviver) は、20 MB の GeoJSON で JSON.parse の約 7 倍 (0.2 秒 → 1.4 秒) かかる。
// 【変更 0.785】3 桁の指数 (1e400・1e-400 など) も字面を取る。0.762 までは数字が 16 文字に満たないと調べず、1e400 を Infinity (書き出すと null)、
// 1e-400 を 0 にした (0.680 のレビューの JSON の短い指数の精度)
// 【変更 0.826】0.825 までは小数点も 1 文字に数えたので、15 桁の数 (139.123456789012 のような、倍精度でそのまま戻る座標) だけの GeoJSON でも遅い道に入った
const LONG_NUM = /\d(?:\.?\d){15}|\d[eE][+-]?\d{3}/;
// 【追加 0.5821】文字の外にある数がどれも、JavaScript の数に直して書き戻すと字面と同じになるか (なれば JsonNum は 1 つもできないので JSON.parse だけでよい)。
//   数字が 15 個以下で、指数も先頭の 0 も小数の終わりの 0 も無い数は必ず同じに戻る (15 桁までの 10 進は倍精度で区別でき、最短の書き方がそれ自身になる) ので、
//   そうでない数だけ Number と String で確かめる。1 つでも違えば false (その時点で止める)。JSON として正しくない文字でも構わない (後の JSON.parse が知らせる)
export function jsonNumsRoundTrip(s: string): boolean {
  const L = s.length;
  for (let i = 0; i < L; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) {   // " 文字の中は飛ばす
      i++;
      while (i < L) { const d = s.charCodeAt(i); if (d === 92) i += 2; else if (d === 34) break; else i++; }
      continue;
    }
    if (c === 45 || (c >= 48 && c <= 57)) {   // - 0〜9
      let j = c === 45 ? i + 1 : i, nd = 0, odd = s.charCodeAt(j) === 48, dot = false, last = 0;
      for (; j < L; j++) {
        const d = s.charCodeAt(j);
        if (d >= 48 && d <= 57) nd++;
        else if (d === 46) dot = true;
        else if (d === 101 || d === 69 || d === 43 || d === 45) odd = true;   // e E + -
        else break;
        last = d;
      }
      if (odd || nd > 15 || (dot && last === 48)) { const t = s.slice(i, j); if (String(Number(t)) !== t) return false; }
      i = j - 1;
    }
  }
  return true;
}
/** 【追加 0.9571】JSON.parse の reviver が字面 (ctx.source) を渡すか (渡さないブラウザーでは JsonNum を作らない。今までどおり) */
const JSON_SOURCE = (() => {
  try { let ok = false; (JSON.parse as (t: string, r: (k: string, v: unknown, c?: { source?: string }) => unknown) => unknown)('1.0', (_k, v, c) => { if (c?.source === '1.0') ok = true; return v; }); return ok; } catch { return false; }
})();
/**
 * 【追加 0.9571】JSON.parse した値 root の中の、字面どおりに戻らない数 (String(Number(字面)) が字面と違う) を、文書の順にたどって JsonNum に置き換える。
 * 同じ名前のキーが無い文書なら、文書の中の値の順と root の中の値は 1 対 1 (配列は番号、オブジェクトはキー)。入れ物は置き換えが要るときだけ上からたどって引く。
 * 一番上が数のとき・引いた値が字面の数と合わないとき (同じ名前のキーがあったなど) は false (呼んだ側が reviver で読み直す)
 */
export function jsonFixNums(s: string, root: unknown): boolean {
  if (root === null || typeof root !== 'object') return false;
  type Frame = { obj: boolean; c: Record<string, unknown> | unknown[] | undefined; up: Frame | null; pks: number; pke: number; pkesc: boolean; pidx: number; ks: number; ke: number; kesc: boolean; idx: number };
  const keyAt = (ks: number, ke: number, esc: boolean) => esc ? JSON.parse(s.slice(ks - 1, ke + 1)) as string : s.slice(ks, ke);   // キーの文字を取り出す (エスケープがあれば JSON として読む)
  const resolve = (f: Frame): Record<string, unknown> | unknown[] | undefined => {   // 途中の入れ物を、親から順に作る
    if (f.c !== undefined || !f.up) return f.c;
    const pc = resolve(f.up);
    if (!pc) return undefined;
    const v = f.up.obj ? (Object.hasOwn(pc, keyAt(f.pks, f.pke, f.pkesc)) ? (pc as Record<string, unknown>)[keyAt(f.pks, f.pke, f.pkesc)] : undefined) : (pc as unknown[])[f.pidx];
    f.c = v !== null && typeof v === 'object' && Array.isArray(v) === !f.obj ? v as Record<string, unknown> | unknown[] : undefined;
    return f.c;
  };
  let top: Frame | null = null, expectKey = false, depth = 0;
  const L = s.length;
  for (let i = 0; i < L; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) {   // "
      let j = i + 1, esc = false;
      while (j < L) { const d = s.charCodeAt(j); if (d === 92) { esc = true; j += 2; } else if (d === 34) break; else j++; }
      if (top && top.obj && expectKey) { top.ks = i + 1; top.ke = j; top.kesc = esc; expectKey = false; }
      i = j;
      continue;
    }
    if (c === 123 || c === 91) {   // { [
      const f: Frame = { obj: c === 123, c: undefined, up: top, pks: top ? top.ks : 0, pke: top ? top.ke : 0, pkesc: top ? top.kesc : false, pidx: top ? top.idx : 0, ks: 0, ke: 0, kesc: false, idx: 0 };
      if (!top) { if (depth) return false; f.c = root as Record<string, unknown> | unknown[]; if (Array.isArray(root) === f.obj) return false; }
      top = f; depth++; expectKey = f.obj;
      continue;
    }
    if (c === 125 || c === 93) { top = top ? top.up : null; expectKey = false; continue; }
    if (c === 44) { if (top) { if (top.obj) expectKey = true; else top.idx++; } continue; }
    if (c === 45 || (c >= 48 && c <= 57)) {   // - 0〜9 (jsonNumsRoundTrip と同じ見分け)
      let j = c === 45 ? i + 1 : i, nd = 0, odd = s.charCodeAt(j) === 48, dot = false, last = 0;
      for (; j < L; j++) {
        const d = s.charCodeAt(j);
        if (d >= 48 && d <= 57) nd++;
        else if (d === 46) dot = true;
        else if (d === 101 || d === 69 || d === 43 || d === 45) odd = true;
        else break;
        last = d;
      }
      if (odd || nd > 15 || (dot && last === 48)) {
        const t = s.slice(i, j), n = Number(t);
        if (String(n) !== t) {
          if (!top) return false;
          const box = resolve(top);
          if (!box) return false;
          if (top.obj) {
            const k = keyAt(top.ks, top.ke, top.kesc);
            const cur = Object.hasOwn(box, k) ? (box as Record<string, unknown>)[k] : undefined;
            if (typeof cur !== 'number' || !Object.is(cur, n)) return false;
            Object.defineProperty(box, k, { value: new JsonNum(t), writable: true, enumerable: true, configurable: true });   // __proto__ という名前も自分のキーのまま
          } else {
            const arr = box as unknown[];
            if (typeof arr[top.idx] !== 'number' || !Object.is(arr[top.idx], n)) return false;
            arr[top.idx] = new JsonNum(t);
          }
        }
      }
      i = j - 1;
    }
  }
  return true;
}
/** JSON.parse。数の字面が JavaScript の数と食い違うものは JsonNum にする。字面を取れないブラウザーでは JSON.parse のまま */
// 【変更 0.5821】長い数があっても、どれも字面どおりに戻るなら JSON.parse だけにする (jsonNumsRoundTrip)。0.5661 までは長い数が 1 つでもあると
//   すべての値に reviver を通したので、JavaScript や Python が書いた座標 (17 桁) だけの 36 MB の GeoJSON で 1.8 秒 (今は 0.7 秒)。結果は同じ
// 【変更 0.9571】noDup (同じ名前のキーが文書のどこにも無いと分かっている) なら、JSON.parse の後に、字面どおりに戻らない数だけを文書の順に
//   たどって JsonNum に置き換える (jsonFixNums)。0.9561 までは reviver ですべての値を通し、Python が書いた 18 MB の JSON で JSON.parse の
//   7 倍 (0.9 秒) かかった。結果は reviver と同じ。同じ名前のキーがある文書・一番上が数の文書・字面を取れないブラウザーは今までどおり
export function parseJsonExact(text: string, noDup = false): unknown {
  if (!LONG_NUM.test(text) || jsonNumsRoundTrip(text)) return JSON.parse(text);
  if (noDup && JSON_SOURCE) {
    const v = JSON.parse(text);
    if (jsonFixNums(text, v)) return v;
  }
  const reviver = (_k: string, v: unknown, ctx?: { source?: string }) =>   // 数の元の書き方が変わるもの (桁の多い数など) を、元の文字のまま残す
    typeof v === 'number' && ctx && typeof ctx.source === 'string' && String(v) !== ctx.source ? new JsonNum(ctx.source) : v;
  return (JSON.parse as (t: string, r: (k: string, v: unknown, c?: { source?: string }) => unknown) => unknown)(text, reviver);
}
// 【追加 0.785】YAML の 10 進の整数で JavaScript の数で表せない (安全な整数の範囲の外の) ものは、字面のまま (JsonNum) にする。0.762 までは
// 9007199254740993 を 9007199254740992 と出した (0.701 のレビューの YAML の大きい整数)。
// 【変更 0.9931】決めるのは rust/kernels の yaml.rs (字面を返す)。0.9925 までは js-yaml の Core Schema の整数の読みを包んでいた
const yamlBig = (raw: string) => new JsonNum(raw);
// 【追加 0.785】JSON の同じ名前のキー (JSON.parse は後の値だけを残す) を数える。最初のものの道筋も返す (0.701 のレビューの JSON の重複キー)
export function jsonDupKeys(src: string): { n: number; first: string } | null {
  // 【変更 0.5101】入れ物の道筋 (a.b[3].c) は、重なった名前が初めて見つかったときにだけ組み立てる (上の入れ物とその時の名前・番号を覚えておく)。
  //   名前は \ を含むときだけ JSON.parse で読む。0.5081 までは入れ物ごとに道筋の文字を作り、名前ごとに JSON.parse したので、
  //   19 MB の JSON (30 万の入れ物) で 0.19 秒かかった。結果は同じ (試験 review-5101)
  type Frame = { keys: string[] | Set<string> | null; key: string | null; idx: number; up: Frame | null; upKey: string | null; upIdx: number };
  // 【修正 0.5141】上へたどるのは繰り返しで (0.5101 は自分を呼び直したので、10 万段の入れ子の奥で名前が重なると積みが溢れた)
  const pathOf = (f: Frame): string => {
    const chain: Frame[] = [];
    for (let g: Frame | null = f; g?.up; g = g.up) chain.push(g);
    let pp = '';
    for (let k = chain.length - 1; k >= 0; k--) { const g = chain[k], up = g.up as Frame; pp = up.keys ? (pp ? pp + '.' : '') + (g.upKey ?? '') : pp + '[' + g.upIdx + ']'; }
    return pp;
  };
  const stack: Frame[] = [];
  let n = 0, first = '';
  let i = 0, expectKey = false;
  const L = src.length;
  while (i < L) {
    const c = src.charCodeAt(i);
    if (c === 34) {   // "
      let j = i + 1, esc = false;
      while (j < L && src.charCodeAt(j) !== 34) { if (src.charCodeAt(j) === 92) { esc = true; j += 2; } else j++; }
      const top = stack[stack.length - 1];
      if (top?.keys && expectKey) {
        let k: string;
        if (!esc) k = src.slice(i + 1, j);
        else try { k = JSON.parse(src.slice(i, j + 1)); } catch { k = src.slice(i + 1, j); }
        // 【変更 0.9581】キーが 8 個までは並びで探し、それを超えたら Set にする (小さなオブジェクトごとに Set を作らない)
        const ks = top.keys;
        let seen: boolean;
        // 【変更 0.9581】キーが 8 個までの入れ物は名前を配列で覚え、9 個目で Set に替える (多くの入れ物はキーが数個で、Set を作る手間が大きかった。
        //   18 MB の JSON で 112〜136 → 89〜108 ms。結果は同じ、試験 review-9581)
        if (Array.isArray(ks)) { seen = ks.includes(k); if (!seen) { if (ks.length < 8) ks.push(k); else top.keys = new Set([...ks, k]); } }
        else { seen = ks.has(k); if (!seen) ks.add(k); }
        if (seen) { n++; if (!first) { const tp = pathOf(top); first = (tp ? tp + '.' : '') + k; } }
        top.key = k;
        expectKey = false;
      }
      i = j + 1; continue;
    }
    if (c === 123 || c === 91) {   // { [
      const top = stack[stack.length - 1] ?? null;
      stack.push({ keys: c === 123 ? [] : null, key: null, idx: 0, up: top, upKey: top ? top.key : null, upIdx: top ? top.idx : 0 });
      expectKey = c === 123;
    } else if (c === 125 || c === 93) { stack.pop(); expectKey = false; }
    else if (c === 44) { const top = stack[stack.length - 1]; if (top) { if (top.keys) expectKey = true; else top.idx++; } }
    i++;
  }
  return n ? { n, first } : null;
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
      dup = jsonDupKeys(text);   // 【追加 0.785】【変更 0.9571】先に数え、無ければ速い道で読む (parseJsonExact の noDup)
      try { v = parseJsonExact(text, !dup); } catch (e) { throw new FormatError(DataRead.jsonError(text, e as Error), { cause: e }); }   // 【変更 0.649】D04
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
  // JSON の誤りの場所 (行・桁) を探す。JSON.parse の知らせには場所が無いことがあるため、自前で頭から辿る
  jsonError(text: string, e: Error) {
    let i = 0;
    // ws は空白を飛ばす。fail は今の位置 i を投げて誤りの場所を知らせる。value は値 1 つを読んで飛ばす
    const ws = () => { while (i < text.length && ' \t\r\n'.includes(text[i])) i++; };
    const fail = (): never => { throw i; };   // 今の位置を投げて、誤りの場所を知らせる
    const value = (): void => {   // 値 1 つを読み進める (合わなければ fail)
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
        // 【修正 0.5141】\ の後ろの字も確かめる (" \ / b f n r t と u + 16 進 4 桁だけ)。0.5121 までは何でも通したので、\q・\u42 などの
        //   崩れでは場所を見つけられず、JSON.parse の英語の知らせ (Bad escaped character in JSON at position 630) がそのまま出た
        for (i++; i < text.length && text[i] !== '"'; i++) {
          if (text[i] === '\\') {
            i++;
            const n = text[i];
            if (n === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) fail(); i += 4; }
            else if (n === undefined || !'"\\/bfnrt'.includes(n)) fail();
          } else if (text[i] < ' ') fail();
        }
        if (i >= text.length) fail();
        i++;
        return;
      }
      const m = /^(true|false|null|-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?)/.exec(text.slice(i, i + 400));
      if (!m) fail();
      else i += m[0].length;
    };
    // 【修正 0.5141】辿る途中で積みが溢れた (何万段もの入れ子) ときは、JSON.parse の知らせの位置 (position N) から行と桁を出す。
    //   0.5121 までは英語の知らせのまま出た
    const posOf = (): number | null => { const m = /position (\d+)/.exec(e.message); return m ? Math.min(text.length, Number(m[1])) : null; };
    try { value(); ws(); if (i < text.length) fail(); } catch (at0) {
      const at = typeof at0 === 'number' ? at0 : posOf();
      if (at === null) return e.message;
      const before = text.slice(0, at);
      const line = before.split('\n').length, col = at - before.lastIndexOf('\n');
      const ch = at < text.length ? '「' + text[at] + '」' : 'ファイルの終わり';
      return line + ' 行 ' + col + ' 桁: ' + ch + ' を読めません';
    }
    return e.message;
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
  /** 正しい JSON (JSON.parse を通ったもの) を 2 字下げにする。文字列・数・true などの字面は変えない。空の {} [] はそのまま */
  reindentJson(src: string): string | null {
    // 【変更 0.5101】字を 1 つずつ写さず、区切り (改行・字下げ・「: 」) を入れる所までの字をまとめて写す (src.slice)。
    //   0.5081 までは 1 字ごとに src[i] (1 字の文字列) を作り、名前・値・記号を 1 つずつ並べに積んだので、1 行の 100 MB の GeoJSON で
    //   字下げだけに Chrome で 2.2 秒 (片付け (GC) を合わせ 8 秒近く) 止まった。字下げの文字は深さごとに 1 度だけ作る。結果は同じ (試験 review-5101)
    const n = src.length;
    const budget = n * JSON_PRETTY_GROWTH + JSON_PRETTY_EXTRA_BYTES;
    const pads: string[] = ['\n'];
    // pad は深さ d の改行と字下げ (深さごとに 1 度だけ作る)。isWs は JSON の空白 (空白・タブ・LF・CR) か
    const pad = (d: number) => { while (pads.length <= d) pads.push('\n' + '  '.repeat(pads.length)); return pads[d]; };
    const isWs = (c: number) => c === 0x20 || c === 9 || c === 10 || c === 13;
    // 【変更 0.5121】並べた片は 8,192 個ごとにつないで 1 つの文字にする (最後に何百万個の片を 1 度に join しない)。100 MB で 1.4 → 0.8 秒ほど
    const out: string[] = [];
    let parts: string[] = [];
    let depth = 0, i = 0, size = 0, run = 0;   // run: まだ写していない字の始まり
    // put は片を並べに積む (8,192 個たまったら 1 つにつなぐ)。flush はまだ写していない字 (run から to の前まで) を写す
    const put = (t: string) => { parts.push(t); if (parts.length >= 8192) { out.push(parts.join('')); parts = []; } };
    const flush = (to: number) => { if (to > run) put(src.slice(run, to)); };   // まだ出していない部分を to まで出す
    while (i < n) {
      const c = src.charCodeAt(i);
      if (c === 0x22) {   // " 文字列は閉じの " まで飛ばす (前の \ の数が偶数の " が閉じ)
        let j = i + 1;
        for (;;) {
          const q = src.indexOf('"', j);
          if (q < 0) { j = n; break; }
          let b = q - 1, bs = 0;
          while (src.charCodeAt(b) === 0x5c) { b--; bs++; }
          if (bs % 2 === 0) { j = q; break; }
          j = q + 1;
        }
        i = j + 1;
      } else if (isWs(c)) {   // 空白は写さない
        flush(i);
        i++;
        while (i < n && isWs(src.charCodeAt(i))) i++;
        run = i;
      } else if (c === 0x7b || c === 0x5b) {   // { [ 。空の {} [] はそのまま
        let k = i + 1;
        while (k < n && isWs(src.charCodeAt(k))) k++;
        if (src.charCodeAt(k) === c + 2) { flush(i + 1); put(src[k]); i = run = k + 1; continue; }
        depth++;
        flush(i + 1); put(pad(depth)); size += 1 + depth * 2;
        i = run = i + 1;
        if (size > budget) return null;
      } else if (c === 0x7d || c === 0x5d) {   // } ]
        depth--;
        flush(i); put(pad(Math.max(0, depth))); size += 1 + depth * 2;
        run = i; i++;
      } else if (c === 0x2c) {   // ,
        flush(i + 1); put(pad(depth)); size += 1 + depth * 2;
        i = run = i + 1;
        if (size > budget) return null;
      } else if (c === 0x3a) {   // :
        flush(i + 1); put(' ');
        i = run = i + 1;
      } else i++;
    }
    flush(n);
    out.push(parts.join(''));
    return out.join('');
  },
};
