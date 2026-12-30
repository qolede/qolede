// 【追加 0.450】信憑性確認・改ざん検知の一覧 (AuthList)。成果品の写真をまとめて調べて表にする。
// 0.449 までは 14-pdf-meta-auth.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
import { downloadBlob } from '../../common/dispose';
import { csvCell } from '../../common/text/csv';   // 【追加 0.1281】
import { AUTH_LIST_REFRESH_MS } from '../../common/limits';   // 【追加 0.904】
import { initModal, modalHide, modalShow, pageEl } from '../base/prelude';
import { AppState } from '../base/app-state';
import { fileOf } from '../base/file-rec';
import { showPreview } from '../shell/show-preview';
import { GROUP_ID_SEP, TreeMode } from './class-tree';
import { GROUP_SPECS } from './file-kinds';
import { PrintUi } from '../shell/print';
import type { FileRec } from '../base/file-rec';
import type { TreeDataNode } from '../shell/tree-view';
import { PhotoAuth } from './photo-auth';
import type { AuthResult } from './photo-auth';
/* 一覧の 1 行 (sec: 0 分類のある写真・1 分類の無い写真・2 参考図・3 PHOTO の外、heads: 分類の見出し) */
export interface AuthRow { idx: number; path: string; r: AuthResult | null; file: File; sec: number; heads: string[]; title: string; }
interface AuthTarget { idx: number; fd: FileRec; path: string; sec: number; seq: number; heads: string[]; title: string; }   // 改ざん検知の一覧に出す写真 1 枚 (見出し・題名・並び順)
/* 表示する行 (x と i) か、分類の見出し (head と depth) */
// 【変更 0.387】行と見出しの 2 通りの型に分けた
export type AuthItem = { x: AuthRow; i: number; head?: undefined; depth?: undefined } | { head: string; depth: number; x?: undefined; i?: undefined };

