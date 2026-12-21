// 【追加 0.1512】R2004 (AC1018) と R2010 以降 (AC1024・AC1027・AC1032) が同じ形で持つ「入れ物」(仕様書 4 章) の読み。
// 0.1511 までは Dwg2004Parser と Dwg2010Parser が同じ readFileHeader の前半・pageById・readSystemSection をそれぞれ持っていた
// (仕様書が「R2010 のファイルの頭は R2004 と同じ」と書くとおり、中身も同じだった)。R2007 は入れ物の形が違う (Dwg2007Parser)。
import { FormatError } from '../common/errors';
import { kernelsF64, withKernels } from '../common/kernels';   // 【追加 0.11851】
import { BaseDwgParser } from './dwg-base';
import { DwgDecompressor } from './dwg-bits';
import { DwgHelpers } from './dwg-helpers';
import { ParseWarn } from './model';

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
    // 【変更 0.11851】頭の読み (暗号の印・0x80 からの隠した 0x6C バイトの解き方・ページの表の位置 0x54・区画の表のページの番号 0x5C) は
    //   rust/kernels の dwg_maps.rs (dwg_r2004_head) に移した。0.11850 までの写しは tests/unit/ref/dwg-heads-ts.ts
    const [, enc, pageMapAddr, secMapId] = this.containerHead();
    if (enc) throw DwgHelpers.encryptedError();
    const mapData = this.readSystemSection(0x100 + pageMapAddr, 0x41630E3B);
    this.sectionPages = DwgHelpers.readPageMap(mapData, this.data.length);   // 【変更 0.1149】R2004・R2010 で共通に
    const secMapPage = this.sectionPages.find(p => p.id === secMapId);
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
  /** 【追加 0.11851】ファイルの頭 (dwg_r2004_head): [文字コード (足りなければ NaN), 暗号の印, ページの表の位置, 区画の表のページの番号] */
  containerHead(): Float64Array {
    return withKernels((k, put) => { const d = put(this.data.subarray(0, 0xEC)); k.dwg_r2004_head(d.ptr, d.len); const f = kernelsF64(k).slice(); k.f64_free(); return f; });
  }
  // 【変更 0.11851】区画の頭 (種類・展開後と圧縮後の大きさ) の読みは rust/kernels の dwg_maps.rs (dwg_r2004_sys)
  readSystemSection(offset: number, expectedType: number) {
    const H = withKernels((k, put) => { const d = put(offset >= 0 ? this.data.subarray(offset, offset + 12) : new Uint8Array(0)); k.dwg_r2004_sys(d.ptr, d.len, expectedType); const f = kernelsF64(k).slice(); k.f64_free(); return f; });
    if (H[0] === 1) throw new RangeError('Offset is outside the bounds of the DataView');
    // 【修正 0.1012】節の種類を確かめる (RX と同じ。仕様書 4.3・4.4)。0.1011 までは確かめずに、違う節も展開した (0.1012 のレビュー R4)
    if (H[0] === 2) throw new FormatError("DWG の区画の種類が正しくありません");   // 【変更 0.1301】0.1282 までは英語
    const decSize = H[1], compSize = H[2];
    return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
  }
}
