import { soilTestName } from '../../common/soil-test-codes';   // 【追加 0.1192】
import { sniffTextEncoding, xmlHeadEncoding } from '../../common/text-encoding';   // 【追加 0.850】【変更 0.1006】sniffTextEncoding も。【変更 0.1891】xmlHeadEncoding
import { escapeHtml } from '../base/prelude';
import { sizeText } from '../../common/size-text';   // 【変更 0.2011】ここから移した
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
import { FOLDER_INFO_ROWS } from '../../common/limits';   // 【追加 0.3851】
// -------------------------------------------------------------------------------------------------
// (sniffTextEncoding は 0.1006 で common/text-encoding.ts へ移した)
// -------------------------------------------------------------------------------------------------
// 【バグ修正 0.131】XML 宣言が無いテキストを常に Shift_JIS として読んでいた。
//
// 電子納品要領は Shift_JIS を前提にしているので既定としては妥当だが、
// 実務では BOM も宣言も持たない UTF-8 のテキスト (成果品に混ざる納品書き・
// メモ・CSV など) があり、それが必ず文字化けしていた。XML も、宣言が無い
// 場合の既定は仕様上 UTF-8 なので、Shift_JIS 決め打ちは正しくない。
// 判定できる材料 (BOM・バイト列) を使うようにする。
//
// あわせて FileReader を 2 回回すのをやめ、ArrayBuffer を 1 回読んで
// TextDecoder で復号する形にした (先頭 1KB と本体で二重に読んでいた)。
// BOM は宣言より優先する。UTF-16 の XML では、宣言を UTF-8 として
// 読もうとすると値に NUL が混ざり、TextDecoder が知らない名前になるため。
export async function detectEncodingAndReadText(file: Blob) {
  return decodeMetaXmlBytes(new Uint8Array(await file.arrayBuffer()));
}
/** 【追加 0.5021】読んだバイト列を XML の文字にする (detectEncodingAndReadText の後半。先読みしたバイト列にも使う。91 回目のレビュー R4) */
export function decodeMetaXmlBytes(u8: Uint8Array): string {
  // 【変更 0.693】文字コードは先頭の XML 宣言 (<?xml … ?>) の中の encoding だけから読む。0.653 までは先頭 1 KB のどこかの
  // encoding="…" (普通の属性) を宣言とみなし、UTF-8 の管理ファイルを Shift_JIS で読んで項目が取れなかった (0.653 のレビューの X39)
  // 【変更 0.1891】BOM → 宣言の encoding (先頭 1 KB。cp932・EUC_JP などの名前の言い換え・UTF-16 と書いた 1 バイトの字の宣言は使わない) は
  // common/text-encoding の xmlHeadEncoding で見る。0.1890 までは bomEncoding・xmlDeclEncoding・encodingLabel をここで組み合わせていた
  // (動きは同じ。34 回目のレビューの RF2)。決まらなければ推し量る (sniffTextEncoding。BOM があればそれ)
  // 宣言された名前をブラウザが知らないことがある (TextDecoder は例外を投げる。
  // FileReader は黙って UTF-8 に落としていた)。推定値 → Shift_JIS の順に下がる。
  const decoder = metaXmlDecoder(u8);
  return decoder ? decoder.decode(u8) : '';
}
/** 【追加 0.9702】decodeMetaXmlBytes が使う TextDecoder (決まらなければ null)。encoding が 'utf-8' なら、バイト列のまま読む所
 *  (グリッドデータの grid.rs など) が文字にせずに読める */
