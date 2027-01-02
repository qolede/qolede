// 【追加 0.6941】0.6940 までの TypeScript の DynaCAD の読み取りを凍結したもの (wasm-kernels-6941.test.ts が新しい版と比べる)。字下げ以外そのまま。
// =================================================================================================
// 【追加 0.1342】DynaCAD の図面 (.dcz) を読む (DczReader)。参考表示。
//   形式は公開されていない。作者の手元の見本 (DynaCAD7・9・12・16・21) を読んで確かめた作り:
//     先頭     「DynaCAD<版> Ver.x.xx」CR LF 0x1A、00 01 00 00 00、図面の題名 (Shift_JIS、NUL まで)
//     続き     縮小画像 (8 ビットの DIB)、文書の設定、ペンの色 (16 色)、塗りの色、線種、線幅、文字・寸法のスタイル (そのまま)
//     本体     0xFF の並び (32 バイト以上) の後。0 を省いた形: 印のバイト 4 つの後に 8 バイトの語を 4 つ。印のビット i が 1 なら
//              語の i バイト目をファイルから読み、0 ならそのバイトは 0。戻した中身を 32 バイトの行に区切り、各行は 1 つ前の行との
//              XOR (最初の行の相手は 0 の行)。本体の最初の行はレイヤの行 (00000000 03000000) なので、
//              「FF × 32 + 00000000 03000000」の位置 + 28 が始まり。合う所が 2 つ以上あれば、座標のまともな行が多い方を使う。
//     レイヤ   3 行で 1 つ (u32 3 の行に色・線種・線幅、15 バイト目の最上位ビット = 表示、続く行の 8 バイト目から名前)。
//              表は何度か繰り返すので最初の組を使う。図形はレイヤの順に並び、その前の区分の表 (「u32 0、行数 n、図形の行の合計」と
//              「0、始まり、行数、レイヤの番号 (1 から)」の行) でどの行がどのレイヤかが分かる (0.1362)。
//     図形     見出しの行: 0 バイト目が種類、3 バイト目の最上位ビットが 1、4 バイト目の u32 が記録の行数、
//              8 バイト目 = ペンの色 (1〜16、0 はレイヤの色)、10 = 線種 (255 はレイヤのとおり)、11 = 線幅、16・24 = 倍精度の数。
//              レイヤは図形の行には無く、レイヤの区分の表 (readLayerSections) から引く。【変更 0.3233】0.1362 から表で引いているのに、
//              ここだけ「12 = レイヤの番号」のままだった (12 バイト目は見本 22 個で表のレイヤと 1 つも合わない)。
//              2 バイト目の 0x20 は部品 (ブロック) の中身 (図面そのものには描かない)。
//              0x81 線、0x82・0x83 折れ線 (2 行目から頂点、0x83 は閉じる)、0x88 長方形 (2 行目から 4 点)、0x8a 円 (2 行目 = 中心、
//              3 行目 = 半径)、0x8b 円弧 (4 行目 = 始まりの角度と開きの角度、度)、0x8e 文字 (5〜8 行目 = 字の枠の四隅、
//              字の幅と高さの行 (u32 5) の後に書体名、本文の行 (u32 = 本文の行数。8 バイト目から 24 バイトずつ))、
//              0x8c 楕円 (3 行目 = 中心、4 行目 = 長軸の半分、5 行目 = 傾き θ (短軸 = 長軸 × sin θ) と長軸の向き。0.1371)、
//              0x8d 楕円弧 (0x8c と同じ 3〜5 行目に、6 行目 = 始まりの角度と開きの角度 (度、楕円の媒介変数の角度)、7・8 行目 = 両端の点。0.2401)、
//              0x89 傾いた長方形 (3〜6 行目 = 四隅 (3 行目の 4 バイト目の u32 = 4)、7 行目 = 中心、8 行目 = 幅と高さ、9 行目 = 角度。0.2401)、
//              0xa5 引出線付きの文字、0x85 点の印、0x95 矢印、0x10 部品の配置 (2 行目 = 位置と部品の番号、3 行目 = 倍率、
//              5・6 行目 = 回転と倍率の行列)。部品の番号は、図面の後ろの部品の表 (縮尺の文字「1:1」で終わる 7 行) の順。
//     まとまり 【追加 0.1677】まとまり (グループ) の表 (「u32 0、件数 + 1、合計」と「種類、始まり、行数」の行) の後に中身。中身は
//              0x20・0x21・0x90 (寸法を分解した線・文字)・0x94 (ハッチングの境界と模様の線分) が 3 行目で指すものだけ描く。
//              中身の 9 バイト目が 1 の記録は、色・線種・レイヤを指した記録から受け継ぐ。0x94 の種類 11 は塗りつぶし、0x86 は曲線。
//              署名の後が 1A 00 02 のものは部品のファイル (.pzd) で、部品の中身をその場に描く。
//     部分図   【追加 0.4501】版 7 では部品の表に名前付きの部分図 (「基本図」「D0PL001Z_部分図」など) も並び、名前の行の後のレイヤの区分の表
//              (区分 2 つ以上) が中身。その中身は図面の本体・まとまりに描かれた写しの元で、DynaCAD は描かない (dczMarkSubViews)。
//     描かないもの: 0x90・0x20〜0x22 そのもの (参照)、0x98 のうちまとまりの外のもの (書体の字形らしい)、0x22 (表示の枠。001 の地図は
//              まとまりの中身として描ける。枠での切り取りはしない)、0x91 (境界。0x94 が使う)。
//   座標は用紙の上の mm で、用紙の中心がほぼ原点。
// =================================================================================================
import { readCfb } from '../../../src/office-core/common/cfb';
import { FormatError } from '../../../src/common/errors';
import { withKernels } from '../../../src/common/wasm/kernels';   // 【追加 0.6344】
import { splitWmfc } from '../../../src/common/wmfc';   // 【追加 0.3351】
import { dczPaper, dczThumbnail } from './dcz-thumb-ts';   // 【追加 0.1761】【変更 0.1781】用紙
import { dczPaperScore, dczPickPaper } from './dcz-paper-ts';   // 【追加 0.1781】
import { CAD_EXPAND_DOC_ENTITIES, DCZ_DECLARED_BYTES, DCZ_EXPANDED_BYTES, DCZ_IMAGES, DCZ_LAYERS, DCZ_LINE_TYPES, DCZ_RECORD_ROWS, DCZ_SANE_COORD } from '../../../src/common/limits';
import { CadArc, CadCircle, CadColor, CadWipeout, CadDocument, CadEllipse, CadHatch, CadHeader, CadLayer, CadLine, CadPolyline, CadText, EntityProperties, PaperLayout, ParseProgress, ParseWarn, Point2D, Bounds2D } from '../../../src/cad-engine/common/model';
import type { CadEntity, SxfRaster } from '../../../src/cad-engine/common/model';
import type { DczPaperScore } from './dcz-paper-ts';   // 【追加 0.1781】
import { sjisDecode } from './sjis-whatwg';
const SJIS_WHATWG = { decode: (b: Uint8Array) => sjisDecode(b) };   // 【追加 0.10941】Rust に移した所 (レイヤ・部品の表・画像の名前、0.10942 から図形の字も) の字はブラウザと同じ変換で比べる

const ROW = 32;
const DCZ_CHUNK_ROWS = 1 << 18;   // 【追加 0.6344】本体を戻すとき WebAssembly に 1 度に渡す行の数 (8 MB。入力と合わせて部品のメモリーが 32 MB を超えないように)
const SIG = 'DynaCAD';
/** 【追加 0.1343】版ごとの、本体を戻した後の大きさが書いてある位置 (初期行から何バイト前か) */
const DCZ_SIZE_BACK: Record<string, number> = { '7': 152, '9': 152, '12': 152, '16': 154, '21': 162 };
/** 部品の表の終わりの行 (縮尺の文字「1:100」など) */
// 【変更 0.1737】前に縮尺の種類の字が付くもの (「測1:50000」など) も。0.1736 までは数字で始まるものだけを見たので、01　位置図の部品
//   (1:50000 の道路の線 137 本) を部品と分からず、配置されていないのに用紙の上に描いていた
const SCALE_LABEL = /^[^\d:]{0,4}\d+(\.\d+)?:\d+(\.\d+)?$/;
// 【追加 0.6732】縮尺の後ろに空白と角度らしい数の付いた表の行 (「測1:3000 -60.388611」)。部品ではない (中身は図面の本体。部品にすると
//   作者の見本の地図などが消えた) が、部品の番号はこれも数える。0.6731 までは数えなかったので、後ろの部品の番号がずれ、作者の見本の 1 つで
//   記号 2,477 個を「部品の表に無い」として描かなかった
const SCALE_ANGLE_LABEL = /^[^\d:]{0,4}\d+(\.\d+)?:\d+(\.\d+)? -?\d+(\.\d+)?$/;
/** ペンの色の既定 (見本の先頭の表と同じ。表が見つからないときに使う) */
const DEFAULT_PENS: number[][] = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [255, 255, 255],
  [192, 0, 128], [192, 128, 64], [255, 128, 0], [128, 192, 128], [0, 128, 255], [128, 64, 255], [192, 192, 192], [128, 128, 128]];

export interface DczMeta {
  version: string;     // 「DynaCAD16」の 16
  title: string;       // 図面の題名
  start: number;       // 本体の始まり (ファイルの位置)
  rows: number;        // 本体の行の数
  truncated: boolean;  // 上限で途中まで読んだ
  counts: Record<string, number>;   // 描いた図形の数 (種類ごと)
  ignored: Record<string, number>;  // 描かなかった記録の数 (種類の 16 進ごと)
  layers: string[];
  parts: number;       // 部品の表の数
  inserts: number;     // 部品の配置の数
  insertsDrawn: number;
  declared: number;    // 【追加 0.1343】ファイルに書いてある、本体を戻した後の大きさ (0 = 分からない。0.1342 までは最後まで戻していた)
  settings: boolean;   // 【追加 0.1343】読み終えた位置 + 10 に「画面設定」がある (本体を正しく読み終えた印)
  images: number;      // 【追加 0.1361】画像の枠 (種類 0x97) の数
  hidden: number;      // 【追加 0.1343】表示しない記録 (3 バイト目 = 0x88、消した図形・前の版の写し) の数
  layerRows: number;   // 【追加 0.1362】レイヤの区分の表で、レイヤが分かった行の数
  hiddenLayers: number;   // 【追加 0.1362】表示しないレイヤの図形の数
  background: string; // 【追加 0.1676】DynaCAD ビューアの画面の地の色 (#rrggbb。色の表が無ければ '')。今は描き方には使わない
  extraRows: number;   // 【追加 0.1343】図面の後ろの索引 (u32 0 の後に 00 02 00 00 の行が続く) から先の行の数。描かない
  groups: number;      // 【追加 0.1677】まとまりの表の件数 (0 = 表が無い)
  groupsDrawn: number; // 【追加 0.1677】参照から辿れて描いたまとまりの数
  partFile: boolean;   // 【追加 0.1677】部品のファイル (.pzd。署名の後が 1A 00 02)
  subViews: number;    // 【追加 0.4501】描かなかった版 7 の部分図の中身の数 (dczMarkSubViews)
  /** 【追加 0.1781】用紙の大きさ (mm)・縮小画像との重なり (原点を中心にした用紙と図形全体の F 値)・用紙の範囲で開いたか */
  paper?: { width: number; height: number; score: DczPaperScore | null; used: 'paper' | 'corner' | null };
}

interface Def { base: Point2D; min: Point2D; max: Point2D; ents: { t: number; rows: number; n: number; viaInsert?: boolean }[]; flagged: boolean; row: number; prefixed?: boolean }

/* 【追加 0.13051】rust/kernels の dcz_doc の jpeg_end・mpf_end と同じ */
function jpegEnd(s: Uint8Array, st: number): number | null {
  const n = s.length;
  let p = st + 2;
  for (;;) {
    if (p + 2 > n || s[p] !== 0xff) return null;
    const m = s[p + 1];
    if (m === 0xff) p += 1;
    else if (m === 0xd9) return p + 2;
    else if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) p += 2;
    else if (m === 0x00 || m === 0xd8) return null;
    else {
      if (p + 4 > n) return null;
      const l = (s[p + 2] << 8) | s[p + 3];
      if (l < 2 || p + 2 + l > n) return null;
      p += 2 + l;
      if (m === 0xda) while (p + 1 < n && !(s[p] === 0xff && !(s[p + 1] === 0x00 || s[p + 1] === 0xff || (s[p + 1] >= 0xd0 && s[p + 1] <= 0xd7)))) p++;
    }
  }
}
function mpfEnd(s: Uint8Array, st: number): number | null {
  const n = s.length;
  let p = st + 2, h = 0;
  for (;;) {
    if (p + 4 > n || s[p] !== 0xff) return null;
    const m = s[p + 1];
    if (m === 0xff) { p += 1; continue; }
    if (m === 0xda || m === 0xd9) return null;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    const l = (s[p + 2] << 8) | s[p + 3];
    if (l < 2 || p + 2 + l > n) return null;
    if (m === 0xe2 && l >= 14 && s[p + 4] === 0x4d && s[p + 5] === 0x50 && s[p + 6] === 0x46 && s[p + 7] === 0) { h = p + 8; break; }
    p += 2 + l;
  }
  const le = s[h] === 0x49 && s[h + 1] === 0x49;
  if (!le && !(s[h] === 0x4d && s[h + 1] === 0x4d)) return null;
  const v = new DataView(s.buffer, s.byteOffset, s.byteLength);
  const u16 = (o: number) => o + 2 <= n ? v.getUint16(o, le) : null;
  const u32 = (o: number) => o + 4 <= n ? v.getUint32(o, le) : null;
  const first = u32(h + 4);
  if (first === null) return null;
  const ifd = h + first, cnt = u16(ifd);
  for (let i = 0; i < (cnt ?? 0); i++) {
    const e = ifd + 2 + i * 12, tag = u16(e);
    if (tag === null) return null;
    if (tag !== 0xb002) continue;
    const count = u32(e + 4), off0 = u32(e + 8);
    if (count === null || off0 === null) return null;
    let end: number | null = null;
    for (let k = 0; k < Math.min(Math.floor(count / 16), 256); k++) {
      const q = h + off0 + k * 16, size = u32(q + 4), off = u32(q + 8);
      if (size === null || off === null) return null;
      const a = off === 0 ? st : h + off, b = a + size;
      if (b <= n && s[a] === 0xff && s[a + 1] === 0xd8) end = Math.max(end ?? 0, b);
    }
    return end;
  }
  return null;
}

