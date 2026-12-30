// =================================================================================================
// 【追加 0.929】起動画面の「最近開いた成果品」(作者の依頼。案 A: 一覧で最大 5 件)
//
// フォルダ・ZIP を開いて画面が組み上がったら、その扱い口を履歴に残す (src/common/recent-store.ts)。
// 起動画面の ZIP の案内の下に、新しい順に「フォルダ名・ZIP 名 / 工事名 / 開いた日時 / ×」を並べる。
//   ・行を押すと、ブラウザーが閲覧の許可を 1 回確かめ (requestPermission)、許されればいつもと同じ流れで開く
//     (開く流れそのものは shell/start が opener に渡す)。
//   ・見つからない (移動・削除・USB メモリなどを外した) ものは、灰色の取り消し線にして理由を添える。× で外せる。
//   ・「履歴を消す」で全部消す。⚙ の「開いた成果品の履歴」をオフにすると、残さず、今までの分も消す。既定はオン (作者の決定)。
//   ・「すべて初期値に戻す」(0.917) でも消す (shell/touch-ui)。
//   ・Firefox・Safari (扱い口を残せない) では、一覧も ⚙ の行も出さない。
// 残すのは「画面が組み上がったとき」だけ。取り消し・失敗・0 件のときは残さない。
// =================================================================================================
import { archiveLabel, deliveryKind } from '../../common/archive/archive';   // 【追加 0.4841】
import { ignored } from '../../common/ignore';
import { RecentStore, recentSupported, recentWhen, type RecentEntry } from '../../common/recent-store';
import { RecentPref } from '../base/view-prefs';
import { AppState } from '../base/app-state';

/* 【追加 0.1811】出した履歴の一覧の行の文字 (RecentOpen.text の配列を JSON で)。src/scripts/landing.ts が起動の最初に読み、題字を小さくした並び (qd-has-recent) を先に決める。
 * 0.1781 までは本体が動いて一覧を読み終えてから題字を小さくしたので、起動から約 1 秒たって「電子成果品フォルダを開く」が上へ
 * 約 230 px 跳び、押そうとした所から逃げた (作者の「履歴があると遅い」) */
export const RECENT_SHOWN_KEY = 'edeliv-viewer-recent-shown';

