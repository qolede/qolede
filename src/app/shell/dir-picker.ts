// 【追加 0.1014】フォルダを選ぶ画面 (showDirectoryPicker) が、組織の管理者の設定などで止められているかを覚える。
// Edge・Chrome には、サイトがフォルダを読むのを止める設定 (DefaultFileSystemReadGuardSetting など) がある。止められていると
// showDirectoryPicker は在るのに、呼ぶと SecurityError か NotAllowedError で失敗する。0.1012 までは、そのとき
// 「フォルダへのアクセスに失敗しました。」で止まり、別の選び方に切り替えなかった (配布時の警告とブラウザの変更の調べ 1011 のお勧め 1)。
// 止められていると分かったら、その後は input の webkitdirectory で選ぶ。失敗した呼び出しで利用者の操作 (クリック) の権利が
// 使われているかもしれないので、すぐに input を開くことはせず、もう一度押してもらう (権利の無いまま input を開くと、何も出ずに止まる)。

let blocked = false;

export const DirPicker = {
  /** showDirectoryPicker を使ってよいか (在って、止められていない) */
  usable(): boolean {
    return !blocked && typeof window.showDirectoryPicker === 'function';   // 【変更 0.1564】as any を外した
  },
  /** showDirectoryPicker の失敗が「止められている」ものか。そうなら覚えて true を返す */
  noteError(err: unknown): boolean {
    const name = err && typeof err === 'object' ? (err as { name?: unknown }).name : undefined;
    if (name !== 'SecurityError' && name !== 'NotAllowedError') return false;
    blocked = true;
    return true;
  },
  /** 止められていたときに出す文 (起動画面の「電子成果品フォルダを開く」と、ツールバーの「比べる」で使う) */
  BLOCKED_MSG: 'このパソコンの設定で、フォルダを選ぶ画面が使えませんでした。もう一度押すと、別の方法で選べます。',
  /** 起動画面で足す文 */
  DROP_HINT: 'フォルダをこの画面にドラッグ＆ドロップしても開けます。',
  /** 試験用: 覚えたことを忘れる */
  resetForTest(): void { blocked = false; },
};