export const DczReader = {
  isDcz(u8: Uint8Array): boolean {
    if (u8.length < 32) return false;
    let s = '';
    for (let i = 0; i < SIG.length; i++) s += String.fromCharCode(u8[i]);
    return s === SIG && u8[7] >= 0x30 && u8[7] <= 0x39;
  },
  /** 版と題名 */
  header(u8: Uint8Array): { version: string; title: string } {
    let i = 7, version = '';
    while (i < 16 && u8[i] >= 0x30 && u8[i] <= 0x39) version += String.fromCharCode(u8[i++]);
    const eof = u8.indexOf(0x1a, 0);
    let title = '';
    if (eof > 0 && eof < 64) {
      const a = eof + 6;
      let b = a;
      while (b < u8.length && b < a + 256 && u8[b] !== 0) b++;
      title = new TextDecoder('shift_jis').decode(u8.subarray(a, b)).trim();
    }
    return { version, title };
  },
  /** 【追加 0.1761】先頭近くの縮小画像 (8 ビットの DIB) を RGBA にする (中身は dcz-thumb。一覧の縮小画像は本体を読まずにこれを使う) */
  thumbnail: dczThumbnail,
  /** 【追加 0.1677】部品のファイル (.pzd) か。中身は .dcz と同じ形で、署名の 1A の後が 00 02 (.dcz は 00 01)。部品 1 つの定義だけが入る */
  isPartFile(u8: Uint8Array): boolean {
    const eof = u8.indexOf(0x1a, 0);
    return eof > 0 && eof < 64 && u8[eof + 1] === 0 && u8[eof + 2] === 2;
  },
  /** 本体の始まりの候補 (FF × 32 + 00000000 03000000 の位置 + 28) */
  candidates(u8: Uint8Array): number[] {
    // 【変更 0.2121】0xFF の並びの外は indexOf (ブラウザーの速い探し) で次の 0xFF まで飛ぶ。0.2120 までは全部のバイトを 1 つずつ見ていた
    //   (300 MB の図面で 0.4 秒ほど)。見つける位置は同じ
    const out: number[] = [];
    const n = u8.length;
    let i = u8.indexOf(0xff);
    while (i >= 0 && i + 8 <= n) {
      let j = i;
      while (j < n && u8[j] === 0xff) j++;
      if (j + 8 > n) break;
      if (j - i >= 32 && u8[j] === 0 && u8[j + 1] === 0 && u8[j + 2] === 0 && u8[j + 3] === 0 && u8[j + 4] === 3 && u8[j + 5] === 0 && u8[j + 6] === 0 && u8[j + 7] === 0) {
        out.push(j - 4);
        if (out.length >= 16) break;
      }
      i = u8.indexOf(0xff, j + 1);
    }
    return out;
  },
  /** 0 の省略を戻し、行ごとの XOR を戻す。maxBytes で打ち切る */
  // 【変更 0.6344】戻すのは rust/kernels (WebAssembly) の dcz_rows (0.6343 までの TypeScript をそのまま写した。結果は 1 バイトも同じ)。
  //   戻した本体は 2 GB 近くになり WebAssembly のメモリーに丸ごとは置けないので、8 MB (26 万行) ずつ区切って渡す。
  //   入力も区切りごとに要る分 (1 行 36 バイトまで) だけ写す。前の行 (XOR の相手) は 32 バイトで受け渡す (reports/WASM化の再検討3_6341.md)
  unpack(u8: Uint8Array, pos: number, maxBytes: number): { data: Uint8Array; truncated: boolean; end: number } {
    const n = u8.length;
    const maxRows = Math.max(0, Math.floor(maxBytes / ROW));
    let out = new Uint8Array(Math.min(maxBytes, Math.max(ROW * 64, (n - pos) * 4)));
    let o = 0, rows = 0, nextReport = 0;
    const prev = new Uint8Array(ROW);
    while (pos + 4 <= n && rows < maxRows) {
      if (o >= nextReport) { ParseProgress.report(0.6 * pos / n); nextReport = o + 0x1000000; }   // 【追加 0.1772】戻した 16 MB ごとに進み具合 (本体を戻す所を 6 割とみる)
      const want = Math.min(maxRows - rows, DCZ_CHUNK_ROWS);
      const inLen = Math.min(n - pos, want * (ROW + 4));
      const got = withKernels((k, put) => {
        const d = put(u8.subarray(pos, pos + inLen)), pv = put(prev);
        k.dcz_rows(d.ptr, d.len, want, pv.ptr);
        prev.set(new Uint8Array(k.memory.buffer, pv.ptr, ROW));
        const used = k.consumed() >>> 0, rp = k.result_ptr() >>> 0, rn = k.result_len() >>> 0;
        if (o + rn > out.length) {   // 前と同じく倍々に広げる (maxBytes まで)
          let len = out.length;
          while (o + rn > len) len = Math.min(maxBytes, Math.max(len * 2, ROW * 64));
          const bigger = new Uint8Array(len);
          bigger.set(out.subarray(0, o));
          out = bigger;
        }
        out.set(new Uint8Array(k.memory.buffer, rp, rn), o);
        k.result_clear();
        return { used, rn };
      });
      pos += got.used; o += got.rn; rows += got.rn / ROW;
      if (!got.rn) break;
    }
    // 行が入りきらずに入力が残ったときは打ち切り (前の版の「広げられないので止めた」と同じ)
    const truncated = pos + 4 <= n && rows >= maxRows;
    return { data: out.subarray(0, o), truncated, end: pos };   // 【追加 0.1343】end = 読み終えた次のファイルの位置
  },
  /** 【追加 0.1343】本体を戻した後の大きさ (バイト)。初期行 (候補 + 4) の決まった数だけ前に u32 で書いてある
   *  (版 7・9・12 は 152、16 は 154、21 は 162 バイト前。作者から受け取った解析の報告の 171 個と手元の見本 13 個で一致)。
   *  本体の後ろには「画面設定1」…の名前が並ぶ (読み終えた位置 + 10)。版が表に無いときは 3 つの位置を試し、この名前で確かめる。
   *  分からなければ 0 */
  declaredSize(u8: Uint8Array, cand: number, version: string): number {
    const S = cand + 4;
    const read = (back: number) => {
      if (S - back < 0 || S - back + 4 > u8.length) return 0;
      const L = (u8[S - back] | (u8[S - back + 1] << 8) | (u8[S - back + 2] << 16) | (u8[S - back + 3] << 24)) >>> 0;
      // 差分の 1 組は 4〜36 バイトなので、残りの組の数 n に対して 4n バイト以上がファイルに残っていなければならない
      return L >= ROW && L % ROW === 0 && L <= DCZ_DECLARED_BYTES && (L / ROW - 1) * 4 <= u8.length - S - ROW ? L : 0;
    };
    const known = DCZ_SIZE_BACK[version];
    if (known) return read(known);
    for (const back of [152, 154, 162]) {
      const L = read(back);
      if (!L) continue;
      const { end } = DczReader.unpack(u8, cand, Math.min(L, DCZ_EXPANDED_BYTES));
      if (DczReader.settingsAt(u8, end + 10)) return L;
    }
    return 0;
  },
  /** 【追加 0.1361】本体の後ろ (表示の設定の後) に入っている画像 (JPEG)。番号の順 (1 から) に返す。
   *  見本 03・04 は 1 枚で、EOI (FF D9) の後は 0 が並んでファイルが終わる。2 枚以上の区切りは見本が無く、
   *  EOI の後に 0 が 4 バイト以上続く所 (またはファイルの終わり) を 1 枚の終わりと見る (推測) */
  images(u8: Uint8Array, from: number): Uint8Array[] {
    const found: { at: number; data: Uint8Array }[] = [];
    let i = Math.max(0, from);
    while (found.length < DCZ_IMAGES) {
      let s = -1, bmp = 0;
      for (let k = i; k + 3 <= u8.length; k++) {
        if (u8[k] === 0xff && u8[k + 1] === 0xd8 && u8[k + 2] === 0xff) { s = k; break; }
        const l = bmpLen(u8, k);
        if (l) { s = k; bmp = l; break; }
      }
      if (s < 0) break;
      if (bmp) { found.push({ at: s, data: u8.slice(s, s + bmp) }); i = s + bmp; continue; }
      // 【追加 0.13051】区分をたどって終わりを決め、たどれないときだけ FF D9 の後の 0 で見分ける。MPF の索引があれば控えの画像まで
      let e = u8.length;
      const walked = jpegEnd(u8, s);
      if (walked !== null) e = walked;
      else {
        for (let k = s + 3; k + 2 <= u8.length; k++) {
          if (u8[k] !== 0xff || u8[k + 1] !== 0xd9) continue;
          let z = k + 2;
          while (z < u8.length && z < k + 6 && u8[z] === 0) z++;
          if (z === u8.length || z === k + 6) { e = k + 2; break; }
        }
      }
      e = Math.max(e, mpfEnd(u8, s) ?? 0);
      found.push({ at: s, data: u8.slice(s, e) });
      i = e;
    }
    // 【追加 0.1362】貼り付けた表など (OLE) の見た目の WMF。「u32 0、u32 8、幅、高さ (0.01 mm)、4 バイト」の後に
    //   WMF (01 00 09 00 00 03、7 バイト目から u32 の大きさ (2 バイト単位)) が続く (見本 p1-7・9・11。DynaCAD に読み込んだ Excel の表)。
    //   描く側 (app の sxf-raster) が読めるよう、一太郎・RTF と同じ「METAFILE」の 48 バイトの頭を付ける (32 = 写像の種類 8、36・40 = 幅・高さ)
    const rd = (k: number) => (u8[k] | (u8[k + 1] << 8) | (u8[k + 2] << 16) | (u8[k + 3] << 24)) >>> 0;
    for (let k = Math.max(0, from) + 20; k + 18 <= u8.length && found.length < DCZ_IMAGES; k++) {
      if (u8[k] !== 1 || u8[k + 1] !== 0 || u8[k + 2] !== 9 || u8[k + 3] !== 0 || u8[k + 4] !== 0 || u8[k + 5] !== 3) continue;
      if (rd(k - 20) !== 0 || rd(k - 16) !== 8) continue;
      const w = rd(k - 12), h = rd(k - 8), size = rd(k + 6) * 2;
      if (!(w > 0 && h > 0) || size < 18 || k + size > u8.length) continue;
      found.push({ at: k, data: DczReader.wrapWmf(u8.subarray(k, k + size), w, h) });
      k += size - 1;
    }
    return found.sort((a, b) => a.at - b.at).slice(0, DCZ_IMAGES).map(f => f.data);
  },

  /** 【追加 0.1362】WMF に一太郎・RTF と同じ「METAFILE」の 48 バイトの頭を付ける (32 = 写像の種類 8 (MM_ANISOTROPIC)、36・40 = 幅・高さ (0.01 mm)) */
  wrapWmf(body0: Uint8Array, w: number, h: number): Uint8Array {
    // 【変更 0.3351】Excel の表は先頭に EMF を包んだ注釈 (WMFC) が付き、描く側 (Jtd.wmfSvg) はそれがあると読まない。
    //   注釈を外して WMF の命令で描く (RTF と同じ。見本 p7-50 の寸法表はこれまで青い枠だけだった)
    const body = splitWmfc(body0).wmf;
    const wrap = new Uint8Array(48 + body.length);
    wrap.set([0x4d, 0x45, 0x54, 0x41, 0x46, 0x49, 0x4c, 0x45]);   // METAFILE
    const dv = new DataView(wrap.buffer);
    dv.setUint32(32, 8, true);
    dv.setUint32(36, w, true);
    dv.setUint32(40, h, true);
    wrap.set(body, 48);
    return wrap;
  },
  /** 【追加 0.1362】貼り付けた OLE の物 (Excel の表など) の見た目。本体の後ろに「01 80 00 01、u16 0、u16 番号」の頭と OLE の複合文書
   *  (D0 CF 11 E0 …) が番号の順に並び、その後ろに「u32 2、u32 0、幅、高さ (0.01 mm)、4 バイト」+ WMF の見た目が続く (見本 p1-11)。
   *  番号 → METAFILE の頭を付けた WMF */
  /** 【追加 0.3351】end の直前が MFC の CArchive の新しい型の印「FF FF、u16 版、u16 長さ、型の名前 (英数字)」か */
  isOleClassName(u8: Uint8Array, end: number): boolean {
    for (let len = 1; len <= 64; len++) {
      const s = end - len;
      if (s < 6) return false;
      const c = u8[s + len - 1];
      if (!((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f)) return false;
      if ((u8[s - 2] | (u8[s - 1] << 8)) === len && u8[s - 6] === 0xff && u8[s - 5] === 0xff) {
        for (let i = s; i < end; i++) { const b = u8[i]; if (!((b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || b === 0x5f)) return false; }
        return true;
      }
    }
    return false;
  },
  // 本体の後ろに埋め込んだ OLE の部品 (複合文書の印 D0 CF 11 E0 で始まる) を探し、番号 → 中の画像のバイト列の表にする
  oleImages(u8: Uint8Array, from: number): Map<number, Uint8Array> {
    const rd = (k: number) => (u8[k] | (u8[k + 1] << 8) | (u8[k + 2] << 16) | (u8[k + 3] << 24)) >>> 0;
    const heads: { at: number }[] = [];
    for (let k = Math.max(0, from) + 24; k + 8 <= u8.length && heads.length < DCZ_IMAGES * 4; k++) {
      if (u8[k] !== 0xd0 || u8[k + 1] !== 0xcf || u8[k + 2] !== 0x11 || u8[k + 3] !== 0xe0) continue;
      // 【変更 0.3351】頭の 2 バイトは MFC の CArchive の型の印。2 つ目からは「01 80」(1 番目の型の参照) だが、最初の物は
      //   その 2 バイトの代わりに「FF FF、u16 0、u16 16、CDynaCADCntrItem」(型の名前そのもの) が入る (見本 p7-50)。
      //   これまでは最初の物を見落としていた
      if (u8[k - 22] !== 0x00 || u8[k - 21] !== 0x01) continue;
      if (!(u8[k - 24] === 0x01 && u8[k - 23] === 0x80) && !DczReader.isOleClassName(u8, k - 22)) continue;
      heads.push({ at: k });
    }
    // 【変更 0.3351】0x96 の番号は物の並びの順 (1 から)。頭の u16 (頭の 18 バイト前) は消した物の番号を詰めない通し番号で、
    //   消した物があるとずれる (p1-11 は 15、p7-50 は 12・13 が無い。DynaCAD ビューアの表と比べて確かめた)。これまではその u16 で引いていた
    const out = new Map<number, Uint8Array>();
    heads.forEach((hd, j) => {
      const until = j + 1 < heads.length ? heads[j + 1].at : u8.length;
      const pres = olePresentation(u8.slice(hd.at, until));
      if (pres) {
        if (out.size < DCZ_IMAGES) { const data = DczReader.wrapWmf(pres.wmf, pres.w, pres.h); if (pres.icon) OLE_ICONS.set(data, [pres.w / 100, pres.h / 100]); out.set(j + 1, data); }
        return;
      }
      let pick: [number, number, number, number] | null = null;   // 見た目の図: 決まった頭のそろった物、無ければ最初の物
      for (let k = hd.at + 20; k + 18 <= until; k++) {
        if (u8[k] !== 1 || u8[k + 1] !== 0 || u8[k + 2] !== 9 || u8[k + 3] !== 0 || u8[k + 4] !== 0 || u8[k + 5] !== 3) continue;
        if (rd(k - 20) !== 2 || rd(k - 16) !== 0) continue;
        const w = rd(k - 12), h = rd(k - 8), size = rd(k + 6) * 2;
        if (!(w > 0 && h > 0) || size < 18 || k + size > u8.length) continue;
        const full = k >= hd.at + 24 && rd(k - 24) === 0xffffffff && rd(k - 4) === size;
        if (full || !pick) pick = [k, size, w, h];
        if (full) break;
      }
      if (pick && !out.has(j + 1) && out.size < DCZ_IMAGES) out.set(j + 1, DczReader.wrapWmf(u8.subarray(pick[0], pick[0] + pick[1]), pick[2], pick[3]));
    });
    return out;
  },

  /** 本体の後ろの「画面設定」(Shift_JIS) があるか */
  settingsAt(u8: Uint8Array, at: number): boolean {
    const key = [0x89, 0xe6, 0x96, 0xca, 0x90, 0xdd, 0x92, 0xe8];
    if (at < 0 || at + key.length > u8.length) return false;
    for (let k = 0; k < key.length; k++) if (u8[at + k] !== key[k]) return false;
    return true;
  },
  /** 座標のまともな図形の見出しの数 (始まりの候補を選ぶ) */
  score(dv: DataView, rows: number): number {
    let s = 0;
    for (let r = 0; r < rows && r < 4000; r++) {
      const o = r * ROW;
      if (!(dv.getUint8(o + 3) & 0x80) || dv.getUint8(o + 5) || dv.getUint8(o + 6) || dv.getUint8(o + 7)) continue;
      const x = dv.getFloat64(o + 16, true), y = dv.getFloat64(o + 24, true);
      if (Math.abs(x) < DCZ_SANE_COORD && Math.abs(y) < DCZ_SANE_COORD) s++;
    }
    return s;
  },
  /** 【追加 0.1676】色の表 (256 色) と背景の色。DynaCAD ビューアで見本 13 個を開いて色を突き合わせて分かった形:
   *    「77 BB BB 00」の後に R G B 0 で 256 色、続けて「66 BB CC 00、FF 55 88 00、背景、?、77 BB BB 00」。
   *  ペン n (1〜255) は表の n − 1 番目。版 12〜21 の多くは 16 色の組が 16 回並ぶ形 (1〜16 は黒・赤・緑・青 …) だが、
   *  17 番より後に図面ごとの色がある (p7-4 の 18 = 緑、19 = 青)。版 7・9 と版 16 の一部は AutoCAD の色番号と同じ並び
   *  (1 = 赤、2 = 黄、3 = 緑、4 = 水色、5 = 青、6 = 赤紫、7 = 白か黒) で、Kikai の青い線はペン 5 だった。
   *  背景は図面ごとに違い (黒・白・薄い黄色 FFFFEE)、DynaCAD ビューアの画面の地の色と合う。見本 199 個すべてにこの形がある */
  palette(u8: Uint8Array, end: number): { colors: number[][]; background: number[] } | null {
    const lim = Math.min(end, u8.length) - (4 + 1024 + 20);
    for (let i = 0x400; i <= lim; i++) {
      if (u8[i] !== 0x77 || u8[i + 1] !== 0xbb || u8[i + 2] !== 0xbb || u8[i + 3] !== 0) continue;
      const t = i + 4 + 1024;
      if (u8[t] !== 0x66 || u8[t + 1] !== 0xbb || u8[t + 2] !== 0xcc || u8[t + 3] !== 0 || u8[t + 4] !== 0xff || u8[t + 5] !== 0x55 || u8[t + 6] !== 0x88 || u8[t + 7] !== 0) continue;
      const colors: number[][] = [];
      for (let k = 0; k < 256; k++) colors.push([u8[i + 4 + k * 4], u8[i + 5 + k * 4], u8[i + 6 + k * 4]]);
      return { colors, background: [u8[t + 8], u8[t + 9], u8[t + 10]] };
    }
    return null;
  },
  /** ペンの色 16 色 (黒・赤・緑・青の並びを探す。見つからなければ既定)。【変更 0.1676】色の表 (palette) が無いときだけ使う。
   *  0.1675 までは常にこれで、版 7・9 の AutoCAD の並びの表を読めず既定の並びにしていた (Kikai の青が黄に、04-A-1 の黒が水色に)。
   *  また 016 では表より前の別の所に同じ並びがあり、そこを表として読んで全体が青くなっていた */
  pens(u8: Uint8Array, end: number): number[][] {
    const key = [0, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff];
    for (let i = 0x400; i + 64 <= end; i++) {
      let ok = true;
      for (let k = 0; k < key.length && ok; k++) if (u8[i + k] !== key[k]) ok = false;
      if (!ok) continue;
      const pens: number[][] = [];
      for (let k = 0; k < 16; k++) pens.push([u8[i + k * 4 + 1], u8[i + k * 4 + 2], u8[i + k * 4 + 3]]);
      return pens;
    }
    return DEFAULT_PENS;
  },

  /** 【追加 0.1343】線種の表。1 件 0x157 バイトで、名前の 0x58 バイト前に u32 (最初の件は件数)、0x54 バイト前から
   *  実線と空きの長さ (0.1 mm、double、0 で終わる、最大 10)、4 バイト前に画面用のビットの並び。
   *  最初の名前 (「破線」で始まる) を手がかりに探す。番号は 1 = 実線、2 = 表の 1 件目 … (255 = レイヤのとおり)。
   *  戻り値は線種の名前 (DCZ_<番号>) → DXF と同じ形の長さ (mm、空きは負) */
  lineTypes(u8: Uint8Array, end: number): { names: Record<number, string>; patterns: Record<string, number[]> } {
    const names: Record<number, string> = {}, patterns: Record<string, number[]> = {};
    const key = [0x94, 0x6a, 0x90, 0xfc];   // 「破線」(Shift_JIS)
    let e0 = -1;
    for (let i = 0x400 + 0x58; i + 4 <= end && e0 < 0; i++) {
      if (u8[i] === key[0] && u8[i + 1] === key[1] && u8[i + 2] === key[2] && u8[i + 3] === key[3]) e0 = i;
    }
    if (e0 < 0) return { names, patterns };
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const count = dv.getUint32(e0 - 0x58, true);
    if (!(count >= 1 && count <= DCZ_LINE_TYPES)) return { names, patterns };
    const sjis = new TextDecoder('shift_jis');
    for (let k = 0; k < count; k++) {
      const e = e0 + k * 0x157;
      if (e + 32 > end) break;
      let z = e;
      while (z < e + 32 && u8[z] !== 0) z++;
      const name = sjis.decode(u8.subarray(e, z)).trim();
      const segs: number[] = [];
      for (let j = 0; j < 10; j++) {
        const v = dv.getFloat64(e - 0x54 + j * 8, true);
        if (!(v > 0 && v < DCZ_SANE_COORD)) break;
        segs.push((j % 2 ? -v : v) / 10);
      }
      if (!name || segs.length < 2) continue;
      if (segs.length % 2) segs.push(segs[1]);   // 奇数個なら最後の空きを 1 つ目の空きと同じにする
      const id = 'DCZ_' + (k + 2);
      names[k + 2] = name;
      patterns[id] = segs;
    }
    return { names, patterns };
  },

  // DynaCAD の図面を読む: 見出し → 本体 (圧縮と行ごとの XOR) を戻す → 行の表を読む (レイヤ・部品・まとまり・画像) → 図形にする → 開く範囲を用紙に合わせる
  parse(buffer: ArrayBuffer, _fileName?: string): CadDocument {
    const u8 = new Uint8Array(buffer);
    if (!DczReader.isDcz(u8)) throw new FormatError('DynaCAD の図面 (先頭が「DynaCAD」) ではありません');
    const head = DczReader.header(u8);
    const cands = DczReader.candidates(u8);
    if (!cands.length) throw new FormatError('DynaCAD の図面の本体 (図形の並び) が見つかりません');
    // 【変更 0.1343】戻した後の大きさが書いてある候補を選ぶ (それが 1 つならそれ)。無ければ 0.1342 のとおり、
    //   候補ごとに先頭だけ戻して比べ、よい方を最後まで戻す
    const sizes = cands.map(c => DczReader.declaredSize(u8, c, head.version));
    const withSize = cands.filter((_, k) => sizes[k] > 0);
    const pool = withSize.length ? withSize : cands;
    let best = pool[0], bestScore = -1;
    if (pool.length > 1) {
      for (const c of pool) {
        const t = DczReader.unpack(u8.subarray(0, Math.min(u8.length, c + 4000 * ROW)), c, 4000 * ROW).data;
        const sc = DczReader.score(new DataView(t.buffer, t.byteOffset, t.byteLength), t.length / ROW);
        if (sc > bestScore) { bestScore = sc; best = c; }
      }
    }
    const declared = sizes[cands.indexOf(best)];
    const { data, truncated, end: bodyEnd } = DczReader.unpack(u8, best, declared ? Math.min(declared, DCZ_EXPANDED_BYTES) : DCZ_EXPANDED_BYTES);
    // 書いてある大きさで止めたとき (後ろに設定や画像が続く) は打ち切りではない
    if (declared > DCZ_EXPANDED_BYTES || (truncated && !(declared && data.length === declared))) ParseWarn.skip('図形の本体', new Error('戻した大きさが上限を超えたので途中まで読んだ'));
    // 【変更 0.10911】本体と同じく「途中で切れている」と知らせる (0.9631 で本体だけ cut にしたので、比べる試験がときどき食い違った)
    else if (declared && data.length < declared) ParseWarn.cut('図形の本体', new Error('ファイルが途中で切れている (書いてある大きさ ' + declared + '、戻せたのは ' + data.length + ')'));
    // 【変更 0.1692】本体の行を読む小道具・表の読み取り・図形にする所を、この下の関数 (dczRows・readLayers・readLayerSections・
    //   readPartTable・findGroupTable・listRecords・reachGroups・assignParts・readImageNames・dczEmitter) に分けた
    //   (5 回目のリファクタリング。0.1691 までは 571 行の 1 つの関数。中身は字下げ以外そのまま)
    // 【追加 0.3441】壊れた所の後ろを読み直す (dczRepair)
    const fix = dczRepair(data);
    if (fix.fixes) ParseWarn.skip('図形の本体', new Error('壊れた所を ' + fix.fixes + ' か所見つけ、その後ろを読み直した (' + fix.rows.map(r => r + ' 行目').join('・') + '。読めなかった ' + fix.dropped + ' 行は描かない)'));
    const rows = dczRows(data);
    const { nRows } = rows;
    const { layerNames, layerPens, layerLts, layerShown, layerUnused } = readLayers(rows);
    // 【変更 0.1676】色は 256 色の表から (palette)。無いときは 0.1675 までの 16 色
    const pal = DczReader.palette(u8, best);
    const pens = pal ? pal.colors : DczReader.pens(u8, best);
    const lt = DczReader.lineTypes(u8, best);
    /** 線種の番号 → 名前 (実線・レイヤのとおり・表に無い番号は '') */
    const ltName = (n: number) => (lt.names[n] ? 'DCZ_' + n : '');
    const color = (pen: number) => {
      if (!pen) return CadColor.byIndex(7);
      let c = pens[(Math.max(1, pen) - 1) % pens.length] || [0, 0, 0];
      if (!pal) return (c[0] === 0 && c[1] === 0 && c[2] === 0) || (c[0] === 255 && c[1] === 255 && c[2] === 255) ? CadColor.byIndex(7) : new CadColor(CadColor.RGB, c[0], c[1], c[2]);
      if (c.every((v, k) => v === pal.background[k])) c = Math.max(...pal.background) <= 128 ? [255, 255, 255] : [0, 0, 0];
      const out = new CadColor(CadColor.RGB, c[0], c[1], c[2]);
      out.asIs = true;
      return out;
    };
    const layers: Record<string, CadLayer> = {};
    const NO_LAYER = '(レイヤ無し)';
    const layerOf = (n: number) => {
      const name = n >= 1 && n <= layerNames.length ? n + ' ' + layerNames[n - 1] : NO_LAYER;
      if (!layers[name]) {
        const col = n >= 1 && n <= layerNames.length ? color(layerPens[n - 1]) : CadColor.byIndex(7);
        Object.defineProperty(layers, name, { value: new CadLayer(name, col, n >= 1 && n <= layerNames.length ? layerShown[n - 1] : true, true, n >= 1 && n <= layerNames.length ? ltName(layerLts[n - 1]) : '', -1.0), enumerable: true, writable: true, configurable: true });
      }
      return name;
    };
    layerNames.forEach((_, k) => { if (head.version === '7' || !layerUnused[k]) layerOf(k + 1); });
    const { secLayer, secRows } = readLayerSections(rows);
    // ---- 図形を並べる ----
    const meta: DczMeta = { version: head.version, title: head.title, start: best, rows: nRows, declared, settings: DczReader.settingsAt(u8, bodyEnd + 10), truncated, counts: {}, ignored: {}, layers: layerNames, parts: 0, inserts: 0, insertsDrawn: 0, images: 0, hidden: 0, extraRows: 0, layerRows: secRows, hiddenLayers: 0, groups: 0, groupsDrawn: 0, partFile: DczReader.isPartFile(u8), subViews: 0, background: pal ? '#' + pal.background.map(v => v.toString(16).padStart(2, '0')).join('') : '' };
    const grp = findGroupTable(rows);
    if (grp) meta.groups = grp.starts.length;
    const groupOf = groupIndex(grp);
    const recs = listRecords(rows, grp, meta);
    const { defs, defsEnd, byNo, rowsAll } = readPartTable(rows);
    // 【追加 0.6732】部品の番号 (1 から) → defs の位置
    const defAt = (no: number) => byNo ? (byNo[no - 1] ?? -1) : no - 1;
    meta.parts = defs.length;
    // 【変更 0.10911】部品のファイル (.pzd) は部品の中身をその場に描くので、部分図の中身と見ない (0.4501〜0.10910 は版 7 の .pzd の中身を
    //   部分図の中身として描かず、「描ける図形が見つかりません」で開けないものがあった)
    meta.subViews = dczMarkSubViews(rows, recs, defs, head.version, meta.partFile);   // 【追加 0.4501】
    // 【変更 0.6733】部品の中身を先に決める (部品の中のまとまりへの参照は、その場ではなく部品を置いた所に描く)
    assignParts(rows, recs, defs, defsEnd, meta.partFile, defAt, rowsAll);
    viaPlaced(rows, recs, defs, defAt);
    // 【追加 0.13051】置く記録の無い部分図: 版 21 は中身を描く。"Viewport-…" が 2 つなら、先にある方を最後に描く
    const views = head.version !== '7' && !meta.partFile ? unplacedViews(rows, recs, defs, defsEnd, byNo, rowsAll) : [];
    if (head.version === '21') for (const v of views) for (const rec of recs) if (rec.r >= v.from && rec.r < v.end) rec.part = false;
    if (!meta.partFile) unplacedParts(rows, recs, defs, defsEnd, byNo, rowsAll, views);
    const shift = meta.partFile ? [] : sheets(rows, recs, defs, defsEnd, byNo, rowsAll);
    const vp = views.filter(v => 'Viewport'.split('').every((c, k) => rows.B(v.head, 8 + k) === c.charCodeAt(0)) && recs.some(rec => !rec.part && rec.r >= v.from && rec.r < v.end));
    const { reached, owner, members } = reachGroups(rows, grp, groupOf, recs, meta);
    const imgNames = readImageNames(rows, recs);
    const imgData = recs.some(rec => rec.t === 0x97 && !rec.hidden) ? DczReader.images(u8, bodyEnd + 10) : [];
    const oleData = recs.some(rec => rec.t === 0x96 && !rec.hidden) ? DczReader.oleImages(u8, bodyEnd + 10) : new Map<number, Uint8Array>();
    const rasters: SxfRaster[] = [];

    const { ents, under, pasted, fills, levelFill, left, emit, drawInsert } = dczEmitter({ rows, meta, layers, layerOf, color, ltName, secLayer, groupOf, owner, members, imgNames, imgData, oleData, rasters, defs, defAt, layerPens });
    let recNo = 0;
    for (const rec of recs) {
      if ((++recNo & 0xfff) === 0) ParseProgress.report(0.6 + 0.4 * recNo / recs.length);   // 【追加 0.1772】図形にする所を残りの 4 割
      if (left() <= 0) { ParseWarn.skip('図形', new Error('図形の数が上限 (' + CAD_EXPAND_DOC_ENTITIES.toLocaleString('ja-JP') + ') を超えたので読むのをやめた')); break; }
      if (rec.part || rec.sub) continue;   // 【変更 0.4501】版 7 の部分図の中身 (sub) も描かない
      if (rec.hidden) { meta.hidden++; continue; }
      { const g = groupOf(rec.r); if (g && !reached.has(g)) continue; }   // 【追加 0.1677】どこからも指されないまとまり
      try {
        const mv = shift.find(s => rec.r >= s.from && rec.r < s.end);   // サブシートの中身は移動量だけ動かす
        if (rec.t === 0x10) { drawInsert(rec.r, rec.n, mv); continue; }
        if (!emit(rec.t, rec.r, rec.n, mv ? (p: Point2D) => new Point2D(p.x + mv.dx, p.y + mv.dy) : null, 1, 0)) {
          const key = rec.t.toString(16).padStart(2, '0');
          meta.ignored[key] = (meta.ignored[key] || 0) + 1;
        }
      } catch (err) {
        ParseWarn.skip(rec.r + ' 行目 (種類 ' + rec.t.toString(16) + ')', err);
      }
    }
    const merged: CadEntity[] = [];
    let at = 0;
    for (const f of fills) { while (at < f.at) merged.push(ents[at++]); merged.push(f.e); }
    while (at < ents.length) merged.push(ents[at++]);
    const inOrder = pasted.concat(under, merged);
    const front = vp.slice(0, -1).reverse();   // ファイルの逆順に上へ描く
    const viewOf = (e: CadEntity) => { const r = Number(e.properties().handle.slice(1)); return front.findIndex(v => r >= v.from && r < v.end); };
    const all = inOrder.filter(e => viewOf(e) < 0).concat(front.flatMap((_, k) => inOrder.filter(e => viewOf(e) === k)));
    // 【変更 0.6212】図形の記録が 1 つも無い (消した図形だけの) 図面は、空の図面として開く (本体の画面が「図形が 1 つもありません」と案内する)。
    //   0.6211 までは「ファイルが壊れているか、形式が違う」と出ていた (作者の見本の 2 つ。縮小画像も白い、新しく作っただけの図面と設定の雛形)。
    //   記録があるのに描けるものが無いとき (部品の中身だけなど) は、今までどおり読み違いの疑いとして読めないことにする
    if (!all.length && !levelFill.unseen && !recs.every(rec => rec.hidden)) throw new FormatError('DynaCAD の図面に描ける図形 (線・円・文字など) が見つかりません');
    const doc = new CadDocument(new CadHeader({}), layers, {}, all, [], lt.patterns);   // 【変更 0.1343】線種の表
    doc._dcz = meta;
    if (head.version !== '7' || levelFill.on) doc._drawOrder = true;   // 【追加 0.13051】
    if (rasters.length) doc._sxfRasters = rasters;   // 【追加 0.1361】SXF・JWW のラスタと同じ経路で描く (app の formats/cad/sxf-raster)
    doc._boundsSkipHidden = true;   // 【追加 0.1362】表示しないレイヤ (DEFPOINTS など) の図形は全体の範囲に入れない
    // 【追加 0.1781】用紙 (縮小画像の直後の記録) を原点の中心に置いた範囲で開く。DynaCAD の縮小画像はこの範囲を描いたもので、
    //   用紙の外に並べた写しは入らない (02_施工ステップ2 は縮小画像が 1 枚、全体の範囲では 5 枚)。用紙を原点から離して置いた図面も
    //   あるので、縮小画像と見比べて用紙が図形全体に負けたときは 0.1780 までどおり全体の範囲で開く (左下を原点に置いた用紙が
//   はっきり合うときはそれ)。用紙の外の図形も消さずに描く
    const pp = dczPaper(u8);
    if (pp) {
      const paper = new Bounds2D(-pp.width / 2, -pp.height / 2, pp.width / 2, pp.height / 2);
      let ext: Bounds2D | null = null;
      try { ext = doc.effectiveBounds(); } catch { ext = null; }
      if (ext && CadDocument.finiteBounds(ext)) {
        const th = dczThumbnail(u8);
        const sc = th ? dczPaperScore(th, all, paper, ext) : null;
        meta.paper = { width: pp.width, height: pp.height, score: sc, used: dczPickPaper(sc, paper, ext) };
        const win = meta.paper.used === 'corner' ? new Bounds2D(0, 0, pp.width, pp.height) : paper;
        if (meta.paper.used) doc._paperLayouts.push(new PaperLayout([], win, win, [], pp.width, pp.height, 0));
      }
    }
    return doc;
  }
};

// -------------------------------------------------------------------------------------------------
// 【追加 0.3441】壊れた所の後ろを読み直す (DynaCAD の本体の 1 バイトの壊れで図面全体が描けなくなっていた。26 回目のレビューの「指摘にしなかったもの」)
//   本体は「行ごとの XOR」で戻すので、どこかの行が 1 つ違うと、その列はその行から後ろの全部の行で同じ値 (δ) だけずれる。
//   0 の省略の印 (4 バイト) が壊れたときは数十行で読む位置が自然に揃い直すが、揃うまでの間に読んだ行のずれが、後ろの全部の行に
//   列ごとの一定の XOR として残る (見本 10 個で 1 バイトずつ 400 回壊して確かめた。揃い直すまで 0〜267 組)。
//   そこで、ほとんど 0 の列 (見出しの 1・2・6・7 バイト目など) が、ある行から後ろずっと同じ 0 でない値になっている所を探し、
//   その行から後ろの全部の列を、前の行々と値の分布が合う XOR で戻す。揃い直すまでの間の行 (でたらめ) は 0 にして読まない。
//   壊れていない図面では何もしない (列が後ろずっと 0 でない一定の値になることは無い。見本 310 個で確かめた)
// -------------------------------------------------------------------------------------------------
const REPAIR_ZERO = [1, 2, 6, 7, 3, 5, 9, 10, 11, 13, 14, 15, 4, 8, 12];   // 0 の多い列 (見本で 6〜10 割が 0)
const REPAIR_STRICT = [1, 2, 6, 7];   // ほとんど必ず 0 の列 (見本で 97〜100 %)
const REPAIR_MAX = 8;
const DCZ_REPAIR_TAIL = 256;   // 本体の終わりから、この行数の中は直さない
const dczTypeOk = (t: number) => t === 0x10 || (t >= 0x80 && t <= 0xa5);
// 図形の種類ごとの記録の行の数 (見本 10 個の 4 万件で決まっていたもの。0 は 4 行以上ならどれでも)
/** 矢印の線の矢じりの長さ: 外形が 2 点の範囲より外へ出ていれば、外形に収まる一番大きい長さ (線の半分まで)。分からなければ 2.8 と線の 1/4 の小さい方 */
function arrowSize(tip: Point2D, end: Point2D, a: Point2D | null, b: Point2D | null, half: number): number {
  const l = Math.hypot(end.x - tip.x, end.y - tip.y), ux = (end.x - tip.x) / l, uy = (end.y - tip.y) / l, e = l * 1e-6;
  const other = Math.min(2.8, l / 4);
  if (!a || !b) return other;
  if (!(a.x < Math.min(tip.x, end.x) - e || a.y < Math.min(tip.y, end.y) - e || b.x > Math.max(tip.x, end.x) + e || b.y > Math.max(tip.y, end.y) + e)) return other;
  let fit = Infinity;
  for (const sgn of [1, -1]) {
    const c = Math.cos(sgn * half), s = Math.sin(sgn * half);
    for (const [w, at, lo, hi] of [[ux * c - uy * s, tip.x, a.x, b.x], [ux * s + uy * c, tip.y, a.y, b.y]] as const) {
      if (w > 1e-9) fit = Math.min(fit, (hi - at) / w); else if (w < -1e-9) fit = Math.min(fit, (lo - at) / w);
    }
  }
  return fit > e && Number.isFinite(fit) ? Math.min(fit, l / 2) : other;
}
/** 点を順に全部通る開いた曲線 (弦の長さを媒介変数にした 3 次スプライン。両端の 2 階の傾きは 0) の折れ線の点 */
function openSpline(v: Point2D[]): Point2D[] {
  const n = v.length;
  if (n < 3) return v;
  const h = v.slice(1).map((b, i) => { const a = v[i]!; return Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)); });
  const c = new Array<number>(n).fill(0), mx = new Array<number>(n).fill(0), my = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const dx = 6 * ((v[i + 1]!.x - v[i]!.x) / h[i]! - (v[i]!.x - v[i - 1]!.x) / h[i - 1]!);
    const dy = 6 * ((v[i + 1]!.y - v[i]!.y) / h[i]! - (v[i]!.y - v[i - 1]!.y) / h[i - 1]!);
    const d = 2 * (h[i - 1]! + h[i]!) - h[i - 1]! * c[i - 1]!;
    c[i] = h[i]! / d; mx[i] = (dx - h[i - 1]! * mx[i - 1]!) / d; my[i] = (dy - h[i - 1]! * my[i - 1]!) / d;
  }
  for (let i = n - 2; i > 0; i--) { mx[i] = mx[i]! - c[i]! * mx[i + 1]!; my[i] = my[i]! - c[i]! * my[i + 1]!; }
  const steps = Math.min(16, Math.max(2, Math.floor(4096 / n))), out: Point2D[] = [];
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < steps; k++) {
      const b = k / steps, a = 1 - b, ca = a * a * a - a, cb = b * b * b - b, w = h[i]! * h[i]! / 6;
      out.push(new Point2D(a * v[i]!.x + b * v[i + 1]!.x + (ca * mx[i]! + cb * mx[i + 1]!) * w, a * v[i]!.y + b * v[i + 1]!.y + (ca * my[i]! + cb * my[i + 1]!) * w));
    }
  }
  out.push(v[n - 1]!);
  return out;
}
/** 点を順に全部通る閉じた曲線 (弦の長さを目安にした周期 3 次スプライン) の折れ線の点 */
function closedSpline(v: Point2D[]): Point2D[] {
  const n = v.length;
  const h = v.map((a, i) => { const b = v[(i + 1) % n]!; return Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)); });
  const mx = new Array<number>(n).fill(0), my = new Array<number>(n).fill(0);
  for (let it = 0; it < 40; it++) for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const dx = 6 * ((v[q]!.x - v[i]!.x) / h[i]! - (v[i]!.x - v[p]!.x) / h[p]!);
    const dy = 6 * ((v[q]!.y - v[i]!.y) / h[i]! - (v[i]!.y - v[p]!.y) / h[p]!);
    const d = 2 * (h[p]! + h[i]!);
    mx[i] = (dx - h[p]! * mx[p]! - h[i]! * mx[q]!) / d; my[i] = (dy - h[p]! * my[p]! - h[i]! * my[q]!) / d;
  }
  const steps = Math.min(16, Math.max(2, Math.floor(4096 / n))), out: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const q = (i + 1) % n;
    for (let k = 0; k < steps; k++) {
      const b = k / steps, a = 1 - b, ca = a * a * a - a, cb = b * b * b - b, w = h[i]! * h[i]! / 6;
      out.push(new Point2D(a * v[i]!.x + b * v[q]!.x + (ca * mx[i]! + cb * mx[q]!) * w, a * v[i]!.y + b * v[q]!.y + (ca * my[i]! + cb * my[q]!) * w));
    }
  }
  return out;
}

