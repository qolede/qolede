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
//              レイヤは図形の行には無く、レイヤの区分の表 (readLayerSections。【変更 0.6941】rust/kernels の dcz_tables) から引く。【変更 0.3233】0.1362 から表で引いているのに、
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
import { FormatError } from '../common/errors';
import { openKernels, takeF64, takeResult, withKernels, type KernelsExports } from '../common/kernels';   // 【追加 0.6344】【変更 0.6941】図面ごとに起こす部品 (openKernels)
import { splitWmfc } from '../common/wmfc';   // 【追加 0.3351】
import { dczPaper, dczThumbnail } from './dcz-thumb';   // 【追加 0.1761】【変更 0.1781】用紙
import { dczPaperScore, dczPickPaper } from './dcz-paper';   // 【追加 0.1781】
import { CAD_EXPAND_DOC_ENTITIES, DCZ_DECLARED_BYTES, DCZ_EXPANDED_BYTES, DCZ_IMAGES, DCZ_LAYERS, DCZ_LINE_TYPES, DCZ_RECORD_ROWS, DCZ_SANE_COORD } from '../common/limits';
import { CadArc, CadCircle, CadColor, CadDocument, CadEllipse, CadHatch, CadHeader, CadLayer, CadLine, CadPolyline, CadText, CadWipeout, EntityProperties, PaperLayout, ParseProgress, ParseWarn, Point2D, Bounds2D } from './model';
import type { CadEntity, SxfRaster } from './model';
import type { DczPaperScore } from './dcz-paper';   // 【追加 0.1781】

const ROW = 32;
const DCZ_CHUNK_ROWS = 1 << 18;   // 【追加 0.6344】本体を戻すとき WebAssembly に 1 度に渡す行の数 (8 MB。入力と合わせて部品のメモリーが 32 MB を超えないように)
const DCZ_STEP_ROWS = 1 << 19;   // 【追加 0.6941】本体を戻すとき 1 度に進める行の数 (16 MB ごとに進み具合を知らせる)
const SIG = 'DynaCAD';
/* 【追加 0.1343】版ごとの、本体を戻した後の大きさが書いてある位置 (初期行から何バイト前か) */
const DCZ_SIZE_BACK: Record<string, number> = { '7': 152, '9': 152, '12': 152, '16': 154, '21': 162 };
/* ペンの色の既定 (見本の先頭の表と同じ。表が見つからないときに使う) */
const DEFAULT_PENS: number[][] = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [255, 255, 255],
  [192, 0, 128], [192, 128, 64], [255, 128, 0], [128, 192, 128], [0, 128, 255], [128, 64, 255], [192, 192, 192], [128, 128, 128]];

export interface DczMeta {   // DynaCAD の図面の情報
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
  background: string; // 【追加 0.1676】DynaCAD ビューアの画面の地の色 (#rrggbb。色の表が無ければ '')。用紙の色として描く
  extraRows: number;   // 【追加 0.1343】図面の後ろの索引 (u32 0 の後に 00 02 00 00 の行が続く) から先の行の数。描かない
  groups: number;      // 【追加 0.1677】まとまりの表の件数 (0 = 表が無い)
  groupsDrawn: number; // 【追加 0.1677】参照から辿れて描いたまとまりの数
  partFile: boolean;   // 【追加 0.1677】部品のファイル (.pzd。署名の後が 1A 00 02)
  subViews: number;    // 【追加 0.4501】描かなかった版 7 の部分図の中身の数 (dczMarkSubViews)
  /* 【追加 0.1781】用紙の大きさ (mm)・縮小画像との重なり (原点を中心にした用紙と図形全体の F 値)・用紙の範囲で開いたか */
  paper?: { width: number; height: number; score: DczPaperScore | null; used: 'paper' | 'corner' | null };
}

/* 部品 (基点と中身の記録)。【変更 0.10941】範囲・表の行・印は dcz_layout の中だけで使う */
interface Def { base: Point2D; ents: { t: number; rows: number; n: number; viaInsert?: boolean }[] }

