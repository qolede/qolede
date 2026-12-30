// 【追加 0.9391】0.8521 までの TypeScript の大きな LandXML の流し読み (Large.scan・toGl) を凍結したもの (wasm-landxml-9391.test.ts が新しい版と比べる)。
// 0.9391 から面の点・三角形の読み (takePoints・takeFaces) は rust/kernels/src/geo/landxml/surface.rs。export を足した以外そのまま。
import { readerContext, streamBytes } from '../../../src/common/reader-context';
import { xmlHeadEncoding } from '../../../src/common/text-encoding';
import { LANDXML_COORD_ABS, LANDXML_LARGE_PENDING_CHARS, LANDXML_LARGE_REST_CHARS } from '../../../src/common/limits';
import { mbText } from '../../../src/common/size-text';

type P2 = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }
interface GlTin { pos: Float32Array; idx: Uint32Array; zmin: number; zmax: number; nPts: number; nTri: number }
const fin = (n: number) => typeof n === 'number' && Number.isFinite(n);
const crd = (n: number) => fin(n) && Math.abs(n) <= LANDXML_COORD_ABS;
const grow = (b: Box | null, x: number, y: number): Box => {
  if (!b) return { x0: x, y0: y, x1: x, y1: y };
  if (x < b.x0) b.x0 = x;
  if (x > b.x1) b.x1 = x;
  if (y < b.y0) b.y0 = y;
  if (y > b.y1) b.y1 = y;
  return b;
};

class Chunks<T extends Float64Array | Uint32Array> {
  private list: T[] = [];
  private cur: T;
  private at = 0;
  n = 0;
  private make: (n: number) => T;
  private size: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(make: (n: number) => T, size: number) { this.make = make; this.size = size; this.cur = make(size); this.list.push(this.cur); }
  push(v: number) {
    if (this.at === this.size) { this.cur = this.make(this.size); this.list.push(this.cur); this.at = 0; }
    this.cur[this.at++] = v;
    this.n++;
  }
  get(i: number): number { return this.list[Math.floor(i / this.size)][i % this.size]; }
}
interface RawTin { pts: Chunks<Float64Array>; faces: Chunks<Uint32Array>; ids: Map<string, number> | null; n: number; skipped: number; name?: string }