/** 枠 (左下・左上・右上・右下) の中央に、元の大きさ (枠より大きければ収まる大きさ) の 4 隅を置く */
function centerIcon(q: Point2D[], [w, h]: [number, number]): Point2D[] {
  const [bl, tl, tr, br] = q as [Point2D, Point2D, Point2D, Point2D];
  const fw = Math.hypot(br.x - bl.x, br.y - bl.y), fh = Math.hypot(tl.x - bl.x, tl.y - bl.y);
  if (!(fw > 0 && fh > 0)) return q;
  const k = Math.min(1, fw / w, fh / h), a = w * k / fw / 2, b = h * k / fh / 2;
  const cx = (bl.x + tr.x) / 2, cy = (bl.y + tr.y) / 2, ux = (br.x - bl.x) * a, uy = (br.y - bl.y) * a, vx = (tl.x - bl.x) * b, vy = (tl.y - bl.y) * b;
  return [new Point2D(cx - ux - vx, cy - uy - vy), new Point2D(cx - ux + vx, cy - uy + vy), new Point2D(cx + ux + vx, cy + uy + vy), new Point2D(cx + ux - vx, cy + uy - vy)];
}
/** アイコンで貼った物の図 (wrapWmf の結果) → 元の大きさ (mm) */
const OLE_ICONS = new WeakMap<Uint8Array, [number, number]>();
/** 貼り付けた物を複合ファイルとして開き、流れ "\x02OlePres000" の見た目の WMF を読む。開けないときは null */
function olePresentation(obj: Uint8Array): { wmf: Uint8Array; w: number; h: number; icon: boolean } | null {
  try {
    const f = readCfb(obj.buffer as ArrayBuffer), v = f.stream('\u0002OlePres000');
    if (!v || v.length < 58 || v[40] !== 1 || v[41] !== 0 || v[42] !== 9 || v[43] !== 0 || v[44] !== 0 || v[45] !== 3) return null;
    const d = new DataView(v.buffer, v.byteOffset, v.byteLength), w = d.getUint32(28, true), h = d.getUint32(32, true), size = d.getUint32(36, true);
    if (!w || !h || size < 18 || size > v.length - 40) return null;
    return { wmf: v.slice(40, 40 + size), w, h, icon: f.has('\u0001Ole10Native') };
  } catch { return null; }
}
/** 位置 k が Windows の BMP (BM、ファイル長、0 が 4 バイト、画素の始まり、40 バイトの見出し) なら、ファイル長 (ほかは 0) */
function bmpLen(u8: Uint8Array, k: number): number {
  if (k + 54 > u8.length || u8[k] !== 0x42 || u8[k + 1] !== 0x4d) return 0;
  const d = new DataView(u8.buffer, u8.byteOffset + k, 54);
  if (d.getUint32(6, true) !== 0 || d.getUint32(14, true) !== 40) return 0;
  const size = d.getUint32(2, true), off = d.getUint32(10, true);
  return size >= 54 && size <= u8.length - k && off >= 54 && off < size ? size : 0;
}
const DCZ_TYPE_ROWS: Record<number, number[]> = { 0x81: [2, 3], 0x85: [6, 7], 0x8b: [7, 9], 0x8a: [4], 0x10: [7], 0x95: [5], 0x88: [6], 0x8c: [5], 0x96: [6], 0x97: [6], 0x8d: [8], 0x86: [5], 0x94: [7, 8], 0x82: [0], 0x83: [0], 0x8e: [0], 0x90: [0], 0x98: [0], 0x93: [0], 0x91: [0] };
const dczTypeFits = (t: number, n: number) => { const a = DCZ_TYPE_ROWS[t]; return !!a && (a[0] === 0 ? n >= 4 : a.includes(n)); };
/** 0/1 の並び on (その行が「後ろの形」か) から、前は 0・後ろは 1 にいちばん合う区切り k と、後ろの 1 の割合・前の 1 の割合 */
function dczSplit(on: Uint8Array, w: Uint8Array | null, from: number, N: number) {
  let best = -1, bestS = 0, s = 0;
  // S(k) = Σ_{r≥k} (on ? 1 : -1) を後ろから足す (重み w が 0 の行は数えない)
  for (let r = N - 1; r >= from; r--) {
    if (w && !w[r]) continue;
    s += on[r] ? 1 : -1;
    if (s > bestS) { bestS = s; best = r; }
  }
  if (best < 0) return null;
  let a = 0, an = 0, b = 0, bn = 0;
  for (let r = from; r < N; r++) { if (w && !w[r]) continue; if (r < best) { bn++; b += on[r]; } else { an++; a += on[r]; } }
  return { k: best, after: an ? a / an : 0, before: bn ? b / bn : 0, n: an };
}
/** 0 の多い列 c が、ある行から後ろずっと 0 でない同じ値 v になっているなら、その行と v (列 c → { k, v })。
 *  【変更 0.4681】列 cols を 1 度に調べる (0.4661 までは列ごとの dczZeroShift で、列の数だけ全部の行をなめ直した。結果は同じ) */
