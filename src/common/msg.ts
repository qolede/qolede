// 【追加 0.12101】Outlook のメール (.msg・.oft) を .eml (MIME) に組み直す。読みと組み直しは rust/kernels/src/base/msg.rs。
// 出来た .eml は、メールの表示 (formats/text/mail-view) がそのまま読む
import { takeResult, withKernels } from './wasm/kernels';
import { MSG_FILE_BYTES } from './limits';
import { mbText } from './size-text';

/* 組み直した .eml を返す。読めないときは、理由を書いた例外 */
export function msgToEml(data: Uint8Array): Uint8Array {
  if (data.length > MSG_FILE_BYTES) throw new Error('ファイルが大きすぎます (' + mbText(MSG_FILE_BYTES) + ' まで)');
  return withKernels((k, put) => {
    const p = put(data);
    const code = k.msg_to_eml(p.ptr, p.len);
    if (code !== 0) throw new Error(code === 2 ? 'Outlook のメールの中身がありません' : 'Outlook のメールの形式ではありません');
    return takeResult(k);
  });
}