export const DczReader = {
  isDcz(u8: Uint8Array): boolean {   // DynaCAD の .dcz の形か
    if (u8.length < 32) return false;
    let s = '';
    for (let i = 0; i < SIG.length; i++) s += String.fromCharCode(u8[i]);
    return s === SIG && u8[7] >= 0x30 && u8[7] <= 0x39;
  },
  /* 版と題名 */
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
  /* 【追加 0.1761】先頭近くの縮小画像 (8 ビットの DIB) を RGBA にする (中身は dcz-thumb。一覧の縮小画像は本体を読まずにこれを使う) */
  thumbnail: dczThumbnail,
  /* 【追加 0.1677】部品のファイル (.pzd) か。中身は .dcz と同じ形で、署名の 1A の後が 00 02 (.dcz は 00 01)。部品 1 つの定義だけが入る */
  isPartFile(u8: Uint8Array): boolean {
    const eof = u8.indexOf(0x1a, 0);
    return eof > 0 && eof < 64 && u8[eof + 1] === 0 && u8[eof + 2] === 2;
  },
  /* 本体の始まりの候補 (FF × 32 + 00000000 03000000 の位置 + 28) */
  candidates(u8: Uint8Array): number[] {
    // 【変更 0.2121】0xFF の並びの外は indexOf (ブラウザーの速い探し) で次の 0xFF まで飛ぶ。0.2120 までは全部のバイトを 1 つずつ見ていた
    // 【変更 0.6941】探すのは rust/kernels (dcz_doc.rs の dcz_candidates。0.6940 までの TypeScript をそのまま写した)
    return onBytes(u8, (k, p, n) => u32Result(k, k.dcz_candidates(p, n)));
  },
  /* 0 の省略を戻し、行ごとの XOR を戻す。maxBytes で打ち切る */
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
  /* 【追加 0.1343】本体を戻した後の大きさ (バイト)。初期行 (候補 + 4) の決まった数だけ前に u32 で書いてある
   *  (版 7・9・12 は 152、16 は 154、21 は 162 バイト前。作者から受け取った解析の報告の 171 個と手元の見本 13 個で一致)。
   *  本体の後ろには「画面設定1」…の名前が並ぶ (読み終えた位置 + 10)。版が表に無いときは 3 つの位置を試し、この名前で確かめる。
   *  分からなければ 0 */
  declaredSize(u8: Uint8Array, cand: number, version: string): number {
    // 【変更 0.6941】読むのは rust/kernels (dcz_declared)。版が表に無いときに本体を戻して終わりの位置を見る所は、戻さずに読み進めるだけにした (結果は同じ)
    return onBytes(u8, (k, p, n) => k.dcz_declared(p, n, cand, DCZ_SIZE_BACK[version] || 0, DCZ_DECLARED_BYTES, DCZ_EXPANDED_BYTES) >>> 0);
  },
  /* 【追加 0.1361】本体の後ろ (表示の設定の後) に入っている画像 (JPEG・WMF・TIFF)。番号の順 (1 から) に返す。
   *  見本 03・04 は 1 枚で、EOI (FF D9) の後は 0 が並んでファイルが終わる。2 枚以上の区切りは見本が無く、
   *  EOI の後に 0 が 4 バイト以上続く所 (またはファイルの終わり) を 1 枚の終わりと見る (推測) */
  images(u8: Uint8Array, from: number): Uint8Array[] {
    // 【追加 0.1362】貼り付けた表など (OLE) の見た目の WMF。「u32 0、u32 8、幅、高さ (0.01 mm)、4 バイト」の後に
    //   WMF (01 00 09 00 00 03、7 バイト目から u32 の大きさ (2 バイト単位)) が続く (見本 p1-7・9・11。DynaCAD に読み込んだ Excel の表)。
    //   描く側 (app の sxf-raster) が読めるよう、一太郎・RTF と同じ「METAFILE」の 48 バイトの頭を付ける (32 = 写像の種類 8、36・40 = 幅・高さ)
    // 【変更 0.6941】探すのは rust/kernels (dcz_images)。見つけた位置からバイト列を切り出す所 (imagesAt) だけ JS
    return onBytes(u8, (k, p, n) => imagesAt(u8, u32Result(k, k.dcz_images(p, n, from, DCZ_IMAGES))));
  },

  /* 【追加 0.1362】WMF に一太郎・RTF と同じ「METAFILE」の 48 バイトの頭を付ける (32 = 写像の種類 8 (MM_ANISOTROPIC)、36・40 = 幅・高さ (0.01 mm)) */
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
  /* 【追加 0.3351】end の直前が MFC の CArchive の新しい型の印「FF FF、u16 版、u16 長さ、型の名前 (英数字)」か。【変更 0.6941】見るのは rust/kernels */
  isOleClassName(u8: Uint8Array, end: number): boolean {
    return onBytes(u8, (k, p, n) => k.dcz_is_ole_class(p, n, end) === 1);
  },
  /* 【追加 0.1362】貼り付けた OLE の物 (Excel の表など) の見た目。本体の後ろに「01 80 00 01、u16 0、u16 番号」の頭と OLE の複合文書
   *  (D0 CF 11 E0 …) が番号の順に並び、その後ろに「u32 2、u32 0、幅、高さ (0.01 mm)、4 バイト」+ WMF の見た目が続く (見本 p1-11)。
   *  番号 → METAFILE の頭を付けた WMF */
  oleImages(u8: Uint8Array, from: number): Map<number, Uint8Array> {
    // 【変更 0.3351】0x96 の番号は物の並びの順 (1 から)。頭の u16 (頭の 18 バイト前) は消した物の番号を詰めない通し番号で、
    //   消した物があるとずれる (p1-11 は 15、p7-50 は 12・13 が無い。DynaCAD ビューアの表と比べて確かめた)。これまではその u16 で引いていた
    // 【変更 0.6941】探すのは rust/kernels (dcz_ole_images と、型の名前を見る isOleClassName も)
    return onBytes(u8, (k, p, n) => oleImagesAt(u8, u32Result(k, k.dcz_ole_images(p, n, from, DCZ_IMAGES))));
  },

  /* 本体の後ろの「画面設定」(Shift_JIS) があるか */
  settingsAt(u8: Uint8Array, at: number): boolean {
    const key = [0x89, 0xe6, 0x96, 0xca, 0x90, 0xdd, 0x92, 0xe8];
    if (at < 0 || at + key.length > u8.length) return false;
    for (let k = 0; k < key.length; k++) if (u8[at + k] !== key[k]) return false;
    return true;
  },
  /* 座標のまともな図形の見出しの数 (始まりの候補を選ぶ) */
  score(dv: DataView, rows: number): number {
    // 【変更 0.6941】数えるのは rust/kernels (dcz_score)
    return onBytes(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), (k, p, n) => k.dcz_score(p, n, rows, DCZ_SANE_COORD));
  },
  /* 【追加 0.1676】色の表 (256 色) と背景の色。DynaCAD ビューアで見本 13 個を開いて色を突き合わせて分かった形:
   *    「77 BB BB 00」の後に R G B 0 で 256 色、続けて「66 BB CC 00、FF 55 88 00、背景、?、77 BB BB 00」。
   *  ペン n (1〜255) は表の n − 1 番目。版 12〜21 の多くは 16 色の組が 16 回並ぶ形 (1〜16 は黒・赤・緑・青 …) だが、
   *  17 番より後に図面ごとの色がある (p7-4 の 18 = 緑、19 = 青)。版 7・9 と版 16 の一部は AutoCAD の色番号と同じ並び
   *  (1 = 赤、2 = 黄、3 = 緑、4 = 水色、5 = 青、6 = 赤紫、7 = 白か黒) で、Kikai の青い線はペン 5 だった。
   *  背景は図面ごとに違い (黒・白・薄い黄色 FFFFEE)、DynaCAD ビューアの画面の地の色と合う。見本 199 個すべてにこの形がある */
  palette(u8: Uint8Array, end: number): { colors: number[][]; background: number[] } | null {
    // 【変更 0.6941】探すのは rust/kernels (dcz_find)
    return paletteAt(u8, onBytes(u8, (k, p, n) => k.dcz_find(p, n, 0, end)));
  },
  /* ペンの色 16 色 (黒・赤・緑・青の並びを探す。見つからなければ既定)。【変更 0.1676】色の表 (palette) が無いときだけ使う。
   *  0.1675 までは常にこれで、版 7・9 の AutoCAD の並びの表を読めず既定の並びにしていた (Kikai の青が黄に、04-A-1 の黒が水色に)。
   *  また 016 では表より前の別の所に同じ並びがあり、そこを表として読んで全体が青くなっていた */
  pens(u8: Uint8Array, end: number): number[][] {
    return pensAt(u8, onBytes(u8, (k, p, n) => k.dcz_find(p, n, 1, end)));   // 【変更 0.6941】探すのは rust/kernels
  },

  /* 【追加 0.1343】線種の表。1 件 0x157 バイトで、名前の 0x58 バイト前に u32 (最初の件は件数)、0x54 バイト前から
   *  実線と空きの長さ (0.1 mm、double、0 で終わる、最大 10)、4 バイト前に画面用のビットの並び。
   *  最初の名前 (「破線」で始まる) を手がかりに探す。番号は 1 = 実線、2 = 表の 1 件目 … (255 = レイヤのとおり)。
   *  戻り値は線種の名前 (DCZ_<番号>) → DXF と同じ形の長さ (mm、空きは負) */
  lineTypes(u8: Uint8Array, end: number): { names: Record<number, string>; patterns: Record<string, number[]> } {
    return lineTypesAt(u8, onBytes(u8, (k, p, n) => k.dcz_find(p, n, 2, end)), end);   // 【変更 0.6941】「破線」を探すのは rust/kernels
  },

  // DynaCAD の図面を読む: 見出し → 本体 (圧縮と行ごとの XOR) を戻す → 行の表を読む (レイヤ・部品・まとまり・画像) → 図形にする → 開く範囲を用紙に合わせる
  parse(buffer: ArrayBuffer, _fileName?: string, paper?: string | null): CadDocument {   // paper = 利用者が選んだ用紙の色 (#rrggbb。無ければ図面どおり)
    const u8 = new Uint8Array(buffer);
    if (!DczReader.isDcz(u8)) throw new FormatError('DynaCAD の図面 (先頭が「DynaCAD」) ではありません');
    const head = DczReader.header(u8);
    // 【変更 0.6941】バイトと行をなめる所 (候補・本体を戻す・壊れの直し・表・画像探し) は rust/kernels (dcz_doc.rs) で行う。
    //   図面ごとに部品を起こし (openKernels)、ファイルを 1 度写して、戻した本体もその部品のメモリーに置いたまま表を読み、
    //   最後に JS が本体を写さずに読んで図形にする (DczBody。0.6940 までは本体を JS に戻して全部 TypeScript で読んだ。結果は同じ)
    const K = new DczBody(u8);
    const { k } = K;
    const cands = u32Result(k, k.dcz_candidates(0, 0));
    if (!cands.length) throw new FormatError('DynaCAD の図面の本体 (図形の並び) が見つかりません');
    // 【変更 0.1343】戻した後の大きさが書いてある候補を選ぶ (それが 1 つならそれ)。無ければ 0.1342 のとおり、
    //   候補ごとに先頭だけ戻して比べ、よい方を最後まで戻す
    const sizes = cands.map(c => k.dcz_declared(0, 0, c, DCZ_SIZE_BACK[head.version] || 0, DCZ_DECLARED_BYTES, DCZ_EXPANDED_BYTES) >>> 0);
    const withSize = cands.filter((_, i) => sizes[i] > 0);
    const pool = withSize.length ? withSize : cands;
    let best = pool[0], bestScore = -1;
    if (pool.length > 1) {
      for (const c of pool) {
        const sc = k.dcz_cand_score(c, DCZ_SANE_COORD);
        if (sc > bestScore) { bestScore = sc; best = c; }
      }
    }
    const declared = sizes[cands.indexOf(best)];
    const { truncated, end: bodyEnd, bytes: bodyBytes } = K.unpack(best, declared ? Math.min(declared, DCZ_EXPANDED_BYTES) : DCZ_EXPANDED_BYTES, declared);
    // 書いてある大きさで止めたとき (後ろに設定や画像が続く) は打ち切りではない
    if (declared > DCZ_EXPANDED_BYTES || (truncated && !(declared && bodyBytes === declared))) ParseWarn.skip('図形の本体', new Error('戻した大きさが上限を超えたので途中まで読んだ'));
    else if (declared && bodyBytes < declared) ParseWarn.cut('図形の本体', new Error('ファイルが途中で切れている (書いてある大きさ ' + declared + '、戻せたのは ' + bodyBytes + ')'));
    // 【変更 0.1676】色は 256 色の表から (palette)。無いときは 0.1675 までの 16 色
    const pal = paletteAt(u8, k.dcz_find(0, 0, 0, best));
    // 用紙の色を選んだときは、その色の用紙の図面として読む (同じ色のペンの黒白の入れ替えと、面の色の混ぜ方もその色で)
    if (pal && paper) pal.background = [1, 3, 5].map(i => parseInt(paper.slice(i, i + 2), 16));
    const pens = pal ? pal.colors : pensAt(u8, k.dcz_find(0, 0, 1, best));
    const lt = lineTypesAt(u8, k.dcz_find(0, 0, 2, best), best);
    // 本体の後ろの画像 (使うのは画像の枠 0x96・0x97 の記録があるときだけ。探すのは先に済ませ、ファイルの写しを放す)
    const imgFound = u32Result(k, k.dcz_images(0, 0, bodyEnd + 10, DCZ_IMAGES));
    const oleFound = u32Result(k, k.dcz_ole_images(0, 0, bodyEnd + 10, DCZ_IMAGES));
    k.dcz_file_free();
    // 【変更 0.1692】本体の行を読む小道具・表の読み取り・図形にする所を、この下の関数 (dczRows・readLayers・readLayerSections・
    //   readPartTable・findGroupTable・listRecords・reachGroups・assignParts・readImageNames・dczEmitter) に分けた
    //   (5 回目のリファクタリング。0.1691 までは 571 行の 1 つの関数。中身は字下げ以外そのまま)。
    //   【変更 0.6941】readLayerSections・findGroupTable・listRecords と readPartTable の行選びは rust/kernels の dcz_tables に移した
    // 【追加 0.3441】壊れた所の後ろを読み直す (dczRepair)。【変更 0.6941】rust/kernels の dcz_repair
    const fix = repairResult(k, k.dcz_repair(DCZ_SANE_COORD));
    if (fix.fixes) ParseWarn.skip('図形の本体', new Error('壊れた所を ' + fix.fixes + ' か所見つけ、その後ろを読み直した (' + fix.rows.map(r => r + ' 行目').join('・') + '。読めなかった ' + fix.dropped + ' 行は描かない)'));
    // 【変更 0.6941】レイヤの区分の表・まとまりの表・部品の表の候補・記録の並びは rust/kernels の dcz_tables。ここから後は部品を呼ばない (本体を写さずに読むため)
    // 【変更 0.10941】レイヤ・部品の表・版 7 の部分図・部品の中身・辿れるまとまり・画像の名前は rust/kernels の dcz_layout (dcz_layout.rs) が決める
    //   (0.10871 までの readLayers・readPartTable・dczMarkSubViews・assignParts・reachGroups・readImageNames をそのまま写した)
    // 【変更 0.10942】記録を図形にする所 (0.10941 までの dczEmitter と記録の繰り返し) は rust/kernels の dcz_emit (dcz_emit.rs)。
    //   ここは返った手順のとおりに物を作るだけ (dczBuild)
    const tab = K.tables(head.version, DczReader.isPartFile(u8));
    const { layerNames, layerPens, layerLts, layerShown, defs, subViews, groupsDrawn, imgNames, front, layerUnused } = tab.layout;
    /* 線種の番号 → 名前 (実線・レイヤのとおり・表に無い番号は '') */
    const ltName = (n: number) => (lt.names[n] ? 'DCZ_' + n : '');
    // 【追加 0.13051】描く順・色・画像の描き方を Viewer に合わせるのは版 9 以降 (版 7 の見え方は変えない)
    const v7 = head.version === '7';
    // 【追加 0.13051】用紙の色が分かる図面は表の色のまま。用紙と RGB がちょうど同じペンだけ、用紙の R・G・B の最大が 128 以下なら白、129 以上なら黒にする
    const color = (pen: number) => {   // ペンの番号の色
      if (!pen) return CadColor.byIndex(7);   // 【追加 0.12941】レイヤのペン 0 は既定の色 (白地で黒)。0.12931 まではペン 1 の色にしていた
      let c = pens[(Math.max(1, pen) - 1) % pens.length] || [0, 0, 0];
      // 用紙の色が分からないとき、黒と白は背景に合わせて反転する色 (ACI 7)
      if (!pal) return (c[0] === 0 && c[1] === 0 && c[2] === 0) || (c[0] === 255 && c[1] === 255 && c[2] === 255) ? CadColor.byIndex(7) : new CadColor(CadColor.RGB, c[0], c[1], c[2]);
      if (c.every((v, k) => v === pal.background[k])) c = Math.max(...pal.background) <= 128 ? [255, 255, 255] : [0, 0, 0];
      const out = new CadColor(CadColor.RGB, c[0], c[1], c[2]);
      out.asIs = true;
      return out;
    };
    const layers: Record<string, CadLayer> = {};
    const NO_LAYER = '(レイヤ無し)';
    const layerOf = (n: number) => {   // 番号のレイヤの名前 (初めてならレイヤを作る)
      const name = n >= 1 && n <= layerNames.length ? n + ' ' + layerNames[n - 1] : NO_LAYER;
      if (!layers[name]) {
        const col = n >= 1 && n <= layerNames.length ? color(layerPens[n - 1]) : CadColor.byIndex(7);
        Object.defineProperty(layers, name, { value: new CadLayer(name, col, n >= 1 && n <= layerNames.length ? layerShown[n - 1] : true, true, n >= 1 && n <= layerNames.length ? ltName(layerLts[n - 1]) : '', -1.0), enumerable: true, writable: true, configurable: true });
      }
      return name;
    };
    // 【追加 0.13051】使っていない空きの件 (14 バイト目の 0x01) は一覧に出さない (図形が指していれば、そのときに出る)
    layerNames.forEach((_, i) => { if (head.version === '7' || !layerUnused[i]) layerOf(i + 1); });
    const { secRows } = tab;

    // ---- 図形を並べる ----
    const meta: DczMeta = { version: head.version, title: head.title, start: best, rows: tab.nRows, declared, settings: DczReader.settingsAt(u8, bodyEnd + 10), truncated, counts: {}, ignored: {}, layers: layerNames, parts: defs.length, inserts: 0, insertsDrawn: 0, images: 0, hidden: 0, extraRows: 0, layerRows: secRows, hiddenLayers: 0, groups: 0, groupsDrawn: 0, partFile: DczReader.isPartFile(u8), subViews: 0, background: pal ? '#' + pal.background.map(v => v.toString(16).padStart(2, '0')).join('') : '' };
    const { grp, recs } = tab;
    if (grp) meta.groups = grp.starts.length;
    meta.extraRows = tab.extraRows;
    meta.subViews = subViews;   // 【追加 0.4501】
    if (grp) meta.groupsDrawn = groupsDrawn;
    const imgData = recs.some(rec => rec.t === 0x97 && !rec.hidden) ? imagesAt(u8, imgFound) : [];
    const oleData = recs.some(rec => rec.t === 0x96 && !rec.hidden) ? oleImagesAt(u8, oleFound) : new Map<number, Uint8Array>();
    const rasters: SxfRaster[] = [];

    const { ents, under, levelFill, unseen } = dczBuild(tab.ops, tab.strs, { meta, layers, layerOf, color, ltName, imgNames, imgData, oleData, rasters, layerPens });
    const inOrder = under.length ? under.concat(ents) : ents;
    const all = front.length ? drawFrontLast(inOrder, front) : inOrder;
    // 【変更 0.6212】図形の記録が 1 つも無い (消した図形だけの) 図面は、空の図面として開く (本体の画面が「図形が 1 つもありません」と案内する)。
    //   0.6211 までは「ファイルが壊れているか、形式が違う」と出ていた (作者の見本の 2 つ。縮小画像も白い、新しく作っただけの図面と設定の雛形)。
    //   記録があるのに描けるものが無いとき (部品の中身だけなど) は、今までどおり読み違いの疑いとして読めないことにする
    if (!all.length && !unseen && !recs.every(rec => rec.hidden)) throw new FormatError('DynaCAD の図面に描ける図形 (線・円・文字など) が見つかりません');
    const doc = new CadDocument(new CadHeader({}), layers, {}, all, [], lt.patterns);   // 【変更 0.1343】線種の表
    {   // 調べ用 (main に入れない): 0x87 の記録がどう扱われたか
      const body = new Uint8Array(k.memory.buffer, k.dcz_body_ptr() >>> 0, k.dcz_body_len() >>> 0), dv = new DataView(body.buffer, body.byteOffset, body.length);
      const B = (r: number, o: number) => body[r * ROW + o], U = (r: number, o: number) => dv.getUint32(r * ROW + o, true);
      const drawn = new Set(all.map(e => Number(e.properties().handle.slice(1))));
      const hex = (t: number) => t.toString(16);
      const where = (r: number) => tab.layout.defs.map((d, i) => d.ents.some(e => e.rows === r) ? i : -1).filter(i => i >= 0).join('/');
      const rs = recs.filter(x => x.t === 0x87);
      const out = ['0x87: ' + rs.length + ' 件、描いた ' + rs.filter(x => drawn.has(x.r)).length + '、版 ' + head.version + '、部品 ' + defs.length + '、配置 ' + recs.filter(x => x.t === 0x10).length];
      // 配置される部品ごとの中身の種類と数
      const placed = new Map<number, number>();
      for (const x of recs) if (x.t === 0x10 && x.n >= 7) { const no = U(x.r + 2, 4); placed.set(no, (placed.get(no) || 0) + 1); }
      for (const [no, c] of [...placed].slice(0, 12)) {
        const kinds: Record<string, number> = {};
        for (const [di, d] of tab.layout.defs.entries()) if (di === no - 1) for (const e of d.ents) kinds[hex(e.t)] = (kinds[hex(e.t)] || 0) + 1;
        out.push('部品番号 ' + no + ' x' + c + ': ' + JSON.stringify(kinds));
      }
      // 描かなかった 0x87 (部品の中のものは描いても出す)
      for (const x of rs.filter(y => y.part || !drawn.has(y.r)).slice(0, 30)) out.push('行 ' + x.r + ' n=' + x.n + ' c=' + U(x.r + 2, 4) + ' b1..3=' + [1, 2, 3].map(o => hex(B(x.r, o))).join(',') + ' b8..15=' + [8, 9, 10, 11, 12, 13, 14, 15].map(o => hex(B(x.r, o))).join(',') + ' part=' + +x.part + ' hidden=' + +x.hidden + ' sub=' + +!!x.sub + ' def=' + where(x.r) + ' drawn=' + +drawn.has(x.r));
      // 部品の表の行の範囲の外にある 0x87 の前後の手がかり: 直前の配置・直前の 0x20
      const refs = recs.filter(x => x.t === 0x20 && !x.hidden && x.n >= 3);
      out.push('0x20: ' + refs.length + ' 件、うち部品の中 ' + refs.filter(x => x.part).length + '、まとまりの表 ' + (grp ? grp.starts.length : 0));
      (meta as DczMeta & { diag?: string[] }).diag = out;
    }
    doc._dcz = meta;
    if (!v7 || levelFill) doc._drawOrder = true;   // 【追加 0.13051】レイヤごとにまとめず、「塗り、その後ろにファイルの順」で描く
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
// 【変更 0.6941】中身は rust/kernels の dcz_repair (dcz_doc.rs。0.6940 までの TypeScript の dczRepair・dczZeroShifts・dczTypeShift・
//   dczCoordShift・dczHistAll・dczQuality・dczSplit をそのまま写した)。ここは試験から本体だけを渡して直すための入口
/* 壊れた所を探して後ろを戻す (data をその場で書き換える)。返すのは直した所の数・0 にした (読まない) 行の数・直した所の行 */
export function dczRepair(data: Uint8Array): { fixes: number; dropped: number; rows: number[] } {
  const k = openKernels();
  const p = k.dcz_body_set(data.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, data.length).set(data);
  const out = repairResult(k, k.dcz_repair(DCZ_SANE_COORD));
  data.set(new Uint8Array(k.memory.buffer, k.dcz_body_ptr() >>> 0, data.length));
  return out;
}

// -------------------------------------------------------------------------------------------------
// 【追加 0.6941】rust/kernels (dcz_doc.rs) との受け渡し
// -------------------------------------------------------------------------------------------------
/* 部品を借りて、u8 を受け皿に置いて f を呼ぶ (DczReader の 1 つずつの関数を図面の読み取りの外から呼ぶとき) */
function onBytes<T>(u8: Uint8Array, f: (k: KernelsExports, ptr: number, len: number) => T): T {
  return withKernels((k, put) => { const d = put(u8); return f(k, d.ptr, d.len); });
}
/* 結果 (u32 の並び) を数の配列にする。_call は結果を置いた呼び出し (先に評価される) */
function u32Result(k: KernelsExports, _call: number): number[] {
  const b = takeResult(k);
  return Array.from(new Uint32Array(b.buffer, b.byteOffset, b.byteLength >> 2));
}
/* 結果を u32 の並びのまま見る (大きな結果。写すのは takeResult の 1 回だけ) */
function u32View(k: KernelsExports, _call: number): Uint32Array {
  const b = takeResult(k);
  return new Uint32Array(b.buffer, b.byteOffset, b.byteLength >> 2);
}
/* 【追加 0.10941】dcz_layout の結果: レイヤ・部品・まとまりの辿り・画像の名前 */
interface DczLayout {
  layerNames: string[]; layerPens: number[]; layerLts: number[]; layerShown: boolean[]; layerUnused: boolean[]; front: [number, number][];
  defs: Def[]; byNo: number[] | null; subViews: number; groupsDrawn: number;
  reached: Set<number>; owner: Map<number, number>; members: Map<number, DczRec[]>; imgNames: Map<number, string>;
}
/* dcz_tables の後に dcz_layout を呼び、記録に印 (部品の中身・部分図・部品の中のまとまりへの参照) を付けて結果を物にする */
function layoutResult(k: KernelsExports, recs: DczRec[], version: string, partFile: boolean): DczLayout {
  if (k.dcz_layout(version === '7' ? 1 : 0, partFile ? 1 : 0, DCZ_LAYERS, version === '21' ? 1 : 0) === 1) { takeResult(k); throw new RangeError('Offset is outside the bounds of the DataView'); }
  const j = JSON.parse(new TextDecoder().decode(takeResult(k))) as {
    layers: [string, number, number, number, number][]; front: [number, number][]; defs: [number, number, [number, number, number, number][]][]; byNo: number[] | null; flags: number[];
    sub: number; drawn: number; reached: number[]; owner: [number, number][]; members: [number, number[]][]; img: [number, string][];
  };
  j.flags.forEach((f, i) => {
    const rec = recs[i];
    rec.part = (f & 1) !== 0;
    if (f & 2) rec.sub = true;
    if (f & 4) rec.viaInsert = true;
  });
  const imgNames = new Map<number, string>();
  for (const [no, name] of j.img) imgNames.set(no, name);
  return {
    layerNames: j.layers.map(l => l[0]), layerPens: j.layers.map(l => l[1]), layerLts: j.layers.map(l => l[2]), layerShown: j.layers.map(l => l[3] === 1), layerUnused: j.layers.map(l => l[4] === 1), front: j.front,
    defs: j.defs.map(([x, y, es]) => ({ base: new Point2D(x, y), ents: es.map(([t, rows, n, via]) => (via ? { t, rows, n, viaInsert: true } : { t, rows, n })) })),
    byNo: j.byNo, subViews: j.sub, groupsDrawn: j.drawn,
    reached: new Set(j.reached), owner: new Map(j.owner), members: new Map(j.members.map(([g, is]) => [g, is.map(i => recs[i])])), imgNames,
  };
}
/* 【追加 0.10941】試験の入口: 戻した本体 data から表と振り分け (dcz_tables・dcz_layout) を読む */
export function dczLayout(data: Uint8Array, version: string, partFile = false): { recs: DczRec[]; layout: DczLayout } {
  const k = openKernels();
  const p = k.dcz_body_set(data.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, data.length).set(data);
  const r = u32View(k, k.dcz_tables(DCZ_LAYERS, DCZ_RECORD_ROWS));
  const o = 8 + r[4] + r[5], nr = r[6];
  const recs: DczRec[] = [];
  for (let i = 0; i < nr; i++) { const tf = r[o + 3 * i]; recs.push({ t: tf & 0xff, r: r[o + 3 * i + 1], n: r[o + 3 * i + 2], part: (tf & 0x100) !== 0, hidden: (tf & 0x200) !== 0 }); }
  return { recs, layout: layoutResult(k, recs, version, partFile) };
}
function repairResult(k: KernelsExports, call: number) {   // 部品の答え (数の並び) を、直した数・捨てた数・行に分ける
  const r = u32Result(k, call);
  return { fixes: r[0], dropped: r[1], rows: r.slice(2) };
}
/* 色の表の位置 (dcz_find の 0) から、256 色と背景の色 */
function paletteAt(u8: Uint8Array, i: number): { colors: number[][]; background: number[] } | null {
  if (i < 0) return null;
  const t = i + 4 + 1024;
  const colors: number[][] = [];
  for (let k = 0; k < 256; k++) colors.push([u8[i + 4 + k * 4], u8[i + 5 + k * 4], u8[i + 6 + k * 4]]);
  return { colors, background: [u8[t + 8], u8[t + 9], u8[t + 10]] };
}
/* ペンの色の表の位置 (dcz_find の 1) から 16 色 (見つからなければ既定) */
function pensAt(u8: Uint8Array, i: number): number[][] {
  if (i < 0) return DEFAULT_PENS;
  const pens: number[][] = [];
  for (let k = 0; k < 16; k++) pens.push([u8[i + k * 4 + 1], u8[i + k * 4 + 2], u8[i + k * 4 + 3]]);
  return pens;
}
/* 線種の最初の名前の位置 e0 (dcz_find の 2) から線種の表 (DczReader.lineTypes の説明のとおり) */
function lineTypesAt(u8: Uint8Array, e0: number, end: number): { names: Record<number, string>; patterns: Record<string, number[]> } {
  const names: Record<number, string> = {}, patterns: Record<string, number[]> = {};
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
}
/* dcz_images の結果 (1 件 5 つ: 種類 0 = JPEG・1 = WMF・2 = TIFF、始まり、長さ、幅、高さ) から画像のバイト列 */
function imagesAt(u8: Uint8Array, r: number[]): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i + 5 <= r.length; i += 5) out.push(r[i] !== 1 ? u8.slice(r[i + 1], r[i + 1] + r[i + 2]) : DczReader.wrapWmf(u8.subarray(r[i + 1], r[i + 1] + r[i + 2]), r[i + 3], r[i + 4]));
  return out;
}
/* dcz_ole_images の結果 (1 件 5 つ: 番号、始まり、長さ、幅、高さ) から番号 → METAFILE の頭を付けた WMF */
function oleImagesAt(u8: Uint8Array, r: number[]): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  for (let i = 0; i + 5 <= r.length; i += 5) out.set(r[i], DczReader.wrapWmf(u8.subarray(r[i + 1], r[i + 1] + r[i + 2]), r[i + 3], r[i + 4]));
  return out;
}

