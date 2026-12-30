// 【追加 0.861】読み取り結果の一覧 (改良案 U16)。下の状態表示の「読み取り結果 n」から開く。信憑性確認の一覧 (delivery/auth-list) と同じ型の重ね窓。
// 1 行 1 ファイルで「ファイル・何があったか・開く」を並べ、「問題だけ」(読み飛ばし・読めなかったファイル) に絞れる。
// 中身は base/read-log の ReadLog。読み取りのときに分かったことだけで、一覧のために改めて読むことはしない。
import { downloadBlob } from '../../common/dispose';
import { csvCell } from '../../common/text/csv';   // 【追加 0.1281】
import { READLOG_OPEN_REFRESH_MS, READLOG_REFRESH_MS } from '../../common/limits';   // 【追加 0.904】
import { initModal, modalHide, modalShow, pageEl, trapTab } from '../base/prelude';
import { AppState } from '../base/app-state';
import { ReadLog } from '../base/read-log';
import type { ReadLogEntry } from '../base/read-log';
import { showPreview } from './show-preview';
import { FormatSummary } from '../delivery/format-summary';   // 【追加 0.1048】
import { keepOwnKeys } from '../../common/text/html';   // 【追加 0.2281】Enter・Space を画面の共通キーに渡さない (48 回目のレビュー RF1)

type Picked = { e: ReadLogEntry; items: { texts: string[]; problem: boolean }[]; problem: boolean }[];   // 一覧に出すファイルと、出す文
const FIX = '直し方: ';   // 【追加 0.989】簡易整合確認の直し方の行の頭 (delivery/spec-check-view の SpecCheck.FIX と同じ)。直す前の指摘の行のすぐ後に置かれる
/* 【追加 0.989】keep に合う行と、そのすぐ後の直し方の行だけを残す */
function keepWithFix(texts: string[], keep: (t: string) => boolean): string[] {
  const out: string[] = [];
  let last = false;
  for (const t of texts) {
    if (t.startsWith(FIX)) { if (last) out.push(t); continue; }
    last = keep(t);
    if (last) out.push(t);
  }
  return out;
}

