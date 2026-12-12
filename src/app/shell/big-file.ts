// 【追加 0.2521】大きなファイルは、選んだだけでは読まず、案内と「開く」を出して、押されてから読む (作者の依頼「もっと大きなファイルまで表示」)。
//   0.1761 の図面 (formats/cad/cad-big) の作りを、TIFF 画像と Office 文書にも使えるように共通にしたもの。図面の案内の文と覚え方は変えていない。
//   ふだんの上限 (soft) を超え、読める上限 (hard) までのファイルが対象。hard を超えるものは理由だけを出す。
//   押したファイルは、このページを開いている間は覚えておき、次からはすぐ読む (鍵は成果品の中の位置と名前・大きさ・更新日時。0.1851 の R2)。
//   深い所 (TIFF の Worker に渡す前など) は FileRec を持たないので、押したファイルの中身 (Blob) も覚え、limitOf で上限を引く
import { showUnsupported, Reopen } from './unsupported';
import { pageEl } from '../base/prelude';
import { BIG_LIMITS, bigLimitOf, bigOpened, type BigKind } from '../base/big-limit';
import type { FileRec } from '../base/file-rec';
import { mbText } from '../../common/size-text';

type BigSpec = { soft: number; hard: number; what: string; hint: string; title: string };
// 目安はコンテナの Chrome で測った値 (0.1761 の図面、0.2521 の TIFF・Word。作業の報告 bigfile-2521/大きなファイルの上限_2521.md)
const SPEC: Record<BigKind, BigSpec> = {
  cad: { ...BIG_LIMITS.cad, what: '図面', hint: '目安: 300 MB の図面で 10 秒ほど、メモリー 1〜2 GB', title: 'この大きな図面を読み込んで表示します' },
  tiff: { ...BIG_LIMITS.tiff, what: '画像', hint: '目安: 700 MB の TIFF で数秒、メモリー 2 GB ほど', title: 'この大きな画像を読み込んで表示します' },
  office: { ...BIG_LIMITS.office, what: '文書', hint: '目安: 600 MB の文書で数秒、メモリー 2 GB ほど', title: 'この大きな文書を読み込んで表示します' },
};

/** 覚える鍵。id (成果品の中の位置と名前) に、ファイルの大きさと更新日時を足す (0.1851 の R2) */
const keyOf = (fd: FileRec) => fd.id + '\u0000' + (fd.file ? fd.file.size + '\u0000' + (fd.file.lastModified || 0) : '');

export const BigFile = {
  /** 「開く」を押したファイル (keyOf)。種類ごと */
  ok: <Record<BigKind, Set<string>>>{ cad: new Set(), tiff: new Set(), office: new Set() },
  /** 「開く」を押したファイルの中身。FileRec の無い所 (TIFF の復号の入口など) で上限を引く */
  blobs: bigOpened,
  soft(kind: BigKind): number { return SPEC[kind].soft; },
  hard(kind: BigKind): number { return SPEC[kind].hard; },
  /** 大きさの確かめが要るか (ふだんの上限を超えていて、まだ「開く」を押していない) */
  needsAsk(kind: BigKind, fd: FileRec, size: number): boolean { return size > SPEC[kind].soft && !BigFile.ok[kind].has(keyOf(fd)); },
  /** 読むときの上限 (押したものは hard) */
  maxBytes(kind: BigKind, fd: FileRec): number { return BigFile.ok[kind].has(keyOf(fd)) ? SPEC[kind].hard : SPEC[kind].soft; },
  /** 中身 (Blob) から読むときの上限 (押したものは hard)。一覧の縮小画像など、押していないものは soft のまま */
  limitOf(kind: BigKind, blob: Blob): number { return bigLimitOf(kind, blob); },
  /** 案内と「開く」を出す。hard を超えるものは理由だけ */
  ask(kind: BigKind, fd: FileRec, size: number) {
    const s = SPEC[kind];
    if (size > s.hard) {
      showUnsupported('この' + s.what + 'は ' + mbText(size) + ' あり、読める大きさ (' + mbText(s.hard) + ') を超えるため開けません。');
      return;
    }
    showUnsupported('大きな' + s.what + 'です (' + mbText(size) + ')。読むのに時間がかかり、パソコンのメモリーを多く使います (' + s.hint + ')。「開く」を押すと読みます。');
    const b = Reopen.button();   // 「読み直す」と同じ見た目・同じ片付け (showUnsupported が次に消す)
    b.textContent = '開く';
    b.title = s.title;
    b.addEventListener('click', () => {   // Reopen.run (開き直す) より先に覚える
      BigFile.ok[kind].add(keyOf(fd));
      if (fd.file) BigFile.blobs[kind].add(fd.file as Blob);
    }, { capture: true });
    pageEl('unsupported-main').insertAdjacentElement('afterend', b);
    b.focus();
  },
};
