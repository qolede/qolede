// 【追加 0.867】フォルダの形式の集計 (改良案 V4)。成果品を開いたら、全ファイルの形式を軽く判定して
// 「形式: 拡張子と違う n・判定できない n」を下の状態表示に先に出す。押すと読み取り結果の一覧 (U16) を、
// 形式で気にするもの (拡張子と違う・判定できない) だけに絞って開く。
// 【変更 0.912】形式の区分 (標準・候補・対象外・未確認) の数は無くした。気にするものが無ければ表示も出さない (数えている間は出す)。
// 判定は FormatId の軽い判定 (先頭 64 KB と ZIP の目次だけ。PDF/A の申告は探さない。中身の展開や描画もしない)。手の空いたときに 1 つずつ進め、
// 別の成果品を開いたらやめる。結果は 1 ファイル 1 回だけ (FormatId の覚え) で、開いたときの判定とも分け合う。
import { ignored } from '../../common/ignore';
import { AppState } from '../base/app-state';
import { ReadLog } from '../base/read-log';
import { FormatId } from './format-id';
import { keepOwnKeys } from '../../common/text/html';   // 【追加 0.2281】Enter・Space を画面の共通キーに渡さない (48 回目のレビュー RF1)

export const FormatSummary = {
  gen: 0,
  counts: { mis: 0, fail: 0, done: 0, total: 0 },
  idle() {   // 手の空くのを待つ (0.2 秒まで)
    return new Promise<void>((res) => {
      if ((window as Partial<Window>).requestIdleCallback) requestIdleCallback(() => res(), { timeout: 200 });
      else setTimeout(res, 0);
    });
  },
  // 成果品のツリーを組み終えたときに呼ぶ (delivery/folder-scan)
  async start() {
    const g = ++FormatSummary.gen, ds = AppState.datasetGeneration;
    const c = FormatSummary.counts = { mis: 0, fail: 0, done: 0, total: 0 };
    const list = AppState.files.filter(fd => fd && fd.type !== 'folder' && fd.file);
    c.total = list.length;
    FormatSummary.update();
    // この集計が古くなっていないか (後から集計を始め直した、または別の納品物を開いた)
    const alive = () => g === FormatSummary.gen && ds === AppState.datasetGeneration;
    let last = 0;
    for (const fd of list) {
      if (!alive()) return;
      await FormatSummary.idle();
      if (!alive()) return;
      // 【追加 0.964】調べる前に書庫をツリーに広げたもの (delivery/zip-in-folder でフォルダになる) は数えない。0.963 は「判定できない」と数えた
      // (0.963 のレビュー A-6)
      if (fd.type === 'folder' || !fd.file) { c.total--; FormatSummary.update(); continue; }
      let r = null;
      try { r = await FormatId.detect(fd, { light: true }); } catch (e) { ignored('判定できないものは開けないとして数える', e); }   // 【変更 0.867】PDF の中身 (PDF/A の申告) までは読まない
      if (!alive()) return;
      c.done++;
      const path = String(fd.file?.customPath || fd.name);
      if (!r) {
        c.fail++;
        ReadLog.put(path, fd.name, fd.id, 'format', ['形式を判定できなかった (先頭を読めない、または中身から決められない)'], true);
      } else if (r.mismatch) {
        // 拡張子との食い違いは一覧に残す
        c.mis++;
        ReadLog.put(path, fd.name, fd.id, 'format', [r.mismatch], true);
      }
      // 数の表示は 0.3 秒ごとにまとめて直す
      const now = performance.now();
      if (now - last > 300 || c.done === c.total) { last = now; FormatSummary.update(); }
    }
    FormatSummary.update();
  },
  update() {   // 形式の集計のボタンを書き直す
    const b = document.getElementById('sb-formats');
    if (!b) return;
    const c = FormatSummary.counts;
    const doing = c.done < c.total;
    b.hidden = !c.total || (!doing && !c.mis && !c.fail);
    if (b.hidden) return;
    const t = '形式: 拡張子と違う ' + c.mis + '・判定できない ' + c.fail + (doing ? ' (調べています ' + c.done + ' / ' + c.total + ')' : '');
    if (b.textContent !== t) b.textContent = t;
    b.title = '全ファイルの先頭だけを軽く調べ、拡張子と中身が違うもの・形式を判定できないものを数えたもの。' +
      '押すと、そのファイルの一覧を開きます';
  },
  init(open: () => void) {   // 形式の集計のボタンを用意する
    const b = document.getElementById('sb-formats');
    if (!b) return;
    b.addEventListener('click', open);
    keepOwnKeys(b);
  },
  reset() {   // 別の成果品を開くとき、集計を消す
    FormatSummary.gen++;
    FormatSummary.counts = { mis: 0, fail: 0, done: 0, total: 0 };
    FormatSummary.update();
  }
};
