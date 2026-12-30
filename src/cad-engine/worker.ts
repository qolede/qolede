// CAD 解析の Worker。【追加 0.288】0.287 までは本体の getCadWorkerUrl() が文字でつないで作っていたもの。
// 読み取り部 (./index.js。0.293 からファイルごとのモジュール) を持つ。
// 【変更 0.1481】0.1480 までは JWC の読み取りの接続部 (ezjww-glue.js、ezjww の WASM を動かすクラシックなスクリプト) も持ち、
// blob: から importScripts で読んで JwcReader を取り出していた。JWC は TypeScript の読み取り (./jwc.ts) になった。
import { errMessage, errorKind } from '../common/errors';   // 【追加 0.846】
import { FormatError, UserError } from '../common/errors';   // 【追加 0.567】【変更 0.10911】FormatError
import * as E from './index';
import { ZipReader } from '../common/archive/zip';   // 【追加 0.819】
import { provideKernels } from '../common/wasm/kernels';   // 【追加 0.1601】
// 【追加 0.819】SFZ・DWFx などの ZIP の記録の CRC が 0 で中身と合わないものは、読み取りの注意にする (図面は開く)
ZipReader.onCrcZero = (name: string) => E.ParseWarn.skip('ZIP', new Error(ZipReader.crcZeroText(name)));

Object.assign(self, E);