/* 【追加 0.1821】本体が動き出す前に押された行を、押し直すとみなす長さ (ms)。src/app/shell/start.ts の takeEarlyClicks と同じ */
export const EARLY_RECENT_MS = 4000;
/* 【追加 0.1821】日の印 (その地の暦の年-月-日)。src/scripts/landing.ts が同じ形で今日の印を作って比べる */
export function recentDay(time: number): string {
  const d = new Date(time);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

export const RecentOpen = {
  pending: null as any,     // これから組み立てる成果品の扱い口 (無ければ null)
  opener: null as null | ((e: RecentEntry) => Promise<void>),   // 行を押したときの開き方 (shell/start が入れる)
  supported(): boolean { return recentSupported(); },   // 最近開いたフォルダーを覚えられるブラウザーか
  enabled(): boolean { return RecentOpen.supported() && RecentPref.current; },   // 覚える設定になっているか
  /* 組み立てを始める直前に呼ぶ。扱い口が無い経路 (古い作りの選択・試験の入口) は null を渡す */
  expect(handle: any) {
    // 【変更 0.939】ここで例外が出ても、後に続く組み立て (startBuild) を止めない (R-04)
    try { RecentOpen.pending = handle && RecentOpen.enabled() ? handle : null; } catch (e) { ignored('履歴に残せなくても開く', e); RecentOpen.pending = null; }
  },
  /* 組み立ての終わり (delivery/folder-scan の startBuild が呼ぶ)。組み上がったときだけ残す */
  async built(ok: boolean) {
    const h = RecentOpen.pending;
    RecentOpen.pending = null;
    if (!ok || !h || !RecentOpen.enabled()) return;
    const pi = (AppState as any).projectInfo || {};
    try { await RecentStore.add(h, String(pi.name || '')); } catch (e) { console.warn('履歴を残せませんでした', e); }
    void RecentOpen.render();
  },
  async clear() {   // 覚えたものをすべて消す
    await RecentStore.clear();
    void RecentOpen.render();
  },
  // 起動画面の一覧を描き直す
  async render() {
    const box = document.getElementById('qd-recent');
    if (!box) return;
    const list = RecentOpen.enabled() ? await RecentStore.list() : [];
    const ul = box.querySelector('ul');
    if (!ul) return;
    // 【追加 0.938】作り直す前のフォーカス (どの行の、開く・× のどちらか) を覚え、作り直した後に戻す (Fable レビュー A4)。0.937 までは × や
    // 見つからない行を押すとフォーカスが body に落ち、続けて外すには起動画面の先頭から Tab をやり直した。行が消えたら同じ位置の行の ×、
    // 1 つも無くなったら「電子成果品フォルダを開く」へ
    const act = document.activeElement as HTMLElement | null;
    const had = !!act && box.contains(act);
    const oldLis = Array.from(ul.children) as HTMLElement[];
    const li0 = had ? act!.closest('li') : null;
    const at = li0 ? oldLis.indexOf(li0 as HTMLElement) : -1;
    const id = li0 ? (li0 as HTMLElement).dataset.id : undefined;
    const isX = had && act!.classList.contains('qd-recent-x');
    ul.textContent = '';
    for (const e of list) ul.appendChild(RecentOpen.row(e));
    box.hidden = list.length === 0;
    // 【追加 0.983】履歴があるときは題字を小さくし、一覧を最初の画面に入れる (UIUX改良案 9。初めての人には今までの起動画面のまま)
    const start = document.getElementById('start-screen');
    if (start) start.classList.toggle('qd-has-recent', list.length > 0);
    // 【追加 0.1811】次に起動したとき、一覧を読む前から同じ並びで描けるよう、履歴があるかを覚える (src/scripts/landing.ts が読む)
    // 行の文字も覚え、landing.ts が同じ大きさの仮の行を先に並べる (起動画面は縦の真ん中に寄せるので、一覧の高さが後から増えると上の部分も動く)
    // 【変更 0.1821】覚えた日 (day) も入れる。landing.ts は日が変わっていたら日付を出さない (「今日 14:30」が翌日の起動でも出ていた。31 回目のレビュー R2)
    const day = recentDay(Date.now());
    try { localStorage.setItem(RECENT_SHOWN_KEY, JSON.stringify(list.map(e => ({ ...RecentOpen.text(e), day })))); } catch (e) { ignored('覚えられなくても、一覧を読んでから並びを変える (0.1781 まで)', e); }
    RecentOpen.takeEarlyRecent(list);
    if (!had) return;
    const lis = Array.from(ul.children) as HTMLElement[];
    const same = lis.find(l => l.dataset.id === id);
    const pick = same ? same.querySelector<HTMLElement>(isX ? '.qd-recent-x' : '.qd-recent-open')
      : lis.length ? lis[Math.min(Math.max(at, 0), lis.length - 1)].querySelector<HTMLElement>('.qd-recent-x') : document.getElementById('folder-btn');
    if (pick) pick.focus();
  },
  /* 【追加 0.1821】本体が一覧を読む前に押された仮の行 (src/scripts/landing.ts が window.QdEarlyFolder.recent に覚える) を受け取る。
   * 押してから EARLY_RECENT_MS までで、同じ位置に同じ名前の行があれば、押したときと同じく開く (閲覧の許可を確かめる画面は、
   * 押してから数秒は出せる)。過ぎていれば、もう一度押すよう知らせる。0.1811 の仮の行は押しても何も起きず、押したことが捨てられた
   * (0.1811 が「電子成果品フォルダを開く」で直したのと同じこと。31 回目のレビュー R1) */
  takeEarlyRecent(list: RecentEntry[], now = performance.now()) {
    const early = window.QdEarlyFolder;
    const r = early?.recent;
    if (!early || !r) return;
    early.recent = null;
    const status = document.getElementById('loading-status');
    const e = list[r.i];
    if (!e || e.name !== r.name) { if (status) status.textContent = ''; return; }
    if (now - r.at < EARLY_RECENT_MS && RecentOpen.opener) { if (status) status.textContent = ''; void RecentOpen.opener(e); }
    else if (status) status.textContent = '準備ができました。もう一度押してください。';
  },
  /* 【追加 0.1811】行に出す文字。row と、起動の最初に仮の行を並べる landing.ts (RECENT_SHOWN_KEY) が使う */
  text(e: RecentEntry): { dir: boolean; name: string; sub: string; when: string; gone: boolean } {
    const kindText = e.kind === 'directory' ? 'フォルダ' : archiveLabel(deliveryKind(e.name));   // 【変更 0.4841】ZIP 以外の書庫も
    return {
      dir: e.kind === 'directory', name: e.name, gone: !!e.gone, when: recentWhen(e.time),
      sub: e.gone ? '見つかりません。移動・削除されたか、USB メモリなどが外されています。' : (e.title || kindText),
    };
  },
  // 最近開いたものの 1 行 (開く・名前・日時・消す) を作る
  row(e: RecentEntry): HTMLLIElement {
    const li = document.createElement('li');
    li.dataset.id = e.id;
    if (e.gone) li.className = 'qd-recent-gone';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'qd-recent-open';
    const kindText = e.kind === 'directory' ? 'フォルダ' : archiveLabel(deliveryKind(e.name));   // 【変更 0.4841】ZIP 以外の書庫も
    open.title = e.gone ? '見つかりません。押すと、もう一度探します' : kindText + '「' + e.name + '」を開きます (ブラウザーが閲覧の許可を確かめます)';
    const ic = document.createElement('span');
    ic.className = 'qd-recent-ic';
    ic.setAttribute('aria-hidden', 'true');
    ic.textContent = e.kind === 'directory' ? '📁' : '🗜';
    const nm = document.createElement('span');
    nm.className = 'qd-recent-nm';
    const b = document.createElement('b');
    b.textContent = e.name;
    const sub = document.createElement('small');
    const t = RecentOpen.text(e);
    sub.textContent = t.sub;
    nm.append(b, sub);
    const dt = document.createElement('span');
    dt.className = 'qd-recent-dt';
    dt.textContent = t.when;
    open.append(ic, nm, dt);
    open.addEventListener('click', () => { if (RecentOpen.opener) void RecentOpen.opener(e); });
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'qd-recent-x';
    x.textContent = '×';
    x.title = '「' + e.name + '」を履歴から外します (成果品そのものは消えません)';
    x.setAttribute('aria-label', x.title);
    x.addEventListener('click', async () => { await RecentStore.remove(e.id); void RecentOpen.render(); });
    li.append(open, x);
    return li;
  },
  init() {   // 最近開いたものの欄を用意する
    RecentPref.init();
    RecentPref.onOff = () => { void RecentOpen.clear(); };
    const box = document.getElementById('qd-recent');
    if (!box) return;
    if (!RecentOpen.supported()) {
      box.remove();
      document.getElementById('start-screen')?.classList.remove('qd-has-recent');   // 【追加 0.1821】landing.ts が付けていても外す (R2)
      return;
    }
    const clr = box.querySelector<HTMLButtonElement>('.qd-recent-clear');
    if (clr) clr.addEventListener('click', () => { void RecentOpen.clear(); });
    void RecentOpen.render();
  }
};
