// 【移動 0.1009】W2D (DWF の 2D 図形) の形式で決まった辞書と既定の色表。0.1008 までは cad-engine/inflate.ts にあった (中身は同じ)。
// 展開 (部品の w2d.rs、0.9441 までは inflate.ts の expandZlib・expandLz) と、図形の読み取り (cad-engine/dwf/w2d.ts の既定の色) の両方が使う。どちらも読まない
// (inflate は一般の展開、dwf-w2d は図形。両方からここを読めば回り込みにならない)。
/*! W2D の形式の決まりは ezdwf (https://github.com/monozukuri-ai/ezdwf、MIT、(c) 2026 neka-nat) で確かめ、コードは写さずに書いた。 */

// ---- 形式で決まった辞書 -------------------------------------------------------------------------
const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
/* 既定の色表 (WHIP の 256 色)。r, g, b, a の並び */
export function w2dDefaultColors(): number[] {
  const L = [0, 51, 102, 153, 204, 255];
  const G = [0, 13, 26, 40, 53, 67, 80, 93, 107, 120, 134, 147, 161, 174, 187, 201, 214, 228, 241, 255];
  const out: number[] = [];
  const add = (r: number, g: number, b: number) => out.push(r, g, b, 255);   // 色を 1 つ足す (不透明)
  for (const c of [[0, 0, 0], [0, 0, 128], [0, 128, 0], [0, 128, 128], [128, 0, 0], [128, 0, 128], [128, 128, 0], [192, 192, 192], [192, 220, 192], [240, 202, 166]]) add(c[0], c[1], c[2]);
  for (const b of L) for (const g of L) for (const r of L) add(r, g, b);
  for (const v of G) add(v, v, v);
  for (const c of [[240, 251, 255], [164, 160, 160], [128, 128, 128], [0, 0, 255], [0, 255, 0], [0, 255, 255], [255, 0, 0], [255, 0, 255], [255, 255, 0], [255, 255, 255]]) add(c[0], c[1], c[2]);
  return out;
}
// 0〜9 の数の 4 つの並びのすべてを 1 度ずつ含む最短の列 (de Bruijn 列)。古い W2D の LZ の辞書の一部
function deBruijn() {
  const st = new Array(6).fill(0), seq: number[] = [];
  const gen = (t: number, per: number) => {   // 繰り返しにならない並び (リンドン語) を順に作って足す
    if (t > 4) { if (4 % per === 0) for (let i = 1; i <= per; i++) seq.push(st[i]); return; }
    st[t] = st[t - per]; gen(t + 1, per);
    for (let d = st[t - per] + 1; d < 10; d++) { st[t] = d; gen(t + 1, t); }
  };
  gen(1, 1);
  return seq.concat(seq.slice(0, 3)).map(d => 48 + d);
}
let dictCache: Uint8Array | null = null;
// W2D の zlib の展開に使う、形式で決まった辞書 (よく出る命令の名前・既定の色表など)。作ったものは使い回す
export function w2dZlibDictionary() {
  if (dictCache) return dictCache;
  const texts = ['(NamedView ', '(Author ', '(Background ', '(Bezier ', '(Bounds ', '(Clip ', '(Color ', '(ColorMap ', '(Comment ', '(Created ', '(Creator ', '(Description ', '(DrawingInfo ',
    ")(Embed 'image/vnd.dwg;' 'AutoCAD-r13' 'unknown.dwg' '')", '(View ', '(Gouraud ', '(Image ', '(Layer ', '(LineCap ', '(LineJoin ', '(LinePattern ', '(LineWeight ', '(Modified ', '(Projection ', '(Scale ',
    '(SourceCreated ', '(SourceFilename ', '(SourceModified ', '(Text ', "(URL 'http://www.com')", "'ftp://ftp."];
  const head = [123, 4, 4, 0, 0, 1, 0, 0];
  const d = [...ascii('(DashPattern (LineStyle (Copyright (Keywords (Viewport (CodePage '), ...head, ...w2dDefaultColors()];
  for (const t of texts) d.push(...ascii(t));
  d.push(...deBruijn(), ...head, 0xff);
  return (dictCache = Uint8Array.from(d));
}
// 古い W2D の色番号の表 (白い背景向け・黒い背景向け)。LZ の辞書の一部
function legacyAci(white: boolean) {
  const first = white
    ? [[255, 255, 255], [0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0], [255, 0, 255], [0, 0, 0], [128, 128, 128], [192, 192, 192]]
    : [[0, 0, 0], [0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0], [255, 0, 255], [255, 255, 255], [128, 128, 128], [192, 192, 192]];
  const levels = white
    ? [[0, 63, 127, 159, 191, 223, 255], [0, 41, 82, 103, 124, 145, 165], [0, 31, 63, 79, 95, 111, 127], [0, 19, 38, 47, 57, 66, 76], [0, 9, 19, 23, 28, 33, 38]]
    : [[0, 63, 127, 159, 191, 223, 255], [0, 51, 102, 127, 153, 178, 204], [0, 38, 76, 95, 114, 133, 153], [0, 31, 63, 79, 95, 111, 127], [0, 19, 38, 47, 57, 66, 76]];
  const out: number[] = [];
  for (const c of first) out.push(c[0], c[1], c[2], 255);
  for (let hue = 0; hue < 24; hue++) {
    const sec = Math.floor(hue / 4), rem = hue % 4;
    for (const row of levels) {
      const low = row[[0, 1, 2, 4][rem]], high = row[6], desc = [high, row[4], row[2], row[1]][rem];
      const c1 = [[high, low, 0], [desc, high, 0], [0, high, low], [0, desc, high], [low, 0, high], [high, 0, desc]][sec];
      out.push(c1[2], c1[1], c1[0], 255);
      const pl = row[[2, 3, 4, 5][rem]], pd = [high, row[5], row[4], row[3]][rem], m = row[2];
      const c2 = [[high, pl, m], [pd, high, m], [m, high, pl], [m, pd, high], [pl, m, high], [high, m, pd]][sec];
      out.push(c2[2], c2[1], c2[0], 255);
    }
  }
  for (const g of white ? [0, 45, 91, 137, 183, 179] : [51, 91, 132, 173, 214, 255]) out.push(g, g, g, 255);
  return out;
}
export function w2dLzHistory() {   // LZ の履歴の初めの中身 (zlib の辞書と、白・黒の背景の古い色の表をつないだもの)
  const d = w2dZlibDictionary(), w = legacyAci(true), k = legacyAci(false), out = new Uint8Array(d.length + w.length - 1 + k.length);
  out.set(d); out.set(w.slice(1), d.length); out.set(k, d.length + w.length - 1);
  return out;
}
