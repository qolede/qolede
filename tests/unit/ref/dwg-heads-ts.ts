// 【凍結 0.11361】0.11332 の DWG の版ごとの頭の読みの写し (関数にして this を受け、import の位置と呼び名だけ直した)。本体からは使わず、直さない。
//   src/cad-engine/dwg/r2000.ts の readFileHeader、dwg-container.ts の readContainerMaps・readSystemSection、dwg-2004.ts の readFileHeader、
//   dwg-helpers.ts の generateMagicSequence。読みは rust/kernels の dwg_maps.rs (dwg_r2000_locs・dwg_r2004_head・dwg_r2004_sys)
import { FormatError } from '../../../src/common/errors';
import { DwgDecompressor } from '../../../src/cad-engine/dwg/bits';
import { DwgHelpers } from '../../../src/cad-engine/dwg/helpers';

export function generateMagicSequence(len: number) {
  const m = new Uint8Array(len);
  let seed = 1;
  for (let i = 0; i < len; i++) {
    seed = Math.imul(seed, 0x343FD) + 0x269EC3 | 0;
    m[i] = (seed >>> 16) & 0xFF;
  }
  return m;
}

export function r2000HeaderTs(this: any) {
  const view = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
  if (this.data.length < 0x40) throw new FormatError("DWG のファイルの先頭が短すぎます");
  this.textDecoder = new TextDecoder(DwgHelpers.getCharset(view.getInt16(0x13, true)));
  const n = view.getInt32(0x15, true);
  const sec = new Map<number, [number, number]>();
  for (let i = 0; i < n && i < 16; i++) {
    const p = 0x19 + i * 9;
    if (p + 9 > this.data.length) break;
    sec.set(this.data[p], [view.getUint32(p + 1, true), view.getUint32(p + 5, true)]);
  }
  const slice = (no: number) => {
    const s = sec.get(no);
    if (!s) return null;
    const end = Math.min(s[0] + s[1], this.data.length);
    return s[0] < end ? this.data.subarray(s[0], end) : null;
  };
  const handles = slice(2);
  if (!handles) throw new FormatError("DWG のオブジェクトの表が見つかりません");
  DwgHelpers.parseHandlesSection(handles, this.objectMap);
  this.headerVars = DwgHelpers.readHeaderVars(slice(0), this.ver, 0, this.textDecoder);   // 【追加 0.970】
  this.readClasses(slice(1));
  this.scanObjectTypes();
}

export function readContainerMapsTs(this: any): Uint8Array {
  // 【追加 0.970】0x18 の Security flags の 1 は「データを暗号化した」(パスワードの保護。仕様書 4.1)。暗号のままでは読めないので先に知らせる
  if (this.data.length >= 0x1C && (this.fileBuffer.getUint32(0x18, true) & 1)) throw DwgHelpers.encryptedError();
  const magic = generateMagicSequence(0x6C);
  const decrypted = new Uint8Array(0x6C);
  for (let i = 0; i < 0x6C; i++) decrypted[i] = this.data[0x80 + i] ^ magic[i];
  const hdr = new DataView(decrypted.buffer, decrypted.byteOffset, decrypted.byteLength);
  // 【重大バグ修正】以前は0x44/0x48/0x50から読んでいたが、これは12バイトずれている。
  // 正しいレイアウト(ODA仕様 4.1節): 0x28=lastSectionPageId(4) 0x2C=lastSectionPageEndAddress(8)
  // 0x34=repeatedHeaderDataAddr(8) 0x3C=gapAmount(4) 0x40=sectionPageAmount(4)
  // 0x44=0x20固定値(4) 0x48=0x80固定値(4) 0x4C=0x40固定値(4)
  // 0x50=sectionPageMapId(4) 0x54=sectionPageMapAddress(8) 0x5C=sectionMapId(4)
  const pageMapAddr = hdr.getBigInt64(0x54, true);
  const secMapId = hdr.getInt32(0x5C, true);
  const mapData = readSystemSectionTs.call(this, 0x100 + Number(pageMapAddr), 0x41630E3B);
  this.sectionPages = DwgHelpers.readPageMap(mapData, this.data.length);   // 【変更 0.1149】R2004・R2010 で共通に
  const secMapPage = this.sectionPages.find(p => p.id === Number(secMapId));
  // 【追加 0.944】壊れたファイルで区画の表のページが見つからないときは、形式の誤りとして知らせる (Q42-03。0.943 までは TypeError)
  if (!secMapPage) throw new FormatError("DWG の区画の表のページが見つかりません");   // 【変更 0.1301】0.1282 までは英語
  return readSystemSectionTs.call(this, secMapPage.addr, 0x4163003B);
}

export function readSystemSectionTs(this: any, offset: number, expectedType: number) {
  const type = this.fileBuffer.getInt32(offset, true);
  // 【修正 0.1012】節の種類を確かめる (RX と同じ。仕様書 4.3・4.4)。0.1011 までは確かめずに、違う節も展開した (0.1012 のレビュー R4)
  if (type !== expectedType) throw new FormatError("DWG の区画の種類が正しくありません");   // 【変更 0.1301】0.1282 までは英語
  const decSize = this.fileBuffer.getInt32(offset + 4, true);
  const compSize = this.fileBuffer.getInt32(offset + 8, true);
  return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
}

export function r2004HeaderTs(this: any) {
  // 4.1 R2004 File Header。文字コードは 0x13 の RS
  this.textCharset = DwgHelpers.getCharset(this.fileBuffer.getInt16(0x13, true));
  this.textDecoder = new TextDecoder(this.textCharset);
  this.readDataSectionMap(readContainerMapsTs.call(this));
}
