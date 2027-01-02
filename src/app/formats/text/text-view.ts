import { isGoneError } from '../../../common/errors';   // 【追加 0.901】
import { showUnsupported } from '../../shell/unsupported';   // 【追加 0.902】
import { devLog, ignored } from '../../../common/ignore';   // 【追加 0.562】
import { CSV_CELLS, GEOJSON_SNIFF_BYTES, HTML_PAGE_CHARS, KMZ_IMAGE_BYTES, MARKDOWN_AUTO_CHARS, MARKDOWN_AUTO_LINES, MARKDOWN_BYTES, MSG_FILE_BYTES, TEXT_CHUNK_CHARS, TEXT_FILE_BYTES } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { mbText } from '../../../common/size-text';   // 【追加 0.2871】
import { OfficeCore } from '../../../office-core/index';   // 【追加 0.299】0.298 までは window から名前で使っていた
import { escapeHtml, pageEl, safeSanitizeMarkdown, showToast } from '../../base/prelude';
import { AppState } from '../../base/app-state';   // 【追加 0.861】
import { fileOf } from '../../base/file-rec';
import type { FileRec } from '../../base/file-rec';
import { MailView } from './mail-view';   // 【追加 0.2951】
import { MdRender } from './md-render';   // 【変更 0.443】0.442 までは 03-thumbnails から
import { isPreviewStale } from '../pdf/pdf-view';
import { goToId, updateNavState } from '../../shell/history-nav';   // 【変更 0.978】goToId (Markdown の相対リンク)
import { DataTree } from '../data/data-tree';
import { GeoMap, kmzEntryOf } from '../geo/geo-map';
import type { OverlayRes } from '../geo/geo-map';
import { LandXmlDraw } from '../landxml/landxml-draw';
import { BoringDraw } from '../geotech/boring-draw';   // 【追加 0.536】
import { IfcView } from '../ifc/ifc-view';   // 【追加 0.543】
import { StepView } from '../step/step-view';   // 【追加 0.756】
import { isBinaryMesh, MESH_EXTS, STEP_EXTS, STEP_FORMAT_NAME, type StepFormat } from '../step/step-read';
import { meshExtras, meshTextureFile } from '../step/mesh-side';   // 【追加 0.1168】OBJ の .mtl・glTF の .bin。【追加 0.2062】貼る画像
import { type SoilKind, SoilTable } from '../geotech/soil-table';   // 【追加 0.543】
import { PointRead } from '../points/point-read';   // 【追加 0.503】
import { PointView } from '../points/point-view';
import { GsView } from '../points/gs-view';   // 【追加 0.11203】
import { OfficeView } from '../office/office-view';
import { ZipReader } from '../../../common/archive/zip';   // 【追加 0.575】KMZ
import { detectTextEncoding, trimUtf8Tail } from '../../../common/text/encoding';   // 【追加 0.850】【変更 0.1891】xmlHeadEncoding だけ。【変更 0.2501】推し量りの本体 detectTextEncoding (P1)
import { ReadLog } from '../../base/read-log';   // 【追加 0.861】
import { ShpView } from '../geo/shapefile-view';   // 【追加 0.947】.dbf を表で
import { GridRead } from '../geo/grid-read';   // 【追加 0.958】グリッドデータ
import type { GridKind } from '../geo/grid-read';
import { GridView } from '../geo/grid-view';
import { msgToEml } from '../../../common/msg';   // 【追加 0.12101】
import { fileExt } from '../../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
import { latexPage, MATHML_EXTS, mathmlPage, TEX_EXTS } from '../tex/tex-page';   // 【追加 0.12371】
import { EpubView } from '../ebook/epub-view';   // 【追加 0.12391】青空文庫のテキストを本の形に
import { HTML_EXTS, HtmlPage } from './html-page';   // 【追加 0.3391】HTML をページの形で
// 【変更 0.409】0.408 までは 06-preview にあった。中身は変えていない
// =================================================================================================
// 【追加 0.179】テキストファイルの表示 (TextView)
//
// ・txt・csv・log などを、文字のまま (等幅の書体で) 表示する。
// ・文字コードは自動で判定する (BOM → UTF-16 の NUL の並び → JIS の ESC → UTF-8 として
//   正しいか → EUC-JP と Shift_JIS は、復号してひらがな・漢字が多く出る方)。
//   判定を誤ったときのために、右下の欄で手動でも選べる。
//   【変更 0.2501】判定は common/text-encoding の detectTextEncoding (本文で探す・情報の欄などと同じ)。
// ・折り返しの有無と文字の大きさ (+ − 0・ツールバー) を変えられる。この 2 つは覚えておく。
// ・CSV / TSV は、表 (Excel と同じ描き方) と文字のどちらでも見られる。
// ・拡張子からは種類が分からないファイルも、中身が文字なら文字として表示する。
// ・とても大きなファイルは先頭の 256 MB (TEXT_FILE_BYTES) だけを表示する (【変更 0.2871】0.2870 までは 50 MB)。
// =================================================================================================
/*
 * 【追加 0.769】行の数。CRLF を 1 つ、CR だけ・LF だけもそれぞれ 1 つの改行と数える。最後の改行の後ろは数えない。
 * 0.766 までは LF だけを数え、CR だけで改行した文字 (古い Mac の形式) を 1 行と出した (0.701 のレビューの CR 改行行数)
 */
