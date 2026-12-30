// 【凍結】55e928e の src/cad-engine/dwg.ts の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。
// 【変更 0.379】DWG の読み取り。読み取り部の本体 (DwgReader) だけをここに置き、ほかは 06-dwg-*.ts に分けた。
// 前と同じ名前で使えるように、分けたものもここから export する。
import { FormatError, UserError } from '../../../../src/common/errors';   // 【追加 0.567】
import { Dwg2000Parser } from './dwg-2000';
import { Dwg2004Parser } from './dwg-2004';
import { Dwg2007Parser } from './dwg-2007';
import { Dwg2010Parser } from './dwg-2010';
import { DWG_OLD_GEN, DwgR12Reader } from '../../../../src/cad-engine/dwg/r12';
import { DxfReader } from '../../../../src/cad-engine/dxf';   // 【追加 0.1212】点の表示の形 (DXF と共通)
import { CadHeader, ParseWarn } from '../../../../src/cad-engine/common/model';
// =================================================================================================
// ====== DWG の読み取り (入口) ======
/**
 * DWG のファイルを読んで CadDocument を作る。
 * <p>
 * AutoCAD 2004〜2006 (AC1018) は {@link Dwg2004Parser}、
 * AutoCAD 2007〜2009 (AC1021) は {@link Dwg2007Parser}、
 * AutoCAD 2010〜2025 (AC1024・AC1027・AC1032) は {@link Dwg2010Parser} で読む。
 * <p>
 * R13 (AC1012)・R14 (AC1014)・AutoCAD 2000〜2002 (AC1015) は {@link Dwg2000Parser} (0.580)、R12 以前 (AC1009 まで) は DwgR12Reader で読む。
 * <p>
 * 読む図形の種類は、BaseDwgParser.parseEntityBody の振り分けのとおり (線・円・弧・ポリライン・文字・挿入・寸法・ハッチング・
 * 引出線・表など。以前の LINE〜SPLINE の 12 種より多い)。
 */
export class DwgReader { //mathacad/reader/dwg/DwgReader.java
  // -------------------------------------------------------------------------------------------------
  // 【修正】引数を buffer に変更し、中身を書き換え
  static async parse(buffer: ArrayBuffer, _providedFileName: string | null = null) {
    if (buffer.byteLength < 6) throw new FormatError("DWG ファイルとしては小さすぎます (6 バイト未満)");   // 【変更 0.1301】0.1282 までは英語
    const u8 = new Uint8Array(buffer, 0, 6);
    let vStr = "";
    for (let i = 0; i < 6; i++) vStr += String.fromCharCode(u8[i]);
    // 【追加 0.580】R13・R14・R2000
    // 【変更 0.995】ファイルの頭・ページの表・区画の表が壊れていて、記録がファイルの範囲の外を指すとき、DataView・型付き配列の
    // RangeError がそのまま上がり、画面に「ビューワの不具合かもしれません」と出た (0.995 のレビュー R1。壊れた DWG を読ませる試験で
    // R2004・R2007・R2010 の 6 か所)。範囲の外を読んだ RangeError は、形式の誤り (壊れている) として知らせる
    const run = () => {
      if (vStr === "AC1012" || vStr === "AC1014" || vStr === "AC1015") return new Dwg2000Parser(buffer).parse();
      if (vStr === "AC1018") return new Dwg2004Parser(buffer).parse();
      if (vStr === "AC1021") return new Dwg2007Parser(buffer).parse();
      if (vStr === "AC1024" || vStr === "AC1027" || vStr === "AC1032") return new Dwg2010Parser(buffer).parse();
      return null;
    };
    // 【追加 0.1088】R10・R11/R12 (AC1006・AC1009) は、バイト単位の記録を DXF の群コードに直して読む
    // 【変更 0.1167】R9 以前 (AutoCAD 1.2〜2.6・R9) と R11 の試作版 (AC1007・AC1008) も同じ読み取りで読む (DWG_OLD_GEN)。頭の 6 バイトに
    // 「AC1.2」のような 5 文字の版もある (6 文字目は 0 など) ので、頭から 6 文字・5 文字の順に引く
    const oldVer = DWG_OLD_GEN[vStr] ? vStr : DWG_OLD_GEN[vStr.slice(0, 5)] ? vStr.slice(0, 5) : '';
    if (oldVer) {
      try { return await DwgR12Reader.parse(buffer); } catch (e) { throw DwgReader.asFormatError(e); }
    }
    let doc;
    try { doc = run(); } catch (e) { throw DwgReader.asFormatError(e); }
    if (doc) {
      // 【追加 0.1212】点の表示の形と大きさ ($PDMODE・$PDSIZE)。DXF (0.971) と同じ組み立て。0.1211 までは DWG ではいつも小さな丸だった
      try { DxfReader.applyPointDisplay(new CadHeader(doc._header as Record<string, any>), doc._entities, [], doc._blocks); }
      catch (e) { ParseWarn.skip('DwgReader.pointDisplay', e); }
      return doc;
    }
    // 【v0.91】未対応バージョンのとき、利用者に何が起きたのか分かる日本語の
    // メッセージを出す。以前は "Unsupported DWG version: AC1014" とだけ出て、
    // 「壊れたファイル」なのか「対応していないだけ」なのか判別できなかった。
    throw new UserError(
      "このDWGは未対応のバージョンです: " + vStr +
      "。対応しているのは AutoCAD 1.x〜R12 (AC1.2〜AC1009) と R13 以降 (AC1012 / AC1014 / AC1015 / AC1018 / AC1021 / AC1024 / AC1027 / AC1032) です。" +
      "DXF または SXF(P21/SFC)に変換してからご覧ください" +
      "(電子納品要領ではCAD製図データはSXFが標準です)。"
    );
  }
  /** 【追加 0.995】範囲の外を読んだ RangeError (DataView・型付き配列) を FormatError にする。ほかの例外はそのまま (R1) */
  static asFormatError(e: unknown): unknown {
    if (e instanceof RangeError && /outside the bounds|out of bounds|Invalid typed array length|Invalid DataView length|offset is out of bounds/i.test(e.message)) {
      // 【変更 0.9601】英語の元の文 (Offset is outside the bounds of the DataView) は画面に出さず、cause に残す
      return new FormatError('DWG の記録がファイルの範囲の外を指しています (途中で切れているか、壊れています)', { cause: e });   // 画面では「ファイルが壊れているか、形式が違うようです (…)」と添えて出る
    }
    return e;
  }
}
export * from './dwg-base';
export * from './dwg-bits';
export * from './dwg-helpers';
export * from './dwg-2000';
export * from './dwg-2004';
export * from './dwg-2007';
export * from './dwg-2010';