export function metaXmlDecoder(u8: Uint8Array): TextDecoder | null {
  let decoder = null;
  try { decoder = new TextDecoder(xmlHeadEncoding(u8) || sniffTextEncoding(u8)); } catch {}
  if (!decoder) { try { decoder = new TextDecoder(sniffTextEncoding(u8)); } catch {} }
  if (!decoder) { try { decoder = new TextDecoder('shift_jis'); } catch {} }
  return decoder;
}
// -------------------------------------------------------------------------------------------------
export const FileTypeConfig = {
  doc: {
    exts: ['pdf'],   // 【注記 0.515】PDF だけ。sandbox の無い iframe で開くので、足すときは shell/preview-strategies の doc の注記を読む (試験 review-0514 で固定)
    icon: '📄'
  },
  image: {
    exts: ['tif', 'tiff', 'jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp',
      'webp', 'gif', 'png', 'apng', 'svg', 'svgz', 'bmp', 'ico', 'cur', 'jxl',   // 【変更 0.250】svgz
      'heic', 'heif', 'heifs', 'heics', 'avci', 'avcs', 'hif', 'avif',
      'jp2', 'j2k', 'j2c', 'jpx', 'jpf', 'jpc',   // 【追加 0.606】JPEG 2000 (PDFium で描いて PNG にして出す)
      'xdw', 'xbd',   // 【追加 0.2662】DocuWorks の文書・バインダー (1 ページずつ絵にして画像と同じく出す。formats/xdw)
      'jxr', 'hdp', 'wdp'   // 【追加 0.736】JPEG XR (jxl とともに同梱の部品で復号する。formats/image/jxl-jxr)
    ],
    icon: '🖼'
  },
  cad: {
    // 【追加 0.142】sfz = SFC の ZIP 圧縮、p2z = P21 の ZIP 圧縮
    exts: ['p21', 'sfc', 'sxf', 'sfz', 'p2z', 'dxf', 'dwg', 'jww', 'jwc', 'jws', 'jwk', 'dgn', 'dwf', 'dwfx', 'w2d',   // 【変更 0.1035】jws (Jw_cad の図形登録)   // 【変更 0.4521】jwk (DOS 版 Jw_cad の図形)
      'shp',   // 【追加 0.947】ESRI Shapefile の図形 (属性の .dbf・座標系の .prj は同じフォルダから読む。formats/geo/shapefile-view)
      'sim', 'sima',
      'dm',
      'dcz', 'bcz', 'pzd'],   // 【追加 0.1342】DynaCAD の図面 (形式は非公開。線・円・円弧・文字などを描く参考表示。cad-engine/dcz)。bcz は保存前の控えで同じ形   // 【追加 0.957】数値地形図データ (DM・拡張 DM)。図郭・要素を図にし、要素を押すと属性を出す (cad-engine/dm、formats/geo/dm-view)   // 【追加 0.956】SIMA (測量データ共通フォーマット)。座標・画地・縦断・横断を図にする (cad-engine/sima、formats/geo/sima-view)
    icon: '📐'
  },
  // 【追加 0.178】Excel・Word・PowerPoint (閲覧のみ。中身は先頭のバイトで見分ける)
  office: {
    exts: ['xlsx', 'xlsm', 'xltx', 'xltm', 'xls', 'xlt', 'docx', 'docm', 'dotx', 'dotm', 'doc', 'dot',
      'pptx', 'pptm', 'potx', 'potm', 'ppsx', 'ppsm', 'ppt', 'pps', 'pot',
      'jtd', 'jtt', 'jttc', 'jtdc',   // 【追加 0.247】一太郎 (本文だけの簡易表示)。【変更 0.406】圧縮した一太郎文書 (.jtdc)
      'rtf',   // 【追加 0.405】RTF
      'ods', 'ots', 'fods',   // 【追加 0.614】OpenDocument の表計算
      'odt', 'ott', 'fodt',   // 【追加 0.684】OpenDocument の文書
      'odp', 'otp', 'fodp', 'odg', 'otg', 'fodg', 'odi', 'oti', 'fodi',
      'odc', 'otc', 'fodc',   // 【追加 0.854】OpenDocument のグラフ
      'odf', 'fodf',
      'odm', 'otm',
      'mdb', 'accdb', 'mde', 'accde', 'accdr',
      'vsdx', 'vsdm', 'vssx', 'vssm', 'vstx', 'vstm', 'vsd', 'vss', 'vst',
      'mpp', 'mpt'],   // 【追加 0.3504】MS Project の計画 (office-core/mpp)   // 【追加 0.3502】Visio の図面 (office-core/visio)   // 【追加 0.3501】Access のデータベース (テーブルを表で。office-core/mdb)   // 【追加 0.856】OpenDocument のマスター文書   // 【追加 0.855】OpenDocument の数式 (テンプレートの .otf は書体の OpenType と同じ拡張子なので入れない)   // 【追加 0.824】OpenDocument のプレゼンテーション・図形描画・画像
    icon: '📄'
  },
  // 【追加 0.503】3D 点群 (LAS・LAZ・PLY・PCD は固定の形式、xyz・pts は点の並びの文字)。csv・txt は文字のまま (表示の「点群」で見られる)
  points: {
    exts: ['las', 'laz', 'ply', 'pcd', 'ptx', 'e57', 'xyz', 'pts', 'splat', 'sog'],   // 【変更 0.12201】splat (3D Gaussian Splatting)【変更 0.12202】sog   // 【変更 0.1168】obj は 3D メッシュとして text へ (「点群」でも見られる)
    icon: '☁'
  },
  // 【追加 0.525】動画。再生できるかは中身の符号化で決まるので、再生できない形式も種類には入れて案内を出す (VideoView)
  video: {
    exts: ['mp4', 'm4v', 'mov', 'webm', 'ogv', 'mkv', '3gp', 'avi', 'wmv', 'asf', 'mpg', 'mpeg', 'vob', 'm2v', 'mts', 'm2ts'],
    icon: '🎬'
  },
  // 【追加 0.740】音声 (AudioView)。動画と同じく、再生できるかは中身の符号化で決まるので、拡張子で断らずに試す
  audio: {
    exts: ['wav', 'wave', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'weba'],
    icon: '🎵'
  },
  // 【追加 0.1140】電子書籍 (EPUB)。章ごとに出し、目次・縦書き・ルビに対応する (formats/ebook)
  ebook: {
    exts: ['epub'],
    icon: '📖'
  },
  // 【追加 0.954】書庫 (フォルダの中の ZIP)。目次を出し、選べば中のファイルをツリーに広げる (delivery/zip-in-folder)。
  // 表示は PreviewStrategies に専用のものが無いので unsupported に回り、そこで ArchiveView が受ける
  // 【変更 0.959】LZH・tar・gz・tar.gz・ifcZIP も (common/archive)
  archive: {
    exts: ['zip', 'ifczip', 'lzh', 'lha', 'tar', 'gz', 'tgz', '7z', 'rar', 'iso', 'udf'],   // 【変更 0.1193】7z 【変更 0.4842】rar 【変更 0.4843】CD・DVD・BD のイメージ
    icon: '🗜'
  },
  // 【追加 0.179】テキスト (文字コードは中身から判定する)。ワールドファイル (tfw など)・
  // 座標系の定義 (prj) も中身は文字。これら以外の拡張子でも、中身が文字なら
  // 文字として表示する (PreviewStrategies.unsupported)。
  text: {
    exts: ['txt', 'text', 'log', 'csv', 'tsv', 'tab', 'md', 'markdown', 'json', 'yaml', 'yml', 'prj',
      'eml', 'mht', 'mhtml',   // 【追加 0.2951】メール・保存した Web ページ (TextView の「整形」で MailView)
      'tfw', 'tifw', 'tiffw', 'jgw', 'jpgw', 'pgw', 'pngw', 'gfw', 'bpw', 'wld',
      // 【追加 0.390】木の形で見る形式 (DataTree)。XML の仲間 (xsl・xsd・kml・gml) と JSON の仲間
      'geojson', 'jsonld', 'topojson', 'ndjson', 'jsonl', 'xml', 'xsl', 'xslt', 'xsd', 'kml', 'gml',
      'kmz',   // 【追加 0.575】KML の ZIP (TextView が中の KML を出す)
      'saf',   // 【追加 0.575】SXF の属性ファイル (中身は XML)
      'dbf', 'cpg',   // 【追加 0.947】dBASE の表 (Shapefile の属性。CSV に直して表で見せる)・Shapefile の文字コードの指定
      'ifc',   // 【追加 0.543】IFC (IfcView)
      'stp', 'step', 'igs', 'iges', 'brep', 'brp',   // 【追加 0.756】STEP・IGES・BREP の 3D (StepView。中身は文字なので「文字」でも見られる)
      'gltf', 'glb', 'obj', 'stl', 'fbx', '3ds',   // 【追加 0.1168】3D メッシュ (StepView の「3D・部品」。2 進のものは「文字」を出さない)
      'asc',   // 【追加 0.958】ESRI ASCII グリッド (GridView の段彩・3D)
      'html', 'htm', 'xhtml', 'xht'],   // 【追加 0.3391】HTML (TextView の「ページ」。スクリプトは動かさない。formats/text/html-page)
    icon: '📝'
  }
};
// -------------------------------------------------------------------------------------------------
// 【追加 0.210】線画のアイコン (UIの洗練化_0209 の B-4)。
// 絵文字 (📁 📄 🖨 ⚙) は Windows の版や機種で絵柄が変わり、ファイルは種類にかかわらず 📄 だった。
// 16 の升目の線画を HTML に内蔵し、ファイルの種類で形と色を分ける (色は CSS の .qi-<種類>)。
export const Icons = {
  PAGE: '<path d="M3.5 1.5h6l3 3v10h-9z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
    '<path d="M9.5 1.5v3h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>',
  SHAPES: {
    folder: '<path d="M1.5 4a1 1 0 0 1 1-1h3.7l1.5 1.6h5.8a1 1 0 0 1 1 1V12.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="currentColor"/>' +
      '<path d="M1.5 6.2h13" stroke="rgba(0,0,0,.25)" stroke-width="1"/>',
    group: '<path d="M1.8 2.5h5.6l6.6 6.6-5 5-6.6-6.6z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
      '<circle cx="5" cy="5.6" r="1.2" fill="currentColor"/>',
    photo: '<rect x="1.5" y="3" width="13" height="10" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
      '<path d="M2.5 11.8l3.3-3.8 2.6 2.6 1.6-1.6 3.4 2.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<circle cx="10.6" cy="6" r="1.2" fill="currentColor"/>',
    cad: 'PAGE<path d="M5.5 13V7.6l5.4 5.4z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>' +
      '<path d="M6.8 11.6h1.6V10" fill="none" stroke="currentColor" stroke-width=".9"/>',
    pdf: 'PAGE<rect x="3.5" y="9" width="9" height="3.6" fill="currentColor"/>' +
      '<path d="M5.5 6.2h4" stroke="currentColor" stroke-width="1.1"/>',
    sheet: 'PAGE<path d="M5.2 7h5.6v5.8H5.2zM5.2 8.9h5.6M5.2 10.8h5.6M7.8 7v5.8" fill="none" stroke="currentColor" stroke-width=".95"/>',
    doc: 'PAGE<path d="M5.5 7h5M5.5 9h5M5.5 11h5M5.5 13h3" stroke="currentColor" stroke-width="1.1"/>',
    slide: 'PAGE<rect x="5.2" y="7.2" width="5.6" height="4" rx=".4" fill="none" stroke="currentColor" stroke-width="1.1"/>' +
      '<path d="M8 11.2v1.8" stroke="currentColor" stroke-width="1.1"/>',
    xml: 'PAGE<path d="M6.6 7.6L5 9.6l1.6 2M9.4 7.6l1.6 2-1.6 2" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round"/>',
    text: 'PAGE<path d="M5.5 7h5M5.5 9h5M5.5 11h3.5" stroke="currentColor" stroke-width="1.1"/>',
    archive: 'PAGE<path d="M7.5 2v1.2M8.5 3.4v1.2M7.5 4.8V6M8.5 6.2v1.2" stroke="currentColor" stroke-width="1"/>' +
      '<rect x="6.6" y="8" width="2.8" height="3.2" rx=".5" fill="none" stroke="currentColor" stroke-width="1"/>',
    points: 'PAGE<circle cx="6" cy="8" r=".9" fill="currentColor"/><circle cx="9.6" cy="7" r=".9" fill="currentColor"/><circle cx="8" cy="10.2" r=".9" fill="currentColor"/><circle cx="10.6" cy="11" r=".9" fill="currentColor"/><circle cx="5.8" cy="11.6" r=".9" fill="currentColor"/>',
    video: '<rect x="1.5" y="3" width="13" height="10" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M6.5 5.8v4.4L10.4 8z" fill="currentColor"/>',   // 【追加 0.525】
    audio: '<path d="M6 11.6V3.4l7-1.4v8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<ellipse cx="4.3" cy="11.8" rx="1.9" ry="1.5" fill="currentColor"/><ellipse cx="11.3" cy="10.2" rx="1.9" ry="1.5" fill="currentColor"/>',   // 【追加 0.740】音符
    other: 'PAGE',
    print: '<path d="M4.5 6V2.2h7V6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M4.5 11.5H2.6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10.8a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-1.9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M4.5 9.3h7v4.5h-7z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>',
    gear: '<circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
      '<path d="M8 1.6v1.9M8 12.5v1.9M1.6 8h1.9M12.5 8h1.9M3.5 3.5l1.3 1.3M11.2 11.2l1.3 1.3M3.5 12.5l1.3-1.3M11.2 4.8l1.3-1.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
      '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="1.2"/>'
  } as Record<string, string>,
  // 【追加 0.213】表示の回転 (左へ・右へ)。kindOf() は返さないので、ファイルの種類とは混ざらない
  ROT: '<path d="M3.2 9.2a5 5 0 1 0 1.5-4.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' +
    '<path d="M4.4 1.8v3.2h3.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  html(kind: string, label?: string) {
    if (kind === 'rotl' || kind === 'rotr') {
      return '<span class="qi qi-' + kind + '"' + (label ? ' role="img" aria-label="' + label + '"' : ' aria-hidden="true"') +
        '><svg viewBox="0 0 16 16" focusable="false"' + (kind === 'rotr' ? ' style="transform:scaleX(-1)"' : '') + '>' + Icons.ROT + '</svg></span>';
    }
    const k = Icons.SHAPES[kind] ? kind : 'other';
    const body = Icons.SHAPES[k].replace('PAGE', Icons.PAGE);
    return '<span class="qi qi-' + k + '"' + (label ? ' role="img" aria-label="' + label + '"' : ' aria-hidden="true"') +
      '><svg viewBox="0 0 16 16" focusable="false">' + body + '</svg></span>';
  },
  // ファイル名 (拡張子) から種類を決める
  kindOf(name: string | null | undefined) {
    const ext = fileExt(name);
    if (ext === 'xdw' || ext === 'xbd') return 'doc';   // 【追加 0.2662】DocuWorks は文書の印 (表示は画像と同じ道)
    if (FileTypeConfig.image.exts.includes(ext)) return 'photo';
    if (FileTypeConfig.cad.exts.includes(ext)) return 'cad';
    if (ext === 'pdf') return 'pdf';
    if (/^(xls|xlsx|xlsm|xlt|xltx|xltm|csv|tsv|tab|ods|ots|fods|dbf|mdb|accdb|mde|accde|accdr)$/.test(ext)) return 'sheet';   // 【変更 0.3501】Access も   // 【変更 0.947】dbf も   // 【変更 0.614】ods・ots・fods も
    if (/^(doc|docx|docm|dot|dotx|dotm|rtf|jtd|jtt|jttc|jtdc|odt|ott|fodt|mpp|mpt)$/.test(ext)) return 'doc';   // 【変更 0.3504】MS Project も   // 【変更 0.684】odt・ott・fodt も   // 【変更 0.247】一太郎も (0.406 .jtdc も)
    if (/^(ppt|pptx|pptm|pps|ppsx|ppsm|pot|potx|potm|odp|otp|fodp|odg|otg|fodg|vsdx|vsdm|vssx|vssm|vstx|vstm|vsd|vss|vst)$/.test(ext)) return 'slide';   // 【変更 0.3502】Visio も
    if (/^(odi|oti|fodi)$/.test(ext)) return 'photo';
    if (/^(odc|otc|fodc)$/.test(ext)) return 'sheet';   // 【追加 0.854】OpenDocument のグラフ
    if (ext === 'epub') return 'doc';   // 【追加 0.1140】
    if (/^(odf|fodf|odm|otm)$/.test(ext)) return 'doc';   // 【追加 0.855】OpenDocument の数式。【追加 0.856】マスター文書   // 【追加 0.824】OpenDocument の画像文書   // 【変更 0.824】odp・otp・fodp も
    if (/^(xml|dtd|xsl|xslt|xsd|kml|kmz|gml|saf)$/.test(ext)) return 'xml';   // 【変更 0.390】xslt・kml・gml も 【変更 0.575】kmz・saf も
    if (/^(zip|ifczip|lzh|lha|7z|rar|iso|udf|gz|tgz|tar)$/.test(ext)) return 'archive';   // 【変更 0.959】ifczip・lha・tgz も 【変更 0.4843】iso・udf
    if (FileTypeConfig.points.exts.includes(ext)) return 'points';   // 【追加 0.503】
    if (FileTypeConfig.video.exts.includes(ext)) return 'video';   // 【追加 0.525】
    if (FileTypeConfig.audio.exts.includes(ext)) return 'audio';   // 【追加 0.740】
    if (FileTypeConfig.text.exts.includes(ext)) return 'text';
    return 'other';
  }
};
// -------------------------------------------------------------------------------------------------
export function getFileCategory(ext: string) {
  for (const [type, config] of Object.entries(FileTypeConfig)) {
    if (config.exts.includes(ext)) return type;
  }
  return 'unsupported';
}
// -------------------------------------------------------------------------------------------------
export function findRecordNode(startNode: Node, folderName: string): ParentNode | null {
  let p = startNode.parentNode;
  let fileNode = null;
  for (let i = 0; i < 6; i++) {
    if (!p || p.nodeType !== 1) break;
    let nName = p.nodeName.toUpperCase();
    if (nName.includes("REC")) return p;
    if (nName.includes("FILE") || nName.includes("ファイル")) fileNode = p;
    const targetNames = [
      "ALIGNMENT_GEOMETRY", "BIMCIM", "BORING", "BRG", "B_CHECK", "B_DEVICE",
      "B_EXAM", "B_INST", "B_MANUAL", "B_SPC", "CHIKEI", "DATA", "DOC", "DOCUMENT",
      "DRA", "DRAWING", "FACILITY", "GEOLOGICAL", "ICON", "IMAGE", "INSPECT",
      "KASEN", "KITEN", "K_BOOK", "LANDSCAPING", "LOG", "MAINT", "MATERIAL",
      "MEET", "MODEL", "NNICT", "ORG", "OTHRS", "OTHRSOYO", "PHOTO", "PIC", "PLAN",
      "PROCESS", "REPORT", "REQUIREMENT", "REGISTER", "ROSEN", "SALVAGE",
      "SCHEDULE", "SGTN", "SIT", "STRUCTURAL_MODEL", "SUIJUN", "SURVEY", "TEST",
      "TS", "YOUCHI", "WORK"
    ];
    if (targetNames.includes(nName) || nName === folderName.toUpperCase()) {
      if (fileNode?.parentNode) return fileNode.parentNode;
      return p;
    }
    p = p.parentNode;
  }
  // 【変更 0.953】「…ファイル情報」が管理ファイルのいちばん外の要素のすぐ下にあるとき (REPORT.XML の 報告書ファイル情報) は、それ自身が
  // 1 件の記録。0.952 まではその親 (文書の全体) を返したので、報告書が 2 件以上あると、どのファイルにも全部の報告書の項目が付き、
  // ツリーの表題も別の報告書のものになった (0.952 のレビュー D-01)
  if (fileNode?.parentNode && fileNode.parentNode === (fileNode.ownerDocument && fileNode.ownerDocument.documentElement)) return fileNode as ParentNode;
  return fileNode ? fileNode.parentNode : startNode.parentNode;
}
// =================================================================================================
// 【v0.95】XML の分類項目からツリーの階層を作るための定義と抽出
//
// デジタル写真管理情報基準の「撮影工種区分」は
//   写真-大分類 → 写真区分 → 工種 → 種別 → 細別
// という入れ子になっている。このうち写真区分・工種・種別・細別は任意項目
// (基準表の「○」)なので、実データでは途中が空のことが多い。
// そのまま5階層掘ると「(未設定)」だらけになるため、
//   ・空の値は階層を作らずに詰める
//   ・値が1種類しかない階層は省く(optional 指定のもののみ)
// という方針でたたむ。
//
// タグ名は要領・ベンダによって日本語/ローマ字の揺れがあるため、
// 完全一致 → 部分一致 の順で拾う。葉要素だけを見るので、親要素の
// 「撮影工種区分」が「工種」に誤ヒットすることはない。
// =================================================================================================
// 【追加 0.333】型。分類の 1 階層 (tags は探すタグ名の候補) と、分類の定義
interface GroupLevel { name: string; optional?: boolean; showEmpty?: boolean; tags: string[]; }
export interface GroupSpec { label: string; folders: string[]; levels: GroupLevel[]; order: Record<string, string[]>; }
export const GROUP_SPECS: Record<string, GroupSpec> = {
  photo: {
    label: '写真',
    folders: ['photo'],
    levels: [
      // optional: 値が1種類しかなければこの階層自体を省く
      { name: '写真-大分類', optional: true, tags: ['写真-大分類', '写真大分類', 'PHOTO-CLASS', 'PHOTOCLASS'] },
      { name: '写真区分', tags: ['写真区分', 'PHOTO-DIVISION', 'PHOTODIVISION'] },
      { name: '工種', tags: ['工種', 'KOSHU', 'WORK-TYPE', 'WORKTYPE'] },
      { name: '種別', tags: ['種別', 'SYUBETU', 'SHUBETSU', 'TYPE-NAME'] },
      { name: '細別', tags: ['細別', 'SAIBETU', 'SAIBETSU', 'DETAIL-NAME'] }
    ],
    // 基準に載っている並び。50音順ではなくこの順に出す。
    order: {
      '写真区分': ['着手前及び完成写真', '施工状況写真', '安全管理写真', '使用材料写真',
        '品質管理写真', '出来形管理写真', '災害写真', '事故写真', 'その他']
    }
  },
  // 打合せ簿は実フォルダではなく MEET.XML の「打合せ簿種類」で分かれる。
  // 市販の電子納品ソフト(CALS Manager 等)の左ツリーと同じ見え方になる。
  meet: {
    label: '打合せ簿',
    folders: ['meet'],
    levels: [
      // showEmpty: 基準が値を列挙している階層なので、0 件の種類も並べる。
      // 「承諾は 0 件」自体が検査では情報になるため。
      { name: '打合せ簿種類', showEmpty: true, tags: ['打合せ簿種類', '打合せ簿種別', 'MEET-TYPE', 'MEETTYPE'] },
      { name: '管理区分', optional: true, tags: ['管理区分', 'KANRI-KUBUN'] }
    ],
    order: {
      '打合せ簿種類': ['指示', '承諾', '協議', '提出', '提示', '報告', '通知', 'その他']
    }
  },
  drawing: {
    label: '図面',
    folders: ['drawing', 'drawingf', 'drawings', 'draw'],
    levels: [
      { name: '図面種類', tags: ['図面種類', '図面種別', 'DRAWING-TYPE', 'DRAWINGTYPE'] },
      { name: '追加図面種類', optional: true, tags: ['追加図面種類', 'ADDITIONAL-DRAWING-TYPE'] },
      // 【修正 0.104】図面管理項目での名称は「対象工種」。写真の「工種」とは
      // 別の項目なので、階層名もそのとおりに出す (値がコードのとき前に付く)。
      { name: '対象工種', tags: ['対象工種', '工種', 'KOSHU', 'WORK-TYPE'] }
    ],
    order: {}
  },
  // 【追加 0.992】台帳 (REGISTER、R8.2)。台帳管理区分の大分類 → 小分類で分ける
  register: {
    label: '台帳',
    folders: ['register'],
    levels: [
      { name: '台帳管理区分-大分類', tags: ['台帳管理区分-大分類', '台帳管理区分大分類'] },
      { name: '台帳管理区分-小分類', optional: true, tags: ['台帳管理区分-小分類', '台帳管理区分小分類'] }
    ],
    order: {}
  }
};