function dczZeroShifts(data: Uint8Array, N: number, cols: number[], from: number): Map<number, { k: number; v: number }> {
  const out = new Map<number, { k: number; v: number }>();
  const q = N - ((N - from) >> 4), half = from + ((N - from) >> 1);
  const z = new Uint32Array(ROW);
  for (let r = q; r < N; r++) { const o = r * ROW; for (const c of cols) if (!data[o + c]) z[c]++; }
  const live = cols.filter(c => !(z[c] * 2 > N - q));
  if (!live.length) return out;
  const cnt = new Uint32Array(ROW * 256);
  for (let r = half; r < N; r++) { const o = r * ROW; for (const c of live) cnt[c * 256 + data[o + c]]++; }
  const pick: [number, number][] = [];
  for (const c of live) {
    let v = 0, n = 0;
    for (let x = 1; x < 256; x++) if (cnt[c * 256 + x] > n) { n = cnt[c * 256 + x]; v = x; }
    if (!v || n <= cnt[c * 256] || n < 16) continue;
    pick.push([c, v]);
  }
  for (const [c, v] of pick) {
    const on = new Uint8Array(N), w = new Uint8Array(N);
    for (let r = from, o = from * ROW + c; r < N; r++, o += ROW) { const x = data[o]; if (x === v || x === 0) { w[r] = 1; on[r] = x === v ? 1 : 0; } }
    const sp = dczSplit(on, w, from, N);
    if (!sp || sp.n < 16 || sp.after < 0.8 || sp.before > 0.2) continue;
    out.set(c, { k: sp.k, v });
  }
  return out;
}
/** 見出しの行の種類 (0 列目) が、ある行から後ろずっと図形の種類でなくなっているなら、その行 */
function dczTypeShift(data: Uint8Array, N: number, from: number): number {
  // 先に後ろの 1/4 だけを見る (壊れていなければここで終わる)
  let h = 0, bad = 0;
  for (let r = N - ((N - from) >> 2); r < N; r++) { const o = r * ROW; if (data[o + 3] & 0x80) { h++; if (!dczTypeOk(data[o])) bad++; } }
  if (h < 16 || bad < h * 0.7) return -1;
  const on = new Uint8Array(N), w = new Uint8Array(N);
  for (let r = from; r < N; r++) {
    const o = r * ROW;
    if (!(data[o + 3] & 0x80)) continue;
    w[r] = 1;
    on[r] = dczTypeOk(data[o]) ? 0 : 1;
  }
  const sp = dczSplit(on, w, from, N);
  return sp && sp.n >= 16 && sp.after >= 0.8 && sp.before < 0.2 ? sp.k : -1;
}
/** 座標 (base バイト目からの double) が、ある行から後ろずっと図形の大きさとしておかしな数になっているなら、その行 (指数の 1 バイトだけが壊れたとき) */
function dczCoordShift(data: Uint8Array, N: number, base: number, from: number): number {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // 行 r の座標がおかしな数か (0 と、有限で大きさの範囲に入る数はおかしくない)
  const insane = (r: number) => { const x = dv.getFloat64(r * ROW + base, true); return x === 0 || (Number.isFinite(x) && Math.abs(x) < DCZ_SANE_COORD && Math.abs(x) > 1e-6) ? 0 : 1; };
  // 先に後ろの 1/4 だけを見る (壊れていなければここで終わる)
  let bad = 0;
  const q0 = N - ((N - from) >> 2);
  for (let r = q0; r < N; r++) bad += insane(r);
  if (N - q0 < 32 || bad < (N - q0) * 0.6) return -1;
  const on = new Uint8Array(N);
  for (let r = from; r < N; r++) on[r] = insane(r);
  const sp = dczSplit(on, null, from, N);
  return sp && sp.n >= 32 && sp.after >= 0.7 && sp.after - sp.before >= 0.45 ? sp.k : -1;
}
/** 列ごとの値の分布 (a〜b 行)。列 c の値 x の割合が [c × 256 + x] 【変更 0.4681】0.4661 までは 1 列ずつ数える dczHist */
function dczHistAll(data: Uint8Array, a: number, b: number) {
  const cnt = new Uint32Array(ROW * 256);
  for (let o = a * ROW, end = b * ROW; o < end; o += ROW) for (let c = 0; c < ROW; c++) cnt[c * 256 + data[o + c]]++;
  const h = new Float64Array(ROW * 256), n = Math.max(1, b - a);
  for (let i = 0; i < h.length; i++) h[i] = cnt[i] / n;
  return h;
}
/** k 行目から後ろの読みやすさ: 図形の種類と行の数の決まった形に合う記録で覆われる行の割合 (q) と、その記録の行のうち座標がまともな数の割合 (c) */
function dczQuality(data: Uint8Array, N: number, k: number, D: Uint8Array | null) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tmp = new Uint8Array(8), tv = new DataView(tmp.buffer);
  const b = (r: number, c: number) => data[r * ROW + c] ^ (D ? D[c] : 0);
  const dbl = (r: number, base: number) => { if (!D) return dv.getFloat64(r * ROW + base, true); for (let i = 0; i < 8; i++) tmp[i] = b(r, base + i); return tv.getFloat64(0, true); };
  const sane = (x: number) => x === 0 || (Number.isFinite(x) && Math.abs(x) < DCZ_SANE_COORD && Math.abs(x) > 1e-6);
  const end = Math.min(N, k + 65536);
  let cov = 0, rows = 0, good = 0;
  for (let r = k; r < end;) {
    const n = b(r, 4) | (b(r, 5) << 8) | (b(r, 6) << 16) | (b(r, 7) << 24);
    if ((b(r, 3) & 0x80) && n > 0 && n < 4096 && r + n <= N && dczTypeFits(b(r, 0), n)) {
      cov += n;
      for (let q = r + 1; q < r + n && q < end; q++) { rows++; if (sane(dbl(q, 16)) && sane(dbl(q, 24))) good++; }
      r += n;
    } else r++;
  }
  return { q: cov / Math.max(1, end - k), c: rows ? good / rows : 0 };
}
/** 壊れた所を探して後ろを戻す。返すのは直した所の数・0 にした (読まない) 行の数・直した所の行 */
export function dczRepair(data: Uint8Array): { fixes: number; dropped: number; rows: number[] } {
  const N = Math.floor(data.length / ROW);
  const out = { fixes: 0, dropped: 0, rows: [] as number[] };
  if (N < 64) return out;
  let from = 0;
  for (let it = 0; it < REPAIR_MAX; it++) {
    let k = -1;
    // 【変更 0.4681】15 列を 1 度に調べる (dczZeroShifts。0.4661 までは列ごとに全部の行をなめ直した)
    const zs = dczZeroShifts(data, N, REPAIR_ZERO, from);
    for (const c of REPAIR_ZERO) { const f = zs.get(c); if (f && (k < 0 || f.k < k)) k = f.k; }
    const kt = dczTypeShift(data, N, from);
    if (kt >= 0 && (k < 0 || kt < k)) k = kt;
    for (const base of [16, 24]) { const kc = dczCoordShift(data, N, base, from); if (kc >= 0 && (k < 0 || kc < k)) k = kc; }
    // 本体の終わりの数百行は図形の記録でない表 (見本 570 個のうち 4 個で、ここを壊れた所と見誤った) なので、そこは直さない
    if (k < 0 || N - k < Math.min(DCZ_REPAIR_TAIL, N >> 2)) break;
    const D = new Uint8Array(ROW);
    const b1 = Math.max(0, k - 32), b0 = from;
    const a0 = Math.min(N, k + 320);   // 揃い直すまでのでたらめな行は分布に入れない
    // 【変更 0.4681】列ごとの値の分布は、前と後ろの範囲を 1 回ずつなめて 32 列まとめて数える (R2。数える行と結果は同じ)。0.4661 までは列ごとに
    //   行を 32 バイトおきに拾って数え、43 MB の図面 (180 万行) の壊れで 32 列 × 2 × 直す回数 (8 回まで) だけ全部の行をなめ、読むのに 10〜13 秒かかった
    const hbAll = b1 - b0 >= 64 ? dczHistAll(data, b0, b1) : null;
    const haAll = dczHistAll(data, a0 < N - 16 ? a0 : k, N);
    for (let c = 0; c < ROW; c++) {
      const z = zs.get(c);
      if (z && Math.abs(z.k - k) < 400) { D[c] = z.v; continue; }
      const hb = hbAll ? hbAll.subarray(c * 256, c * 256 + 256) : null;
      const ha = haAll.subarray(c * 256, c * 256 + 256);
      const ov = (d: number) => { let s = 0; for (let x = 0; x < 256; x++) s += Math.min(hb ? hb[x] : (x === 0 ? 1 : 0), ha[x ^ d]); return s; };
      let best = 0, bestOv = ov(0);
      for (let d = 1; d < 256; d++) { const o = ov(d); if (o > bestOv) { bestOv = o; best = d; } }
      if (best && bestOv >= ov(0) + 0.1) D[c] = best;
    }
    const lo = a0 < N - 16 ? a0 : k, hi = Math.min(N, lo + 8192);
    const U = (r: number, c: number) => data[r * ROW + c] ^ D[c];
    const isH = (r: number) => (U(r, 3) & 0x80) !== 0;
    // 行の数の列 (4 バイト目): 見出しから行の数だけ進んだ所が次の見出しになる δ (記録の鎖がつながる)
    if (D[4] || zs.has(4) || it === 0) {
      const heads: number[] = [];
      for (let r = lo; r < hi; r++) if (isH(r) && !U(r, 5) && !U(r, 6) && !U(r, 7)) heads.push(r);
      const chain = (d: number) => { let n = 0; for (const r of heads) { const q = r + (data[r * ROW + 4] ^ d); if (q > r && q < N && isH(q)) n++; } return n; };
      let best = D[4], bestN = chain(D[4]);
      for (let d = 0; d < 256; d++) { const n = chain(d); if (n > bestN + heads.length * 0.05) { bestN = n; best = d; } }
      D[4] = best;
    }
    // 種類の列: 見出しの行の種類と行の数の組が、図形の種類ごとの決まった形に合う δ (種類どうしの取り違えも分かる)
    {
      const heads: number[] = [];
      for (let r = lo; r < hi; r++) if (isH(r) && !U(r, 5) && !U(r, 6) && !U(r, 7)) heads.push(r);
      const fit = (d: number) => { let n = 0; for (const r of heads) if (dczTypeFits(data[r * ROW] ^ d, U(r, 4))) n++; return n; };
      let best = D[0], bestN = fit(D[0]);
      for (let d = 0; d < 256; d++) { const n = fit(d); if (n > bestN + heads.length * 0.02) { bestN = n; best = d; } }
      D[0] = best;
    }
    // 座標 (16〜23・24〜31 バイト目の double) の上の 2 バイト: 図形の大きさとしてまともな数になり、壊れた所より前の図形の
    //   広がりに入る δ を選び直す (符号の取り違えで図面が裏返らないように)
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (const base of [16, 24]) {
      const vals: number[] = [];
      for (let r = Math.max(from, b1 - 8192); r < b1; r++) { const x = dv.getFloat64(r * ROW + base, true); if (x !== 0 && Number.isFinite(x) && Math.abs(x) < DCZ_SANE_COORD && Math.abs(x) > 1e-6) vals.push(x); }
      vals.sort((p, q) => p - q);
      const vlo = vals.length >= 32 ? vals[Math.floor(vals.length * 0.02)] : -Infinity, vhi = vals.length >= 32 ? vals[Math.floor(vals.length * 0.98)] : Infinity;
      const pad = Number.isFinite(vlo) ? (vhi - vlo) * 0.5 + 1 : 0;
      const tmp = new Uint8Array(8), tv = new DataView(tmp.buffer);
      const score = (d22: number, d23: number) => {
        let n = 0, inR = 0;
        for (let r = lo; r < hi; r++) {
          const o = r * ROW + base;
          for (let i = 0; i < 6; i++) tmp[i] = data[o + i] ^ D[base + i];
          tmp[6] = data[o + 6] ^ d22; tmp[7] = data[o + 7] ^ d23;
          const x = tv.getFloat64(0, true);
          if (x === 0 || (Number.isFinite(x) && Math.abs(x) < DCZ_SANE_COORD && Math.abs(x) > 1e-6)) { n++; if (x === 0 || (x >= vlo - pad && x <= vhi + pad)) inR++; }
        }
        return n + inR;
      };
      let b22 = D[base + 6], b23 = D[base + 7], bestN = score(b22, b23);
      for (const x23 of [0, 0x40, 0x80, 0xc0, 0x3f, 0x7f, 0xbf, 0xff, 0x01, 0x81]) for (const x22 of [0, 0x10, 0x20, 0x30, 0x40, 0x80, 0xf0, 0x08]) {
        const n = score(D[base + 6] ^ x22, D[base + 7] ^ x23);
        if (n > bestN) { bestN = n; b22 = D[base + 6] ^ x22; b23 = D[base + 7] ^ x23; }
      }
      D[base + 6] = b22; D[base + 7] = b23;
    }
    if (D.every(x => x === 0)) break;
    // 戻した方が記録として読める行が増えるときだけ戻す (壊れていない図面の後ろの表などを動かさない)
    const q0 = dczQuality(data, N, k, null), q1 = dczQuality(data, N, k, D);
    //   記録の形や座標に出ない列 (部品の番号・文字の位置など) だけが、ほとんど 0 の列としてはっきりずれているときも戻す
    const onlyZero = D.every((d, c) => !d || (c !== 8 && c !== 12 && zs.has(c) && Math.abs(zs.get(c)!.k - k) < 400));   // 8・12 バイト目は図面の後ろの方で 0 でない値が続くことがある (見本 4 個)
    const better = q1.q >= 0.5 && (q1.q >= q0.q + 0.15 || (q1.q >= q0.q - 0.02 && q1.c >= q0.c + 0.3));
    const same = onlyZero && k - from >= 256 && q1.q >= q0.q - 0.02 && q1.c >= q0.c - 0.02;   // 前に 256 行以上あって 0 の多さが分かるとき (.pzd の頭の表で見誤った)
    if (!better && !same) { from = k + Math.min(DCZ_REPAIR_TAIL, N >> 2); continue; }
    for (let r = k; r < N; r++) { const o = r * ROW; for (let c = 0; c < ROW; c++) data[o + c] ^= D[c]; }
    // 揃い直すまでの行 (戻した後も、ほとんど必ず 0 の列に 0 でない値が 2 つ以上ある行) を 0 にする
    for (let r = Math.max(from, k - 64); r < Math.min(N, k + 320); r++) {
      const o = r * ROW;
      let bad = 0;
      for (const c of REPAIR_STRICT) if (data[o + c]) bad++;
      if (bad >= 2) { data.fill(0, o, o + ROW); out.dropped++; }
    }
    out.fixes++;
    out.rows.push(k);
    from = k + 1;
  }
  return out;
}

// -------------------------------------------------------------------------------------------------
// 【追加 0.1692】DczReader.parse の中身を分けたもの (5 回目のリファクタリング。中身は 0.1691 の parse から字下げ以外そのまま)
// -------------------------------------------------------------------------------------------------
/** 1 つの記録 (見出しの行の位置 r・行の数 n・部品の中身か・表示しないか) */
interface DczRec { t: number; r: number; n: number; part: boolean; hidden: boolean; sub?: boolean; viaInsert?: boolean }   // 【追加 0.6733】viaInsert = 印の無い、配置される部品の中のまとまりへの参照 (0x20)   // 【追加 0.4501】sub = 版 7 の部分図の中身 (dczMarkSubViews)
/** まとまり (グループ) の表: 表の行 q、中身の並びの頭 base、中身の行の合計 tot、まとまりごとの始まり */
interface DczGroups { q: number; base: number; tot: number; starts: number[] }
/** 戻した本体 (32 バイトの行の並び) を読む小道具 */
interface DczRows {
  data: Uint8Array;
  nRows: number;
  U32(r: number, o: number): number;
  B(r: number, o: number): number;
  X(r: number): number;
  Y(r: number): number;
  ok(v: number): boolean;
  pt(r: number): Point2D | null;
  str(r: number, from?: number, rowsN?: number, dec?: { decode(b: Uint8Array): string }): string;
  isHead(r: number): boolean;
}

// 本体の行 (1 行 ROW バイト) を読む小道具をまとめて作る (u32・バイト・座標・文字・見出しの行か)
function dczRows(data: Uint8Array): DczRows {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const nRows = data.length / ROW;
  const U32 = (r: number, o: number) => dv.getUint32(r * ROW + o, true);
  const B = (r: number, o: number) => data[r * ROW + o];
  const X = (r: number) => dv.getFloat64(r * ROW + 16, true);
  const Y = (r: number) => dv.getFloat64(r * ROW + 24, true);
  const ok = (v: number) => Number.isFinite(v) && Math.abs(v) < 1e12;
  const pt = (r: number) => { const x = X(r), y = Y(r); return ok(x) && ok(y) ? new Point2D(x, y) : null; };
  /** r 行目の from バイト目からの文字 (Shift_JIS、NUL まで)。続きの行は 8 バイト目から 24 バイトずつ */
  const str = (r: number, from = 8, rowsN = 1, dec: { decode(b: Uint8Array): string } = SJIS_WHATWG) => {   // 【変更 0.10942】図形の字も Rust に移したのでブラウザと同じ変換で比べる
    // 【変更 0.1691】NUL で読むのをやめる (0.1690 までは行の数だけ全部を数の配列に写してから NUL を探していた)
    const rowsIn = Math.max(0, Math.min(rowsN, Math.floor(data.length / ROW) - r));
    const out = new Uint8Array(rowsIn * ROW);
    let len = 0;
    for (let k = 0; k < rowsIn; k++) {
      const s = (r + k) * ROW + (k === 0 ? from : 8), e = (r + k + 1) * ROW;
      for (let i = s; i < e; i++) { if (data[i] === 0) return dec.decode(out.subarray(0, len)); out[len++] = data[i]; }
    }
    return dec.decode(out.subarray(0, len));
  };
  const isHead = (r: number) => (B(r, 3) & 0x80) !== 0 && U32(r, 4) > 0 && U32(r, 4) < DCZ_RECORD_ROWS && r + U32(r, 4) <= nRows;
  return { data, nRows, U32, B, X, Y, ok, pt, str, isHead };
}

