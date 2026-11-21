// =================================================================================================
// 【追加 0.929】起動画面の「最近開いた成果品」(作者の依頼。案 A: 一覧で最大 5 件)
//
// フォルダ・ZIP を開いて画面が組み上がったら、その扱い口を履歴に残す (src/common/recent-store.ts)。
// 起動画面の ZIP の案内の下に、新しい順に「フォルダ名・ZIP 名 / 工事名 / 開いた日時 / ×」を並べる。
//   ・行を押すと、ブラウザーが閲覧の許可を 1 回確かめ (requestPermission)、許されればいつもと同じ流れで開く
//     (開く流れそのものは 23-start が opener に渡す)。
//   ・見つからない (移動・削除・USB メモリなどを外した) ものは、灰色の取り消し線にして理由を添える。× で外せる。
//   ・「履歴を消す」で全部消す。⚙ の「開いた成果品の履歴」をオフにすると、残さず、今までの分も消す。既定はオン (作者の決定)。
//   ・「すべて初期値に戻す」(0.917) でも消す (20-touch-ui)。
//   ・Firefox・Safari (扱い口を残せない) では、一覧も ⚙ の行も出さない。
// 残すのは「画面が組み上がったとき」だけ。取り消し・失敗・0 件のときは残さない。
// =================================================================================================
import { RecentStore, recentSupported, recentWhen, type RecentEntry } from '../common/recent-store';
import { RecentPref } from './00-view-prefs';
import { AppState } from './02-app-state';

export const RecentOpen = {
  pending: null as any,     // これから組み立てる成果品の扱い口 (無ければ null)
  opener: null as null | ((e: RecentEntry) => Promise<void>),   // 行を押したときの開き方 (23-start が入れる)
  supported(): boolean { return recentSupported(); },
  enabled(): boolean { return RecentOpen.supported() && RecentPref.current; },
  /** 組み立てを始める直前に呼ぶ。扱い口が無い経路 (古い作りの選択・試験の入口) は null を渡す */
  expect(handle: any) {
    RecentOpen.pending = handle && RecentOpen.enabled() ? handle : null;
  },
  /** 組み立ての終わり (08-folder-scan の startBuild が呼ぶ)。組み上がったときだけ残す */
  async built(ok: boolean) {
    const h = RecentOpen.pending;
    RecentOpen.pending = null;
    if (!ok || !h || !RecentOpen.enabled()) return;
    const pi = (AppState as any).projectInfo || {};
    try { await RecentStore.add(h, String(pi.name || '')); } catch (e) { console.warn('履歴を残せませんでした', e); }
    void RecentOpen.render();
  },
  async clear() {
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
    ul.textContent = '';
    for (const e of list) ul.appendChild(RecentOpen.row(e));
    box.hidden = list.length === 0;
  },
  row(e: RecentEntry): HTMLLIElement {
    const li = document.createElement('li');
    if (e.gone) li.className = 'qd-recent-gone';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'qd-recent-open';
    const kindText = e.kind === 'directory' ? 'フォルダ' : 'ZIP';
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
    sub.textContent = e.gone ? '見つかりません。移動・削除されたか、USB メモリなどが外されています。' : (e.title || kindText);
    nm.append(b, sub);
    const dt = document.createElement('span');
    dt.className = 'qd-recent-dt';
    dt.textContent = recentWhen(e.time);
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
  init() {
    RecentPref.init();
    RecentPref.onOff = () => { void RecentOpen.clear(); };
    const box = document.getElementById('qd-recent');
    if (!box) return;
    if (!RecentOpen.supported()) { box.remove(); return; }
    const clr = box.querySelector<HTMLButtonElement>('.qd-recent-clear');
    if (clr) clr.addEventListener('click', () => { void RecentOpen.clear(); });
    void RecentOpen.render();
  }
};
