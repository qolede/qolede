// 【追加 0.842】形式の判定と規格 (改良案 V1)。【変更 0.912】形式の区分 (標準・候補など) との照合は無くした。
// 判定は中身 (先頭のバイトと ZIP の中の名前) で行う。拡張子は食い違いを知らせるのにだけ使う。
// 形式名・規格の文言は対応形式の一覧 (QD_FORMATS。正本は docs/format-catalog.md) から引く。
// ここに文言を持たないので、一覧を直せば表示も直る。
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.11946】
import { ignored } from '../../common/ignore';
import { FORMAT_HEAD_BYTES, FORMAT_SNIFF_BYTES } from '../../common/limits';
import { ZipReader } from '../../common/archive/zip';   // 【追加 0.873】
import { fileOf } from '../base/file-rec';
import { PdfFacts } from '../formats/pdf/pdf-facts';   // 【追加 0.843】
import { OfficeCore } from '../../office-core/index';   // 【追加 0.1136】フラット XML の見分け
import type { FileRec } from '../base/file-rec';
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)

export interface FormatResult {   // ファイルの形式を見分けた結果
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
  mobi: { label: 'Mobipocket・Kindle の本', ext: 'mobi', exts: ['mobi', 'prc', 'azw', 'azw3'] },   // 【追加 0.12391】
  ods: { label: 'OpenDocument スプレッドシート', ext: 'ods', exts: ['ods', 'ots'] },
  odp: { label: 'OpenDocument プレゼンテーション', ext: 'odp', exts: ['odp', 'otp'] },
  jp2: { label: 'JPEG 2000', ext: 'jp2', exts: ['jp2', 'j2k', 'j2c', 'jpx', 'jpf', 'jpc'] },
  png: { label: 'PNG', ext: 'png', exts: ['png', 'apng'] },
  jpeg: { label: 'JPEG', ext: 'jpg', exts: ['jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp'] },
  gif: { label: 'GIF', ext: 'gif', exts: ['gif'] },
  tiff: { label: 'TIFF', ext: 'tif', exts: ['tif', 'tiff'], soft: true },
  jbig: { label: 'JBIG', ext: 'jbg', exts: ['jbg', 'jbig', 'bie'] },   // 【追加 0.12361】
  jbig2: { label: 'JBIG2', ext: 'jb2', exts: ['jb2', 'jbig2'] },   // 【追加 0.12361】
  bmp: { label: 'BMP', ext: 'bmp', exts: ['bmp'] },
  emf: { label: 'EMF (拡張メタファイル)', ext: 'emf', exts: ['emf', 'emz'] },   // 【追加 0.12401】
  wmf: { label: 'WMF (Windows メタファイル)', ext: 'wmf', exts: ['wmf', 'wmz'] },   // 【追加 0.12401】
  webp: { label: 'WebP', ext: 'webp', exts: ['webp'] },
  mp3: { label: 'MP3', ext: 'mp3', exts: ['mp3'] },
  wav: { label: 'WAVE', ext: 'wav', exts: ['wav', 'wave'] },
  mp4: { label: 'MPEG-4 (MP4)', ext: 'mp4', exts: ['mp4', 'm4v', 'm4a', 'mov', '3gp'], soft: true },
  mpeg2: { label: 'MPEG-2', ext: 'mpg', exts: ['mpg', 'mpeg', 'vob', 'm2v', 'mts', 'm2ts', 'ts'] },
  'ole-office': { label: 'Office 97-2003 (OLE 複合ファイル)', ext: 'doc', exts: ['doc', 'dot', 'xls', 'xlt', 'ppt', 'pps', 'pot', 'msg', 'vsd', 'vss', 'vst', 'mpp', 'mpt'], cont: true },   // 【変更 0.3502】Visio 2003〜2010 も
  ole: { label: 'OLE 複合ファイル', ext: '', exts: [], cont: true },   // 【追加 0.873】DGN V8 など、Office の旧形式でない OLE
  jtd: { label: '一太郎文書', ext: 'jtd', exts: ['jtd', 'jtt', 'jtdc', 'jttc', 'jfw', 'jvw'] },   // 【変更 0.11921】一太郎 7
  jhd: { label: '花子の図面', ext: 'jhd', exts: ['jhd', 'jhdc', 'jhtc'] },   // 【追加 0.11981】
  'hanako-old': { label: '花子の図面 (古い形)', ext: 'jbh', exts: ['jbh', 'jah', 'jsh', 'drh', 'dra'] },
  jsd: { label: '三四郎のブック', ext: 'jsd', exts: ['jsd', 'jst'] },   // 【追加 0.11991】
  jac: { label: '三四郎のワークシート (古い形)', ext: 'jac', exts: ['jac'] },   // 【追加 0.11992】
  'taro-old': { label: '一太郎文書 (Ver.2〜6)', ext: 'jbw', exts: ['jsw', 'jaw', 'jtw', 'jbw', 'juw', 'jxw', 'jtd', 'jtt'] },   // 【追加 0.11921】古い形のまま名前だけ .jtd のものもある
  lotus: { label: 'Lotus 1-2-3 ワークシート', ext: 'wk4', exts: ['wk1', 'wks', 'wj2', 'wk3', 'wj3', 'wk4', 'wt4', 'wj4', '123'] },   // 【追加 0.11921】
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
  shp: { label: 'ESRI Shapefile (図形)', ext: 'shp', exts: ['shp', 'shx'] },   // 【追加 0.947】ファイルコード 9994 (.shx も同じヘッダー)
  xdw: { label: 'DocuWorks 文書', ext: 'xdw', exts: ['xdw', 'xbd'] },   // 【追加 0.2662】先頭が 0x60 の要素で、中に世代の欄 0x82
  djvu: { label: 'DjVu 文書', ext: 'djvu', exts: ['djvu', 'djv'] },   // 【追加 0.12341】先頭が「AT&TFORM」
  dcz: { label: 'DynaCAD 図面', ext: 'dcz', exts: ['dcz', 'bcz', 'pzd'] },   // 【追加 0.1342】先頭が「DynaCAD」と版の数字 (.bcz も同じ形)
  zip: { label: 'ZIP 書庫', ext: 'zip', exts: ['zip', 'sfz', 'p2z', 'kmz', 'dwfx', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'ott', 'ots', 'vsdx'], cont: true }
};