/** レイヤ (3 行で 1 つ) */
function readLayers({ nRows, U32, B, str }: DczRows) {
  // ---- レイヤ (最初の組。名前がまた出てきたら終わり) ----
  const layerNames: string[] = [], layerPens: number[] = [], layerLts: number[] = [], layerShown: boolean[] = [], layerUnused: boolean[] = [];
  for (let r = 0; r + 1 < nRows && r < 3 * DCZ_LAYERS; r += 3) {
    if (U32(r, 0) !== 0 || U32(r, 4) !== 3) break;
    const name = str(r + 1, 8, 1, SJIS_WHATWG).trim();
    if (layerNames.length && name && name === layerNames[0]) break;
    layerNames.push(name || 'ﾚｲﾔ' + (layerNames.length + 1));
    layerPens.push(B(r, 8));
    layerLts.push(B(r, 10));
    // 【追加 0.1362】15 バイト目の最上位ビット = 表示する (0x60 = 表示しない。DEFPOINTS・補助線など。縮小画像にも出ない)
    layerShown.push((B(r, 15) & 0x80) !== 0);
    layerUnused.push((B(r, 14) & 1) !== 0);   // 【追加 0.13051】
  }
  return { layerNames, layerPens, layerLts, layerShown, layerUnused };
}

function readLayerSections({ nRows, U32, B }: DczRows) {
  // 【追加 0.1362】レイヤの区分の表。図形はレイヤの順に並び、その前に「u32 0、行数 n、図形の行の合計」の行と
  //   n − 1 行の「0、始まり、行数、レイヤの番号 (1 から)」が置かれる (始まりは表の次の行から数え、前の行の始まり + 行数)。
  //   0.1361 までは図形の 12 バイト目をレイヤとしていたが、見本 22 個で表のレイヤと 1 つも合わない (レイヤではない)。
  //   表に無い行の図形は「レイヤ無し」にする
  const secLayer = new Int32Array(nRows);
  let secRows = 0;
  for (let q = 0; q + 1 < nRows; q++) {
    const n = U32(q, 4), tot = U32(q, 8);
    if (U32(q, 0) !== 0 || n < 2 || n > DCZ_LAYERS + 1 || tot < 1 || q + n + tot > nRows || (B(q, 3) & 0x80)) continue;
    if (!runTable({ U32 }, q, n, tot) || !layerColumn({ U32 }, q, n)) continue;
    for (let k = 1; k < n; k++) {
      const from = q + n + U32(q + k, 4), cnt = U32(q + k, 8);
      secLayer.fill(U32(q + k, 12), from, from + cnt);
    }
    secRows += tot;
    q += n + tot - 1;
  }
  return { secLayer, secRows };
}

/** 【追加 0.1771】「u32 0、行数 n、合計 tot」の頭の行 (q 行目) に続く n − 1 行が「種類、始まり、行数」の並び (始まりは 0 から前の行の
 *  始まり + 行数、行数の合計 = tot、種類は kinds のビットだけ) なら、始まりの並びを返す。レイヤの区分の表・まとまりの表・部品の中身の前の表が
 *  この形 (0.1770 までは 3 か所にそれぞれ書いていた) */
function runTable({ U32 }: Pick<DczRows, 'U32'>, q: number, n: number, tot: number, kinds = 0): number[] | null {
  const starts: number[] = [];
  let sum = 0;
  for (let k = 1; k < n; k++) {
    if (U32(q + k, 4) !== sum || (U32(q + k, 0) & ~kinds) !== 0) return null;
    starts.push(sum); sum += U32(q + k, 8);
  }
  return sum === tot ? starts : null;
}

/** 【追加 0.1771】区分の表 (q 行目が頭、n − 1 行) の 4 つ目の数がレイヤの番号の並びか: 各行の種類が 0 で、番号が 1〜DCZ_LAYERS の互いに違う数。
 *  増える順とは限らない (版 7・12 の 001・D0PL002Z・Kim_10m3・SAMPLE_4・A-2 など)。0.1677〜0.1739 の findGroupTable は「増える順」で見分けていたので、
 *  増える順でないレイヤの区分の表をまとまりの表と見て、図面のほとんど全部を「どこからも指されないまとまり」として描かず、白紙や
 *  「図形が見つかりません」になっていた。まとまりの表は 4 つ目が 0 や同じ数の繰り返し (0x200 の種類の行もある) */
function layerColumn({ U32 }: Pick<DczRows, 'U32'>, q: number, n: number): boolean {
  const seen = new Set<number>();
  for (let k = 1; k < n; k++) {
    const ly = U32(q + k, 12);
    if (U32(q + k, 0) !== 0 || ly < 1 || ly > DCZ_LAYERS || seen.has(ly)) return false;
    seen.add(ly);
  }
  return true;
}

/** どの配置もサブシートも番号を指していない部品の中身は描かない (部分図の形 views はそのまま) */
function unplacedParts(rows: DczRows, recs: DczRec[], defs: Def[], defsEnd: number, byNo: number[] | null, rowsAll: number[] | null, views: { head: number }[]): void {
  const { U32, nRows } = rows;
  const list = rowsAll || defs.map(d => d.row!);
  const spans: [number, number][] = [];
  let pos = 0;
  for (const row of list) {
    const s = U32(row - 6, 4), c = U32(row - 6, 8), head = defsEnd + 1 + s;
    if (s !== pos || !c || head + c > nRows || U32(head, 0) !== 0 || U32(head, 4) !== 1) return;
    spans.push([head, head + c]);
    pos += c;
  }
  const used = new Set<number>(), sheeted = new Set<number>();
  // 記録の一覧は最初の図形の記録から始まり、その前の 0x22・0x10 は入らないので、行を全部見る
  for (let r = 0; r < nRows - 2; r++) {
    const t = U32(r, 0) & 0xff, n = U32(r, 4);
    if ((t !== 0x10 && t !== 0x22) || U32(r, 0) < 0x80000000) continue;
    const i = U32(r + 2, 4) - 1;
    if (t === 0x10 && n >= 7 && n < 64) { const d = defs[byNo ? (byNo[i] ?? -1) : i]; if (d) used.add(d.row!); }
    else if (t === 0x22 && (U32(r, 0) & 0x40000000) !== 0 && n === 9) { const row = list[i]; if (row !== undefined) { used.add(row); sheeted.add(row); } }
  }
  list.forEach((row, k) => {
    const [from, to] = spans[k]!;
    if (!defs.some(d => d.row === row) || views.some(v => v.head === from)) return;
    if (used.has(row)) {
      // 配置 (0x10) で置く部品の中のまとまりの記録は、置いた所にだけ描く
      if (!sheeted.has(row)) for (const x of recs) if (x.r >= from && x.r < to && x.t === 0x20) x.viaInsert = true;
      return;
    }
    for (const x of recs) if (x.r >= from && x.r < to) {
      if (!x.sub && x.t !== 0x98 && x.t !== 0x21 && x.t !== 0x22) x.part = true;
      if (x.part || x.t === 0x20 || x.t === 0x21 || x.t === 0x90 || x.t === 0x94) x.hidden = true;
    }
  });
}

/** サブシート (0x22、9 行) の中身: 枠の欄が有限の物は、2 行目の番号の項の範囲の記録を 2 行目の 16 バイト目の移動量だけ動かして本体として描く */
function sheets(rows: DczRows, recs: DczRec[], defs: Def[], defsEnd: number, byNo: number[] | null, rowsAll: number[] | null): { from: number; end: number; dx: number; dy: number }[] {
  const { U32, pt, nRows } = rows;
  const list = rowsAll || defs.map(d => d.row!);
  const placed = new Set<number>();
  for (const x of recs) if (x.t === 0x10 && !x.part && !x.hidden && x.n >= 7) { const i = U32(x.r + 2, 4) - 1; placed.add(byNo ? (byNo[i] ?? -1) : i); }
  const found = recs.filter(x => x.t === 0x22 && !x.part && !x.hidden && x.n === 9 && pt(x.r) && pt(x.r + 1)).map(x => ({ no: U32(x.r + 2, 4), p: pt(x.r + 2) })).filter(x => x.p);
  const out: { from: number; end: number; dx: number; dy: number }[] = [];
  for (const { no, p } of found) {
    if (no < 1 || no > list.length) continue;
    const row = list[no - 1]!;
    const k = defs.findIndex(d => d.row === row);
    if (k >= 0 && placed.has(k)) continue;
    const s = U32(row - 6, 4), c = U32(row - 6, 8), from = defsEnd + 1 + s, end = from + c;
    if (!c || end > nRows) continue;
    for (const rec of recs) if (rec.r >= from && rec.r < end) { rec.part = false; rec.sub = false; rec.viaInsert = false; }
    out.push({ from, end, dx: p!.x, dy: p!.y });
  }
  return out;
}
function readPartTable({ nRows, U32, B, pt, str }: DczRows) {
  // ---- 部品の表 (縮尺の文字で終わる 7 行: 範囲の最小・最大、基点、…、倍率 2 行、縮尺) ----
  const defs: Def[] = [];
  // 【追加 0.6732】部品の番号 − 1 → defs の位置 (角度の付いた行は -1)。角度の付いた行が無ければ null (番号 − 1 がそのまま位置)
  const byNo: number[] = [], rowsAll: number[] = [];
  let angled = false;
  let defsEnd = nRows;   // 部品の表の最後の行
  const found: number[] = [];
  for (let r = 6; r < nRows; r++) {
    if (U32(r, 0) !== 0 || U32(r, 4) !== 0 || B(r, 8) === 0) continue;
    const lab = str(r, 8, 1, SJIS_WHATWG);
    if (!SCALE_LABEL.test(lab) && !SCALE_ANGLE_LABEL.test(lab)) continue;
    let all = true;
    for (let k = 1; k <= 5; k++) if (U32(r - k, 0) !== 0) all = false;
    if (all) found.push(r);
  }
  // 1 件目には縮尺の文字の無い図面がある。中身の行がすき間なく続く 7 行を前へたどって、いつも数える (7 行の先頭の 2 バイト目は見ない)
  let unnamed = 0;
  while (found.length) {
    const r0 = found[0]!;
    if (r0 < 13 || (U32(r0 - 13, 0) & ~0xff00) !== 0 || [12, 11, 10, 9, 8, 7].some(k => U32(r0 - k, 0) !== 0) || U32(r0 - 7, 4) !== 0) break;
    const start = U32(r0 - 13, 4), n = U32(r0 - 13, 8);
    if (!n || start + n !== U32(r0 - 6, 4)) break;
    found.unshift(r0 - 7);
    unnamed++;
  }
  for (const [i, r] of found.entries()) {
    const lab = str(r, 8, 1, SJIS_WHATWG);
    const angle = !SCALE_LABEL.test(lab) && SCALE_ANGLE_LABEL.test(lab);
    rowsAll.push(r);
    if (angle) { byNo.push(-1); angled = true; continue; }
    byNo.push(defs.length);
    const mn = pt(r - 6), mx = pt(r - 5), base = pt(r - 4);
    defs.push({ base: base || new Point2D(0, 0), min: mn || new Point2D(Infinity, Infinity), max: mx || new Point2D(-Infinity, -Infinity), ents: [], flagged: false, row: r, prefixed: i >= unnamed && !/^\d/.test(lab) });
    defsEnd = r;
  }
  return { defs, defsEnd, byNo: angled ? byNo : null, rowsAll: angled ? rowsAll : null };
}

/** まとまりの表 (無ければ null) */
function findGroupTable({ nRows, U32, B }: DczRows): DczGroups | null {
  // 【追加 0.1677】まとまり (グループ) の表: 「u32 0、件数 + 1、中身の行の合計」の行の後に、件数だけ「種類 (0・0x200・4)、始まり、行数」の行
  //   (始まりは前の行の始まり + 行数、合計は 3 つ目の数)。その後に中身が並ぶ。まとまりの中身は、その場には描かない。
  //   見える記録の参照 (0x20・0x21・0x90 寸法・0x94 ハッチングの 2 行目) から辿れるものだけ描く。0x90 の 2 行目の 4 バイト目は
  //   寸法を分解した線・点の印・文字のまとまりの番号。0.1676 までは、0x200 の種類で始まる表を「後ろの索引」としてそこで読み終えて
  //   いたので、版 9・16 の寸法 (p9-10 など) と、版 21 の 001 の大部分を描いていなかった。また、表示しない寸法 (区分 0x88) や
  //   雛形に残った使われないまとまりまで描くと二重になる (04-A-1。0.1343 でそこで読み終えた理由)。
  //   レイヤの区分の表 (6.1.1) も同じ形だが、4 つ目の数がレイヤの番号なので見分けられる (layerColumn)。いちばん件数の多い表を使う
  let grp: DczGroups | null = null;
  for (let q = 0; q + 3 < nRows; q++) {
    const n = U32(q, 4), tot = U32(q, 8);
    if (U32(q, 0) !== 0 || n < 3 || tot < 1 || (B(q, 3) & 0x80) || q + n + tot > nRows || U32(q + 1, 4) !== 0 || (grp && n - 1 <= grp.starts.length)) continue;
    const starts = runTable({ U32 }, q, n, tot, 0x206);
    // 【変更 0.1771】レイヤの区分の表かどうかは readLayerSections と同じ layerColumn で決める (0.1677〜0.1739 は別々の条件だった)
    if (starts && !layerColumn({ U32 }, q, n)) grp = { q, base: q + n, tot, starts };
  }
  return grp;
}

/** r 行目が入っているまとまりの番号 (1 から。まとまりの中身でなければ 0) を返す関数 */
function groupIndex(grp: DczGroups | null) {
  return (r: number) => {
    if (!grp || r < grp.base || r >= grp.base + grp.tot) return 0;
    const off = r - grp.base, st = grp.starts;
    let lo = 0, hi = st.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (st[m] <= off) lo = m; else hi = m - 1; }
    return lo + 1;
  };
}

/** 見出しの行から記録を並べる (後ろの索引から先は読まない) */
function listRecords({ nRows, U32, B, X, Y, isHead }: DczRows, grp: DczGroups | null, meta: DczMeta) {
  const recs: DczRec[] = [];
  // 【追加 0.1343】図面の後ろの索引: u32 0 の行の後に「00 02 00 00、始まり、行数」の行が 3 つ以上続く。
  // そこから先は図面に描かれない別の塊 (縮小画像にも出ない) なので読まない
  const isIndex = (q: number) => q + 3 < nRows && U32(q, 0) === 0 && U32(q, 4) > 0
    && [1, 2, 3].every(k => U32(q + k, 0) === 0x200);
  let end = nRows;
  let r = 0;
  while (r < nRows && !(isHead(r) && B(r, 0) >= 0x80 && B(r, 0) <= 0xa5)) r++;
  for (; r < end;) {
    if (isHead(r)) {
      let n = U32(r, 4);
      // 【追加 0.1343】2 バイト目 = 1 の記録は最後の行が終わりの印 (種類だけで残りは 0)
      // 【変更 0.1736】終わりの印は「種類、0 か 0x80、0、0」で始まり座標が 0, 0 の行。4〜15 バイト目は 0 とは限らない。0.1735 までは
      //   1 バイト目 0・4 バイト目の u32 0 のものしか印と見なかったので、版 16・21 の折れ線 (0x82・0x83) で印の行を座標 0, 0 の頂点として読み、
      //   用紙の枠や長方形から用紙の中心 (原点) へ向かう線を描いていた (作者の知らせ、15・16_標準横断図)
      const e = r + n - 1;
      if (B(r, 2) === 1 && n > 1 && B(e, 0) === B(r, 0) && (B(e, 1) & 0x7f) === 0 && B(e, 2) === 0 && B(e, 3) === 0 && X(e) === 0 && Y(e) === 0) n--;
      // 【追加 0.1343】3 バイト目 = 0x88 は消した図形・前の版の写しで、DynaCAD でも縮小画像でも見えない
      // 【変更 0.1739】見える記録は 3 バイト目に 0x40 がある (0xc0・0xe0・0xc4・0xe4・0xe5・0xc1)。0x40 の無い 0x90 も見えない
      //   (見本のほとんどに 1 つずつある、直前の操作の前の写し)。0.1738 までは 0x88 だけを見えないとしていたので、1_基本操作 の
      //   【ヒント】と 1〜7 の文字を、動かす前の位置 (3 mm 下) にも描いて二重にしていた (作者の知らせ。DynaCAD ビューアは 1 組だけ)
      recs.push({ t: B(r, 0), r, n, part: (B(r, 2) & 0x20) !== 0, hidden: (B(r, 3) & 0x40) === 0 });
      r += U32(r, 4);
    // 【変更 0.4081】まとまりの表の行 (「種類 (0・0x200・4)、始まり、行数」) の途中にも、種類 0 の行の後に 0x200 の行が 3 つ続く所がある。
    //   0.4080 までは表の始まりの行だけを除いていたので、p1-9 (PU3) では表の途中を後ろの索引と見て、そこから先 (寸法・ハッチングなど) を描いていなかった
    } else if (isIndex(r) && !(grp && r >= grp.q && r < grp.base)) { end = r; meta.extraRows = nRows - r; break; }
    else r++;
  }
  return recs;
}

// まとまり (グループ) のうち、どのまとまりにも属さない記録の参照 (0x20・0x21・0x90・0x94) から辿れるものを集める。辿れないまとまりは描かない。owner はまとまりを最初に指した記録の行
/** 配置される部品の中のまとまりへの参照 (0x20) は、部品を置いた所に描く */
function viaPlaced({ U32 }: DczRows, recs: DczRec[], defs: Def[], defAt: (no: number) => number) {
  const byRow = new Map(recs.map(r => [r.r, r]));
  const placed = new Set<number>();
  for (const rec of recs) if (rec.t === 0x10 && !rec.hidden && rec.n >= 7) placed.add(defAt(U32(rec.r + 2, 4)));
  for (const k of placed) for (const e of defs[k]?.ents || []) {
    if (e.t !== 0x20 || e.viaInsert) continue;
    e.viaInsert = true;
    const rec = byRow.get(e.rows);
    if (rec) rec.viaInsert = true;
  }
}

function reachGroups({ U32 }: DczRows, grp: DczGroups | null, groupOf: (r: number) => number, recs: DczRec[], meta: DczMeta) {
  // 【追加 0.1677】参照から辿れるまとまり
  const reached = new Set<number>();
  /** まとまりを最初に指した記録の行 (色・線種・レイヤを受け継ぐ元) */
  const owner = new Map<number, number>();
  const members = new Map<number, typeof recs>();
  if (grp) {
    for (const rec of recs) { const g = groupOf(rec.r); if (g) { const m = members.get(g); if (m) m.push(rec); else members.set(g, [rec]); } }
    const refsOf = (rec: { t: number; r: number; n: number; hidden: boolean }) => {
      if (rec.hidden || rec.n < 3) return [];
      if (rec.t === 0x20 || rec.t === 0x21 || rec.t === 0x90) return [U32(rec.r + 2, 4)];
      // 【変更 0.1678】ハッチングは A (境界と模様の線分) だけ辿り、A の中の 0x21 (境界の元の図形) と B は辿らない。
      //   DynaCAD は境界の元の図形を描かない (p3-2 の用紙の外の小さな四角は、模様の線が無いハッチングの境界だった)
      if (rec.t === 0x94) return [U32(rec.r + 2, 4)];
      return [];
    };
    const stack: [number, number][] = [];
    const hatchGroups = new Set<number>();
    const refer = (rec: { t: number; r: number; n: number; hidden: boolean }) => {
      for (const g of refsOf(rec)) { stack.push([g, rec.r]); if (rec.t === 0x94) hatchGroups.add(g); }
    };
    // 【変更 0.6733】印の無い、配置される部品の中のまとまりへの参照 (viaInsert) は、その場には描かない (部品を置いた所に drawInsert が描く)。
    //   色を受け継ぐ元 (owner) だけ覚える。0.6732 までは部品の元の位置に描き、作者の見本の 1 つで、置かれた車の代わりに用紙の別の所へ
    //   車を 1 台描いていた。印の付いた部品の中身からの参照は今までどおりその場に描く (縮小画像にも出ている。作者の見本の 2 つ)
    const walk = (seed: boolean, into: Set<number>) => {
      stack.reverse();
      while (stack.length) {
        const [g, from] = stack.pop()!;
        if (g < 1 || g > grp.starts.length || into.has(g) || (!seed && reached.has(g))) continue;
        into.add(g);
        if (!owner.has(g)) owner.set(g, from);
        if (!hatchGroups.has(g)) for (const rec of members.get(g) || []) refer(rec);
      }
    };
    for (const rec of recs) if (!groupOf(rec.r) && !rec.sub && !rec.viaInsert) refer(rec);   // 【変更 0.4501】部分図の中身からは辿らない (写しのまとまりは本体から辿れる)
    walk(true, reached);
    for (const rec of recs) if (!groupOf(rec.r) && !rec.sub && rec.viaInsert) refer(rec);
    walk(false, new Set<number>());
    meta.groupsDrawn = reached.size;
  }
  return { reached, owner, members };
}

