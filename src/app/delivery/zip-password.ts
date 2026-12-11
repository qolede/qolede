// =================================================================================================
// 【追加 0.1118】暗号化した ZIP を開くときに合言葉 (パスワード) を聞く。
//   ・ZIP の目次に暗号化した中身があるときだけ、展開の前に 1 回聞く (納品 ZIP を開くとき・フォルダの中の ZIP を広げるとき)。
//   ・入れた合言葉は、暗号化した 1 件で確かめてから使う (違えば聞き直す。3 回まで)。「合言葉なしで続ける」を選ぶと、
//     暗号化した中身は今までどおり開かずに、ほかを開く。
//   ・入力欄は伏せ字 (type="password")。合言葉はどこにも保存しない (その書庫を展開する間だけ使う)。
// =================================================================================================
import { ZipReader } from '../../common/zip';
import type { ZipEntry } from '../../common/zip';

const TRIES = 3;

/** 暗号化した中身のうち、確かめに使える 1 件 (対応している暗号のもの)。無ければ null */
export function encryptedProbe(entries: ZipEntry[]): ZipEntry | null {
  return entries.find(e => e.encrypted && !/[\\/]$/.test(e.name) && (e.method !== 99 || !!e.aes)) || null;
}

/** 合言葉を聞く画面 (dialog)。入れた文字か、やめたら null */
function promptPassword(title: string, message: string): Promise<string | null> {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'qd-pw-dialog';
    dlg.setAttribute('aria-label', title);
    const form = document.createElement('form');
    form.method = 'dialog';
    const h = document.createElement('div');
    h.className = 'qd-pw-title';
    h.textContent = title;
    const p = document.createElement('p');
    p.textContent = message;
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', '合言葉 (パスワード)');
    const bar = document.createElement('div');
    bar.className = 'qd-pw-bar';
    const ok = document.createElement('button');
    ok.type = 'submit'; ok.value = 'ok'; ok.textContent = '開く';
    const skip = document.createElement('button');
    skip.type = 'submit'; skip.value = 'skip'; skip.textContent = '合言葉なしで続ける';
    skip.title = '暗号化した中身は開かずに、ほかのファイルを開きます';
    bar.append(ok, skip);
    form.append(h, p, input, bar);
    dlg.appendChild(form);
    // 画面の共通キー (送り・拡大など) に渡さない
    dlg.addEventListener('keydown', e => e.stopPropagation());
    dlg.addEventListener('close', () => {
      const v = dlg.returnValue === 'ok' ? input.value : null;
      input.value = '';
      dlg.remove();
      resolve(v);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    input.focus();
  });
}

/**
 * 暗号化した中身があれば合言葉を聞き、合うものを返す。暗号化した中身が無い・やめた・3 回とも違ったときは null
 * (null でも展開は続ける。暗号化した中身だけ開かない)
 */
export async function askZipPassword(zip: Blob, entries: ZipEntry[], label: string,
  ask: (title: string, message: string) => Promise<string | null> = promptPassword): Promise<string | null> {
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
