// =================================================================================================
// 【追加 0.1118】暗号化した ZIP を開くときに合言葉 (パスワード) を聞く。
//   ・ZIP の目次に暗号化した中身があるときだけ、展開の前に 1 回聞く (納品 ZIP を開くとき・フォルダの中の ZIP を広げるとき)。
//   ・入れた合言葉は、暗号化した 1 件で確かめてから使う (違えば聞き直す。3 回まで)。「合言葉なしで続ける」を選ぶと、
//     暗号化した中身は今までどおり開かずに、ほかを開く。
//   ・入力欄は伏せ字 (type="password")。合言葉はどこにも保存しない (その書庫を展開する間だけ使う)。
// =================================================================================================
import { ZipReader } from '../../common/archive/zip';
import type { ZipEntry } from '../../common/archive/zip';
import { promptPassword } from '../shell/password-prompt';   // 【変更 0.7551】聞く画面は shell/password-prompt に移した (合言葉つきの OpenDocument と共用)

const TRIES = 3;

/* 暗号化した中身のうち、確かめに使える 1 件 (対応している暗号のもの)。無ければ null */
export function encryptedProbe(entries: ZipEntry[]): ZipEntry | null {
  return entries.find(e => e.encrypted && !/[\\/]$/.test(e.name) && (e.method !== 99 || !!e.aes)) || null;
}

/*
 * 暗号化した中身があれば合言葉を聞き、合うものを返す。暗号化した中身が無い・やめた・3 回とも違ったときは null
 * (null でも展開は続ける。暗号化した中身だけ開かない)
 */
export async function askZipPassword(zip: Blob, entries: ZipEntry[], label: string,
  ask: (title: string, message: string) => Promise<string | null> = (t, m) => promptPassword(t, m)): Promise<string | null> {
  const probe = encryptedProbe(entries);
  if (!probe) return null;
  const n = entries.filter(e => e.encrypted).length;
  let msg = '「' + label + '」の中の ' + n.toLocaleString('ja-JP') + ' 件は暗号化されています。合言葉 (パスワード) を入れると開けます。';
  for (let i = 0; i < TRIES; i++) {
    const pw = await ask('暗号化された ZIP', msg);
    if (pw === null) return null;
    if (pw && await ZipReader.checkPassword(zip, probe, pw)) return pw;
    msg = '合言葉が違います。もう一度入れてください (' + (TRIES - 1 - i) + ' 回まで)。';
    if (i === TRIES - 1) return null;
  }
  return null;
}
