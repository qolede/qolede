import { FormatError, errMessage, errName, errorDetail, errorKind, failText } from '../../../common/errors';   // 【追加 0.846】【変更 0.1971】errorDetail 【変更 0.3861】errorKind   // 【変更 0.9661】FormatError
import { devLog, ignored } from '../../../common/ignore';   // 【追加 0.562】
import { DOCX_LIB_MAIN_BYTES, DOCX_LIB_PARA_LOAD, OFFICE_PART_BYTES, LOTUS_FM3_BYTES, OLD_TARO_ATR } from '../../../common/limits';   // 【変更 0.516】上限は台帳から 【変更 0.3861】OFFICE_PART_BYTES
import { ZipReader } from '../../../common/archive/zip';   // 【追加 0.3861】
import { OfficeCore } from '../../../office-core/index';   // 【追加 0.299】0.298 までは window から名前で使っていた
import { SHEET_LINK_EVENT } from '../../../office-core/common/sheet-view';   // 【追加 0.3483】
import { sheetLinkTarget } from '../../../office-core/ooxml/xlsx';   // 【追加 0.3483】
import { escapeHtml, pageEl, showToast } from '../../base/prelude';
import { AppState } from '../../base/app-state';
import { fileOf } from '../../base/file-rec';
import type { FileRec } from '../../base/file-rec';
import { isPreviewStale } from '../pdf/pdf-view';
import { FileInfo } from '../../shell/file-info';   // 【変更 0.450】0.449 までは 15-file-info から
import { PageBar } from '../../shell/layer-page-bars';
import { StatusBar } from '../../shell/status-bar';
import { OoxmlLib } from './ooxml-lib';
import { DocShare } from '../../base/doc-share';
import { withDocHyphen } from '../../../office-core/word/hyphen';   // 【追加】
import { withXlsAxes } from '../../../office-core/excel/axes';
import { isWord6BoxOnly } from '../../../office-core/word/w6box';
import { withoutXlsDrawings } from '../../../office-core/excel/nodraw';
import { restoreXlsNotes } from './xls-restore';
import { withXlsxAxes } from '../../../office-core/ooxml/xlsx-axes';
import { pptRepair } from './ppt-wasm';   // 【追加 0.13011】
import { PptFallback } from './ppt-fallback';   // 【追加 0.1082】
import { DocFallback } from './doc-fallback';   // 【追加 0.1085】
import { showUnsupported } from '../../shell/unsupported';   // 【変更 0.445】0.444 までは 06-preview から
import { readWhole } from '../../../common/reader-context';   // 【追加 0.3961】
import { mbText } from '../../../common/size-text';   // 【追加 0.3961】
import { ReadLog } from '../../base/read-log';   // 【追加 0.861】
import { Busy } from '../../base/busy';   // 【追加 0.864】
import { ShpView } from '../geo/shapefile-view';   // 【追加 0.11961】findSibling (同じ名前の別の拡張子のファイル)
import { InitialFit } from '../../base/view-prefs';   // 【追加 0.921】
import { BigFile } from '../../shell/big-file';   // 【追加 0.2871】
import { promptPassword } from '../../shell/password-prompt';   // 【追加 0.7551】合言葉つきの OpenDocument
// 【変更 0.409】Office・一太郎の表示 (OfficeView) とシートの切り替えの供給側。0.408 までは 06-preview にあった。中身は変えていない
// 【追加 0.341】型。Office 文書の概要 (属性パネル・ステータスバー向けに File ごとに控える。jtd* は一太郎のシート)
export interface OfficeInfo {
  format: string; kind: string; info: any; sheets: { name: string; state: string; kind: string }[] | null; pages: number;
  lib?: boolean; noDrawings?: boolean; lite?: boolean; note?: string; stats?: any; pagesDone?: boolean; jtdSheets?: string[]; jtdActive?: number; jtdCurrent?: number;
  visio?: { pages: number; masters: number; thumbOnly: boolean } | null;   // 【追加 0.3502】Visio の図面
  project?: { tasks: number; resources: number; start: Date | null; finish: Date | null } | null;   // 【追加 0.3504】MS Project
  spare?: string | null;   // 【追加 0.8511】.ppt を予備の読み取りで開いたときの部品の名前 (【変更 0.10758】自前の Qolédé (rust/ppt) だけ。0.10757 までは @file-viewer/ppt・@web-ppt/core も)
}
// =================================================================================================
// 【追加 0.178】Excel・Word・PowerPoint の表示 (閲覧のみ)
//
// 2 つの読み取り方を併用する。
//   ・新しい形式 (xlsx・docx・pptx): 外部ライブラリ @silurus/ooxml (同じフォルダの
//     qolede-ooxml-*/ に置く。読み込み役は OoxmlLib)。Excel・Word と同じ割り付けで
//     Canvas に描く。
//   ・古い形式 (xls・doc): ライブラリは読めないので、内蔵の読み取り OfficeCore
//     (別の script 要素 office-core) で表として / 用紙の形で描く。
//   ・ライブラリのフォルダが無い・ライブラリで開けなかった xlsx・docx は、内蔵の
//     読み取りで「簡易表示」する (pptx は内蔵の読み取りが無いので案内だけ出す)。
// ここは右ペインへの出し入れ・シートの切り替え (内蔵の表示のみ。ライブラリの Excel は
// 自前のシート見出しを持つ)・拡大縮小を受け持つ。
// =================================================================================================
const A4_RATIO = 297 / 210;   // 【追加 0.4021】A4 の縦横の比 (長い 1 ページを全体・高さに合わせるときの高さ)
/* 【追加 0.5451】縦のスクロールバーの幅 (重ねて出す画面では 0)。1 度だけ測る */
let sbWidth = -1;
function scrollbarWidth(): number {   // スクロールバーの幅 px (1 度だけ測る)
  if (sbWidth >= 0) return sbWidth;
  const d = document.createElement('div');
  d.style.cssText = 'position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll;visibility:hidden';
  document.body.appendChild(d);
  sbWidth = Math.max(0, d.offsetWidth - d.clientWidth);
  d.remove();
  return sbWidth;
}
const OfficeView_ = {
  // 【変更 0.386】表示の部品は使うときに引く (無ければどの部品が無いかを出す)
  get el() { return pageEl('view-office'); },
  doc: null as any,          // 内蔵の読み取りの結果 (OfficeCore.open・textTable。kind でシートか文書かを分ける)
  lib: null as { kind: string; viewer: any; legacy?: string | null; odf?: string | null; own?: any } | null,          // ライブラリの表示 { kind, viewer, legacy (古い形式 doc・xls・ppt のとき) }
  libSource: null as Blob | null,   // 【追加 0.14671】ライブラリに渡した中身が元のファイルと違うときの写し (印刷が使う)
  file: null as File | null,
  // 【追加 0.394】表示用ライブラリを待つ長さ (ms)。過ぎたら内蔵の表示にする (書いていない種類は終わるまで待つ)
  // (この PC で 1 MB ほどの docx は 30〜45 秒かかり、待つのをやめた後もライブラリは働き続けて次の文書を遅らせたので、
  //  本文 (document.xml) が LIB_MAX_MAIN を超えるものは初めからライブラリを使わない。待つのは念のための上限)
  LIB_WAIT_MS: { docx: 10000 } as Record<string, number>,
  LIB_MAX_MAIN: { docx: DOCX_LIB_MAIN_BYTES } as Record<string, number>,
  content: null as HTMLElement | null,
  sheet: null as any,   // 表示中のシート (OfficeCore の sheet() の結果)
  sheetIndex: 0,
  goReq: 0,   // 【追加 0.781】goSheet の頼みごとの番号
  sheetTarget: -1,   // 【追加 0.463】切り替えている途中のシート (無ければ -1)。次・前はここから数える
  zoom: 1,
  fitMode: null as string | null,   // 【追加 0.921】最後に合わせた方 ('both' | 'width' | 'height')。手で拡大縮小したら null
  seq: 0,
  /* 【追加 0.8471】壊れた部品を除いて組み直した文書 (元のファイル → 組み直した ZIP と知らせ)。同じファイルを開き直すときも使う */
  patched: new WeakMap<object, { buf: ArrayBuffer; note: string }>(),
  // 属性パネル・ステータスバー向けに、読み取った概要を File ごとに控える
  infoCache: new WeakMap<Blob, OfficeInfo>(),
  // シートの中へのリンク (シート名!A1) を押したら、そのシートへ移ってセルを見せる受け口をつなぐ
  init() {
    // 【追加 0.3483】Excel (内蔵の表示) のブックの中へのリンク ("シート!A1") は、そのシートへ切り替えてセルの所まで動かす
    //   (OOXML を OSS と比べた結果_20261212 の I4)
    OfficeView.el.addEventListener(SHEET_LINK_EVENT, (e) => {
      const loc = String((e as CustomEvent).detail || ''), t = sheetLinkTarget(loc), doc = OfficeView.doc;
      if (!t || !doc || doc.kind !== 'sheet') return;
      const want = t.sheet === null ? null : t.sheet.toLowerCase();
      const i = want === null ? OfficeView.sheetIndex : doc.sheets.findIndex((x: { name: string }) => String(x.name).toLowerCase() === want);
      if (i < 0) { showToast('リンク先「' + loc + '」は、このブックに見つかりません (名前の付いた範囲へのリンクには対応していません)', 'info'); return; }
      void (async () => {
        try { await OfficeView.goSheet(i); } catch (err) { ignored('切り替えられなければそのまま', err); }
        if (t.r && t.c && OfficeView.sheetIndex === i) OfficeView.sheet?.view?.scrollToCell(t.r, t.c);
      })();
    });
    // 文書の中の「しおり」へのリンク (目次など) は、同じ表示の中で飛ぶ (内蔵の表示)
    OfficeView.el.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest<HTMLElement>('a[data-anchor]');
      if (!a) return;
      e.preventDefault();
      const name = a.dataset.anchor;
      const t: any = Array.from(OfficeView.el.querySelectorAll('.ofd-bm')).find((s: any) => s.dataset.bm === name);
      if (t) t.scrollIntoView({ block: 'start' });
    });
  },
  // 今の文書・シート・部品の表示を片付ける
  dispose() {
    ++OfficeView.seq;
    if (OfficeView.sheet) { try { OfficeView.sheet.destroy(); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); } }
    if (OfficeView.doc) { try { OfficeView.doc.destroy(); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); } }
    if (OfficeView.lib) { try { OfficeView.lib.viewer.destroy(); OfficeView.lib.own?.destroy(); } catch (e) { ignored('片付けの失敗は次の表示に影響しない', e); } }
    OfficeView.sheet = null;
    OfficeView.sheetTarget = -1;   // 【追加 0.463】
    OfficeView.doc = null;
    OfficeView.lib = null;
    OfficeView.libSource = null;   // 印刷用の写しは文書と一緒に手放す
    OfficeView.file = null;
    OfficeView.content = null;
    OfficeView.zoom = 1;
    OfficeView.fitMode = null;   // 【追加 0.921】
    if (OfficeView.el) {
      OfficeView.el.textContent = '';
      OfficeView.el.classList.remove('oc-has-bar', 'oc-word', 'oc-sheet', 'oc-libview');
    }
  },
  fail(e: any) {
    // 【追加 0.244】表示しないと決めた文書・シート・画像の URL・スクロールの登録を、その場で片付ける
    // (コードレビュー_0241 の R1)。呼ぶのはどれも今の表示の失敗だと確かめた後 (stale でない) なので、
    // 新しく開いた別の文書は壊さない。seq が進むので、同じ読み込みの残りの処理も古い扱いになって止まる
    OfficeView.dispose();
    const el = OfficeView.el;
    el.textContent = '';
    el.style.display = 'none';
    if (!(e instanceof OfficeCore.OfficeError)) console.error(e);
    // 【変更 0.4801】読めなかったとき (ファイルが移動・削除・変更された NotReadableError など) は「読み直す」も出す (図面・EPUB・画像などと同じ)。
    //   0.4781 までは Office の文書だけ出さず、ほかのファイルへ移って戻るしか読み直せなかった。壊れている・形式が違うと分かったもの (OfficeError など) には出さない
    showUnsupported(failText('この文書', e), errorKind(e) !== 'format' && errorKind(e) !== 'user');   // 【変更 0.846】文の言い回しは種類で揃える (OfficeError は利用者向け)
  },
  // Office 系の文書を開いて出す。形式ごとに内蔵の読み取りか同梱の部品を選び、読めなければ予備の読み方に回す
  async load(fileData: FileRec, token: number) {
    OfficeView.dispose();
    const seq = OfficeView.seq;
    const el = OfficeView.el;
    const stale = () => isPreviewStale(token) || seq !== OfficeView.seq;
    // 【追加 0.3491】描き手の書式の計算の口 (src/common/lib-patches.mjs の ooxml-numfmt-hook)。[DBNum1]〜[DBNum3]・午前/午後・ODS の印の書式を本体の計算で出す
    (self as any).QdNumFmt ??= OfficeCore.odfLibFormat;
    el.style.display = 'block';
    // 【変更 0.3961】ふだんの上限 (300 MB) を超える文書は「開く」を押させずに読むので、大きさを添え、読んだ割合と「中止」を初めから出す
    const fileSize = fileOf(fileData).size, big = BigFile.isBig('office', fileSize);
    const busy = Busy.show(el, big ? '大きな文書 (' + mbText(fileSize) + ') を読み込んでいます' : '文書を読み込んでいます', big ? {
      cancelNow: true, cancelText: 'この文書の読み込みをやめます',
      cancel: () => { if (stale()) return; OfficeView.dispose(); el.style.display = 'none'; showUnsupported('文書の読み込みを中止しました。', true); },   // 図面の中止 (0.1791) と同じ文と「読み直す」
    } : {});
    busy.el.classList.add('oc-loading');   // 【変更 0.864】待ちの表示を共通の型に (外すのは el を空にしたとき)
    // 【追加 0.8471】zipBuf: 組み直しの元にする ZIP (読んだまま、または後ろが欠けたものを組み直した後)。retryBroken: 中身の部品が壊れていて
    // 開けなかったとき、壊れた部品を除いて組み直し、はじめから開き直す (1 度だけ)。0.8461 までは画像 1 つが壊れただけでも文書全体が開けなかった
    let zipBuf: ArrayBuffer | null = null;
    const retryBroken = async (e: unknown): Promise<boolean> => {   // 壊れた ZIP を直せたら、直したもので開き直す
      const f = fileOf(fileData), z = zipBuf;
      if (!z || OfficeView.patched.has(f) || errorKind(e) !== 'format' || z.byteLength < 4 || new DataView(z).getUint32(0, true) !== 0x04034b50) return false;
      const r = await OfficeCore.repairBrokenZip(z);
      const lost = r ? null : await OfficeCore.repairSlideRefs(z);   // 【追加 0.12184】行き先の無いスライド
      if (stale() || !(r || lost)) return false;
      OfficeView.patched.set(f, r ? { buf: r.zip.buffer as ArrayBuffer, note: OfficeCore.brokenZipNote(r.dropped) } : { buf: lost!.zip.buffer as ArrayBuffer, note: OfficeCore.lostSlideNote(lost!.slides) });
      void OfficeView.load(fileData, token);
      return true;
    };
    let buf: ArrayBuffer, sn: { zip?: boolean; kind?: string | null; info?: any; sheets?: any; mainSize?: number; paraLoad?: number; odf?: string; firstSheetValues?: number };
    let flat = '';   // 【追加 0.1136】フラット XML なら flat-docx・flat-pptx・flat-xlsx (形式の名前に使う)
    let flatOdf: ArrayBuffer | null = null;   // 【追加 0.3381】1 つの XML の OpenDocument の元のバイト列 (ライブラリで開けなかったときは、これを内蔵の読み取りで開く)。【変更 0.3382】odg・odm を組み直したときも
    let standIn = '';   // 【追加 0.3382】odp・odt の形に組み直した odg・odm の元の種類 (形式の名前に使う)
    try {
      // 【変更 0.2871】300 MB (OFFICE_FILE_BYTES) を超える文書は、案内と「開く」を出して、押されてから読む (shell/big-file。上限 1 GB)。0.2870 までは断っていた
      if (BigFile.needsAsk('office', fileData, fileSize)) { OfficeView.dispose(); el.textContent = ''; el.style.display = 'none'; BigFile.ask('office', fileData, fileSize); return; }
      if (big) {   // 【追加 0.3961】少しずつ読んで割合を出す。中止・別のファイルへ移ったら読むのをやめる
        let last = 0;
        const u8 = await readWhole(fileOf(fileData), at => { const now = performance.now(); if (now - last > 100) { last = now; busy.set(at / fileSize, '(ファイルを読んでいます ' + Math.round(at / fileSize * 100) + '%)'); } }, stale);
        if (!u8 || stale()) return;
        if (u8.length !== fileSize) throw new Error('ファイルを最後まで読めませんでした');
        buf = u8.buffer as ArrayBuffer;
        busy.set(null, '(中身を読み取っています)');
      } else buf = await fileOf(fileData).arrayBuffer();
      const fixed = OfficeView.patched.get(fileOf(fileData));   // 【追加 0.8471】壊れた部品を除いて組み直したもの (下の retryBroken)
      if (fixed) {
        buf = fixed.buf;
        showToast(fixed.note, 'warn');
        ReadLog.put(String(fileOf(fileData).customPath || fileData.name), fileData.name, fileData.id, 'office-cut', [fixed.note], true);
      }
      // 【追加 0.8441】後ろが欠けた ZIP (終端レコードが無い) は、頭から拾えた部品だけで組み直して開き、欠けていることを知らせる (office-core/cut-zip)。
      // 0.8431 までは「ZIP 書庫として読めませんでした」(pptx は表示用ライブラリの英語の断り) で、読める本文も出せなかった
      const cut = fixed ? null : await OfficeCore.repairCutZip(buf);
      zipBuf = buf;
      if (stale()) return;
      if (cut) {
        buf = cut.zip.buffer as ArrayBuffer;
        zipBuf = buf;
        const msg = OfficeCore.cutZipNote(cut.kept);
        showToast(msg, 'warn');
        ReadLog.put(String(fileOf(fileData).customPath || fileData.name), fileData.name, fileData.id, 'office-cut', [msg], true);   // 出どころを分ける (後で 'office' の記録を書き直しても消えないように)
      }
      // 【追加 0.7551】合言葉 (パスワード) つきの OpenDocument は、合言葉を聞いて暗号を解いた ZIP にしてから、ふつうに開く (office-core/odf-crypt)。
      // 0.7550 までは「content.xml を読めませんでした (XML として壊れています)」と出ていた
      const crypt = await OfficeCore.odfEncryptionOf(buf);
      if (crypt) {
        busy.set(null, '(合言葉を待っています)');
        const plain = await OfficeView.unlockOdf(fileOf(fileData), buf, crypt, stale);
        if (stale()) return;
        if (!plain) { OfficeView.fail(new OfficeCore.OfficeError(OfficeCore.ODF_LOCKED_MSG + ' 合言葉が分かれば、もう一度このファイルを選んで入れてください。')); return; }
        buf = plain.buffer as ArrayBuffer;
        busy.set(null, '(中身を読み取っています)');
      }
      // 【追加 0.1136】フラット XML の Word・PowerPoint・Excel (.xml) は、部品を ZIP に入れ直して docx・pptx・xlsx として開く
      if (/\.xml$/i.test(fileOf(fileData).name)) {
        // 【変更 0.1137】XML スプレッドシート 2003 は、そのまま内蔵の読み取りへ
        const xk = OfficeCore.officeXmlKindOf(new Uint8Array(buf, 0, Math.min(8192, buf.byteLength)));
        if (!xk) throw new OfficeCore.OfficeError('Office の XML 文書として読めませんでした。');
        if (xk === 'wordml') {   // 【追加 0.1138】Word 2003 の XML 文書は docx に組み直す
          buf = OfficeCore.wordMlToZip(new Uint8Array(buf)).buffer as ArrayBuffer;
          flat = 'wordml';
        } else if (xk !== 'xmlss' && xk !== 'mspdi') {   // 【変更 0.3504】MS Project の XML もそのまま
          const fz = OfficeCore.flatOpcToZip(new Uint8Array(buf));
          if (!fz) throw new OfficeCore.OfficeError('Office の XML 文書として読めませんでした。');
          buf = fz.zip.buffer as ArrayBuffer;
          flat = 'flat-' + fz.kind;
        }
      }
      // 【追加 0.3381】1 つの XML の OpenDocument (.fodt・.fods・.fodp) は、部品を ZIP に入れ直して表示用ライブラリで開く。
      // 0.3380 までは内蔵の読み取り (簡易表示) だけで、ヘッダー・フッター、注釈、章番号、条件付き書式などが出なかった
      else if (OfficeCore.looksFlatOdfBytes(new Uint8Array(buf, 0, Math.min(1024, buf.byteLength)))) {
        const fz = OfficeCore.flatOdfToZip(new Uint8Array(buf));
        if (fz && OoxmlLib.odfLibKind(fz.kind)) {
          flatOdf = buf;
          buf = fz.zip.buffer as ArrayBuffer;
          flat = 'f' + (fz.from || fz.kind);   // 【変更 0.3382】.fodg・.fodm は元の種類の名前
        }
      }
      sn = await OfficeCore.sniff(buf);
      // 【追加 0.3382】ZIP の odg (図形描画)・odm (マスター文書) は、odp・odt の形に組み直して表示用ライブラリで開く。
      // 0.3381 までは内蔵の読み取り (簡易表示) だけで、図形の塗り・線の形・文字の折り返し、マスター文書の章番号などが出なかった
      if (sn.zip && !flatOdf && OfficeCore.odfStandInKind(sn.odf)) {
        const si = await OfficeCore.odfStandInZip(buf, sn.odf as string);
        if (si) {
          flatOdf = buf;
          buf = si.zip.buffer as ArrayBuffer;
          standIn = si.from;
          sn = await OfficeCore.sniff(buf);
        }
      }
      // 【追加 0.3491】ODS は、変換の部品 (@silurus/ooxml-opendocument) が落とす表示形式 (漢数字・元号の略記・日本語の午前/午後) を
      // 内蔵の読み取りの書式記号の印にして渡す (office-core/odf/lib-numfmt)。ライブラリで開けなければ、内蔵の読み取りには元のバイト列を渡す
      if (sn.zip && OoxmlLib.odfLibKind(sn.odf) === 'xlsx') {
        const nf = await OfficeCore.odfLibNumFmtZip(buf);
        if (nf) { flatOdf ??= buf; buf = nf.buffer as ArrayBuffer; }
      }
      // 【追加】ODF の書体の種類の指定を、書体の種類を決める所 (common/lib-patches の FONT_NAME_CLASS) へ渡す。ODF でなければ消す
      (self as any).QdOdfFontClass = sn.zip && OoxmlLib.odfLibKind(sn.odf) ? await OfficeCore.odfFontClasses(buf) : null;
      // 【追加】隠した文字・層などライブラリが描いてしまうものは、渡す前に除く (office-core/odf-lib-hidden)
      if (sn.zip && OoxmlLib.odfLibKind(sn.odf)) {
        const nl = await OfficeCore.odfLibHiddenZip(buf, sn.odf as 'odt' | 'ods' | 'odp');
        if (nl) { flatOdf ??= buf; buf = nl.buffer as ArrayBuffer; }
      }
    } catch (e) {
      if (!stale() && await retryBroken(e)) return;   // 【追加 0.8471】
      if (!stale()) OfficeView.fail(e);
      return;
    }
    if (stale()) return;
    OfficeView.file = fileData.file;
    let note = null;
    // 【追加 0.485】古い形式 (doc・xls・ppt) は、まず表示用ライブラリの旧形式の読みで開く。断られたら (対応する範囲の外、
    // 暗号化など) 内蔵の読み取りに戻る (ppt は内蔵の読み取りが無いので、これまでどおりの案内)
    // 【追加】Word 6.0 / 95 で中身が文字の箱だけの文書は、ライブラリでは白紙になるので内蔵の読み取りで開く
    const legacy = !sn.zip && !isWord6BoxOnly(buf) ? OoxmlLib.legacyKind(fileOf(fileData).name, buf) : null;
    // 【追加 0.1115】OpenDocument (odt・ods・odp) も表示用ライブラリの読み (@silurus/ooxml-opendocument) で開く。断られたら内蔵の読み取り (簡易表示) に戻る
    const odf = OoxmlLib.odfLibKind(sn.odf) ? sn.odf as string : null;
    const libKind = sn.kind || (legacy ? ({ doc: 'docx', xls: 'xlsx', ppt: 'pptx' } as Record<string, string>)[legacy] : null) || OoxmlLib.odfLibKind(odf);
    if (libKind) {
      // 【修正 0.506】古い形式は、形式の名前と文書のプロパティを元の形式のものにする (0.485 〜 0.503 は .doc が「Word 文書 (Office Open XML)」と出て、表題・作成者も消えた)
      OfficeView.infoCache.set(fileOf(fileData), { format: legacy || flat || standIn || odf || libKind, kind: libKind === 'xlsx' ? 'sheet' : (libKind === 'pptx' ? 'slides' : 'word'),
        info: legacy ? OfficeCore.oleProps(buf) : sn.info, sheets: sn.sheets, pages: 0, lib: true });
      // 【変更 0.394】docx はライブラリを LIB_WAIT_MS だけ待ち、終わらなければ内蔵の表示 (簡易表示) にする。
      // ライブラリは 1 MB ほどの docx で 30〜45 秒かかり (この PC)、そのあいだ「読み込んでいます…」のままだった
      let abandoned = false;
      const libStale = () => stale() || abandoned;   // ライブラリの表示を続けなくてよいか (表示が替わった・見切りを付けた)
      try {
        // 本文の大きな docx は、ライブラリを使わずに内蔵の表示にする (1 MB を超えると 30 秒を超えた)
        const max = OfficeView.LIB_MAX_MAIN[libKind];
        if (max && (sn.mainSize || 0) > max) { const x = new Error('大きな文書のため'); x.name = 'LibTooBig'; throw x; }
        // 【追加 0.12081】とても長い段落のある文書も内蔵の表示にする (ライブラリが画面を止めて、待つのを打ち切れない)
        if (libKind === 'docx' && (sn.paraLoad || 0) > DOCX_LIB_PARA_LOAD) { const x = new Error('長い段落のため'); x.name = 'LibTooBig'; throw x; }
        // 【追加 0.5181】最初に出すシートの値のあるセルがライブラリの上限を超える xlsx は、初めから内蔵の読み取りにする (ライブラリが読み終えて
        //   断るのを待たない。80 万セルで約 4 秒)。知らせはライブラリが断ったときと同じ (LIMIT_NOTE)
        const over = !legacy && !odf ? OoxmlLib.limitBefore(sn) : null;
        if (over) throw over;
        // 【追加 0.904】読み込みが済んだ後で届いた「上限を超えた」の知らせ (別のシートへ切り替えたときなど) でも、内蔵の読み取りに切り替える (P5)
        const onLimit = (e: unknown) => {
          if (libStale()) return;
          abandoned = true;
          OfficeView.dropLib();
          void OfficeView.openCore(fileData, flatOdf || buf, OfficeView.LIMIT_NOTE, stale, flatOdf ? '' : flat);   // 【変更 0.3381】1 つの XML の OpenDocument は元のまま
          console.warn('ooxml library:', e);
        };
        // 【追加 0.14181】docx の、ライブラリが仕様どおりに扱わない形は直して渡す (office-core/docx-lib-fix)。内蔵の読み取りには元のまま
        // 【追加 0.18401】xlsx も同じ (office-core/xlsx-lib-fix)
        const fixed = legacy || odf ? null : libKind === 'docx' ? await OfficeCore.docxLibFixZip(buf) : libKind === 'xlsx' ? await OfficeCore.xlsxLibFixZip(buf) : null;
        if (libStale()) return;
        // 【追加 0.14671】印刷はページを描き直すので、組み直し・手直しした中身を渡したときはその写しを控える (元のファイルが .fodt だと ZIP でなく、印刷できなかった)
        OfficeView.libSource = fixed || flatOdf || flat ? new Blob([fixed ? fixed.buffer as ArrayBuffer : buf]) : null;
        const lib = OfficeView.loadLib(libKind, fixed ? fixed.buffer as ArrayBuffer : buf, libStale, legacy, onLimit, odf);
        const wait = OfficeView.LIB_WAIT_MS[libKind];
        if (wait) {
          lib.catch(() => {});   // 待つのをやめた後の失敗は使わない
          let timer: ReturnType<typeof setTimeout> | null = null;
          const late = new Promise<never>((_, reject) => {
            timer = setTimeout(() => { const x = new Error('時間がかかるため'); x.name = 'LibTimeout'; reject(x); }, wait);
          });
          try { await Promise.race([lib, late]); } finally { clearTimeout(timer); }
        } else await lib;
        return;
      } catch (e) {
        abandoned = true;
        if (stale()) return;
        OfficeView.dropLib();   // 【変更 0.904】片付けは dropLib にまとめた (中身は同じ)
        console.warn('ooxml library:', e);
        const missing = /見つかりません/.test(String(errMessage(e)));
        if (libKind === 'pptx' && !legacy && !odf) {   // 【変更 0.1115】odp は内蔵の読み取りがあるので戻る
          // 【追加 0.3861】ライブラリが種類の分からない文 (英語) で断ったときは、ZIP の中身の CRC を確かめ、壊れていればそれを伝える。
          //   0.3851 までは中身の壊れた pptx が「ビューワの不具合かもしれません (Image effect preparation or evaluation failed)」と出た (59 回目のレビュー)
          const broken = !missing && errorKind(e) === 'internal' ? (await zipBrokenError(buf)) || libFormatError(e) : null;   // 【変更 0.9661】libFormatError
          if (stale()) return;
          if (!missing && await retryBroken(broken || e)) return;   // 【追加 0.8471】
          OfficeView.fail(new OfficeCore.OfficeError(missing
            ? 'PowerPoint の表示用ライブラリを読み込めませんでした。'   // 【変更 0.279】ライブラリは HTML の中にある (R5)
            : failText('この PowerPoint のファイル', broken || e)));   // 【変更 0.848】文の言い回しは種類で揃える (N5)
          return;
        }
        // 【変更 0.1082】.ppt は予備の読み取り (【変更 0.10758】自前の rust/ppt。0.10757 までは @file-viewer/ppt) で開くので、その知らせを出す
        // 【変更 0.3523】.doc・.xls を内蔵の読み取りで開くときも知らせる (0.3522 までは何も出さず、書式・図の一部が抜けても
        // 表示用ライブラリで開いたときと見分けられなかった)。ライブラリの断りの文 (英語) は出さない
        note = legacy === 'ppt' ? OfficeView.PPT_FALLBACK_NOTE : OfficeView.isLibLimit(e) ? OfficeView.LIMIT_NOTE   // 【追加 0.904】(P5)
          : (errName(e) === 'LibTimeout' || errName(e) === 'LibTooBig') ? '表示用ライブラリでは時間がかかるため、簡易表示で表示しています。'   // 【追加 0.394】
          : missing ? '表示用ライブラリを読み込めなかったため、簡易表示で表示しています。'   // 【変更 0.279】
          : legacy ? OfficeView.LEGACY_CORE_NOTE
          : '表示用ライブラリで開けなかったため、簡易表示で表示しています (' + (libFormatError(e)?.message || (errMessage(e) ? errorDetail(e, 80) : '')) + ')。';   // 【変更 0.9661】作りの断りは日本語で
      }
    }
    await OfficeView.openCore(fileData, flatOdf || buf, note, stale, flatOdf ? '' : flat, retryBroken);   // 【変更 0.3381】1 つの XML の OpenDocument は元のまま内蔵の読み取りへ。【変更 0.8471】retryBroken
  },
  // 【追加 0.7551】合言葉つきの OpenDocument で、入れて合った合言葉 (この画面を開いている間だけ覚える。保存はしない)。
  // 同じファイルへ戻ったとき聞き直さない
  unlocked: new WeakMap<Blob, string>(),
  /* 合言葉を聞いて暗号を解く (3 回まで)。やめた・3 回とも違ったときは null。扱えない暗号の形は OfficeError */
  async unlockOdf(file: Blob, buf: ArrayBuffer, crypt: NonNullable<Awaited<ReturnType<typeof OfficeCore.odfEncryptionOf>>>, stale: () => boolean): Promise<Uint8Array | null> {
    const known = OfficeView.unlocked.get(file);
    if (known !== undefined) {
      const z = await OfficeCore.odfDecryptZip(buf, crypt, known);
      if (z) return z;
    }
    const name = (file as File).name || 'この文書';
    let msg = '「' + name + '」は合言葉 (パスワード) で保護されています。合言葉を入れると開けます。';
    for (let i = 0; i < 3; i++) {
      const pw = await promptPassword('合言葉つきの文書', msg, { text: 'やめる', title: 'この文書を開かずに閉じます' });
      if (pw === null || stale()) return null;
      const z = pw ? await OfficeCore.odfDecryptZip(buf, crypt, pw) : null;
      if (z) { OfficeView.unlocked.set(file, pw); return z; }
      msg = '合言葉が違います。もう一度入れてください (' + (2 - i) + ' 回まで)。';
    }
    return null;
  },
  // 【追加 0.1082】.ppt を予備の読み取りで開いたときの知らせ
  PPT_FALLBACK_NOTE: '表示用ライブラリで開けなかったため、予備の読み取りで表示しています。文字の位置や図の形が元と違うことがあります。',
  // 【追加 0.3523】.doc・.xls を表示用ライブラリで開けず、内蔵の読み取りで開いたときの知らせ
  LEGACY_CORE_NOTE: '表示用ライブラリで開けなかったため、内蔵の読み取り (簡易表示) で表示しています。書式や図の一部が元と違うことがあります。',
  LIMIT_NOTE: '大きな表のため、表示用ライブラリでは開けませんでした。簡易表示で表示しています。',
  // 【追加 0.1085】.doc の 3 番目の予備の読み取り。暗号化 (内蔵の読み取りが「パスワード」と断ったもの) と、.doc でないものは試さない
  DOC_FALLBACK_NOTE: '表示用ライブラリと内蔵の読み取りで開けなかったため、予備の読み取りで表示しています。',
  async tryDocFallback(fileData: FileRec, buf: ArrayBuffer, e: unknown) {   // .doc を予備の読み取りで開く (開けなければ null)
    let kind: string | null = null;
    try { kind = OoxmlLib.legacyKind(fileOf(fileData).name, buf); } catch (x) { ignored('見分けられないものは試さない', x); }
    if (kind !== 'doc' || /パスワード/.test(String((e as { message?: string } | null)?.message || ''))) return null;
    try { return await DocFallback.open(buf, OfficeCore.oleProps(buf)); }
    catch (x) { console.warn('doc の予備の読み取り:', x); return null; }
  },
  // 【追加 0.8512】暗号化された文書のパスワードを聞いて開く。3 回まで聞き直す。やめた・3 回とも違った・古くなったら null。
  // パスワードはどこにも保存しない (この 1 回の読み込みの間だけ使う)
  async openWithPassword(fileData: FileRec, buf: ArrayBuffer, ppt: boolean, stale: () => boolean, ask = promptPassword) {
    // 【変更 0.8512】言葉と「やめる」の説明は合言葉つきの OpenDocument (0.7551 の unlockOdf) にそろえた
    let msg = '「' + fileData.name + '」は合言葉 (パスワード) で保護されています。合言葉を入れると開けます。';
    for (let i = 0; i < 3; i++) {
      const pw = await ask('合言葉つきの文書', msg, { text: 'やめる', title: 'この文書を開かずに閉じます' });
      if (pw === null || stale()) return null;
      try { return ppt ? await PptFallback.open(buf, OfficeCore.oleProps(buf), pw) : await OfficeCore.open(fileOf(fileData), buf, { password: pw }); }
      catch (e) {
        if (!(e instanceof OfficeCore.OfficePasswordError)) throw e;
        msg = '合言葉が違います。もう一度入れてください (' + (2 - i) + ' 回まで)。';
      }
    }
    return null;
  },
  // 【追加 0.11961】一太郎 Ver.2・3 (.jxw) の用紙の設定。同じフォルダーの同じ名前の .ctl にある (無ければ null)
  // 【変更 0.12121】ext: 'atr' は字の飾りと罫線の線種
  async oldTaroPage(fileData: FileRec, ext: 'ctl' | 'atr' = 'ctl') {
    const rec = /\.jxw$/i.test(fileData.name) ? ShpView.findSibling(fileData, ext) : null;
    if (!rec) return null;
    try { return new Uint8Array(await fileOf(rec).slice(0, ext === 'ctl' ? 4096 : OLD_TARO_ATR).arrayBuffer()); } catch (x) { ignored('用紙の設定が読めなければ、既定の用紙で組む', x); return null; }
  },
  // 1-2-3 の .wk3 の書式。同じフォルダーの同じ名前の .fm3 にある (無ければ null で、書式の無い表示)
  async lotusFm3(fileData: FileRec) {
    const rec = /\.wk3$/i.test(fileData.name) ? ShpView.findSibling(fileData, 'fm3') : null;
    if (!rec) return null;
    try { return new Uint8Array(await fileOf(rec).slice(0, LOTUS_FM3_BYTES).arrayBuffer()); } catch (x) { ignored('書式のファイルが読めなければ、書式なしで出す', x); return null; }
  },
  // 【追加 0.1082】古い形式の PowerPoint (OLE の .ppt・.pps・.pot) か
  isLegacyPpt(fileData: FileRec, buf: ArrayBuffer) {
    try { return OoxmlLib.legacyKind(fileOf(fileData).name, buf) === 'ppt'; } catch (x) { ignored('見分けられないものは内蔵の読み取りへ', x); return false; }
  },
  // 【追加 0.904】表示用ライブラリの「大きさの上限を超えた」の知らせか (0.877 のレビューの P5)。@silurus/ooxml は、1 枚のシートのセルが 25 万個を
  // 超える xlsx などで、読み込みは成功で返したうえで onError にこの例外を渡し、何も描かない。0.902 までは console に書くだけだったので、
  // 見出しと拡大率だけが出て中身は白紙のまま、知らせも無かった (13,000 行 × 20 列で起きる)。内蔵の読み取り (簡易表示) に切り替えて中身を出す
  isLibLimit(e: unknown) { return OoxmlLib.isLimit(e); },
  // 【追加 0.904】表示用ライブラリの表示を片付ける (内蔵の読み取りへ切り替える前)
  dropLib() {
    if (OfficeView.lib) { try { OfficeView.lib.viewer.destroy(); OfficeView.lib.own?.destroy(); } catch (x) { ignored('片付けの失敗は次の表示に影響しない', x); } OfficeView.lib = null; }
    OfficeView.el.classList.remove('oc-libview');
  },
  // 【変更 0.904】内蔵の読み取りで開く所を load から分けた (ライブラリが後から上限を知らせたときにも使う。中身は変えていない)
  async openCore(fileData: FileRec, buf: ArrayBuffer, note: string | null, stale: () => boolean, flat = '', onBroken?: (e: unknown) => Promise<boolean>) {   // 【変更 0.1136】flat: フラット XML の形式の名前。【変更 0.8471】onBroken: 壊れた部品を除いて開き直す (開き直したら true)
    const el = OfficeView.el;
    // 内蔵の読み取り (xls・doc、またはライブラリが使えない xlsx・docx)
    el.textContent = '';
    Busy.show(el, '文書を読み込んでいます (内蔵の読み取り)').el.classList.add('oc-loading');   // 【変更 0.864】
    let doc: any;   // OfficeCore.open の結果 (kind でシートか文書かを分ける)
    try {
      // 【追加 0.1082】.ppt は内蔵の読み取りが無いので、予備の読み取り (PptFallback) で開く
      const legacy = OfficeView.isLegacyPpt(fileData, buf);
      try { doc = legacy ? await PptFallback.open(buf, OfficeCore.oleProps(buf)) : await OfficeCore.open(fileOf(fileData), buf, { ctl: await OfficeView.oldTaroPage(fileData), atr: await OfficeView.oldTaroPage(fileData, 'atr'), fm3: await OfficeView.lotusFm3(fileData) }); }
      catch (e) {
        // 【追加 0.8512】パスワードで暗号化された .doc・.xls・.ppt は、合言葉を聞いて開き直す (やめたら、これまでどおり断る)
        if (!(e instanceof OfficeCore.OfficePasswordError) || stale()) throw e;
        doc = await OfficeView.openWithPassword(fileData, buf, legacy, stale);
        if (!doc) throw e;
      }
    } catch (e) {
      if (!stale() && onBroken && await onBroken(e)) return;   // 【追加 0.8471】
      // 【追加 0.1085】.doc は、内蔵の読み取りも開けなければ 3 番目の予備の読み取り (DocFallback) で開いてみる。それも開けなければ、内蔵の読み取りの理由を出す
      doc = stale() ? null : await OfficeView.tryDocFallback(fileData, buf, e);
      if (!doc) { if (!stale()) OfficeView.fail(e); return; }
      note = OfficeView.DOC_FALLBACK_NOTE;
    }
    if (stale()) { doc.destroy(); return; }
    OfficeView.doc = doc;
    OfficeView.infoCache.set(fileOf(fileData), { format: flat || doc.format, kind: doc.kind, info: doc.info, lite: !!note, note: note || '', stats: doc.stats || null, visio: doc.visio || null, project: doc.project || null, spare: doc.spare || null,   // 【追加 0.8511】spare (.ppt の予備の部品の名前)   // 【変更 0.3504】project   // 【変更 0.249】stats (一太郎)   // 【変更 0.3502】visio
      sheets: doc.kind === 'sheet' ? doc.sheets.map((s: { name: string; state: string; kind: string }) => ({ name: s.name, state: s.state, kind: s.kind })) : null, pages: 0 });
    // 【変更 0.5301】簡易表示・予備の読み取りに切り替えた知らせ (note) は札に出さない。表示の注意は起動画面の「表示について」にまとめた (作者の決定)。
    // 知らせは読み取りの記録と、属性の欄の「表示の方法」に残す
    // 【追加 0.900】読み取りが付けた知らせ (途中で切れた fods・fodt など。R6) も札と読み取りの記録に出す
    const docNote: string | null = typeof doc.note === 'string' && doc.note ? doc.note : null;
    if (docNote) showToast(docNote, 'warn');
    ReadLog.put(String(fileOf(fileData).customPath || fileData.name), fileData.name, fileData.id, 'office', [note, docNote].filter((x): x is string => !!x), false);   // 【追加 0.861】
    try {
      if (doc.kind === 'sheet') {
        el.classList.add('oc-sheet');
        await OfficeView.showSheet(doc.active, stale);
        if (stale()) return;
        if (doc.sheets.length > 1) { el.classList.add('oc-has-bar'); PageBar.attach(OfficeSheetSource); }
      } else {
        el.classList.add('oc-word');
        el.textContent = '';
        const box = document.createElement('div');
        box.className = 'ofd-doc';
        el.appendChild(box);
        OfficeView.content = box;
        const paneW = el.clientWidth - scrollbarWidth(), paneH = el.clientHeight;   // 【追加 0.5451】中身を入れる前の欄の大きさ (prefit で使う。入れた後に測ると文書全体を並べる)。長い文書は縦のスクロールバーの分が減る
        await doc.render(box, { stale });
        if (stale()) return;
        const c = OfficeView.infoCache.get(fileOf(fileData));
        if (c) c.pages = doc.pages;
        // 【追加 0.253】一太郎のシートが複数あるときは、Excel のシートと同じ下端の帯で切り替える
        if (doc.format === 'jtd' && doc.sheets) {
          if (c) { c.jtdSheets = doc.sheets.map((x: { name: string }) => x.name); c.jtdActive = doc.active; c.jtdCurrent = doc.current; }
          el.classList.add('oc-has-bar');
          PageBar.attach(JtdSheetSource);
        }
        // 【変更 0.921】用紙 (.ofd-page) のある文書は ⚙ の「最初の倍率」(InitialFit) で開く。自動のときと用紙の無いもの (一太郎のシートなど) は
        // 今までどおり、用紙が右ペインより広いときだけ幅に合わせる
        const pk = InitialFit.pick('office'), fit = pk.mode;
        const paged = !!box.querySelector('.ofd-page');
        if (paged && (fit === '1' || fit === 'scale')) { OfficeView.setZoom(fit === 'scale' ? pk.scale : 1); OfficeView.fitMode = null; }
        else if (paged && fit !== 'auto') { OfficeView.prefit(fit, paneW, paneH); OfficeView.fit(fit); }
        else {
          const w = box.scrollWidth, avail = el.clientWidth;
          if (w > avail && avail > 100) OfficeView.setZoom(Math.max(0.25, (avail - 4) / w));
        }
      }
    } catch (e) {
      if (!stale()) OfficeView.fail(e);
    }
  },
  // 外部ライブラリで表示する
  async loadLib(kind: string, buf: ArrayBuffer, stale: () => boolean, legacy: string | null = null, onLimit?: (e: unknown) => void, odf: string | null = null) {
    const el = OfficeView.el;
    // 縮小画像が同じ .doc を読み込み中なら、その結果を受け取る (この先で表示しないときは、読み終わりを待って壊す)
    const shared = legacy === 'doc' && OfficeView.file ? DocShare.claim(OfficeView.file) : null;
    const drop = () => { shared?.then((d) => d?.destroy(), (e) => ignored('縮小画像の読み込みの失敗は、表示をやめた後は使わない', e)); };
    const m = await OoxmlLib.module(kind);
    const lg = legacy ? await OoxmlLib.legacy(legacy) : odf ? await OoxmlLib.odf(odf) : {};   // 【追加 0.485】古い形式の読み。【追加 0.1115】OpenDocument の読み
    const libOpts = await OoxmlLib.baseOptions();   // 【追加 0.1106】画面を片付ける前に読んでおく
    if (stale()) { drop(); return; }
    el.textContent = '';
    el.classList.add('oc-libview');
    const host = document.createElement('div');
    host.className = 'oc-lib';
    el.appendChild(host);
    // 読み込みが終わるまで「読み込んでいます…」を重ねておく (大きな文書は数秒かかる)
    const busy = Busy.show(el, '文書を描いています').el;   // 【変更 0.864】待ちの表示を共通の型に
    busy.classList.add('oc-loading', 'oc-busy');
    const cache = OfficeView.file ? OfficeView.infoCache.get(OfficeView.file) : undefined;
    // 【変更 0.904】上限を超えた知らせは覚えておく (P5)。読み込みの間に届いたら、読み込みの失敗として呼んだ側へ返す。後から届いたら onLimit へ
    let limitErr: unknown = null, loaded = false;
    const onError = (e: unknown) => {   // ライブラリの途中の誤りを受ける (上限に当たったものだけ覚える)
      console.warn('ooxml:', e);
      if (!OfficeView.isLibLimit(e) || stale()) return;
      if (!loaded) limitErr = limitErr || e;
      else if (onLimit) onLimit(e);
    };
    const base = { ...libOpts, enableHyperlinks: true, onError, ...lg };   // 【変更 0.1106】数式 (math)・Excel 2016 からのグラフ (chartEx)・3-D のグラフ・地図のグラフ・貼った TIFF の部品と、地域の書式 (ja-JP) を渡す
    let v: any;   // @silurus/ooxml の表示
    let own: any = null;   // 縮小画像から受け取った文書 (表示を片付けるときにこちらで壊す)
    if (kind === 'docx') {
      const opts = { ...base, enableTextSelection: true, background: 'transparent', onVisiblePageChange: (_top: number, total: number, done: boolean) => { if (cache) { cache.pages = total; cache.pagesDone = done; } } };
      if (shared) {
        try { own = await shared; } catch (e) { ignored('縮小画像の読み込みが失敗したら、ここで読み直す', e); }
        if (stale()) { own?.destroy(); return; }
      }
      v = own ? m.DocxScrollViewer.fromDocument(host, own, opts) : new m.DocxScrollViewer(host, opts);
    } else if (kind === 'pptx') {
      v = new m.PptxScrollViewer(host, { ...base, enableTextSelection: true, background: 'transparent', onVisibleSlideChange: (_top: number, total: number) => { if (cache) cache.pages = total; } });
    } else {
      v = new m.XlsxViewer(host, { ...base, hiddenSheetMode: 'dim', onSheetChange: (i: number) => { OfficeView.sheetIndex = i; try { StatusBar.update(); } catch (e) { devLog('StatusBar.update', e); } } });
    }
    OfficeView.lib = { kind, viewer: v, legacy, odf, own };
    OfficeView.sheetIndex = 0;
    // ライブラリは受け取ったバッファーを Worker へ渡す (手放す) ことがあるので写しを渡す
    if (own) { /* 読み込み済みの文書を渡してある */ }
    else if (legacy === 'xls') await OfficeView.loadXls(v, buf, stale);
    else if (legacy !== 'ppt') await v.load(legacy === 'doc' ? withDocHyphen(buf.slice(0)) : kind === 'xlsx' && !legacy ? await withXlsxAxes(buf.slice(0)) : buf.slice(0));   // 【追加 0.13711】.xls の散布図の横軸の指定
    else {
      try { await v.load(await pptRepair(buf)); }   // 【変更 0.13011】.ppt は手直ししてから
      catch (e) {
        // 【追加 0.13061】断られた文書は、図形を書き換える直しも加えて渡し直す。それでも開かなければ呼んだ側が予備の読み取りにする
        if (stale() || errName(e) === 'LibTimeout' || errName(e) === 'LibTooBig' || OfficeView.isLibLimit(e)) throw e;
        await v.load(await pptRepair(buf, true));
      }
    }
    if (stale()) return;
    loaded = true;
    if (limitErr) throw limitErr;   // 【追加 0.904】呼んだ側 (load) が内蔵の読み取りへ切り替える
    OfficeView.content = host;
    // Word・PowerPoint は、PDF と同じく 1 ページ全体が見える大きさで開く
    // (ライブラリの既定は「幅に合わせる」で、横長の右ペインではページの上だけが見える)
    // 【変更 0.921】⚙ の「最初の倍率」(InitialFit) に従う。全体と自動は 0.920 までと同じ 1 ページ全体。Excel は対象外 (ライブラリの既定のまま)
    if (kind !== 'xlsx') {
      const pk = InitialFit.pick('office'), fit = pk.mode;
      if (fit === '1' || fit === 'scale') {
        try { await v.setScale(fit === 'scale' ? Math.max(0.1, Math.min(8, pk.scale)) : 1); } catch (e) { ignored('倍率を変えられなければライブラリの既定のまま', e); }
        OfficeView.fitMode = null;
      } else { await OfficeView.fitLib(v, fit === 'width' || fit === 'height' ? fit : 'page'); OfficeView.fitMode = fit === 'width' || fit === 'height' ? fit : 'both'; }
    }
    busy.remove();
    if (cache && kind === 'pptx' && v.slideCount) cache.pages = v.slideCount;
    if (cache && kind === 'docx' && v.pageCount) cache.pages = v.pageCount;
    try { StatusBar.update(); } catch (e) { devLog('StatusBar.update', e); }
  },
  // 【追加】.xls をライブラリに渡す。図形の記録で断られたら、全部の図形を除いた写しを渡し直す。
  // どれも開かなければ、元の断りを返す (呼んだ側が内蔵の読み取りにする)
  async loadXls(v: any, buf: ArrayBuffer, stale: () => boolean) {
    try { await v.load(withXlsAxes(buf.slice(0))); return; }
    catch (e) {
      // 読み直しは 1 回だけにする (大きなブックは開くのに数秒かかる)
      const stop = stale() || errName(e) === 'LibTimeout' || errName(e) === 'LibTooBig' || OfficeView.isLibLimit(e);
      const copy = stop ? null : withoutXlsDrawings(buf, true);
      if (copy) {
        try {
          await v.load(withXlsAxes(copy));
          await restoreXlsNotes(v, buf);
          const c = OfficeView.file && OfficeView.infoCache.get(OfficeView.file);
          if (c) c.noDrawings = true;
          return;
        } catch (x) { ignored('図形を除いても開けなければ、内蔵の読み取りへ', x); }
      }
      throw e;
    }
  },
  // 【追加 0.179】テキスト表示の「表」の形 (CSV / TSV) を、シートと同じ描き方で出す
  async showTable(doc: any, stale: () => boolean) {
    OfficeView.dispose();
    const el = OfficeView.el;
    el.style.display = 'block';
    el.classList.add('oc-sheet');
    OfficeView.doc = doc;
    await OfficeView.showSheet(0, stale);
  },
  // i 番目のシートを出す (新しいシートが出来てから前のものを片付ける)
  async showSheet(i: number, stale?: () => boolean) {
    const doc = OfficeView.doc;
    const el = OfficeView.el;
    if (!doc || doc.kind !== 'sheet') return;
    // 【変更 0.769】今のシートは、新しいシートが出来てから片付ける (下の差し替え)。0.766 までは先に片付けたので、読み込みに失敗すると
    // 前のシートが見えたまま、スクロールしても残りの行が出なくなった (0.680 のレビューの表計算シート切替)
    const seq = OfficeView.seq;
    // 【追加 0.212】頼んだ順の番号 (コードレビュー_0209 の M2)。0.211 までは、シートを組み立てて
    // いる間にもう一度切り替えると (▶ の 2 回押し・PageDown の連打)、2 回とも描いて先の分を
    // OfficeView.sheet から上書きし、destroy しなかった。スクロールの登録が残り、シートの
    // 中身を抱えたまま画面に無い表へ行を足し続けた。後から頼まれた分があれば自分は捨てる。
    const req = OfficeView.sheetReq = (OfficeView.sheetReq || 0) + 1;
    const s = await doc.sheet(i, el);
    if ((stale && stale()) || seq !== OfficeView.seq || req !== OfficeView.sheetReq || !s) { if (s) s.destroy(); return; }
    if (OfficeView.sheet && OfficeView.sheet !== s) { OfficeView.sheet.destroy(); OfficeView.sheet = null; }
    el.textContent = '';
    el.appendChild(s.root);
    el.scrollTop = 0;
    el.scrollLeft = 0;
    OfficeView.sheet = s;
    OfficeView.sheetIndex = i;
    OfficeView.content = s.root;
    s.root.style.zoom = OfficeView.zoom === 1 ? '' : String(OfficeView.zoom);
    await s.start();
    try { StatusBar.update(); } catch (e) { devLog('StatusBar.update', e); }
  },
  // 【追加 0.253】一太郎のシートを切り替える (描き直す)。文字数などの数・用紙の数も、そのシートのものにする
  async goJtdSheet(i: number) {
    const doc = OfficeView.doc, box = OfficeView.content;
    if (!doc || doc.format !== 'jtd' || !doc.sheets || !box || i < 0 || i >= doc.sheets.length || i === doc.current) return;
    const token = AppState.previewToken;
    const seq = OfficeView.seq;
    // 【追加 0.257】頼んだ順の番号 (Codex のコードレビュー_0256 の R1)。0.256 は同じ文書の中の切り替えを見分けず、
    // 長いシートを描いている間に別のシートを選ぶと、先の描き込みが再開して新しいシートの後ろに用紙を足した
    const req = OfficeView.jtdReq = (OfficeView.jtdReq || 0) + 1;
    const stale = () => isPreviewStale(token) || seq !== OfficeView.seq || req !== OfficeView.jtdReq;   // 表示がもう別のものに替わったか
    const before = doc.current;
    doc.current = i;
    box.textContent = '';
    OfficeView.el.scrollTop = 0;
    try {
      await doc.render(box, { stale });
    } catch (e) {
      console.error(e);
      showToast(failText('このシート', e), 'error');
      // 【修正 0.859】描けなかったら、元のシートへ戻して描き直す。0.858 までは本文が空のまま、帯だけ新しいシートを指した (0.418 のレビュー U17)
      if (stale()) return;
      doc.current = before;
      box.textContent = '';
      try { await doc.render(box, { stale }); } catch (e2) { console.error(e2); box.textContent = 'このシートを表示できませんでした。'; }
    }
    if (stale()) return;
    const c = OfficeView.file ? OfficeView.infoCache.get(OfficeView.file) : undefined;
    if (c) { c.pages = doc.pages; c.stats = doc.stats; c.jtdCurrent = doc.current; }
    PageBar.update();
    try { StatusBar.update(); } catch (e) { devLog('StatusBar.update', e); }
    if (c) { try { FileInfo.replaceJtdRows(c); } catch (e) { devLog('FileInfo.replaceJtdRows', e); } }   // 【追加 0.257】属性もいまのシートに (Claude C2)
  },
  // シートを切り替える (切り替え途中に押された次・前は頼まれたシートから数える)
  async goSheet(i: number) {
    const doc = OfficeView.doc;
    // 【変更 0.463】切り替えの途中に押された次・前も、頼まれたシートから数える (UI改善提案_Qolede0455 の 4.3)。0.462 までは
    // 描き終えてから sheetIndex を書いたので、続けて押すと同じシートを何度も頼んだ
    if (!doc || doc.kind !== 'sheet' || i < 0 || i >= doc.sheets.length || i === OfficeSheetSource.index()) return;
    const token = AppState.previewToken;
    const seq = OfficeView.seq;
    // 【追加 0.781】切り替えの頼みごとの番号。同じシートへの古い頼みが終わっても、新しい頼みの目印 (sheetTarget) を消さない
    // (0.680 のレビューの表計算のシートの切り替え 2)
    const go = OfficeView.goReq = (OfficeView.goReq || 0) + 1;
    OfficeView.sheetTarget = i;
    PageBar.update();
    try {
      await OfficeView.showSheet(i, () => isPreviewStale(token) || seq !== OfficeView.seq);
    } catch (e) {
      console.error(e);
      showToast(failText('このシート', e), 'error');
    }
    if (OfficeView.sheetTarget === i && go === OfficeView.goReq) OfficeView.sheetTarget = -1;
    PageBar.update();
  },
  // 文書の拡大率を変える (0.25〜4 倍)
  setZoom(z: number) {
    const lib = OfficeView.lib;
    if (lib) { try { lib.viewer.setScale(z); } catch (e) { ignored('拡大できなければ今の倍率のまま', e); } return; }
    const el = OfficeView.el, c = OfficeView.content;
    if (!c) return;
    z = Math.max(0.25, Math.min(4, z));
    // 見ている位置 (中央) を保ったまま倍率を変える
    const cx = (el.scrollLeft + el.clientWidth / 2) / (el.scrollWidth || 1);
    const cy = (el.scrollTop + el.clientHeight / 2) / (el.scrollHeight || 1);
    OfficeView.zoom = z;
    c.style.zoom = z === 1 ? '' : String(z);
    el.scrollLeft = cx * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = cy * el.scrollHeight - el.clientHeight / 2;
    // 【追加 0.962】行を仮想化した表は、倍率で見える行が変わるので作り直す
    const sv = OfficeView.sheet ? (OfficeView.sheet as unknown as { view?: { refresh?: () => void } }).view : null;
    if (sv?.refresh) sv.refresh();
  },
  zoomBy(f: number) {   // 拡大・縮小する
    OfficeView.fitMode = null;   // 【追加 0.921】手で拡大縮小した
    const lib = OfficeView.lib;
    if (lib) {
      try { lib.viewer.setScale(Math.max(0.1, Math.min(8, lib.viewer.getScale() * f))); } catch (e) { ignored('拡大できなければ今の倍率のまま', e); }
      return;
    }
    OfficeView.setZoom(OfficeView.zoom * f);
  },
  /*
   * 【追加 0.5451】並べる前に、合わせる倍率を用紙の幅 (style の width) から見込んで先に付けておく。fit は文書を並べて測り、倍率を変えると
   * 書式の計算と並べをもう一度する。1 万行の表の Word で、開くときの止まり 5.8 秒のうち約 1 秒がこの 2 度目だった。
   * 見込みは「長い文書 (縦のスクロールバーが出て、高さは A4 の比で切る)」のとき (paneW はスクロールバーの幅を引いたもの)。外れたら fit が今までどおり付け直す
   */
  prefit(mode: string, paneW: number, paneH: number) {
    const c = OfficeView.content;
    const page = c?.querySelector<HTMLElement>('.ofd-page');
    if (!c || !page || page.classList.contains('ofd-vert') || !/px$/.test(page.style.width)) return;
    const W = Math.round(parseFloat(page.style.width));
    if (!(W > 0) || !(paneW > 0) || !(paneH > 0)) return;
    const zw = (paneW - 4) / (W + 32), zh = (paneH - 4) / (W * A4_RATIO + 32);
    const z = Math.max(0.25, Math.min(4, mode === 'width' ? zw : (mode === 'height' ? zh : Math.min(zw, zh))));
    if (!Number.isFinite(z)) return;
    OfficeView.zoom = z;
    c.style.zoom = z === 1 ? '' : String(z);
  },
  // 文書を枠の幅・高さ・両方に合わせる
  fit(mode: string) {
    const lib = OfficeView.lib;
    OfficeView.fitMode = mode === 'width' || mode === 'height' ? mode : 'both';   // 【追加 0.921】最後に合わせた方 (前のファイルを引き継ぐときに使う)
    if (lib) { OfficeView.fitLib(lib.viewer, mode); return; }
    const el = OfficeView.el, c = OfficeView.content;
    if (!c) return;
    const z0 = OfficeView.zoom;
    const w = c.scrollWidth, hh = c.scrollHeight;
    if (!w || !hh) return;
    // Word は 1 枚目の用紙の大きさ、Excel は表全体の大きさに合わせる
    let fw = w, fh = hh;
    const page = c.querySelector && c.querySelector<HTMLElement>('.ofd-page');
    if (page) {
      fw = page.offsetWidth + 32; fh = page.offsetHeight + 32;
      // 【追加 0.4021】内蔵の描き方は高さでは改ページしないので、改ページの無い長い文書 (法令の RTF など) は 1 ページが何十万 px になる。
      //   全体・高さに合わせると下限の 25 % になり、細い帯が出るだけで 1 ページは収まらなかった。横書きの用紙が A4 の比の 2 倍より長いときは、
      //   A4 の比の高さ (縮小画像で 1 ページ目を切るのと同じ) に合わせる
      if (!page.classList.contains('ofd-vert') && page.offsetHeight > page.offsetWidth * A4_RATIO * 2) fh = page.offsetWidth * A4_RATIO + 32;
    }
    const zw = (el.clientWidth - 4) / fw, zh = (el.clientHeight - 4) / fh;
    let z = mode === 'width' ? zw : (mode === 'height' ? zh : Math.min(zw, zh));
    if (!page && mode !== 'height') z = Math.min(z, Math.max(1, z0));
    // 【変更 0.5451】今の倍率と同じなら付け直さない (prefit の見込みが当たったとき。付け直すと文書全体の書式の計算と並べが走る)
    if (Math.abs(Math.max(0.25, Math.min(4, z)) - z0) > 1e-9) OfficeView.setZoom(z);
    if (mode !== 'width') el.scrollTop = 0;
  },
  // ライブラリの表示を合わせる。ページ全体のときは、ページの端が切れないよう少し小さくする
  // (ライブラリの fitPage はページ間の余白を含めずに合わせるため、下端がわずかに隠れる)。
  // 【変更 0.200】縦フィットを全体フィットと分けた (コードレビュー_0193・0199)。ライブラリには高さに
  // 合わせる操作が無いので、描かれている 1 枚目のページの高さを測って倍率を出す。Excel (シート) には
  // 1 ページの高さが無いので、今までどおり全体に合わせる。測れないときも全体に合わせる。
  // ※ ライブラリが描く要素の形 (ページごとの枠の中に canvas) に頼っている。@silurus/ooxml の版を
  //   上げたら、縦フィットで 1 ページの高さが表示領域に収まるかを確かめること。
  async fitLib(v: any, mode: string) {
    try {
      if (mode === 'width') { await v.fitWidth(); return; }
      if (mode === 'height' && OfficeView.lib && OfficeView.lib.kind !== 'xlsx') {
        const h = OfficeView.libPageHeight();
        const avail = OfficeView.el.clientHeight - 32;   // 上下の余白と、横のスクロールバーの分
        if (h > 0 && avail > 50) {
          await v.setScale(Math.max(0.1, Math.min(8, v.getScale() * avail / h)));
          return;
        }
      }
      await v.fitPage();
      await v.setScale(v.getScale() * 0.96);
    } catch (e) { ignored('合わせられなければ今の倍率のまま', e); }
  },
  // ライブラリが描いた 1 枚目のページ (canvas を持つ枠) の、画面上の高さ
  libPageHeight() {
    const c: any = Array.from(OfficeView.el.querySelectorAll('.oc-lib canvas')).find((x: any) => x.getBoundingClientRect().height > 0);
    return c && c.parentElement ? c.parentElement.getBoundingClientRect().height : 0;
  },
  // ライブラリの Excel 表示は、矢印キーなどでセルを選ぶ。そこにフォーカスが
  // あるあいだは、本体のキー操作 (←→ でファイル移動など) を横取りしない。
  ownsKeys(target: Element | null) {
    return !!(OfficeView.lib && OfficeView.lib.kind === 'xlsx' && target && target.closest && target.closest('#view-office'));
  },
  // ステータスバーに足す文字 (シート・ページの枚数)
  statusText(f: FileRec) {
    const c = OfficeView.infoCache.get(fileOf(f));
    if (!c || OfficeView.file !== f.file) return '';
    let s = '';
    if (c.kind === 'sheet' && c.sheets && c.sheets.length) {
      const sh = c.sheets[OfficeView.sheetIndex];
      s = '<span class="sb-sep">│</span><span class="sb-k">シート</span> ' + (OfficeView.sheetIndex + 1) + ' / ' + c.sheets.length +
        (sh ? ' ' + escapeHtml(sh.name) : '');
    } else if (c.kind === 'word' && c.pages) s = '<span class="sb-sep">│</span><span class="sb-k">' + (c.format === 'odp' || c.format === 'fodp' ? 'スライド' : /^f?od[gi]$/.test(c.format) ? 'ページ' : (c.lib ? 'ページ' : c.format === 'ppt' ? 'スライド' : '用紙')) + '</span> ' + c.pages;   // 【変更 0.824】odp はスライド
    else if (c.kind === 'slides' && c.pages) s = '<span class="sb-sep">│</span><span class="sb-k">スライド</span> ' + c.pages;
    // 【変更 0.839】表示の経路 (改良案 U18)。ライブラリで出したか、内蔵の簡易表示か。簡易表示の理由はツールチップに
    // 【追加 0.1082】.ppt の予備の読み取り
    // 【変更 0.1085】.doc の 3 番目の予備の読み取り (@file-viewer/doc) も
    const spare = c.format === 'ppt' ? (c.spare || 'Qolédé (rust/ppt)') :   // 【変更 0.8511】2 番目の予備 (@web-ppt/core) も。【変更 0.10758】自前の rust/ppt だけ
      c.note === OfficeView.DOC_FALLBACK_NOTE ? '@file-viewer/doc' : null;
    if (c.lite && spare) s += '<span class="sb-sep">│</span><span class="sb-k sb-warn sb-route" title="' + escapeHtml((c.note || '') + '予備の読み取り (' + spare + ') で表示しています') + '">予備の読み取り</span>';
    else if (c.lite) s += '<span class="sb-sep">│</span><span class="sb-k sb-warn sb-route" title="' + escapeHtml((c.note || '') + '内蔵の読み取りで表示しているので、図や細かな書式は出ないことがあります') + '">簡易表示</span>';
    else if (c.lib) s += '<span class="sb-sep">│</span><span class="sb-k sb-route" title="表示用ライブラリ (@silurus/ooxml) で表示しています">表示 ライブラリ</span>';
    return s;
  }
};
// 【追加 0.306】型 (中身は OfficeView_ のとおり。後から足す値はここに足す)
export type OfficeViewType = typeof OfficeView_ & {
  jtdReq: number;
  sheetReq: number;
};
export const OfficeView: OfficeViewType = OfficeView_ as OfficeViewType;
// シートを PageBar (下端のページ送りの帯) で切り替える (内蔵の表示のとき)
export const OfficeSheetSource = {
  count: () => (OfficeView.doc && OfficeView.doc.kind === 'sheet') ? OfficeView.doc.sheets.length : 0,
  index: () => OfficeView.sheetTarget >= 0 ? OfficeView.sheetTarget : OfficeView.sheetIndex,   // 【変更 0.463】
  label: (i: number) => {
    const s = OfficeView.doc.sheets[i];
    return (i + 1) + '. ' + s.name + (s.state !== 'visible' ? ' (非表示)' : '') + (s.kind === 'chart' ? ' (グラフ)' : '');
  },
  go: (i: number) => OfficeView.goSheet(i)
};
// 【追加 0.253】一太郎のシート (下端の帯の供給側)
export const JtdSheetSource = {
  count: () => (OfficeView.doc && OfficeView.doc.format === 'jtd' && OfficeView.doc.sheets) ? OfficeView.doc.sheets.length : 0,
  index: () => OfficeView.doc ? OfficeView.doc.current : 0,
  label: (i: number) => (i + 1) + '. ' + OfficeView.doc.sheets[i].name + (i === OfficeView.doc.active ? ' (開いたとき)' : ''),   // 【変更 0.462】札「シート」と重ねない
  go: (i: number) => OfficeView.goJtdSheet(i)
};
/* 【追加 0.9661】表示用ライブラリが文書の作りを断った英語の文 (部品の一覧 [Content_Types].xml が無い・本文の部品が無い・ZIP の見出しの食い違い) を、
 *  壊れたファイルの知らせ (FormatError) にする。0.9651 までは部品の一覧の名前の壊れた pptx が
 *  「ビューワの不具合かもしれません (This file is not an Office Open XML document: the ZIP archive is not an OPC package (missing [Content_Types].xml))」と出た */