const EXT_BITS: [string, number][] = [['docx', 1], ['xlsx', 2], ['pptx', 4], ['vsdx', 8], ['ole-office', 16]];   // 部品に渡す「拡張子がその形式の表にあるか」の印
const isZip = (u8: Uint8Array) => u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 3 && u8[3] === 4;   // ZIP の始まりの印 (PK 03 04) か

export const FormatId = {
  cache: new WeakMap<Blob, FormatResult | null>(),
  // 中身から判定キーと、詳しい名前 (PDF の版など) を決める。決められなければ null。
  // 【変更 0.873】names: ZIP の目次 (中央ディレクトリ) の項目の名前 (detect が読んで渡す。無ければ最初の項目だけで決める)
  // 【変更 0.11946】見分けは rust/kernels の sniff.rs (0.11945 までの TypeScript は tests/unit/ref/small-11946/format-id.ts)。
  //   .xml の Office のフラット XML だけは、その番が来たら ('?') ここで OfficeCore に聞き、違えば続きを部品に聞く
  sniff(u8: Uint8Array, ext: string, names?: string[] | null): { key: string; label?: string } | null {
    const exts = EXT_BITS.reduce((b, [k, v]) => KINDS[k].exts.includes(ext) ? b | v : b, 0);
    const ask = (stage: number) => withKernels((k, put) => {   // 部品に見分けを頼む (stage 0 = 初め、1 = .xml が Office のものでなかった後の続き)
      const t = new TextEncoder(), d = put(u8), e = put(t.encode(ext)), n = names?.length ? put(t.encode(names.join('\0'))) : null;
      k.sniff_format(d.ptr, d.len, e.ptr, e.len, n ? n.ptr : 0, n ? n.len : -1, exts, stage);
      return new TextDecoder().decode(takeResult(k));
    });
    let r = ask(0);
    if (r === '?') {
      const fk = OfficeCore.officeXmlKindOf(u8);   // 【変更 0.1137】XML スプレッドシート 2003 も
      if (fk) return { key: fk === 'xmlss' || fk === 'wordml' || fk === 'mspdi' ? fk : 'flat-' + fk };   // 【変更 0.3504】mspdi   // 【変更 0.1138】wordml
      r = ask(1);
    }
    if (!r) return null;
    const at = r.indexOf('\n');   // 名前の中にも改行がありうる (壊れた MP4 の銘柄) ので、最初の改行だけで分ける
    return at < 0 ? { key: r } : { key: r.slice(0, at), label: r.slice(at + 1) };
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
  HEAD_KEYS: new Set(['pdf-old', 'pdf-1.7', 'pdf-2.0', 'xdw', 'djvu', 'jpeg', 'png', 'gif', 'jbig', 'jbig2', 'tiff', 'jp2', 'webp', 'wav', 'bmp', 'emf', 'wmf']),   // 【変更 0.12401】emf・wmf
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
      if (s && isZip(u8) && !/^(od[tsp]|epub)$/.test(s.key)) {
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