// フォルダ名から適用する分類定義を選ぶ
export function groupSpecForFolder(folderName: string | null | undefined) {
  const f = String(folderName || '').toLowerCase();
  for (const key in GROUP_SPECS) {
    if (GROUP_SPECS[key].folders.includes(f)) return { key: key, spec: GROUP_SPECS[key] };
  }
  return null;
}

// 【性能改善 0.104】レコード配下の葉ノード列は、属性HTML・表題・分類パス・
// 管理項目一覧の 4〜5 か所で同じものを作り直していた。1 レコードにつき
// querySelectorAll を 5 回走らせることになり、写真 1 万枚規模では
// 読み込み時間に効く。レコードノードごとに 1 回だけ作って使い回す。
// WeakMap なので XML を捨てたときの解放を妨げない。
const recordLeafCache = new WeakMap<ParentNode, Element[]>();
export function recordLeaves(node: ParentNode | null): Element[] {
  if (!node) return [];
  let v = recordLeafCache.get(node);
  if (v === undefined) {
    v = Array.from(node.querySelectorAll('*')).filter(el => !el.firstElementChild);   // 【変更 0.2141】children を作らない
    recordLeafCache.set(node, v);
  }
  return v;
}
// タグ名の大文字化も、同じ葉に対して階層数×タグ候補数だけ繰り返していた。
// 葉の配列ごとに 1 回だけ作る (recordLeaves は同じ配列を返すのでヒットする)。
const upperNameCache = new WeakMap<Element[], string[]>();
function leafUpperNames(leaves: Element[]) {
  let u = upperNameCache.get(leaves);
  if (u === undefined) {
    u = leaves.map(l => l.nodeName.toUpperCase());
    upperNameCache.set(leaves, u);
  }
  return u;
}