/** 【追加 0.4501】版 7 の部分図の中身に印 (sub) を付け、描かないようにする。返すのは印を付けた部分図の数。
 *  版 7 は部品の表 (縮尺の文字で終わる 7 行) に、部品のほかに名前付きの部分図 (「基本図」「D0PL001Z_部分図」など) も並び、名前の行
 *  (u32 1) の後にレイヤの区分の表 (区分 2 つ以上、4 つ目がレイヤの番号) と中身が続く。中身は図面の本体 (レイヤの表の直後の区分の表) と
 *  まとまりに描かれた絵の元で、座標の原点・色が違うことがある (平面図（Ｈ１９）は用紙の左下が原点・ペン 6 の赤紫、本体は用紙の中心が原点・
 *  ペン 1 の黒)。DynaCAD ビューアと図面に入っている縮小画像は本体だけを描く。0.4500 までは部分図の中身も本体として描いたので、
 *  平面図・一般図（Ｈ１９）は用紙の左下と外に同じ図が、全パターン一覧図は中央に縮尺の違う写しが出ていた (作者の知らせ)。
 *  部品の中身 (2 バイト目 0x20) は除く (002 の COIL1 は区分 2 つの部品で、配置して描く)。中身は部品の中身にも入れる。
 *  図面に見える配置 (0x10) が 1 つでもあれば印を付けない: 工法図 (-完成) は部品の表に無い番号 2 の配置で部分図「展開図」を置き、
 *  縮小画像にも出ている (置く位置の決まりは未解明なので、0.4500 までどおり中身をその場に描く)。版 9 以降の部分図 (p3-12 の「SGW1-SGW3_部分図」、Viewport-1 など) は
 *  中身が図面そのもの (本体はほぼ空) なので今までどおり描く */
export function dczMarkSubViews({ U32, B }: DczRows, recs: DczRec[], defs: Def[], version: string, partFile = false): number {
  if (version !== '7' || partFile) return 0;   // 【変更 0.10911】部品のファイル (.pzd) は中身をその場に描く
  if (recs.some(rec => rec.t === 0x10 && !rec.part && !rec.hidden)) return 0;
  let marked = 0;
  for (const d of defs) {
    const nameRow = d.row + 1, q = d.row + 2;
    if (U32(nameRow, 0) !== 0 || U32(nameRow, 4) !== 1 || B(nameRow, 8) === 0) continue;
    const m = U32(q, 4), tot = U32(q, 8);
    if (U32(q, 0) !== 0 || m < 3 || tot < 1 || (B(q, 3) & 0x80) || !runTable({ U32 }, q, m, tot) || !layerColumn({ U32 }, q, m)) continue;
    const from = q + m, to = from + tot;
    let lo = 0, hi = recs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (recs[mid].r < from) lo = mid + 1; else hi = mid; }
    let any = false;
    for (let i = lo; i < recs.length && recs[i].r < to; i++) {
      const rec = recs[i];
      if (rec.part) continue;
      rec.sub = true; any = true;
      if (!rec.hidden) d.ents.push({ t: rec.t, rows: rec.r, n: rec.n });
    }
    if (any) marked++;
  }
  return marked;
}

// 部品 (ブロック) の中身の記録を、部品の表 (defs) のそれぞれに振り分ける
function assignParts({ nRows, U32, B, pt }: DczRows, recs: DczRec[], defs: Def[], defsEnd: number, partFile: boolean, defAt: (no: number) => number = no => no - 1, rowsAll: number[] | null = null) {
  // 部品の中身。版 7 は中身に印 (2 バイト目 0x20) があり、範囲に入る部品の表に振り分ける。
  // 版 9 は印が無く、部品の表の後ろに「名前の行、u32 2 と 0 の 2 行 (8 バイト目 = 中身の行数)、中身」が表の順に並ぶ
  const inside = (rec: { r: number; n: number }, d: Def) => {
    if (rec.n < 2) return false;
    const a = pt(rec.r), b = pt(rec.r + 1), e = 1e-6;
    return !!a && !!b && a.x >= d.min.x - e && a.y >= d.min.y - e && b.x <= d.max.x + e && b.y <= d.max.y + e;
  };
  // 【追加 0.1677】部品のファイル (.pzd) は部品の中身 (2 バイト目 0x20) しか無いので、その場に描く。DynaCAD ビューアは .pzd を開けない
  if (partFile) for (const rec of recs) rec.part = false;
  else if (defs.length) {
    // 【変更 0.1371】部品の表の 1 行目 (範囲の最小の行) の 4 バイト目 = 中身の始まり、8 バイト目 = 中身の行数 (中身の並びの頭から数える。
    //   部品の順に隙間なく並ぶ)。2 行目の 4 バイト目は配置の数。版 7 は中身が表の後ろにこの順で並ぶので、行の位置で部品に振り分ける。
    //   0.1370 までは範囲に入る最初の部品にしていたので、範囲が同じ部品 (見本 001 の 3・8・14) や、範囲から 0.01 mm はみ出す中身が
    //   振り分けられず、配置 429 個のうち 154 個を描いていなかった (003 は 8 個のうち 5 個)。表が揃わないときは今までどおり範囲で振り分ける
    let pos = 0;
    // 【変更 0.6732】角度の付いた表の行 (SCALE_ANGLE_LABEL) があれば、その行の中身の範囲も順に数えてから部品の分を取る
    const spanAt = (row: number) => { const s = U32(row - 6, 4), n = U32(row - 6, 8), ok = s === pos && n > 0; pos += n; return ok ? [s, n] : null; };
    const spanByRow = rowsAll ? new Map(rowsAll.map(row => [row, spanAt(row)])) : null;
    const span = defs.map(d => spanByRow ? spanByRow.get(d.row) ?? null : spanAt(d.row));
    // 【変更 0.6212】印の付いた最初の記録を頭にすると、図面に配置される部品の中身が空になるときは、表のすぐ後の「名前の行 (u32 0・1)」を
    //   頭にする (名前の行が表のとおりの位置に全部あり、そのほうが空の部品が少ないか、印の付いた最初の記録からでは表の行数が収まらないとき)。印の無い図面の本体が部品の表の 1 つ目に
    //   入っているもの (作者の見本の 1 つ) は、0.6211 までは本体の行数だけずれて、部品の中身が全部 1 つ目に振り分けられていた。
    //   空にならない図面 (DynaCAD ビューアと突き合わせ済みの見本など) は今までどおり
    const top = defsEnd + 1, first = recs.find(rec => rec.part && rec.r > defsEnd)?.r ?? -1;
    const placed = new Set<number>();
    for (const rec of recs) if (rec.t === 0x10 && !rec.part && rec.n >= 7) placed.add(defAt(U32(rec.r + 2, 4)));
    // 【変更 0.6732】角度の付いた表の行のある図面は、印の付いた記録が無くても表のすぐ後を頭にしてよい (作者の見本の 1 つは印が 1 つも無い)
    const topOk = (first >= 0 || !!rowsAll) && top + pos <= nRows && span.every(sp => sp && U32(top + sp[0], 0) === 0 && U32(top + sp[0], 4) === 1);
    // 部品の表の区画がすべて先頭の行から合えば、そこから数える。印のある最初の記録から数えると、次の部品の中身が混ざることがある
    const base = topOk ? top : first;
    const bySpan = base >= 0 && span.every(s => s) && base + pos <= nRows;
    // 【変更 0.3771】範囲 (始まりの順に隙間なく並ぶ) は二分探索で引く。0.3761 までは記録ごとに部品の表を頭から探し、
    //   部品の多い図面 (p1-2 など) で記録の数 × 部品の数の手間だった
    const spanOf = (r: number) => {
      let lo = 0, hi = defs.length - 1, k = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (base + span[mid]![0] <= r) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      return k >= 0 && r < base + span[k]![0] + span[k]![1] ? defs[k] : undefined;
    };
    for (const rec of recs) {
      if (!rec.part) continue;
      const d = bySpan ? spanOf(rec.r) : defs.find(dd => inside(rec, dd));
      if (d) { d.flagged = true; if (!rec.hidden) d.ents.push({ t: rec.t, rows: rec.r, n: rec.n }); }
    }
    // 【追加 0.6212】図面に配置される部品は、その部品の範囲の印 (2 バイト目 0x20) の無い記録も中身にする。中身に印の無い記録が
    //   混じることがあり (作者の見本の平面の図面の机・椅子・扉など。名前が 3 行の部品は全部に印が無い)、0.6211 までは印の無い記録を
    //   図面の本体として部品の形で 1 つずつ描き、全部に印の無い部品は配置を描かずに「部品 N の中身が見つからない」と出していた。
    //   配置の無い部品の範囲は図面の本体のことがある (作者の見本の 1 つ) ので触らない。印の無い記録は 0.6211 までは用紙の
    //   部品の元の位置あたりに 1 つだけ描いていた (用紙の上の端に散らばる短い線など)。まとまりへの参照 (0x20〜0x22) は部品の中では描けないので除く
    if (topOk && first < top + pos) {
      defs.forEach((d, k) => {
        if (!placed.has(k)) return;
        const from = top + span[k]![0], to = from + span[k]![1];
        let lo = 0, hi = recs.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (recs[mid].r < from) lo = mid + 1; else hi = mid; }
        for (let i = lo; i < recs.length && recs[i].r < to; i++) {
          const rec = recs[i];
          if (rec.part || rec.t === 0x98 || rec.t === 0x21 || rec.t === 0x22) continue;   // 【変更 0.6733】0x20 (まとまりへの参照) は部品を置いた所に描く
          rec.part = true; d.flagged = true;
          if (rec.t === 0x20) rec.viaInsert = true;
          if (!rec.hidden) d.ents.push({ t: rec.t, rows: rec.r, n: rec.n, viaInsert: rec.viaInsert });
        }
      });
    }
    if (!defs.some(d => d.flagged)) {
      // 【追加 0.6212】部品の表のとおりなら、部品 k の中身の塊 (名前の行から) は表のすぐ後から順に、blk[k] 行目から span の行数だけ並ぶ
      const sp = defs.map(d => { const n = U32(d.row - 6, 8); return n > 0 ? [0, n] as [number, number] : null; });
      const blk: number[] = [];
      { let at = defsEnd + 1; for (const x of sp) { blk.push(at); at += x ? x[1] : 0; } }
      const found = defs.map(d => {
        const s = U32(d.row - 6, 4), c = U32(d.row - 6, 8), from = defsEnd + 1 + s;
        return c > 0 && from + c <= nRows && U32(from, 0) === 0 && U32(from, 4) === 1 ? [from, from + c] as [number, number] : null;
      });
      const at = found.every((v, i) => v && (!i || found[i - 1]![1] <= v[0])) && found.some(v => v![1] - v![0] <= 2) ? found as [number, number][] : null;
      if (at) blk.splice(0, blk.length, ...at.map(v => v[0]));
      let k = 0;
      for (let q = defsEnd + 1; q + 1 < nRows && k < defs.length; q++) {
        // 【変更 0.1737】中身の前の表は「u32 0、表の行数 m、中身の行数の合計」の行と、m − 1 行の「0、始まり、行数、レイヤ」(レイヤごとの区分)。
        //   0.1736 までは区分が 1 つ (m = 2) のものしか見分けなかったので、区分が 2 つ以上の部品 (01　位置図) の中身を図面に描いていた
        const m = U32(q, 4), tot = U32(q, 8);
        if (U32(q, 0) !== 0 || m < 2 || m > 64 || tot < 1 || q + m + tot > nRows) continue;
        // 区分が 2 つ以上の表は図面全体のレイヤの区分の表と同じ形で、部品の表のすぐ後のもの (見本 40 個ほど) は DynaCAD が描く図面の本体。
        //   なので、縮尺の前に字が付く部品 (0.1737 で見分けるようにしたもの) で、すぐ前に名前の行 (u32 1) があるものだけ部品の中身にする
        // 【変更 0.1771】さらに、表の頭の 12 バイト目の u32 (中身のうち生きている図形の数) が 0 のものだけ。縮尺の前に字の付く表 (「測1:500」など) は
        //   座標系・レイヤグループの表で、多くの図面ではその後の区分の表が図面の本体 (NO.1〜12・本流 No,1・11_位置図・参考図など。図面に
        //   埋め込まれた縮小画像に写っている)。0.1737〜0.1739 はそれも部品の中身としたので、図面が白紙・枠だけになっていた。
        //   01　位置図の描かれない中身はこの数が 0 (ほかに 0 なのは 参考図の「横断図」・本流NO.20 の「500」など、縮小画像に写っていない表)
        // 【追加 0.6212】区分が 2 つ以上でも、部品の表の行数 (1 行目の 8 バイト目) が「名前の行から中身の終わりまで」とちょうど合うものは、
        //   この部品の中身 (作者の見本の 2 つ: 名前の行 2 行・区分の表 3 行・中身 98 行 = 103 行。縮尺の前に字が無いので 0.6211 までは
        //   読まず、配置 7 か所を描かずに「中身が見つからない」と出し、中身を部品の形で図面の右上に 1 つ描いていた)。配置されない部品の
        //   塊は、次の部品へ進むだけで中身は図面の本体のままにする (同じ形の塊が図面の本体のことがある。作者の見本の数個)
        const exact = sp[k] !== null && q > blk[k] && q < blk[k] + 8 && q + m + tot === blk[k] + sp[k]![1] && U32(q, 12) === 0;
        if (at) {
          while (k < defs.length && at[k]![1] <= q) k++;
          if (k >= defs.length) break;
          if (q < at[k]![0] || q + m + tot > at[k]![1]) continue;
        }
        if (!runTable({ U32 }, q, m, tot) || (m > 2 && !exact && !(defs[k].prefixed && U32(q - 1, 0) === 0 && U32(q - 1, 4) === 1 && B(q - 1, 8) !== 0 && U32(q, 12) === 0))) continue;
        const from = q + m, to = from + tot, d = defs[k++];
        if (m > 2 && exact && !placed.has(k - 1) && !(defs[k - 1].prefixed && U32(q - 1, 4) === 1)) { q = Math.max(q, to - 1); continue; }
        // 【変更 0.3771】記録は行の順に並ぶので、from 以上の最初の記録を二分探索で探し、to までだけ見る (0.3761 までは表ごとに記録の全部を見た)
        let lo = 0, hi = recs.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (recs[mid].r < from) lo = mid + 1; else hi = mid; }
        for (let i = lo; i < recs.length && recs[i].r < to; i++) {
          const rec = recs[i];
          if (rec.t !== 0x98) { if (!rec.hidden) d.ents.push({ t: rec.t, rows: rec.r, n: rec.n }); rec.part = true; }
        }
        q = Math.max(q, to - 1);
      }
    }
  }
}

function readImageNames({ U32, B, str }: DczRows, recs: DczRec[]) {
  // 【追加 0.1361】画像。0x9b = 画像の名前 (SXF と同じ形の「$$ATRU$$番号$$JPEG$$画像$$ファイル名」)、
  //   0x97 = 画像の枠 (2 行目の 4 バイト目の u32 = 4、8 バイト目の u32 = 番号、2〜5 行目 = 左下・右下・右上・左上)。
  //   画像の中身は本体の後ろ (表示の設定の後) に番号の順に入っている (見本 03・04)
  const imgNames = new Map<number, string>();
  for (const rec of recs) {
    if (rec.t !== 0x9b || rec.n < 4) continue;
    for (let q = rec.r + 2; q < rec.r + rec.n; q++) {
      // 【変更 0.1691】名前は「$$」で始まる行だけ読む。0.1690 までは全部の行で、その行から記録の終わりまで (最大 20 万行) を
      //   文字にしてから調べていたので、行の数が壊れた大きな記録で行の数の 2 乗の手間になり、読み込みが止まった (26 回目のレビュー R1)
      if (B(q, 8) !== 0x24 || B(q, 9) !== 0x24) continue;
      const m =/^\$\$ATRU\$\$(\d+)\$\$[^$]*\$\$[^$]*\$\$(.+)$/.exec(str(q, 8, Math.min(U32(q, 4) || 1, rec.r + rec.n - q), SJIS_WHATWG).trim());
      if (m) { imgNames.set(+m[1], m[2]); break; }
    }
  }
  return imgNames;
}

/** 【追加 0.1692】矢じりの折れ線の 3 点 (羽・先・羽)。先 tip から向き (ux, uy) へ長さ len、羽は ±half (ラジアン) 開く。
 *  0.1691 までは矢印 (0x95) と引出線付きの名前 (0x93) に同じ式の写しがあった */
function arrowHead(tip: Point2D, ux: number, uy: number, len: number, half: number): Point2D[] {
  const wing = (sgn: number) => {
    const c = Math.cos(sgn * half), s = Math.sin(sgn * half);
    return new Point2D(tip.x + (ux * c - uy * s) * len, tip.y + (ux * s + uy * c) * len);
  };
  return [wing(1), tip, wing(-1)];
}

/** 記録を図形にする (emit) と部品の配置を描く (drawInsert)。図形は ents・under に入れる。left は残りの図形の数 */
/* 【追加 0.13221】段が 100 % でない面・塗りの属性。下の面とは混ぜず、用紙の色と段の濃さで混ぜた色で不透明に塗る (後の面が前の面を塗り替える)。
   用紙の色が分からない図面は今までどおり透けさせる。print は印刷で使う混ぜる前の色 */
