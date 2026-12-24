// 【追加 0.450】標準 PDF の表示の窓口 (NativePdf) と PDF の属性 (PdfMetadata)。
// 0.449 までは 14-pdf-meta-auth.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
import { errMessage } from '../../../common/errors';   // 【追加 0.3751】
import { pageEl } from '../../base/prelude';
import { AppState } from '../../base/app-state';
import { fileOf } from '../../base/file-rec';
import { PdfAsync, PdfDisplay, PdfPane, isPreviewStale } from './pdf-view';
import { FileInfo } from '../../shell/file-info';   // 【変更 0.450】0.449 までは 15-file-info から
import type { FileRec } from '../../base/file-rec';
// =================================================================================================
// 【新設 v0.89】ファイル属性 / EXIF の抽出
//   管理XML由来の属性(従来から表示)に加えて、
//     ・ファイルそのものの形式・バージョン
//     ・DXF の ASCII / バイナリ の別、$ACADVER
//     ・DWG のバージョン(AC1015=2000 …)
//     ・SXF(SFC/P21)のレベル・схема・作成システム
//     ・JWW のバージョン
//     ・テキスト/XML の文字コード
//     ・画像の画素数・ページ数
//     ・JPEG/TIFF の EXIF(撮影日時・機種・GPS 等)
//   を表示する。電子成果品のチェック(要領適合の確認)で実際に必要になる情報。
// =================================================================================================
// 内蔵ビューワ内部は別オリジンの場合があり、loadを成功判定には使えない。
export const NativePdf = {
  timer: null as ReturnType<typeof setTimeout> | null, WAIT_MS: 3000, CONFIRM_MS: 500, MAX_WAIT_MS: 30000,
  stop() {   // 見張りをやめて案内を消す
    clearTimeout(NativePdf.timer);
    NativePdf.timer = null;
    pageEl('native-pdf-help').hidden = true;
  },
  help(message: string) {   // 案内を出す
    pageEl('native-pdf-message').textContent = message;
    pageEl('native-pdf-help').hidden = false;
  },
  inspect(frame: HTMLIFrameElement) {   // 枠の中の様子 (ok 表示できた・loading・blank 空・unknown)
    try {
      const d = frame.contentDocument;
      if (!d) return 'unknown';
      if (d.readyState !== 'complete') return 'loading';
      if (d.contentType === 'application/pdf') return 'ok';
      if (d.URL === 'about:blank') return 'blank';
      if (d.contentType === 'text/html' && d.body && !d.body.textContent.trim() && !d.body.children.length) return 'blank';
      return 'unknown';
    } catch { return 'unknown'; }
  },
  // ブラウザの標準 PDF 表示で開いた後、空のままでないかを見張る (空のままなら PDFium の表示に替える)
  watch(token: number) {
    NativePdf.stop();
    let waited = 0, confirmed = false;
    const check = () => {   // ブラウザーの PDF の表示が出たかを確かめる
      NativePdf.timer = null;
      if (isPreviewStale(token) || PdfDisplay.activeMode !== 'native') return;
      if (document.hidden) { schedule(NativePdf.WAIT_MS); return; }
      const state = NativePdf.inspect(document.getElementById('view-doc') as HTMLIFrameElement);
      if (state === 'ok') { NativePdf.stop(); return; }
      if (state === 'blank') {
        if (!confirmed) { confirmed = true; schedule(NativePdf.CONFIRM_MS); return; }
        if (!PdfDisplay.fallback('pdfjs', token, '標準PDF表示が空のままです。')) {
          PdfDisplay.failed(token, '標準PDF表示が空のままです。');   // 【追加 0.839】
          NativePdf.help('PDFiumと標準PDFの両方で表示を確認できませんでした。再試行する場合は');
        }
        return;
      }
      confirmed = false;
      if (state === 'loading' && waited < NativePdf.MAX_WAIT_MS) {
        schedule(NativePdf.WAIT_MS);
        return;
      }
      NativePdf.help(state === 'loading'
        ? '標準PDFの読み込みが終わりません。別の方式で表示する場合は'
        : '標準PDFの表示状態を確認できません。白画面・ダウンロードになった場合は');
    };
    const schedule = (ms: number) => {   // ms 後にもう一度確かめる (隠れている間は待ちに数えない)
      NativePdf.timer = setTimeout(() => { if (!document.hidden) waited += ms; check(); }, ms);
    };
    schedule(NativePdf.WAIT_MS);
  }
};

