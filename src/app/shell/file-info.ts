// ファイルの属性の欄 (FileInfo)。【変更 0.450】0.449 まで同じファイルにあった Exif・Svgz・SvgLayers は、
// formats/image/exif・formats/image/svgz・formats/image/svg-layers に分けた (中身は変えずに移した)。
import { dviHead, dviMade } from '../formats/tex/dvi-view';   // 【追加 0.12371】
import { errMessage, failText } from '../../common/errors';   // 【追加 0.3751】
import { XdwPage, XdwPager } from '../formats/xdw/xdw-view';   // 【追加 0.2662】
import { xdwInfo } from '../formats/xdw/xdw-read';   // 【追加 0.2662】
import { DjvuPage, DjvuPager } from '../formats/djvu/djvu-view';   // 【追加 0.12341】
import { devLog } from '../../common/ignore';   // 【追加 0.562】
import { MDB_TABLE_CELLS } from '../../common/limits';   // 【追加 0.3501】
import { ZIP_OTHER_METHODS, ZipReader } from '../../common/archive/zip';   // 【追加 0.704】【変更 0.12102】
import { bomEncoding, detectTextEncoding, encodingDisplayName, trimUtf8Tail, xmlDeclRawEncoding } from '../../common/text/encoding';   // 【追加 0.850】【変更 0.2501】推し量りの本体も
import { SxfZipReader } from '../../cad-engine/index';   // 【変更 0.10994】SxfFeatureParser (HEADER の文字の戻し) は部品の中に
import { escapeHtml, safeSanitize } from '../base/prelude';
import { fileOf } from '../base/file-rec';
import { OfficeView } from '../formats/office/office-view';
import { TextView } from '../formats/text/text-view';
import { VideoView, formatDuration } from '../formats/media/video-view';   // 【追加 0.525】
import { AudioView } from '../formats/media/audio-view';   // 【追加 0.740】
import { AudioTags } from '../formats/media/audio-tags';   // 【追加 0.6072】
import { EpubView } from '../formats/ebook/epub-view';   // 【追加 0.1140】
import { FileTypeConfig } from '../delivery/file-kinds';
import { PdfMetadata } from '../formats/pdf/pdf-meta';
import { PhotoAuth } from '../delivery/photo-auth';
import { Chalkboard } from '../delivery/chalkboard-view';   // 【追加 0.1070】
import { TiffPager } from '../formats/image/tiff-pager';
import { StatusBar } from './status-bar';
import type { FileRec } from '../base/file-rec';
import type { OfficeInfo } from '../formats/office/office-view';
import { DataTree } from '../formats/data/data-tree';
import { Exif } from '../formats/image/exif';
import { MetaImg } from '../formats/image/metafile-view';   // 【追加 0.12401】
import { Svgz } from '../formats/image/svgz';
import { Jpx } from '../formats/image/jpx';   // 【追加 0.606】
import { JxlJxr, sniffJxlJxr } from '../formats/image/jxl-jxr';   // 【追加 0.736】
import { ImageEntry } from '../formats/image/image-entry';   // 【追加 0.802】
import { GeoMap } from '../formats/geo/geo-map';
import { Pdf3d } from '../formats/pdf/pdf-3d';   // 【追加 0.575】
import { FormatId } from '../delivery/format-id';   // 【追加 0.842】
import { PdfFacts } from '../formats/pdf/pdf-facts';   // 【追加 0.843】
import { CAD_FOLDER, cadNameLabel } from '../../common/delivery/cad-name';   // 【追加 0.1190】
import { bytesText, mbText } from '../../common/size-text';   // 【追加 0.2011】【変更 0.2501】mbText も
import { TEXT_SNIFF_BYTES } from '../../common/limits';   // 【追加 0.2501】
import { isTiffRouteName, jbigKind } from '../../tiff/jbig-file';   // 【追加 0.12361】
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
import { takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.10994】
// 【追加 0.10994】形式ごとの頭の読み (正規表現・バイトの並び) は rust/kernels の file_head.rs に移した。ここは行と HTML を作るだけ。
// 0.10993 までの TypeScript は tests/unit/ref/file-info-10994/file-info.ts
function fileHead<T>(kind: number, u8: Uint8Array, mode = 0): T {
  return withKernels((k, put) => { k.file_head(kind, put(u8).ptr, u8.length, mode); return JSON.parse(new TextDecoder().decode(takeResult(k))) as T; });
}
export const FileInfo = {
  /* 【変更 0.2011】common/size-text の bytesText を使う (1 GB 以上は GB) */
  fmt(bytes: number) { return bytesText(bytes); },
  // 【追加 0.257】一太郎の「シート」と数の行 (0.253・0.249 の行を切り出した)。シートを切り替えたときは
  // replaceJtdRows で、属性の中のこの行だけを差し替える (Claude のコードレビュー_0256 の C2。0.256 は開いたときのまま)
  JTD_TAGS: ['シート', '文字数', 'ルビ', '表', '改ページ', '文字のある枠', '画像', '文字枠・図形'],
  // 一太郎の情報の行 (シート・文字数・ルビ・表・改ページ・枠・画像) を作る
  jtdRows(c: OfficeInfo) {
    let html = '';
    if (c.jtdSheets && c.jtdSheets.length > 1) {   // 【追加 0.253】シート
      const k = c.jtdCurrent || 0;
      html += FileInfo.row('シート', c.jtdSheets.length + ' 枚中 ' + (k + 1) + ' 枚目「' + c.jtdSheets[k] + '」' +
        (k === c.jtdActive ? ' (一太郎で開いたときのシート)' : ' (一太郎で開いたときは ' + ((c.jtdActive || 0) + 1) + ' 枚目「' + c.jtdSheets[c.jtdActive || 0] + '」)'));
    }
    if (c.stats) {   // 【追加 0.249】jtdviewer.html の「文書の情報」に合わせる
      const st = c.stats, nf = (v: unknown) => Number(v || 0).toLocaleString('ja-JP');
      html += FileInfo.row('文字数', nf(st.chars) + ' 字 (空白を除く本文)');
      html += FileInfo.row('ルビ', nf(st.ruby) + ' 箇所');
      html += FileInfo.row('表', nf(st.tables) + ' 個');
      html += FileInfo.row('改ページ', nf(st.pageBreaks) + ' 箇所');
      html += FileInfo.row('文字のある枠', nf(st.boxes) + ' 個');
      html += FileInfo.row('画像', nf(st.images) + ' 枚' + (st.placed ? ' (うち本文の位置 ' + nf(st.placed) + ' 枚)' : '') +   // 【追加 0.252】(0.254 本文の位置)
        (st.unsupported ? '、表示できない埋め込み ' + nf(st.unsupported) + ' 個' : ''));
      if (st.vectors) html += FileInfo.row('文字枠・図形', nf(st.vectors) + ' 個 (本文の後ろに一覧。位置は再現しない)');   // 【追加 0.255】
    }
    return html;
  },
  replaceJtdRows(c: OfficeInfo) {   // 一太郎の情報の行を、読み終えた値で書き直す
    const attrEl = document.getElementById('overlay-attr');
    if (!attrEl || !c || c.format !== 'jtd') return;
    // 属性の行の名前の字
    const tagOf = (r: Element) => { const t = r.querySelector('.attr-tag'); return t ? t.textContent : ''; };
    const rows = Array.from(attrEl.children).filter(r => r.classList.contains('attr-row'));
    const k = rows.findIndex(r => tagOf(r) === '表示の範囲');   // 一太郎の行はこの行の直後に並ぶ
    if (k < 0) return;
    const old: Element[] = [];
    for (let j = k + 1; j < rows.length && FileInfo.JTD_TAGS.includes(tagOf(rows[j])); j++) old.push(rows[j]);
    rows[k].insertAdjacentHTML('afterend', safeSanitize(FileInfo.jtdRows(c)));
    old.forEach(r => r.remove());
  },
  // 【追加 0.1190】図面の名前の行 (SXF と、図面のフォルダの TIF・JPG)。地質 (BORING の下) は地質の図面種類の表を先に引く
  cadNameRow(fileData: FileRec, rasterOnly = false) {
    const f = fileData.file as (File & { customPath?: string }) | null;
    const path = (f && (f.customPath || f.webkitRelativePath)) || '';
    if (rasterOnly && !path.split('/').slice(0, -1).some(s => CAD_FOLDER.test(s))) return '';
    const label = cadNameLabel(fileData.name, /(^|\/)BORING\//i.test(path));
    return label ? FileInfo.row('図面の名前', label) : '';
  },
  row(tag: string, val: unknown) {   // 情報の行の HTML (値が無ければ空)
    if (val === undefined || val === null || val === '') return '';
    return `<div class="attr-row"><span class="attr-tag">${escapeHtml(String(tag))}</span> ${escapeHtml(String(val))}</div>`;
  },
  async head(file: Blob, n: number) {   // ファイルの頭 n バイト
    return new Uint8Array(await file.slice(0, n).arrayBuffer());
  },
  ascii(u8: Uint8Array, from: number, len: number) {   // from から len バイトを字にする
    let s = '';
    for (let i = from; i < Math.min(u8.length, from + len); i++) s += String.fromCharCode(u8[i]);
    return s;
  },
  // 【追加】バイナリDXFのヘッダから $ACADVER の値(AC1032 等)を取り出す。先頭 22 バイトのシグネチャの後の 0/SECTION, 2/HEADER, 9/$ACADVER, 1/<版> の並びだけを辿る。
  // 想定と違う並びなら null。【変更 0.10994】読みは rust/kernels の file_head.rs (kind 0)
  binaryDxfAcadVer(u8: Uint8Array) {
    return fileHead<{ bin: boolean; ver: string | null }>(0, u8, 1).ver;   // mode 1 = 先頭の印を見ずにバイナリとして辿る (前と同じ)
  },
  // ---- 文字コードの推定 ------------------------------------------------------------------
  // 【変更 0.2501】読むときと同じ common/text-encoding の detectTextEncoding で見て、理由を添える (P1・E2)。0.2500 までは別の作りで、
  // 宣言の外の「encoding="…"」も拾い (.NET の書いた Shift_JIS に「utf-16 (宣言)」と出た)、EUC-JP を Shift_JIS、JIS を ASCII と出した。
  // whole はファイル全体の大きさ (u8 が先頭だけのとき、ASCII だけなら「先頭の n」と断る)
  detectCharset(u8: Uint8Array, whole = u8.length) {
    const bom = bomEncoding(u8);   // 【変更 0.850】BOM の確かめは common/text-encoding に (N4)
    if (bom) return ({ 'utf-8': 'UTF-8 (BOM付き)', 'utf-16le': 'UTF-16LE (BOM付き)', 'utf-16be': 'UTF-16BE (BOM付き)' } as const)[bom];
    // 先頭だけのときは、最後の改行までで見る (切った所の字の欠けを「読めない所」と数えない)
    const k = whole > u8.length ? u8.lastIndexOf(0x0A) : -1;
    const g = detectTextEncoding(k > 0 ? u8.subarray(0, k + 1) : trimUtf8Tail(u8));
    if (g.ascii) return 'ASCII' + (whole > u8.length ? ' (先頭 ' + mbText(u8.length) + ' に ASCII の外の字なし)' : '');
    const name = encodingDisplayName(g.enc);
    if (g.why === 'XML の宣言') return name + ' (宣言)';
    if (g.why === 'BOM') return name + ' (BOM付き)';
    // 宣言があるのに使わなかった (UTF-16 と書いた 1 バイトの字の宣言・知らない名前)
    const decl = xmlDeclRawEncoding(FileInfo.ascii(u8, 0, 1024));
    const note = decl ? '。宣言の ' + decl + ' は中身と合わないので使わない' : '';
    return name + '(' + g.why + note + ')';
  },
  // ---- 形式ごとの情報 --------------------------------------------------------------------
  async describeFormat(fileData: FileRec) {
    const file = fileOf(fileData);
    const ext = fileExt(fileData.name);
    const u8 = await FileInfo.head(file, 4096);
    let html = '';
    if (ext === 'dxf') {
      // 【変更 0.10994】種別と $ACADVER は部品 (アスキーは Shift_JIS で読んで $ACADVER の後の 1 の値、バイナリは binaryDxfAcadVer と同じ)
      const h = fileHead<{ bin: boolean; ver: string | null }>(0, u8);
      html += FileInfo.row('形式', 'DXF(Drawing Exchange Format)');
      html += FileInfo.row('DXF種別', h.bin ? 'バイナリDXF' : 'アスキーDXF');
      if (h.ver) html += FileInfo.row('$ACADVER', h.ver + ' (' + FileInfo.acadVer(h.ver) + ')');
      if (!h.bin) html += FileInfo.row('文字コード', FileInfo.detectCharset(u8, file.size));   // 【変更 0.2501】先頭 4 KB だけと断る
    } else if (ext === 'dwg') {
      const ver = fileHead<{ ver: string }>(1, u8).ver;   // 【変更 0.1167】「AC1.2」は 5 文字 (先頭 6 バイトの NUL の前まで)【変更 0.10994】部品で
      html += FileInfo.row('形式', 'DWG (AutoCAD 図面)');
      html += FileInfo.row('バージョン', ver + ' (' + FileInfo.acadVer(ver) + ')');
    } else if (ext === 'dwf' || ext === 'dwfx' || ext === 'w2d') {
      // 【追加 0.586】先頭のバイトで見分ける
      const h = fileHead<{ kind: 'DWF' | 'W2D' | null; ver: string | null }>(2, u8);   // 【変更 0.10994】「(DWF V06.00」の読みは部品で
      html += FileInfo.row('形式', h.kind ? (h.kind === 'W2D' ? 'W2D (DWF の図形の流れ)' : 'DWF (Autodesk Design Web Format)') : 'DWFx (OPC と XPS の DWF)');
      if (h.kind) html += FileInfo.row('バージョン', h.ver);
    } else if (ext === 'dcz' || ext === 'bcz' || ext === 'pzd') {   // 【変更 0.1677】.pzd (部品のファイル) も
      // 【追加 0.1342】先頭の「DynaCAD<版> Ver.x.xx」と図面の題名
      // 【変更 0.10994】版と題名 (1A の 6 バイト後から NUL まで、Shift_JIS) の読みは部品で
      const h = fileHead<{ ver: string | null; title: string }>(3, u8);
      html += FileInfo.row('形式', ext === 'pzd' ? 'DynaCAD 部品 (形式は非公開。参考表示)' : 'DynaCAD 図面 (形式は非公開。参考表示)');
      if (h.ver) html += FileInfo.row('バージョン', 'DynaCAD' + h.ver);
      if (h.title) html += FileInfo.row('題名', h.title);
    } else if (ext === 'dgn') {
      // 【追加 0.585】先頭のバイトで見分ける。単位は TCB (V7 だけ)
      const h = fileHead<{ kind: string; unit: string }>(4, u8);   // 【変更 0.10994】見分けとマスター単位 (1120 バイト目の 2 字) は部品で
      html += FileInfo.row('形式', 'DGN (MicroStation 図面)');
      html += FileInfo.row('バージョン', h.kind);
      if (h.unit) html += FileInfo.row('マスター単位', h.unit);
    } else if (ext === 'sfc' || ext === 'p21' || ext === 'sxf' ||
      ext === 'sfz' || ext === 'p2z') {
      // 【追加 0.142】sfz / p2z は ZIP 圧縮された SXF。書庫の情報を先に
      // 出してから、中身を展開して従来と同じ HEADER の読み方をする。
      // 展開に失敗しても書庫の情報だけは出す (何が入っているかは見える)。
      let sxfBytes: Uint8Array | null = u8;
      let innerKind = ext;
      const isZipped = (ext === 'sfz' || ext === 'p2z') &&
        u8.length >= 2 && u8[0] === 0x50 && u8[1] === 0x4B;
      if (ext === 'sfz' || ext === 'p2z') {
        html += FileInfo.row('形式',
          ext === 'sfz' ? 'SXF (SFZ / SFC を ZIP 圧縮)' : 'SXF (P2Z / P21 を ZIP 圧縮)');
      }
      if (!isZipped && (ext === 'sfz' || ext === 'p2z')) {
        // 中身が ZIP でない (圧縮せずに名前だけ変えたもの)。素の SXF として読む。
        html += FileInfo.row('書庫', 'ZIP ではありません (中身をそのまま SXF として読みます)');
        innerKind = SxfZipReader.sniffKind(u8, fileData.name);
      } else if (isZipped) {
        try {
          // 【変更 0.704】書庫の全体を読まず、目次と取り出す 1 件の範囲だけを読む。0.701 までは属性を出すたびに書庫の全体を
          // ArrayBuffer にしていた (0.680 のレビューの SXF の属性)
          const entries = await ZipReader.listEntriesOfBlob(file);
          const target = SxfZipReader.pickEntry(entries);
          if (entries.length > 1) html += FileInfo.row('書庫の中身', entries.length + ' 件');
          if (target) {
            html += FileInfo.row('圧縮前のファイル名', target.name);
            html += FileInfo.row('圧縮前のサイズ', FileInfo.fmt(target.uSize));
            html += FileInfo.row('圧縮方式', target.method === 0 ? '無圧縮' :
              (target.method === 8 ? 'Deflate' : target.method === 9 ? 'Deflate64' : ZIP_OTHER_METHODS[target.method] || 'method=' + target.method));
            // 【変更 0.212】先頭 4 KB だけ展開する (コードレビュー_0209 の M3)
            const raw = await ZipReader.extractOfBlob(file, target, 4096);
            sxfBytes = raw.subarray(0, Math.min(raw.length, 4096));
            innerKind = SxfZipReader.sniffKind(raw, target.name);
          } else {
            // 書庫は開けたが SXF が入っていない。中身の名前を出して終わる。
            html += FileInfo.row('書庫', 'SXF (SFC / P21) が見つかりません' +
              (entries.length ? ': ' + entries.map(e => e.name).slice(0, 5).join(', ') : ''));
            sxfBytes = null;
          }
        } catch (e) {
          html += FileInfo.row('展開', '失敗: ' + (errMessage(e) || e));
          sxfBytes = null;
        }
      } else {
        html += FileInfo.row('形式', ext === 'p21' ? 'SXF (P21 / STEP物理ファイル)' : 'SXF (SFC / フィーチャコメント形式)');
      }
      // 【追加 0.1190】CAD 製図基準の名前 (001D0PL1-平面図.P21) から図面番号・ライフサイクル・図面種類・改訂履歴を読んで出す
      html += FileInfo.cadNameRow(fileData);
      if (!sxfBytes) return html;
      if (ext === 'sfz' || ext === 'p2z') {
        html += FileInfo.row('中身の形式',
          innerKind === 'p21' ? 'P21 (STEP物理ファイル)' : 'SFC (フィーチャコメント形式)');
      }
      // 【変更 0.10994】HEADER の読み (Shift_JIS で読み、FILE_DESCRIPTION・SXF の版・FILE_NAME の 1・2・5・6 番目、STEP の文字の戻し) は
      // rust/kernels の file_head.rs (kind 5) に移した。前の正規表現 (0.705・0.857 の引用符の読み方) と同じ所で切る
      const h = fileHead<{ desc: string | null; lvl: string | null; fn: [string, string, string, string] | null }>(5, sxfBytes);
      if (h.desc != null) html += FileInfo.row('FILE_DESCRIPTION', h.desc);
      if (h.lvl != null) html += FileInfo.row('SXFレベル', 'Ver. ' + h.lvl);
      if (h.fn) {
        html += FileInfo.row('原ファイル名', h.fn[0]);
        html += FileInfo.row('作成日時', h.fn[1]);
        html += FileInfo.row('PREPROCESSOR_VERSION', h.fn[2]);
        html += FileInfo.row('ORIGINATING_SYSTEM', h.fn[3]);
      }
      // 【変更 0.142】sfz / p2z では展開後の中身から判定する
      html += FileInfo.row('文字コード', FileInfo.detectCharset(sxfBytes, sxfBytes.length >= 4096 ? sxfBytes.length + 1 : sxfBytes.length));   // 【変更 0.2501】先頭 4 KB だけと断る
    } else if (ext === 'jww' || ext === 'jwc' || ext === 'jws' || ext === 'jwk') {   // 【変更 0.4521】jwk
      // 【バグ修正】バージョンは "JwwData."/"JwcData." というASCII
      // シグネチャ(8バイト)の直後に、文字列ではなく4バイトの
      // リトルエンディアン符号なし整数として入っている(実測: 230→2.30、
      // 300→3.00、351→3.51、420→4.20、600→6.00、700→7.00。
      // ファイル名に付く "v2.30-2.51" 等のバージョン範囲表記とも一致)。
      // 以前はこれを ASCII の "JwwData.(\d+)" として正規表現で拾おうと
      // していたが、実体が数字の文字コードと一致しない生のバイト列
      // なのでほぼ常に不一致となり、バージョンが一度も表示されて
      // いなかった。
      // 【変更 0.10994】見分け (DOS 版 JWC の "jw_cad(c)data"・JWK の "jw_cad(c)sym"・JWS) と版 (JWS は 200 バイト目、JWW・JWC は 8 バイト目の 4 バイト) は部品で
      const h = fileHead<{ kind: 'jwc' | 'jwk' | 'jws' | 'jww'; ver: number | null }>(6, u8);
      html += FileInfo.row('形式', ({ jwc: 'Jw_cad 図面 (DOS 版 JWC)', jwk: 'Jw_cad 図形 (DOS 版 JWK)', jws: 'Jw_cad 図形登録 (JWS)', jww: 'Jw_cad 図面' } as const)[h.kind]);
      if (h.ver != null) html += FileInfo.row('バージョン', (h.ver / 100).toFixed(2));
    } else if (ext === 'dvi') {   // 【追加 0.12371】
      html += FileInfo.row('形式', 'DVI (TeX の出力)');
      const d = await dviHead(file), made = dviMade(file);
      if (d) html += FileInfo.row('作成の記録', d);
      if (made) html += FileInfo.row('ページ数', made.pages + ' ページ') + made.notes.map(n => FileInfo.row('知らせ', n)).join('');
    } else if (ext === 'pdf') {
      const ver = fileHead<{ ver: string | null }>(7, u8).ver;   // 【変更 0.10994】先頭 16 バイトの %PDF- の後は部品で
      html += FileInfo.row('形式', 'PDF');
      if (ver) html += FileInfo.row('PDFバージョン（ヘッダー）', ver);
      html += await PdfMetadata.html(fileData);
      if (await Pdf3d.detect(file)) html += FileInfo.row('3D', Pdf3d.MESSAGE);   // 【追加 0.575】
    } else if (XdwPage.isName(fileData.name)) {   // 【追加 0.2662】DocuWorks の文書・バインダー
      try {
        const xi = await xdwInfo(file);
        const mm = (v: number) => (v / 100).toLocaleString('ja-JP', { maximumFractionDigits: 1 });   // 1/100 mm を mm の文字に
        html += FileInfo.row('形式', xi.binder ? 'DocuWorks バインダー' : 'DocuWorks 文書');
        html += FileInfo.row('ページ数', xi.pages.length + ' ページ');
        const at = XdwPager.fileData === fileData ? XdwPager.index : 0, pg = xi.pages[at];
        if (pg) html += FileInfo.row('用紙の大きさ', mm(pg[0]) + ' × ' + mm(pg[1]) + ' mm' + (xi.pages.length > 1 ? ' (' + (at + 1) + ' ページ目)' : ''));
        if (XdwPager.fileData === fileData && XdwPager.size) html += FileInfo.row('表示の画素数', XdwPager.size.w + ' × ' + XdwPager.size.h + ' px');
        if (xi.binder) html += FileInfo.row('バインダーの文書', xi.binder.docs.map((d, k) => (k + 1) + '. ' + (d.name || '名前なし') + ' (' + d.pages + ' ページ)').join('、'));
        if (xi.originals.length) html += FileInfo.row('原本', xi.originals.map(o => o.name + ' (' + o.size.toLocaleString('ja-JP') + ' バイト)').join('、'));
        if (xi.signed) html += FileInfo.row('署名', 'あり (電子印鑑か電子証明書。確かめるのは DocuWorks で)');
      } catch (e) {
        html += FileInfo.row('形式', 'DocuWorks (' + (e && (e as Error).message ? (e as Error).message : String(e)) + ')');
      }
    } else if (DjvuPage.isName(fileData.name)) {   // 【追加 0.12341】DjVu の文書
      try {
        const pages = await DjvuPage.info(file);
        const mine = DjvuPager.fileData === fileData, at = mine ? DjvuPager.index : 0, pg = pages[at];
        const of = pages.length > 1 ? ' (' + (at + 1) + ' ページ目)' : '';
        const mm = (v: number) => (v / pg.dpi * 25.4).toLocaleString('ja-JP', { maximumFractionDigits: 0 });   // 画素を mm の文字に
        html += FileInfo.row('形式', 'DjVu 文書');
        html += FileInfo.row('ページ数', pages.length + ' ページ');
        if (pg) html += FileInfo.row('用紙の大きさ', mm(pg.w) + ' × ' + mm(pg.h) + ' mm' + of);
        if (pg) html += FileInfo.row('画素数', pg.w + ' × ' + pg.h + ' px (' + pg.dpi + ' dpi)' + of);
        if (mine && DjvuPager.size && pg && DjvuPager.size.w !== pg.w) html += FileInfo.row('表示の画素数', DjvuPager.size.w + ' × ' + DjvuPager.size.h + ' px');
      } catch (e) {
        html += FileInfo.row('形式', 'DjVu (' + (e && (e as Error).message ? (e as Error).message : String(e)) + ')');
      }
    } else if (sniffJxlJxr(u8) || JxlJxr.isName(fileData.name)) {   // 【追加 0.736】中身で見分ける (TIFF より先)
      try {
        const jh = await JxlJxr.readHead(file);
        if (!jh) html += FileInfo.row('形式', '不明 (拡張子は ' + JxlJxr.label(null, fileData.name) + ' だが、中身の先頭の印が合わない)');
        else {
          html += FileInfo.row('形式', jh.detail);
          html += FileInfo.row('画素数', jh.width + ' × ' + jh.height + ' px');
        }
      } catch (e) {
        html += FileInfo.row('形式', JxlJxr.label(sniffJxlJxr(u8), fileData.name) + ' (' + (errMessage(e) || String(e)) + ')');
      }
    } else if (isTiffRouteName(fileData.name)) {   // 【変更 0.12361】JBIG・JBIG2 も (TIFF に包んで表示する)
      const le = u8[0] === 0x49 && u8[1] === 0x49, jb = le ? null : jbigKind(u8);
      html += FileInfo.row('形式', jb === 'jbig2' ? 'JBIG2 (ITU-T T.88)' : jb === 'jbig' ? 'JBIG (ITU-T T.82)' : 'TIFF');
      html += FileInfo.cadNameRow(fileData, true);   // 【追加 0.1190】図面のフォルダのラスタ
      if (!jb) html += FileInfo.row('バイト順', le ? 'リトルエンディアン (II)' : 'ビッグエンディアン (MM)');
      if (TiffPager.fileData === fileData) {
        if (TiffPager.count) html += FileInfo.row('ページ数', TiffPager.count + ' ページ');
        if (TiffPager.size) html += FileInfo.row('画素数', TiffPager.size.w + ' × ' + TiffPager.size.h + ' px');
        const ti = TiffPager.info;
        if (ti) {
          html += FileInfo.row('圧縮方式', ti.compression);
          html += FileInfo.row('色の解釈', ti.photometric);
          html += FileInfo.row('ビット/サンプル', ti.bitsPerSample);
          html += FileInfo.row('サンプル/画素', ti.samplesPerPixel);
          if (ti.xResolution) html += FileInfo.row('解像度', Math.round(ti.xResolution) + ' × ' + Math.round(ti.yResolution || ti.xResolution) + ' / ' + (ti.resolutionUnit || ''));
          if (ti.software) html += FileInfo.row('作成ソフト', ti.software);
          if (ti.description) html += FileInfo.row('説明', ti.description);
        }
      }
    } else if (Jpx.isName(fileData.name)) {   // 【追加 0.606】
      const ji = Jpx.parse(new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer()));
      if (!ji) html += FileInfo.row('形式', 'JPEG 2000 (先頭の欄が読めません)');
      else {
        html += FileInfo.row('形式', ji.container === 'jp2' ? 'JPEG 2000 (JP2 / JPX)' : 'JPEG 2000 (コードストリームのみ)');
        html += FileInfo.row('画素数', ji.width + ' × ' + ji.height + ' px');
        html += FileInfo.row('成分', ji.components + ' (' + ji.bits + ' ビット)');
      }
    } else if (ext === 'svgz') {   // 【追加 0.250】
      const gz = Svgz.isGzip(u8);
      html += FileInfo.row('形式', gz ? 'SVGZ (SVG を gzip で圧縮)' : (Svgz.looksSvg(u8) ? 'SVG (拡張子は .svgz だが圧縮していない)' : '不明 (gzip でも SVG でもない)'));
      if (gz) {
        try {
          const svg = await Svgz.toSvg(file);
          html += FileInfo.row('展開後のサイズ', FileInfo.fmt(svg.size) + ' (' + svg.size.toLocaleString('ja-JP') + ' バイト)');
        } catch (e) {
          html += FileInfo.row('展開', errMessage(e) || String(e));
        }
      }
    } else if (MetaImg.isName(fileData.name)) {   // 【追加 0.12401】EMF・WMF
      try {
        const m = await MetaImg.info(file);
        const name = ({ 'EMF': 'EMF (拡張メタファイル)', 'EMF+': 'EMF+ (GDI+ の拡張メタファイル)', 'EMF+ Dual': 'EMF+ (EMF の命令も入ったもの)', 'WMF': 'WMF (Windows メタファイル)', 'WMF (EMF)': 'WMF (中に EMF が入ったもの)' } as Record<string, string>)[m.kind] || m.kind;
        html += FileInfo.row('形式', name + (m.packed ? ' を gzip で圧縮' : ''));
        if (m.packed) html += FileInfo.row('展開後のサイズ', FileInfo.fmt(m.packed) + ' (' + m.packed.toLocaleString('ja-JP') + ' バイト)');
        const mm = (v: number) => (v * 25.4 / 96).toFixed(1);
        html += FileInfo.row('図の大きさ', mm(m.width) + ' × ' + mm(m.height) + ' mm');
        if (m.desc) html += FileInfo.row('図の説明', m.desc);
        html += FileInfo.row('命令の数', m.records.toLocaleString('ja-JP'));
        const note = [m.cut ? '終わりまで読めていません (途中で切れているか、大きすぎます)' : '', m.glyphs ? '字の番号だけで書かれた文字は描けません' : '', m.skipped.length ? '描けない命令があります (番号 ' + m.skipped.join('・') + ')' : ''].filter(Boolean);
        if (note.length) html += FileInfo.row('表示の範囲', note.join('。'));
      } catch (e) { html += FileInfo.row('形式', failText('この ' + ext.toUpperCase() + ' ファイル', e)); }
    } else if (ext === 'png') {
      html += FileInfo.row('形式', 'PNG');
      if (u8.length > 24) {
        const dv = new DataView(u8.buffer, u8.byteOffset);
        html += FileInfo.row('画素数', dv.getUint32(16) + ' × ' + dv.getUint32(20) + ' px');
      }
    } else if (['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext)) {
      html += FileInfo.row('形式', 'JPEG');
      html += FileInfo.cadNameRow(fileData, true);   // 【追加 0.1190】図面のフォルダのラスタ
      // 【追加 0.104】JPEG だけ画素数が出ていなかった。
      const px = await FileInfo.pixelSize(fileData);
      if (px) html += FileInfo.row('画素数', px.w + ' × ' + px.h + ' px (' + FileInfo.megaPixels(px.w, px.h) + ')');
    } else if (TextView.active && TextView.file === file) {
      // 【追加 0.179】表示のときに判定した文字コードと行数を出す
      const nm = (TextView.ENCODINGS.find(x => x[0] === TextView.encoding()) || ['', TextView.encoding()])[1];
      html += FileInfo.row('文字コード', nm + (TextView.enc === 'auto' ? ' (自動判定)' : ' (手動で選択)'));
      html += FileInfo.row('行数', TextView.lines.toLocaleString('ja-JP'));
      if (TextView.guessed) html += FileInfo.row('表示', '中身が文字のため、文字として表示');
      // 【追加 0.390】木の形で見ているときは、形式と節の数・深さ
      if (TextView.mode === 'map' && GeoMap.count) html += FileInfo.row('地図の地物', GeoMap.count.toLocaleString('ja-JP') + ' 件 (背景は国土地理院の地図)');   // 【追加 0.476】
      const st = TextView.mode === 'tree' ? DataTree.stats() : null;
      if (st) {
        html += FileInfo.row('形式', st.fmt);
        html += FileInfo.row('木の節の数', st.nodes.toLocaleString('ja-JP') + (st.cut ? ' 以上' : ''));
        html += FileInfo.row('木の深さ', st.depth.toLocaleString('ja-JP') + (st.cut ? ' 以上' : ''));
      }
    } else if (['xml', 'txt', 'csv', 'htm', 'html'].includes(ext) && !(ext === 'xml' && OfficeView.infoCache.has(file))) {   // 【変更 0.1136】Office のフラット XML は文書の概要を出す
      // 【変更 0.2501】文字コードは表示と同じ先頭 4 MB で見る (0.2500 までは 4 KB で、後ろに日本語のある文書を ASCII と出した。E2)
      html += FileInfo.row('文字コード', FileInfo.detectCharset(await FileInfo.head(file, TEXT_SNIFF_BYTES), file.size));
    } else if (FileTypeConfig.video.exts.includes(ext)) {
      // 【追加 0.525】動画: 再生のために読んだ長さと大きさ
      html += FileInfo.row('形式', '動画 (' + ext.toUpperCase() + ')');
      const inf = VideoView.file === file ? VideoView.info : null;
      if (inf) {
        html += FileInfo.row('長さ', formatDuration(inf.duration));
        html += FileInfo.row('映像の大きさ', inf.width + ' × ' + inf.height + ' px');
      }
    } else if (FileTypeConfig.audio.exts.includes(ext)) {
      // 【追加 0.740】音声: 再生のために読んだ長さ
      html += FileInfo.row('形式', StatusBar.KIND[ext] || '音声 (' + ext.toUpperCase() + ')');
      const inf = AudioView.file === file ? AudioView.info : null;
      if (inf && formatDuration(inf.duration)) html += FileInfo.row('長さ', formatDuration(inf.duration));
      // 【追加 0.6072】方式 (周波数・チャンネル・ビット) と、中に書かれた題名・録音の日時など (WAV の LIST INFO・bext、MP3 の ID3、FLAC の Vorbis コメント)
      const tg = await AudioTags.read(file, fileData.name);
      if (tg) for (const [k, v] of tg.rows) html += FileInfo.row(k, v);
    } else if (FileTypeConfig.ebook.exts.includes(ext) || EpubView.showsText(file)) {   // 【変更 0.12391】青空文庫のテキストを本の形で見ているとき
      // 【追加 0.1140】EPUB: 表示のときに読んだ目録 (表題・著者・言語・出版者・日付) と、章の数・目次・向き
      const c = EpubView.infoCache.get(file);
      html += FileInfo.row('形式', c && c.format !== 'EPUB' ? c.format : ext === 'epub' ? 'EPUB' + (c?.version ? ' ' + c.version : '') + ' (電子書籍)' : StatusBar.KIND[ext] || '電子書籍');   // 【変更 0.12391】EPUB のほかの電子書籍も
      if (c) {
        html += FileInfo.row('表題', c.title);
        html += FileInfo.row('著者', c.creators.join('、'));
        html += FileInfo.row('出版者', c.publisher);
        html += FileInfo.row('日付', c.date);
        html += FileInfo.row('言語', c.language);
        html += FileInfo.row(c.pageUnit ? 'ページ' : '章 (読む順)', c.chapters + (c.pageUnit ? ' 枚' : ' 個'));
        html += FileInfo.row('目次の項目', c.toc ? c.toc + ' 個' : 'なし');
        html += FileInfo.row('レイアウト', (c.pageUnit ? '画像' : c.fixed ? '固定レイアウト' : 'リフロー') + (c.vertical ? '・縦書き' : '') + (c.rtl ? '・右開き' : ''));
        for (const n of c.notes) html += FileInfo.row('注意', n);
      }
    } else if (FileTypeConfig.office.exts.includes(ext) || ext === 'xml') {   // 【変更 0.1136】ここに来る xml は Office のフラット XML
      // 【追加 0.178】Excel・Word: 表示のときに読んだ概要 (文書のプロパティ) を出す
      const c = OfficeView.infoCache.get(file);
      const fmtName: Record<string, string> = { xlsx: 'Excel ブック (Office Open XML)', xls: 'Excel 97-2003 ブック (BIFF8)',
        docx: 'Word 文書 (Office Open XML)', doc: 'Word 97-2003 文書', pptx: 'PowerPoint プレゼンテーション (Office Open XML)', ppt: 'PowerPoint 97-2003 プレゼンテーション',
        jtd: '一太郎文書', jhd: '花子の図面', 'hanako-old': '花子の図面 (古い形)', jsd: '三四郎のブック', jac: '三四郎のワークシート (古い形)', 'taro-old': '一太郎文書 (Ver.6 以前)', lotus: 'Lotus 1-2-3 ワークシート', rtf: 'リッチテキスト形式 (RTF)',
        ods: 'OpenDocument 表計算ドキュメント (ODS)', fods: 'OpenDocument 表計算ドキュメント (フラット XML、FODS)',
        odt: 'OpenDocument テキストドキュメント (ODT)', fodt: 'OpenDocument テキストドキュメント (フラット XML、FODT)',
        odp: 'OpenDocument プレゼンテーション (ODP)', fodp: 'OpenDocument プレゼンテーション (フラット XML、FODP)',
        odg: 'OpenDocument 図形描画 (ODG)', fodg: 'OpenDocument 図形描画 (フラット XML、FODG)',
        odi: 'OpenDocument 画像 (ODI)', fodi: 'OpenDocument 画像 (フラット XML、FODI)',
        odc: 'OpenDocument グラフ (ODC)', fodc: 'OpenDocument グラフ (フラット XML、FODC)',   // 【追加 0.854】
        odf: 'OpenDocument 数式 (ODF)', fodf: 'OpenDocument 数式 (フラット XML、FODF)',   // 【追加 0.855】
        odm: 'OpenDocument マスター文書 (ODM)', fodm: 'OpenDocument マスター文書 (フラット XML)',
        'flat-docx': 'Word 文書 (フラット XML)', 'flat-pptx': 'PowerPoint プレゼンテーション (フラット XML)', 'flat-xlsx': 'Excel ブック (フラット XML)',   // 【追加 0.1136】
        xmlss: 'Excel XML スプレッドシート 2003 (SpreadsheetML)',   // 【追加 0.1137】
        wordml: 'Word 2003 XML 文書 (WordprocessingML 2003)',
        mdb: 'Access データベース',   // 【追加 0.3501】
        vsdx: 'Visio 図面 (2013 以降)', vsd: 'Visio 図面 (2010 以前)', vsx: 'Visio ステンシル (XML)',
        mpp: 'MS Project の計画 (98 以降)', mspdi: 'MS Project の計画 (XML、MSPDI)' };   // 【追加 0.3504】   // 【追加 0.3502】(0.3503 2000 から)   // 【追加 0.1138】   // 【追加 0.856】   // 【追加 0.824】   // 【追加 0.684】   // 【追加 0.614】   // 【追加 0.247】(0.405 RTF)
      html += FileInfo.row('形式', c ? fmtName[c.format] : (StatusBar.KIND[ext] || ext.toUpperCase()));
      if (c) {
        const inf = c.info || {};
        const d = (v: any) => v instanceof Date && !isNaN((v as any)) ? v.toLocaleString('ja-JP') : '';   // 日付の文字 (日付でなければ空)
        html += FileInfo.row('表題', inf.title || '');
        html += FileInfo.row('作成者', inf.creator || '');
        html += FileInfo.row('最終更新者', inf.lastModifiedBy || '');
        html += FileInfo.row('作成日時 (文書)', d(inf.created));
        html += FileInfo.row('更新日時 (文書)', d(inf.modified));
        html += FileInfo.row('作成アプリ', inf.application || '');
        // 【追加 0.3486】件名・キーワード・説明・分類・改訂番号・最終印刷・会社・管理者・編集時間・ユーザー設定のプロパティ (OOXML を OSS と比べた結果_20261212 の I11)
        html += FileInfo.row('件名', inf.subject || '');
        html += FileInfo.row('キーワード', inf.keywords || '');
        html += FileInfo.row('説明 (コメント)', inf.description || '');
        html += FileInfo.row('分類', inf.category || '');
        html += FileInfo.row('改訂番号', inf.revision || '');
        html += FileInfo.row('最終印刷日時', d(inf.lastPrinted));
        html += FileInfo.row('会社', inf.company || '');
        html += FileInfo.row('管理者', inf.manager || '');
        if (inf.totalTime) html += FileInfo.row('編集時間 (文書の記録)', inf.totalTime >= 60 ? Math.floor(inf.totalTime / 60) + ' 時間 ' + (inf.totalTime % 60) + ' 分' : inf.totalTime + ' 分');
        for (const [k, v] of (inf.custom || []).slice(0, 32)) html += FileInfo.row('ユーザー設定: ' + k, v);
        if (c.sheets) {
          const hid = c.sheets.filter(s => s.state !== 'visible').length;
          html += FileInfo.row('シート数', c.sheets.length + (hid ? ' (うち非表示 ' + hid + ')' : ''));
        }
        if (inf.pages) html += FileInfo.row(c.format === 'jtd' ? 'ページ数 (一太郎の記録)' : 'ページ数 (Word の記録)', inf.pages);   // 【変更 0.251】R12
        html += FileInfo.row('表示の方法', c.lib ? '表示用ライブラリ (@silurus/ooxml)' + (c.noDrawings ? '。図形を除いて表示' : '') : (c.lite ? '内蔵の読み取り (簡易表示)' : '内蔵の読み取り'));
        if (c.format === 'jtd') html += FileInfo.row('表示の範囲', '本文の文字・ルビ・改ページ・表と、用紙・余白・行数・段組・縦書き (表の無い文書)・柱とページ番号・脚注、文字の書体・大きさ・太字・下線・色、段落の揃え・字下げ・行送り、表の罫線と線の種類、埋め込まれた画像・文字枠・図形、絵をよける文字の回り込み (読み取れた範囲。セルの横の結合は読まない。改行位置とページ割りは原本と異なることがある)');   // 【変更 0.389】改行位置 (0.351 から)   // 【追加 0.247】(0.249 で表と枠、0.260 で書式、0.261 で書体・行送り・罫線)
        // 【追加 0.11921】
        if (c.format === 'taro-old') html += FileInfo.row('表示の範囲', '本文の文字・表の罫線と用紙、文字の大きさ・太字・斜体・下線・色・網掛けなどの飾り、柱とページ番号、貼った図、2 段組まで。.jxw は本文と罫線 (同じ名前の .ctl・.atr を一緒に開けば用紙と下線も)');
        if (c.format === 'hanako-old') html += FileInfo.row('表示の範囲', '図形 (直線・円弧・楕円・多角形・曲線・塗り) と文字。文字の色は版 3 (.jbh) だけで、書体は出さない。版 1 (.jsh) の色は赤と黒だけで、線の太さ・種類は出さない。画像・画層の出し入れ・複数の頁は扱わない');
        if (c.format === 'jhd') html += FileInfo.row('表示の範囲', '頁ごとの図形 (直線・円弧・楕円・多角形・曲線。線の太さ・色・線種、塗り)・文字・貼った画像。文字は色・書体・太字・斜体・下線・囲み線・取消線・網掛け・中抜き・反転・回転・横と縦の倍率まで。影・半透明は出さない。花子で隠してある画層も出さない' + ('hidden' in c && c.hidden ? ' (隠れている図形 ' + c.hidden + ' 個)' : ''));   // 【追加 0.11981】
        if (c.format === 'jsd') html += FileInfo.row('表示の範囲', 'セルの値・列の幅・行の高さ・罫線・揃え・書体・塗り・文字の色・結合・数と日付の表示形式、線・コメント・貼った画像・文字の枠・グラフ。式は計算し直さず、保存された結果を出す。グラフは種類を置き換えて描くものや、控えの値を字で出すものがある');   // 【追加 0.11991】
        if (c.format === 'jac') html += FileInfo.row('表示の範囲', 'セルの値・列の幅・罫線・揃え・小数の桁。式は計算し直さず、保存された結果を出す。書体・グラフは出さない');   // 【追加 0.11992】
        if (c.format === 'lotus') html += FileInfo.row('表示の範囲', 'セルの値・列の幅・揃え・数と日付の表示形式・罫線。.123・.wk4・.wt4 は行の高さ・塗り・文字の色と飾りも、.wk4・.wt4 はグラフと図形の一部も、.123 は図形の直線も、.wk3 は同じ名前の .fm3 があれば書体・大きさ・罫線・行の高さも出す。式は計算し直さず、保存された結果を出す');
        if (c.format === 'rtf') html += FileInfo.row('表示の範囲', '本文の文字と書式 (書体・大きさ・太字・斜体・下線・取り消し線・色・上付き・下付き)、段落の揃え・字下げ・行間、改ページ、用紙・余白・段数・行送り、表 (罫線・塗り・結合)、図 (PNG・JPEG・BMP・EMF・WMF。EMF・WMF は近似)、図形 (四角・楕円・線と矢印・かっこ・自由な形・テキストボックスの文字。用紙の上に重ねる)、脚注 (末尾にまとめる) (ヘッダー・フッター・文字の回り込み・自動の箇条書きの番号は再現しない)');   // 【追加 0.405】(0.417 図形)
        if (c.format === 'vsx') html += FileInfo.row('表示の範囲', '図形の見本の絵と名前の一覧 (図形を描けないときは、ファイルに入っているアイコン)');
        if (c.format === 'vsdx' || c.format === 'vsd') html += FileInfo.row('表示の範囲', c.visio?.thumbOnly ? 'Visio が保存のときに作った縮小画像 (見本の絵) だけ' :
          'ページごとに、図形の形 (直線・円弧・楕円・曲線)・線 (太さ・色・破線・矢印)・塗り (単色・グラデーション・模様)・影・文字 (大きさ・色・太字・斜体・下線・取消線・揃え)・箇条書き・タブ・貼った画像、マスターとスタイルから受け継いだ値、背景のページ (テーマの影と 3D の効果・レイヤーの色・ハイパーリンク・データの欄は再現しない)。図形集は、図形の見本の絵と名前の一覧');   // 【追加 0.3502】
        if (c.visio && !c.visio.thumbOnly) html += FileInfo.row('ページ・マスター', c.visio.pages + ' ページ・' + c.visio.masters + ' 個');
        if (c.project) {   // 【追加 0.3504】MS Project
          const ymd = (v: Date | null) => v ? v.getUTCFullYear() + '/' + (v.getUTCMonth() + 1) + '/' + v.getUTCDate() : '';   // 計画の日時は時差なしの時計の時刻を UTC に入れてある
          html += FileInfo.row('作業・リソース', c.project.tasks.toLocaleString('ja-JP') + ' 個・' + c.project.resources.toLocaleString('ja-JP') + ' 個');
          if (c.project.start || c.project.finish) html += FileInfo.row('期間', ymd(c.project.start) + ' 〜 ' + ymd(c.project.finish));
          html += FileInfo.row('表示の範囲', '作業の表 (ID・作業名・期間・開始日・終了日・先行作業・リソース名。あれば WBS・期限・制約・優先度・カレンダー・メモの印) とガントチャート (横棒・進み具合・サマリー・マイルストーン・基準計画・同じページの中の依存の線)、リソースの一覧、実績と費用 (作業時間・費用・基準。値のあるものだけ)、ユーザー設定の列 (値のあるものだけ)、非アクティブの作業 (白抜きの棒)、メモ、カレンダー。イナズマ線・ほかのビューは表示しない');
        }
        if (c.format === 'mdb') html += FileInfo.row('表示の範囲', 'テーブルの一覧 (行数・列の名前と型) と、テーブルごとの中身 (1 つのテーブルは ' + MDB_TABLE_CELLS.toLocaleString('ja-JP') + ' セルまで)。リンク テーブル・クエリは名前だけ。フォーム・レポート・マクロ・モジュール・クエリの結果・リレーションシップは表示しない');   // 【追加 0.3501】
        if (/^f?od[tm]$/.test(c.format)) html += FileInfo.row('表示の範囲', '段落と見出し、文字の書式 (書体・大きさ・太字・斜体・下線・取り消し線・色・蛍光ペン・上付き・下付き)、段落の揃え・字下げ・前後の間隔・行間・改ページ、箇条書きと番号、表 (罫線・塗り・結合)、画像、脚注、用紙と余白・段数 (ヘッダー・フッター・注釈・図形は再現しない。テキストボックスの文字は末尾にまとめる)');   // 【追加 0.684】
        if (/^f?od[pgi]$/.test(c.format)) html += FileInfo.row('表示の範囲', 'スライド (図形描画はページ) ごとに、文字の枠 (書式・箇条書き)・画像・表・図形 (四角・角丸・楕円・三角・ひし形・線・折れ線・自由な形)・塗り (単色・グラデーション)・線・回転・背景・マスターページの飾り・グラフ (簡易な絵) を出す (ノート・アニメーション・影・複雑な形の正確な輪郭は再現しない)');   // 【追加 0.824】
        // 【追加 0.886】マスター文書のサブ文書 (リンクした節) の数。0.885 までは数えていたのに属性に出していなかった (0.856 の追加レビュー)
        if (/^f?odm$/.test(c.format) && c.stats && typeof (c.stats as { subDocs?: unknown }).subDocs === 'number') html += FileInfo.row('サブ文書 (リンクした節)', String((c.stats as { subDocs: number }).subDocs));
        if (c.format === 'jtd') html += FileInfo.jtdRows(c);   // 【変更 0.257】シートと数の行は jtdRows に (切り替えで差し替える)
      }
    }
    return html;
  },
  // ---- 画素数 --------------------------------------------------------------------------
  // 【追加 0.104】JPEG/PNG/GIF/BMP の画素数をヘッダから読む。
  // 表示中の <img> の naturalWidth に頼ると、サムネイル一覧のように
  // まだ読み込んでいない場合に取れないので、ファイル自身から求める。
  // 同じファイルを何度も読まないよう結果を控えておく。
  // Fileを鍵にして、別の成果品の同一IDや遅れて完了した旧処理を分離する。
  _pxCache: new WeakMap<Blob, { w: number; h: number }>(),
  async pixelSize(fileData: FileRec): Promise<{ w: number; h: number } | null> {   // 画像の画素数 (結果は覚える)
    if (!fileData || !fileData.file) return null;
    const key = fileData.file;
    const hit = FileInfo._pxCache.get(key);
    if (hit !== undefined) return hit;
    let r: { w: number; h: number } | null = null;
    try {
      r = await FileInfo._readPixelSize(fileData);
    } catch {
      r = null;
    }
    if (r) FileInfo._pxCache.set(key, r);
    return r;
  },
  async _readPixelSize(fileData: FileRec): Promise<{ w: number; h: number } | null> {   // 画像の画素数を読む
    const ext = fileExt(fileData.name);
    const f = fileOf(fileData);
    // 【変更 0.10994】ヘッダーの読み (PNG の IHDR・GIF・BMP・JPEG の SOFn まで辿る) は rust/kernels の file_head.rs (kind 8) に移した
    const px = (mode: number, u8: Uint8Array) => fileHead<{ w: number; h: number } | null>(8, u8, mode);
    if (ext === 'png') return px(0, await FileInfo.head(f, 32));
    if (ext === 'gif') return px(1, await FileInfo.head(f, 12));
    if (ext === 'bmp') return px(2, await FileInfo.head(f, 32));
    // JPEG は SOFn マーカー (0xC0〜0xCF、ただし C4/C8/CC を除く) に縦横が入っている。EXIF のサムネイルが大きいこともあるので 512 KB まで見る。
    // 【追加 0.3541】埋め草の FF (区画の前に FF を重ねてよい) は飛ばす
    if (['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext)) return px(3, await FileInfo.head(f, 512 * 1024));
    if (isTiffRouteName(fileData.name) && TiffPager.fileData === fileData && TiffPager.size) {
      return { w: TiffPager.size.w, h: TiffPager.size.h };
    }
    return null;
  },
  // 「123 万画素」表記。カタログ等で使われる丸め方に合わせる。
  megaPixels(w: number, h: number) {
    const mp = (w * h) / 10000;
    if (mp >= 100) return Math.round(mp) + ' 万画素';
    if (mp >= 10) return mp.toFixed(1) + ' 万画素';
    return Math.round(w * h / 1000) / 10 + ' 万画素';
  },
  acadVer(code: string) {   // AutoCAD の版の記号を版の名前にする
    const m: Record<string, string> = {
      // 【追加 0.1167】R9 以前と R11 の試作版
      'AC1.2': '1.2', 'AC1.40': '1.4', 'AC1.50': '2.0', 'AC2.10': '2.1', 'AC1001': '2.2', 'AC1002': '2.5', 'AC1003': '2.6',
      'AC1004': 'R9', 'AC1005': 'R9', 'AC1007': 'R11 試作', 'AC1008': 'R11 試作',
      'AC1006': 'R10', 'AC1009': 'R11/R12', 'AC1012': 'R13', 'AC1014': 'R14',
      'AC1015': '2000/2000i/2002', 'AC1018': '2004/2005/2006',
      'AC1021': '2007/2008/2009', 'AC1024': '2010/2011/2012',
      'AC1027': '2013〜2017', 'AC1032': '2018以降'
    };
    return m[code] || '不明';
  },
  // ---- EXIF ------------------------------------------------------------------------------
  async exifHtml(fileData: FileRec) {
    const ext = fileExt(fileData.name);
    const isJpeg = ['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext);
    const isTiff = ['tif', 'tiff'].includes(ext);
    if (!isJpeg && !isTiff) return '';
    try {
      const buf = await Exif.headOf(fileOf(fileData), isTiff);   // 【変更 0.948】TIFF の後ろの IFD も読む
      const tags = isJpeg ? Exif.fromJpeg(buf) : Exif.fromTiff(buf);
      if (!tags || Object.keys(tags).length === 0) return '';
      let html = '<div class="attr-row attr-header">EXIF情報</div>';
      for (const [k, v] of Object.entries(tags)) html += FileInfo.row(k, v);
      return html;
    } catch {
      return '';
    }
  },
  // ---- まとめ ----------------------------------------------------------------------------
  async html(fileData: FileRec) {
    if (!fileData || !fileData.file) return '';
    const f = fileData.file;
    let html = '<div class="attr-row attr-header">ファイル属性</div>';
    html += FileInfo.row('ファイル名', fileData.name);
    html += FileInfo.row('格納パス', f.customPath || '');
    html += FileInfo.row('サイズ', FileInfo.fmt(f.size) + ' (' + f.size.toLocaleString('ja-JP') + ' バイト)');
    html += '<div class="attr-row attr-hash"><span class="attr-tag">SHA-256</span> <span class="attr-hash-v">計算を待っています</span></div>';   // 【追加 0.841】中身は FileHash.attach が入れる
    if (f.lastModified) html += FileInfo.row('更新日時', new Date(f.lastModified).toLocaleString('ja-JP'));
    // 【追加 0.842】中身から判定した形式と規格、拡張子との食い違い (改良案 V1)。【変更 0.912】形式の区分の行は無くした
    try {
      const fr = await FormatId.detect(fileData);
      if (fr) {
        html += FileInfo.row('形式の判定', fr.label + (fr.byContent ? ' (中身で判定)' : ' (拡張子から)'));
        html += FileInfo.row('規格・仕様', fr.spec);
        if (fr.mismatch) html += `<div class="attr-row attr-warn"><span class="attr-tag">拡張子</span> ⚠ ${escapeHtml(fr.mismatch)}</div>`;
        // 【追加 0.843】PDF の簡易な確かめ (改良案 V2)。事実だけを並べる
        if (/^pdf/.test(fr.key)) {
          const pf = await PdfFacts.inspect(fileOf(fileData));
          if (pf) for (const [k, v] of PdfFacts.rows(pf)) html += FileInfo.row(k, v);
        }
      }
    } catch (e) { devLog('FormatId.detect', e); }
    try { html += await FileInfo.describeFormat(fileData); } catch (e) { devLog('FileInfo.describeFormat', e); }
    // 【追加 0.802】JPEG XL・TIFF などを、ブラウザと自前のどちらの道で出したか (formats/image/image-entry)
    const route = ImageEntry.shownRoute(f);
    if (route) html += FileInfo.row('表示', route === 'browser' ? 'ブラウザ (このブラウザが表示できる形式)' : '自前 (Qolédé の中の部品で展開)');
    const cr: any = window.currentCadRenderer;   // 【追加 0.575】図面を開いたときに作った SXF 属性・ラスタの行 (エスケープ済み)
    if (cr && cr.fileData === fileData && cr.sxfRows) html += cr.sxfRows;
    try { html += await FileInfo.exifHtml(fileData); } catch (e) { devLog('FileInfo.exifHtml', e); }
    try { html += await PhotoAuth.html(fileData); } catch (e) { devLog('PhotoAuth.html', e); }   // 【追加 0.197】
    try { html += await Chalkboard.html(fileData); } catch (e) { devLog('Chalkboard.html', e); }   // 【追加 0.1070】小黒板の記入内容
    return html;
  }
};