function dczFillProps(pr: EntityProperties, layers: Record<string, CadLayer>, background: string, level: number): { fp: EntityProperties; print?: string } {
  let color = pr.color, print: string | undefined;
  if (level < 1 && background) {
    const rgb = (h: string) => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16));
    const paper = rgb(background), c = color.isByLayer() ? layers[pr.layerName].color : color;
    // 色 7 (レイヤのペン 0) は用紙の明るさで黒か白
    const own = c.aciIndex === 7 ? (0.299 * paper[0] + 0.587 * paper[1] + 0.114 * paper[2] > 0.4 * 255 ? [0, 0, 0] : [255, 255, 255]) : [c.r, c.g, c.b];
    const m = own.map((v, k) => Math.round(paper[k] + (v - paper[k]) * level));
    color = new CadColor(CadColor.RGB, m[0], m[1], m[2]);
    color.asIs = true;
    print = '#' + own.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  const fp = EntityProperties.of(pr.handle, pr.layerName, color, '', EntityProperties.LW_BY_LAYER);
  if (level < 1 && !background) fp.alpha = level;
  return { fp, print };
}
function dczEmitter(c: {
  layerPens: number[];
  rows: DczRows; meta: DczMeta; layers: Record<string, CadLayer>; layerOf: (n: number) => string; color: (pen: number) => CadColor; ltName: (n: number) => string;
  secLayer: Int32Array; groupOf: (r: number) => number; owner: Map<number, number>; members: Map<number, DczRec[]>;
  imgNames: Map<number, string>; imgData: (Uint8Array | undefined)[]; oleData: Map<number, Uint8Array>; rasters: SxfRaster[]; defs: Def[]; defAt: (no: number) => number;
}) {
  const { rows: { U32, B, X, Y, ok, pt, str }, meta, layers, layerOf, color, ltName, secLayer, groupOf, owner, members, imgNames, imgData, oleData, rasters, defs, defAt, layerPens } = c;
  const ents: CadEntity[] = [];
  const under: CadEntity[] = [];   // 【追加 0.1678】ほかの図形より先に描く薄い塗り
  let budget = CAD_EXPAND_DOC_ENTITIES;
  const count = (k: string) => { meta.counts[k] = (meta.counts[k] || 0) + 1; };
  type Xf = ((p: Point2D) => Point2D) | null;
  // 【追加 0.1677】まとまりの中身で 9 バイト目が 1 のもの (5 01 ff 01 ff の形) は、色・線種・レイヤを、そのまとまりを指した記録から受け継ぐ
  //   (AutoCAD のブロックの「BYBLOCK」に当たる)。p9-10 の寸法は中身がペン 5 (青) だが、指す 0x90 はペン 0 で寸法のレイヤ (緑) の色になる
  const attrRow = (h0: number) => {
    for (let k = 0; k < 16 && B(h0, 9) === 1; k++) { const o = owner.get(groupOf(h0)); if (o === undefined) break; h0 = o; }
    return h0;
  };
  const props = (h0: number, id: string, host = 0) => { h0 = attrRow(h0); return EntityProperties.of(id, layerOf(secLayer[h0]), host ? color(layerPens[host - 1] || 0) : B(h0, 8) ? color(B(h0, 8)) : CadColor.byLayer(), B(h0, 10) === 255 || B(h0, 10) === 0 ? '' : (ltName(B(h0, 10)) || 'CONTINUOUS'), EntityProperties.LW_BY_LAYER); };   // 【変更 0.1343】10 バイト目 = 線種 (255 = レイヤのとおり)   // ペン 0 はレイヤの色
  // P は点を部品の置き方 (xf) で写す (無ければそのまま)。push は図形の数の上限まで足す
  const P = (p: Point2D, xf: Xf) => (xf ? xf(p) : p);
  const push = (e: CadEntity) => { if (--budget >= 0) ents.push(e); };
  const fillCode = (h0: number) => {   // 【追加 DCZ-S】塗り・面の段。0 ならレイヤの段、決められなければ −1
    let code = B(h0, 11);
    if (!code) {
      const ly = secLayer[attrRow(h0)], r = (ly - 1) * 3;
      try { code = ly >= 1 && ly <= 4096 && U32(r, 0) === 0 && U32(r, 4) === 3 ? B(r, 11) : -1; }
      catch { code = -1; }   // 【変更 0.13221】レイヤの表の行がファイルの外なら段は分からないだけ (Rust の fill_level と同じ。図形は落とさない)
    }
    return code;
  };
  const ellipseLoop = (c: Point2D, m: Point2D, ratio: number) => Array.from({ length: 96 }, (_, k) => {
    const a = k * Math.PI / 48, u = Math.cos(a), v = Math.sin(a) * ratio;
    return new Point2D(c.x + m.x * u - m.y * v, c.y + m.y * u + m.x * v);
  });
  const levelFill = { on: false, unseen: 0 };   // 【追加 0.13051】
  const pasted: CadEntity[] = [];   // 【追加 0.13051】貼り付けた物の枠は一番下に描く
  const fills: { at: number; e: CadEntity }[] = [];   // 【追加 0.13051】塗りは線の下
  let floor = 0;
  const pushFill = (e: CadEntity) => { if (--budget >= 0) fills.push({ at: floor, e }); };
  const pushPasted = (e: CadEntity) => { if (--budget >= 0) pasted.push(e); };
  let placedOn = 0;   // 【追加 0.13221】描いている部品を置いた側のレイヤの番号
  /** 1 つの記録を図形にする。描かない種類は false */
  const emit = (t: number, h0: number, n: number, xf: Xf, sx: number, rotDeg: number): boolean => {
    const id = 'R' + h0;
    const own = xf && [0x81, 0x88, 0x8a].includes(t) && B(h0, 12) === 0xff && B(attrRow(h0), 8) > 0 && placedOn >= 1 && placedOn <= 4096;   // 【追加 0.13221】
    let pr = props(h0, id, own ? placedOn : 0);
    // 部品の中身でペン 0・12 バイト目が 0xFF でないものは、定義した側のレイヤが非表示でも、置いた側が表示なら描く
    if (xf && B(attrRow(h0), 8) === 0 && B(h0, 12) !== 0xff && placedOn >= 1 && placedOn <= 4096 && placedOn !== secLayer[attrRow(h0)]) {
      const def = layers[pr.layerName];
      if (def?.visible === false) {
        const host = layerOf(placedOn);
        if (layers[host].visible !== false) pr = EntityProperties.of(pr.handle, host, pr.color.isByLayer() ? def.color : pr.color, pr.lineTypeName || def.lineTypeName, EntityProperties.LW_BY_LAYER);
      }
    }
    if (layers[pr.layerName]?.visible === false) meta.hiddenLayers++;
    // 【追加 DCZ-S】面の段 (rust/kernels の dcz_emit の FACE と dcz.ts の addFace と同じ)
    const face = [0x83, 0x88, 0x8a, 0x8c].includes(t) ? fillCode(h0) : 0;
    const addFace = (vs: Point2D[]) => {
      if (!(face >= 2 && face <= 7)) return;
      const fp = EntityProperties.of(pr.handle, pr.layerName, pr.color, '', EntityProperties.LW_BY_LAYER);
      if (face >= 6) ents.push(new CadWipeout(vs, false, fp));
      else {
        const level = [1, 0.75, 0.5, 0.25][face - 2];
        const s = dczFillProps(fp, layers, meta.background, level);
        const h = new CadHatch([vs], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, s.fp);
        h.opaque = true;
        h.printTint = level;
        if (s.print) h.printColor = s.print;
        ents.push(h);
      }
      floor = ents.length;
      if (meta.version === '7') levelFill.on = true;
    };
    switch (t) {
      case 0x81: {
        const a = pt(h0), b = pt(h0 + 1);
        if (!a || !b) throw new Error('線の端の点が読めない');
        push(new CadLine(P(a, xf), P(b, xf), pr)); count('線'); return true;
      }
      case 0x82: case 0x83: case 0x88: {
        // 【追加 0.1736】3 行目の 4 バイト目 = 頂点の数 (版 16・21 の見本で全部そう)。記録の行がそれより多いときは頂点の数までにする
        const c = U32(h0 + 2, 4), last = c >= 2 && c < n - 2 ? 2 + c : n;
        const vs: Point2D[] = [];
        for (let k = 2; k < last; k++) { const p = pt(h0 + k); if (p) vs.push(P(p, xf)); }
        if (vs.length < 2) throw new Error('折れ線の頂点が足りない');
        if (t !== 0x82) addFace(vs);
        push(new CadPolyline(vs.map(p => new CadPolyline.Vertex(p)), t !== 0x82, pr)); count('折れ線'); return true;
      }
      case 0x8a: {
        const c = pt(h0 + 2), rr = X(h0 + 3);
        // 【変更 0.1771】半径が無限大の壊れた記録で、範囲が NaN の円を作っていた (rr > 0 は Infinity も通す)
        if (!c || !(rr > 0 && ok(rr)) || n < 4) throw new Error('円の中心・半径が読めない');
        addFace(ellipseLoop(P(c, xf), new Point2D(rr * sx, 0), 1));
        push(new CadCircle(P(c, xf), rr * sx, pr)); count('円'); return true;
      }
      case 0x8b: {
        const c = pt(h0 + 2), rr = X(h0 + 3), a0 = X(h0 + 4), sw = Y(h0 + 4);
        // 【追加 0.6212】半径 0 の円弧は大きさの無い図形 (作者の見本の 2 つ。DynaCAD でも見えない)。描かずに済ませ、読み取りの問題にしない
        if (c && rr === 0) { count('大きさ 0 の図形'); return true; }
        if (!c || !(rr > 0 && ok(rr)) || n < 5 || !ok(a0) || !ok(sw)) throw new Error('円弧の中心・半径・角度が読めない');
        if (Math.abs(sw) >= 360 - 1e-9) { push(new CadCircle(P(c, xf), rr * sx, pr)); count('円弧'); return true; }
        let s = (sw >= 0 ? a0 : a0 + sw) + rotDeg, e2 = s + Math.abs(sw);
        if (xf) {
          // 【追加 0.1371】部品を裏返して置いたとき (行列の行列式が負) は、回る向きが逆になるので、両端を写した角度で終わりから始まりへ
          const q = xf(c), ux = xf(new Point2D(c.x + 1, c.y)), uy = xf(new Point2D(c.x, c.y + 1));
          if ((ux.x - q.x) * (uy.y - q.y) - (ux.y - q.y) * (uy.x - q.x) < 0) {
            const at = (deg: number) => { const p = xf(new Point2D(c.x + rr * Math.cos(deg * Math.PI / 180), c.y + rr * Math.sin(deg * Math.PI / 180))); return Math.atan2(p.y - q.y, p.x - q.x) * 180 / Math.PI; };
            const a = (sw >= 0 ? a0 : a0 + sw), b = a + Math.abs(sw);
            s = at(b); e2 = at(a);
            if (e2 <= s) e2 += 360;
          }
        }
        push(new CadArc(P(c, xf), rr * sx, s, e2, pr)); count('円弧'); return true;
      }
      case 0x8c: {
        // 【追加 0.1371】楕円 (見本 001・003・p4-3 の 230 個): 3 行目 = 中心、4 行目 = 長軸の半分の長さ (と 0)、5 行目 = 傾きの角度 θ
        //   (短軸 = 長軸 × sin θ。円を斜めから見た形) と長軸の向き (度)。見出しの 2 行の範囲 (最小・最大) と、どの見本でも一致する。
        //   4 行目の 2 つ目の数が 0 でないもの (楕円の一部かもしれない) は見本に無いので描かない
        const c = pt(h0 + 2), a = X(h0 + 3), th = X(h0 + 4), rot = Y(h0 + 4);
        if (c && a === 0) { count('大きさ 0 の図形'); return true; }   // 【追加 0.6212】長軸 0 の楕円も同じ (作者の見本の 1 つ)
        if (n < 5 || !c || !(a > 0 && ok(a)) || !(th > 0 && th <= 90) || !ok(rot)) throw new Error('楕円の中心・軸が読めない');
        if (Y(h0 + 3) !== 0) return false;
        const rad = rot * Math.PI / 180, q = P(c, xf), m = P(new Point2D(c.x + a * Math.cos(rad), c.y + a * Math.sin(rad)), xf);
        addFace(ellipseLoop(q, new Point2D(m.x - q.x, m.y - q.y), Math.sin(th * Math.PI / 180)));
        push(new CadEllipse(q, new Point2D(m.x - q.x, m.y - q.y), Math.sin(th * Math.PI / 180), 0, Math.PI * 2, pr)); count('楕円'); return true;
      }
      case 0x8d: {
        // 【追加 0.2401】楕円弧 (見本 168 個のうち 6 個に 381 個。016 の杭の切断線の波・鉄筋の断面の端など)。0.2281 までは描かなかった。
        //   3〜5 行目は 0x8c の楕円と同じ。6 行目 = 始まりの角度と開きの角度 (度。楕円の媒介変数の角度で、見た目の角度ではない)、
        //   7・8 行目 = 始まりと終わりの点。3〜6 行目から計算した両端の点は、見本の 518 個すべて (消したものも) で 7・8 行目と一致した。
        //   開きが負のものは見本に無いが、始まりと終わりを入れ替えて描く (0x8b の円弧と同じ)
        const c = pt(h0 + 2), a = X(h0 + 3), th = X(h0 + 4), rot = Y(h0 + 4), s0 = X(h0 + 5), sw = Y(h0 + 5);
        if (n < 8 || !c || !(a > 0 && ok(a)) || !(th > 0 && th <= 90) || !ok(rot) || !ok(s0) || !ok(sw)) throw new Error('楕円弧の中心・軸・角度が読めない');
        if (Y(h0 + 3) !== 0) return false;
        const rad = rot * Math.PI / 180, q = P(c, xf), m = P(new Point2D(c.x + a * Math.cos(rad), c.y + a * Math.sin(rad)), xf);
        let sp = (sw >= 0 ? s0 : s0 + sw) * Math.PI / 180, ep = sp + Math.min(Math.abs(sw), 360) * Math.PI / 180;
        if (xf) {
          // 部品を裏返して置いたとき (行列式が負) は、短軸の向きが逆になるので媒介変数の角度の符号を変える (θ → −θ)
          const o = xf(new Point2D(0, 0)), ux = xf(new Point2D(1, 0)), uy = xf(new Point2D(0, 1));
          if ((ux.x - o.x) * (uy.y - o.y) - (ux.y - o.y) * (uy.x - o.x) < 0) { const t0 = sp; sp = -ep; ep = -t0; }
        }
        push(new CadEllipse(q, new Point2D(m.x - q.x, m.y - q.y), Math.sin(th * Math.PI / 180), sp, ep, pr)); count('楕円弧'); return true;
      }
      case 0x89: {
        // 【追加 0.2401】傾いた長方形 (見本 p7-50 の柱の台の 10 mm 角、p4-3 の 50 × 0.15 の板など)。0.2281 までは描かなかった。
        //   3〜6 行目 = 四隅 (3 行目の 4 バイト目の u32 = 4)、7 行目 = 中心、8 行目 = 幅と高さ、9 行目 = 角度 (度)。
        //   四隅の辺の長さは 8 行目の幅と高さに合う。四隅を結んだ閉じた折れ線で描く
        if (n < 6 || U32(h0 + 2, 4) !== 4) throw new Error('傾いた長方形の四隅が読めない');
        const vs = [2, 3, 4, 5].map(k => pt(h0 + k));
        if (vs.some(p => !p)) throw new Error('傾いた長方形の四隅が読めない');
        push(new CadPolyline((vs as Point2D[]).map(p => new CadPolyline.Vertex(P(p, xf))), true, pr)); count('傾いた長方形'); return true;
      }
      case 0x96: case 0x97: {
        // 【追加 0.1361】画像の枠。描く側 (app の sxf-raster) は 1 点目 = 左下、2 点目 = 左上、3 点目 = 右上
        // 【追加 0.1362】0x96 = 貼り付けた OLE の物 (Excel の表など) の枠。番号は OLE の物の番号で、見た目の WMF を描く
        const idx = U32(h0 + 2, 8), c = [2, 3, 4, 5].map(k => pt(h0 + k));
        if (n < 6 || U32(h0 + 2, 4) !== 4 || c.some(p => !p)) throw new Error('画像の枠が読めない');
        const [bl, br, tr, tl] = c as Point2D[];
        const name = t === 0x96 ? '貼り付けた物' + idx : imgNames.get(idx) || '画像' + idx, data = t === 0x96 ? oleData.get(idx) : imgData[idx - 1];
        const icon = t === 0x96 && data ? OLE_ICONS.get(data) : undefined;
        const quad = [bl, tl, tr, br].map(p => P(p!, xf));
        pr.lineTypeName = '';
        pr.rasterIdx = rasters.length;
        pr.rasterColor = pr.color;
        pr.color = CadColor.of('#0000FF');   // 描けなかったときは SXF・JWW のラスタと同じ青い枠
        const paper = meta.version !== '7';   // 【追加 0.13051】
        rasters.push({ figId: '', name, file: name, embedded: true, data, packed: false, paper: paper && t !== 0x96, ...(icon && { px: [icon[0] * 96 / 25.4, icon[1] * 96 / 25.4] as [number, number] }) });
        (paper && t === 0x96 ? pushPasted : push)(new CadPolyline((icon ? centerIcon(quad, icon) : quad).map(p => new CadPolyline.Vertex(p)), true, pr));
        meta.images++; count('画像'); return true;
      }
      case 0x9b: return true;   // 【追加 0.1361】画像の名前 (上で読んだ)
      case 0x8e: return emitText(h0, n, pr, xf, sx, rotDeg);
      case 0xa5: return emitLeader(h0, n, pr, xf, sx, rotDeg);
      case 0x93: return emitLabel(h0, n, pr, xf, sx, rotDeg);
      case 0x85: {
        const c = pt(h0 + 2), s = X(h0 + 3);
        if (!c || n < 4) throw new Error('点の印の位置が読めない');
        const h = (s > 0 && s < 100 ? s : 1) * sx / 2;
        const q = P(c, xf), solid = EntityProperties.of(pr.handle, pr.layerName, pr.color, 'CONTINUOUS', EntityProperties.LW_BY_LAYER);   // 点の印は実線
        push(new CadLine(new Point2D(q.x - h, q.y), new Point2D(q.x + h, q.y), solid));
        push(new CadLine(new Point2D(q.x, q.y - h), new Point2D(q.x, q.y + h), solid));
        count('点の印'); return true;
      }
      case 0xa4: {   // 矢印の線 (6 行か 9 行): 4・5 行目が線の 2 点、矢じりは 4 行目の点の側。9 行の形は 7 行目に長さと角度
        if (n !== 6 && n !== 9) return false;
        const tip = pt(h0 + 4), end = pt(h0 + 5);
        if (!tip || !end) throw new Error('矢印の線が読めない');
        const l = Math.hypot(end.x - tip.x, end.y - tip.y);
        if (!(l > 0)) { count('大きさ 0 の図形'); return true; }
        const len = n === 9 ? X(h0 + 7) : 0, ang = n === 9 ? Y(h0 + 7) : 30;
        if (n === 9 && (!(len > 0) || !ok(len) || !ok(ang))) throw new Error('矢印の線が読めない');
        const ux = (end.x - tip.x) / l, uy = (end.y - tip.y) / l, half = (ang / 2) * Math.PI / 180;
        const size = n === 9 ? len : arrowSize(tip, end, pt(h0), pt(h0 + 1), half);
        push(new CadLine(P(tip, xf), P(end, xf), pr));
        push(new CadPolyline(arrowHead(tip, ux, uy, size, half).map(p => new CadPolyline.Vertex(P(p, xf))), false, pr));
        count('矢印'); return true;
      }
      case 0x95: {
        const tip = pt(h0 + 2), dir = pt(h0 + 3), len = X(h0 + 4), ang = Y(h0 + 4);
        if (!tip || !dir || n < 5 || !(len > 0) || !ok(ang)) throw new Error('矢印が読めない');
        const dl = Math.hypot(dir.x, dir.y) || 1, ux = dir.x / dl, uy = dir.y / dl, half = (ang / 2) * Math.PI / 180;
        push(new CadPolyline(arrowHead(tip, ux, uy, len, half).map(p => new CadPolyline.Vertex(P(p, xf))), false, pr));   // 【変更 0.1692】矢じりは arrowHead
        count('矢印'); return true;
      }
      case 0x86: {   // 点を全部通る開いたなめらかな曲線
        const c = U32(h0 + 2, 4), vs: Point2D[] = [];
        for (let k = 2; k < n && k < 2 + c; k++) { const p = pt(h0 + k), q = vs[vs.length - 1]; if (p && (!q || q.x !== p.x || q.y !== p.y)) vs.push(p); }
        if (vs.length < 2) throw new Error('曲線の点が足りない');
        push(new CadPolyline(openSpline(vs).map(p => new CadPolyline.Vertex(P(p, xf))), false, pr)); count('曲線'); return true;
      }
      case 0x87: {   // 閉じたなめらかな曲線 (並びは 0x86 と同じ)
        const c = U32(h0 + 2, 4), vs: Point2D[] = [];
        for (let k = 2; k < n && k < 2 + c; k++) { const p = pt(h0 + k), q = vs[vs.length - 1]; if (p && (!q || q.x !== p.x || q.y !== p.y)) vs.push(p); }
        if (vs.length > 1 && vs[0]!.x === vs[vs.length - 1]!.x && vs[0]!.y === vs[vs.length - 1]!.y) vs.pop();
        if (vs.length === 1) { count('大きさ 0 の図形'); return true; }
        if (vs.length < 3) throw new Error('閉じた曲線の点が足りない');
        push(new CadPolyline(closedSpline(vs).map(p => new CadPolyline.Vertex(P(p, xf))), true, pr)); count('曲線'); return true;
      }
      case 0x98: {
        // 【追加 0.1677】模様のハッチングを線分に分けたもの (まとまりの中だけ): 2 行目の 4 バイト目 = 線分の数 c、2 行目から 2c 行が端の点の組。
        //   本体の終わりの方にある 0x98 (まとまりの外) は書体の字形らしく、描かない
        const c = U32(h0 + 2, 4);
        if (!groupOf(h0) || c < 1 || 2 + 2 * c !== n) return false;
        for (let k = 0; k < c; k++) {
          const a = pt(h0 + 2 + 2 * k), b = pt(h0 + 3 + 2 * k);
          if (a && b) push(new CadLine(P(a, xf), P(b, xf), pr));
        }
        count('ハッチングの線'); return true;
      }
      case 0x94: {
        // 【追加 0.1677】ハッチング: 2 行目 = まとまり A の番号、種類 (11 = 塗りつぶし、12・13 = 模様)、まとまり B の番号、倍率 (2 つ)。
        //   A の中の 0x91 が境界の点の並び (2 行目の 4 バイト目 = 点の数)。A・B の 0x21 は境界の元の図形を指す
        //   (【変更 0.1678】その図形は描かない。0.1691 で注釈を直した)。
        //   色は 0x94 のペン (0 はレイヤの色)。塗りつぶしは見本 199 個の 9 割以上で、小さな印 (鉄筋の断面など) や表題の塗り。
        //   模様 (12・13) は A の中の 0x98 に線分として入っているので、それを描く (0x98)。A に 0x98 が無ければ 45° の斜線で示す
        if (n < 3) return false;
        const kind = U32(h0 + 2, 8), a = U32(h0 + 2, 4);
        const b = (members.get(a) || []).find(m => m.t === 0x91 && !m.hidden && m.n >= 5);
        if (!b) return false;
        if (kind !== 11 && (members.get(a) || []).some(m => m.t === 0x98)) return false;
        const cnt = U32(b.r + 2, 4), vs: Point2D[] = [];
        for (let k = 2; k < b.n && (cnt < 3 || k < 2 + cnt); k++) { const p = pt(b.r + k); if (p) vs.push(P(p, xf)); }
        if (vs.length < 3) throw new Error('ハッチングの境界が読めない');
        if (kind === 11) {
          const h = new CadHatch([vs], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, pr);
          // 小さな塗り (鉄筋の断面・矢じりなど) は濃く塗る。大きな塗り (表題の枠など) は上の文字が読めるよう薄く塗る
          //   【変更 0.3511】DynaCAD ビューアは塗りをペンの色の細かい網目で描くので、黒い地では暗い赤・暗い緑に見える
          //   (別の色の表は使っていない。005 で拡大して確かめた)。白い地では薄く塗ると同じ見え方になる
          let area = 0;
          for (let k = 0; k < vs.length; k++) { const p = vs[k], q = vs[(k + 1) % vs.length]; area += p.x * q.y - q.x * p.y; }
          // 【追加 0.13051】透けの段 (rust/kernels の dcz_emit の fill_level と dcz.ts の case 9 と同じ)
          const code = fillCode(h0);
          const level = new Map([[2, 1], [3, 0.75], [4, 0.5], [5, 0.25]]).get(code);
          if (code === 6 || code === 7) { push(new CadWipeout(vs, false, pr)); if (meta.version === '7') levelFill.on = true; }
          else if (level === undefined && code >= 0) { --budget; levelFill.unseen++; }
          else if (level === undefined) {
            h.opaque = Math.abs(area) / 2 < 100 * sx * sx;
            if (h.opaque) pushFill(h); else if (--budget >= 0) under.push(h);   // 【変更 0.1678】薄い塗りは文字・線の下に (DynaCAD も下に塗る)
          } else {
            const s = level < 1 ? dczFillProps(pr, layers, meta.background, level) : null;
            const g = s ? new CadHatch([vs], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, s.fp) : h;
            g.opaque = true;
            if (!(Math.abs(area) / 2 < 100 * sx * sx) || level < 1) g.printTint = level;
            if (s?.print) g.printColor = s.print;
            if (meta.version === '7') levelFill.on = true;
            pushFill(g);
          }
          count('塗りつぶし'); return true;
        }
        const scl = X(h0 + 2);
        push(new CadHatch([vs], CadHatch.HatchType.LINE_PATTERN, '', 45 + rotDeg, 2 * sx * (scl > 0.05 && scl < 20 ? Math.sqrt(scl) : 1), pr));
        count('ハッチング'); return true;
      }
      default: return false;
    }
  };
  // 字の枠の四隅 (5 左上・6 右上・7 右下・8 左下) と、字の幅・高さ (u32 5 の行)、本文 (u32 = 本文の行数)
  const emitText = (h0: number, n: number, pr: EntityProperties, xf: Xf, sx: number, rotDeg: number): boolean => {
    if (n < 12) throw new Error('文字の記録が短い');
    const tl = pt(h0 + 5), tr = pt(h0 + 6), bl = pt(h0 + 8);
    // 字の高さ: 版 12 以降は u32 5 の行 (0〜3 バイト目が 0) の 24 バイト目、版 7 は 11 行目の 24 バイト目
    let ch = 0, body = -1, bodyRows = 0;
    for (let k = 9; k < n; k++) {
      const q = h0 + k;
      if (U32(q, 0) === 0 && U32(q, 4) === 5) { ch = Y(q); break; }
    }
    const found = ch > 0 && ch < 1000;
    if (!found) ch = Y(h0 + 11);
    // 本文: 0〜3 バイト目が種類、4 バイト目の u32 が行の数、8 バイト目から字 (空でない最初のもの)
    for (let k = 11; k < n; k++) {
      const q = h0 + k, m = U32(q, 4);
      if (U32(q, 0) === B(h0, 0) && m >= 1 && m <= n - k && B(q, 8) !== 0) { body = q; bodyRows = m; break; }
    }
    // 版 7 の形は 14 行目が書体名、16 行目が本文 (rust/kernels の emit_text と同じ)
    if (body === h0 + 14 && bodyRows === 1 && 16 < n && B(h0 + 15, 8) === 0 && U32(h0 + 16, 0) === B(h0, 0)) {
      const m = U32(h0 + 16, 4);
      if (m >= 1 && m <= n - 16) { body = h0 + 16; bodyRows = m; }
    }
    // 【追加 0.6491】本文の行の種類 (0〜3 バイト目) が 0 の記録もある (書体名の行と同じ 0。作者の見本の 3 つで 1 字の文字に多い)。
    //   0.6346 までは「文字の本文が見つからない」として描かなかった。種類が 0 の行の 1 つ目は書体名なので、その次のものを本文にする
    if (body < 0) {
      let font = false;
      for (let k = 11; k < n; k++) {
        const q = h0 + k, m = U32(q, 4);
        if (U32(q, 0) !== 0 || m < 1 || m > n - k || B(q, 8) === 0) continue;
        if (!font) { font = true; continue; }
        body = q; bodyRows = m; break;
      }
    }
    if (body < 0) throw new Error('文字の本文が見つからない');
    const text = str(body, 8, bodyRows).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    if (!text) return true;
    if (meta.version === '7' && !found && tl && bl) { const l = text.split('\n').length; ch = Math.hypot(tl.x - bl.x, tl.y - bl.y) / (l + (l - 1) / 8); }
    if (tl && tr && bl) placeText(text, tl, tr, bl, ch, pr, xf, sx, rotDeg);
    else {
      // 枠が未設定 (DBL_MAX) の文字は、2 行目 = 左下の点、4 行目 = 角度 (度)
      const at = pt(h0 + 2), ang = X(h0 + 4);
      if (!at || !(ch > 0)) throw new Error('文字の位置が読めない');
      const lines = text.split('\n'), rot = (ok(ang) ? ang : 0) + rotDeg, rad = rot * Math.PI / 180;
      lines.forEach((ln, k) => {
        if (!ln.trim()) return;
        const d = ch * 1.5 * k, p = new Point2D(at.x + Math.sin(rad) * d, at.y - Math.cos(rad) * d);
        const t = new CadText(P(p, xf), ch * sx, ln, rot, 1.0, '', 0, 0, null, pr);
        t.literal = true;
        push(t);
      });
    }
    count('文字'); return true;
  };
  const placeText = (text: string, tl: Point2D, tr: Point2D, bl: Point2D, ch: number, pr: EntityProperties, xf: Xf, sx: number, rotDeg: number) => {
    const lines = text.split('\n');
    const wx = tr.x - tl.x, wy = tr.y - tl.y, w = Math.hypot(wx, wy);
    const hx = tl.x - bl.x, hy = tl.y - bl.y, hBox = Math.hypot(hx, hy);
    const ux = w > 0 ? wx / w : 1, uy = w > 0 ? wy / w : 0;
    const vx = hBox > 0 ? hx / hBox : -uy, vy = hBox > 0 ? hy / hBox : ux;
    const pitch = hBox / lines.length;
    const h = ch > 0 && ch <= pitch * 1.5 ? ch : pitch * 0.8;
    if (!(h > 0)) return;
    const rot = Math.atan2(uy, ux) * 180 / Math.PI + rotDeg;
    lines.forEach((ln, k) => {
      if (!ln.trim()) return;
      const d = pitch * (k + 1) - (pitch - h) / 2;
      const p = new Point2D(tl.x - vx * d, tl.y - vy * d);
      const t = new CadText(P(p, xf), h * sx, ln, rot, 1.0, '', 0, 0, null, pr);
      t.literal = true;
      if (lines.length === 1 && w > 0) t.fitW = w * sx;
      push(t);
    });
  };
  // 引出線付きの文字: 3 行目 = 文字の位置、5 行目から引出線の点 (u32 = 点の数)、8 行目 = 本文、13 行目の 24 バイト目 = 字の高さ
  const emitLeader = (h0: number, n: number, pr: EntityProperties, xf: Xf, sx: number, rotDeg: number): boolean => {
    // 【変更 0.6212】本文の後の字の高さの行が無い短い記録 (9 行、本文は全角の空白 1 字) もある。0.6211 までは 14 行より短いものを
    //   「引出線の記録が短い」として線も描かなかった (作者の見本の 3 つ)。字の高さが無ければ 3 mm
    if (n < 7) throw new Error('引出線の記録が短い');
    const np = U32(h0 + 5, 4);
    const vs: Point2D[] = [];
    for (let k = 0; k < np && 5 + k < n; k++) { const p = pt(h0 + 5 + k); if (p) vs.push(p); }
    if (vs.length >= 2) push(new CadPolyline(vs.map(p => new CadPolyline.Vertex(P(p, xf))), false, pr));
    // 【変更 0.1371】本文の行は記録の中に限る (点の数が壊れていると、0.1370 までは記録の外の行を本文として読んだ)
    const at = pt(h0 + 3), tRow = h0 + 5 + np, rowsN = 5 + np < n ? U32(tRow, 4) : 0;
    if (at && rowsN >= 1 && 5 + np + rowsN <= n) {
      const text = str(tRow, 8, rowsN).replace(/\r\n?/g, '\n').trim();
      let h = 13 < n ? Y(h0 + 13) : 0;
      if (!(h > 0.1 && h < 100)) h = 3;
      if (text) {
        // 文字は引出線の棚 (最後の 2 点) の上。棚が左へ延びていれば右寄せ
        const last = vs[vs.length - 1], prev = vs[vs.length - 2];
        const right = !!(last && prev && last.x < prev.x);
        const t = new CadText(P(at, xf), h * sx, text.split('\n')[0], rotDeg, 1.0, '', right ? 2 : 0, 0, right ? P(at, xf) : null, pr);
        t.literal = true;
        push(t);
      }
    }
    count('引出線'); return true;
  };

  // 【追加 0.6212】丸の付いた符号 (通り芯の X1・Y1 など): 引出線付きの名前 (0x93) と同じ種類で、5 行目 = 丸の中心 (u32 0)、6 行目の X = 半径、
  //   7 行目から引出線の点 (u32 = 点の数、線の端・丸の縁)、その次の行 = 本文 (u32 = 行数)。0.6211 までは 5 行目の点の数 0 を読めないとして
  //   描かず、「引出線の点の数が読めない」と出していた (作者の見本の通り芯の符号。縮小画像には丸と符号が写っている)
  const emitBubble = (h0: number, n: number, pr: EntityProperties, xf: Xf, sx: number, rotDeg: number): boolean => {
    const c = pt(h0 + 5), r = X(h0 + 6), np = U32(h0 + 7, 4);
    if (!c || !(r > 0 && r < 1000) || Y(h0 + 6) !== 0 || np < 1 || 7 + np >= n) return false;
    const tRow = h0 + 7 + np, rowsN = U32(tRow, 4);
    if (rowsN < 1 || 7 + np + rowsN > n) return false;
    push(new CadCircle(P(c, xf), r * sx, pr));
    const vs: Point2D[] = [];
    for (let k = 0; k < np; k++) { const p = pt(h0 + 7 + k); if (p) vs.push(p); }
    if (vs.length >= 2) push(new CadPolyline(vs.map(p => new CadPolyline.Vertex(P(p, xf))), false, pr));
    const text = str(tRow, 8, rowsN).replace(/\r\n?/g, '\n').trim().split('\n')[0];
    if (text) {
      const t = new CadText(P(c, xf), r * sx, text, rotDeg, 1.0, '', 1, 2, P(c, xf), pr);
      t.literal = true;
      push(t);
    }
    count('丸の付いた符号'); return true;
  };

  // 【追加 0.1343】引出線付きの名前 (材料名など): 3 行目 = 文字の下の中央、5 行目から引出線の点 (u32 = 点の数、
  //   先・折れ目・棚の端)、その次の行 = 本文 (u32 = 行数)、その後の u32 5 の行 = 字の幅と高さ
  const emitLabel = (h0: number, n: number, pr: EntityProperties, xf: Xf, sx: number, rotDeg: number): boolean => {
    if (n < 7) throw new Error('引出線の記録が短い');
    const np = U32(h0 + 5, 4);
    if (np === 0 && n >= 10) { const done = emitBubble(h0, n, pr, xf, sx, rotDeg); if (done) return true; }
    if (np < 1 || 5 + np > n) throw new Error('引出線の点の数が読めない');
    const vs: Point2D[] = [];
    for (let k = 0; k < np; k++) { const p = pt(h0 + 5 + k); if (p) vs.push(p); }
    if (vs.length >= 2) {
      push(new CadPolyline(vs.map(p => new CadPolyline.Vertex(P(p, xf))), false, pr));
      // 先の矢印: 4 行目 = 矢の長さと開きの角度 (度)
      let len = X(h0 + 4), ang = Y(h0 + 4);
      const tip = vs[0], nx = vs[1];
      if (meta.version === '7' && len === 0 && ang === 0) { len = 3; ang = 20; }
      const dl = Math.hypot(nx.x - tip.x, nx.y - tip.y);
      if (len > 0 && len < 100 && ang > 0 && ang < 90 && dl > 0) {
        const ux = (nx.x - tip.x) / dl, uy = (nx.y - tip.y) / dl, half = (ang / 2) * Math.PI / 180;   // 0x95 の矢印と同じく、角度は開き全体
        push(new CadPolyline(arrowHead(tip, ux, uy, len, half).map(p => new CadPolyline.Vertex(P(p, xf))), false, pr));   // 【変更 0.1692】0x95 と同じ arrowHead
      }
    }
    // 名前の無い引出線 (矢印だけ) は 7 行で、ここで終わり
    if (5 + np >= n) { count('引出線'); return true; }
    const at = pt(h0 + 3), tRow = h0 + 5 + np, rowsN = U32(tRow, 4);
    let h = 0;
    for (let q = tRow + 1; q < h0 + n; q++) if (U32(q, 0) === 0 && U32(q, 4) === 5) { h = Y(q); break; }
    if (meta.version === '7' && !(h > 0.1 && h < 1000)) { const max = pt(h0 + 1); if (at && max) h = max.y - at.y; }
    if (!(h > 0.1 && h < 1000)) h = 3;
    if (at && rowsN >= 1 && rowsN < n) {
      const text = str(tRow, 8, rowsN).replace(/\r\n?/g, '\n').trim().split('\n')[0];
      if (text) {
        // 【変更 0.1737】名前の位置 (4 行目) が棚の端にあるもの (01　位置図の「事業位置」) は、そこから右へ書く (左揃え)。
        //   棚の中ほどにあるもの (ほかの見本は全部) は今までどおり中央揃え。0.1736 までは全部を中央揃えにしたので、端にあるものは
        //   名前の半分が引出線に重なっていた
        const end = vs[vs.length - 1], mid = vs.length >= 2 ? new Point2D((end.x + vs[vs.length - 2].x) / 2, (end.y + vs[vs.length - 2].y) / 2) : end;
        const left = vs.length >= 2 && Math.hypot(at.x - end.x, at.y - end.y) < Math.hypot(at.x - mid.x, at.y - mid.y);
        const t = left ? new CadText(P(at, xf), h * sx, text, rotDeg, 1.0, '', 0, 0, null, pr) : new CadText(P(at, xf), h * sx, text, rotDeg, 1.0, '', 1, 0, P(at, xf), pr);
        t.literal = true;
        push(t);
      }
    }
    count('引出線'); return true;
  };

  // 部品の配置: 2 行目 = 位置 (4 バイト目の u32 = 部品の番号)、5・6 行目 = 回転と倍率の行列の行
  const drawInsert = (h0: number, n: number, mv?: { dx: number; dy: number }) => {
    meta.inserts++;
    if (n < 7) throw new Error('部品の配置の記録が短い');
    const k = U32(h0 + 2, 4), at = pt(h0 + 2);
    const d = defs[defAt(k)];
    if (!d || !at) throw new Error('部品 ' + k + ' が部品の表に無い');
    if (!d.ents.length) throw new Error('部品 ' + k + ' の中身が見つからない');
    const a = X(h0 + 5), b = Y(h0 + 5), c = X(h0 + 6), e = Y(h0 + 6);
    if (![a, b, c, e].every(ok)) throw new Error('部品の配置の行列が読めない');
    const xf = (p: Point2D) => {
      const dx = p.x - d.base.x, dy = p.y - d.base.y;
      return new Point2D(at.x + (mv ? mv.dx : 0) + a * dx + b * dy, at.y + (mv ? mv.dy : 0) + c * dx + e * dy);
    };
    const sx = Math.sqrt(Math.abs(a * e - b * c)) || 1;
    const rotDeg = Math.atan2(c, a) * 180 / Math.PI;
    // 【追加 0.6733】部品の中のまとまりへの参照 (0x20) は、まとまりの中身を部品と同じ写し方で描く (入れ子は 8 段まで)
    const drawGroup = (g: number, depth: number, seen: Set<number>) => {
      if (depth > 8 || seen.has(g)) return;
      seen.add(g);
      for (const m of members.get(g) || []) {
        if (m.hidden) continue;
        if (m.t === 0x20) { if (m.n >= 3) drawGroup(U32(m.r + 2, 4), depth + 1, seen); continue; }
        try { emit(m.t, m.r, m.n, xf, sx, rotDeg); } catch (err) { ParseWarn.skip(m.r + ' 行目 (部品の中のまとまり)', err); }
      }
    };
    placedOn = secLayer[attrRow(h0)];
    for (const de of d.ents) {
      const q = de.rows;
      if (de.t === 0x20 && de.viaInsert) { if (de.n >= 3) drawGroup(U32(q + 2, 4), 1, new Set()); continue; }
      try { emit(de.t, q, de.n, xf, sx, rotDeg); } catch (err) { ParseWarn.skip(q + ' 行目 (部品の中)', err); }
    }
    placedOn = 0;
    meta.insertsDrawn++;
  };
  return { ents, under, pasted, fills, levelFill, left: () => budget, emit, drawInsert };
}

