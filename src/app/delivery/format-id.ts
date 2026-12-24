// 【追加 0.842】形式の判定と規格 (改良案 V1)。【変更 0.912】形式の区分 (標準・候補など) との照合は無くした。
// 判定は中身 (先頭のバイトと ZIP の中の名前) で行う。拡張子は食い違いを知らせるのにだけ使う。
// 形式名・規格の文言は対応形式の一覧 (QD_FORMATS。正本は docs/format-catalog.md) から引く。
// ここに文言を持たないので、一覧を直せば表示も直る。
import { isXdwHead } from '../formats/xdw/xdw-read';   // 【追加 0.2662】
import { isMpegPs, mpegVideoKind } from '../formats/media/mpeg-kind';   // 【追加 0.1713】
import { ignored } from '../../common/ignore';
import { FORMAT_HEAD_BYTES, FORMAT_SNIFF_BYTES } from '../../common/limits';
import { ZipReader } from '../../common/zip';   // 【追加 0.873】
import { fileOf } from '../base/file-rec';
import { PdfFacts } from '../formats/pdf/pdf-facts';   // 【追加 0.843】
import { OfficeCore } from '../../office-core/index';   // 【追加 0.1136】フラット XML の見分け
import type { FileRec } from '../base/file-rec';
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)

export interface FormatResult {
  key: string;          // 判定キー (pdf・pdf-a1・png など)
  label: string;        // 判定した形式の名前 (例 PDF 1.7、PNG)
  ext: string;          // 一覧で引く代表の拡張子
  spec: string;         // 規格・仕様 (一覧から)
  mismatch: string;     // 拡張子と中身が食い違うときの文
  byContent: boolean;   // 中身で決めたか (偽なら拡張子から一覧を引いただけ)
}


