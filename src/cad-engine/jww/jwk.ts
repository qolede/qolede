// =================================================================================================
// 【追加 0.4521】DOS 版 Jw_cad の図形 (部品) のファイル JWK (先頭 "jw_cad(c)sym") の読み取り。
//   公開の資料は無く、ezjww も JWK は読まない (docs/JWC_FORMAT.md に「JWK/JWS files … are not supported」)。
//   【追加 0.5764】ezjww 0.8.0 (2026-12-16) から JWK を読むようになり、Jw_cad 10.02.1 で登録した JWK と、それを Jw_cad が変換した JWS の
//   組 12 個 (jwk_samples) が付いた。この読み取りの図形は 12 個とも Jw_cad の JWS と同じ (tests/unit/jwk-5764.test.ts)。
//   作者の見本 (samples\jwk の 196 個と、その中の自己解凍の書庫 19 個から出した 671 個)、Jw_cad 9.10 に付く 4 個、
//   建築フォーラム (farchi) の形鋼・レールの図形 514 個、計 1,222 個のバイトを並べて確かめた作り:
//   ・先頭 40 バイトの署名 "jw_cad(c)sym" + "." × 27 + NUL (全部同じ)。
//   ・40〜71 図形の名前 (CP932、NUL まで)、72〜103 添え書き (縮尺の「1/30」など)、104〜198 空白、199 LF。
//   ・200〜 CSV (NUL まで、399 が LF): 線の数, 円・円弧の数, 点の数, 文字の数, ?, ?, ?, 文字列の置き場のバイト数, 縮尺の分母。
//     5〜7 番目 (例「31.045696,54.521667,0.270457」) は Jw_cad の図形の一覧の小さな図の置き方らしく、描くのには使わない。
//   ・400 から 線 22 バイト × n、円・円弧 32 バイト × n、点 12 バイト × n、文字 24 バイト × n、文字列の置き場。
//     記録の中は JWC (jwc.ts) と同じ (座標は単精度、線種・線色・グループ<<4|レイヤ・…・フラグ)。
//     並びは JWC (線・円弧・文字・文字列・点) と違い、点が文字の前 (点と文字の両方がある 61 個で、この並びだけが筋が通った)。
//   ・JWC にある 仮点・文字の大きさの表・レイヤグループの縮尺・レイヤ名・用紙は持たない。
//   ・座標は実寸 (mm。例「押入 建具準備」は 1800 × 600)。図形を置いた図面の縮尺で用紙に載る。ここでは CSV の縮尺の分母で割り、
//     JWC と同じ用紙の mm にする (線の太さ・線種の形・文字の大きさが用紙の mm なので、Jw_cad の画面と同じ見え方になる)。
//   ・文字の大きさは記録に無く、文字種 (1〜10) だけ。置いた図面の文字種の表で決まるので、Jw_cad の既定の表 (DOS 版の見本の JWC の
//     ほとんどが持つ表と同じ) で描く。文字の色も文字種の色。
//   ・ファイルの終わりに、数えた記録の後ろに余りのあるものが 28 個 (別の図形の切れ端・0 の線など、前に使ったメモリの残りらしい)。
//     Jw_cad は数のとおり読むはずなので、余りは描かない。
//   見本は配布の条件があるのでリポジトリに入れない (試験は作った小さなファイルと、手元の見本のフォルダー JWK_SAMPLES)。
// 【変更 0.9942】読み (見出し・記録・文字)・用紙の mm に直す所・図形にする所は rust/kernels の jwc_doc.rs (JWC と同じ部品)。
//   ここは結果の図面に JWK の見出しを足すだけ。0.9941 の TypeScript は tests/unit/ref/jwk-9911-ts.ts
// =================================================================================================
import { CadDocument } from '../common/model';
import { jwcDocument } from './jwc';

const SIGNATURE = 'jw_cad(c)sym';

export const JwkReader = {
  /* 先頭が "jw_cad(c)sym" か */
  isJwk(u8: Uint8Array) {
    if (u8.length < SIGNATURE.length) return false;
    for (let i = 0; i < SIGNATURE.length; i++) if (u8[i] !== SIGNATURE.charCodeAt(i)) return false;
    return true;
  },
  // -------------------------------------------------------------------------------------------------
  /* JWK を図面にする (用紙に並べず、図形の基準点を原点に。グループの縮尺は CSV の縮尺)。作りが合わなければ UserError */
  async parse(buffer: ArrayBuffer, _fileName: string | null = null): Promise<CadDocument> {
    const { doc, j } = jwcDocument(buffer, 1);
    const [name, note, scale, trailing, noScale] = j.jwk!;
    const v = doc.header().variables;
    delete v.$PAPERSIZE;
    if (name) v.$JWKNAME = name;
    if (note) v.$JWKNOTE = note;
    v.$JWKSCALE = String(scale);
    if (noScale) v.$JWKNOSCALE = '1';   // 【追加 0.12861】
    if (trailing > 0) v.$JWKTRAILING = String(trailing);
    return doc;
  }
};
