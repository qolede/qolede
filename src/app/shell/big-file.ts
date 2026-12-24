// 【追加 0.2871】大きなファイルは、選んだだけでは読まず、案内と「開く」を出して、押されてから読む (作者の依頼「もっと大きなファイルまで表示」)。
//   0.1761 の図面 (formats/cad/cad-big) の作りを、TIFF 画像と Office 文書にも使えるように共通にしたもの。図面の案内の文と覚え方は変えていない。
//   ふだんの上限 (soft) を超え、読める上限 (hard) までのファイルが対象。hard を超えるものは理由だけを出す。
//   押したファイルは、このページを開いている間は覚えておき、次からはすぐ読む (鍵は成果品の中の位置と名前・大きさ・更新日時。0.1851 の R2)。
//   深い所 (TIFF の Worker に渡す前など) は FileRec を持たないので、押したファイルの中身 (Blob) も覚え、limitOf で上限を引く
// 【変更 0.3961】「開く」を押させず、進み具合を出しながらそのまま読む (作者の求め「プログレスインジケータを出して、そのまま開くのとほぼ変わらないように」
//   「図面だけでなく他のファイルも」)。needsAsk が hard までのファイルを「押した」ものとして覚え (autoOpen)、後の作り (上限・縮小画像を作らない所) は
//   0.3960 までと同じ道を通る。待ちの表示と「中止」は、図面は formats/cad/cad-loading、文書は formats/office/office-view、画像は shell/preview-strategies。
//   確かめを残すのは 2 つ: hard を超えるもの (理由だけ) と、メモリーの少ない PC (navigator.deviceMemory が LOW_MEMORY_GB 以下) で
//   落ちる心配があるもの (今までどおり案内と「開く」。文にメモリーの量を添える)
import { showUnsupported, Reopen } from './unsupported';
import { pageEl } from '../base/prelude';
import { BIG_LIMITS, bigLimitOf, bigOpened, type BigKind } from '../base/big-limit';
import type { FileRec } from '../base/file-rec';
import { mbText } from '../../common/size-text';

type BigSpec = { soft: number; hard: number; what: string; hint: string; title: string };   // 大きなファイルの扱い (確かめを出す大きさ・開かない大きさ・文)
// 目安はコンテナの Chrome で測った値 (0.1761 の図面、0.2871 の TIFF・Word。作業の報告 大きなファイルの上限_2521.md)
const SPEC: Record<BigKind, BigSpec> = {
  cad: { ...BIG_LIMITS.cad, what: '図面', hint: '目安: 300 MB の図面で 10 秒ほど、メモリー 1〜2 GB', title: 'この大きな図面を読み込んで表示します' },
  tiff: { ...BIG_LIMITS.tiff, what: '画像', hint: '目安: 700 MB の TIFF で数秒、メモリー 2 GB ほど', title: 'この大きな画像を読み込んで表示します' },
  office: { ...BIG_LIMITS.office, what: '文書', hint: '目安: 600 MB の文書で数秒、メモリー 2 GB ほど', title: 'この大きな文書を読み込んで表示します' },
};

/** 覚える鍵。id (成果品の中の位置と名前) に、ファイルの大きさと更新日時を足す (0.1851 の R2) */
const keyOf = (fd: FileRec) => fd.id + '\u0000' + (fd.file ? fd.file.size + '\u0000' + (fd.file.lastModified || 0) : '');

/** 【追加 0.3961】これ以下のメモリー (GB) の PC では、大きなファイルを読む前に今までどおり確かめる。
 *  大きなファイルは中身の 3〜15 倍のメモリーを使う (0.1761・0.2871・検討 3541 の実測: 300 MB の dcz で 1〜2 GB、100 MB の DXF で 1.5 GB)。
 *  Chrome・Edge の navigator.deviceMemory は 0.25〜8 に丸めた値 (8 GB 以上は 8)。分からないブラウザーは確かめない */
export const LOW_MEMORY_GB = 4;
/** PC のメモリー (GB)。分からなければ null */
export function deviceMemoryGb(): number | null {
  const m = (globalThis.navigator as any)?.deviceMemory;
  return typeof m === 'number' && m > 0 ? m : null;
}

export const BigFile = {
  /** 「開く」を押したファイル (keyOf)。種類ごと */
  ok: { cad: new Set(), tiff: new Set(), office: new Set() } as Record<BigKind, Set<string>>,
  /** 「開く」を押したファイルの中身。FileRec の無い所 (TIFF の復号の入口など) で上限を引く */
  blobs: bigOpened,
  soft(kind: BigKind): number { return SPEC[kind].soft; },   // ふだんの上限 (これを超えれば確かめる)
  hard(kind: BigKind): number { return SPEC[kind].hard; },   // 読める上限
  /** 大きさの確かめが要るか。【変更 0.3961】ふだんの上限を超え読める上限 (hard) までのものは、メモリーの少ない PC でなければ確かめずに
   *  「開く」を押したものとして覚え (autoOpen)、false を返す。hard を超えるもの・メモリーの少ない PC は true (ask が理由か「開く」を出す) */
  needsAsk(kind: BigKind, fd: FileRec, size: number): boolean {
    if (size <= SPEC[kind].soft || BigFile.ok[kind].has(keyOf(fd))) return false;
    if (size > SPEC[kind].hard) return true;
    const gb = deviceMemoryGb();
    if (gb !== null && gb <= LOW_MEMORY_GB) return true;
    BigFile.autoOpen(kind, fd);
    return false;
  },
  /** 【追加 0.3961】「開く」を押したのと同じに覚える (読める上限が hard になる。一覧の縮小画像は今までどおり作らない) */
  autoOpen(kind: BigKind, fd: FileRec) {
    BigFile.ok[kind].add(keyOf(fd));
    if (fd.file) BigFile.blobs[kind].add(fd.file as Blob);
  },
  /** 【追加 0.3961】ふだんの上限を超える大きなファイルか (待ちの表示ですぐ「中止」を出す・大きさを添える) */
  isBig(kind: BigKind, size: number): boolean { return size > SPEC[kind].soft; },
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
    // 【変更 0.3961】ここへ来るのはメモリーの少ない PC だけ (needsAsk)。分かるメモリーの量を添える
    const gb = deviceMemoryGb();
    showUnsupported('大きな' + s.what + 'です (' + mbText(size) + ')。読むのに時間がかかり、パソコンのメモリーを多く使います (' + s.hint + ')。'
      + (gb !== null && gb <= LOW_MEMORY_GB ? 'このパソコンのメモリーは約 ' + gb + ' GB で、読んでいる途中でブラウザーのタブが落ちることがあります。' : '')
      + '「開く」を押すと読みます。');
    const b = Reopen.button();   // 「読み直す」と同じ見た目・同じ片付け (showUnsupported が次に消す)
    b.textContent = '開く';
    b.title = s.title;
    b.addEventListener('click', () => BigFile.autoOpen(kind, fd), { capture: true });   // Reopen.run (開き直す) より先に覚える
    pageEl('unsupported-main').insertAdjacentElement('afterend', b);
    b.focus();
  },
};
