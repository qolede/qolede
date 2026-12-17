// =================================================================================================
// 【追加 0.7551】合言葉 (パスワード) を聞く画面。0.1118〜0.7550 は delivery/zip-password の中にあった (暗号化した ZIP だけ)。
// 合言葉つきの OpenDocument (formats/office/office-view) でも使うので、ここに移した。中身は同じで、「やめる」の側のボタンの文字を選べるようにした。
//   ・入力欄は伏せ字 (type="password")。入れた文字は閉じるときに消し、どこにも保存しない。
// =================================================================================================
const SKIP_ZIP = { text: '合言葉なしで続ける', title: '暗号化した中身は開かずに、ほかのファイルを開きます' };

/**
 * 合言葉を聞く画面 (dialog)。入れた文字か、やめたら null。
 * skip: 「やめる」の側のボタンの文字と説明 (既定は ZIP の「合言葉なしで続ける」)
 */
export function promptPassword(title: string, message: string, skip_: { text: string; title: string } = SKIP_ZIP): Promise<string | null> {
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
    skip.type = 'submit'; skip.value = 'skip'; skip.textContent = skip_.text;
    skip.title = skip_.title;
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