// レコードから 1 階層分の値を取り出す (完全一致 → 部分一致)
function pickLevelValue(leaves: Element[], tags: string[]) {
  const names = leafUpperNames(leaves);
  for (const t of tags) {
    const up = t.toUpperCase();
    for (let i = 0; i < leaves.length; i++) {
      if (names[i] === up) {
        const v = leaves[i].textContent.trim().replaceAll(' ', ' ');
        if (v) return v;
      }
    }
  }
  // 部分一致は誤ヒットしやすいので、タグ名が短いものを優先する
  let best = null;
  for (const t of tags) {
    const up = t.toUpperCase();
    for (let i = 0; i < leaves.length; i++) {
      const nn = names[i];
      if (nn !== up && nn.includes(up)) {
        const v = leaves[i].textContent.trim().replaceAll(' ', ' ');
        if (v && (!best || nn.length < best.len)) best = { val: v, len: nn.length };
      }
    }
  }
  return best ? best.val : '';
}

// レコード 1 件から分類パスを作る。空の階層は詰める。
export function extractGroupPath(recordNode: ParentNode | null, folderName: string) {
  if (!recordNode) return null;
  let hit = groupSpecForFolder(folderName);
  const leaves = recordLeaves(recordNode);
  const run = (key: string, spec: GroupSpec) => {
    const vals = spec.levels.map(lv => pickLevelValue(leaves, lv.tags));
    return vals.some(v => v) ? { key: key, values: vals } : null;
  };
  if (hit) {
    const r = run(hit.key, hit.spec);
    if (r) return r;
  }
  // フォルダ名で決まらない場合 (要領外の構成) は全定義を試す
  for (const key in GROUP_SPECS) {
    if (hit && key === hit.key) continue;
    const r = run(key, GROUP_SPECS[key]);
    if (r) return r;
  }
  return null;
}

