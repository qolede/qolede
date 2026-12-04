// 【追加 0.861】読み取り結果の一覧 (改良案 U16)。下の状態表示の「読み取り結果 n」から開く。信憑性確認の一覧 (14-auth-list) と同じ型の重ね窓。
// 1 行 1 ファイルで「ファイル・何があったか・開く」を並べ、「問題だけ」(読み飛ばし・読めなかったファイル) に絞れる。
// 中身は 02-read-log の ReadLog。読み取りのときに分かったことだけで、一覧のために改めて読むことはしない。
import { READLOG_OPEN_REFRESH_MS, READLOG_REFRESH_MS } from '../common/limits';   // 【追加 0.904】
import { pageEl, trapTab } from './00-prelude';
import { AppState } from './02-app-state';
import { ReadLog } from './02-read-log';
import type { ReadLogEntry } from './02-read-log';
import { showPreview } from './07-show-preview';

export const ReadLogView = {
  el: null as HTMLElement | null,
  problemsOnly: false,
  ROWS_MAX: 2000,      // 【追加 0.964】一覧に作る行の数の上限
  specOnly: false,     // 【追加 0.963】要領の下見だけを見る (SpecCheck の状態表示から開いたとき)
  formatOnly: false,   // 【追加 0.867】形式の照合 (判定できない・食い違い) だけを見る (V4 の集計から開いたとき)
  backFocus: null as HTMLElement | null,
  NOTE_ALL: '開いたファイルの、読み取りのときに分かったこと (表示の欄の注記・読み飛ばした件数など) と、フォルダの読み込みで読めなかったファイルです。まだ開いていないファイルは載りません。',
  // 【追加 0.902】形式の照合だけの表示のときの説明 (全ファイルを調べた結果なので、開いていないファイルも載る)
  NOTE_SPEC: '要領に沿っているかの下見 (第 1 段) の結果です。管理ファイル・成果品の中の DTD・ファイル名から、必須の項目・書かれたファイルの有無・名前の決まり・日付・連番などを軽く確かめました。公式の電子納品チェックシステムの代わりではありません。納品の前には公式のチェックシステムで確かめてください。',
  NOTE_FORMAT: '全ファイルの先頭を調べた、形式の照合の結果です (形式を判定できない・拡張子と中身が違うもの)。まだ開いていないファイルも載ります。',
  isOpen() { return !!ReadLogView.el && !ReadLogView.el.hidden; },
  init() {
    const sb = document.getElementById('sb-readlog');
    if (sb) {
      sb.addEventListener('click', () => ReadLogView.show('all'));
      sb.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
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
  onChanged() {
    if (ReadLogView._timer) { ReadLogView._dirty = true; return; }
    ReadLogView.refresh();
    ReadLogView._timer = setTimeout(() => {
      ReadLogView._timer = 0;
      if (!ReadLogView._dirty) return;
      ReadLogView._dirty = false;
      ReadLogView.onChanged();
    }, ReadLogView.isOpen() ? READLOG_OPEN_REFRESH_MS : READLOG_REFRESH_MS);
  },
  refresh() { ReadLogView.updateButton(); if (ReadLogView.isOpen()) ReadLogView.render(); },
  updateButton() {
    const b = document.getElementById('sb-readlog');
    if (!b) return;
    const c = ReadLog.counts();
    b.hidden = !c.files;
    const t = (c.problems ? '⚠ ' : '') + '読み取り結果 ' + c.files + (c.problems ? ' (問題 ' + c.problems + ')' : '');
    if (b.textContent !== t) b.textContent = t;
    b.classList.toggle('sb-readlog-bad', c.problems > 0);
    b.title = '読み取りのときに分かったこと (表示の欄の注記・読み飛ばし・読めなかったファイル) を、ファイルごとに一覧で見ます。開いたファイルとフォルダの読み込みの分だけ';
  },
  build() {
    const el = document.createElement('div');
    el.id = 'overlay-readlog';
    el.setAttribute('role', 'dialog');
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
    box3.addEventListener('change', () => { ReadLogView.specOnly = box3.checked; if (box3.checked) { ReadLogView.formatOnly = false; box2.checked = false; } ReadLogView.render(); });
    box2.addEventListener('change', () => { if (box2.checked) { ReadLogView.specOnly = false; box3.checked = false; } });
    lab3.append(box3, ' 要領の下見だけ');
    bar.append(sum, lab, lab2, lab3);
    const scroll = document.createElement('div');
    scroll.className = 'auth-scroll';
    const t = document.createElement('table');
    t.className = 'auth-table readlog-table';
    const hr = t.createTHead().insertRow();
    for (const s of ['ファイル', '何があったか', '']) { const th = document.createElement('th'); th.textContent = s; hr.appendChild(th); }
    t.createTBody().id = 'readlog-tbody';
    scroll.appendChild(t);
    card.append(close, h, note, bar, scroll);
    el.appendChild(card);
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ReadLogView.hide(); return; }
      trapTab(e, el);        // 【追加 0.903】Tab は一覧の中で回す (最後の部品から裏の本体へ出ない。0.877 のレビューの K3)
      e.stopPropagation();   // 一覧の中のキーをファイルの送りに渡さない
    });
    el.addEventListener('pointerdown', e => { if (e.target === el) ReadLogView.hide(); });
    document.body.appendChild(el);
    ReadLogView.el = el;
    return el;
  },
  // 【変更 0.867】format を渡すと、形式の照合だけの表示で開く
  show(mode?: string) {
    const el = ReadLogView.el || ReadLogView.build();
    ReadLogView.formatOnly = mode === 'format';
    ReadLogView.specOnly = mode === 'spec';   // 【追加 0.963】
    const fb = document.getElementById('readlog-format') as HTMLInputElement | null;
    if (fb) fb.checked = ReadLogView.formatOnly;
    const sb = document.getElementById('readlog-spec') as HTMLInputElement | null;
    if (sb) sb.checked = ReadLogView.specOnly;
    ReadLogView.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    el.hidden = false;
    ReadLogView.render();
    const c = el.querySelector<HTMLElement>('.readlog-close');
    if (c) c.focus();
  },
  hide() {
    if (ReadLogView.el) ReadLogView.el.hidden = true;
    const b = ReadLogView.backFocus;
    ReadLogView.backFocus = null;
    if (b && b.isConnected) b.focus();
  },
  render() {
    const tb = document.getElementById('readlog-tbody') as HTMLTableSectionElement | null;
    if (!tb) return;
    tb.textContent = '';
    // 【変更 0.964】先に絞ってから並べる (並べ替えは 1 つの Collator で)。行は ROWS_MAX まで作り、残りは件数だけ出す。
    // 0.963 までは全部の記録を localeCompare で並べ、全部の行を作ったので、名前の指摘が 3 万件の成果品で一覧を開くのに 30 秒ほど止まった
    // (0.963 のレビュー D-5)
    const picked: { e: ReadLogEntry; items: { texts: string[]; problem: boolean }[]; problem: boolean }[] = [];
    for (const e of ReadLog.entries.values()) {
      // 【変更 0.867】形式の照合の記録は、形式だけの表示のときに出す (ふだんは問題 = 食い違い・判定できない のときだけ)
      const items = Array.from(e.items.entries())
        .filter(([k, it]) => ReadLogView.specOnly ? k === 'spec' : ReadLogView.formatOnly ? k === 'format' : (k !== 'spec' && (k !== 'format' || it.problem))).map(([, it]) => it);   // 【変更 0.963】要領の下見は下見だけの表示で
      if (!items.length) continue;
      const problem = items.some(i => i.problem);
      if (ReadLogView.problemsOnly && !problem) continue;
      picked.push({ e, items, problem });
    }
    const coll = new Intl.Collator('ja', { numeric: true });
    picked.sort((a, b) => coll.compare(a.e.path, b.e.path));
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
        const bad = it.problem && !/^注意: /.test(text) && !/^適用要領基準 /.test(text);   // 【変更 0.963】要領の下見は、誤りの行だけに印
        d.textContent = (bad ? '⚠ ' : '・') + text;
        if (bad) d.className = 'readlog-problem';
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
    const note = document.getElementById('readlog-note');
    if (note) note.textContent = ReadLogView.specOnly ? ReadLogView.NOTE_SPEC : ReadLogView.formatOnly ? ReadLogView.NOTE_FORMAT : ReadLogView.NOTE_ALL;
    if (!shown) {
      const td = tb.insertRow().insertCell();
      td.colSpan = 3;
      td.textContent = ReadLogView.problemsOnly ? '問題のあるファイルはありません' : 'まだ記録はありません';
    }
  }
};