// 判定キー → 名前と、一覧で引く拡張子と、その形式として扱う拡張子の並び (食い違いを見るため)
// 【変更 0.873】cont: 入れ物 (ZIP・OLE)。中の形式までは分からないので、食い違いを出さず、名前は一覧の行 (拡張子) のものを先にする。
// soft: ほかの形式の土台にもなる印 (TIFF を土台にした RAW、ftyp の箱、STEP 物理ファイル)。拡張子が「別の形式のもの」と
// 分かっているときだけ食い違いにする。fam: 同じ仲間 (STEP 物理ファイル) の拡張子どうしは食い違いにしない (0.848 のレビュー A1・A2・A4)
const KINDS: Record<string, { label: string; ext: string; exts: string[]; cont?: boolean; soft?: boolean; fam?: string }> = {
  pdf: { label: 'PDF', ext: 'pdf', exts: ['pdf'] },
  docx: { label: 'Word 文書 (OOXML)', ext: 'docx', exts: ['docx', 'docm', 'dotx', 'dotm'] },
  xlsx: { label: 'Excel ブック (OOXML)', ext: 'xlsx', exts: ['xlsx', 'xlsm', 'xltx', 'xltm'] },
  pptx: { label: 'PowerPoint (OOXML)', ext: 'pptx', exts: ['pptx', 'pptm', 'potx', 'potm', 'ppsx', 'ppsm'] },
  vsdx: { label: 'Visio 図面 (OOXML)', ext: 'vsdx', exts: ['vsdx', 'vsdm', 'vssx', 'vssm', 'vstx', 'vstm'] },   // 【追加 0.3502】
  mdb: { label: 'Access データベース', ext: 'mdb', exts: ['mdb', 'accdb', 'mde', 'accde', 'accdr'] },   // 【追加 0.3502】先頭が 00 01 00 00 と Standard Jet DB / Standard ACE DB
  odt: { label: 'OpenDocument テキスト', ext: 'odt', exts: ['odt', 'ott'] },
  epub: { label: 'EPUB', ext: 'epub', exts: ['epub'] },   // 【追加 0.1140】
  ods: { label: 'OpenDocument スプレッドシート', ext: 'ods', exts: ['ods', 'ots'] },
  odp: { label: 'OpenDocument プレゼンテーション', ext: 'odp', exts: ['odp', 'otp'] },
  jp2: { label: 'JPEG 2000', ext: 'jp2', exts: ['jp2', 'j2k', 'j2c', 'jpx', 'jpf', 'jpc'] },
  png: { label: 'PNG', ext: 'png', exts: ['png', 'apng'] },
  jpeg: { label: 'JPEG', ext: 'jpg', exts: ['jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp'] },
  gif: { label: 'GIF', ext: 'gif', exts: ['gif'] },
  tiff: { label: 'TIFF', ext: 'tif', exts: ['tif', 'tiff'], soft: true },
  bmp: { label: 'BMP', ext: 'bmp', exts: ['bmp'] },
  webp: { label: 'WebP', ext: 'webp', exts: ['webp'] },
  mp3: { label: 'MP3', ext: 'mp3', exts: ['mp3'] },
  wav: { label: 'WAVE', ext: 'wav', exts: ['wav', 'wave'] },
  mp4: { label: 'MPEG-4 (MP4)', ext: 'mp4', exts: ['mp4', 'm4v', 'm4a', 'mov', '3gp'], soft: true },
  mpeg2: { label: 'MPEG-2', ext: 'mpg', exts: ['mpg', 'mpeg', 'vob', 'm2v', 'mts', 'm2ts', 'ts'] },
  'ole-office': { label: 'Office 97-2003 (OLE 複合ファイル)', ext: 'doc', exts: ['doc', 'dot', 'xls', 'xlt', 'ppt', 'pps', 'pot', 'msg', 'vsd', 'vss', 'vst', 'mpp', 'mpt'], cont: true },   // 【変更 0.3502】Visio 2003〜2010 も
  ole: { label: 'OLE 複合ファイル', ext: '', exts: [], cont: true },   // 【追加 0.873】DGN V8 など、Office の旧形式でない OLE
  jtd: { label: '一太郎文書', ext: 'jtd', exts: ['jtd', 'jtt', 'jtdc', 'jttc', 'jfw', 'jvw'] },   // 【変更 0.11921】一太郎 7
  'taro-old': { label: '一太郎文書 (Ver.4〜6)', ext: 'jbw', exts: ['jsw', 'jaw', 'jtw', 'jbw', 'juw', 'jxw', 'jtd', 'jtt'] },   // 【追加 0.11921】古い形のまま名前だけ .jtd のものもある
  lotus: { label: 'Lotus 1-2-3 ワークシート', ext: 'wk4', exts: ['wk1', 'wks', 'wj2', 'wk3', 'wj3', 'wk4', 'wj4', '123'] },   // 【追加 0.11921】
  // 【変更 0.873】ISO-10303-21 で始まるものは見出しで分ける。0.872 までは全部を「SXF P21」とし、SFC に食い違いの警告を出した (A1)
  sfc: { label: 'SXF SFC (フィーチャコメント形式)', ext: 'sfc', exts: ['sfc', 'sxf'], soft: true, fam: 'step' },
  p21: { label: 'SXF P21 (STEP 物理ファイル)', ext: 'p21', exts: ['p21', 'sxf'], soft: true, fam: 'step' },
  ifc: { label: 'IFC (STEP 物理ファイル)', ext: 'ifc', exts: ['ifc'], soft: true, fam: 'step' },
  step: { label: 'STEP (ISO 10303-21)', ext: 'stp', exts: ['stp', 'step', 'p21', 'sfc', 'sxf', 'ifc'], soft: true, fam: 'step' },
  // 【追加 0.1136】Word・PowerPoint・Excel のフラット XML (部品を 1 つの XML に並べたもの)
  'flat-docx': { label: 'Word 文書 (フラット XML)', ext: 'xml', exts: ['xml'] },
  'flat-pptx': { label: 'PowerPoint プレゼンテーション (フラット XML)', ext: 'xml', exts: ['xml'] },
  'flat-xlsx': { label: 'Excel ブック (フラット XML)', ext: 'xml', exts: ['xml'] },
  xmlss: { label: 'Excel XML スプレッドシート 2003', ext: 'xml', exts: ['xml'] },   // 【追加 0.1137】
  wordml: { label: 'Word 2003 XML 文書', ext: 'xml', exts: ['xml'] },   // 【追加 0.1138】
  mspdi: { label: 'MS Project の XML (MSPDI)', ext: 'xml', exts: ['xml'] },   // 【追加 0.3504】
  shp: { label: 'ESRI Shapefile (図形)', ext: 'shp', exts: ['shp', 'shx'] },
  xdw: { label: 'DocuWorks 文書', ext: 'xdw', exts: ['xdw', 'xbd'] },   // 【追加 0.2662】先頭が 0x60 の要素で、中に世代の欄 0x82
  dcz: { label: 'DynaCAD 図面', ext: 'dcz', exts: ['dcz', 'bcz', 'pzd'] },   // 【追加 0.1342】先頭が「DynaCAD」と版の数字 (.bcz も同じ形)   // 【追加 0.947】ファイルコード 9994 (.shx も同じヘッダー)
  zip: { label: 'ZIP 書庫', ext: 'zip', exts: ['zip', 'sfz', 'p2z', 'kmz', 'dwfx', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'ott', 'ots', 'vsdx'], cont: true }
};