export const PdfMetadata = {
  cache: new WeakMap<Blob, string>(),
  cancel: null as (() => void) | null,
  paper(page: { view: number[]; userUnit?: number; rotate?: number }) {
    const box = page.view, unit = page.userUnit || 1;
    let w = Math.abs(box[2] - box[0]) * unit * 25.4 / 72;
    let h = Math.abs(box[3] - box[1]) * unit * 25.4 / 72;
    if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) return '寸法不明';
    if (Math.abs(page.rotate || 0) % 180 === 90) [w, h] = [h, w];
    const short = Math.min(w, h), long = Math.max(w, h);
    // 許容差は従来の±2mmに統一。B列はJIS寸法。
    const sizes = [['A0',841,1189],['A1',594,841],['A2',420,594],['A3',297,420],
      ['A4',210,297],['A5',148,210],['A6',105,148],['B0',1030,1456],['B1',728,1030],
      ['B2',515,728],['B3',364,515],['B4',257,364],['B5',182,257],['B6',128,182]];
    const match = sizes.find(([, a, b]) => Math.abs((a as any) - short) <= 2 && Math.abs((b as any) - long) <= 2);
    return w.toFixed(1) + ' × ' + h.toFixed(1) + ' mm' +
      (match ? '／' + match[0] + ' ' + (w >= h ? '横' : '縦') + '相当（推定）' : '／定形判定なし');
  },
  // 【変更 0.161】「Z」(UTC) の後に時差が続く書き方は、時差が 0 のとき
  // (D:20240102030405Z00'00' など) だけ UTC として読む。0.160 は Z の後の
  // 数字を何でも受け付け、Z09'00' や Z99'99' も UTC と出していた。UTC と
  // 9 時間の時差は食い違っていてどちらが正しいか分からないので、こうした
  // 値は codex 0.160 と同じく元の文字列のまま出す。+09'00 のように末尾の '
  // を省いた書き方 (PDF 2.0) も受け付けているのと揃え、Z00'00 / Z0000 /
  // Z00 も UTC とする。
  date(value: unknown) {
    if (!value) return null;
    const text = String(value);
    const normalized = text.trim().replace(/Z00(?:'?00)?'?$/i, 'Z');
    const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}(?:'?\d{2})?'?)?$/i.exec(normalized);
    if (!m) return text;
    const year = Number(m[1]), month = Number(m[2] || 1), day = Number(m[3] || 1);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
        Number(m[4] || 0) > 23 || Number(m[5] || 0) > 59 || Number(m[6] || 0) > 59) return text;
    const zone = m[7] ? m[7].replaceAll('\'', '').toUpperCase() : '';
    const utc = zone === 'Z';
    if (zone && !utc && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(3) || 0) > 59)) return text;
    let result = m[1] + (m[2] ? '-' + m[2] : '') + (m[3] ? '-' + m[3] : '');
    if (m[4]) result += ' ' + m[4] + ':' + (m[5] || '00') + ':' + (m[6] || '00');
    if (utc) result += ' UTC';
    else if (zone) {
      result += ' UTC' + zone.slice(0, 3) + ':' + (zone.slice(3, 5) || '00');
    } else if (m[4]) result += '（タイムゾーン不明）';
    return result;
  },
  // PDF の情報 (版・ページ数・作成者・作成日時など) を情報の欄の行 (HTML) にする。結果はファイルごとに覚える
  async html(fileData: FileRec) {
    const cached = PdfMetadata.cache.get(fileOf(fileData));
    if (cached) return cached;
    if (PdfMetadata.cancel) PdfMetadata.cancel();
    const token = AppState.previewToken;
    let task: any, worker: any, url: string, page: any;   // task・page は pdf.js と同じ形の窓口のもの
    const operation = PdfAsync.operation(PdfAsync.INFO_MS, 'PDF情報の取得が12秒以内に終わりませんでした。');
    const cancel = () => operation.cancel(new Error('PDF情報取得を中止しました。'));   // 取り出しを中止する
    PdfMetadata.cancel = cancel;
    const check = () => {   // 中止されたか、表示が替わっていれば例外にする
      operation.check();
      if (isPreviewStale(token)) throw new Error('表示が切り替わりました。');
    };
    try {
      let pdf;
      const s = PdfPane.session;
      if (s && s.fileData === fileData && s.pdf && PdfPane.current(s)) pdf = s.pdf;
      else {
        await operation.wait(window.ensurePdfJs()); check();
        worker = window.createPdfWorker();
        if (!worker || !window.pdfjsLib) throw new Error('PDF情報を取得できません。');
        url = URL.createObjectURL(fileOf(fileData));
        // isEvalSupported・cMapPacked・CMapReaderFactory は pdf.js (0.183 まで) の名残。PDFium の窓口 (src/pdfium/loader.ts) は読まない
        task = window.pdfjsLib.getDocument({ url, worker, isEvalSupported: false,
          cMapPacked: true, CMapReaderFactory: window.PdfCMapReaderFactory });
        task.onPassword = (updatePassword: (pw: string | null) => void) => {
          operation.cancel(new Error('暗号化PDFの情報はPDFiumで開いて確認してください。'));
          updatePassword(null);   // 【追加 0.212】読み込み役の待ちを終わらせる (コードレビュー_0209 の M4)
        };
        pdf = await operation.wait(task.promise); check();
      }
      let metadata;
      try { metadata = await operation.wait(pdf.getMetadata()); }
      catch { check(); metadata = null; }
      check();
      // 表示中のページや描画用scaleを使わず、必ず先頭ページの実寸を読む。
      page = await operation.wait(pdf.getPage(1)); check();
      const info = (metadata && metadata.info) || {};
      let html = FileInfo.row('ページ数', pdf.numPages + ' ページ');
      html += FileInfo.row('先頭ページの表示領域', PdfMetadata.paper(page));
      html += FileInfo.row('用紙判定について', '表示領域（CropBox）から推定。トリミング前の用紙寸法とは異なる場合があります。' +
        (pdf.numPages > 1 ? ' 2ページ目以降の用紙サイズは未確認です。' : ''));
      // 【変更 0.160】PDF の中に書かれた値の行は、Creator / Producer と同じく
      // 元の項目名を添えて揃えた。
      // 【変更 0.161】日時には「PDF」も付けた (codex 0.160 の名前)。0.160 の
      // 「更新日時（ModDate）」は、ファイル属性の「更新日時」(ファイルの
      // 保存日時) と頭が同じで、並ぶと見分けにくかった。
      if (info.Title) html += FileInfo.row('題名（Title）', info.Title);
      if (info.Author) html += FileInfo.row('作成者（Author）', info.Author);
      if (info.Creator) html += FileInfo.row('作成ソフト（Creator）', info.Creator);
      if (info.Producer) html += FileInfo.row('PDF生成ソフト（Producer）', info.Producer);
      if (info.CreationDate) html += FileInfo.row('PDF作成日時（CreationDate）', PdfMetadata.date(info.CreationDate));
      if (info.ModDate) html += FileInfo.row('PDF更新日時（ModDate）', PdfMetadata.date(info.ModDate));
      if (info.PDFFormatVersion) html += FileInfo.row('PDF解析バージョン', info.PDFFormatVersion);
      check();
      // メタデータ取得に失敗した場合は、次回もう一度試せるようキャッシュしない。
      if (metadata) PdfMetadata.cache.set(fileOf(fileData), html);
      return html;
    } catch (e) {
      return FileInfo.row('PDF詳細情報', errMessage(e));
    } finally {
      operation.finish();
      if (PdfMetadata.cancel === cancel) PdfMetadata.cancel = null;
      // 借りた文書は破棄しない。専用に開いた文書だけを閉じる。
      try { if (page && task) page.cleanup(); } catch {}
      PdfAsync.release(task, worker).then(() => { if (url) URL.revokeObjectURL(url); });
    }
  }
};

