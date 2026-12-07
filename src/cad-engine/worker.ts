// CAD 解析の Worker。【追加 0.288】0.287 までは本体の getCadWorkerUrl() が文字でつないで作っていたもの。
// 読み取り部 (./index.js。0.293 からファイルごとのモジュール) と、JWC の読み取りの接続部 (src/cad-engine/ezjww-glue.js) を持つ。
// 接続部はモジュールではない (クラシックなスクリプト) ので、読み取り部の名前を self に載せてから、
// blob: から importScripts で読み、JwcReader を取り出す (【変更 0.1016】0.1015 までは eval)。
import { errorKind } from '../common/errors';   // 【追加 0.846】
import { UserError } from '../common/errors';   // 【追加 0.567】
import { bundled, runBundledScript } from '../common/bundled-code';   // 【追加 0.566】【変更 0.1016】
import * as E from './index';
import { ZipReader } from '../common/zip';   // 【追加 0.819】
// 【追加 0.819】SFZ・DWFx などの ZIP の記録の CRC が 0 で中身と合わないものは、読み取りの注意にする (図面は開く)
ZipReader.onCrcZero = (name: string) => E.ParseWarn.skip('ZIP', new Error(ZipReader.crcZeroText(name)));
import { prepareInflate } from './inflate-wasm';   // 【追加 0.594】
import { ezjwwScriptSource } from '../common/lib-patches.mjs';   // 【追加 0.529】【変更 0.1016】
import ezjwwGlue from './ezjww-glue.js?raw';

Object.assign(self, E);
const JwcReader: any = runBundledScript(bundled(ezjwwScriptSource(ezjwwGlue)));

// 【追加 0.852】本体は Worker を使い回す (src/app/formats/cad/cad-worker-pool.ts の CadWorkerPool)。1 本の Worker が何件も続けて読むので、
// ファイルをまたいで残してよいのは、読み取り部の定数・JWC の部品 (JwcReader._ez)・inflate の WASM だけ。読み飛ばしの数は毎回数え直す。
// inflate の WASM は一度用意したら覚えておく (0.851 までは Worker が 1 件ごとに替わったので毎回用意していた)
let inflateReady = false;
self.onmessage = async function (e) {
  const { job, buffer, fileName, ext, ezjwwPack, inflatePack, shx } = e.data;   // 【変更 0.852】job = 本体の仕事の番号 (そのまま返す)
  try {
    if (inflatePack && !inflateReady) inflateReady = await prepareInflate(inflatePack);   // 【追加 0.594】DWF・DGN のときだけ届く
    // 【追加 0.109】この 1 ファイルぶんの読み飛ばしを数え直す
    E.ParseWarn.reset();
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
    } else if (ext === 'jww' || ext === 'jws') {   // 【変更 0.1035】jws = Jw_cad の図形登録のファイル (中身の先頭で見分ける)
      doc = await E.JwwReader.parse(buffer, fileName);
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
    } else if (ext === 'dcz' || ext === 'bcz') {
      doc = E.DczReader.parse(buffer, fileName);   // 【追加 0.1342】DynaCAD の図面 (形式は非公開。見本で確かめた読み方の参考表示)
    } else if (ext === 'jwc') {
      // 【追加 0.190】DOS 版 Jw_cad の JWC
      doc = await JwcReader.parse(buffer, fileName, ezjwwPack);
    } else {
      throw new UserError('未対応のCAD形式: ' + ext);
    }
    // 【追加 0.109】読み飛ばした件数を一緒に返す。
    // doc は構造化複製でプロトタイプを失うので、素の数値と文字列で渡す。
    self.postMessage({ job, success: true, doc, warn: E.ParseWarn.snapshot() });
  } catch (err) {
    self.postMessage({ job, success: false, error: err.message, kind: errorKind(err) });   // 【変更 0.846】クラスは渡らないので種類を一緒に渡す 【変更 0.852】job も返す
  }
};