const ascii = (u8: Uint8Array, from: number, len: number) => {   // from から len バイトを字にする
  let s = '';
  for (let i = from; i < from + len && i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return s;
};
// リトルエンディアンの 2・4 バイトの数 (4 バイトは符号なし)
const le16 = (u8: Uint8Array, o: number) => u8[o] | (u8[o + 1] << 8);
const le32 = (u8: Uint8Array, o: number) => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16)) + u8[o + 3] * 0x1000000;   // 位置 o の 32 ビット整数

export const FormatId = {
  cache: new WeakMap<Blob, FormatResult | null>(),
  // 【追加 0.873】ZIP の最初の項目 (先頭のローカルヘッダー) の名前と、無圧縮ならその中身の先頭 (ODF の mimetype を読むため)
  zipFirst(u8: Uint8Array): { name: string; body: string } | null {
    if (u8.length < 30 || ascii(u8, 0, 4) !== 'PK\x03\x04') return null;
    const nameLen = le16(u8, 26), at = 30 + nameLen + le16(u8, 28);
    return { name: ascii(u8, 30, nameLen), body: le16(u8, 8) === 0 ? ascii(u8, at, Math.min(le32(u8, 18), 128)) : '' };
  },
  // 【追加 0.873】ISO-10303-21 で始まるものを見出しで分ける。IFC は FILE_SCHEMA が IFC…、SXF は ASSOCIATIVE_DRAUGHTING で、
  // FILE_DESCRIPTION の feature_mode が SFC・AP202_mode が P21 (cad-engine の SxfZipReader.sniffKind と同じ見分け方)。
  // 拡張子が sfc・p21 ならその形式。見出しから分からないときは、sxf は SFC、ifc は IFC、ほかは STEP とする (どれも食い違いにはしない)
  stepKind(u8: Uint8Array, ext: string): string {
    const head = ascii(u8, 0, 8192);
    const m = /FILE_SCHEMA\s*\(\s*\(\s*'\s*([^']*)'/i.exec(head);
    const schema = m ? m[1].toUpperCase() : '';
    if (/^IFC/.test(schema)) return 'ifc';
    if (!schema || /^ASSOCIATIVE_DRAUGHTING/.test(schema)) {
      if (ext === 'sfc' || ext === 'p21') return ext;   // 読み取りも拡張子で SFC・P21 を選ぶので、名前もそれに合わせる
      if (/feature_mode/i.test(head)) return 'sfc';
      if (/AP202_mode/i.test(head)) return 'p21';
      if (ext === 'sxf') return 'sfc';
      if (!schema && ext === 'ifc') return 'ifc';
      if (schema) return 'p21';
    }
    return 'step';
  },
  // 中身から判定キーと、詳しい名前 (PDF の版など) を決める。決められなければ null。
  // 【変更 0.873】names: ZIP の目次 (中央ディレクトリ) の項目の名前 (detect が読んで渡す。無ければ最初の項目だけで決める)。
  // 0.872 までは ZIP の中の名前を、圧縮データを含む生のバイトから文字列として探したので、Excel を埋め込んだ pptx が「Excel」、
  // 文書を無圧縮で入れた ZIP が「Word」になった。PDF もいちばん先に先頭 1024 バイトの中を探したので、最初の項目が無圧縮の PDF の
  // ZIP や、%PDF- と書いた文字のファイルが PDF になった (0.848 のレビュー A3・A4)
  sniff(u8: Uint8Array, ext: string, names?: string[] | null): { key: string; label?: string } | null {
    const a4 = ascii(u8, 0, 4), a8 = ascii(u8, 0, 8);
    const pdf = (at: number) => {   // at にある PDF の見出しから版を読み、形式の説明を返す
      const m = /^%PDF-(\d)\.(\d)/.exec(ascii(u8, at, 8));
      const ver = m ? m[1] + '.' + m[2] : '';
      const key = !m ? 'pdf-old' : (+m[1] >= 2 ? 'pdf-2.0' : (+m[2] >= 7 ? 'pdf-1.7' : 'pdf-old'));
      return { key, label: 'PDF' + (ver ? ' ' + ver : '') };
    };
    if (ascii(u8, 0, 5) === '%PDF-') return pdf(0);
    if (isXdwHead(u8)) return { key: 'xdw', label: ext === 'xbd' ? 'DocuWorks バインダー' : 'DocuWorks 文書' };   // 【追加 0.2662】
    if (u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) return { key: 'jpeg' };
    if (a8 === '\x89PNG\r\n\x1a\n') return { key: 'png' };
    if (a4 === 'GIF8' && (u8[4] === 0x37 || u8[4] === 0x39) && u8[5] === 0x61) return { key: 'gif' };   // 【変更 0.873】GIF87a・GIF89a まで見る
    if (a4 === 'II*\0' || a4 === 'MM\0*') return { key: 'tiff' };
    if (ascii(u8, 4, 8) === 'jP  \r\n\x87\n' || (u8[0] === 0xFF && u8[1] === 0x4F && u8[2] === 0xFF && u8[3] === 0x51)) return { key: 'jp2' };
    if (a4 === 'RIFF' && ascii(u8, 8, 4) === 'WEBP') return { key: 'webp' };
    if (a4 === 'RIFF' && ascii(u8, 8, 4) === 'WAVE') return { key: 'wav' };
    // 【変更 0.873】BMP は「BM」の 2 字だけでなく、予約の 4 バイトが 0 で、情報ヘッダーの長さが決まりの値のときだけ。
    // 0.872 までは「BM1,35.1,…」で始まる水準点の CSV を BMP とした (A4)
    if (ascii(u8, 0, 2) === 'BM' && u8.length >= 18 && le32(u8, 6) === 0 && [12, 16, 40, 52, 56, 64, 108, 124].includes(le32(u8, 14))) return { key: 'bmp' };
    // 【変更 0.873】ID3 は版 (2〜4)・改訂 (FF でない)・長さの 4 バイト (どれも 0x80 未満) まで見る。0.872 までは「ID3,…」で始まる CSV を MP3 とした (A4)
    const id3 = ascii(u8, 0, 3) === 'ID3' && u8.length >= 10 && u8[3] >= 2 && u8[3] <= 4 && u8[4] !== 0xFF && u8[6] < 0x80 && u8[7] < 0x80 && u8[8] < 0x80 && u8[9] < 0x80;
    if (id3 || (u8[0] === 0xFF && (u8[1] & 0xE0) === 0xE0 && ['mp3'].includes(ext))) return { key: 'mp3' };
    if (ascii(u8, 4, 4) === 'ftyp') {
      const brand = ascii(u8, 8, 4);
      if (/^(heic|heix|hevc|mif1|msf1|avif|avis)$/.test(brand)) return null;   // HEIF・AVIF は一覧の区分に無い (一覧の名前だけ引く)
      return { key: 'mp4', label: 'MPEG-4 系 (' + brand.trim() + ')' };
    }
    // 【変更 0.1713】中の映像が MPEG-1 (系列の拡張が無い) と分かれば MPEG-1 と書く (区分は今までどおり MPEG-2 の欄)
    if (isMpegPs(u8)) return { key: 'mpeg2', label: (mpegVideoKind(u8) === 'mpeg1' ? 'MPEG-1' : 'MPEG-2') + ' (プログラムストリーム)' };
    // 【追加 0.3461】頭が系列の見出し (00 00 01 B3) の生の映像 (.m2v など)
    if (u8.length >= 12 && u8[0] === 0 && u8[1] === 0 && u8[2] === 1 && u8[3] === 0xB3) return { key: 'mpeg2', label: (mpegVideoKind(u8) === 'mpeg1' ? 'MPEG-1' : 'MPEG-2') + ' (映像だけ)' };
    // 【変更 0.873】188 バイトおきの 0x47 を 5 つ見る (0.872 までは 3 つで、G で始まる行の並んだ文字のファイルも当たった。A4)
    if (u8.length > 752 && [0, 188, 376, 564, 752].every(o => u8[o] === 0x47)) return { key: 'mpeg2', label: 'MPEG-2 (トランスポートストリーム)' };
    // 【追加 0.1136】.xml の Word・PowerPoint・Excel のフラット XML (<pkg:package>)
    if (ext === 'xml') {
      const fk = OfficeCore.officeXmlKindOf(u8);   // 【変更 0.1137】XML スプレッドシート 2003 も
      if (fk) return { key: fk === 'xmlss' || fk === 'wordml' || fk === 'mspdi' ? fk : 'flat-' + fk };   // 【変更 0.3504】mspdi   // 【変更 0.1138】wordml
    }
    if (a8 === '\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1') {
      if (/^(jtd|jtt|jfw|jvw)$/.test(ext)) return { key: 'jtd' };   // 【変更 0.11921】一太郎 7 も
      // 【変更 0.873】Office の旧形式の拡張子のときだけ Office 97-2003 とする。OLE 複合ファイルは DGN V8・暗号化した OOXML なども使う入れ物で、
      // 0.872 までは DGN V8 に「中身は Office 97-2003」の食い違いを出した (A2)
      return { key: KINDS['ole-office'].exts.includes(ext) ? 'ole-office' : 'ole' };
    }
    if (a4 === 'DOC\0' && ascii(u8, 128, 7) === 'JXW.JEX') return { key: 'taro-old' };   // 【追加 0.11921】
    if (OfficeCore.isLotus(u8)) return { key: 'lotus' };   // 【追加 0.11921】
    if (ascii(u8, 0, 12) === 'ISO-10303-21') return { key: FormatId.stepKind(u8, ext) };
    // 【追加 0.947】Shapefile: 先頭 4 バイトが 9994 (大きい方の端から)、28 バイト目が版 1000 (小さい方の端から)
    if (u8.length >= 100 && u8[0] === 0 && u8[1] === 0 && u8[2] === 0x27 && u8[3] === 0x0A && le32(u8, 28) === 1000) return { key: 'shp', label: ext === 'shx' ? 'ESRI Shapefile (索引 .shx)' : undefined };
    if (u8.length >= 20 && le32(u8, 0) === 0x100 && /^Standard (Jet|ACE) DB$/.test(ascii(u8, 4, 15))) return { key: 'mdb' };   // 【追加 0.3502】
    if (ascii(u8, 0, 7) === 'DynaCAD' && u8[7] >= 0x30 && u8[7] <= 0x39) return { key: 'dcz' };   // 【追加 0.1342】
    if (a4 === 'PK\x03\x04') {
      const first = FormatId.zipFirst(u8);
      if (first && first.name === 'mimetype') {
        if (first.body.startsWith('application/vnd.oasis.opendocument.text')) return { key: 'odt' };
        if (first.body.startsWith('application/vnd.oasis.opendocument.spreadsheet')) return { key: 'ods' };
        if (first.body.startsWith('application/vnd.oasis.opendocument.presentation')) return { key: 'odp' };
        if (first.body.startsWith('application/epub+zip')) return { key: 'epub' };   // 【追加 0.1140】
      }
      // 項目の名前そのもので見る (名前が word/・xl/・ppt/ で始まる項目があるか)。目次が無ければ最初の項目だけ
      const all = (names?.length ? names : (first ? [first.name] : []));
      if (all.includes('[Content_Types].xml')) {
        const found = (['docx', 'xlsx', 'pptx', 'vsdx'] as const).filter(k => all.some(n => n.startsWith({ docx: 'word/', xlsx: 'xl/', pptx: 'ppt/', vsdx: 'visio/' }[k])));   // 【変更 0.3502】Visio も
        const own = found.find(k => KINDS[k].exts.includes(ext));   // 2 つ以上あるとき (ふつうは無い) は、拡張子に合う方
        if (found.length) return { key: own || found[0] };
      }
      return { key: 'zip' };
    }
    // 【変更 0.873】前に余分なバイトのある PDF (先頭 1024 バイトの中に %PDF-) は、拡張子が pdf のときだけ PDF とする
    if (ext === 'pdf') {
      const pdfAt = ascii(u8, 0, 1024).indexOf('%PDF-');
      if (pdfAt > 0) return pdf(pdfAt);
    }
    return null;
  },
  // 一覧 (QD_FORMATS) から拡張子で行を引く
  // 【変更 0.5041】拡張子 → 行の表を 1 度だけ作って引く (92 回目のレビュー R3)。0.5021 までは 1 回ごとに一覧を先頭から探し、形式の集計 (2 万 3 千件、
  //   1 件 3 回) で合わせて 0.12 秒ほど。同じ拡張子が 2 つの行にあれば、今までどおり先の行
  _rows: null as Map<string, (typeof QD_FORMATS)[number]['rows'][number]> | null,
  _rowsOf: null as unknown,   // 表を作った元の一覧 (一覧が替われば作り直す)
  row(ext: string) {   // 拡張子に当たる形式の行 (無ければ null)
    try {
      if (!FormatId._rows || FormatId._rowsOf !== QD_FORMATS) {
        const m = new Map<string, (typeof QD_FORMATS)[number]['rows'][number]>();
        for (const g of QD_FORMATS) for (const r of g.rows) for (const e of r.ext) if (!m.has(e)) m.set(e, r);
        FormatId._rows = m;
        FormatId._rowsOf = QD_FORMATS;
      }
      return FormatId._rows.get(ext) ?? null;
    } catch (e) { ignored('起動画面のスクリプトが無い (試験など) ときは一覧なし', e); }
    return null;
  },
  // 【追加 0.3831】先頭の 1,024 バイトまでで決まり、sniff でそれより前の判定も頭の数バイトしか見ない形式 (detect は頭の 4 KB で済ませる)
  HEAD_KEYS: new Set(['pdf-old', 'pdf-1.7', 'pdf-2.0', 'xdw', 'jpeg', 'png', 'gif', 'tiff', 'jp2', 'webp', 'wav', 'bmp']),
  // 【追加 0.867】軽い判定 (light) の覚え。PDF/A の申告を見ていないので、開いたときの判定 (cache) とは分ける
  lightCache: new WeakMap<Blob, FormatResult | null>(),
  // light: 先頭と ZIP の目次だけを見る (PDF/A の申告は探さない)。フォルダの集計 (FormatSummary) が使う
  async detect(fd: FileRec, opts: { light?: boolean } = {}): Promise<FormatResult | null> {
    if (!fd || !fd.file) return null;
    const file = fileOf(fd);
    if (FormatId.cache.has(file)) return FormatId.cache.get(file) || null;
    if (opts.light && FormatId.lightCache.has(file)) return FormatId.lightCache.get(file) || null;
    const ext = fileExt(fd.name);
    let res: FormatResult | null = null;
    try {
      // 【変更 0.3831】先に頭の 4 KB だけを読み、先頭のバイトで決まる形式 (HEAD_KEYS) ならそれで済ませる。それ以外は今までどおり 64 KB を読み直す。
      //   0.3821 までは全部のファイルで 64 KB を読み、写真 3,000 枚の成果品を開くと形式の集計だけで 190 MB を読んだ (57 回目のレビュー、速さ)。
      //   HEAD_KEYS の形式は sniff の並びの初めの方で、前の判定もすべて頭の数バイトしか見ないので、64 KB で判定した結果と同じ
      let u8 = new Uint8Array(await file.slice(0, Math.min(FORMAT_HEAD_BYTES, FORMAT_SNIFF_BYTES)).arrayBuffer());
      let s = FormatId.sniff(u8, ext);
      if (!(s && FormatId.HEAD_KEYS.has(s.key)) && u8.length < Math.min(file.size, FORMAT_SNIFF_BYTES)) {
        u8 = new Uint8Array(await file.slice(0, FORMAT_SNIFF_BYTES).arrayBuffer());
        s = FormatId.sniff(u8, ext);
      }
      // 【変更 0.873】ZIP は、目次 (中央ディレクトリ) の項目の名前を読んで決め直す (common/zip の listEntriesOfBlob。書庫の全体は読まない)。
      // 0.872 までは末尾 64 KB のバイトを足して文字列を探した。目次を読めないときは、最初の項目だけで決めたまま
      if (s && ascii(u8, 0, 4) === 'PK\x03\x04' && !/^(od[tsp]|epub)$/.test(s.key)) {
        try {
          const names = (await ZipReader.listEntriesOfBlob(file)).map(e => e.name);
          s = FormatId.sniff(u8, ext, names) || s;
        } catch (e) { ignored('目次を読めない ZIP は、最初の項目の名前だけで決める', e); }
      }
      // 【追加 0.843】PDF は PDF/A の申告を見る (申告があれば、その区分にする。適合は調べない)
      if (s && /^pdf-/.test(s.key) && !opts.light) {
        const pf = await PdfFacts.inspect(file);
        const m = pf && /^PDF\/A-(\d)/.exec(pf.pdfa);
        if (pf && m) s = { key: 'pdf-a' + m[1], label: (s.label || 'PDF') + ' (' + pf.pdfa + ' を申告)' };
      }
      const base = s ? s.key.replace(/^pdf-.*/, 'pdf') : '';
      const kind = s ? KINDS[base] : null;
      const repExt = kind ? kind.ext : ext;
      // 【変更 0.873】入れ物 (ZIP・OLE) は、拡張子の行があればその行を引く (0.872 までは sfz・kmz・dwfx・odg が代表の zip の行、名前も「ZIP 書庫」になった。A2)
      const row = FormatId.row(kind && FormatId.row(ext) && (kind.cont || kind.exts.includes(ext)) ? ext : repExt) || FormatId.row(ext);
      const extRow = kind?.cont ? FormatId.row(ext) : null;
      const label = (extRow && extRow.name) || (s && s.label) || (kind ? kind.label : (row ? row.name : ''));
      // 拡張子との食い違い: 中身で決めた形式の拡張子の並びに、今の拡張子が無いとき。
      // 【変更 0.873】入れ物 (ZIP・OLE) は食い違いにしない。ほかの形式の土台にもなる印 (soft) は、拡張子が別の形式のものと分かっているときだけ
      // (同じ仲間の拡張子どうしは除く)。0.872 までは SFC・DGN V8・TIFF を土台にした RAW などに食い違いを出した (0.848 のレビュー A1・A2・A4)
      let mismatch = '';
      if (kind && !kind.cont && ext && !kind.exts.includes(ext)) {
        const other = Object.keys(KINDS).some(k => k !== base && !KINDS[k].cont && !(kind.fam && KINDS[k].fam === kind.fam) && KINDS[k].exts.includes(ext));
        if (!kind.soft || other) mismatch = '拡張子は ' + ext + ' ですが、中身は ' + label + ' です';
      }
      res = {
        key: s ? s.key : '', label, ext: repExt, spec: row ? row.spec : '',
        mismatch, byContent: !!s
      };
      if (!label) res = null;
    } catch (e) { ignored('読めないときは判定なし', e); res = null; }
    if (opts.light) FormatId.lightCache.set(file, res); else FormatId.cache.set(file, res);
    return res;
  }
};
