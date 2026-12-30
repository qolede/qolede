// 【凍結】55e928e の src/cad-engine/dwg-container.ts の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。
// 【追加 0.1512】R2004 (AC1018) と R2010 以降 (AC1024・AC1027・AC1032) が同じ形で持つ「入れ物」(仕様書 4 章) の読み。
// 0.1511 までは Dwg2004Parser と Dwg2010Parser が同じ readFileHeader の前半・pageById・readSystemSection をそれぞれ持っていた
// (仕様書が「R2010 のファイルの頭は R2004 と同じ」と書くとおり、中身も同じだった)。R2007 は入れ物の形が違う (Dwg2007Parser)。
import { FormatError } from '../../../../src/common/errors';
import { BaseDwgParser } from './dwg-base';
import { DwgDecompressor } from './dwg-bits';
import { DwgHelpers } from './dwg-helpers';
import { ParseWarn } from '../../../../src/cad-engine/common/model';

// R2004 からの DWG の器 (隠した頭・ページの表・区画の表・圧縮したページ) を読み、区画のバイト列を取り出す
export class DwgR2004Container extends BaseDwgParser {
  declare fileBuffer: DataView<any>;
  declare data: Uint8Array<any>;
  declare sectionPages: any[];
  declare _pageIndex: Map<number, any> | undefined;
  // -------------------------------------------------------------------------------------------------
  /** 4.1 ファイルの頭: 0x80 からの 0x6C バイト (隠してある) を解き、ページの表 (sectionPages) を読んで、区画の表 (section map) を返す */
  readContainerMaps(): Uint8Array {
    // 【追加 0.970】0x18 の Security flags の 1 は「データを暗号化した」(パスワードの保護。仕様書 4.1)。暗号のままでは読めないので先に知らせる
    if (this.data.length >= 0x1C && (this.fileBuffer.getUint32(0x18, true) & 1)) throw DwgHelpers.encryptedError();
    const magic = DwgHelpers.generateMagicSequence(0x6C);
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
    const mapData = this.readSystemSection(0x100 + Number(pageMapAddr), 0x41630E3B);
    this.sectionPages = DwgHelpers.readPageMap(mapData, this.data.length);   // 【変更 0.1149】R2004・R2010 で共通に
    const secMapPage = this.sectionPages.find(p => p.id === Number(secMapId));
    // 【追加 0.944】壊れたファイルで区画の表のページが見つからないときは、形式の誤りとして知らせる (Q42-03。0.943 までは TypeError)
    if (!secMapPage) throw new FormatError("DWG の区画の表のページが見つかりません");   // 【変更 0.1301】0.1282 までは英語
    return this.readSystemSection(secMapPage.addr, 0x4163003B);
  }
  // -------------------------------------------------------------------------------------------------
  /** 区画の表から names の区画を組み立てる。図面のプロパティと保存したアプリ (infoSections) も読む (読めなくても図面は開く。【追加 0.1215】) */
  readDataSections(secMapData: Uint8Array, names: string[]) {
    // 【変更 0.970】ページを「始まりの位置」に置き、0 だけのページ (ファイルに書かれない) を 0 で埋め、区画の大きさで切る (仕様書 4.5)。
    // 暗号化された区画は開けないと知らせる
    return DwgHelpers.readR2004DataSections(this.data, secMapData, id => this.pageById(id), names);
  }
  readInfoSections(secMapData: Uint8Array) {
    try {
      const inf = DwgHelpers.readR2004DataSections(this.data, secMapData, id => this.pageById(id), ["AcDb:SummaryInfo", "AcDb:AppInfo"]);
      this.infoSections = { summary: inf.get("AcDb:SummaryInfo"), app: inf.get("AcDb:AppInfo") };
    } catch (e) { ParseWarn.skip("DwgParser.infoSections", e); }
  }
  // -------------------------------------------------------------------------------------------------
  // 【性能改善 0.580】ページの表を毎回頭から探さない
  pageById(id: number) {
    if (!this._pageIndex) { this._pageIndex = new Map(); for (const p of this.sectionPages) this._pageIndex.set(p.id, p); }
    return this._pageIndex.get(id);
  }
  // -------------------------------------------------------------------------------------------------
  readSystemSection(offset: number, expectedType: number) {
    const type = this.fileBuffer.getInt32(offset, true);
    // 【修正 0.1012】節の種類を確かめる (RX と同じ。仕様書 4.3・4.4)。0.1011 までは確かめずに、違う節も展開した (0.1012 のレビュー R4)
    if (type !== expectedType) throw new FormatError("DWG の区画の種類が正しくありません");   // 【変更 0.1301】0.1282 までは英語
    const decSize = this.fileBuffer.getInt32(offset + 4, true);
    const compSize = this.fileBuffer.getInt32(offset + 8, true);
    return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
  }
}