// 【変更 0.2161】LF と、LF の続かない CR を indexOf で数える (1 文字ずつ見るより速い。47 MB の IFC で 0.1 秒かかっていた。45 回目のレビュー)。数は同じ
export function countLines(text: string): number {
  if (!text.length) return 0;
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++;
  for (let i = text.indexOf('\r'); i >= 0; i = text.indexOf('\r', i + 1)) if (text.charCodeAt(i + 1) !== 10) n++;
  const last = text.charCodeAt(text.length - 1);
  if (last === 10 || last === 13) n--;
  return n;
}
// =================================================================================================
// 【追加 0.851】中身を見て決める見分けの表 (リファクタリング提案 N7)。0.850 までは TextView.show の中に 1 つずつ並んでいた。
// 上から順に見る。見分けの順・見る拡張子・先頭の何バイトを見るか・前の結果で見ないものを、ここで一度に見られる。
//   exts   見る拡張子。'tree' は木の形で見る形式 (DataTree.formatOf が返すもの。JSON・YAML・XML など)
//   head   先頭の何バイトを UTF-8 の文字にして渡すか (同じ長さは 1 度だけ文字にする)
//   skip   前の見分けの結果が当たっていれば見ない
// 拡張子だけで決まるもの (IFC・STEP) は表に入れない (TextView.show の中)。
// =================================================================================================
export type TextSniffed = { isGeo: boolean; isLx: boolean; isBed: boolean; soilKind: SoilKind | null; isPts: boolean; gridKind: GridKind | null };   // 頭の文字から見分けた結果
type TextSniff = {   // 見分け方 1 つ (対象の拡張子・読む長さ・判定)
  key: keyof TextSniffed;
  exts: readonly string[] | 'tree';
  head: (ext: string) => number;
  skip?: (s: TextSniffed) => boolean;
  test: (text: string, ext: string) => boolean | SoilKind | GridKind | null;
};
export const TEXT_SNIFFS: readonly TextSniff[] = [
  // 【追加 0.476】地図にできるか。【変更 0.575】.xml は GML なら (根の要素の属性が長いことがあるので頭の 64 KB)。
  // 【変更 0.691】.json は 4 MB までを渡し、JSON として読めれば一番外の type で見分ける (0.680 のレビューの GeoJSON 形式判定)
  { key: 'isGeo', exts: 'tree', head: ext => ext === 'xml' ? 65536 : ext === 'json' ? GEOJSON_SNIFF_BYTES : 4096, test: (t, ext) => GeoMap.isGeo(ext, t) },
  // 【追加 0.480】LandXML は「図」も (根の要素が LandXML のとき)
  { key: 'isLx', exts: ['xml'], head: () => 8192, test: t => LandXmlDraw.isLandXml(t) },
  // 【追加 0.536】ボーリング交換用データは柱状図を「図」で (DOCTYPE の BEDnnnn.DTD か、ボーリング情報の根で見分ける)
  { key: 'isBed', exts: ['xml'], head: () => 8192, skip: s => s.isLx, test: t => BoringDraw.isBed(t) },
  // 【追加 0.543】土質試験の XML は「表」で (DOCTYPE で見分ける)
  { key: 'soilKind', exts: ['xml'], head: () => 8192, skip: s => s.isLx || s.isBed, test: t => SoilTable.kindOf(t) },
  // 【追加 0.503】点の並びなら「点群」も
  { key: 'isPts', exts: ['csv', 'tsv', 'tab', 'txt'], head: () => 16384, test: t => PointRead.looksLikePoints(t) },
  // 【追加 0.11203】展開した SOG (3D Gaussian Splatting) の meta.json は、同じフォルダの WebP と合わせて「点群」の画面 (ガウスの画面) で開く
  { key: 'isPts', exts: ['json'], head: () => 1 << 20, test: t => { try { const o: unknown = JSON.parse(t); return GsView.isSogMeta(o) || GsView.isLodMeta(o); } catch { return /"lodLevels"\s*:\s*\d+/.test(t) && /"filenames"\s*:\s*\[/.test(t); } } },   // 【追加 0.11371】lod-meta.json は 1 MB を超えるので頭だけで見分ける。【修正 0.13931】1 MB 以下の lod-meta.json が JSON の表示になっていた (JSON として読めた時も段階つきかを見る)
  // 【追加 0.958】グリッドデータ (JPGIS の格子・ESRI ASCII グリッド・格子に並んだ X Y Z) は「段彩・3D」で
  { key: 'gridKind', exts: ['xml', 'gml', 'asc', 'csv', 'tsv', 'tab', 'txt', 'dat'], head: ext => ext === 'xml' || ext === 'gml' ? 65536 : 16384, skip: s => s.isLx || s.isBed || !!s.soilKind, test: (t, ext) => GridRead.sniff(ext, t) },
];
/* 表 (TEXT_SNIFFS) の順に中身を見る。treeFmt は DataTree.formatOf(ext) */
export function sniffText(ext: string, u8: Uint8Array, treeFmt: unknown): TextSniffed {
  const s: TextSniffed = { isGeo: false, isLx: false, isBed: false, soilKind: null, isPts: false, gridKind: null };
  const heads = new Map<number, string>();
  const headOf = (n: number) => {   // 先頭 n バイトを文字にしたもの (覚えておく)
    let t = heads.get(n);
    if (t === undefined) { t = new TextDecoder('utf-8').decode(u8.subarray(0, n)); heads.set(n, t); }
    return t;
  };
  for (const d of TEXT_SNIFFS) {
    if (d.exts === 'tree' ? !treeFmt : !d.exts.includes(ext)) continue;
    if (d.skip && d.skip(s)) continue;
    const r = d.test(headOf(d.head(ext)), ext);
    Object.assign(s, { [d.key]: d.key === 'soilKind' || d.key === 'gridKind' ? (r || null) : !!r });
  }
  return s;
}

// 【追加 0.2871】先頭だけを表示しているときの知らせ (0.2870 までは「50 MB」と文に書いていた)
const CUT_NOTE = '大きなファイルのため、先頭の ' + mbText(TEXT_FILE_BYTES) + ' だけを表示しています';
// 【追加 0.902】0 バイトのファイルの案内 (U9)
export const EMPTY_FILE_TEXT = '空のファイルです (0 バイト)。';
const TextView_ = {
  KEY: 'edeliv-viewer-text-view',
  LIMIT: TEXT_FILE_BYTES,
  ENCODINGS: [['utf-8', 'UTF-8'], ['shift_jis', 'Shift_JIS'], ['euc-jp', 'EUC-JP'], ['iso-2022-jp', 'JIS (ISO-2022-JP)'],
    ['utf-16le', 'UTF-16LE'], ['utf-16be', 'UTF-16BE']] as [string, string][],
  wrap: true,
  size: 15,
  csvMode: 'table',
  mdMode: 'md',          // 【追加 0.183】Markdown は整形 (md) か文字 (text) か
  mailMode: 'mail',      // 【追加 0.2951】メール・Web ページは整形 (mail) か文字 (text) か (保存しない)
  isMd: false,
  isMail: false,         // 【追加 0.2951】メール (.eml)・保存した Web ページ (.mht・.mhtml) は「整形」(MailView) が既定
  htmlMode: 'md',        // 【追加 0.3391】HTML はページ (md) か文字 (text) か
  isHtml: false,
  pageKind: 'html' as 'html' | 'tex' | 'mathml',   // 【追加 0.12371】「ページ」にするもの (isHtml のとき)。LaTeX の文書・MathML も HTML に直して同じ所で見る
  isBook: false,   // 【追加 0.12391】本の形でも見られる文字のファイル (青空文庫) を、文字のまま見ているか
  treeMode: 'tree',      // 【追加 0.390】JSON・YAML・XML は木 (tree) か文字 (text) か
  treeFmt: null as ReturnType<typeof DataTree.formatOf>,
  isLx: false,           // 【追加 0.480】LandXML は「図」も (平面・縦断・横断)
  isBed: false,          // 【追加 0.536】ボーリング交換用データ (BEDnnnn.XML) は「図」で柱状図
  isIfc: false,          // 【追加 0.543】.ifc は「3D・階層」(形状と空間の木と属性) が既定
  step: null as StepFormat | null,   // 【追加 0.756】STEP・IGES・BREP は「3D・部品」が既定
  soilKind: null as SoilKind | null,   // 【追加 0.543】土質試験結果一覧表データ・データシート交換用データは「表」も
  binMesh: false,        // 【追加 0.1168】中身が 2 進の 3D メッシュ (GLB・FBX・3DS・2 進の STL)。「文字」を出さない
  rec: null as FileRec | null,   // 【追加 0.1168】開いているファイル (3D メッシュの関係ファイルを同じフォルダから探す)
  isPts: false,          // 【追加 0.503】csv・txt などが点の並び (x y z) なら「点群」も
  gridKind: null as GridKind | null,   // 【追加 0.958】グリッドデータなら「段彩・3D」(既定)
  isGeo: false,          // 【追加 0.476】GeoJSON・KML・GML は「地図」も (オンラインのときだけ)
  ext: '',
  kmzKml: null as string | null,   // 【追加 0.1116】KMZ を見ているとき、中の KML の名前 (地図の画像の場所を決める)
  loadNote: '',          // 【追加 0.575】読み込みのときに分かった知らせ (読めなかった KMZ)
  MD_LIMIT: MARKDOWN_BYTES,
  mdForce: false,        // 【追加 0.4921】大きな Markdown (MARKDOWN_AUTO_CHARS・MARKDOWN_AUTO_LINES を超える) で「整形」を押した
  shownMode: '',         // 【追加 0.4921】実際に出している形 (選んだ形 mode と違うことがある)
  active: false,
  file: null as File | null,
  bytes: null as Uint8Array | null,
  enc: 'auto',
  detected: 'utf-8',
  lines: 0,
  longSplit: false,      // 【追加 0.2871】改行の無い長い行を塊に分けて出したか (fill)
  cut: false,
  isCsv: false,
  mode: 'text',
  tableRows: 0,
  tableCut: false,
  guessed: false,
  seq: 0,
  token: 0,
  // 文字の表示の要素と道具 (文字コード・折り返し・字の大きさ・整形) をつなぐ
  init() {
    TextView.el = pageEl('view-text');
    TextView.bar = pageEl('text-tools');
    TextView.note = pageEl('text-note');
    TextView.encSel = document.getElementById('text-enc') as HTMLSelectElement;
    TextView.wrapChk = document.getElementById('text-wrap') as HTMLInputElement;
    TextView.modeBox = pageEl('text-mode');
    TextView.mdEl = pageEl('view-md');
    try {
      const v = JSON.parse(localStorage.getItem(TextView.KEY) || '{}');
      if (typeof v.wrap === 'boolean') TextView.wrap = v.wrap;
      if (typeof v.size === 'number' && v.size >= 8 && v.size <= 48) TextView.size = v.size;
      if (v.csvMode === 'text' || v.csvMode === 'table') TextView.csvMode = v.csvMode;
      if (v.mdMode === 'text' || v.mdMode === 'md') TextView.mdMode = v.mdMode;
      if (v.htmlMode === 'text' || v.htmlMode === 'md') TextView.htmlMode = v.htmlMode;
      if (v.treeMode === 'text' || v.treeMode === 'tree' || v.treeMode === 'map' || v.treeMode === 'draw') TextView.treeMode = v.treeMode;
    } catch (e) { ignored('保存した設定を読めなければ既定のまま', e); }
    TextView.wrapChk.checked = TextView.wrap;
    TextView.wrapChk.addEventListener('change', () => { TextView.wrap = TextView.wrapChk.checked; TextView.save(); TextView.applyStyle(); });
    TextView.encSel.addEventListener('change', () => {
      TextView.enc = TextView.encSel.value;
      TextView.render();
    });
    pageEl('text-mode-table').addEventListener('click', () => TextView.isBook ? EpubView.setAsText(false) : TextView.setMode(TextView.isMd || TextView.isHtml ? 'md' : TextView.isMail ? 'mail' : (TextView.treeFmt ? 'tree' : 'table')));
    pageEl('text-mode-text').addEventListener('click', () => TextView.setMode('text'));
    pageEl('text-mode-map').addEventListener('click', () => TextView.setMode('map'));   // 【追加 0.476】
    pageEl('text-mode-draw').addEventListener('click', () => TextView.setMode('draw'));   // 【追加 0.480】
    pageEl('text-mode-points').addEventListener('click', () => TextView.setMode('points'));   // 【追加 0.503】
    TextView.applyStyle();
  },
  save() {   // 表示の設定を保存する
    try { localStorage.setItem(TextView.KEY, JSON.stringify({ wrap: TextView.wrap, size: TextView.size, csvMode: TextView.csvMode, mdMode: TextView.mdMode, htmlMode: TextView.htmlMode, treeMode: TextView.treeMode })); } catch (e) { ignored('保存できない環境でも今のセッションは使える', e); }
  },
  applyStyle() {   // 文字の大きさ・折り返しを画面に当てる
    const el = TextView.el;
    el.style.fontSize = TextView.size + 'px';
    el.classList.toggle('tv-nowrap', !TextView.wrap);
    if (TextView.mdEl) TextView.mdEl.style.fontSize = TextView.size + 'px';
  },
  // 今の文字の表示を片付ける
  dispose() {
    ++TextView.seq;
    TextView.active = false;
    TextView.file = null;
    TextView.rec = null;
    TextView.binMesh = false;
    TextView.bytes = null;
    TextView.guessed = false;
    if (TextView.bar) TextView.bar.hidden = true;
    if (TextView.el) TextView.el.textContent = '';
    if (TextView.mdEl) { TextView.mdEl.textContent = ''; TextView.mdEl.classList.remove('md-map'); }
    MailView.dispose();   // 【追加 0.2951】
    HtmlPage.dispose();     // 【追加 0.3391】
    DataTree.dispose();     // 【追加 0.390】
    GeoMap.dispose();       // 【追加 0.476】
    LandXmlDraw.dispose();  // 【追加 0.480】
    BoringDraw.dispose();   // 【追加 0.536】
    IfcView.dispose();      // 【追加 0.543】
    StepView.dispose();     // 【追加 0.756】
    SoilTable.dispose();    // 【追加 0.543】
    PointView.dispose();    // 【追加 0.503】
    GridView.dispose();     // 【追加 0.958】
  },
  // 文字コードを判定する (先頭 4 MB で見る)
  // 【変更 0.2501】中身は common/text-encoding の detectTextEncoding (本文で探す・成果品の比べ・情報の欄と同じ答えにした。P1)。
  // 0.2500 までの判定 (XML の先頭 → 0 のバイトの偏り → JIS → UTF-8 → Shift_JIS と EUC-JP) に、先頭 4 MB が ASCII だけのときに後ろを
  // 見ること (E4)・少し壊れた UTF-8 (E6)・日本語だけの BOM 無し UTF-16 (P4)・JIS の ESC ( I など (P5) を足した
  detect(u8: Uint8Array) {
    TextView.detectWhy = '';
    const g = detectTextEncoding(u8);
    TextView.detectWhy = g.why;
    return g.enc;
  },
  /* 【追加 0.2501】最後の detect がそう見た理由 */
  detectWhy: '',
  // 中身が文字かどうか (拡張子の分からないファイル用。先頭 64 KB で見る)
  looksText(u8: Uint8Array) {
    if (!u8.length) return false;
    if ((u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF)) return true;
    // 【変更 0.2501】先に文字コードを見る。BOM の無い UTF-16 (0 のバイトを含む・日本語だけで制御の字に見えるバイトを含む) は、
    // UTF-16 として読んだ字で確かめる。0.2500 までは 0 のバイトが 1 つでもあれば文字でないとした (48 回目のレビューの見送り、P4)
    const enc = TextView.detect(u8);
    let t = u8;
    const k = t.lastIndexOf(0x0A);
    if (k > 0 && t.length >= 65536) t = t.subarray(0, k + 1);
    if (enc === 'utf-16le' || enc === 'utf-16be') {
      let tx: string;
      try { tx = new TextDecoder(enc, { fatal: true }).decode(t.subarray(0, t.length & ~1)); } catch { return false; }
      let ctl = 0;
      for (let i = 0; i < tx.length; i++) { const c = tx.charCodeAt(i); if (c < 0x20 && c !== 0x09 && c !== 0x0A && c !== 0x0D && c !== 0x0C) ctl++; }
      return tx.length > 0 && ctl <= tx.length * 0.005;
    }
    let ctl = 0;
    for (let i = 0; i < u8.length; i++) {
      const b = u8[i];
      if (b === 0) return false;
      if (b < 0x20 && b !== 0x09 && b !== 0x0A && b !== 0x0D && b !== 0x0C && b !== 0x1A && b !== 0x1B) ctl++;
    }
    if (ctl > u8.length * 0.005) return false;
    if (enc === 'utf-8' && t.length >= 65536) t = trimUtf8Tail(t);   // 【追加 0.439】改行の無いとき
    // 【変更 0.2501】少し壊れた UTF-8 (detect が許したもの) も文字とする (E6)。ほかは今までどおり、その文字コードで全部読めること
    if (enc === 'utf-8' && TextView.detectWhy.includes('読めない所')) return true;
    try { new TextDecoder(enc, { fatal: true }).decode(t); return true; } catch { return false; }
  },
  async tryGuess(fileData: FileRec, token: number) {   // 中身を見てテキストらしければ表示する
    const f = fileData.file;
    if (!f || !f.size) return false;
    const head = new Uint8Array(await f.slice(0, 65536).arrayBuffer());
    if (isPreviewStale(token) || !TextView.looksText(head)) return false;
    await TextView.load(fileData, token, { guessed: true });
    return true;
  },
  // 文字のファイルを開く (空・大きすぎ・2 進のものを見分け、文字コードを当てて出す)
  async load(fileData: FileRec, token: number, opts?: { guessed?: boolean; step?: StepFormat; book?: boolean }) {
    TextView.dispose();
    const seq = TextView.seq;
    const f = fileOf(fileData);
    const ext0 = fileExt(fileData.name);
    // 【追加 0.902】0 バイトのファイルは、枠の中に「空のファイルです」と出す。0.901 までは白い枠だけで、対応していない形式の
    // 案内と揃っていなかった (0.877 のレビューの U9)
    if (f.size === 0) { showUnsupported(EMPTY_FILE_TEXT); return; }
    TextView.cut = ext0 !== 'kmz' && f.size > TextView.LIMIT;
    TextView.loadNote = '';
    // 【追加 0.575】KMZ は中の KML (doc.kml、無ければ最初の .kml) を、KML と同じに見せる
    // 【変更 0.604】KMZ の知らせは、古い読み込みでないことを確かめてから入れる。kmzBytes が共有の loadNote を書いていたので、
    // 前の KMZ の失敗が次の正しい KMZ を「読めない」扱いにした (コードレビュー_0602 の R5)
    // 【追加 0.947】dBASE の表 (.dbf。Shapefile の属性) は CSV に直して表で見せる (formats/geo/shapefile-view)
    if (ext0 === 'dbf') TextView.cut = false;
    // 【追加 0.12101】Outlook のメール (.msg) は複合文書なので、全部を読んで .eml に組み直す (common/msg)
    const isMsg = ext0 === 'msg' || ext0 === 'oft';
    if (isMsg) TextView.cut = false;
    // 【追加 0.1168】2 進の 3D メッシュは、文字として見ても読めないので頭だけ読む (形は StepView がファイル全体から読む)
    const meshFmt = Object.hasOwn(MESH_EXTS, ext0) ? MESH_EXTS[ext0] : null;
    const meshHead = meshFmt ? new Uint8Array(await f.slice(0, 1024).arrayBuffer()) : null;
    const binMesh = !!meshFmt && !!meshHead && isBinaryMesh(meshFmt, meshHead);
    if (isPreviewStale(token) || seq !== TextView.seq) return;
    if (binMesh) TextView.cut = false;
    const got = ext0 === 'kmz' ? await TextView.kmzBytes(f) : ext0 === 'dbf' ? await ShpView.dbfAsCsv(fileData, f) : isMsg ? await TextView.msgBytes(f) : binMesh && meshHead ? { bytes: meshHead, note: '' } : { bytes: new Uint8Array(await (TextView.cut ? f.slice(0, TextView.LIMIT) : f).arrayBuffer()), note: '' };
    if (isPreviewStale(token) || seq !== TextView.seq) return;
    const u8 = got.bytes;
    TextView.loadNote = got.note;
    TextView.kmzKml = 'kml' in got && typeof got.kml === 'string' ? got.kml : null;   // 【追加 0.1116】
    TextView.active = true;
    TextView.file = f;
    TextView.rec = fileData;
    TextView.binMesh = binMesh;
    TextView.bytes = u8;
    TextView.token = token;
    TextView.guessed = !!opts?.guessed;
    TextView.isBook = !!opts?.book;   // 【追加 0.12391】
    TextView.detected = TextView.detect(u8);
    TextView.enc = 'auto';
    const ext = ext0 === 'kmz' ? (TextView.loadNote ? 'txt' : 'kml') : ext0 === 'dbf' ? (got.note.startsWith('dBASE') ? 'csv' : 'txt') : isMsg ? ('mail' in got ? 'eml' : 'txt') : ext0;   // 読めなかった KMZ は理由の文字を出す
    TextView.isCsv = ['csv', 'tsv', 'tab'].includes(ext);
    TextView.delimiter = ext === 'csv' ? ',' : (ext === 'tsv' || ext === 'tab' ? '\t' : null);
    TextView.isMd = ['md', 'markdown'].includes(ext);   // 【追加 0.183】
    TextView.mdForce = false;
    TextView.isMail = ['eml', 'mht', 'mhtml'].includes(ext);   // 【追加 0.2951】
    TextView.pageKind = TEX_EXTS.includes(ext) ? 'tex' : MATHML_EXTS.includes(ext) ? 'mathml' : 'html';   // 【追加 0.12371】
    TextView.isHtml = HTML_EXTS.includes(ext) || TextView.pageKind !== 'html';          // 【追加 0.3391】
    TextView.treeFmt = DataTree.formatOf(ext);          // 【追加 0.390】JSON・YAML・XML は木の形で見る
    TextView.ext = ext;
    // 【変更 0.851】中身を見る見分けは表 (TEXT_SNIFFS) の順に一度に行う (N7)。地図・LandXML・柱状図・土質試験・点群
    const sniffed = sniffText(ext, u8, TextView.treeFmt);
    TextView.isGeo = sniffed.isGeo;
    TextView.isIfc = ext === 'ifc';   // 【追加 0.543】
    TextView.step = opts?.step || (Object.hasOwn(STEP_EXTS, ext) ? STEP_EXTS[ext] : null);   // 【修正 0.948】拡張子は表そのものの名前だけ (x.constructor を STEP にしない)
      // 【追加 0.756】.p21 でも中身が 3D の STEP なら (shell/preview-strategies の cad から)
    TextView.mode = TextView.isIfc || TextView.step ? 'draw' : (TextView.isCsv ? TextView.csvMode : (TextView.isMd ? TextView.mdMode : TextView.isHtml ? TextView.htmlMode : (TextView.isMail ? TextView.mailMode : (TextView.treeFmt ? TextView.treeMode : 'text'))));
    if (TextView.mode === 'map' && !TextView.isGeo) TextView.mode = 'tree';
    TextView.isLx = sniffed.isLx;
    TextView.isBed = sniffed.isBed;
    TextView.soilKind = sniffed.soilKind;
    TextView.gridKind = sniffed.gridKind;
    // 【追加 0.958】グリッドデータは段彩の図から (値の並びの木・文字は大きく、見ても分かりにくい)
    // 【変更 0.964】X Y Z の文字で、頭の点が片方の向きにしか並んでいないもの (時刻と値の CSV など) は、いつもの表・文字から始める
    // (「段彩・3D」のボタンは出す)。0.963 は段彩から始め、格子にならないと誤りの表示になった (0.963 のレビュー G-11)
    if (TextView.gridKind && (TextView.gridKind !== 'xyz' || GridRead.xyzTwoAxes(new TextDecoder('utf-8').decode(u8.subarray(0, 16384))))) TextView.mode = 'draw';
    if (TextView.mode === 'draw' && !TextView.gridKind && !TextView.isLx && !TextView.isBed && !TextView.soilKind && !TextView.isIfc && !TextView.step) TextView.mode = 'tree';
    // 保存した表示が点群でも、点の並びでなければ戻す
    TextView.isPts = sniffed.isPts || ext === 'obj';   // 【変更 0.1168】OBJ は「3D・部品」が既定で、頂点だけのものは「点群」で見る
    if (ext === 'json' && sniffed.isPts) TextView.mode = 'points';   // 【追加 0.11203】展開した SOG の meta.json はガウスの画面から
    if (TextView.mode === 'points' && !TextView.isPts) TextView.mode = TextView.isCsv ? 'table' : 'text';
    pageEl('text-mode-points').hidden = !TextView.isPts;
    const drawBtn = pageEl('text-mode-draw');
    drawBtn.hidden = !TextView.gridKind && !TextView.isLx && !TextView.isBed && !TextView.soilKind && !TextView.isIfc && !TextView.step;
    drawBtn.textContent = TextView.gridKind ? '段彩・3D' : TextView.step ? '3D・部品' : TextView.isIfc ? '3D・階層' : (TextView.soilKind ? '表' : (TextView.isBed ? '柱状図' : '図'));
    drawBtn.title = TextView.gridKind ? 'グリッドデータを高さの段彩の図・3D で見る' : TextView.step ? STEP_FORMAT_NAME[TextView.step] + ' の形状と部品の組み立てを見る' : TextView.isIfc ? 'IFC の形状と階層・属性を見る' : (TextView.soilKind === 'list' ? '土質試験結果一覧表を表で見る' : (TextView.soilKind ? 'データシートを表で見る' : (TextView.isBed ? 'ボーリング交換用データを柱状図で見る' : 'LandXML を平面・縦断・横断の図で見る')));
    const mapBtn = pageEl('text-mode-map');
    mapBtn.hidden = !TextView.isGeo;
    mapBtn.title = (TextView.isGeo ? (ext === 'xml' ? 'GML' : DataTree.formatName(ext)) + ' を地図に描く' : '地図') + ' (インターネットに繋がっているときだけ。背景は国土地理院の地図)';
    const richBtn = pageEl('text-mode-table');
    const what = TextView.isMd ? 'Markdown' : TextView.isHtml ? { html: 'HTML', tex: 'LaTeX の文書', mathml: 'MathML' }[TextView.pageKind] : TextView.isMail ? (ext === 'eml' ? 'メール' : 'Web ページ') : (TextView.treeFmt ? DataTree.formatName(ext) : 'CSV');
    richBtn.textContent = TextView.isBook ? '本' : TextView.isHtml ? 'ページ' : TextView.isMd || TextView.isMail || TextView.treeFmt ? '整形' : '表';
    richBtn.title = TextView.isBook ? '青空文庫の書式を、縦書き・ルビ・目次のある本の形で見る' : TextView.isHtml && TextView.pageKind === 'tex' ? 'LaTeX の文書を読みやすい形に直して見る (改行・改ページ・図の位置は、組んだ紙と違います)' : TextView.isHtml && TextView.pageKind === 'mathml' ? 'MathML を数式の形で見る' : TextView.isHtml ? 'HTML をページの形で見る (スクリプトは動かさず、成果品の外のファイルは読みに行きません)' : TextView.isMd ? 'Markdown を整形して見る' : TextView.isMail ? what + ' を整形して見る (本文・添付ファイル)' : (TextView.treeFmt ? what + ' を木の形で見る' : 'CSV を表で見る');
    pageEl('text-mode-text').hidden = binMesh;
    pageEl('text-mode-text').title = (TextView.step ? STEP_FORMAT_NAME[TextView.step] : TextView.isIfc ? 'IFC' : what) + ' を文字のまま見る';
    TextView.mdEl.setAttribute('aria-label', TextView.treeFmt ? what + ' の木の表示領域' : TextView.isMail ? what + ' の表示領域' : 'Markdown の表示領域');
    // 文字コードの欄 (自動の行に判定結果を出す)
    const name = (e: string) => (TextView.ENCODINGS.find(x => x[0] === e) || [e, e])[1];
    TextView.encSel.textContent = '';
    const add = (v: string, label: string) => { const o = document.createElement('option'); o.value = v; o.textContent = label; TextView.encSel.appendChild(o); };   // 文字コードの選択肢を足す
    add('auto', '自動 (' + name(TextView.detected) + ')');
    for (const [v, label] of TextView.ENCODINGS) add(v, label);
    TextView.encSel.value = 'auto';
    // 【追加 0.3871】2 進の 3D メッシュ (GLB・FBX・3DS・2 進の STL) は文字で見られないので、文字コードと折り返しの欄を出さない。
    //   0.3861 までは頭の 4 KB を文字として読んだ文字コード (Shift_JIS など) が欄と状態の欄に出ていた (60 回目のレビュー)
    (TextView.encSel.parentElement as HTMLElement).hidden = binMesh;
    (TextView.wrapChk.parentElement as HTMLElement).hidden = binMesh;
    richBtn.hidden = !(TextView.isCsv || TextView.isMd || TextView.isHtml || TextView.isBook || TextView.isMail || TextView.treeFmt);
    TextView.modeBox.hidden = !(TextView.isCsv || TextView.isMd || TextView.isHtml || TextView.isBook || TextView.isMail || TextView.treeFmt || TextView.isPts || TextView.isIfc || !!TextView.step || !!TextView.gridKind);
    TextView.bar.hidden = false;
    await TextView.render();
  },
  // 【追加 0.1116】KMZ の中の画像 (KML の GroundOverlay の href) を読む口。名前は KML の場所から決め、大文字・小文字は問わない
  kmzRes(f: File, kmlPath: string): OverlayRes {
    let list: Promise<Awaited<ReturnType<typeof ZipReader.listEntriesOfBlob>>> | null = null;
    return async (href: string) => {
      const name = kmzEntryOf(href, kmlPath);
      if (name === null) return null;
      list ??= ZipReader.listEntriesOfBlob(f);
      const es = await list;
      const ent = es.find(e => e.name === name) || es.find(e => e.name.toLowerCase() === name.toLowerCase());
      if (!ent) return null;
      return new Blob([await ZipReader.extractOfBlob(f, ent, 0, KMZ_IMAGE_BYTES) as BlobPart]);
    };
  },
  // 【追加 0.575】KMZ の中の KML を取り出す。読めないときは理由を文字にして返す
  // 【変更 0.604】{ bytes, note } を返す。note (読めなかった知らせ) は呼び出し側が世代を確かめてから loadNote に入れる
  async kmzBytes(f: File): Promise<{ bytes: Uint8Array; note: string; kml?: string }> {
    try {
      const es = await ZipReader.listEntriesOfBlob(f);
      const kmls = es.filter(e => /\.kml$/i.test(e.name));
      const ent = kmls.find(e => /(^|\/)doc\.kml$/i.test(e.name)) || kmls[0];
      if (!ent) throw new Error('中に KML がありません');
      return { bytes: await ZipReader.extractOfBlob(f, ent, 0, TextView.LIMIT), note: '', kml: ent.name };
    } catch (e) {
      if (isGoneError(e)) throw e;   // 【修正 0.901】ファイルそのものを読めないときは、外側の案内 (移動・削除・変更されたかもしれません) に任せる (0.877 のレビューの R4)
      return { bytes: new TextEncoder().encode('KMZ を読めませんでした: ' + ((e as Error).message || e)), note: 'KMZ を読めませんでした' };
    }
  },
  // 【追加 0.12101】.msg を .eml にしたバイト列。読めないときは理由の文字 (kmzBytes と同じ)
  async msgBytes(f: File): Promise<{ bytes: Uint8Array; note: string; mail?: boolean }> {
    try {
      if (f.size > MSG_FILE_BYTES) throw new Error('ファイルが大きすぎます (' + mbText(MSG_FILE_BYTES) + ' まで)');
      return { bytes: msgToEml(new Uint8Array(await f.arrayBuffer())), note: 'Outlook のメール (.msg) を読み替えて表示しています', mail: true };
    } catch (e) {
      if (isGoneError(e)) throw e;
      return { bytes: new TextEncoder().encode('Outlook のメールを読めませんでした: ' + ((e as Error).message || e)), note: 'Outlook のメールを読めませんでした' };
    }
  },
  encoding() { return TextView.enc === 'auto' ? TextView.detected : TextView.enc; },   // 使う文字コード (自動なら見分けたもの)
  decode() {   // 読んだバイト列を今の文字コードで文字にする
    let dec;
    try { dec = new TextDecoder(TextView.encoding()); } catch { dec = new TextDecoder('shift_jis'); }
    return dec.decode(TextView.bytes || new Uint8Array(0));
  },
  // 文字を今の形 (そのまま・整形した XML や JSON・Markdown・表) で出す
  async render() {
    if (!TextView.active || !TextView.bytes) return;
    const seq = TextView.seq, token = TextView.token;
    const text = TextView.decode();
    TextView.lines = countLines(text);
    const notes: string[] = [];
    if (TextView.loadNote) notes.push(TextView.loadNote);
    if (TextView.guessed) notes.push('拡張子からは種類が分からないため、中身を文字として表示しています');
    if (TextView.cut) notes.push(CUT_NOTE);
    const office = pageEl('view-office');
    const mdEl = TextView.mdEl;
    let mode = TextView.mode;
    // 【追加 0.482】大きな LandXML (木にできない大きさ) は、木ではなく図 (流し読み) で見る
    const bigLx = TextView.isLx && (TextView.cut || text.length > DataTree.LIMIT.xml);
    if (bigLx && mode === 'tree') { mode = 'draw'; TextView.mode = 'draw'; }
    if (bigLx && mode === 'draw') {   // 図はファイル全体を読む (文字だけが先頭の TEXT_FILE_BYTES)
      const k = notes.indexOf(CUT_NOTE);
      if (k >= 0) notes.splice(k, 1);
      notes.push('大きな LandXML のため、図はファイル全体を流し読みして描いています (木はありません)');
    }
    if ((TextView.isIfc || TextView.step || TextView.gridKind) && mode === 'draw') {   // 【追加 0.543】【変更 0.756】IFC・STEP・グリッドの図はファイル全体を読む (文字だけが先頭の TEXT_FILE_BYTES)
      const k = notes.indexOf(CUT_NOTE);
      if (k >= 0) notes.splice(k, 1);
    }
    if (mode === 'md' && text.length > (TextView.isHtml ? HTML_PAGE_CHARS : TextView.MD_LIMIT)) {
      notes.push(TextView.isHtml ? '大きな' + (TextView.pageKind === 'html' ? ' HTML ' : 'ファイル') + 'のため、ページにせずに文字のまま表示しています' : '大きな Markdown のため、整形せずに文字のまま表示しています');
      mode = 'text';
    } else if (mode === 'md' && TextView.isMd && !TextView.mdForce && (text.length > MARKDOWN_AUTO_CHARS || TextView.lines > MARKDOWN_AUTO_LINES)) {
      notes.push('大きな Markdown のため、文字のまま表示しています (「整形」を押すと整形します。数秒かかります)');
      mode = 'text';
    }
    // 【追加 0.390】JSON・YAML・XML の木。読み取れなければ理由を出して文字のまま
    let tree = null;
    const fmt = TextView.treeFmt;
    if (mode === 'tree' && fmt) {
      if (TextView.cut || text.length > DataTree.LIMIT[fmt]) {
        notes.push('大きなファイルのため、木にせず文字のまま表示しています');
        mode = 'text';
      } else {
        try {
          tree = DataTree.parse(text, fmt);
          // 【追加 0.785】JSON の同じ名前のキーは、後の値だけが木に出ることを知らせる (0.701 のレビューの JSON の重複キー)
          const dk = tree && (tree as { dup?: { n: number; first: string } | null }).dup;
          if (dk) notes.push('同じ名前のキーが ' + dk.n.toLocaleString('ja-JP') + ' か所あり、木には後の値だけを出しています (最初: ' + dk.first + ')');
        } catch (e) {
          notes.push('読み取れないため、文字のまま表示しています (' + ((e as Error).message || e) + ')' + (TextView.isLx ? '。「図」では誤りの所までを描きます' : ''));   // 【変更 0.9681】LandXML は lxSalvage
          mode = 'text';
        }
      }
    }
    // 【追加 0.407】木を作れなかったときも、読み取れないときと同じく文字のまま出す (0.406 までは show を囲んでいなかった)
    if (mode === 'tree' && tree) {
      try { DataTree.show(mdEl, tree, TextView.file ? TextView.file.name : ''); } catch (e) {
        console.warn('木の表示:', e);
        notes.push('木にできなかったため、文字のまま表示しています (' + ((e as Error).message || e) + ')');
        mode = 'text';
        tree = null;
      }
    }
    if (mode !== 'map') GeoMap.dispose();   // 【追加 0.476】
    if (mode !== 'draw') { LandXmlDraw.dispose(); BoringDraw.dispose(); IfcView.dispose(); StepView.dispose(); SoilTable.dispose(); GridView.dispose(); }   // 【変更 0.536】【変更 0.543】   // 【追加 0.480】
    if (mode !== 'points') PointView.dispose();   // 【追加 0.503】
    MailView.dispose();   // 【追加 0.2951】前のメールの画像・添付の blob: を放す (整形し直すときは作り直す)
    if (mode !== 'md' && mode !== 'mail' && mode !== 'tree' && mode !== 'map' && mode !== 'draw' && mode !== 'points') { mdEl.style.display = 'none'; mdEl.textContent = ''; DataTree.dispose(); }
    if (mode !== 'md' || !TextView.isHtml) { HtmlPage.dispose(); if (mode !== 'map') mdEl.classList.remove('md-map'); }   // 【追加 0.3391】
    if (mode === 'points' && TextView.file) {   // 【追加 0.503】点の並びを 3D の点群で (ファイル全体を流し読みする)
      DataTree.dispose();
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      mdEl.style.display = 'flex';
      const rec0 = TextView.rec;
      GsView.siblings = rec0 ? name => meshTextureFile(rec0, name) : null;   // 【追加 0.11203】展開した SOG の WebP を同じフォルダから
      void PointView.show(mdEl, TextView.file, () => !isPreviewStale(token) && seq === TextView.seq);
    } else if (mode === 'draw') {   // 【追加 0.480】LandXML の図 (平面・縦断・横断)
      DataTree.dispose();
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      mdEl.style.display = 'flex';
      // 【追加 0.482】全体を流し読みする。【変更 0.506】読み終えてから分かった知らせも帯に出す
      if (bigLx && TextView.file) void LandXmlDraw.showLarge(mdEl, TextView.file, more => {
        if (seq !== TextView.seq || TextView.mode !== 'draw') return;
        TextView.note.textContent = (TextView.note.textContent ? TextView.note.textContent + '。' : '') + more.join('。');
        TextView.note.hidden = false;
      });
      else if (TextView.gridKind && TextView.file) void GridView.show(mdEl, TextView.file, TextView.gridKind, () => !isPreviewStale(token) && seq === TextView.seq);   // 【追加 0.958】
      else if (TextView.step && TextView.file) {   // 【追加 0.756】
        const rec = TextView.rec, step = TextView.step;
        void StepView.show(mdEl, TextView.file, step, () => !isPreviewStale(token) && seq === TextView.seq, more => {
          if (seq !== TextView.seq || TextView.mode !== 'draw') return;
          TextView.note.textContent = (TextView.note.textContent ? TextView.note.textContent + '。' : '') + more.join('。');
          TextView.note.hidden = false;
        }, rec ? () => meshExtras(rec, step) : undefined, rec ? name => meshTextureFile(rec, name) : undefined);   // 【追加 0.1168】【変更 0.2062】貼る画像
      }
      else if (TextView.isIfc && TextView.file) void IfcView.show(mdEl, TextView.file, TextView.encoding(), () => !isPreviewStale(token) && seq === TextView.seq, more => {   // 【追加 0.543】
        if (seq !== TextView.seq || TextView.mode !== 'draw') return;
        TextView.note.textContent = (TextView.note.textContent ? TextView.note.textContent + '。' : '') + more.join('。');
        TextView.note.hidden = false;
      });
      else if (TextView.soilKind) notes.push(...SoilTable.show(mdEl, text));   // 【追加 0.543】
      else if (TextView.isBed) notes.push(...BoringDraw.show(mdEl, text));   // 【追加 0.536】柱状図
      else notes.push(...LandXmlDraw.show(mdEl, text));
    } else if (mode === 'map') {   // 【追加 0.476】地図 (オンラインのときだけ。繋がっていなければ「表示できません」を出す)
      DataTree.dispose();
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      mdEl.style.display = 'flex';
      notes.push(...GeoMap.show(mdEl, text, TextView.ext, TextView.kmzKml && TextView.file ? TextView.kmzRes(TextView.file, TextView.kmzKml) : null));   // 【変更 0.1116】KMZ の中の画像
    } else if (mode === 'tree' && tree) {
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      mdEl.style.display = 'block';
      mdEl.scrollTop = 0;
    } else if (mode === 'mail') {   // 【追加 0.2951】メール・Web ページ (MailView)。中身は文字コードの欄ではなく、MIME の書き方どおりに読む
      DataTree.dispose();
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      mdEl.textContent = '';
      try { mdEl.appendChild(MailView.render(TextView.bytes, TextView.ext !== 'eml', notes)); } catch (e) {
        console.warn('メールの整形:', e);
        notes.push('整形できなかったため、文字のまま表示しています');
        const pre = document.createElement('pre');
        pre.className = 'mail-text';
        pre.textContent = text;
        mdEl.appendChild(pre);
      }
      mdEl.style.display = 'block';
      mdEl.scrollTop = 0;
    } else if (mode === 'md' && TextView.isHtml) {   // 【追加 0.3391】HTML をページの形で (formats/text/html-page)
      OfficeView.dispose();
      DataTree.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      mdEl.textContent = '';
      mdEl.classList.add('md-map');
      mdEl.style.display = 'flex';
      const id = TextView.rec ? String(TextView.rec.id) : (TextView.file?.name || '');
      const kind = TextView.pageKind, live = () => !isPreviewStale(token) && seq === TextView.seq && TextView.mode === 'md';
      // 【追加 0.12371】LaTeX・MathML は HTML に直してから (formats/tex/tex-page)
      const make = async () => {
        if (kind === 'html') return text;
        // MathML もひと区切り置く。すぐ続けると、この下で足す知らせが render() の終わりの書き込みで消える
        const p = kind === 'tex' ? await latexPage(text, id, () => !live()) : await Promise.resolve(mathmlPage(text));
        if (!p || !live()) return null;
        if (p.notes.length) {
          TextView.note.textContent = [TextView.note.textContent, ...p.notes].filter(Boolean).join('。');
          TextView.note.hidden = false;
        }
        return p.html;
      };
      void make().then(t => t === null ? false : HtmlPage.show(mdEl, id, t, live, id => goToId(id))).catch((e) => {
        if (isPreviewStale(token) || seq !== TextView.seq) return;
        devLog('HTML のページ', e);
        TextView.note.textContent = 'ページにできなかったため、文字のまま表示しています';
        TextView.note.hidden = false;
        mdEl.classList.remove('md-map');
        mdEl.style.display = 'none';
        TextView.el.style.display = 'block';
        TextView.fill(text);
      });
    } else if (mode === 'md') {     // 【追加 0.183】Markdown の整形表示
      // 【追加 0.10001】整形の部品 (rust/md の WebAssembly) を初めて使うときは読み込みを待つ。読めなければ下で文字のまま出す
      let mdReady = true;
      try { await MdRender.ready(); } catch (e) { mdReady = false; console.warn('Markdown の整形の部品:', e); }
      if (isPreviewStale(token) || seq !== TextView.seq || TextView.mode !== mode) return;
      OfficeView.dispose();
      office.style.display = 'none';
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      const body = document.createElement('div');
      body.className = 'md-body';
      // 【追加 0.185】万一整形に失敗しても、真っ白にせず文字のまま出す
      let html;
      try {
        if (!mdReady) throw new Error('Markdown の整形の部品を読み込めませんでした');
        html = MdRender.render(text);
      } catch (e) {
        console.warn('Markdown の整形:', e);
        notes.push('整形できなかったため、文字のまま表示しています');
        html = '<pre class="md-code"><code>' + MdRender.esc(text) + '</code></pre>';
      }
      body.innerHTML = safeSanitizeMarkdown(html);   // 【変更 0.542】整形の規則 (0.10001 からは rust/md) に加えて、入れる前に消毒する
      // 【追加 0.189】脚注の行き来 (#fn-…・#fnref-…) は、アドレスを変えずに表示の中で移動する
      body.addEventListener('click', (ev) => {
        // 【追加 0.978】成果品の中のファイルへの相対リンク: そのファイルを開く (大文字・小文字の違いは許す)。見つからなければ知らせる
        const rel = (ev.target as HTMLElement).closest && (ev.target as HTMLElement).closest('a.md-rel');
        if (rel) {
          ev.preventDefault();
          const cur = AppState.files[AppState.currentIndex];
          const want = MdRender.resolveRel(cur ? String(cur.id) : '', rel.getAttribute('data-qd-rel') || '');
          let idx = want ? AppState.fileIdMap.get(want) ?? -1 : -1;
          if (idx < 0 && want) { const w = want.toLowerCase(); idx = AppState.files.findIndex(f => String(f.id).toLowerCase() === w || String(f.id).toLowerCase().endsWith('/' + w)); }
          if (idx >= 0) goToId(String(AppState.files[idx].id));
          else showToast('成果品の中に見つかりません: ' + (rel.getAttribute('data-qd-rel') || ''), 'info');
          return;
        }
        const a = (ev.target as HTMLElement).closest && (ev.target as HTMLElement).closest('a[href^="#"]');
        if (!a) return;
        ev.preventDefault();
        const to = body.querySelector('[id="' + CSS.escape((a.getAttribute('href') || '').slice(1)) + '"]');
        if (to) to.scrollIntoView({ block: 'center' });
      });
      mdEl.textContent = '';
      mdEl.appendChild(body);
      mdEl.style.display = 'block';
      mdEl.scrollTop = 0;
    } else if (mode === 'table') {
      TextView.el.style.display = 'none';
      TextView.el.textContent = '';
      // 【追加 0.953】拡張子が .csv でも、先頭の行にカンマが無くタブがあれば、タブ区切りとして表にする (Excel の「Unicode テキスト」や
      // 測量の道具の書き出しを .csv にしたもの)。0.952 までは 1 列の表になった (0.952 のレビュー M-3)
      let delim = TextView.delimiter;
      if (delim === ',') {
        const first = (text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text).split(/\r\n|\n|\r/, 30).find(l => l.trim() !== '') || '';   // 初めの空でない行
        if (first.includes('\t') && !first.includes(',')) delim = '\t';
      }
      const doc = OfficeCore.textTable(text, { delimiter: delim, name: TextView.file ? TextView.file.name : 'CSV' });
      TextView.tableRows = doc.rowCount ?? 0;
      TextView.tableCut = !!doc.cut;
      if (doc.cut) notes.push('セルが多いため (上限 ' + CSV_CELLS.toLocaleString('ja-JP') + ' セル)、表では先頭の ' + (doc.rowCount ?? 0).toLocaleString('ja-JP') + ' 行を表示しています');   // 【変更 0.651】W02
      // 【追加 0.769】閉じの引用符 (") が無いまま終わった欄は、その後ろが全部 1 つのセルに入る。黙って出さず、行と理由を知らせる
      // (0.701 のレビューの CSV 未閉鎖引用符)
      if (doc.unclosed) notes.push(doc.unclosed.toLocaleString('ja-JP') + ' 行目の引用符 (") が閉じられていないため、その後ろの行は 1 つのセルにまとまっています。「文字」の表示で中身を確かめてください');
      await OfficeView.showTable(doc, () => isPreviewStale(token) || seq !== TextView.seq);
    } else {
      OfficeView.dispose();
      office.style.display = 'none';
      // 【追加 0.390】1 行に詰めた JSON は、文字の表示でも字下げして整える
      const pretty = fmt === 'json' && text.length > 200 && TextView.lines <= 2 ? DataTree.pretty(text, fmt) : null;
      if (pretty) notes.push('1 行に詰めた JSON のため、字下げして表示しています');
      TextView.fill(pretty || text);
      if (TextView.longSplit) notes.push('改行の無い長い行は ' + TEXT_CHUNK_CHARS.toLocaleString('ja-JP') + ' 字ごとに区切って表示しています');   // 【追加 0.2871】
      TextView.el.style.display = 'block';
      TextView.el.scrollTop = 0;
    }
    if (isPreviewStale(token) || seq !== TextView.seq) return;
    TextView.shownMode = mode;
    TextView.note.textContent = notes.join('。');
    TextView.note.hidden = !notes.length;
    ReadLogNote.text(notes);   // 【追加 0.861】読み取り結果の一覧にも残す
    // 【修正 0.948】押された印は実際に出している形 (mode) から決める。0.946 までは選んだ形 (TextView.mode) から決め、大きい・読めない
    // Markdown や木を文字のまま出したときも「整形」が押された印のままだった
    pageEl('text-mode-table').setAttribute('aria-pressed', String(mode !== 'text' && mode !== 'map' && mode !== 'draw' && mode !== 'points'));
    pageEl('text-mode-points').setAttribute('aria-pressed', String(mode === 'points'));
    // 【修正 0.506】木にできない大きな LandXML では「整形」を押せなくする。0.503 までは押すと木にならず、ファイル全体を読み直していた
    (pageEl('text-mode-table') as HTMLButtonElement).disabled = bigLx;
    pageEl('text-mode-map').setAttribute('aria-pressed', String(mode === 'map'));
    pageEl('text-mode-draw').setAttribute('aria-pressed', String(mode === 'draw'));
    pageEl('text-mode-text').setAttribute('aria-pressed', String(mode === 'text'));
    TextView.wrapChk.disabled = mode !== 'text';
    try { updateNavState(); } catch (e) { devLog('updateNavState', e); }
  },
  hasLongLine(text: string): boolean {   // TEXT_CHUNK_CHARS 字を超える行があるか
    for (let a = 0; a < text.length;) {
      const k = text.indexOf('\n', a), e = k < 0 ? text.length : k;
      if (e - a > TEXT_CHUNK_CHARS) return true;
      a = e + 1;
    }
    return false;
  },
  // 大きな文字列は 2,000 行ずつの塊に分け、画面の外の塊は描かない (content-visibility)。
  // 1 つの塊のままだと、数 MB のログで全体の折り返し計算に十数秒かかっていた。
  // 塊に分けても、文字の選択・コピー・ページ内検索 (Ctrl+F) はそのまま使える。
  fill(text: string) {
    const el = TextView.el;
    el.textContent = '';
    TextView.longSplit = false;
    // 【変更 0.12463】小さな文字列でも、TEXT_CHUNK_CHARS 字を超える行があれば塊に分ける。0.12462 までは 256 KB までを 1 つの塊のまま出し、
    // 改行の無い 25 万字の日本語で折り返しの計算に 1 秒あまり止まった
    if (text.length <= 256 * 1024 && !TextView.hasLongLine(text)) { el.textContent = text; return; }
    const frag = document.createDocumentFragment();
    const lh = TextView.size * 1.5;
    // 【変更 0.14411】次の改行の位置を覚える。0.14401 までは塊ごとに探し直し、改行の無い大きなファイルで長さの 2 乗の時間がかかった
    let from = 0, next = text.indexOf('\n');
    for (let start = 0; start < text.length;) {
      let end = start, n = 0;
      while (n < 2000) {
        if (end < from || (next !== -1 && end > next)) { from = end; next = text.indexOf('\n', end); }
        if (next < 0) { end = text.length; n++; break; }
        end = next + 1;
        n++;
        if (end - start > TEXT_CHUNK_CHARS) break;   // この塊は下で TEXT_CHUNK_CHARS 字に切る
      }
      // 【追加 0.2871】改行の無い長い行 (1 行に詰めた大きな JSON・XML など) は TEXT_CHUNK_CHARS 字ごとに塊を分ける。0.2870 までは
      // 1 行が 1 つの塊になり、66 MB の 1 行の JSON で画面が数分固まった。塊の境目で行が改まって見える (折り返しの無いときも)
      if (end - start > TEXT_CHUNK_CHARS) {
        end = start + TEXT_CHUNK_CHARS;
        const c = text.charCodeAt(end - 1);
        if (c >= 0xD800 && c <= 0xDBFF) end++;   // サロゲートの組は分けない
        n = Math.ceil(TEXT_CHUNK_CHARS / 80);   // 高さの見込み (折り返して 1 行 80 字ほど)。1 行と見込むと、全部の塊が画面にかかるとみなされて描かれる
        TextView.longSplit = true;
      }
      const d = document.createElement('div');
      d.className = 'tv-chunk';
      d.textContent = text.slice(start, end);
      d.style.containIntrinsicSize = 'auto ' + Math.ceil(n * lh) + 'px';
      frag.appendChild(d);
      start = end;
    }
    el.appendChild(frag);
  },
  // 表示の形 (そのまま・整形・Markdown) を切り替える
  setMode(m: string) {
    if (!TextView.active) return;
    // 【追加 0.4921】Markdown で「整形」を押したら、大きくても (MARKDOWN_AUTO_CHARS を超えても) 整形する。大きいため文字のまま出していたときも
    if (m === 'md' && TextView.isMd) {
      TextView.mdForce = true;
      if (TextView.mode === m && TextView.shownMode === 'text') { TextView.render(); return; }
    }
    if (TextView.mode === m) return;
    TextView.mode = m;
    if (TextView.isCsv) { TextView.csvMode = m; TextView.save(); }
    if (TextView.isMd) { TextView.mdMode = m; TextView.save(); }
    if (TextView.isMail) TextView.mailMode = m;
    if (TextView.isHtml) { TextView.htmlMode = m; TextView.save(); }
    if (TextView.treeFmt) { TextView.treeMode = m; TextView.save(); }
    TextView.render();
  },
  zoomBy(f: number) {   // 拡大・縮小する (表・地図なら、それぞれの表示で)
    if (TextView.mode === 'table') { OfficeView.zoomBy(f); return; }
    if (TextView.mode === 'map') { GeoMap.zoomBy(f); return; }   // 【追加 0.476】
    if (TextView.mode === 'draw') { if (TextView.gridKind) GridView.zoomBy(f); else if (TextView.step) StepView.zoomBy(f); else if (TextView.isIfc) IfcView.zoomBy(f); else if (TextView.soilKind) SoilTable.zoomBy(f); else if (TextView.isBed) BoringDraw.zoomBy(f); else LandXmlDraw.zoomBy(f); return; }   // 【追加 0.480】【変更 0.536】柱状図
    if (TextView.mode === 'points') { PointView.zoomBy(f); return; }   // 【追加 0.503】
    const s = Math.round(TextView.size * f);
    TextView.size = Math.max(8, Math.min(48, s === TextView.size ? TextView.size + (f > 1 ? 1 : -1) : s));
    TextView.save();
    TextView.applyStyle();
  },
  actual() {   // 元の大きさにする
    if (TextView.mode === 'table') { OfficeView.setZoom(1); return; }
    if (TextView.mode === 'map') { GeoMap.fit(); return; }   // 【追加 0.476】
    if (TextView.mode === 'draw') { if (TextView.gridKind) GridView.fit(); else if (TextView.step) StepView.fit(); else if (TextView.isIfc) IfcView.fit(); else if (TextView.soilKind) SoilTable.fit(); else if (TextView.isBed) BoringDraw.fit(); else LandXmlDraw.fit(); return; }   // 【追加 0.480】【変更 0.536】
    if (TextView.mode === 'points') { PointView.fit(); return; }   // 【追加 0.503】
    TextView.size = 15;
    TextView.save();
    TextView.applyStyle();
  },
  fit(mode: string) {   // 枠に合わせる
    if (TextView.mode === 'table') OfficeView.fit(mode);
    if (TextView.mode === 'map') GeoMap.fit();   // 【追加 0.476】
    if (TextView.mode === 'draw') { if (TextView.gridKind) GridView.fit(); else if (TextView.step) StepView.fit(); else if (TextView.isIfc) IfcView.fit(); else if (TextView.soilKind) SoilTable.fit(); else if (TextView.isBed) BoringDraw.fit(); else LandXmlDraw.fit(); }   // 【追加 0.480】【変更 0.536】
    if (TextView.mode === 'points') PointView.fit();   // 【追加 0.503】
  },
  // ステータスバーに足す文字 (文字コード・行数)
  statusText(f: FileRec) {
    if (!TextView.active || TextView.file !== f.file || TextView.binMesh) return '';   // 【変更 0.3871】2 進の 3D メッシュは文字コード・行を出さない
    const name = (TextView.ENCODINGS.find(x => x[0] === TextView.encoding()) || ['', TextView.encoding()])[1];
    let s = '<span class="sb-sep">│</span><span class="sb-k">文字コード</span> ' + escapeHtml(name) + (TextView.enc === 'auto' ? '' : ' (手動)') +
      '<span class="sb-sep">│</span><span class="sb-k">行</span> ' + TextView.lines.toLocaleString('ja-JP');
    if (TextView.cut && TextView.mode !== 'draw' && TextView.mode !== 'points') s += '<span class="sb-sep">│</span><span class="sb-k sb-warn">先頭 ' + mbText(TEXT_FILE_BYTES) + ' のみ</span>';   // 【変更 0.482】図は全体を読む
    return s;
  }
};
// 【追加 0.306】型 (中身は TextView_ のとおり。後から足す値はここに足す)
export type TextViewType = typeof TextView_ & {
  bar: HTMLElement;
  delimiter: string | null;
  el: HTMLElement;
  encSel: HTMLSelectElement;
  mdEl: HTMLElement;
  modeBox: HTMLElement;
  note: HTMLElement;
  wrapChk: HTMLInputElement;
};
// 【追加 0.861】表示中のファイルの注記を読み取り結果 (ReadLog) に残す。読めない・できなかったものは問題として残す
const ReadLogNote = {
  text(notes: string[]) {   // 表示の欄の注記を読み取り結果に残す (読めなかった旨のものは問題として分ける)
    const fd = AppState.files[AppState.currentIndex];
    if (!fd || !fd.file) return;
    const path = String(fd.file.customPath || fd.name);
    ReadLog.put(path, fd.name, fd.id, 'text', notes.filter(n => !/読めま|読み取れない|できなかった|閉じられていない/.test(n)), false);
    ReadLog.put(path, fd.name, fd.id, 'text-problem', notes.filter(n => /読めま|読み取れない|できなかった|閉じられていない/.test(n)), true);
  }
};
export const TextView: TextViewType = TextView_ as TextViewType;