// 【追加 0.852】本体は Worker を使い回す (src/app/formats/cad/cad-worker-pool.ts の CadWorkerPool)。1 本の Worker が何件も続けて読むので、
// ファイルをまたいで残してよいのは、読み取り部の定数だけ (【変更 0.1481】0.1480 までは JWC の部品 JwcReader._ez も)。読み飛ばしの数は毎回数え直す。
// 【削除 0.1491】inflate の WASM (inflatePack・prepareInflate)。展開は TypeScript になった
self.onmessage = async (e) => {
  const { job, buffer, fileName, ext, shx, kernels, paper } = e.data;   // 【変更 0.852】job = 本体の仕事の番号 (そのまま返す)
  try {
    if (kernels) provideKernels(kernels);   // 【追加 0.1601】本体が組み立てた計算の部品 (展開・CRC・JWC など)
    // 【追加 0.109】この 1 ファイルぶんの読み飛ばしを数え直す
    E.ParseWarn.reset();
    E.ParseProgress.sink = f => self.postMessage({ job, progress: f });   // 【追加 0.1772】進み具合を本体へ (本体の待ちの表示)
    E.ParseProgress.last = 0;
    let doc;
    if (ext === 'sfc' || ext === 'sxf') {
      doc = await E.SfcReader.parse(buffer, fileName);
    } else if (ext === 'p21') {
      doc = await E.P21Reader.parse(buffer, fileName);
    } else if (ext === 'sfz' || ext === 'p2z') {
      // 【追加 0.142】ZIP 圧縮された SXF。書庫を開いて中身を
      // SfcReader / P21Reader に渡す (中身の判別は SxfZipReader 側)。
      doc = await E.SxfZipReader.parse(buffer, fileName);
    } else if (ext === 'dxf') {
      doc = await E.DxfReader.parse(buffer, fileName);
    } else if (ext === 'dwg') {
      doc = await E.DwgReader.parse(buffer, fileName);
    } else if ((ext === 'jwk' || ext === 'jww' || ext === 'jws' || ext === 'jwc') && E.JwkReader.isJwk(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16)))) {
      // 【追加 0.4521】DOS 版 Jw_cad の図形 (部品) のファイル JWK (先頭 jw_cad(c)sym)。拡張子が jww・jws・jwc でも中身で見分ける
      doc = await E.JwkReader.parse(buffer, fileName);
    } else if (ext === 'jwk') {
      // 【追加 0.4521】拡張子が jwk で中身が Windows 版の JWS・JWW・DOS 版の JWC のもの (中身の先頭で見分ける)
      doc = await E.JwcReader.parseJww(buffer, fileName);
    } else if (ext === 'jww' || ext === 'jws') {   // 【変更 0.1035】jws = Jw_cad の図形登録のファイル (中身の先頭で見分ける)
      // 【追加 0.4301】拡張子が jww でも中身が DOS 版の JWC (先頭 jw_cad(c)data) なら JWC として読む (soul の jww-reader の実装メモ 6。
      //   0.4300 までは「JWW ファイルではありません」で開けなかった。拡張子が jwc で中身が JWW の逆向きは JwcReader.parse が受ける)
      doc = await E.JwcReader.parseJww(buffer, fileName);
    } else if (ext === 'dwf' || ext === 'dwfx' || ext === 'w2d') {
      doc = await E.DwfReader.parse(buffer, fileName);   // 【追加 0.586】
    } else if (ext === 'dgn') {
      doc = await E.DgnReader.parse(buffer, fileName);   // 【追加 0.585】
    } else if (ext === 'shp') {
      doc = E.ShpReader.parse(buffer, fileName, shx || null);   // 【変更 0.972】索引 (.shx) があれば位置をそこから取る   // 【追加 0.947】ESRI Shapefile (属性・座標系は本体が読む)
    } else if (ext === 'sim' || ext === 'sima') {
      doc = E.SimaReader.parse(buffer, fileName);   // 【追加 0.956】SIMA (測量データ共通フォーマット)
    } else if (ext === 'dm') {
      doc = E.DmReader.parse(buffer, fileName);   // 【追加 0.957】数値地形図データ (DM・拡張 DM)
    } else if (ext === 'dcz' || ext === 'bcz' || ext === 'pzd') {   // 【変更 0.1677】.pzd (部品のファイル) も
      doc = E.DczReader.parse(buffer, fileName, paper);   // 【追加 0.1342】DynaCAD の図面 (形式は非公開。見本で確かめた読み方の参考表示)
    } else if (ext === 'jwc') {
      // 【追加 0.190】DOS 版 Jw_cad の JWC (【変更 0.1481】ezjww の WASM でなく TypeScript の読み取り)
      doc = await E.JwcReader.parse(buffer, fileName);
    } else {
      throw new UserError('未対応のCAD形式: ' + ext);
    }
    // 【追加 0.109】読み飛ばした件数を一緒に返す。
    // doc は構造化複製でプロトタイプを失うので、素の数値と文字列で渡す。
    self.postMessage({ job, progress: 1, stage: 'send' });   // 【追加 0.1772】これから図形を渡す (大きな図面では受け取りにも数秒かかる)
    try { E.TransferShare.apply(doc); } catch (e) { void e; }   // 【追加 0.2081】同じ値の色・属性を 1 つにして、渡す・受け取る手間を減らす (値は変えない)
    let moves: ArrayBuffer[] = [];
    try { if (E.TransferPack.apply(doc)) moves = E.TransferPack.transferList(doc); } catch (e) { void e; }   // 【追加 0.2181】線を数の並びにまとめて渡す (本体の受け取りを軽く。値は変えない)
    (self as unknown as Worker).postMessage({ job, success: true, doc, warn: E.ParseWarn.snapshot() }, moves);
  } catch (err0) {
    // 【追加 0.10911】範囲の外を読んだ (DataView・型付き配列・部品の RangeError) まま上がってきたものは、ファイルの切れ・壊れとして知らせる
    //   (DWG の DwgReader.asFormatError・ParseWarn.skip と同じ見分け)。0.10910 までは頭の切れた JWW などが
    //   「ビューワの不具合かもしれません (Offset is outside the bounds of the DataView)」と出た
    const err = err0 instanceof RangeError && /outside the bounds|out of bounds|out of range/i.test(err0.message)
      ? new FormatError('ファイルの範囲の外を読もうとしました (途中で切れているか、壊れています)', { cause: err0 }) : err0;
    // 【変更 0.3541】Error でない物 (文字・null) が投げられても知らせの文を作る (0.3540 までは空か、null で TypeError。0.418 のレビューの C9)
    self.postMessage({ job, success: false, error: String(errMessage(err) ?? err), kind: errorKind(err) });   // 【変更 0.846】クラスは渡らないので種類を一緒に渡す 【変更 0.852】job も返す
  }
  E.ParseProgress.sink = null;
};
