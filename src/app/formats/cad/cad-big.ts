// 【追加 0.1761】大きな図面 (CAD_FILE_BYTES = 50 MB を超えるもの) は、選んだだけでは読まず、「開く」を押してから読む (作者の選択)。
//   0.1760 までは 50 MB を超える図面を一切読まなかった (17_進捗図（ハッチングなし）.dcz の 299 MB が開けない、作者の知らせ)。
//   上限は CAD_FILE_MAX_BYTES (1 GB)。押したファイルは、このページを開いている間は覚えておき、次からはすぐ読む
// 【変更 0.2871】中身は TIFF・Office と共通の shell/big-file に移した (案内の文・覚え方は同じ)。ここは図面の分の窓口
import { BigFile } from '../../shell/big-file';
import type { FileRec } from '../../base/file-rec';

export const BigCad = {
  /** 「開く」を押したファイル (BigFile の図面の分と同じもの) */
  ok: BigFile.ok.cad,
  needsAsk(fd: FileRec, size: number): boolean { return BigFile.needsAsk('cad', fd, size); },   // 大きいので確かめが要るか
  maxBytes(fd: FileRec): number { return BigFile.maxBytes('cad', fd); },   // 読む大きさの上限
  ask(fd: FileRec, size: number) { BigFile.ask('cad', fd, size); },   // 開くかを確かめる欄を出す
};