/* 図面 1 つの読み取りに起こした部品。ファイルの写し・戻した本体・レイヤの区分をその中に置く */
class DczBody {
  readonly k = openKernels();
  private readonly n: number;
  constructor(u8: Uint8Array) {
    this.n = u8.length;
    const p = this.k.dcz_file(u8.length) >>> 0;
    new Uint8Array(this.k.memory.buffer, p, u8.length).set(u8);
  }
  /* 本体を戻す (DczReader.unpack と同じ結果を部品の中に)。受け皿は書いてある大きさ、無ければ行の数を数えてちょうどに取る */
  unpack(pos: number, maxBytes: number, declared: number): { truncated: boolean; end: number; bytes: number } {
    const { k, n } = this;
    const maxRows = Math.max(0, Math.floor(maxBytes / ROW));
    const cap = declared ? maxRows : k.dcz_walk(pos, maxRows, n) >>> 0;
    k.dcz_unpack_begin(pos, cap, maxRows);
    for (let at = pos; ;) {
      ParseProgress.report(0.6 * at / n);   // 【追加 0.1772】戻した 16 MB ごとに進み具合 (本体を戻す所を 6 割とみる)
      const st = k.dcz_unpack_step(DCZ_STEP_ROWS);
      at = k.consumed() >>> 0;
      if (st !== 1) break;
    }
    const end = k.consumed() >>> 0, bytes = k.dcz_body_len() >>> 0;
    // 行が入りきらずに入力が残ったときは打ち切り (前の版の「広げられないので止めた」と同じ)
    return { truncated: end + 4 <= n && bytes / ROW >= maxRows, end, bytes };
  }
  /* 表を読み (dcz_tables)、本体とレイヤの区分を写さずに見る。この後は部品を呼ばない (メモリーが広がると見る所が外れる) */
  tables(version: string, partFile: boolean): { nRows: number; secRows: number; grp: DczGroups | null; recs: DczRec[]; extraRows: number; layout: DczLayout; ops: Float64Array; strs: string[] } {
    const { k } = this;
    const r = u32View(k, k.dcz_tables(DCZ_LAYERS, DCZ_RECORD_ROWS));
    const [secRows, gq, gb, gt, ns, np, nr, extraRows] = r;
    let o = 8;
    const starts = Array.from(r.subarray(o, o += ns));
    o += np;   // 部品の表の候補 (dcz_layout が使う)
    const recs: DczRec[] = new Array(nr);
    for (let i = 0; i < nr; i++, o += 3) { const tf = r[o]; recs[i] = { t: tf & 0xff, r: r[o + 1], n: r[o + 2], part: (tf & 0x100) !== 0, hidden: (tf & 0x200) !== 0 }; }
    const grp = gq === 0xffffffff ? null : { q: gq, base: gb, tot: gt, starts };
    const layout = layoutResult(k, recs, version, partFile);
    // 【追加 0.10942】記録を図形にする手順 (dcz_emit)。字の表は RESULT、手順は f64 の置き場
    k.dcz_emit(CAD_EXPAND_DOC_ENTITIES);
    const strs = JSON.parse(new TextDecoder().decode(takeResult(k))) as string[];
    return { nRows: (k.dcz_body_len() >>> 0) / ROW, secRows, grp, recs, extraRows, layout, ops: takeF64(k), strs };
  }
}

