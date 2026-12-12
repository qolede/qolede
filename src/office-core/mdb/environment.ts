// 【追加 0.2931】mdb-reader の environment (展開と暗号の解除) の代わり。tools/mdb-shim-plugin.mjs が差し替える。
// 展開 (添付ファイルの zlib) は common/inflate64 (rust/kernels) で行う。暗号の解除は持たない: パスワードで暗号化した .accdb
// (Office の暗号化) は、パスワードが無ければどのみち開けないので、呼ばれたら「パスワードで保護されています」と断る
// (Access 97〜2003 のデータベースのパスワードは暗号ではなく、ここを通らずに読める)。
import { Buffer } from 'buffer';
import { inflate64 } from '../../common/inflate64';
import { MDB_ATTACHMENT_BYTES } from '../../common/limits';

/** 暗号化した Access データベースを読もうとしたときの知らせ (mdb.ts が見分ける) */
export class MdbEncryptedError extends Error {
  constructor() { super('パスワードで保護 (暗号化) された Access データベースです。'); this.name = 'MdbEncryptedError'; }
}

// zlib の包み (先頭 2 バイト・末尾 4 バイトの検査値) を外して展開する。包みが無ければそのまま Deflate として読む
function inflate(data: Uint8Array): Buffer {
  const zlib = data.length > 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0;
  return Buffer.from(inflate64(zlib ? data.subarray(2) : data, MDB_ATTACHMENT_BYTES, false));
}

export const environment = {
  inflate,
  createDecipheriv(): never { throw new MdbEncryptedError(); },
  createHash(): never { throw new MdbEncryptedError(); },
};