// 【追加 0.557】管理ファイルの葉が、成果品の中のファイルを指すものか (図面ファイル名・写真ファイル名・打合せ簿オリジナルファイル名など)。
// 日本語名は除く。参考図は参考図の知らせ (refMissing) が数えるので除く
export function namesDeliveredFile(tag: string, value: string) {
  return /ファイル名$/.test(tag) && !/日本語名|参考/.test(tag) && /\.[A-Za-z0-9]{1,5}$/.test(value);
}
// -------------------------------------------------------------------------------------------------
// 【変更 0.449】管理ファイルの項目を、まずデータ (RecordItem の並び) として取り出し、属性の欄の HTML・管理項目一覧表の
// [タグ名, 値]・参考図の一覧は、そこから作る。0.448 までは extractAttributesHtml (HTML)・extractRecordFields (一覧表)・
// delivery/folder-scan (参考図) が、それぞれ同じ葉をたどって別々に作っていた。並び・中身は 0.448 までと同じ。
/** 管理ファイルの 1 件の項目 (tag: 要素の名前、value: 値、isRef: 参考図など、別のファイルを指す値) 【追加 0.449】 */
export interface RecordItem { tag: string; value: string; isRef: boolean; group?: string; }   // 【追加 0.1042】group: 全体情報の中のまとまりの名前
// 1 件分の要素の葉を、出てくる順に取り出す。空の値は飛ばす。同じ名前の項目もそのまま並べる
export function extractRecordItems(recordNode: ParentNode | null, actualFileName: string): RecordItem[] {
  const out: RecordItem[] = [];
  for (const leaf of recordLeaves(recordNode)) {
    const val = (leaf.textContent || '').trim().replaceAll(' ', ' ');
    if (!val) continue;
    const upperNodeName = leaf.nodeName.toUpperCase();
    const pName = leaf.parentNode ? leaf.parentNode.nodeName.toUpperCase() : "";
    let isRef = false;
    // 【変更 0.953】別のファイルを指す値とするのは、拡張子で終わる値だけ。日本語名・タイトルの項目は、ファイルの名前ではないので除く。
    // 0.952 までは「.」を含むだけで参考図とみなし、「No.5 付近 位置図」のような題や「位置図.JPG」と書いた日本語名を
    // 「成果品に含まれていない参考図」と知らせた (0.952 のレビュー D-02)
    if (/\.[A-Za-z0-9]{1,5}$/.test(val) && val.toLowerCase() !== actualFileName.toLowerCase() && !/日本語名|タイトル|JPN|TITLE/.test(upperNodeName)) {
      if (upperNodeName.includes('REF') || upperNodeName.includes('参考') || pName.includes('REF') || pName.includes('参考')) {
        isRef = true;
      }
    }
    out.push({ tag: leaf.nodeName, value: val, isRef });
  }
  return out;
}
// 【追加 0.1043】管理ファイルのコードの値に添える意味 (使う人の目で通しで使った確認_1011 の #4)。表は要領の記入説明から起こした
//   (測地系・現道-旧道区分・左右岸上下線コード は工事完成図書の電子納品等要領、代表写真・提出頻度写真 はデジタル写真管理情報基準)。
//   左右岸上下線コード は河川 (01〜03) と道路 (10〜30) で番号が分かれている。表に無い値・コードでない値には何も添えない
const CODE_MEANINGS: Record<string, Record<string, string>> = {
  // 【追加 0.1099】03 = JGD2024 (工事完成図書の電子納品等要領・CAD 製図基準 R7.12。測地成果 2024)。0.1098 までは 03 に何も添えなかった
  // 【変更 0.1107】R8.2 の要領 (土木設計業務等の電子納品要領 R8.2 の記入説明で確かめた) で JGD2024 の「03」と、施設情報の「対象施設なし」の「99」が加わった
  '測地系': { '00': '日本測地系', '01': '世界測地系 JGD2000', '02': '世界測地系 JGD2011', '03': '世界測地系 JGD2024', '99': '対象施設なし' },
  '現道-旧道区分': { '0': '未調査', '1': '現道', '2': '旧道', '3': '新道' },
  '左右岸上下線コード': { '00': '不明', '01': '左岸', '02': '右岸', '03': '中州', '10': '上り線', '20': '下り線', '30': '上下線共通', '99': 'その他' },
  '代表写真': { '0': '代表写真でない', '1': '代表写真' },
  '提出頻度写真': { '0': '提出頻度写真でない', '1': '提出頻度写真' }
};
export function codeMeaning(tag: string, value: string): string {
  if (tag === '試験コード') return soilTestName(value);   // 【追加 0.1192】地質の GRNDTST.XML (要領 R8.2 の表 4-2〜4-6)
  const t = CODE_MEANINGS[tag];
  if (t) return t[value.trim()] || '';
  // 境界座標は度・分・秒を並べた数 (経度は度 3 桁、緯度は度 2〜3 桁。先頭の 0 を 1 つ多く書く例もある)
  const m = /^境界座標(経度|緯度)$/.test(tag.replace(/^(東|西|南|北)側/, '')) ? /^(-?)(\d{1,4})(\d{2})(\d{2})$/.exec(value.trim()) : null;
  if (m && Number(m[3]) < 60 && Number(m[4]) < 60) return m[1] + Number(m[2]) + '°' + m[3] + '′' + m[4] + '″';
  return '';
}
function codeNote(tag: string, value: string): string {
  const c = codeMeaning(tag, value);
  return c ? ' <span class="attr-code">(' + escapeHtml(c) + ')</span>' : '';
}
// 属性の欄の HTML (参考図は開くボタンにする)
export function recordItemsHtml(actualFileName: string, items: RecordItem[]) {
  let html = `<div class="attr-row attr-header">属性情報: ${escapeHtml(actualFileName)}</div>`;
  for (const it of items) {
    if (it.isRef) {
      html += `<div class="attr-row"><span class="attr-tag">${escapeHtml(it.tag)}</span> <button class="ref-jump-btn" data-filename="${escapeHtml(it.value)}">🗺️ ${escapeHtml(it.value)} を開く</button></div>`;
    } else {
      html += `<div class="attr-row"><span class="attr-tag">${escapeHtml(it.tag)}</span> ${escapeHtml(it.value)}${codeNote(it.tag, it.value)}</div>`;
    }
  }
  return html;
}
// 【v0.98】管理項目一覧表のための [タグ名, 値] の並び。
// 同じタグが複数回出てくる場合(参考図など)は「タグ名(2)」として区別する。項目が無ければ null
export function recordFieldsOf(items: RecordItem[]): [string, string][] | null {
  const out: [string, string][] = [];
  const seen = new Map<string, number>();
  for (const it of items) {
    const n = (seen.get(it.tag) || 0) + 1;
    seen.set(it.tag, n);
    out.push([n > 1 ? it.tag + '(' + n + ')' : it.tag, it.value]);
  }
  return out.length ? out : null;
}
export function extractAttributesHtml(recordNode: ParentNode | null, actualFileName: string) {
  if (!recordNode) return "";
  return recordItemsHtml(actualFileName, extractRecordItems(recordNode, actualFileName));
}
// -------------------------------------------------------------------------------------------------
// 【v0.98】管理項目一覧表のために、レコードを [タグ名, 値] の配列で取り出す (【変更 0.449】recordFieldsOf で作る)
export function extractRecordFields(recordNode: ParentNode | null) {
  if (!recordNode) return null;
  return recordFieldsOf(extractRecordItems(recordNode, ''));
}
// -------------------------------------------------------------------------------------------------
// 【変更 0.449】フォルダの管理ファイル (INDEX_ 以外の XML) の、記録の外の項目もデータとして取り出してから HTML にする
// 【変更 0.1042】deep (INDEX_C・INDEX_D など成果品全体の管理ファイル) のときは深さで切らず、ルートの子の段 (基礎情報・工事件名等…) より下の
//   まとまり (工種-工法型式・水系-路線情報 › 測点情報 など) の名前を group に入れる。同じ名前のまとまりが並ぶときは (1)・(2) と番号を付ける。
//   0.1041 までは 3 段目より深い葉を捨てたので、全体情報に測点情報・距離標情報が出ず、工種-工法型式を並べると工種・工法型式が
//   どの組のものか分からなかった (使う人の目で通しで使った確認_1011 の #3)。フォルダの管理ファイル (PHOTO.XML など) は今までどおり 2 段まで
// 【変更 0.2141】フォルダの管理ファイル (deep でない) は、ファイル 1 つ分の記録 (写真情報・図面情報・打合せ簿情報など、2 段までの葉に
//   納めたファイルの名前 (namesDeliveredFile) があるルートの子) の葉を入れない (folderShallowLeaves)。0.2140 までは名前に REC・FILE を含む
//   記録しか見分けず、PHOTO フォルダの情報に写真 1 枚ごとの シリアル番号・写真ファイル名・工種… が全部並んだ (写真 3,000 枚で 3 万行。
//   3 万枚では 39 万行で、PHOTO フォルダを選ぶと属性の欄が固まり、ツリーの行の説明にも同じ HTML を持った)。44 回目のレビュー
export function extractFolderItems(xmlDoc: Document, deep = false): RecordItem[] {
  let root = xmlDoc.documentElement;
  const leaves = !deep ? folderShallowLeaves(root) : Array.from(root.querySelectorAll('*')).filter((el: any) => {
    if (el.firstElementChild) return false;   // 【変更 0.2141】children を作らない
    let p = el.parentNode;
    let depth = 0;
    while (p && p !== root) {
      depth++;
      if (p.nodeName.toUpperCase().includes('REC') || p.nodeName.toUpperCase() === 'FILE') return false;
      p = p.parentNode;
    }
    if (depth > 2 && !deep) return false;
    return true;
  });
  // 【変更 0.3851】まとまりの名前を要素ごとに覚える (0.3841 までは葉ごとに親の子を全部並べ直したので、同じ名前のまとまりが n 個並ぶと n² 回)
  const names = new Map<Element, string>();
  const blockName = (el: Element) => {
    let got = names.get(el);
    if (got === undefined) {
      const par = el.parentElement;
      const same = par ? Array.from(par.children).filter(c => c.nodeName === el.nodeName) : [el];
      same.forEach((c, i) => names.set(c, same.length > 1 ? c.nodeName + ' (' + (i + 1) + ')' : c.nodeName));
      got = names.get(el)!;
    }
    return got;
  };
  const out: RecordItem[] = [];
  for (let leaf of leaves) {
    let val = (leaf.textContent || '').trim().replaceAll(' ', ' ');
    if (!val) continue;
    const it: RecordItem = { tag: leaf.nodeName, value: val, isRef: false };
    if (deep) {
      const chain: string[] = [];
      for (let p = leaf.parentElement; p?.parentElement && p.parentElement !== root; p = p.parentElement) chain.unshift(blockName(p));
      if (chain.length) it.group = chain.join(' › ');
    }
    out.push(it);
  }
  return out;
}
/** 【追加 0.2141】フォルダの管理ファイルの、記録の外で深さ 2 までの葉 (根との間の要素が 2 つまで。名前に REC を含む要素・FILE の下は見ない)。
 *  ルートの子ごとに見て、その中の葉に納めたファイルの名前があれば、ファイルの記録として全部を除く。順は文書の順 */
