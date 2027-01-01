import { DOCX_LIB_MAIN_BYTES, DOCX_LIB_PARA_FREE, CSV_BUILD_SLICE_MS, CSV_CELLS, JTD_FRAMES, OFFICE_FILE_MAX_BYTES, OFFICE_MEDIA_TOTAL_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から【変更 0.857】
import { ignored } from '../common/ignore';
import { yieldToMain } from '../common/yield-main';   // 【追加 0.9561】
import { takeF64, withKernels } from '../common/wasm/kernels';   // 【追加 0.9973】CSV の区切り・セルの見分け (csv.rs)
import { FormatError, errMessage } from '../common/errors';   // 【追加 0.874】
import { OfficeError, OfficePasswordError, ooxmlAll, ooxmlAttr, openZip, parseXml, readRels, relOfType } from './common/prelude';
import { htmlEl } from '../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { decodeXmlBytes } from '../common/text/encoding';   // 【変更 0.1563】0.1562 までは prelude の (BOM だけを見て宣言の encoding を見ない) もの
import { looksFlatOdf, odfKindOfZip, odfUnsupported, readFlatOds, readOdsZip, readOdfMeta } from './odf/ods';   // 【追加 0.614】
import { flatOpcKindOf, flatOpcToZip, isMspdi, officeXmlKindOf } from './ooxml/flat-opc';
import { odfLibFormat, odfLibNumFmtZip } from './odf/lib-numfmt';   // 【追加 0.3491】
import { odfLibHiddenZip } from './odf/lib-hidden';
import { odfFontClasses } from './odf/lib-fonts';
import { docxLibFixZip } from './ooxml/docx-lib-fix';   // 【追加 0.14181】
import { odfDecryptZip, odfEncryptionOf } from './odf/crypt';
import { brokenZipNote, cutZipNote, lostSlideNote, repairBrokenZip, repairCutZip, repairSlideRefs } from './common/cut-zip';   // 【追加 0.8441】後ろが欠けた ZIP   // 【追加 0.7551】合言葉つきの OpenDocument
import { flatOdfToZip, looksFlatOdfBytes, odfStandInKind, odfStandInZip } from './odf/flat';   // 【追加 0.3381】【変更 0.3382】odfStandIn*   // 【追加 0.1136】【変更 0.1137】officeXmlKindOf
import { isSpreadsheetMl, readSpreadsheetMl } from './ooxml/xmlss';   // 【追加 0.1137】
import { wordMlToZip } from './ooxml/wordml';   // 【追加 0.1138】
import { flatOdfKind, readFlatOdt, readOdtZip } from './odf/odt';   // 【追加 0.684】
import { readFlatOdp, readOdpZip, renderOdp } from './odf/odp';   // 【追加 0.824】
import type { OdpModel } from './odf/odp';
import { chartDoc, chartSvg, readOdfChart } from './odf/chart';   // 【追加 0.854】【変更 0.961】chartSvg
import type { OdfChart } from './odf/chart';
import { cleanMath, findMath, mathDoc } from './odf/math';   // 【追加 0.855】
import type { OdtDoc } from './odf/odt';
import { readCfb, readOoxmlProps, readSummaryInfo } from './common/cfb';
import { NumFmt } from './common/numfmt';
import { readXlsx, xlsxFirstSheetValues } from './ooxml/xlsx';
import { readXls } from './excel/reader';
import { SheetView } from './common/sheet-view';
import { DocxDoc } from './ooxml/docx';
import { readDoc, renderDoc } from './word/reader';
import { readJtd, readJtdSheets } from './jtd/read';
import { jtdDoc } from './jtd/layout';
import { unwrapJtdc } from './jtd/lh5';
import { hanakoFigure, isHanako, isOldHanako, openHanako, openOldHanako } from './old/jhd';   // 【追加 0.11981】花子の図面
import type { JtdVector } from './jtd/entry';
import { isJac, isLotus, isSanshiro, readJac, readLotus, readOldTaro, readSanshiro } from './old/old-docs';   // 【追加 0.11921】古い一太郎・Lotus 1-2-3
import { readRtf } from './word/rtf';
import type { OfficeUrls } from './common/prelude';
import type { DocProps } from './common/cfb';
import type { DocModel } from './word/model';   // 【追加 0.1693】
import type { XlAlign, XlCell, XlSheet, XlWorkbook, XlXf } from './ooxml/xlsx';
import type { JtdModel, JtdUrls } from './jtd/layout';
import { mbText } from '../common/size-text';   // 【追加 0.2871】
const OLD_TARO = /\.(jxw|jsw|jaw|jtw|jbw|juw)$/i, LOTUS_NAME = /\.(wk1|wks|wj2|wk3|wj3|wk4|wt4|wj4|123)$/i;   // 【追加 0.11921】
const FILE_LIMIT = OFFICE_FILE_MAX_BYTES;   // 【変更 0.2871】ここは読める上限だけを見る。300 MB を超える文書を「開く」を押してから読むかは画面の側 (formats/office/office-view・shell/big-file) が決める。縮小画像・本文で探す・比べ合わせは手前でもっと小さく絞っている
import { isMdb, readMdb } from './mdb/mdb';   // 【追加 0.3501】Access
import { openVsd, openVsdx, openVsx } from './visio/index';
import { isVisioXml } from './visio/vsx';   // 【追加 0.3502】Visio
import { openMpp, openMspdi, oldProjectVersion } from './mpp/index';   // 【追加 0.3504】MS Project
// 【追加 0.12081】本文の XML の段落の重さ (DOCX_LIB_PARA_FREE を超えた字の数の 2 乗の合計)。表示用ライブラリは 1 つの段落が長いと
//   行の組み直しに急に時間がかかる (6,000 字で約 3 秒、1.4 万字で約 15 秒、4 万字で約 3 分)。その間は画面が止まり、待つのを打ち切ることも
//   できないので、渡す前に数える。中の段落 (図形の中の文字など) があると区切りが細かくなるだけで、目安としては足りる。odt は段落の中の文字すべてを数える
export function paragraphLoad(xml: string | null, odt: boolean): number {
  if (!xml) return 0;
  let load = 0;
  for (const p of xml.split(odt ? /<\/text:[ph]>/ : '</w:p>')) {
    if (p.length <= DOCX_LIB_PARA_FREE) continue;
    let n = 0;
    if (odt) { const at = p.search(/<text:[ph][\s/>]/); if (at >= 0) n = p.slice(at).replace(/<[^>]*>/g, '').length; }
    else for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)/g)) n += m[1]!.length;
    if (n > DOCX_LIB_PARA_FREE) load += (n - DOCX_LIB_PARA_FREE) ** 2;
  }
  return load;
}
// 中身の種類だけを見る (新しい形式 = ZIP なら、中の本体の場所から Excel / Word /
// PowerPoint を見分け、文書のプロパティも読む)。外部ライブラリに渡す前に使う。
//   返り値: { zip: true, kind: 'xlsx' | 'docx' | 'pptx' | null, info, sheets } / { zip: false }
export async function sniffOfficeFile(buf: ArrayBuffer) {
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (!(head[0] === 0x50 && head[1] === 0x4B)) return { zip: false };
  const out: { zip: boolean; kind: string | null; info: DocProps; sheets: { name: string; state: string; kind: string }[] | null; mainSize: number; paraLoad?: number; odf?: string; odfContent?: number; firstSheetValues?: number } = { zip: true, kind: null, info: {}, sheets: null, mainSize: 0 };   // 【変更 0.394】mainSize: 本文の部品の大きさ。【変更 0.614】odf: OpenDocument の種類 (ods・odt・odp …)
  try {
    const z = await openZip(buf);
    // 【追加 0.614】OpenDocument (ods など)。kind は null のまま (表示用ライブラリには渡さず、内蔵の読み取りで開く)
    const odf = await odfKindOfZip(z);
    if (odf) {
      out.odf = odf;
      out.odfContent = z.size('content.xml');   // 【追加 0.5321】本文の XML を展開した大きさ (縮小画像を内蔵の読み取りで作るかを決める)
      if (odf === 'odt') out.mainSize = z.size('content.xml');   // 【追加 0.1115】odt も表示用ライブラリで描くので、大きな本文は docx と同じく初めから内蔵の読み取りに
      if (odf === 'odt' && out.mainSize <= DOCX_LIB_MAIN_BYTES) out.paraLoad = paragraphLoad(await z.text('content.xml'), true);   // 【追加 0.12081】
      try { out.info = readOdfMeta(await z.xml('meta.xml')); } catch { out.info = {}; }
      return out;
    }
    out.info = await readOoxmlProps(z);
    const off = relOfType(await readRels(z, ''), 'officeDocument');
    const main = (off ? off.target : '').toLowerCase();
    if (/^xl\/.*\.xml$/.test(main) || (!main && z.has('xl/workbook.xml'))) {
      out.kind = 'xlsx';
      const wb = await z.xml(main || 'xl/workbook.xml');
      if (wb) out.sheets = ooxmlAll(wb, 'sheet').map(s => ({ name: ooxmlAttr(s, 'name') || '', state: ooxmlAttr(s, 'state') || 'visible', kind: 'sheet' }));
      // 【追加 0.5181】最初に出すシートの値のあるセルの数 (大きなシートだけ数える。表示用ライブラリの上限を超えるか)
      if (wb) { try { out.firstSheetValues = await xlsxFirstSheetValues(z, main || 'xl/workbook.xml', wb); } catch (e) { ignored('数えられなければライブラリに任せる', e); } }
    } else if (/^word\//.test(main) || (!main && z.has('word/document.xml'))) { out.kind = 'docx'; out.mainSize = z.size(main || 'word/document.xml');
      // 【追加 0.12081】長い段落がどれほどあるか (本文が大きすぎるものは、大きさだけで内蔵の表示になるので読まない)
      if (out.mainSize <= DOCX_LIB_MAIN_BYTES) out.paraLoad = paragraphLoad(await z.text(main || 'word/document.xml'), false); }
    else if (/^ppt\//.test(main) || (!main && z.has('ppt/presentation.xml'))) out.kind = 'pptx';
  } catch { /* 種類が分からなければ内蔵の読み取りに任せる */ }
  return out;
}
// 【追加 0.506】OLE の複合文書 (doc・xls・ppt) の文書のプロパティ。表示用ライブラリの旧形式の読みで開くときの属性の欄に使う。読めなければ null
function oleProps(buf: ArrayBuffer): DocProps | null {
  try { return readSummaryInfo(readCfb(buf).stream('\u0005SummaryInformation')); } catch { return null; }
}
// 【追加 0.6521】中身が一様に散らばったバイトの並びか (先頭 1 MB のバイトの値のばらつき = エントロピーが 1 バイトあたり 7.9 ビットを超える)。
// 圧縮・暗号化したデータや壊れて上書きされた中身はほぼ 8 になり、一太郎・Office の文書 (文字・0 の多い表) はずっと小さい
function looksScrambled(b: Uint8Array): boolean {
  const n = Math.min(b.length, 1 << 20);
  if (n < 4096) return false;
  const count = new Uint32Array(256);
  for (let i = 0; i < n; i++) count[b[i]]++;
  let h = 0;
  for (const c of count) if (c) h -= c / n * Math.log2(c / n);
  return h > 7.9;
}
// Visio の図形集の拡張子か (下書きのページがあっても図形の一覧を出す)
const isStencilName = (name: string) => /\.(vss|vssx|vssm)$/i.test(name);
/* 【追加 0.7551】合言葉つきの OpenDocument を、合言葉なしで開こうとしたときの知らせ */
export const ODF_LOCKED_MSG = 'この文書は合言葉 (パスワード) で保護 (暗号化) されています。開くには合言葉が要ります。';
// Office 系のファイルを開く入口。頭の印 (ZIP・CFB・RTF など) と拡張子で形式を見分け、
// それぞれの読み取りに渡して、表示に使う共通の形 (word・sheet・slides など) で返す
export async function openOfficeFile(file: File, buf0?: ArrayBuffer | null, opt?: { password?: string; ctl?: Uint8Array | null; atr?: Uint8Array | null; fm3?: Uint8Array | null }) {   // opt.fm3: 1-2-3 の .wk3 の書式 (同じ名前の .fm3)。【変更 0.11961】opt.ctl: 一太郎 Ver.2・3 の用紙の設定 (同じ名前の .ctl)。【変更 0.8512】opt.password: 暗号化された .doc・.xls を解くパスワード
  if (file.size > FILE_LIMIT) throw new OfficeError('ファイルが大きすぎるため表示できません (' + mbText(FILE_LIMIT) + ' まで)。');
  if (file.size === 0) throw new OfficeError('ファイルの中身が空です。');
  const buf = buf0 || await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
  const urls: JtdUrls = [];
  // 【変更 0.212】閉じた印 (urls.closed) を立て、閉じた後に読み終わった画像では URL を作らない
  // (外部のコードレビュー_0209 の R2)。0.211 までは、画像の読み出しを待っている間に文書を閉じると、
  // 読み終わった画像の URL を片付け済みの配列に足し、revoke されずに残った。
  const destroy = () => { urls.closed = true; for (const u of urls.splice(0)) URL.revokeObjectURL(u); if (urls.of) urls.of.clear(); };   // 【変更 0.257】urls.of: 一太郎の画像の URL の覚え
  try {
    // 【追加 0.3501】Access のデータベース (.mdb・.accdb)。1 枚目に一覧、2 枚目からテーブルを 1 つずつ表で見せる (office-core/mdb)
    if (isMdb(new Uint8Array(buf, 0, Math.min(32, buf.byteLength)))) {
      const { wb, props, info } = readMdb(buf);
      return Object.assign(sheetDoc('mdb', wb, props, destroy), { mdb: info });
    }
    if (head[0] === 0x50 && head[1] === 0x4B) {
      const z = await openZip(buf);
      // 【追加 0.614】OpenDocument の表計算 (.ods・.ots)。【追加 0.684】文書 (.odt・.ott)。odp はまだ読まない
      const odf = await odfKindOfZip(z);
      if (odf) {
        // 【追加 0.7551】合言葉つき (manifest に暗号の記録がある) のものは、ここでは読まない。0.7550 までは暗号のままの content.xml を読み、
        // 「XML として壊れています」と出た。画面の表示 (formats/office/office-view) は合言葉を聞いて解いてから、ここに渡す
        if (z.has('META-INF/manifest.xml') && /encryption-data/.test(await z.text('META-INF/manifest.xml') || '')) throw new OfficeError(ODF_LOCKED_MSG);
        if (odf === 'odt' || odf === 'odm') return odtDoc(odf, await readOdtZip(z, urls), urls, destroy);   // 【変更 0.856】マスター文書 (odm) も同じ読み
        if (odf === 'odp' || odf === 'odg' || odf === 'odi') return odpDoc(odf, await readOdpZip(z, urls), destroy);
        if (odf === 'odf') {   // 【追加 0.855】数式
          const content = await z.xml('content.xml');
          const mm = content ? findMath(content) : null;
          const m = mm ? cleanMath(mm) : null;
          if (!m) throw new OfficeError('OpenDocument の数式として読めませんでした。');
          return mathDoc('odf', m, readOdfMeta(await z.xml('meta.xml').catch((e: unknown) => { ignored('odf の meta.xml は無くても描ける', e); return null; })), destroy);
        }
        if (odf === 'odc') {   // 【追加 0.854】グラフ
          const content = await z.xml('content.xml');
          const opt = (n: string) => z.xml(n).catch((e: unknown) => { ignored('odc の ' + n + ' は無くても描ける', e); return null; });   // 無くてもよい部品を読む
          const c = content ? readOdfChart(content, await opt('styles.xml')) : null;
          if (!c) throw new OfficeError('OpenDocument のグラフとして読めませんでした。');
          return chartDoc('odc', c, readOdfMeta(await opt('meta.xml')), urls, destroy);
        }   // 【追加 0.824】図形描画 (odg)・画像文書 (odi) も同じ描き方
        if (odf !== 'ods') throw new OfficeError(odfUnsupported(odf));
        const { wb, props } = await readOdsZip(z, urls, 'ods');
        return sheetDoc('ods', wb, props, destroy);
      }
      const props = await readOoxmlProps(z);
      const rr = await readRels(z, '');
      const off = relOfType(rr, 'officeDocument');
      const main = (off ? off.target : '').toLowerCase();
      // 【追加 0.3502】Visio の図面 (.vsdx・.vsdm・.vssx・.vstx など)。本体の関係は document (visio/document.xml)
      const vis = [...rr.values()].find(r => /^visio\//i.test(r.target));
      if (vis || z.has('visio/document.xml')) return openVsdx(z, 'vsdx', props, urls, destroy, isStencilName(file.name));
      if (/^xl\//.test(main) || (!main && z.has('xl/workbook.xml'))) {
        if (/\.bin$/.test(main)) throw new OfficeError('Excel バイナリ ブック (.xlsb) には対応していません。');
        const wb = await readXlsx(z, { urls });
        return sheetDoc('xlsx', wb, props, destroy);
      }
      if (/^word\//.test(main) || (!main && z.has('word/document.xml'))) {
        const d = new DocxDoc(z, { urls });
        await d.load();
        return wordDoc('docx', d, props, destroy);
      }
      if (/^ppt\//.test(main)) throw new OfficeError('PowerPoint の表示用ライブラリを読み込めなかったため、表示できません。');
      throw new OfficeError('Excel / Word のファイルとして読めませんでした (中身が ZIP ですが、ブックや文書が入っていません)。');
    }
    // 花子 8 までの図面も「DOC\0」で始まる
    if (isOldHanako(new Uint8Array(buf))) return openOldHanako(new Uint8Array(buf), destroy);
    // .jsh はスクリプトにも使う名前。花子の図面でなければ、ほかの形式として読もうとせずに知らせる
    if (/\.jsh$/i.test(file.name || '')) throw new OfficeError('古い花子の図面として読めません。この版は表示できません。');
    // 【追加 0.11992】古い三四郎のワークシート (.jac)。片方の形は古い一太郎と同じ「DOC\0」で始まるので、先に見分ける
    if (isJac(new Uint8Array(buf))) {
      const { wb, cut } = readJac(new Uint8Array(buf));
      const d = sheetDoc('jac', wb, {}, destroy);
      return cut ? Object.assign(d, { note: 'ファイルが途中で切れているか、セルが多すぎるため、一部しか表示していません。' }) : d;
    }
    // 【変更 0.11921】古い一太郎 (Ver.4〜6。先頭が "DOC\0"、128 バイト目に "JXW.JEX") の本文の文字と用紙を読む。0.11916 までは断っていた
    // (0.265 は Ver.2・3 の「JXW」と書いていたが、この印は Ver.4〜6 に付く)。【変更 0.11961】.jxw (Ver.2・3) と、表の罫線も読む。どの形でもないものは、文字の続いている所を拾う
    if ((head[0] === 0x44 && head[1] === 0x4F && head[2] === 0x43 && head[3] === 0) || (OLD_TARO.test(file.name || '') && !(head[0] === 0xD0 && head[1] === 0xCF))) {
      const old = readOldTaro(new Uint8Array(buf), file.name || '', opt?.ctl, opt?.atr);
      const d = Object.assign(jtdDoc(old.model, old.title ? { title: old.title } : {}, destroy, urls), { format: 'taro-old' });
      return old.salvaged ? Object.assign(d, { note: '形のまだ分かっていない古い一太郎の文書です。文字として続いている所だけを拾って表示しています (余分な文字や抜けがあることがあります)。' }) : d;
    }
    // 【追加 0.11921】Lotus 1-2-3 のワークシート
    if (isLotus(new Uint8Array(buf, 0, Math.min(8, buf.byteLength)))) {
      const { wb, cut } = readLotus(new Uint8Array(buf), opt?.fm3);
      const d = sheetDoc('lotus', wb, {}, destroy);
      return cut ? Object.assign(d, { note: 'ファイルが途中で切れているか、セルが多すぎるため、一部しか表示していません。' }) : d;
    }
    if (LOTUS_NAME.test(file.name || '')) throw new OfficeError('Lotus 1-2-3 のワークシートの形をしていません (壊れているか、まだ対応していない版です)。');
    if (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0) {
      let cfb = readCfb(buf);
      // 圧縮した花子の図面 (.jhdc・.jhtc) も同じ入れ物。
      // 【追加 0.406】圧縮した一太郎文書 (.jtdc・.jttc)。/JSCompDocument を展開した中身 (普通の一太郎文書) を読む。
      // 文書の概要情報 (作成者など) は外側にあるので、外側のものを使う
      // 【変更 0.414】外側に概要情報が無いとき (readSummaryInfo は空の {} を返す) は、中のものを使う。0.406 は {} でも外側を使っていた
      let outerProps: DocProps | null = cfb.has('JSCompDocument') ? readSummaryInfo(cfb.stream('\u0005SummaryInformation')) : null;
      if (outerProps && !Object.keys(outerProps).length) outerProps = null;
      const packed = cfb.has('JSCompDocument') ? cfb.stream('JSCompDocument') : null;
      if (packed) {
        const inner = unwrapJtdc(packed);
        cfb = readCfb(inner.buffer as ArrayBuffer);   // 【変更 0.414】展開した結果は自分だけの配列 (先頭から全部) なので、写さずに渡す (0.406 は写していて、展開した大きさの分だけ一時にメモリが多く要った)
        if (cfb.has('JSCompDocument')) throw new OfficeError('圧縮した一太郎文書の中がさらに圧縮されているため、表示できません。');
        // 【変更 0.3411】根に本文が無くても、シートに本文があれば読む (圧縮していない文書と同じ。0.460)。0.3410 までは根の本文だけを見て
        // 断っていた (一太郎文書関係のコードレビュー 0.2905 の L-1)
        const c = cfb;
        // 中身が花子の図面 (.jhdc・.jhtc) なら、本文は無くてよい (下で花子の表示へ回す)
        if (!isHanako(c) && !c.has('DocumentText') && !c.sub('ObjectSheets', 'DocSheet').some(n => /^DOCS_[0-9A-F]{4}$/i.test(n) && !!c.at('ObjectSheets', 'DocSheet', n, 'DocumentText')))
          throw new OfficeError('圧縮した一太郎文書を展開しましたが、本文がありませんでした。');
      }
      if (cfb.has('EncryptedPackage')) throw new OfficeError('パスワードで保護 (暗号化) されているため表示できません。');
      const props = outerProps || readSummaryInfo(cfb.stream('\u0005SummaryInformation'));
      // 【追加 0.11991】三四郎のブック (.jsd・.jst)。Excel 5.0/95 と同じ Book という名前の流れを持つので、先に見分ける
      if (isSanshiro(cfb)) {
        const { wb, cut } = readSanshiro(cfb, urls);
        const d = sheetDoc('jsd', wb, props, destroy);
        return cut || cfb.short?.().length ? Object.assign(d, { note: 'ファイルが途中で切れているか、セルが多すぎるため、一部しか表示していません。' }) : d;
      }
      if (cfb.has('Workbook') || cfb.has('Book')) {
        // 【変更 0.8461】ファイルが途中で切れていて流れを一部しか読めなかったら (cfb.short)、読めないときはその理由を、読めたときは知らせを添える。
        // 0.8451 までは黙って読めた所までを出し、後ろが欠けたブックが「このシートには何も入っていません」「シートが 1 枚もありません」と出た
        const cut = () => { const c = (cfb.short?.() || []).map(n => n.replace(/^\((.*)\)$/, '$1')); return c.length ? 'ファイルが途中で切れているため、一部しか表示していません (' + c.slice(0, 3).join('・') + (c.length > 3 ? ' ほか' : '') + ')。' : ''; };
        let wb: XlWorkbook;
        try { wb = readXls(cfb, opt?.password); }   // 【変更 0.8512】opt.password
        catch (e) { if (cut()) throw new FormatError('ファイルが途中で切れているため、Excel のブックとして読めませんでした (' + String(errMessage(e) || e).replace(/。$/, '') + ')。', { cause: e }); throw e; }   // 【変更 0.10911】理由の終わりの「。」を外す (0.10910 までは「…でした。)。」)
        if (cut() && !wb.sheets.length) throw new FormatError('ファイルが途中で切れているため、Excel のブックとして読めませんでした (シートがありません)。');
        const d = sheetDoc('xls', wb, props, destroy);
        // 【追加 0.1081】既定のパスワードで暗号化を解いたブックは、そのことを知らせる (中身は変えていない)
        const note = [wb.decrypted ? 'このブックは Excel の既定のパスワードで暗号化されていたので、解いて表示しています。' : '', cut()].filter(Boolean).join(' ');
        return note ? Object.assign(d, { note }) : d;
      }
      // 【追加 0.3502】Visio 2000〜2010 の図面 (.vsd・.vss・.vst)。0.3503 から図形を描く (読めない版は縮小画像)
      // 【追加 0.3504】MS Project の計画 (.mpp・.mpt)。【変更 0.12321】2000 以降の形式を読み、【変更】Project 98 の形式も読む
      const has = (n: string) => cfb.has(n);
      if (has('   114') || oldProjectVersion(has)) return openMpp(cfb, props, destroy);   // 【変更 0.9825】器を渡す
      if (isHanako(cfb)) return openHanako(cfb, props, urls, destroy);   // 【追加 0.11981】花子の図面 (.jhd)
      if (cfb.has('VisioDocument')) return openVsd(cfb.stream('VisioDocument'), cfb.stream('\u0005SummaryInformation'), 'vsd', props, urls, destroy, isStencilName(file.name));
      if (cfb.has('PowerPoint Document')) throw new OfficeError('PowerPoint 97-2003 形式 (.ppt) のファイルには対応していません。');
      // 【追加 0.247】一太郎文書 (本文は DocumentText)
      // 【変更 0.460】根に /DocumentText が無く、シート (/ObjectSheets/DocSheet/DOCS_nnnn) にだけ本文がある文書も一太郎として開く
      // (1 枚目のシートが空。文書O2・文書O3・新旧差異・文書O4。
      // 0.459 までは「ブックや文書がありません」と断り、縮小画像も作れなかった。一太郎文書ファイル解析フォルダの round62)
      const rootText = cfb.has('DocumentText');
      if (rootText || cfb.sub('ObjectSheets', 'DocSheet').some(n => /^DOCS_[0-9A-F]{4}$/i.test(n) && !!cfb.at('ObjectSheets', 'DocSheet', n, 'DocumentText'))) {   // 【変更 0.249】枠の文字も (0.252 埋め込みの画像も)
        // 【変更 0.260】格納庫 (根、またはシートの /ObjectSheets/DocSheet/DOCS_nnnn) ごとに、埋め込みの画像・図形、
        // 画像の位置 (EmbeddingInfo・Frame)、枠の文字、用紙を読む (jtd.js の readEmbeds と同じ分け方)。
        // 0.259 は根のものだけを読んで 1 枚目のシートに出していた
        // 【追加 0.857】取り出す埋め込みの件数と合計の上限 (文書 1 つで数える)。目次の「Embedding n」をどれも同じ 1 本の流れに向けると、
        // その数だけ複写して持つので、1.2 MB のファイル (1,500 件 × 1 MB) で 1.5 GB になった (0.802 のレビューの D3)。超えた分は読まない
        let embedCount = 0, embedBytes = 0;
        // 【追加 0.1023】図形 (/FigureData/main_data・layout_data n の FDMVector と FDMBitmap。【追加 0.12581】main_data は FDMIndex も)。合計の大きさは埋め込みと同じ上限で数える
        const figsOf = (...base: string[]) => {
          const out: [number | null, Uint8Array, Uint8Array | null, Uint8Array | null][] = [];
          for (const nm of cfb.sub(...base, 'FigureData')) {
            const m = /^layout_data (\d+)$/.exec(nm);
            if (!m && nm !== 'main_data') continue;
            if (embedBytes > OFFICE_MEDIA_TOTAL_BYTES || out.length >= JTD_FRAMES) break;
            const vec = cfb.at(...base, 'FigureData', nm, 'FDMVector');
            if (!vec) continue;
            const bm = cfb.at(...base, 'FigureData', nm, 'FDMBitmap');
            const ix = m ? null : cfb.at(...base, 'FigureData', nm, 'FDMIndex');   // 【追加 0.12581】本文の図形は、FDMIndex の位置で枠と結ぶ
            embedBytes += vec.length + (bm ? bm.length : 0) + (ix ? ix.length : 0);
            out.push([m ? +m[1] : null, vec, bm, ix]);
          }
          return out;
        };
        // 【追加 0.18201】図形の第 2 の入れ物 (/FigureData/ExpandData)。用紙の位置に重ねる線
        const expandOf = (...base: string[]) => {
          const at = (s: string) => cfb.at(...base, 'FigureData', 'ExpandData', 'main_data', 'Data', s);
          const vec = at('FDMVector'), index = at('FDMIndex');
          if (!vec || !index || embedBytes > OFFICE_MEDIA_TOTAL_BYTES) return null;
          embedBytes += vec.length + index.length;
          return { vec, index, main: cfb.at(...base, 'FigureData', 'main_data', 'FDMVector') };
        };
        const partsOf = (...base: string[]) => {   // 埋め込みの物とその見た目の流れを集める
          const embeds = [], presses = [], hana = new Map<number, () => JtdVector | null>();
          for (const nm of cfb.sub(...base, 'EmbedItems')) {
            const m = /^Embedding (\d+)$/.exec(nm);
            if (!m) continue;
            if (++embedCount > JTD_FRAMES || embedBytes > OFFICE_MEDIA_TOTAL_BYTES) break;
            const bytes = cfb.at(...base, 'EmbedItems', nm, 'Contents');
            if (bytes) { embeds.push({ n: +m[1], bytes }); embedBytes += bytes.length; }
            const press = cfb.at(...base, 'EmbedItems', nm, '\u0003EmbeddedPress');   // 【追加 0.255】文字枠・図形
            if (press) { presses.push({ n: +m[1], bytes: press }); embedBytes += press.length; }
            // 【追加 0.12002】貼った花子の図の元データ。見た目の控えが無いか読めないときだけ、ここから描く
            hana.set(+m[1], () => {
              if (embedBytes > OFFICE_MEDIA_TOTAL_BYTES) return null;
              try { const v = hanakoFigure(cfb, [...base, 'EmbedItems', nm]); if (v) embedBytes += v.svg.length; return v; } catch (e) { ignored('読めない花子の図は出さない', e); return null; }
            });
          }
          return {
            embeds, presses, boxes: cfb.at(...base, 'LayoutBoxText'), view: cfb.at(...base, 'DocumentViewStyles'), font: cfb.at(...base, 'Font'),   // 【変更 0.261】font: 書体の表
            header: cfb.at(...base, 'Header'),   // 【追加 0.267】ページ番号の書式
            layoutStyle: cfb.at(...base, 'TextLayoutStyle'),   // 【試作】段落スタイルの行送り
            pageMark: cfb.at(...base, 'PageMark'),   // 【追加 0.12201】一太郎のページ割り
            lineMark: cfb.at(...base, 'LineMark'),   // 【追加 0.351】一太郎が折り返した行
            link: { hana, info: cfb.at(...base, 'EmbedItems', 'EmbeddingInfo'), frame: cfb.at(...base, 'Frame'), box: cfb.at(...base, 'LayoutBox'), figs: figsOf(...base), expand: expandOf(...base), bg: cfb.at(...base, 'HtmlAdditionalData'), lines: cfb.at(...base, 'DocumentTextPositionTables'), note: cfb.at(...base, 'Footnote'), pageStyle: cfb.at(...base, 'PageLayoutStyle'), pageStyleHeader: cfb.at(...base, 'PageLayoutStyleHeader') }   // 【変更 0.1020】box: 文字枠の見た目 (0.1023 figs: 図形、0.1024 bg: ページの背景、0.1025 note: 脚注)
          };
        };
        const rp = partsOf();
        // 【変更 0.3411】根の本文の読み取りも try で囲む。読めなければ、シートがある文書は根を「読めませんでした」の空のシートにして
        // ほかのシートを見せる (シートの無い文書は今までどおり開けない)。0.3410 までは根の例外で文書全体が開けなかった
        // (一太郎文書関係のコードレビュー 0.2905 の M-2)
        let rootErr: unknown = null;
        let root: JtdModel;
        if (rootText) {
          try { root = readJtd(cfb.stream('DocumentText'), false, rp.boxes, rp.embeds, rp.link, rp.presses, rp.view, rp.font, rp.header, rp.lineMark, rp.layoutStyle, rp.pageMark); }
          catch (e) { rootErr = e; root = { blocks: [], boxes: [], images: [], vectors: [], formatted: null, anchors: [], warnings: ['このシートの本文を読めませんでした (' + ((e as Error)?.message || e) + ')。'], stats: { chars: 0, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 } }; }
        } else root = { blocks: [], boxes: [], images: [], vectors: [], formatted: null, anchors: [], warnings: ['このシートには本文がありません (一太郎の文書でも空のシートです)。'], stats: { chars: 0, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 } };   // 【変更 0.460】根に本文が無いときは空のシート。【変更 0.254】画像の本文の位置 (0.255 図形、0.260 用紙、0.267 ページ番号の書式)
        // 【追加 0.253】シート。読めないシートは空のシートとして並べる (ほかのシートは見られるように)
        let found = null;
        try { found = readJtdSheets(cfb); } catch (e) { console.warn('一太郎のシート:', e); found = null; }
        // 【追加 0.3143】ファイルが途中で切れていて、本文・図などの流れを一部しか読めなかった (今までは黙って読めた所までを出していた)
        const cutNote = () => { const cut = cfb.short?.() || []; if (cut.length) root.warnings.push('ファイルが途中で切れているため、一部しか表示していません (' + cut.slice(0, 3).join('・') + (cut.length > 3 ? ' ほか' : '') + ')。'); };
        if (!found) { if (rootErr) throw rootErr; if (!rootText) throw new OfficeError('一太郎の文書として読めませんでした (本文がありません)。'); cutNote(); return jtdDoc(root, props, destroy, urls); }   // 【変更 0.460】
        // 【変更 0.460】根のシートは x.root (並びの頭とは限らない)。本文の無いシート・OLE のシートは、そう書いた空のシートとして並べる
        const empty = (why: string): JtdModel => ({ blocks: [], boxes: [], images: [], vectors: [], formatted: null, anchors: [], warnings: [why], stats: { chars: 0, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 } });
        const sheets = found.sheets.map((x) => {
          if (x.root) return { name: x.name, model: root };
          if (x.ole) return { name: x.name, model: empty('このシートは OLE のシート' + (x.app ? ' (' + x.app + ')' : '') + 'で、表示に対応していません。') };   // 【変更 0.477】アプリケーション名
          if (!x.bytes) return { name: x.name, model: empty('このシートには本文がありません (一太郎の文書でも空のシートです)。') };
          let m: JtdModel;
          try { const q = partsOf('ObjectSheets', 'DocSheet', x.dir || ''); m = readJtd(x.bytes, false, q.boxes, q.embeds, q.link, q.presses, q.view, q.font || rp.font, q.header || rp.header, q.lineMark, q.layoutStyle, q.pageMark); }   // 【変更 0.260】シートの格納庫から
          catch (e) { m = { blocks: [], boxes: [], images: [], vectors: [], formatted: null, anchors: [], warnings: ['このシートの本文を読めませんでした (' + (errMessage(e) || e) + ')。'], stats: { chars: 0, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 } }; }
          return { name: x.name, model: m };
        });
        cutNote();
        return jtdDoc(root, props, destroy, urls, sheets, found.active);
      }
      if (cfb.has('JustCompressedDocument')) throw new OfficeError('この形の一太郎の圧縮形式には対応していません。');   // 【変更 0.406】/JSCompDocument は上で展開する
      if (cfb.has('WordDocument')) {
        // 【修正 0.874】(0.848 のレビュー D7) 壊れた .doc で、位置が範囲の外を指すと DataView の RangeError がそのまま出て、
        // 0.846 からの分類で「ビューワの不具合かもしれません」と出ていた。ファイルの壊れとして伝える
        let model: ReturnType<typeof readDoc>;
        try { model = readDoc(cfb, opt?.password); }
        catch (e) { if (e instanceof RangeError) throw new FormatError('Word 文書 (.doc) の中身が壊れているため、読めませんでした。', { cause: e }); throw e; }
        return docModelDoc('doc', model, props, {}, urls, destroy);   // 【変更 0.1693】
      }
      if (cfb.short?.().includes('(目次)')) throw new FormatError('ファイルが途中で切れているため、読めませんでした (中身の目次が欠けています)。');   // 【追加 0.3143】
      // 【追加 0.6521】本文 (/DocumentText) もシートも無い一太郎文書 (何も書かずに保存した文書。表示・編集の設定の流れだけがある)。
      // 空の 1 ページとして開く。0.6520 までは「Excel / Word のファイルとして読めませんでした」と、一太郎でないかのように断っていた
      if (cfb.has('DocumentViewStyles') && cfb.has('DocumentEditStyles')) {
        const blank: JtdModel = { blocks: [], boxes: [], images: [], vectors: [], formatted: null, anchors: [], warnings: ['この一太郎の文書には本文がありません (何も書かれていない文書です)。'], stats: { chars: 0, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 } };
        return jtdDoc(blank, props, destroy, urls);
      }
      throw new OfficeError('Excel / Word のファイルとして読めませんでした (OLE 複合文書の中にブックや文書がありません)。');
    }
    // 【追加 0.247】OLE 複合文書でない一太郎文書は、本文の断片を拾い集める
    // 【変更 0.251】.jttc も (断片が無ければ一太郎の文言で断る。コードレビュー_0250 の R11)
    // 【変更 0.6521】中身が RTF なら、拡張子が一太郎でも RTF として読む (一太郎で RTF 形式で保存し、名前は .jtd のままのもの。
    // 見本に 3 つ。0.6520 までは一太郎の断片として読もうとして「本文が見つかりません」と断っていた)
    const isRtf = head.length >= 5 && head[0] === 0x7B && head[1] === 0x5C && head[2] === 0x72 && head[3] === 0x74 && head[4] === 0x66;   // {\rtf
    // 【追加 0.6521】文書を開いている間に作られる「所有者ファイル」(名前が ~$ で始まる 162 バイトのもの。開いている人の名前だけが入る)
    if (/^~\$/.test(file.name || '') && buf.byteLength <= 512 && /\.(jtd|jtt|jttc|jtdc|jfw|jvw|docx?|xlsx?|pptx?)$/i.test(file.name || ''))
      throw new OfficeError('文書を開いている間に作られる一時ファイル (名前が ~$ で始まる所有者ファイル) です。開いている人の名前だけが入っていて、文書の中身はありません。');
    if (!isRtf && /\.(jtd|jtt|jttc|jtdc|jfw|jvw)$/i.test(file.name || '')) {   // 【変更 0.406】.jtdc も 【変更 0.11921】一太郎 7 (.jfw・.jvw) も
      // 【追加 0.6521】断片も拾えず、中身が全体に一様に散らばったバイトの並び (形式の印も文字も無い) なら、壊れているか暗号化されて
      // いると伝える。0.6520 までは「一太郎 8 より前の形式・圧縮形式などには対応していません」と、形式の違いのように伝えていた
      try { return jtdDoc(readJtd(new Uint8Array(buf), true), {}, destroy); }
      catch (e) { if (looksScrambled(new Uint8Array(buf))) throw new FormatError('一太郎の文書の形をしていません。中身に形式の印も文字も無く、全体が一様に散らばったバイトの並びなので、ファイルが壊れているか、暗号化されている見込みです。', { cause: e }); throw e; }
    }
    const t = new TextDecoder('latin1').decode(new Uint8Array(buf, 0, Math.min(1024, buf.byteLength)));
    // 【変更 0.405】RTF を読む (0.404 までは「対応していません」と断っていた)。描くのは .doc と同じ renderDoc
    if (/^\{\\rtf/.test(t)) {
      const model = readRtf(new Uint8Array(buf), urls);
      return docModelDoc('rtf', model, model.info, { stats: model.stats }, urls, destroy);   // 【変更 0.1693】
    }
    // 【追加 0.614】1 つの XML の OpenDocument (.fods)。文字コードは XML の宣言どおり (ふつうは UTF-8)
    // 【修正 0.769】先頭は BOM (UTF-8・UTF-16) を外して見る。0.766 までは BOM の付いた fods・fodt を XML と見られず開けなかった
    // (0.720 のレビューの FODS の BOM 判定)
    const head1 = decodeXmlBytes(new Uint8Array(buf, 0, Math.min(1024, buf.byteLength))).replace(/^﻿/, '');
    if (/^\s*</.test(head1) && looksFlatOdf(head1)) {
      // 【追加 0.684】.fodt (文書)。種類は根の office:mimetype (先頭の 8 KB の中にある)
      const head8 = decodeXmlBytes(new Uint8Array(buf, 0, Math.min(8192, buf.byteLength)));
      // 【追加 0.900】1 つの XML の OpenDocument は ZIP の検査値が無いので、コピーの途中で切れたものも読めた所までが出る。0.887 までは知らせずに
      // 途中までを表示した (200 行の表が 120 行で終わっていても分からない)。切れていたら、開いた文書に知らせの文 (note) を付ける (0.877 のレビュー R6)
      const notes: string[] = [];
      const noted = <T extends object>(d: T): T => notes.length ? Object.assign(d, { note: notes[0] }) : d;   // 知らせがあれば結果に添える
      if (flatOdfKind(head8) === 'odt') return noted(odtDoc('fodt', await readFlatOdt(decodeXmlBytes(new Uint8Array(buf)), urls, notes), urls, destroy));
      if (flatOdfKind(head8) === 'odm') return noted(odtDoc('fodm', await readFlatOdt(decodeXmlBytes(new Uint8Array(buf)), urls, notes), urls, destroy));   // 【追加 0.856】
      const fk = flatOdfKind(head8);
      if (fk === 'odp' || fk === 'odg' || fk === 'odi') return noted(odpDoc('f' + fk, await readFlatOdp(decodeXmlBytes(new Uint8Array(buf)), urls, notes), destroy));   // 【追加 0.824】
      if (fk === 'odf') {   // 【追加 0.855】
        const doc = parseXml(decodeXmlBytes(new Uint8Array(buf)), 'fodf', notes);
        const mm = findMath(doc);
        const m = mm ? cleanMath(mm) : null;
        if (!m) throw new OfficeError('OpenDocument の数式として読めませんでした。');
        return noted(mathDoc('fodf', m, readOdfMeta(doc), destroy));
      }
      if (fk === 'odc') {   // 【追加 0.854】
        const doc = parseXml(decodeXmlBytes(new Uint8Array(buf)), 'fodc', notes);
        const c = readOdfChart(doc, doc);
        if (!c) throw new OfficeError('OpenDocument のグラフとして読めませんでした。');
        return noted(chartDoc('fodc', c, readOdfMeta(doc), urls, destroy));
      }
      const { wb, props } = await readFlatOds(decodeXmlBytes(new Uint8Array(buf)), urls, notes);
      return noted(sheetDoc('fods', wb, props, destroy));
    }
    // 【追加 0.1137】Excel の XML スプレッドシート 2003
    const head8x = decodeXmlBytes(new Uint8Array(buf, 0, Math.min(8192, buf.byteLength)));
    if (isSpreadsheetMl(head8x)) {
      const notes: string[] = [];
      const { wb, props } = readSpreadsheetMl(decodeXmlBytes(new Uint8Array(buf)), notes);
      const d = sheetDoc('xmlss', wb, props, destroy);
      return notes.length ? Object.assign(d, { note: notes[0] }) : d;
    }
    // 【追加 0.3504】MS Project の XML (MSPDI)
    if (isMspdi(head8x)) return openMspdi(decodeXmlBytes(new Uint8Array(buf)), {}, destroy);
    // Visio の XML の図形集 (.vsx)。図面の .vdx などは読まないので、拡張子でも見分ける
    if (/\.vsx$/i.test(file.name) && isVisioXml(head8x)) return openVsx(decodeXmlBytes(new Uint8Array(buf)), urls, destroy);
    if (/^\s*</.test(head1)) throw new OfficeError('このファイルの中身は HTML / XML 形式です (Office 2003 XML などで保存されたもの)。この形式の表示には対応していません。');
    throw new OfficeError('Excel / Word のファイルとして読めませんでした。');
  } catch (e) {
    destroy();
    throw e;
  }
}
function sheetDoc(format: string, wb: XlWorkbook, props: DocProps, destroy: () => void) {   // 【変更 0.1633】使っていなかった urls を外した
  let cur: SheetView | null = null, req = 0;   // req: 頼まれた順の番号 (0.212)
  return {
    kind: 'sheet', format, info: props, sheets: wb.sheets, active: wb.active,
    destroy() { if (cur) cur.destroy(); cur = null; destroy(); },
    // シート 1 枚を描く。返り値の root を画面に入れてから start() を呼ぶ。
    async sheet(i: number, scroller: HTMLElement) {
      const my = ++req;
      if (cur) { cur.destroy(); cur = null; }
      const s = wb.sheets[i];
      if (!s) return null;
      // 【追加 0.961】グラフシートはグラフを描く (読めなければ今までどおりの知らせ)
      if (s.kind === 'chart' && s.chart) {
        let c: OdfChart | null = null;
        try { c = await s.chart(); } catch (e) { ignored('読めないグラフシートは知らせだけにする', e); }
        if (my !== req) return null;
        if (c?.series.length) {
          const root = htmlEl('div', 'ocs-root ocs-chart');
          const w = Math.max(480, Math.min(1200, (scroller.clientWidth || 960) - 32)), hh = Math.round(w * 0.62);
          const img = htmlEl('img', 'oc-chart-img');
          img.alt = c.title || 'グラフ';
          img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(chartSvg(c, w, hh));
          img.style.cssText = 'display:block;margin:16px;width:' + w + 'px;height:' + hh + 'px;background:#fff;box-shadow:0 0 0 1px #d0d0d0';
          root.appendChild(img);
          return { root, start: async () => {}, destroy() {} };
        }
      }
      if (s.kind !== 'sheet' || !s.load) {
        const root = htmlEl('div', 'ocs-root');
        root.appendChild(htmlEl('div', 'oc-note', s.kind === 'chart' ? 'このシートはグラフシートです。グラフを読めませんでした。' :
          'このシートは表示に対応していない種類 (ダイアログ・マクロなど) です。'));
        return { root, start: async () => {}, destroy() {} };
      }
      const sh = await s.load();
      const v = new SheetView(wb, sh, scroller);
      const root = await v.build();
      // 【追加 0.212】組み立てている間に別のシートが頼まれていたら、この分は捨てる
      // (cur が後の分だけを指し、先の分は文書を閉じても destroy されなかった。コードレビュー_0209 の M2)
      if (my !== req) { v.destroy(); return null; }
      cur = v;
      return { root, start: () => v.start(), destroy: () => v.destroy(), view: v };
    }
  };
}
// 【追加 0.684】OpenDocument の文書。描くのは doc・RTF と同じ renderDoc
// 【追加 0.824】OpenDocument のプレゼンテーション。スライドを 1 枚ずつ用紙の形で描く (文書と同じ表示に乗る)
function odpDoc(format: string, model: OdpModel, destroy: () => void) {
  return {
    kind: 'word', format, info: model.info, pages: 0, stats: model.stats, destroy,
    async render(host: HTMLElement, o?: { stale?: () => boolean }) {   // スライドを描く
      const pages = await renderOdp(model, host, o?.stale);
      this.pages = pages.length;
      return pages;
    }
  };
}
function odtDoc(format: string, model: OdtDoc, urls: OfficeUrls, destroy: () => void) {   // ODT の文書の型から、画面に描く文書を作る
  return docModelDoc(format, model, model.info, { stats: model.stats }, urls, destroy);   // 【変更 0.1693】
}
/* 【追加 0.1693】DOC・RTF・ODT の文書の型 (DocModel) を renderDoc で描く文書。0.1692 までは .doc・RTF・ODT に同じ 8 行の写しがあった
 *  (5 回目のリファクタリング)。extra は数え上げ (stats) など、種類によって足す値 */
function docModelDoc<I, E extends object>(format: string, model: DocModel, info: I, extra: E, urls: OfficeUrls, destroy: () => void) {
  return {
    kind: 'word', format, info, pages: 0, ...extra, destroy,
    async render(host: HTMLElement, o?: { stale?: () => boolean }) {   // 文書を描く
      const pages = await renderDoc(model, host, urls, o?.stale);
      this.pages = pages.length;
      return pages;
    }
  };
}
// Word の文書を表示の形 (kind 'word') に包む。render で描き、描いたページ数を pages に入れる
function wordDoc(format: string, d: DocxDoc, props: DocProps, destroy: () => void) {
  return {
    kind: 'word', format, info: props, pages: 0, destroy,
    async render(host: HTMLElement, o?: { lrpb?: boolean; stale?: () => boolean }) {
      await d.render(host, o || {});
      this.pages = d.pages ? d.pages.length : 0;
      return d.pages;
    }
  };
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.179】CSV / TSV を表にする (テキスト表示の「表」の形)
//
// 区切り文字で分けた文字列を、Excel のシートと同じ模型にして SheetView で描く。
// 値は文字のまま扱う (先頭の 0 や長い番号を数値に直さない)。数値に見える欄だけ
// 右に寄せる。列の幅は先頭 2,000 行の文字数から決める。
// -------------------------------------------------------------------------------------------------
// RFC 4180 の CSV: 「"」で囲んだ欄の中の区切り文字・改行・「""」(引用符そのもの) を扱う
// 【変更 0.651】セルの数の上限は、セルを足すたびに確かめる。上限を超える行は入れずに止め、cut を立てる (0.630 の広範囲詳細レビューの W02)。
// 【変更 0.9973】区切り・引用・セルの数の上限・区切りの当て方・セルの見分け (数・欄の中の改行・列の幅) は Rust (rust/kernels/src/base/csv.rs の csv_parse)。
//   0.9972 までの TypeScript は tests/unit/ref/csv-ts.ts に凍結した。文字は TextEncoder.encodeInto で UTF-8 にして渡し、Rust は欄ごとに
//   この文字列 (UTF-16) の位置を返す。JS はその位置で切り出すだけ (値の文字は元の文字列のまま)
interface CsvCells {
  /* 欄ごとに [頭, 引用の中の終わり (引用でなければ -1), 終わり, 見分け (1 数・2 欄の中の改行・4「""」がある、8 ビットから上は行の数)] */
  cells: Int32Array;
  rowLens: Float64Array; widths: Float64Array; cut: boolean; unclosed: number; delim: string;
}
const csvEnc = new TextEncoder();
function csvCells(text: string, delim: string | null, skipBom: boolean, maxCells: number, info: boolean): CsvCells {   // CSV・TSV の文字を部品 (csv_parse) で区切り、欄の位置と行ごとの欄の数などを返す (delim が null なら区切りを当てる)
  return withKernels((k) => {
    const cap = Math.max(1, text.length * 3);
    const ptr = k.alloc8(cap) >>> 0;
    const n = csvEnc.encodeInto(text, new Uint8Array(k.memory.buffer, ptr, cap)).written;
    const dc = k.csv_parse(ptr, n, skipBom ? 1 : 0, delim === null ? -2 : delim.length === 1 ? delim.charCodeAt(0) : -1, maxCells, info ? 1 : 0);
    const cells = new Int32Array(k.memory.buffer, k.i32_ptr() >>> 0, k.i32_len() >>> 0).slice();
    k.i32_free();
    const f = takeF64(k);
    k.free8(ptr, cap);
    const nw = f[3];
    return { cells, widths: f.subarray(4, 4 + nw), rowLens: f.subarray(4 + nw, 4 + nw + f[0]), cut: f[1] === 1, unclosed: f[2], delim: delim ?? String.fromCharCode(dc) };
  });
}
/* 欄 c (cells の 4 つ組の頭の番号) の値 */
function csvValue(text: string, cells: Int32Array, c: number) {
  const s = cells[c], ie = cells[c + 1], e = cells[c + 2];
  if (ie < 0) return text.slice(s, e);
  const inner = cells[c + 3] & 4 ? text.slice(s + 1, ie).replaceAll('""', '"') : text.slice(s + 1, ie);
  return ie + 1 < e ? inner + text.slice(ie + 1, e) : inner;
}
export function parseDelimited(text: string, delim: string, maxCells: number) {   // 区切り文字 delim の表を、maxCells 個のセルまで行の並びにする
  // 縮小画像のようにセルが少しで足りるときは、頭の方だけを渡す (上限で止まり、閉じない引用も無ければ、全部を渡したときと同じ。
  //   そうでなければ 4 倍にして渡し直す)。25 MB の CSV の 4,000 セルのために全部を UTF-8 にしない
  let end = Math.min(text.length, Math.max(65536, maxCells * 16));
  for (;;) {
    if (end < text.length && (text.charCodeAt(end - 1) & 0xFC00) === 0xD800) end--;
    const part = end < text.length ? text.slice(0, end) : text;
    const r = csvCells(part, delim, false, maxCells, false);
    if (end >= text.length || (r.cut && !r.unclosed)) return csvRows(text, r);
    end = Math.min(text.length, end * 4);
  }
}
function csvRows(text: string, { cells, rowLens, cut, unclosed }: CsvCells) {   // csvCells の返した位置で文字を切り出し、行の並びにする
  const rows: string[][] = new Array(rowLens.length);
  let c = 0;
  for (let ri = 0; ri < rowLens.length; ri++) {
    const row: string[] = new Array(rowLens[ri]);
    for (let j = 0; j < row.length; j++, c += 4) row[j] = csvValue(text, cells, c);
    rows[ri] = row;
  }
  return { rows, cut, unclosed: unclosed || undefined };
}
// CSV・TSV の文字を 1 枚のシートにする (区切りが無ければ当てる。先頭の BOM は外す)
export function textTable(text: string, opts?: { delimiter?: string | null; name?: string }) {
  const o = opts || {};
  const { cells, rowLens, widths, cut, unclosed, delim } = csvCells(text, o.delimiter || null, true, CSV_CELLS, true);
  const sh: XlSheet = {
    rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
    showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
  };
  // 【変更 0.9561】欄の物と行の表は、シートを開くとき (load) に作り、CSV_BUILD_SLICE_MS ごとに画面へ手を離す。0.9551 までは表にする所で
  //   いちどに作り、30 万行の CSV で本体が 1 回 1.3〜1.7 秒止まった (その間は進み具合も押した操作も通らなかった)。中身は同じ
  // 【変更 0.9973】数に見えるか・欄の中の改行と行の数・列の幅 (先頭 2,000 行) は Rust が決めた (csv_parse の見分け)
  let c = 0;
  const one = (n: number, ri: number) => {   // 行 1 つ分のセルを作る
    const map = new Map<number, XlCell>();
    let lines = 1;
    for (let ci = 0; ci < n; ci++, c += 4) {
      let v = csvValue(text, cells, c);
      if (v === '') continue;
      const kind = cells[c + 3];
      let s = kind & 1;
      // 欄の中の改行は、折り返し・上揃えにして、行をその行数分の高さにする (行の数は 200 行ぶんまで)
      if (kind & 2) { v = v.replace(/\r\n?/g, '\n'); lines = Math.max(lines, kind >> 8); s = 2; }
      map.set(ci + 1, { v, t: 's', s, rich: null });
    }
    sh.rows.set(ri + 1, { ht: lines > 1 ? lines * 13.5 : null, hidden: false, s: null, cells: map });
  };
  let built: Promise<XlSheet> | null = null;
  const build = async () => {   // 行を順に作る (長ければ途中で画面へ譲る)
    let since = performance.now();
    for (let ri = 0; ri < rowLens.length; ri++) {
      one(rowLens[ri], ri);
      if ((ri & 1023) === 1023 && performance.now() - since > CSV_BUILD_SLICE_MS) { await yieldToMain(); since = performance.now(); }
    }
    widths.forEach((w, ci) => {
      if (w) sh.cols.push({ min: ci + 1, max: ci + 1, width: Math.min(60, Math.max(8.43, w * 0.95 + 1.2)), hidden: false, s: 0 });
    });
    return sh;
  };
  const xf = (h: string | null, wrap?: boolean): XlXf => ({ font: null, fill: null, border: null, align: h || wrap ? { h, wrap, v: wrap ? 'top' : undefined } as XlAlign : null, fmt: '@' });   // 字下げ・回転は持たない
  const wb: XlWorkbook = {
    format: 'csv', date1904: false, active: 0, defaultFont: { name: 'ＭＳ Ｐゴシック', sz: 11 },
    xfs: [xf(null), xf('right'), xf(null, true)],
    sheets: [{ name: o.name || 'CSV', state: 'visible', kind: 'sheet', load: () => (built ??= build()) }]
  };
  const doc: ReturnType<typeof sheetDoc> & { rowCount?: number; cut?: boolean; delimiter?: string; unclosed?: number } = sheetDoc('csv', wb, {}, () => {});
  doc.rowCount = rowLens.length;
  doc.cut = cut;
  doc.unclosed = unclosed || undefined;
  doc.delimiter = delim;
  return doc;
}
export const OfficeCore = { open: openOfficeFile, isLotus, sniff: sniffOfficeFile, oleProps, textTable, parseDelimited, OfficeError, OfficePasswordError, NumFmt, flatOpcToZip, flatOpcKindOf, officeXmlKindOf, wordMlToZip, flatOdfToZip, looksFlatOdfBytes, odfStandInKind, odfStandInZip, odfLibNumFmtZip, odfLibHiddenZip, odfFontClasses, docxLibFixZip, odfLibFormat, odfEncryptionOf, odfDecryptZip, ODF_LOCKED_MSG, repairCutZip, cutZipNote, repairBrokenZip, brokenZipNote, repairSlideRefs, lostSlideNote };   // 【変更 0.8512】OfficePasswordError   // 【変更 0.8441】repairCutZip・cutZipNote。【変更 0.8471】repairBrokenZip・brokenZipNote   // 【変更 0.7551】odfEncryptionOf・odfDecryptZip・ODF_LOCKED_MSG   // 【変更 0.3491】odfLibNumFmtZip・odfLibFormat   // 【変更 0.3381】flatOdfToZip・looksFlatOdfBytes。【変更 0.3382】odfStandInKind・odfStandInZip。【修正 0.3451】0.3411 で消えていたのを戻した   // 【変更 0.1136】flatOpcToZip・flatOpcKindOf。【変更 0.1137】officeXmlKindOf。【変更 0.1138】wordMlToZip   // 【変更 0.183】parseDelimited (文字の縮小画像の表)。【変更 0.296】即時実行関数の戻り値だったもの
