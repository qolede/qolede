// 【追加 0.445】「このファイルは表示できません」の案内を出す。表示の振り分け (shell/preview-strategies)・Office の表示 (formats/office/office-view)・
// TIFF のページ送り (formats/image/tiff-pager)・書庫・音声・動画・テキストの表示などが使う (0.1012 で注釈の名前を今のものに)。0.444 までは 06-preview.ts にあり、Office の表示は案内のために
// 振り分けのファイルを読んでいた (振り分けも Office の表示を読むので、互いに読み合っていた)。中身は変えずに移した。
import { pageEl } from '../base/prelude';
import { CadEmpty } from '../formats/cad/cad-empty';   // 【変更 0.1011】0.1010 まではこのファイルにあった (案内を出すときに、図面の案内の印を下ろす)
import { keepOwnKeys } from '../../common/html';   // 【追加 0.2281】Enter・Space を画面の共通キーに渡さない (48 回目のレビュー RF1)

// 【追加 0.901】表示中のファイルを読み直す (0.877 のレビューの R3・提案 P2 のうち小さく入る範囲)。shell/show-preview が run を入れる
// (ここから showPreview を読むと読み合いになるため)。同じファイルを選び直しても開き直さない作り (履歴が同じ項目で埋まらないように) なので、
// 中止・一時的な失敗 (他のソフトが掴んでいた・置き場所が一瞬切れた) の後は、ほかのファイルへ移って戻るしか読み直す手立てが無かった
export const Reopen = {
  run: null as (() => void) | null,
  /** 「読み直す」のボタンを作る */
  button(): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'qd-reopen';
    b.textContent = '読み直す';
    b.title = '表示中のファイルを、もう一度読み込みます';
    b.addEventListener('click', () => { if (Reopen.run) Reopen.run(); });
    keepOwnKeys(b);   // 画面の共通キー (送りなど) に渡さない
    return b;
  }
};
// 書庫の目次の差し込み口 (ArchiveView) は 0.1011 で shell/archive-view.ts へ移した
// 【変更 0.901】retry を渡すと、文の下に「読み直す」を出す (読み込みの失敗の案内だけ。形式に対応していない案内には出さない)
export function showUnsupported(message = '電子成果品ビューワは、このファイル形式のプレビューに対応していません。', retry = false) {
  const main = pageEl('unsupported-main'), host = pageEl('view-unsupported');
  main.textContent = message;
  host.classList.remove('vu-over', 'vu-busy');   // 【変更 0.1772】図面の読み込みの待ち (vu-busy) も。【追加 0.902】図面に重ねる案内 (CadEmpty) の後でも、ふつうの案内の形に戻す
  CadEmpty.shown = false;
  for (const b of host.querySelectorAll('.qd-reopen, .qd-zip-in, .qd-busy')) b.remove();   // 【変更 0.954】書庫の目次 (.qd-zip-in) も消す。【変更 0.960】書庫の展開の待ち・中止の文 (.qd-busy) も
  if (retry) main.insertAdjacentElement('afterend', Reopen.button());
  host.style.display = 'flex';
}

// 図形の無い図面の案内 (CadEmpty) は 0.1011 で formats/cad/cad-empty.ts へ移した

// 【追加 0.2661】形式は分かるが表示できないファイルに、何のファイルかと開く方法を書く (DocuWorks)。
// 今までは「このファイル形式のプレビューに対応していません」だけで、先頭が文字に見えると文字として出すこともあった。
// 名前は拡張子で決める (DocuWorks の先頭は 0x60 の 1 バイトだけで、印として弱い)。当てはまらなければ null
const KNOWN_UNSUPPORTED: Record<string, string> = {
  xdw: 'DocuWorks 文書 (.xdw)',
  xbd: 'DocuWorks バインダー (.xbd)',
};
export function knownUnsupportedText(name: string): string | null {
  const m = /\.([^./\\]+)$/.exec(name);
  const kind = m ? KNOWN_UNSUPPORTED[m[1].toLowerCase()] : undefined;
  if (!kind) return null;
  return 'このファイルは ' + kind + ' です。電子成果品ビューワは DocuWorks の形式に対応していません。' +
    '無料の DocuWorks Viewer Light (富士フイルムビジネスイノベーションの配布) で開けます。' +
    '電子納品では、受注者に PDF で出し直してもらうこともできます。';
}