// 【追加 0.197】信憑性確認・改ざん検知の一覧 (読み込んだ成果品の JPEG・SVG をまとめて調べる)
export const AuthList = {
  el: null as HTMLElement | null, rows: [] as AuthRow[], running: 0, ngOnly: false,
  PARALLEL: 4,   // 【追加 0.393】同時に調べる枚数
  isOpen() { return !!AuthList.el && AuthList.el.style.display === 'flex'; },
  // 【追加 0.683】下の状態表示の件数から: NG・一部未照合だけに絞って開く
  openNg() {
    AuthList.ngOnly = true;
    const c = document.getElementById('auth-ngonly') as HTMLInputElement | null;
    if (c) c.checked = true;
    if (AuthList.isOpen()) AuthList.render(); else AuthList.show();
  },
  toggle() { AuthList.isOpen() ? AuthList.hide() : AuthList.show(); },   // 信憑性の一覧を開く・閉じる
  backFocus: null as HTMLElement | null,
  hide() {   // 信憑性の一覧を閉じる (調べている途中なら止める)
    if (AuthList.el) { AuthList.el.style.display = 'none'; modalHide(AuthList.el); }   // 【変更 0.1245】<dialog>
    AuthList.running++;
    // 【追加 0.12185】行は閉じるときに片付ける (開くときに必ず作り直す)。0.12184 までは残していたので、次に開くと、前の行の並びを計算してから
    // 作り直した行の並びをもう一度計算し、写真が 1 万枚を超えると 1 秒の止まりが 2 回続いた
    AuthList.trs = [];
    document.getElementById('auth-tbody')?.replaceChildren();
    // 【追加 0.439】開く前にフォーカスのあった所 (ツリーなど) へ戻す
    const b = AuthList.backFocus;
    AuthList.backFocus = null;
    if (b?.isConnected && typeof b.focus === 'function') b.focus();
  },
  show() {   // 信憑性の一覧を開く
    const el = AuthList.el = pageEl('overlay-auth');
    el.style.display = 'flex';
    AuthList.backFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    modalShow(el);   // 【追加 0.1245】<dialog> を最前面に (裏は操作できない)。フォーカスを覚えてから
    // 【追加 0.439】フォーカスを一覧 (閉じるボタン) へ移す。ツリーにフォーカスが残ったままだと、
    // ツリーが先に ↑↓ などを受け取り、一覧の裏でファイルが切り替わった。
    const close = document.getElementById('auth-close');
    if (close) close.focus();
    const ps = document.getElementById('auth-paper') as HTMLSelectElement;   // 【追加 0.219】
    if (ps && PrintUi.prefs.authPaper) ps.value = PrintUi.prefs.authPaper;
    const pc = document.getElementById('auth-cols') as HTMLSelectElement;   // 【追加 0.241】
    if (pc) pc.value = PrintUi.prefs.authCols === 'detail' ? 'detail' : 'std';
    AuthList.run();
  },
  // 【追加 0.548】調べる対象 (JPEG・SVG) が成果品にあるか。操作盤の更新のたびに呼ばれるので、一覧が同じ間は数え直さない
  _has: { files: null as unknown, n: -1, on: false },
  hasTargets() {   // 調べる写真があるか (結果は覚える)
    const c = AuthList._has, fs = AppState.files;
    if (c.files !== fs || c.n !== fs.length) {
      c.files = fs; c.n = fs.length;
      c.on = fs.some(fd => !!fd && fd.type !== 'folder' && !!fd.file && PhotoAuth.isTarget(fd.name));
    }
    return c.on;
  },
  // 【追加 0.241】写真 (PHOTO の下)、参考図 (PHOTO/DRA)
  PHOTO_RE: /(^|\/)PHOTO\//i,
  REF_RE: /(^|\/)PHOTO\/DRA\//i,
  // 【追加 0.241】ツリーの「分類」表示 (TreeMode.trees.group) を上からたどり、写真ごとに、その上の分類の
  // 名前 (写真-大分類・写真区分・工種・種別・細別のうち、ツリーに出ているもの) と分類の順番を返す。
  // 同じ分類の中はファイル名の順にする (ツリーは写真タイトルで並ぶが、紙では撮影・整理の順が読みやすい)
  classOrder() {
    const out = new Map<Blob, { seq: number; path: string[] }>();   // File → { seq: 分類の順番, path }
    if (!TreeMode.hasGroups || !TreeMode.trees || !TreeMode.trees.group) return out;
    const gseq = new Map<string, number>();
    const walk = (nodes: TreeDataNode[], path: string[]) => {   // ツリーをたどって、検証するファイルを見出しの道筋つきで集める
      for (const n of nodes) {
        const i = AppState.fileIdMap.get(n.id);
        const rec = i === undefined ? null : AppState.files[i];
        if (n.children?.length) {
          const isGroup = String(n.id).includes(GROUP_ID_SEP);
          // 【変更 0.243】親と同じ名前の分類 (種別と細別が同じなど) は見出しを重ねない
          const nm = isGroup ? ((rec && rec.name) || String(n.text || '')) : '';
          walk(n.children, isGroup && nm !== path[path.length - 1] ? path.concat(nm) : path);
        } else if (rec?.file && rec.type !== 'folder' && !out.has(rec.file)) {
          const key = path.join('\u0001');
          let seq = gseq.get(key);
          if (seq === undefined) gseq.set(key, seq = gseq.size);
          out.set(rec.file, { seq, path });
        }
      }
    };
    walk(TreeMode.trees.group, []);
    return out;
  },
  // 【変更 0.241】並びを写真の分類 (ツリーの「分類」表示と同じ順) にした。分類の無い成果品は
  // これまでどおり場所の名前順。参考図 (PHOTO/DRA) と PHOTO の外の画像は後ろに見出しを立ててまとめる。
  // sec: 0 = 分類のある写真、1 = 分類の無い写真、2 = 参考図、3 = PHOTO の外
  targets() {
    const seen = new Set<Blob>();
    const out: AuthTarget[] = [];
    const cls = AuthList.classOrder();
    AppState.files.forEach((fd, idx) => {
      if (!fd || fd.type === 'folder' || !fd.file || seen.has(fd.file) || !PhotoAuth.isTarget(fd.name)) return;
      seen.add(fd.file);
      const path = String(fd.file.customPath || fd.name);
      const c = cls.get(fd.file);
      const sec = AuthList.REF_RE.test(path) ? 2 : !AuthList.PHOTO_RE.test(path) ? 3 : c ? 0 : 1;
      const heads = sec === 2 ? ['参考図 (PHOTO/DRA)'] : sec === 3 ? ['PHOTO フォルダの外の画像'] : sec === 0 && c ? c.path : [];
      const title = fd.title && fd.title !== fd.name ? String(fd.title) : '';
      out.push({ idx, fd, path, sec, seq: c ? c.seq : 0, heads, title });
    });
    // 【変更 0.243】分類の並び: 写真区分 (基準に順のあるもの) はツリーと同じ基準の順、それより下の工種・種別・
    // 細別などは、その分類の最初の写真 (ファイル名の順) の順。PHOTO.XML の並びと同じになる (PhotoManager と同じ読み方)
    const coll = new Intl.Collator('ja', { numeric: true });   // 【変更 0.4541】localeCompare に言語と numeric を渡すと呼ぶたびに照合の表を作り直す (同じ並び)
    const cmpPath = (x: string, y: string) => coll.compare(String(x), String(y));   // パスどうしの並べ比べ
    const norm = (v: string) => String(v).replaceAll('および', '及び');   // 表記の揺れ (および・及び) をそろえる
    const FIXED = new Set(((GROUP_SPECS.photo.order || {})['写真区分'] || []).map(norm));
    const SEP = '\u0001';
    const firstPath = new Map<string, string>(), firstSeq = new Map<string, number>();
    out.forEach(t => {
      if (t.sec !== 0) return;
      for (let k = 1; k <= t.heads.length; k++) {
        const key = t.heads.slice(0, k).join(SEP);
        const fp = firstPath.get(key);
        if (fp === undefined || cmpPath(t.path, fp) < 0) firstPath.set(key, t.path);
        const fs = firstSeq.get(key);
        if (fs === undefined || t.seq < fs) firstSeq.set(key, t.seq);
      }
    });
    const seqOf = (k: string) => firstSeq.get(k) ?? 0, pathOf = (k: string) => firstPath.get(k) ?? '';   // 同じまとまりの中で最初に出た順番と、最初のパス
    const cmpClass = (a: AuthTarget, b: AuthTarget) => {   // 分類の見出しを上の段から順に比べる
      const n = Math.min(a.heads.length, b.heads.length);
      for (let k = 0; k < n; k++) {
        if (a.heads[k] === b.heads[k]) continue;
        const ka = a.heads.slice(0, k + 1).join(SEP), kb = b.heads.slice(0, k + 1).join(SEP);
        if (FIXED.has(norm(a.heads[k])) && FIXED.has(norm(b.heads[k]))) return seqOf(ka) - seqOf(kb);
        return cmpPath(pathOf(ka), pathOf(kb)) || seqOf(ka) - seqOf(kb);
      }
      // 片方がもう片方の分類の中の分類にある: 直下の写真と、中の分類 (その最初の写真) を比べる
      if (a.heads.length < b.heads.length) return cmpPath(a.path, pathOf(b.heads.slice(0, n + 1).join(SEP))) || -1;
      if (b.heads.length < a.heads.length) return cmpPath(pathOf(a.heads.slice(0, n + 1).join(SEP)), b.path) || 1;
      return cmpPath(a.path, b.path);
    };
    out.sort((a, b) => a.sec - b.sec || (a.sec === 0 ? cmpClass(a, b) : cmpPath(a.path, b.path)));
    return out;
  },
  // 対象の写真を全部調べて一覧を書き直す (調べ終えた分から順に)
  async run() {
    const my = ++AuthList.running;
    const list = AuthList.targets();
    AuthList.rows = list.map(t => ({ idx: t.idx, path: t.path, r: PhotoAuth.cache.get(fileOf(t.fd)) || null, file: fileOf(t.fd),
      sec: t.sec, heads: t.heads, title: t.title }));   // 【変更 0.241】分類の見出し・写真タイトル
    AuthList.render();
    // 【変更 0.393】PARALLEL 枚ずつ並べて調べる (0.392 までは 1 枚ずつ)。ファイルを読む・JPEG の区画をたどる・
    // ハッシュを計る (crypto.subtle は画面の外で動く) を重ねられるので速くなる
    const rows = AuthList.rows;
    let next = 0;
    // 【変更 0.904】調べている間は表を組み直さない (0.877 のレビューの P8)。結果の出た行の番号をためておき、AUTH_LIST_REFRESH_MS ごとに、
    // その行の中身と件数の文だけを書き換える (flush)。間隔は、前の書き換えが画面に出た後 (次のコマ) から数える。
    // 0.902 までは「前の組み直しのスクリプトが終わってから 0.5 秒」で全部の行を作り直した。行が多いと、その後のレイアウトと描画だけで
    // 0.5 秒を超えるので、4 枚調べるたびに全部を作り直す形になり、5,000 枚では 51 秒で 518 枚しか進まず、画面もほぼ固まった
    AuthList.pending = [];
    let waiting = false;
    const schedule = () => {   // 画面の書き換えを次の描画の後にまとめて 1 回だけ予約する
      if (waiting) return;
      waiting = true;
      requestAnimationFrame(() => setTimeout(() => {
        waiting = false;
        if (my === AuthList.running) AuthList.flush();
      }, AUTH_LIST_REFRESH_MS));
    };
    const runner = async () => {   // 検証の担当 1 つ。まだ手の付いていない行を順に取る
      while (my === AuthList.running) {
        const i = next++;
        if (i >= rows.length) return;
        const row = rows[i];
        if (row.r) continue;
        row.r = await PhotoAuth.check(row.file);
        if (my !== AuthList.running) return;
        AuthList.pending.push(i);
        schedule();
      }
    };
    await Promise.all(Array.from({ length: AuthList.PARALLEL }, runner));
    if (my === AuthList.running) AuthList.flush();
  },
  // 【追加 0.904】ためておいた行 (pending) を画面に出す。「NG だけ」のときは、出ている行が少ないので今までどおり組み直す
  // (当たった行を、分類の見出しと一緒に正しい位置へ足すため)
  pending: [] as number[],
  trs: [] as (HTMLTableRowElement | undefined)[],   // 行の番号 → 表の行 (render が作る)
  flush() {   // たまった結果を一覧に書く
    const list = AuthList.pending;
    AuthList.pending = [];
    if (!list.length) return;
    if (AuthList.ngOnly) { AuthList.render(); return; }
    for (const i of list) AuthList.updateRow(i);
    AuthList.renderSummary();
  },
  updateRow(i: number) {   // i 番目の行を書き直す
    const tr = AuthList.trs[i], x = AuthList.rows[i];
    if (!tr || !x) return;
    tr.className = AuthList.rowClass(x);
    const cells = AuthList.cells(x, i);
    const tds = tr.children;
    for (let k = 0; k < cells.length && k < tds.length; k++) {
      if (tds[k].textContent !== cells[k]) tds[k].textContent = cells[k];
    }
  },
  // 【変更 0.904】件数の文と印刷のボタンは renderSummary に分けた (調べている間は、ここだけを直す)
  render() {
    AuthList.pending = [];   // 【追加 0.904】全部を作り直すので、ためてあった分は要らない
    AuthList.renderSummary();
    const body = pageEl('auth-tbody');
    body.textContent = '';
    AuthList.trs = [];
    const frag = document.createDocumentFragment();
    AuthList.withHeads(AuthList.visible()).forEach((it) => {
      // 【追加 0.241】分類の見出し行 (押しても何もしない)
      if (it.head !== undefined) {
        const tr = document.createElement('tr');
        tr.className = 'auth-head';
        const td = document.createElement('td');
        td.colSpan = 7;
        td.style.paddingLeft = (6 + it.depth * 14) + 'px';
        td.textContent = it.head;
        tr.appendChild(td);
        frag.appendChild(tr);
        return;
      }
      const { x, i } = it;
      const tr = document.createElement('tr');
      tr.className = AuthList.rowClass(x);
      AuthList.cells(x, i).forEach(c => { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
      tr.title = 'クリックでこの写真を開きます';
      tr.addEventListener('click', () => { AuthList.hide(); showPreview(x.idx); });
      AuthList.trs[i] = tr;   // 【追加 0.904】結果が出たら、この行だけを書き換える (updateRow)
      frag.appendChild(tr);
    });
    body.appendChild(frag);
  },
  // 調べた結果の数 (一致・不一致・一部・対象外・読めない・待ち) を見出しに書く
  renderSummary() {
    const rows = AuthList.rows;
    // 【変更 0.697】読めなかった写真 (error) は対象外と分けて「読めません」と数える。0.680 までは対象外に含め、
    // 調べられなかった写真を確かめなくてよい写真のように見せた (0.653 のレビューの X42。印刷の集計は分けていた)
    const cnt = { ok: 0, ng: 0, part: 0, none: 0, err: 0, wait: 0 };
    rows.forEach(x => { if (!x.r) cnt.wait++; else if (x.r.status === 'ok') cnt.ok++; else if (/^ng/.test(x.r.status)) cnt.ng++;
      else if (x.r.status === 'partial') cnt.part++; else if (x.r.status === 'error') cnt.err++; else cnt.none++; });
    const sum = pageEl('auth-summary');
    sum.textContent = rows.length === 0 ? 'JPEG・SVG の写真がありません。'
      : `全 ${rows.length} 件 ・ OK ${cnt.ok} ・ NG ${cnt.ng}` + (cnt.part ? ` ・ 一部未照合 ${cnt.part}` : '') + ` ・ 対象外 ${cnt.none}` + (cnt.err ? ` ・ 読めません ${cnt.err}` : '') + (cnt.wait ? ` ・ 調べています… 残り ${cnt.wait}` : '');
    // 【追加 0.199】PHOTO/DRA の参考図は写真ではないので、内訳を添える
    const dra = rows.filter(x => /(^|\/)PHOTO\/DRA\//i.test(x.path)).length;
    if (dra) sum.textContent += ` (うち参考図 PHOTO/DRA ${dra} 件、写真 ${rows.length - dra} 件)`;
    // 【追加 0.219】調べ終わるまでは印刷できない (「…」の行が紙に出ないように)
    const pb = document.getElementById('auth-print') as HTMLButtonElement;
    if (pb) {
      pb.disabled = rows.length === 0 || cnt.wait > 0;
      pb.title = rows.length === 0 ? '印刷する写真がありません' : cnt.wait > 0 ? '調べ終わると印刷できます' : 'この一覧を印刷します (Ctrl+P)';
    }
  },
  // 【追加 0.219】画面と印刷で共通の、表示する行・行の色・行の中身
  visible() {
    const out: AuthItem[] = [];
    AuthList.rows.forEach((x, i) => {
      const st = x.r ? x.r.status : '';
      if (AuthList.ngOnly && !/^ng/.test(st) && st !== 'partial') return;   // 一部未照合も確かめるべき写真として出す (0.200)
      out.push({ x, i });
    });
    return out;
  },
  // 【追加 0.241】行の並びに、分類の変わり目の見出し { head, depth } を挟む (画面と印刷で共通)
  withHeads(list: AuthItem[]) {
    const out: AuthItem[] = [];
    let prev: string[] = [];
    list.forEach(it => {
      const h = it.x?.heads || [];
      let d = 0;
      while (d < h.length && d < prev.length && h[d] === prev[d]) d++;
      for (let k = d; k < h.length; k++) out.push({ head: h[k], depth: k });
      prev = h;
      out.push(it);
    });
    return out;
  },
  rowClass(x: AuthRow) {   // 結果に合う行の色のクラス
    const st = x.r ? x.r.status : '';
    return st === 'ok' ? 'auth-ok' : /^ng/.test(st) ? 'auth-ng' : st === 'partial' ? 'auth-part' : 'auth-none';
  },
  cells(x: AuthRow, i: number) {   // 行の欄の字
    const st = x.r ? x.r.status : '';
    const ynd = (v: boolean | null | undefined) => v === true ? '一致' : v === false ? '不一致' : '';   // 真偽を「一致・不一致」の文字にする (分からなければ空)
    return [String(i + 1), x.path.replaceAll('/', '/\u200B'), x.r ? PhotoAuth.LABEL[st] : '…',
      x.r ? ynd(x.r.imgOk) : '', x.r ? ynd(x.r.dateOk) : '', x.r ? (x.r.shotAt || '') : '',
      x.r ? (st === 'partial' ? [[x.r.vendor, x.r.svgSoftware].filter(Boolean).join(' ') || x.r.software, x.r.note].filter(Boolean).join(' ・ ')
        : ([x.r.vendor, x.r.svgSoftware].filter(Boolean).join(' ') || x.r.software || x.r.note || '')) : ''];
  },
  csv() {   // 調べた結果を全部の行 (絞り込みに関わらず) CSV で保存する
    // 【変更 0.279】= + - @ (とタブ・CR) で始まる値は、Excel が式として動かさないよう頭に ' を付ける
    // (写真タイトル・作成ソフト・パスは成果品を作った側が書ける。コードレビュー_0277 の R2)
    const q = csvCell;   // 【変更 0.1281】common/csv にまとめ、全角の ＝ ＋ － も防ぐ
    const ynd = (v: boolean | null | undefined) => v === true ? '一致' : v === false ? '不一致' : '';   // 真偽を「一致・不一致」の文字にする (分からなければ空)
    const lines = [['No.', 'ファイル', '分類', '写真タイトル', '信憑性確認・改ざん検知', '画像', '撮影日時の値', '撮影日時', '作成ソフト', '備考'].map(q).join(',')];
    AuthList.rows.forEach((x, i) => {
      const r: Partial<AuthResult> = x.r || {};
      lines.push([i + 1, x.path, (x.heads || []).join(' / '), x.title || '', r.status ? PhotoAuth.LABEL[r.status] : '未', ynd(r.imgOk), ynd(r.dateOk), r.shotAt || '',
        [r.vendor, r.svgSoftware].filter(Boolean).join(' ') || r.software || '', r.note || ''].map(q).join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv' });
    downloadBlob(blob, '信憑性確認・改ざん検知結果.csv');   // 【変更 0.1249】共通の downloadBlob に
  },
  // 信憑性確認の一覧の窓のボタン (開く・閉じる・不一致だけ・CSV) をつなぐ
  init() {
    const b = document.getElementById('tb-auth');
    if (b) b.addEventListener('click', () => AuthList.toggle());
    pageEl('auth-close').addEventListener('click', () => AuthList.hide());
    pageEl('auth-ngonly').addEventListener('change', (e) => { AuthList.ngOnly = (e.target as HTMLInputElement).checked; AuthList.render(); });
    pageEl('auth-csv').addEventListener('click', () => AuthList.csv());
    // 【追加 0.219】印刷 (用紙は印刷の設定と一緒に覚える)
    pageEl('auth-print').addEventListener('click', () => PrintUi.run());
    const ps = document.getElementById('auth-paper') as HTMLSelectElement;
    ps.addEventListener('change', () => { PrintUi.prefs.authPaper = ps.value; PrintUi.save(); });
    // 【追加 0.241】明細の列。標準は縦、詳しくは横に用紙を合わせる (選び直せる)
    const pc = document.getElementById('auth-cols') as HTMLSelectElement;
    pc.addEventListener('change', () => {
      PrintUi.prefs.authCols = pc.value === 'detail' ? 'detail' : 'std';
      const pap = String(ps.value || 'A4-port').split('-')[0];
      const want = pap + (PrintUi.prefs.authCols === 'detail' ? '-land' : '-port');
      if (Array.from(ps.options).some((o: any) => o.value === want)) { ps.value = want; PrintUi.prefs.authPaper = want; }
      PrintUi.save();
    });
    pageEl('overlay-auth').addEventListener('click', (e) => { if ((e.target as HTMLElement).id === 'overlay-auth') AuthList.hide(); });
    initModal(pageEl('overlay-auth'), () => AuthList.isOpen(), () => AuthList.hide());   // 【追加 0.1245】<dialog>
  }
};

