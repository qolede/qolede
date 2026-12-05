// 【追加 0.445】「このファイルは表示できません」の案内を出す。表示の振り分け (shell/preview-strategies)・Office の表示 (formats/office/office-view)・
// TIFF のページ送り (16-layers-pages) が使う。0.444 までは 06-preview.ts にあり、Office の表示は案内のために
// 振り分けのファイルを読んでいた (振り分けも Office の表示を読むので、互いに読み合っていた)。中身は変えずに移した。
import { pageEl } from '../base/prelude';

// 【追加 0.901】表示中のファイルを読み直す (0.877 のレビューの R3・提案 P2 のうち小さく入る範囲)。shell/show-preview が run を入れる
// (ここから showPreview を読むと読み合いになるため)。同じファイルを選び直しても開き直さない作り (履歴が同じ項目で埋まらないように) なので、
// 中止・一時的な失敗 (他のソフトが掴んでいた・置き場所が一瞬切れた) の後は、ほかのファイルへ移って戻るしか読み直す手立てが無かった
export const Reopen = {
  run: null as (() => void) | null,
  /** 「読み直す」のボタンを作る */
  button(): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'qd-reopen';
    b.textContent = '読み直す';
    b.title = '表示中のファイルを、もう一度読み込みます';
    b.addEventListener('click', () => { if (Reopen.run) Reopen.run(); });
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });   // 画面の共通キー (送りなど) に渡さない
    return b;
  }
};
// 【追加 0.954】書庫 (フォルダの中の ZIP) の目次の表示。delivery/zip-in-folder が show を入れる (ここから読むと shell/preview-strategies と読み合いになるため)。
// show は書庫でなければ false を返す
export const ArchiveView = {
  show: null as ((fileData: import('../base/file-rec').FileRec, token: number) => Promise<boolean>) | null
};
// 【変更 0.901】retry を渡すと、文の下に「読み直す」を出す (読み込みの失敗の案内だけ。形式に対応していない案内には出さない)
export function showUnsupported(message = '電子成果品ビューワは、このファイル形式のプレビューに対応していません。', retry = false) {
  const main = pageEl('unsupported-main'), host = pageEl('view-unsupported');
  main.textContent = message;
  host.classList.remove('vu-over');   // 【追加 0.902】図面に重ねる案内 (CadEmpty) の後でも、ふつうの案内の形に戻す
  CadEmpty.shown = false;
  for (const b of host.querySelectorAll('.qd-reopen, .qd-zip-in, .qd-busy')) b.remove();   // 【変更 0.954】書庫の目次 (.qd-zip-in) も消す。【変更 0.960】書庫の展開の待ち・中止の文 (.qd-busy) も
  if (retry) main.insertAdjacentElement('afterend', Reopen.button());
  host.style.display = 'flex';
}

// 【追加 0.902】図形が 1 つも無い図面の案内 (0.877 のレビューの U9)。0.901 までは 4 秒で消えるトーストだけで、後には白い (背景色の) 図面の
// 画面が残った。読み込みの失敗の案内 (0.901 の R2) と同じ見た目の文を残す。図面そのものは開いているので (レイヤ・シートの切り替えは使える)、
// キャンバスは隠さず、その上に重ねる (vu-over)。SXF のラスタだけの図面は、後からラスタが描かれるので出さない
/** 図面の表示のうち、案内が見るもの (CadRenderer が満たす) */
export interface CadEmptySource {
  doc: { entities(): unknown[]; parseWarn?: { count?: number; solids?: number } | null; _sxfRasters?: { file?: string }[] } | null;
  drawableCount(): number;
}
export const CadEmpty = {
  shown: false,
  /** 案内の出し入れが変わったときに呼ぶ (shell/history-nav が操作盤の拡大・縮小の出し入れを入れる) */
  onChange: null as (() => void) | null,
  /** 描ける図形もラスタも無いか */
  isEmpty(R: CadEmptySource | null | undefined): boolean {
    if (!R || !R.doc) return false;
    if ((R.doc._sxfRasters || []).some(r => !!r.file)) return false;
    return R.drawableCount() === 0;
  },
  /** 案内の文。parsed は解析できた要素の数、skipped は読み飛ばした数、solids は描けない 3D の数 */
  text(parsed: number, skipped: number, solids: number): string {
    if (parsed === 0 && skipped === 0 && solids === 0) return 'この図面には図形が 1 つもありません (空の図面か、壊れている可能性があります)。';
    return 'この図面には表示できる図形がありません。' +
      (solids > 0 ? '3D のソリッド・サーフェス・メッシュが ' + solids.toLocaleString() + ' 個あり、本ビューワは描けません。' : '') +
      (skipped > 0 ? '解析中に ' + skipped.toLocaleString() + ' 件を読み飛ばしています。' : '') +
      (solids > 0 ? '' : '3D 主体の図面など、本ビューワが対応していない要素だけで構成されている可能性があります。');
  },
  /** 今の図面 (シート) に合わせて、案内を出す・消す */
  sync(R: CadEmptySource | null | undefined) {
    const host = document.getElementById('view-unsupported'), main = document.getElementById('unsupported-main');
    if (!host || !main) return;
    const on = CadEmpty.isEmpty(R), was = CadEmpty.shown;
    if (on && R && R.doc) {
      const w = R.doc.parseWarn;
      showUnsupported(CadEmpty.text(R.doc.entities().length, (w && w.count) || 0, (w && w.solids) || 0));
      host.classList.add('vu-over');
    } else if (CadEmpty.shown) {
      host.classList.remove('vu-over');
      host.style.display = 'none';
    }
    CadEmpty.shown = on;
    if (was !== on && CadEmpty.onChange) CadEmpty.onChange();
  }
};