export function libFormatError(e: unknown): Error | null {
  const m = String(errMessage(e) || '');
  if (/missing \[Content_Types\]\.xml|not an OPC package/i.test(m)) return new FormatError('部品の一覧 ([Content_Types].xml) がありません', { cause: e });
  if (/has no main document part/i.test(m)) return new FormatError('本文の部品がありません', { cause: e });
  if (/not a readable ZIP package/i.test(m)) return new FormatError('ZIP の中の部品を読めません (名前や見出しが壊れています)', { cause: e });
  if (/slide identity does not match/i.test(m)) return new FormatError('スライドの並びにあるスライドの中身が見つかりません', { cause: e });   // 【追加 0.12184】
  if (/header inconsistency detected/i.test(m)) return new FormatError('ZIP の見出しが食い違っています', { cause: e });
  if (/not an Office Open XML document|not an OOXML \(ZIP\) document/i.test(m)) return new FormatError('Office Open XML の文書の作りになっていません', { cause: e });
  return null;
}
/* 【追加 0.3861】ZIP の書庫の中身を全部展開して CRC を確かめ、壊れていればその FormatError を返す (壊れていない・確かめられないときは null)。
 *  暗号化したもの・OFFICE_PART_BYTES を超えるものは見ない。表示用ライブラリが断った後にだけ呼ぶ */
export async function zipBrokenError(buf: ArrayBuffer): Promise<Error | null> {
  try {
    for (const en of ZipReader.listEntries(buf)) if (!en.encrypted && en.uSize <= OFFICE_PART_BYTES) await ZipReader.extract(buf, en, 0, OFFICE_PART_BYTES);
  } catch (e) { return errorKind(e) === 'format' ? e as Error : null; }
  return null;
}