/* 【追加 0.13051】rust/kernels の dcz_layout の show_unplaced_views と同じ */
function unplacedViews(rs: DczRows, recs: DczRec[], defs: Def[], defsEnd: number, byNo: number[] | null, rowsAll: number[] | null) {
  const found: { head: number; from: number; end: number }[] = [];
  const { nRows, U32, B } = rs;
  const placed = new Set<number>();
  for (const x of recs) if (x.t === 0x10 && x.n >= 7) { const i = U32(x.r + 2, 4) - 1; placed.add(byNo ? (byNo[i] ?? -1) : i); }
  let pos = 0;
  for (const row of rowsAll || defs.map(d => d.row)) {
    const s = U32(row - 6, 4), c = U32(row - 6, 8);
    if (s !== pos || c === 0) break;
    pos += c;
    const k = defs.findIndex(d => d.row === row);
    if (k < 0 || defs[k].prefixed || placed.has(k)) continue;
    const head = defsEnd + 1 + s, end = head + c;
    if (end > nRows || U32(head, 0) !== 0 || U32(head, 4) !== 1 || B(head, 8) === 0) continue;
    for (let q = head + 1; q < Math.min(head + 8, end); q++) {
      const m = U32(q, 4), tot = U32(q, 8);
      if (U32(q, 0) !== 0 || m < 2 || m > 64 || tot < 1 || q + m + tot !== end || (B(q, 3) & 0x80) !== 0) continue;
      if (!runTable(rs, q, m, tot) || !layerColumn(rs, q, m)) continue;
      found.push({ head, from: q + m, end });
      break;
    }
  }
  return found;
}
