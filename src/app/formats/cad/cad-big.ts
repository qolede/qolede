// 【追加 0.1761】大きな図面 (CAD_FILE_BYTES = 50 MB を超えるもの) は、選んだだけでは読まず、「開く」を押してから読む (作者の選択)。
//   0.1760 までは 50 MB を超える図面を一切読まなかった (17_進捗図（ハッチングなし）.dcz の 299 MB が開けない、作者の知らせ)。
//   上限は CAD_FILE_MAX_BYTES (1 GB)。押したファイルは、このページを開いている間は覚えておき、次からはすぐ読む
import { showUnsupported, Reopen } from '../../shell/unsupported';
import { pageEl } from '../../base/prelude';
import { CAD_FILE_BYTES, CAD_FILE_MAX_BYTES } from '../../../common/limits';
import type { FileRec } from '../../base/file-rec';

const mbText = (n: number) => Math.round(n / 1048576).toLocaleString() + ' MB';

export const BigCad = {
  /** 「開く」を押したファイル (FileRec の id) */
  ok: new Set<string>(),
  /** 大きさの確かめが要るか (50 MB を超えていて、まだ「開く」を押していない) */
  needsAsk(fd: FileRec, size: number): boolean { return size > CAD_FILE_BYTES && !BigCad.ok.has(fd.id); },
  /** 読むときの上限 (押したものは 1 GB) */
  maxBytes(fd: FileRec): number { return BigCad.ok.has(fd.id) ? CAD_FILE_MAX_BYTES : CAD_FILE_BYTES; },
  /** 案内と「開く」を出す。1 GB を超えるものは理由だけ */
  ask(fd: FileRec, size: number) {
    if (size > CAD_FILE_MAX_BYTES) {
      showUnsupported('この図面は ' + mbText(size) + ' あり、読める大きさ (' + mbText(CAD_FILE_MAX_BYTES) + ') を超えるため開けません。');
      return;
    }
    showUnsupported('大きな図面です (' + mbText(size) + ')。読むのに時間がかかり、パソコンのメモリーを多く使います (目安: 300 MB の図面で 10 秒ほど、メモリー 1〜2 GB)。「開く」を押すと読みます。');
    const b = Reopen.button();   // 「読み直す」と同じ見た目・同じ片付け (showUnsupported が次に消す)
    b.textContent = '開く';
    b.title = 'この大きな図面を読み込んで表示します';
    b.addEventListener('click', () => { BigCad.ok.add(fd.id); }, { capture: true });   // Reopen.run (開き直す) より先に覚える
    pageEl('unsupported-main').insertAdjacentElement('afterend', b);
    b.focus();
  },
};