export const ReadLogView = {
  el: null as HTMLElement | null,
  problemsOnly: false,
  ROWS_MAX: 2000,      // 【追加 0.964】一覧に作る行の数の上限
  specOnly: false,     // 【追加 0.963】簡易整合確認だけを見る (SpecCheck の状態表示から開いたとき)
  specKey: '',         // 【追加 0.979】簡易整合確認で、指摘の種類を 1 つ選んで絞っているときの種類 (specKindOf の値)
  formatOnly: false,   // 【追加 0.867】形式の照合 (判定できない・食い違い) だけを見る (V4 の集計から開いたとき)
  backFocus: null as HTMLElement | null,
  NOTE_ALL: '開いたファイルの、読み取りのときに分かったこと (表示の欄の注記・読み飛ばした件数など) と、フォルダの読み込みで読めなかったファイルです。まだ開いていないファイルは載りません。',
  // 【変更 0.1812】0.1811 までの呼び名は「要領の下見」。見出しだけは「電子納品要領との簡易整合確認」、状態表示などの狭い所は「簡易整合確認」
  SPEC_TITLE: '電子納品要領との簡易整合確認',
  NOTE_SPEC: '電子納品要領に沿っているかを簡易に確かめた結果です。管理ファイル・成果品の中の DTD・ファイル名から、必須の項目・書かれたファイルの有無・名前の決まり・日付・連番・工期や境界座標の整合・フォルダの中身などを軽く確かめました。指摘の下の「→ 直し方」は目安です。公式の電子納品チェックシステムの代わりではありません。納品の前には公式のチェックシステムで確かめてください。',
  // 【追加 0.902】形式の照合だけの表示のときの説明 (全ファイルを調べた結果なので、開いていないファイルも載る)
  NOTE_FORMAT: '全ファイルの先頭を調べた、形式の照合の結果です (形式を判定できない・拡張子と中身が違うもの)。まだ開いていないファイルも載ります。',
  isOpen() { return !!ReadLogView.el && !ReadLogView.el.hidden; },
  // 【追加 0.979】簡易整合確認の指摘の種類 (UIUX改良案 6)。行の文から、ファイルごとに違う所 (末尾の括弧の中・フォルダ名やファイル名) を除いたもの。
  // 0.978 までは 1 ファイル 1 行で、同じ「ファイル名に半角英大文字…以外の文字があります」が何十行も並び、何を直せばよいかが見えにくかった
  specKindOf(text: string): string {
    return String(text || '')
      .replace(/\s*[(（][^()（）]*[)）]\s*$/, '')
      .replace(/(フォルダ名|ファイル名|フォルダ|ファイル) [^\s、。]+ (は|が|を|の)/, '$1 … $2')
      .trim();
  },
  isSpecError(text: string): boolean { return !/^注意: /.test(text) && !/^適用要領基準 /.test(text); },   // 要領に合わない知らせか (注意と適用要領基準は除く)
  init() {   // 読み取り結果の欄の操作を用意する
    const sb = document.getElementById('sb-readlog');
    if (sb) {
      sb.addEventListener('click', () => ReadLogView.show('all'));
      keepOwnKeys(sb);
    }
    ReadLog.listeners.push(() => ReadLogView.onChanged());   // 【変更 0.904】まとめて直す (P11)
    ReadLogView.updateButton();
  },
  // 【追加 0.904】記録が変わった知らせを READLOG_REFRESH_MS に 1 回にまとめる (0.877 のレビューの P11)。0.902 までは記録 1 件ごとに全部の記録を
  // 数え直し、一覧を開いていれば全部の行を作り直した。形式の集計 (裏の照合) は対象外・未確認のファイル 1 個ごとに記録を足すので、
  // 5,000 個で 18 秒、一覧を開いたままだと 78 秒で 1,016 個しか進まなかった。
  // 最初の 1 回はすぐ直す (1 件だけの記録は今までどおりその場で出る)。その後の間に届いた分は、間が明けたときに 1 回で直す
  _timer: 0 as ReturnType<typeof setTimeout> | 0,
  _dirty: false,
  onChanged() {   // 知らせが増えたとき (少し待ってまとめて書き直す)
    if (ReadLogView._timer) { ReadLogView._dirty = true; return; }
    ReadLogView.refresh();
    ReadLogView._timer = setTimeout(() => {
      ReadLogView._timer = 0;
      if (!ReadLogView._dirty) return;
      ReadLogView._dirty = false;
      ReadLogView.onChanged();
    }, ReadLogView.isOpen() ? READLOG_OPEN_REFRESH_MS : READLOG_REFRESH_MS);
  },
  refresh() { ReadLogView.updateButton(); if (ReadLogView.isOpen()) ReadLogView.render(); },   // ボタンと、開いていれば一覧を書き直す
  updateButton() {   // ボタンの字と色を知らせの数に合わせる
    const b = document.getElementById('sb-readlog');
    if (!b) return;
    const c = ReadLog.counts();
    b.hidden = !c.files;
    const t = (c.problems ? '⚠ ' : '') + '読み取り結果 ' + c.files + (c.problems ? ' (問題 ' + c.problems + ')' : '');
    if (b.textContent !== t) b.textContent = t;
    b.classList.toggle('sb-readlog-bad', c.problems > 0);
    b.title = '読み取りのときに分かったこと (表示の欄の注記・読み飛ばし・読めなかったファイル) を、ファイルごとに一覧で見ます。開いたファイルとフォルダの読み込みの分だけ';
  },
  // 読み取り結果の窓 (絞り込み・表・書き出し) を作る
  build() {
    const el = document.createElement('dialog');   // 【変更 0.1245】<dialog> (0.1244 までは div)
    el.id = 'overlay-readlog';
    // 【変更 0.1245】role=dialog・aria-modal (0.995 の R5) は <dialog> を showModal で開くとブラウザが付ける
    el.setAttribute('aria-label', '読み取り結果');
    el.hidden = true;
    const card = document.createElement('div');
    card.className = 'auth-card readlog-card';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'help-close readlog-close';
    close.setAttribute('aria-label', '閉じる');
    close.textContent = '×';
    close.addEventListener('click', () => ReadLogView.hide());
    const h = document.createElement('h2');
    h.id = 'readlog-title';   // 【追加 0.979】簡易整合確認だけのときは SPEC_TITLE にする
    h.textContent = '読み取り結果';
    const note = document.createElement('p');
    note.className = 'auth-note';
    note.id = 'readlog-note';
    note.textContent = ReadLogView.NOTE_ALL;
    const bar = document.createElement('div');
    bar.className = 'auth-bar';
    const sum = document.createElement('span');
    sum.id = 'readlog-summary';
    const lab = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'readlog-problems';
    box.addEventListener('change', () => { ReadLogView.problemsOnly = box.checked; ReadLogView.render(); });
    lab.append(box, ' 問題 (読み飛ばし・読めない) だけ表示');
    const lab2 = document.createElement('label');
    const box2 = document.createElement('input');
    box2.type = 'checkbox';
    box2.id = 'readlog-format';
    box2.addEventListener('change', () => { ReadLogView.formatOnly = box2.checked; ReadLogView.render(); });
    lab2.append(box2, ' 形式の照合だけ (判定できない・拡張子と違う)');
    const lab3 = document.createElement('label');
    const box3 = document.createElement('input');
    box3.type = 'checkbox';
    box3.id = 'readlog-spec';
    box3.addEventListener('change', () => { ReadLogView.specOnly = box3.checked; ReadLogView.specKey = ''; if (box3.checked) { ReadLogView.formatOnly = false; box2.checked = false; } ReadLogView.render(); });
    box2.addEventListener('change', () => { if (box2.checked) { ReadLogView.specOnly = false; box3.checked = false; } });
    lab3.append(box3, ' 簡易整合確認だけ');
    // 【追加 0.989】いま並んでいる指摘を CSV に保存する (受注者に返す・検査の記録に残す)
    const csv = document.createElement('button');
    csv.type = 'button';
    csv.className = 'tb-btn';
    csv.id = 'readlog-csv';
    csv.textContent = 'CSV で保存';
    csv.title = 'いま一覧に並んでいる内容を、1 指摘 1 行の CSV (Excel で開ける) に保存します';
    csv.addEventListener('click', () => ReadLogView.csv());
    bar.append(sum, lab, lab2, lab3, csv);
    // 【追加 0.979】簡易整合確認の、指摘の種類ごとの件数 (押すとその種類だけに絞る)
    const groups = document.createElement('div');
    groups.id = 'readlog-groups';
    groups.className = 'readlog-groups';
    groups.hidden = true;
    const scroll = document.createElement('div');
    scroll.className = 'auth-scroll';
    const t = document.createElement('table');
    t.className = 'auth-table readlog-table';
    const hr = t.createTHead().insertRow();
    for (const s of ['ファイル', '何があったか', '']) { const th = document.createElement('th'); th.textContent = s; hr.appendChild(th); }
    t.createTBody().id = 'readlog-tbody';
    scroll.appendChild(t);
    card.append(close, h, note, bar, groups, scroll);
    el.appendChild(card);
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ReadLogView.hide(); return; }
      trapTab(e, el);        // 【追加 0.903】Tab は一覧の中で回す (最後の部品から裏の本体へ出ない。0.877 のレビューの K3)
      e.stopPropagation();   // 一覧の中のキーをファイルの送りに渡さない
    });
    el.addEventListener('pointerdown', e => { if (e.target === el) ReadLogView.hide(); });
    document.body.appendChild(el);
    initModal(el, () => ReadLogView.isOpen(), () => ReadLogView.hide());   // 【追加 0.1245】
    ReadLogView.el = el;
    return el;
  },
  // 【変更 0.867】format を渡すと、形式の照合だけの表示で開く
  show(mode?: string) {
    const el = ReadLogView.el || ReadLogView.build();
    ReadLogView.formatOnly = mode === 'format';
    ReadLogView.specOnly = mode === 'spec';   // 【追加 0.963】
    ReadLogView.specKey = '';   // 【追加 0.979】
    const fb = document.getElementById('readlog-format') as HTMLInputElement | null;
    if (fb) fb.checked = ReadLogView.formatOnly;
    const sb = document.getElementById('readlog-spec') as HTMLInputElement | null;
    if (sb) sb.checked = ReadLogView.specOnly;
    ReadLogView.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    el.hidden = false;
    modalShow(el);   // 【追加 0.1245】<dialog> を最前面に
    ReadLogView.render();
    const c = el.querySelector<HTMLElement>('.readlog-close');
    if (c) c.focus();
  },
  hide() {   // 読み取り結果の欄を閉じる
    if (ReadLogView.el) { ReadLogView.el.hidden = true; modalHide(ReadLogView.el); }   // 【変更 0.1245】
    document.getElementById('readlog-tbody')?.replaceChildren();   // 【追加 0.12185】開くときに作り直すので、前の行の並びを計算しなくて済むように片付ける
    const b = ReadLogView.backFocus;
    ReadLogView.backFocus = null;
    if (b?.isConnected) b.focus();
  },
  render() {   // 一覧を書き直す
    const tb = document.getElementById('readlog-tbody') as HTMLTableSectionElement | null;
    if (!tb) return;
    tb.textContent = '';
    // 【変更 0.964】先に絞ってから並べる (並べ替えは 1 つの Collator で)。行は ROWS_MAX まで作り、残りは件数だけ出す。
    // 0.963 までは全部の記録を localeCompare で並べ、全部の行を作ったので、名前の指摘が 3 万件の成果品で一覧を開くのに 30 秒ほど止まった
    // (0.963 のレビュー D-5)
    const { picked, groups } = ReadLogView.pick();
    ReadLogView.renderRows(tb, picked, groups);
  },
  // 【変更 0.989】絞り込みを CSV と分け合う
  pick(): { picked: Picked; groups: Map<string, { n: number; error: boolean }> } {
    const picked: Picked = [];
    const groups = new Map<string, { n: number; error: boolean }>();   // 【追加 0.979】
    for (const e of ReadLog.entries.values()) {
      // 【変更 0.867】形式の照合の記録は、形式だけの表示のときに出す (ふだんは問題 = 食い違い・判定できない のときだけ)
      let items = Array.from(e.items.entries())
        .filter(([k, it]) => ReadLogView.specOnly ? k === 'spec' : ReadLogView.formatOnly ? k === 'format' : (k !== 'spec' && (k !== 'format' || it.problem))).map(([, it]) => it);   // 【変更 0.963】簡易整合確認は簡易整合確認だけの表示で
      if (ReadLogView.specOnly) {
        // 【追加 0.979】指摘の種類ごとに数える (ファイルの数)。種類を選んでいれば、その種類の行だけを残す
        const seen = new Set<string>();
        for (const it of items) for (const t of it.texts) {
          if (t.startsWith(FIX)) continue;   // 【追加 0.989】直し方の行は種類に数えない
          const k = ReadLogView.specKindOf(t);
          if (seen.has(k)) continue;
          seen.add(k);
          const g = groups.get(k) || { n: 0, error: false };
          g.n++;
          if (it.problem && ReadLogView.isSpecError(t)) g.error = true;
          groups.set(k, g);
        }
        if (ReadLogView.specKey) {
          items = items.map(it => ({ ...it, texts: keepWithFix(it.texts, t => ReadLogView.specKindOf(t) === ReadLogView.specKey) })).filter(it => it.texts.length);
        }
      }
      if (!items.length) continue;
      const problem = items.some(i => i.problem);
      if (ReadLogView.problemsOnly && !problem) continue;
      picked.push({ e, items, problem });
    }
    const coll = new Intl.Collator('ja', { numeric: true });
    picked.sort((a, b) => coll.compare(a.e.path, b.e.path));
    return { picked, groups };
  },
  // 読み取り結果の表の行を書く (問題のあるものを先に、上限まで)
  renderRows(tb: HTMLTableSectionElement, picked: Picked, groups: Map<string, { n: number; error: boolean }>) {
    let shown = 0, shownProblems = 0;
    for (const { e, items, problem } of picked) {
      shown++;
      if (problem) shownProblems++;
      if (shown > ReadLogView.ROWS_MAX) continue;
      const tr = tb.insertRow();
      const f = tr.insertCell();
      f.textContent = e.path;
      const w = tr.insertCell();
      for (const it of items) for (const text of it.texts) {
        const d = document.createElement('div');
        if (text.startsWith(FIX)) { d.className = 'readlog-fix'; d.textContent = '→ ' + text; w.appendChild(d); continue; }   // 【追加 0.989】
        const bad = it.problem && ReadLogView.isSpecError(text);   // 【変更 0.963】簡易整合確認は、誤りの行だけに印
        d.textContent = (bad ? '⚠ ' : '・') + text;
        if (bad) d.className = 'readlog-problem';
        else if (/^注意: /.test(text)) d.className = 'readlog-caution';   // 【追加 0.979】注意は黄の印で分ける
        w.appendChild(d);
      }
      const o = tr.insertCell();
      const idx = e.id ? AppState.fileIdMap.get(e.id) : undefined;
      if (idx !== undefined) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tb-btn';
        b.textContent = '開く';
        b.title = e.name + ' を開く';
        b.addEventListener('click', () => { ReadLogView.hide(); showPreview(idx); });
        o.appendChild(b);
      }
    }
    if (shown > ReadLogView.ROWS_MAX) {
      const td = tb.insertRow().insertCell();
      td.colSpan = 3;
      td.textContent = 'ほかに ' + (shown - ReadLogView.ROWS_MAX) + ' ファイルあります (多すぎるので、最初の ' + ReadLogView.ROWS_MAX + ' ファイルだけを並べています)';
    }
    const c = ReadLog.counts();
    const s = pageEl('readlog-summary');
    // 【修正 0.902】形式の照合だけの表示では、件数と説明をその表に合わせる。0.901 までは開いたファイルの数 (「1 ファイル」) と
    // 「まだ開いていないファイルは載りません」のままで、150 行以上並ぶ表と合わなかった (0.877 のレビューの U6)
    s.textContent = ReadLogView.formatOnly || ReadLogView.specOnly
      ? shown + ' ファイル (うち問題のあるもの ' + shownProblems + ')'
      : c.files + ' ファイル (うち問題のあるもの ' + c.problems + ')' + (ReadLogView.problemsOnly ? '・表示 ' + shown : '');
    ReadLogView.renderGroups(groups);
    const title = document.getElementById('readlog-title');
    if (title) title.textContent = ReadLogView.specOnly ? ReadLogView.SPEC_TITLE : '読み取り結果';   // 【追加 0.979】状態表示の名前とそろえる
    if (ReadLogView.el) ReadLogView.el.setAttribute('aria-label', ReadLogView.specOnly ? ReadLogView.SPEC_TITLE : '読み取り結果');
    const note = document.getElementById('readlog-note');
    if (note) note.textContent = ReadLogView.specOnly ? ReadLogView.NOTE_SPEC : ReadLogView.formatOnly ? ReadLogView.NOTE_FORMAT : ReadLogView.NOTE_ALL;
    if (!shown) {
      const td = tb.insertRow().insertCell();
      td.colSpan = 3;
      // 【変更 0.1048】形式の照合を調べ終えて 0 件なら、調べた数と「問題はありません」を書く (0.1047 までは「まだ記録はありません」で、
      //   調べたのか分からなかった。使う人の目で通しで使った確認_1011 の #19)
      const fc = FormatSummary.counts;
      td.textContent = ReadLogView.formatOnly && fc.total > 0 && fc.done >= fc.total ? '全 ' + fc.total.toLocaleString('ja-JP') + ' ファイルを調べ、形式の問題はありません'
        : ReadLogView.formatOnly && fc.total > 0 ? '調べています (' + fc.done.toLocaleString('ja-JP') + ' / ' + fc.total.toLocaleString('ja-JP') + ')。まだ問題は見つかっていません'
        : ReadLogView.problemsOnly ? '問題のあるファイルはありません' : 'まだ記録はありません';
    }
    const cb = document.getElementById('readlog-csv');
    if (cb) cb.hidden = !shown;   // 【追加 0.989】
  },
  // 【追加 0.989】いま並んでいる内容の CSV (UTF-8、BOM 付き)。列は 区分・ファイル・内容・直し方。区分は 誤り・注意・知らせ (簡易整合確認) か 問題・知らせ
  csvText(): string {
    const q = csvCell;   // Excel が式として動かさないように (【変更 0.1281】common/csv にまとめ、全角の ＝ ＋ － も防ぐ)
    const lines = [['No.', '区分', 'ファイル', '内容', '直し方'].map(q).join(',')];
    let n = 0;
    for (const { e, items } of ReadLogView.pick().picked) for (const it of items) {
      const texts = it.texts;
      for (let i = 0; i < texts.length; i++) {
        const t = texts[i];
        if (t.startsWith(FIX)) continue;
        const fix = i + 1 < texts.length && texts[i + 1].startsWith(FIX) ? texts[i + 1].slice(FIX.length) : '';
        const m = /^(誤り|注意): /.exec(t);
        const kind = m ? m[1] : ReadLogView.specOnly ? '知らせ' : it.problem ? '問題' : '知らせ';
        lines.push([++n, kind, e.path, m ? t.slice(m[0].length) : t, fix].map(q).join(','));
      }
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  },
  csv() {   // 一覧を CSV で保存する
    const blob = new Blob([ReadLogView.csvText()], { type: 'text/csv' });
    downloadBlob(blob, ReadLogView.specOnly ? '簡易整合確認.csv' : ReadLogView.formatOnly ? '形式の照合.csv' : '読み取り結果.csv');   // 【変更 0.1249】共通の downloadBlob に
  },
  // 【追加 0.979】指摘の種類ごとの件数の札。誤りを先に、同じなら多い順。押すとその種類だけに絞り、もう一度押すと戻す
  renderGroups(groups: Map<string, { n: number; error: boolean }>) {
    const box = document.getElementById('readlog-groups');
    if (!box) return;
    box.textContent = '';
    box.hidden = !ReadLogView.specOnly || !groups.size;
    if (box.hidden) return;
    const head = document.createElement('div');
    head.className = 'readlog-groups-head';
    head.textContent = '指摘の種類 (押すと、その種類のファイルだけを並べます)';
    box.appendChild(head);
    const list = Array.from(groups.entries()).sort((a, b) => (Number(b[1].error) - Number(a[1].error)) || (b[1].n - a[1].n) || a[0].localeCompare(b[0], 'ja'));
    for (const [k, g] of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'readlog-group' + (g.error ? ' is-error' : /^注意: /.test(k) ? ' is-caution' : '');
      b.setAttribute('aria-pressed', String(ReadLogView.specKey === k));
      const label = document.createElement('span');
      label.textContent = (g.error ? '⚠ ' : '') + k;
      const n = document.createElement('b');
      n.textContent = g.n + ' 件';
      b.append(label, n);
      b.addEventListener('click', () => { ReadLogView.specKey = ReadLogView.specKey === k ? '' : k; ReadLogView.render(); });
      box.appendChild(b);
    }
  }
};