// -------------------------------------------------------------------------------------------------
// 【追加 0.1692】DczReader.parse の中身を分けたもの (5 回目のリファクタリング。中身は 0.1691 の parse から字下げ以外そのまま)
// -------------------------------------------------------------------------------------------------
/* 1 つの記録 (見出しの行の位置 r・行の数 n・部品の中身か・表示しないか) */
interface DczRec { t: number; r: number; n: number; part: boolean; hidden: boolean; sub?: boolean; viaInsert?: boolean }   // 【追加 0.6733】viaInsert = 印の無い、配置される部品の中のまとまりへの参照 (0x20)   // 【追加 0.4501】sub = 版 7 の部分図の中身 (dczMarkSubViews)
/* まとまり (グループ) の表: 表の行 q、中身の並びの頭 base、中身の行の合計 tot、まとまりごとの始まり */
interface DczGroups { q: number; base: number; tot: number; starts: number[] }
/* 【追加 0.10942】dcz_emit の数えの種類 (dcz_emit.rs の C と同じ順) */
const DCZ_COUNTS = ['線', '折れ線', '円', '大きさ 0 の図形', '円弧', '楕円', '楕円弧', '傾いた長方形', '画像', '文字', '点の印', '矢印', '曲線', 'ハッチングの線', '塗りつぶし', 'ハッチング', '引出線', '丸の付いた符号'];