// 【追加 0.897】点・面の数を、trim().split(/\s+/) の配列を作らずに切り出す (309 MB の LandXML で、split と配列が時間の 4 分の 1 ほど)。
// 区切りは正規表現の \s と同じ文字。切り出した語の始めと終わりを tok に入れ、語の数を返す (max 個まで)
// ほとんどの文字は 33〜159 なので、そこを先に「空白でない」と決める
const isWs = (c: number) => c > 32 && c < 0xa0 ? false : c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
const tok = new Int32Array(6);
function words(s: string, max: number, from = 0, len = s.length) {
  let n = 0, i = from;
  while (n < max) {
    while (i < len && isWs(s.charCodeAt(i))) i++;
    if (i >= len) break;
    const st = i;
    while (i < len && !isWs(s.charCodeAt(i))) i++;
    tok[n * 2] = st; tok[n * 2 + 1] = i; n++;
  }
  return n;
}
// 【追加 0.897】<P …>…</P> (<F>) を、正規表現 /<(?:[\w.-]+:)?P\b([^>]*)>([^<]*)<\/(?:[\w.-]+:)?P>/g と同じ規則で探す。
// 正規表現で要素を探してから語を切り出すと、同じ文字を 2 回見るので、手で 1 回にした。当たったら elm に
// 属性の始め・終わり、本文の始め・終わりを入れて、次に探す位置を返す。無ければ -1
const elm = new Int32Array(4);
const isWordC = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
/** at から [\w.-]+: と見なせる接頭辞の長さ (無ければ 0) */
function prefixLen(s: string, at: number) {
  let i = at;
  for (;;) { const c = s.charCodeAt(i); if (isWordC(c) || c === 46 || c === 45) i++; else break; }
  return i > at && s.charCodeAt(i) === 58 ? i + 1 - at : 0;
}
/** at の「<」から、名前 name (1 文字) の開きタグ + 本文 + 閉じタグとして読めるか。読めれば終わりの次の位置 */
function elemAt(s: string, at: number, name: number) {
  const len = s.length;
  // 接頭辞つきで読めなければ、接頭辞なしでも試す (正規表現の (?:…)? の後戻りと同じ)
  for (const pre of [prefixLen(s, at + 1), 0]) {
    let i = at + 1 + pre;
    if (s.charCodeAt(i) !== name) continue;
    i++;
    if (i < len && isWordC(s.charCodeAt(i))) continue;   // \b
    const gt = s.indexOf('>', i);
    if (gt < 0) return -1;
    const lt = s.indexOf('<', gt + 1);
    if (lt < 0) return -1;
    if (s.charCodeAt(lt + 1) !== 47) continue;   // </
    let j = lt + 2;
    j += prefixLen(s, j);
    if (s.charCodeAt(j) !== name || s.charCodeAt(j + 1) !== 62) {
      // 閉じタグの接頭辞の後戻り: 接頭辞なしで P> と読めるか
      if (!(s.charCodeAt(lt + 2) === name && s.charCodeAt(lt + 3) === 62)) continue;
      j = lt + 2;
    }
    elm[0] = i; elm[1] = gt; elm[2] = gt + 1; elm[3] = lt;
    return j + 2;
  }
  return -2;   // ここでは当たらない (次の「<」から探す)
}
function nextElem(s: string, from: number, name: number) {
  for (let at = s.indexOf('<', from); at >= 0; at = s.indexOf('<', at + 1)) {
    const r = elemAt(s, at, name);
    if (r >= 0) return r;
    if (r === -1) return -1;
  }
  return -1;
}
/** parseInt(語, 10) と同じ値。15 桁を超えるものは丸めを同じにするため parseInt に任せる */
function wordInt(s: string, st: number, en: number) {
  let i = st, neg = false;
  const c0 = s.charCodeAt(i);
  if (c0 === 45 || c0 === 43) { neg = c0 === 45; i++; }
  const d0 = i;
  let v = 0;
  for (; i < en; i++) { const d = s.charCodeAt(i) - 48; if (d < 0 || d > 9) break; v = v * 10 + d; }
  if (i === d0) return NaN;
  if (i - d0 > 15) return parseInt(s.slice(st, en), 10);
  return neg ? -v : v;
}

