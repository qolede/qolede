// =================================================================================================
// 【追加 0.575】3D PDF の案内 (Pdf3d)。PDFium は U3D・PRC の 3D 注釈を描かないので、あることだけ知らせる。
//   見分けは、ファイルの頭と末尾の数 MB で /Subtype の /3D・/RichMedia・/U3D・/PRC を探す。ページごとに注釈を読むより軽い。
//   3D のデータは流れ (stream) なので、辞書は圧縮されず文字のまま見える。末尾も見るのは、データが後ろに置かれることがあるため。
// =================================================================================================
import { ignored } from '../../../common/ignore';
import { PDF_3D_SCAN_BYTES } from '../../../common/limits';
import { showToast } from '../../base/prelude';

const MARK = /\/Subtype\s*\/(?:3D|RichMedia|U3D|PRC)(?![A-Za-z0-9])/;
const latin1 = (u8: Uint8Array) => new TextDecoder('latin1').decode(u8);   // バイト列を 1 バイト 1 字で文字にする

export const Pdf3d = {
  MESSAGE: 'この PDF には 3D モデル (U3D・PRC) があります。3D は表示できません',
  cache: new WeakMap<Blob, Promise<boolean>>(),
  scan(text: string) { return MARK.test(text); },   // 3D の印があるか
  detect(file: Blob): Promise<boolean> {   // 3D の入った PDF か (結果は覚える)
    let p = Pdf3d.cache.get(file);
    if (!p) {
      p = (async () => {
        const n = PDF_3D_SCAN_BYTES;
        if (Pdf3d.scan(latin1(new Uint8Array(await file.slice(0, n).arrayBuffer())))) return true;
        // 区切りをまたぐ印を落とさないよう、少し重ねて読む
        return file.size > n ? Pdf3d.scan(latin1(new Uint8Array(await file.slice(Math.max(0, file.size - n - 32)).arrayBuffer()))) : false;
      })().catch(e => { ignored('読めなければ案内を出さないだけ', e); return false; });
      Pdf3d.cache.set(file, p);
    }
    return p;
  },
  async notice(file: Blob, stale: () => boolean) {   // 3D が入っていれば知らせる
    if (await Pdf3d.detect(file) && !stale()) showToast(Pdf3d.MESSAGE, 'warning');
  }
};