/* 楕円 (中心、長軸の端への向き、短軸の比) を 96 角形にする (面の輪) */
function ellipseLoop(c: Point2D, m: Point2D, ratio: number): Point2D[] {
  return Array.from({ length: 96 }, (_, k) => {
    const a = k * Math.PI / 48, u = Math.cos(a), v = Math.sin(a) * ratio;
    return new Point2D(c.x + m.x * u - m.y * v, c.y + m.y * u + m.x * v);
  });
}
/* 【追加 0.13051】fills を ents の at の位置に入れる (at は小さい順に並ぶ) */
function mergeFills(ents: CadEntity[], fills: { at: number; e: CadEntity }[]): CadEntity[] {
  if (!fills.length) return ents;
  const out: CadEntity[] = [];
  let i = 0;
  for (const f of fills) { while (i < f.at) out.push(ents[i++]); out.push(f.e); }
  while (i < ents.length) out.push(ents[i++]);
  return out;
}
const DCZ_FILL_LEVELS = new Map([[2, 1], [3, 0.75], [4, 0.5], [5, 0.25]]);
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
/* 【追加 0.13051】行の範囲 front の図形を、並びの順に最後に (上に) 描く */
function drawFrontLast(ents: CadEntity[], front: [number, number][]): CadEntity[] {
  const rest: CadEntity[] = [], groups: CadEntity[][] = front.map(() => []);   // 【変更 0.13851】図形を 1 度だけなめて分ける (0.13051 からは、範囲の数だけなめ直していた)
  for (const e of ents) {
    const r = Number(e.properties().handle.slice(1)), k = front.findIndex(([from, to]) => r >= from && r < to);
    (k < 0 ? rest : groups[k]).push(e);
  }
  return rest.concat(groups.flat());
}
/* 画像の枠 (0x97) の番号 → 画像。ファイルの中の順に 1 から数える。【0.13051】数え方は DynaCAD Viewer の画面で確かめ直す予定なので、ここだけで決める */
function dczImageFor(images: (Uint8Array | undefined)[], idx: number): Uint8Array | undefined { return images[idx - 1]; }