export const LargeTs = {
  async scan(file: File, alive: () => boolean, progress: (frac: number, info: string) => void): Promise<{ rest: string; tins: RawTin[]; box: Box | null; zmin: number; zmax: number } | { over: string } | null> {
    // 【変更 0.571】流し読みと進み具合は共通の土台で。8 MB ごとに必ず譲るので、譲る間隔は 0
    const ctx = readerContext(alive, progress, 0);
    let dec = new TextDecoder('utf-8');
    let first = true;
    let buf = '', rest = '';
    let mode: 'out' | 'pnts' | 'faces' = 'out';
    let cur: RawTin | null = null;
    const tins: RawTin[] = [];
    let box: Box | null = null, zmin = Infinity, zmax = -Infinity;
    // 【変更 0.796】P・F の名前空間の接頭辞 (q:P など) も受ける。0.762 までは接頭辞のある要素を読まなかった (0.680 のレビューの LandXML の大きいファイルの名前空間)
    // 【変更 0.897】探すのは nextElem (0.896 までの正規表現 /<(?:[\w.-]+:)?P\b([^>]*)>([^<]*)<\/(?:[\w.-]+:)?P>/g と同じ規則)
    // 【追加 0.796】属性の値の文字参照 (&#49; など) を戻す。0.762 までは戻さず、id="&#49;" の点を面から引けなかった (0.680 のレビューの文字参照)
    const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    // 【修正 0.952】Unicode の範囲の外の番号 (&#99999999; など) は、そのままの文字にする (RangeError で面の全部が読めなかった。DWF の 0.602 と同じ)
    const cp = (n: number, raw: string) => n >= 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : raw;
    // XML の文字参照 (&#…;・&#x…;) と決まった名前の参照 (&amp; など) を文字に戻す
    const unent = (v: string) => !v.includes('&') ? v : v.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e: string) =>
      e[0] === '#' ? cp(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10), m) : ENT[e]);
    // 【追加 0.796】注釈 (<!-- -->) の中の点・面は読まない。0.762 までは注釈の中の <P> も点として読んだ (0.680 のレビューの XML の注釈)
    const noComment = (part: string) => !part.includes('<!--') ? part : part.replace(/<!--[\s\S]*?-->/g, '');
    let closeTag = '';
    const mk = (): RawTin => ({ pts: new Chunks(n => new Float64Array(n), 1 << 21), faces: new Chunks(n => new Uint32Array(n), 1 << 21), ids: null, n: 0, skipped: 0 });
    const takePoints = (t: RawTin, part0: string) => {
      const s = noComment(part0);
      // 【変更 0.897】要素は nextElem で探し、語は配列にせず位置だけ取って parseFloat に渡す (値は正規表現と split のときと同じ)
      for (let at = nextElem(s, 0, 80); at >= 0; at = nextElem(s, at, 80)) {
        const attr0 = elm[0], attr1 = elm[1], k = words(s, 3, elm[2], elm[3]);
        const north = k > 0 ? parseFloat(s.slice(tok[0], tok[1])) : NaN;
        const east = k > 1 ? parseFloat(s.slice(tok[2], tok[3])) : NaN;
        const z = k > 2 ? parseFloat(s.slice(tok[4], tok[5])) : NaN;
        if (!crd(north) || !crd(east)) continue;
        // 【変更 0.506】単一引用符の属性と、uuid="…" のように id で終わる別の属性を見分ける
        // 【変更 0.897】属性が無いときは番号の文字を作らない (id は必ず t.n + 1 なので、表を作るかの判定も要らない)
        const im = attr1 > attr0 ? /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(s.slice(attr0, attr1)) : null;
        const id = im ? unent(im[1] ?? im[2]) : '';
        if (!t.ids && im && id !== String(t.n + 1)) {          // 番号が 1, 2, 3 … と並ばないときは、番号の表を作る
          t.ids = new Map();
          for (let i = 1; i <= t.n; i++) t.ids.set(String(i), i - 1);
        }
        if (t.ids) t.ids.set(im ? id : String(t.n + 1), t.n);
        t.pts.push(east); t.pts.push(north); t.pts.push(crd(z) ? z : NaN);   // 【変更 0.506】高さの無い点は NaN (toGl で最低の高さにする)
        t.n++;
        box = grow(box, east, north);
        if (crd(z)) { if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
      }
    };
    const takeFaces = (t: RawTin, part0: string) => {
      const s = noComment(part0);
      // 【変更 0.897】要素は nextElem で探し、語は配列にせず位置から読む (値は正規表現・split・parseInt のときと同じ)
      for (let at = nextElem(s, 0, 70); at >= 0; at = nextElem(s, at, 70)) {
        if (elm[1] > elm[0] && /\bi\s*=\s*["']1["']/.test(s.slice(elm[0], elm[1]))) continue;     // 見えない三角形
        const nw = words(s, 5, elm[2], elm[3]);
        if (nw < 3) continue;
        if (nw === 4) {   // 【変更】格子の面の四角形は 2 つの三角形に (新しい版と同じ)
          const q = [0, 1, 2, 3].map(k => (t.ids ? t.ids.get(unent(s.slice(tok[k * 2], tok[k * 2 + 1]))) ?? -1 : wordInt(s, tok[k * 2], tok[k * 2 + 1]) - 1));
          if (!q.every(i => i >= 0 && i < t.n)) { t.skipped++; continue; }
          for (const i of [q[0], q[1], q[2], q[0], q[2], q[3]]) t.faces.push(i);
          continue;
        }
        let i0: number, i1: number, i2: number;
        if (t.ids) { i0 = t.ids.get(unent(s.slice(tok[0], tok[1]))) ?? -1; i1 = t.ids.get(unent(s.slice(tok[2], tok[3]))) ?? -1; i2 = t.ids.get(unent(s.slice(tok[4], tok[5]))) ?? -1; }
        else { i0 = wordInt(s, tok[0], tok[1]) - 1; i1 = wordInt(s, tok[2], tok[3]) - 1; i2 = wordInt(s, tok[4], tok[5]) - 1; }
        if (!(i0 >= 0 && i0 < t.n && i1 >= 0 && i1 < t.n && i2 >= 0 && i2 < t.n)) { t.skipped++; continue; }
        t.faces.push(i0); t.faces.push(i1); t.faces.push(i2);
      }
    };
    // 【追加 0.857】面以外の部分 (rest) の長さの上限。0.802 までは上限が無く、面以外が大半のファイル (座標点が数百万点、横断が数万断面、
    // 接頭辞つきの Pnts で面として見つからないもの) では、ファイルとほぼ同じ長さの文字列をそのまま DOMParser に渡してタブが落ちた。
    // 約 5 億文字を超えると rest += が RangeError になり、英語の理由が出た (0.802 のレビューの B2)。超えたら読むのをやめて案内する
    let over = '';
    const addRest = (s: string) => {
      if (over) return;
      if (rest.length + s.length > LANDXML_LARGE_REST_CHARS) { over = '面 (Pnts・Faces) 以外の部分が大きすぎます (' + mbText(LANDXML_LARGE_REST_CHARS) + ' まで)。'; rest = ''; return; }
      rest += s;
    };
    // 溜めた文字 (buf) を読み進める。面 (Pnts・Faces) の外では次の面の始まりを探し、中では点・面を 1 つずつ読む
    const run = () => {
      for (;;) {
        if (mode === 'out') {
          const mm = /<((?:[\w.-]+:)?)(Pnts|Faces)[\s>/]/.exec(buf);
          if (!mm) { const keep = Math.min(buf.length, 16); addRest(buf.slice(0, buf.length - keep)); buf = buf.slice(buf.length - keep); return; }
          const gt = buf.indexOf('>', mm.index);
          if (gt < 0) { addRest(buf.slice(0, mm.index)); buf = buf.slice(mm.index); return; }
          addRest(buf.slice(0, mm.index));
          const selfClose = buf[gt - 1] === '/';
          addRest('<' + mm[1] + mm[2] + '/>');
          buf = buf.slice(gt + 1);
          if (selfClose) continue;
          closeTag = '</' + mm[1] + mm[2] + '>';
          if (mm[2] === 'Pnts') {
            cur = mk(); tins.push(cur); mode = 'pnts';
            // 【追加 0.1074】面の名前 (直前の <Surface name="…">)。点群と比べる面を選ぶときに出す
            const sm = /<(?:[\w.-]+:)?Surface\b[^>]*?\bname\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>(?![\s\S]*<(?:[\w.-]+:)?Surface\b)/.exec(rest.slice(-8192));
            if (sm) cur.name = unent(sm[1] ?? sm[2]);
          } else { mode = 'faces'; }
        } else {
          const close = closeTag;
          const end = buf.indexOf(close);
          // 最後の閉じたタグ (</P>・</q:P> など) の後まで
          // 【変更 0.897】片の頭から全部を探さず、後ろから「</」を探して最初に当たったものを使う。閉じタグの中に「<」は無いので、
          // 当たる所は重ならず、いちばん後ろの当たりは頭から探したときの最後の当たりと同じ
          const reEnd = mode === 'pnts' ? /<\/(?:[\w.-]+:)?P>/y : /<\/(?:[\w.-]+:)?F>/y;
          let lastEnd = 0;
          if (end < 0) {
            for (let i = buf.lastIndexOf('</'); i >= 0; i = i > 0 ? buf.lastIndexOf('</', i - 1) : -1) {
              reEnd.lastIndex = i;
              const me = reEnd.exec(buf);
              if (me) { lastEnd = i + me[0].length; break; }
            }
          }
          let upto = end >= 0 ? end : lastEnd;
          // 【追加 0.796】閉じていない注釈の途中では切らない (次の片で続きと一緒に読む)
          const oc = buf.lastIndexOf('<!--', upto);
          if (oc >= 0) { const ce = buf.indexOf('-->', oc); if (ce < 0 || ce + 3 > upto) upto = Math.min(upto, oc); }
          if (cur && upto > 0) { const part = buf.slice(0, upto); if (mode === 'pnts') takePoints(cur, part); else takeFaces(cur, part); }
          if (end >= 0) { buf = buf.slice(end + close.length); mode = 'out'; continue; }
          buf = buf.slice(upto);
          // 【追加 0.857】</P> (</F>) も閉じタグも来ないまま 16 MB たまったら、面として読むのをやめる。0.802 までは残り全体をためながら、
          // 断片が届くたびに先頭から探し直した (読む量の 2 乗。256 MiB で 46 秒。0.802 のレビューの B3)
          if (upto === 0 && buf.length > LANDXML_LARGE_PENDING_CHARS) over = '面 (Pnts・Faces) の中に、点・三角形の区切りが見つかりません。';
          return;
        }
      }
    };
    let read = 0, lastYield = 0;
    const whole = await streamBytes(file, async value => {
      if (first) {          // 先頭の宣言の文字コード (Shift_JIS など) に合わせる
        first = false;
        // 【変更 0.1321】BOM と宣言の読みを common/text-encoding (xmlHeadEncoding) に。0.1301 までは先頭 300 バイトの encoding="…" を
        // そのまま TextDecoder に渡し、.NET の書いた encoding="utf-16" の UTF-8 を UTF-16 で読んで面が 1 つも取れず、cp932・EUC_JP の宣言は
        // UTF-8 のままで日本語の名前が化けた (小さな LandXML は文字の画面の読みで化けない。18 回目のレビューの R1)
        const e = xmlHeadEncoding(value);
        if (e) dec = new TextDecoder(e);
      }
      read += value.length;
      buf += dec.decode(value, { stream: true });
      run();
      if (over) return false;   // 【追加 0.857】
      if (read - lastYield > 8 * 1024 * 1024) {      // 8 MB ごとに画面へ制御を返し、進み具合を出す
        lastYield = read;
        if (!ctx.alive()) return false;
        const np = tins.reduce((s, t) => s + t.n, 0), nf = tins.reduce((s, t) => s + t.faces.n / 3, 0);
        ctx.progress(read / file.size, '点 ' + np.toLocaleString('ja-JP') + ' ・ 三角形 ' + Math.floor(nf).toLocaleString('ja-JP'));
        await ctx.yield();
      }
    });
    if (over) return { over };   // 【追加 0.857】
    if (!whole) return null;
    buf += dec.decode();
    run();
    addRest(buf);
    if (over) return { over };
    // 【修正 0.506】高さの無い面 (2 次元の TIN) では zmin が Infinity のままで、頂点の高さも色も無限大になり何も描けなかった
    if (!Number.isFinite(zmin)) { zmin = 0; zmax = 0; }
    return { rest, tins, box, zmin, zmax };
  },
  // 原点 org を引いた Float32 の頂点 (東, -北, 高さ-最低) と三角形の番号にする
  toGl(t: RawTin, org: P2, zmin: number): GlTin | null {
    if (t.n < 3 || t.faces.n < 3) return null;
    const pos = new Float32Array(t.n * 3);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < t.n; i++) {
      const raw = t.pts.get(i * 3 + 2), z = raw === raw ? raw - zmin : 0;
      pos[i * 3] = t.pts.get(i * 3) - org[0];
      pos[i * 3 + 1] = -(t.pts.get(i * 3 + 1) - org[1]);
      pos[i * 3 + 2] = z;
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
    const idx = new Uint32Array(t.faces.n);
    for (let i = 0; i < idx.length; i++) idx[i] = t.faces.get(i);
    return { pos, idx, zmin: lo, zmax: hi, nPts: t.n, nTri: idx.length / 3 };
  }
};
