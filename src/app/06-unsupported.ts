// 【追加 0.445】「このファイルは表示できません」の案内を出す。表示の振り分け (06-preview)・Office の表示 (06-office-view)・
// TIFF のページ送り (16-layers-pages) が使う。0.444 までは 06-preview.ts にあり、Office の表示は案内のために
// 振り分けのファイルを読んでいた (振り分けも Office の表示を読むので、互いに読み合っていた)。中身は変えずに移した。
import { pageEl } from './00-prelude';

// 【追加 0.901】表示中のファイルを読み直す (0.877 のレビューの R3・提案 P2 のうち小さく入る範囲)。07-show-preview が run を入れる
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
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });   // 画面の共通キー (送りなど) に渡さない
    return b;
  }
};
// 【変更 0.901】retry を渡すと、文の下に「読み直す」を出す (読み込みの失敗の案内だけ。形式に対応していない案内には出さない)
export function showUnsupported(message = '電子成果品ビューワは、このファイル形式のプレビューに対応していません。', retry = false) {
  const main = pageEl('unsupported-main'), host = pageEl('view-unsupported');
  main.textContent = message;
  for (const b of host.querySelectorAll('.qd-reopen')) b.remove();
  if (retry) main.insertAdjacentElement('afterend', Reopen.button());
  host.style.display = 'flex';
}
