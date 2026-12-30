// 【凍結 0.11332】0.11331 の src/cad-engine/dwg-2007.ts の Dwg2007Parser.readFileHeader の写し (関数にして this を受け、import の位置だけ直した)。
//   本体からは使わず、直さない。ファイルの頭の値・ページの表・区画の表の読みは rust/kernels の dwg_maps.rs
import { FormatError } from '../../../src/common/errors';
import { decodeRsTs, decompressR2007Ts } from './dwg-2007-pages-ts';   // 【変更 0.11411】Dwg2007Parser.decodeRs・decompressR2007 は dwg_r2007.rs に移した
import { DwgHelpers } from '../../../src/cad-engine/dwg/helpers';
import { ParseWarn } from '../../../src/cad-engine/common/model';

export function readFileHeaderTs(this: any) {
  // 【追加 0.970】0x18 の SecurityType の 1 は「データを暗号化した」(パスワードの保護。仕様書 5.2 は R2004 の 4.1 と同じ)
  if (this.data.length >= 0x1C && (this.fileBuffer.getUint32(0x18, true) & 1)) throw DwgHelpers.encryptedError();
  // 0x80 から 0x3D8 バイトを読む
  // RS の並べ替えを戻す (blocks = 3、size = 239 で 717 バイト)
  const rsDec = decodeRsTs(this.data.subarray(0x80, 0x80 + 0x3D8), 3, 239);
  // 戻したデータの初めの 32 バイト:
  // seqCrc (8)・seqKey (8)・comprCrc (8)・comprLen (4)・len2 (4)
  const hdr = new DataView(rsDec.buffer, rsDec.byteOffset, rsDec.byteLength);
  const compL = hdr.getInt32(24, true);
  const fhData = compL > 0 ? decompressR2007Ts(rsDec.subarray(32, 32 + compL), 272) : rsDec.subarray(32, 304);
  const fh = new DataView(fhData.buffer, fhData.byteOffset, fhData.byteLength);
  const pMapOff = fh.getBigInt64(56, true),
    pMapC = fh.getBigInt64(80, true),
    pMapU = fh.getBigInt64(88, true);
  const pMapCorr = fh.getBigInt64(24, true);
  const secMapId = fh.getBigInt64(192, true),
    secMapC = fh.getBigInt64(176, true),
    secMapU = fh.getBigInt64(200, true),
    secMapCorr = fh.getBigInt64(216, true);
  const pMapData = this.readSystemPage(pMapC, pMapU, pMapCorr, 0x480 + Number(pMapOff));
  const pb = new DataView(pMapData.buffer, pMapData.byteOffset, pMapData.byteLength);
  let cOff = 0x480;
  for (let i = 0; i < pb.byteLength; i += 16) {
    const s = pb.getBigInt64(i, true),
      id = pb.getBigInt64(i + 8, true);
    // 【修正 0.1149】大きさが 0 以下のページ・ファイルの終わりより後ろのページで表を打ち切る。0.1148 までは番号が正なら負の大きさも足し、
    // 位置が負になったページを「ファイルの終わりから数えた位置」として黙って読んだ (LibreDWG 0.15 の GHSA-pcp5 = R2007 のページの位置を
    // 確かめず、引き算があふれて範囲の外を読んだのと同じ型)
    if (s <= 0n || cOff >= this.data.length) break;
    if (id > 0) this.pagesMap.set(Number(id), {
      s,
      off: cOff
    });
    cOff += Number(s);
  }
  const secMapPage = this.pagesMap.get(Number(secMapId));
  if (!secMapPage) throw new FormatError("DWG の区画の表のページが見つかりません");   // 【追加 0.944】Q42-03
  const secMapData = this.readSystemPage(secMapC, secMapU, secMapCorr, secMapPage.off);
  const sb = new DataView(secMapData.buffer, secMapData.byteOffset, secMapData.byteLength);
  let p = 0;
  let headerData = null; // 【重大バグ修正】ループ外のif(headerData)で参照するため、ここで宣言する
  let classData = null;
  while (p + 64 <= sb.byteLength) {
    const nLen = sb.getBigInt64(p + 32, true),
      pCnt = sb.getBigInt64(p + 56, true);
    // 【追加 0.970】区画の大きさ (0x00) と暗号化 (0x10。1 = パスワードで暗号化)。仕様書 5 の区画の表
    const secSize = Number(sb.getBigInt64(p, true)), encrypted = sb.getBigInt64(p + 16, true);
    const encoded = Number(sb.getBigInt64(p + 48, true));   // 【追加 0.1215】4 = Reed-Solomon の符号、1 = そのまま (LibreDWG の decode_r2007.c の注)
    p += 64;
    if (nLen < 0 || nLen > 1024) break; // 明らかに不正な値のみ本当に打ち切る
    if ((nLen as any) === 0) continue;   // 【注 0.294】nLen は BigInt なので、この比べ方は成り立たない (0.293 までと同じ動きのまま)。 // 【重大バグ修正】name長0・ページ数0の空(未使用)エントリは
    // リストの終端ではなくスキップ対象。実データ(building.dwg)で、この空エントリの
    // 直後にAcDb:Header等の本来のセクションが続くケースを確認した。
    const nameBytes = new Uint8Array(secMapData.buffer, secMapData.byteOffset + p, Number(nLen));
    const sName = new TextDecoder('utf-16le').decode(nameBytes).replaceAll('\0', '');
    p += Number(nLen);
    const pages = [];
    for (let k = 0; k < Number(pCnt); k++) {
      pages.push({
        start: Number(sb.getBigInt64(p, true)),   // 【追加 0.970】区画の中の位置 (0 だけのページは書かれないので、間を 0 で埋める)
        pId: Number(sb.getBigInt64(p + 16, true)),
        uSize: Number(sb.getBigInt64(p + 24, true)),
        cSize: Number(sb.getBigInt64(p + 32, true))
      });
      p += 56;
    }
    const want = sName === "AcDb:AcDbObjects" || sName === "AcDb:Handles" || sName === "AcDb:Header" || sName === "AcDb:Classes";
    if (want && encrypted === 1n) throw DwgHelpers.encryptedError();   // 【追加 0.970】
    if (sName === "AcDb:AcDbObjects") this.objectsData = this.readDataSection(pages, secSize);
    else if (sName === "AcDb:Handles") DwgHelpers.parseHandlesSection(this.readDataSection(pages, secSize), this.objectMap);
    else if (sName === "AcDb:Header") headerData = this.readDataSection(pages, secSize);
    else if (sName === "AcDb:Classes") classData = this.readDataSection(pages, secSize);
    else if ((sName === "AcDb:SummaryInfo" || sName === "AcDb:AppInfo") && encrypted !== 1n) {
      // 【追加 0.1215】図面のプロパティと保存したアプリ。読めなくても図面は開く
      try { (this.infoSections ||= {})[sName === "AcDb:AppInfo" ? "app" : "summary"] = this.readDataSection(pages, secSize, encoded === 1); } catch (e) { ParseWarn.skip("Dwg2007Parser.infoSections", e); }
    }
  }
  // 【重大バグ修正】以前はblockCtrlを探すオブジェクトスキャンがif(headerData)の
  // 中に誤って入れ子になっており、AcDb:Headerセクションが読み取れない場合に
  // スキャン自体が実行されなかった(実データ: building.dwgでentities=0になる
  // 原因だった)。ヘッダー本体の解析(未使用のセンチネル検索)とは無関係な
  // ので、スキャンは常に実行する。
  if (headerData) {
    const hd = headerData;
    const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
    let sPos = DwgHelpers.findSentinel(hd, sentinel);
    if (sPos < 0) sPos = 0;
    else sPos += 16;
  }
  this.maintRelease = this.data[0x0B];
  this.headerVars = DwgHelpers.readHeaderVars(headerData, this.ver, this.maintRelease || 0, null);   // 【追加 0.970】
  this.readClasses(classData);
  // 【v0.91】LAYER_CONTROL(型 50)を探していなかったため、
  // R2007/R2010 では parseLayers() が起動すらできなかった。
  this.scanObjectTypes();
}
