// 【追加 0.867】フォルダの形式の集計 (改良案 V4)。成果品を開いたら、全ファイルの形式を軽く判定して
// 「標準的フォーマット n・候補 n・対象外 n・開けない n」を下の状態表示に先に出す。押すと読み取り結果の一覧 (U16) を、
// 形式で気にするもの (対象外・未確認・開けない) だけに絞って開く。
// 判定は FormatId の軽い判定 (先頭 64 KB と ZIP の目次だけ。PDF/A の申告は探さない。中身の展開や描画もしない)。手の空いたときに 1 つずつ進め、
// 別の成果品を開いたらやめる。結果は 1 ファイル 1 回だけ (FormatId の覚え) で、開いたときの判定とも分け合う。
import { ignored } from '../common/ignore';
import { AppState } from './02-app-state';
import { ReadLog } from './02-read-log';
import { FormatId } from './15-format-id';

export const FormatSummary = {
  gen: 0,
  counts: { std: 0, cand: 0, out: 0, unk: 0, fail: 0, done: 0, total: 0 },
  idle() {
    return new Promise<void>((res) => {
      if ((window as Partial<Window>).requestIdleCallback) requestIdleCallback(() => res(), { timeout: 200 });
      else setTimeout(res, 0);
    });
  },
  // 成果品のツリーを組み終えたときに呼ぶ (08-folder-scan)
  async start() {
    const g = ++FormatSummary.gen, ds = AppState.datasetGeneration;
    const c = FormatSummary.counts = { std: 0, cand: 0, out: 0, unk: 0, fail: 0, done: 0, total: 0 };
    const list = AppState.files.filter(fd => fd && fd.type !== 'folder' && fd.file);
    c.total = list.length;
    FormatSummary.update();
    const alive = () => g === FormatSummary.gen && ds === AppState.datasetGeneration;
    let last = 0;
    for (const fd of list) {
      if (!alive()) return;
      await FormatSummary.idle();
      if (!alive()) return;
      let r = null;
      try { r = await FormatId.detect(fd, { light: true }); } catch (e) { ignored('判定できないものは開けないとして数える', e); }   // 【変更 0.867】PDF の中身 (PDF/A の申告) までは読まない
      if (!alive()) return;
      c.done++;
      const path = String((fd.file && fd.file.customPath) || fd.name);
      if (!r) {
        c.fail++;
        ReadLog.put(path, fd.name, fd.id, 'format', ['形式を判定できなかった (先頭を読めない、または中身から決められない)'], true);
      } else {
        const k = FormatId.badgeClass(r.level) as 'std' | 'cand' | 'out' | 'unk';
        c[k]++;
        // 対象外・未確認と、拡張子との食い違いは一覧に残す (標準・候補は数だけ)
        const t: string[] = [];
        if (k === 'out' || k === 'unk') t.push(r.label + ': ' + FormatId.levelText(r.level) + ' (' + r.why + ')');
        if (r.mismatch) t.push(r.mismatch);
        ReadLog.put(path, fd.name, fd.id, 'format', t, !!r.mismatch);
      }
      // 数の表示は 0.3 秒ごとにまとめて直す
      const now = performance.now();
      if (now - last > 300 || c.done === c.total) { last = now; FormatSummary.update(); }
    }
    FormatSummary.update();
  },
  update() {
    const b = document.getElementById('sb-formats');
    if (!b) return;
    const c = FormatSummary.counts;
    b.hidden = !c.total;
    if (!c.total) return;
    const doing = c.done < c.total ? ' (調べています ' + c.done + ' / ' + c.total + ')' : '';
    const t = '形式: 標準 ' + c.std + '・候補 ' + c.cand + '・対象外 ' + (c.out + c.unk) + (c.fail ? '・判定できない ' + c.fail : '') + doing;
    if (b.textContent !== t) b.textContent = t;
    b.title = '形式の区分との照合を、全ファイルの先頭だけで軽く数えたもの (未確認 ' + c.unk + ' を対象外に含む)。' +
      '押すと、対象外・未確認・判定できない・拡張子と中身が違うファイルの一覧を開きます';
  },
  init(open: () => void) {
    const b = document.getElementById('sb-formats');
    if (!b) return;
    b.addEventListener('click', open);
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  },
  reset() {
    FormatSummary.gen++;
    FormatSummary.counts = { std: 0, cand: 0, out: 0, unk: 0, fail: 0, done: 0, total: 0 };
    FormatSummary.update();
  }
};