export function folderShallowLeaves(root: Element): Element[] {
  const out: Element[] = [];
  for (let top: Element | null = root.firstElementChild; top; top = top.nextElementSibling) {
    const block: Element[] = [];
    let record = false;
    const visit = (el: Element, depth: number) => {   // depth: 根と el の間の要素の数
      if (!el.firstElementChild) {
        block.push(el);
        if (!record && /ファイル名$/.test(el.nodeName) && namesDeliveredFile(el.nodeName, (el.textContent || '').trim())) record = true;
        return;
      }
      const n = el.nodeName.toUpperCase();
      if (n.includes('REC') || n === 'FILE' || depth >= 2) return;
      for (let c: Element | null = el.firstElementChild; c; c = c.nextElementSibling) visit(c, depth + 1);
    };
    visit(top, 0);
    if (!record) for (const el of block) out.push(el);
  }
  return out;
}
// 【変更 0.3851】出す行は FOLDER_INFO_ROWS まで (残りは数だけ)。管理ファイルの無い成果品でルート直下のデータの XML (20 万項目) が
//   全体情報の元になると、属性の欄の HTML の消毒だけで 3 秒止まった (58 回目のレビュー)。項目 (データ) は全部残す
export function folderItemsHtml(folderName: string, items: RecordItem[]) {
  let html = `<div class="attr-row attr-header">フォルダ情報: ${escapeHtml(folderName)}</div>`;
  let group: string | undefined;
  const shown = items.length > FOLDER_INFO_ROWS ? items.slice(0, FOLDER_INFO_ROWS) : items;
  for (const it of shown) {
    // 【追加 0.1042】まとまり (工種-工法型式 (1) など) が変わるところに小見出しを入れ、その中の項目は字下げする
    if (it.group !== group) { group = it.group; if (group) html += `<div class="attr-row attr-subhead">${escapeHtml(group)}</div>`; }
    html += `<div class="attr-row${it.group ? ' attr-sub' : ''}"><span class="attr-tag">${escapeHtml(it.tag)}</span> ${escapeHtml(it.value)}${codeNote(it.tag, it.value)}</div>`;
  }
  if (shown.length < items.length) html += `<div class="attr-row attr-note">ほか ${(items.length - shown.length).toLocaleString('ja-JP')} 項目 (多いので略しました)</div>`;
  return html;
}
// 【削除 0.1012】extractFolderAttributesHtml (どこからも呼ばない。folderItemsHtml と extractFolderItems を直に使う)
// 【追加 0.1042】管理ファイルに書かれたフォルダ名を、開いたフォルダからの道筋 (小文字、/ 区切り) にする (#14)。
//   xmlPath は管理ファイルの customPath (先頭は開いたフォルダの名前)。name は書かれた値を小文字にしたもの
export function scopedFolderKey(xmlPath: string, name: string): string {
  const dir = xmlPath.split('/').filter(p => p !== '').slice(1, -1).map(p => p.toLowerCase());
  const n = name.replace(/^\.?\/+/, '').replace(/\/+$/, '');
  if (!dir.length) return n;
  const own = dir[dir.length - 1];
  if (n === own || n.startsWith(own + '/')) return dir.slice(0, -1).concat(n).join('/');
  return dir.concat(n).join('/');
}
// 【追加 0.1048】成果品の合計の大きさ (【変更 0.2011】sizeText は common/size-text に移した) と、1 枚に収まる媒体 (使う人の目で通しで使った確認_1011 の #16)。受注者が納める媒体を選ぶときの目安
//   容量は書き込める大きさの公称 (CD-R 700 MB = 737,280,000 バイト、DVD-R 4.7 GB = 4,707,319,808 バイト、BD-R 25 GB = 25,025,314,816 バイト)
export const MEDIA: [string, number][] = [['CD-R (700 MB)', 737280000], ['DVD-R (4.7 GB)', 4707319808], ['BD-R (25 GB)', 25025314816], ['BD-R DL (50 GB)', 50050629632]];
export function sizeSummaryHtml(total: number, n: number): string {
  const fit = MEDIA.find(([, cap]) => total <= cap);
  return '<div class="attr-row"><span class="attr-tag">合計の大きさ</span> ' + escapeHtml(sizeText(total)) + ' (' + n.toLocaleString('ja-JP') + ' ファイル、' + total.toLocaleString('ja-JP') + ' バイト)</div>' +
    '<div class="attr-row"><span class="attr-tag">収まる媒体</span> ' + escapeHtml(fit ? fit[0] + ' 1 枚' : '1 枚に収まりません (分けて納めるか、発注者と協議)') + '</div>';
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.557】1 つの記録に同じ形の塊がいくつもあるとき (打合せ簿のオリジナルファイル情報など)、ほかのファイルの塊の葉を除く。
// 0.552 までは記録の葉を前から見ていたので、2 つ目以降のファイルにも 1 つ目の日本語名と内容が付いていた
function ownLeaves(recordNode: ParentNode, actualFileName: string) {
  const leaves = recordLeaves(recordNode);
  const self = leaves.find(l => (l.textContent || '').trim() === actualFileName);
  const own = self ? self.parentNode as Element | null : null;
  if (!own || own === recordNode || !own.parentNode) return leaves;
  const others = Array.from(own.parentNode.children).filter(c => c !== own && c.nodeName === own.nodeName);
  return others.length ? leaves.filter(l => !others.some(o => o.contains(l))) : leaves;
}
// 管理ファイルの記録から、ツリーに出す名前 (表題・図面名など日本語の名前) を選ぶ
export function extractSmartLabel(recordNode: ParentNode | null, actualFileName: string) {
  if (!recordNode) return null;
  let leaves = ownLeaves(recordNode, actualFileName);
  // 【追加 0.953】記録の中の、ほかのファイルを名指しする塊 (報告書の中の 報告書オリジナルファイル情報 など) の葉は、このファイルの表題に
  // 使わない。自分の塊に日本語名があれば、それを先に使う (0.952 のレビュー D-01)
  const selfLeaf = leaves.find(l => (l.textContent || '').trim() === actualFileName);
  const ownBlock = selfLeaf ? selfLeaf.parentNode as Element | null : null;
  const foreign = new Set<Node>();
  for (const l of leaves) {
    const v = (l.textContent || '').trim(), par = l.parentNode;
    if (par && par !== recordNode && par !== ownBlock && v !== actualFileName && namesDeliveredFile(l.nodeName, v) && !(selfLeaf && par.contains(selfLeaf))) foreign.add(par);
  }
  if (foreign.size) leaves = leaves.filter(l => { for (const f of foreign) if (f.contains(l)) return false; return true; });
  const typeTags = ["CLASS", "TYPE", "種類", "区分", "工種"];
  const titleTags = ["TITLE", "名称", "タイトル", "DRAWING", "図面", "SUBJECT", "被写体", "件名", "品名", "報告書名"];   // 【変更 0.953】報告書名 (D-01)
  const jpnNameTags = ["JPN", "日本語名"];
  const contTags = ["CONT", "内容", "DESC", "説明", "概要", "副題"];   // 【変更 0.953】報告書副題 (同じ報告書名の「本編」「数量計算編」を見分ける。D-01)
  let foundType = "";
  let foundTitle = "";
  let foundJpnName = "";
  let foundCont = "";
  if (ownBlock && ownBlock !== recordNode) {
    for (const leaf of leaves) {
      if (leaf.parentNode !== ownBlock) continue;
      const v = (leaf.textContent || '').trim().replaceAll(' ', ' ');
      if (v && v !== actualFileName && leaf.nodeName.includes('日本語名') && !leaf.nodeName.includes('参考')) { foundJpnName = v; break; }
    }
  }
  for (let leaf of leaves) {
    let nName = leaf.nodeName.toUpperCase();
    let val = leaf.textContent.trim().replaceAll(' ', ' ');
    if (!val || val === actualFileName) continue;
    let lowerVal = val.toLowerCase();
    const exts = ['tif', 'tiff', 'jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp',
      'webp', 'gif', 'png', 'apng', 'svg', 'svgz', 'bmp', 'ico', 'cur', 'jxl',
      'heic', 'heif', 'heifs', 'heics', 'avci', 'avcs', 'hif', 'avif', 'jp2', 'j2k', 'j2c', 'jpx', 'jpf', 'jpc',   // 【変更 0.606】
      'jxr', 'hdp', 'wdp',   // 【追加 0.736】
      '.pdf', '.sfc', '.sxf', '.p21', '.dxf', '.dwg', '.jww', 'jwc', '.jws', '.jwk', '.dgn', '.dwf', '.dwfx'
    ];
    if (exts.some(ext => lowerVal.endsWith(ext))) continue;
    if (!foundType && typeTags.some(t => nName.includes(t))) {
      foundType = val;
      continue;
    }
    // 【変更 0.953】参考図の日本語名 (写真の 付加情報 の 参考図ファイル日本語名) は、写真そのものの名前ではないので使わない (0.952 のレビュー D-04)
    if (jpnNameTags.some(t => nName.includes(t)) && (nName.includes('参考') || nName.includes('REF'))) continue;
    if (!foundJpnName && jpnNameTags.some(t => nName.includes(t))) {
      foundJpnName = val;
      continue;
    }
    if (!foundTitle && (titleTags.some(t => nName.includes(t)) || (nName.includes("NAME") && !nName.includes("FILE_NAME") && !nName.includes("DIR_NAME")))) {
      foundTitle = val;
      continue;
    }
    if (!foundCont && contTags.some(t => nName.includes(t))) {
      foundCont = val;
      continue;
    }
  }
  let descParts = [];
  if (foundTitle) descParts.push(foundTitle);
  if (foundJpnName && !descParts.includes(foundJpnName)) descParts.push(foundJpnName);
  if (foundCont && !descParts.includes(foundCont)) descParts.push(foundCont);
  const title = descParts.join("：");
  // 【v1.00】種類と表題を分けて返す。呼び出し側で使い分けるため。
  //   ・ツリー(フォルダ表示)      … [種類] 表題
  //   ・ツリー(分類表示)          … 表題だけ (種類は親ノードが示している)
  //   ・サムネイルのキャプション  … 表題だけ (幅が狭い)
  return { type: foundType, title: title,
    full: (foundType ? '[' + foundType + ']' : '') + (foundType && title ? ' ' : '') + title };
}
