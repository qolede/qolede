// 【追加 0.445】「このファイルは表示できません」の案内を出す。表示の振り分け (06-preview)・Office の表示 (06-office-view)・
// TIFF のページ送り (16-layers-pages) が使う。0.444 までは 06-preview.ts にあり、Office の表示は案内のために
// 振り分けのファイルを読んでいた (振り分けも Office の表示を読むので、互いに読み合っていた)。中身は変えずに移した。
import { pageEl } from './00-prelude';

export function showUnsupported(message = '電子成果品ビューワは、このファイル形式のプレビューに対応していません。') {
  pageEl('unsupported-main').textContent = message;
  pageEl('view-unsupported').style.display = 'flex';
}