/* 【追加 0.10942】dcz_emit の手順 (dcz_emit.rs の頭の注) のとおりに図形を作る。0.10941 までの dczEmitter と同じ物
 *  (属性は 1 つの記録の図形で 1 つを共に使い、引出線の矢の先・丸の付いた符号の中心も同じ物) にする */
function dczBuild(ops: Float64Array, strs: string[], c: {
  meta: DczMeta; layers: Record<string, CadLayer>; layerOf: (n: number) => string; color: (pen: number) => CadColor; ltName: (n: number) => string; layerPens: number[];
  imgNames: Map<number, string>; imgData: (Uint8Array | undefined)[]; oleData: Map<number, Uint8Array>; rasters: SxfRaster[];
}): { ents: CadEntity[]; under: CadEntity[]; levelFill: boolean; unseen: number } {
  const { meta, layers, layerOf, color, ltName, imgNames, imgData, oleData, rasters, layerPens } = c;
  const ents: CadEntity[] = [];
  const under: CadEntity[] = [];   // 【追加 0.1678】ほかの図形より先に描く薄い塗り
  const paper = meta.version !== '7';   // 【追加 0.13051】
  let unseen = 0;   // 【追加 0.13051】段が見えない指定で描かなかった塗りの数
  let levelFill = false;   // 【追加 0.13051】版 7 で段のある塗りがあった
  const pasted: CadEntity[] = [];   // 【追加 0.13051】貼り付けた物の枠は今までどおり一番下に描く
  const pt = (i: number) => new Point2D(ops[i], ops[i + 1]);   // 並びの i 番目からの点
  const vertices = (i: number, n: number, share = -1, same: Point2D | null = null) => {   // 頂点の並びを作る (share 番は same の点を使う)
    const vs: InstanceType<typeof CadPolyline.Vertex>[] = [];
    for (let k = 0; k < n; k++) vs.push(new CadPolyline.Vertex(k === share && same ? same : pt(i + 2 * k)));
    return vs;
  };
  let pr = null as unknown as EntityProperties;
  // 【追加 0.13051】塗り (0x94) は、前にある線と字の下に描く (S-8)。それより前の図形の面よりは上。下に置く位置ごとに控えて最後に混ぜる
  const fills: { at: number; e: CadEntity }[] = [];
  let floor = 0;
  let face = 0;   // 【追加 0.13051】次の輪郭の面の段 (0 = 面なし)
  /* 輪郭の下に面を置く。2〜5 は濃さ、6・7 は用紙の色で隠す */
  const addFace = (vs: Point2D[]) => {
    const fp = EntityProperties.of(pr.handle, pr.layerName, pr.color, '', EntityProperties.LW_BY_LAYER);
    const level = DCZ_FILL_LEVELS.get(face);
    if (level === undefined) ents.push(new CadWipeout(vs, false, fp));   // 段 6・7
    else {
      const s = dczFillProps(fp, layers, meta.background, level);
      const h = new CadHatch([vs], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, s.fp);
      h.opaque = true;
      h.printTint = level;
      if (s.print) h.printColor = s.print;
      ents.push(h);
    }
    floor = ents.length;
    if (!paper) levelFill = true;
    face = 0;
  };
  let first: Point2D | null = null, center: Point2D | null = null;   // 直前の折れ線の 1 点目・円の中心
  for (let i = 0, step = 0; i < ops.length;) {
    if ((++step & 0xfff) === 0) ParseProgress.report(0.6 + 0.4 * i / ops.length);   // 【追加 0.1772】図形にする所を残りの 4 割
    switch (ops[i]) {
      case 1: {   // HEAD
        const ly = ops[i + 2], pen = ops[i + 3], lt = ops[i + 4];
        pr = EntityProperties.of('R' + ops[i + 1], layerOf(ly), pen < 0 ? color(layerPens[-pen - 1] || 0) : pen ? color(pen) : CadColor.byLayer(), lt === 255 || lt === 0 ? '' : (ltName(lt) || 'CONTINUOUS'), EntityProperties.LW_BY_LAYER);   // ペン 0 はレイヤの色
        if (layers[pr.layerName]?.visible === false) meta.hiddenLayers++;
        face = 0;
        i += 5; break;
      }
      case 16: face = ops[i + 1]; i += 2; break;
      case 17: {   // HOST。定義した側のレイヤが非表示で置いた側が表示なら、置いた側のレイヤに載せ、色と線種は定義した側のもの
        const def = layers[pr.layerName];
        if (def?.visible === false) {
          const host = layerOf(ops[i + 1]);
          if (layers[host].visible !== false) {
            pr = EntityProperties.of(pr.handle, host, pr.color.isByLayer() ? def.color : pr.color, pr.lineTypeName || def.lineTypeName, EntityProperties.LW_BY_LAYER);
            meta.hiddenLayers--;
          }
        }
        i += 2; break;
      }
      case 2: ents.push(new CadLine(pt(i + 1), pt(i + 3), pr)); i += 5; break;
      case 3: {   // PLINE
        const n = ops[i + 2], vs = vertices(i + 4, n, ops[i + 3], first);
        first = vs[0].point;
        if (face && ops[i + 1] === 1) addFace(vs.map(v => v.point));
        ents.push(new CadPolyline(vs, ops[i + 1] === 1, pr));
        i += 4 + 2 * n; break;
      }
      case 4: center = pt(i + 1); if (face) addFace(ellipseLoop(center, new Point2D(ops[i + 3], 0), 1)); ents.push(new CadCircle(center, ops[i + 3], pr)); i += 4; break;
      case 5: ents.push(new CadArc(pt(i + 1), ops[i + 3], ops[i + 4], ops[i + 5], pr)); i += 6; break;
      case 6: if (face) addFace(ellipseLoop(pt(i + 1), pt(i + 3), ops[i + 5])); ents.push(new CadEllipse(pt(i + 1), pt(i + 3), ops[i + 5], ops[i + 6], ops[i + 7], pr)); i += 8; break;
      case 7: {   // RASTER。【追加 0.1361】描く側 (app の sxf-raster) は 1 点目 = 左下、2 点目 = 左上、3 点目 = 右上
        // 【追加 0.1362】0x96 = 貼り付けた OLE の物 (Excel の表など) の枠。番号は OLE の物の番号で、見た目の WMF を描く
        const t = ops[i + 2], idx = ops[i + 3];
        const name = t === 0x96 ? '貼り付けた物' + idx : imgNames.get(idx) || '画像' + idx, data = t === 0x96 ? oleData.get(idx) : dczImageFor(imgData, idx);
        pr.lineTypeName = '';
        pr.rasterIdx = rasters.length;
        pr.rasterColor = pr.color;
        pr.color = CadColor.of('#0000FF');   // 描けなかったときは SXF・JWW のラスタと同じ青い枠
        rasters.push({ figId: '', name, file: name, embedded: true, data, packed: false, paper: paper && t !== 0x96 });
        if (ops[i + 1] === 1) (paper && t === 0x96 ? pasted : ents).push(new CadPolyline(vertices(i + 4, 4), true, pr));
        meta.images++;
        i += 12; break;
      }
      case 8: {   // TEXT
        const p = ops[i + 9] === 1 && center ? center : pt(i + 1), al = ops[i + 8];
        const t = new CadText(p, ops[i + 3], strs[ops[i + 4]], ops[i + 5], 1.0, '', ops[i + 6], ops[i + 7], al === 0 ? null : al === 1 ? p : pt(i + 1), pr);
        t.literal = true;
        if (!Number.isNaN(ops[i + 10])) t.fitW = ops[i + 10];
        ents.push(t);
        i += 11; break;
      }
      case 9: {   // HATCH
        const n = ops[i + 2], vs: Point2D[] = [];
        for (let k = 0; k < n; k++) vs.push(pt(i + 3 + 2 * k));
        const o = i + 3 + 2 * n;
        if (ops[i + 1] === 1) {
          // 小さな塗り (鉄筋の断面・矢じりなど) は濃く塗る。大きな塗り (表題の枠など) は薄く、文字・線の下に (DynaCAD も下に塗る)
          const h = new CadHatch([vs], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, pr);
          // 【追加 0.13051】透けの段: 2 = 不透明、3 = 75 %、4 = 50 %、5 = 25 %、ほかは塗らない。面積で分けず記録の順に描く。
          //   段を決めるレイヤが分からない (−1) ときは、今までどおり面積で決める
          const code = ops[o + 1], level = DCZ_FILL_LEVELS.get(code);
          //   段 6・7 は用紙の色で不透明に塗り、下の図形を隠す
          if (code === 6 || code === 7) { ents.push(new CadWipeout(vs, false, pr)); if (!paper) levelFill = true; i = o + 2; break; }
          if (level === undefined && code >= 0) { unseen++; i = o + 2; break; }
          if (level === undefined) {
            h.opaque = ops[o] === 1;
            if (h.opaque) fills.push({ at: floor, e: h });
            else under.push(h);
          } else {
            const s = level < 1 ? dczFillProps(pr, layers, meta.background, level) : null;
            const g = s ? new CadHatch([vs], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, s.fp) : h;
            g.opaque = true;
            if (ops[o] !== 1 || level < 1) g.printTint = level;   // 段 100 % の小さな塗り (矢じり・鉄筋の断面) は印刷でも濃いまま
            if (s?.print) g.printColor = s.print;
            if (!paper) levelFill = true;   // 版 7: 段のある塗りのある図面はファイルの順に描く
            fills.push({ at: floor, e: g });
          }
        } else ents.push(new CadHatch([vs], CadHatch.HatchType.LINE_PATTERN, '', ops[o], ops[o + 1], pr));
        i = o + 2; break;
      }
      case 10: { const k = DCZ_COUNTS[ops[i + 1]]; meta.counts[k] = (meta.counts[k] || 0) + 1; i += 2; break; }
      case 11: ParseWarn.skip(strs[ops[i + 1]], ops[i + 2] < 0 ? new RangeError('Offset is outside the bounds of the DataView') : new Error(strs[ops[i + 2]])); i += 3; break;
      case 12: { const k = ops[i + 1].toString(16).padStart(2, '0'); meta.ignored[k] = (meta.ignored[k] || 0) + 1; i += 2; break; }
      case 13: meta.hidden++; i++; break;
      case 14: meta.inserts++; i++; break;
      case 15: meta.insertsDrawn++; i++; break;
      default: throw new Error('dcz_emit の手順が読めない (' + ops[i] + ')');
    }
  }
  return { ents: mergeFills(ents, fills), under: pasted.concat(under), levelFill, unseen };
}
