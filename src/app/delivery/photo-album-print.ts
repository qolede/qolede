// 【追加 0.965】工事写真台帳の印刷 (第 1 段)。仕様は reports/工事写真台帳印刷仕様_0246.md、作者の決定 (2026-12-04):
//   題は「工事写真台帳」、撮影年月日・工期は和暦西暦併記 (2026(R8).12.4)、様式はまず 3 枚 (同じ組みの 2 枚も選べる。6 枚は第 2 段)、
//   200 枚を超えたら部に分ける。【追加 0.3443】A4・A3 の縦横の用紙と、4・6・12 枚・見開きの様式、巻末の参考図、説明の手直しを足した。
// 印刷パネル (PrintUi) の「工事写真台帳…」から開く。写真は PHOTO の下の JPEG・SVG (参考図 PHOTO/DRA は入れない)。
// 並べ方・分類の見出しは信憑性確認の一覧 (AuthList.targets) と同じ。紙面は自前の HTML (A4・A3) で、@page の余白は 0 にして
// 毎ページの頭・ページ番号も自分で描く (部に分けてもページ番号を通しにするため)。
// 写真は印刷の大きさ (200 dpi、高画質は 300 dpi) に縮めた JPEG にしてから並べる。縮める処理は同時に 2 件まで。
// 【追加 0.3472】範囲「選んだ写真だけ」と、写真を 1 枚ずつ (分類ごとにも) 選ぶ欄。選びは成果品ごとにブラウザーの中 (localStorage) に残す。
// 片付けは PrintUi.cleanup (undo) に積む。印刷画面を閉じた後・中止・失敗・成果品の切り替えで必ず放す。
import { ALBUM_PART_PHOTOS, ALBUM_PHOTO_BYTES, ALBUM_PREP_PARALLEL, EXIF_HEAD_BYTES } from '../../common/limits';
import { ALBUM_PAPERS, albumDate, albumEditLines, albumEditText, albumFirstKey, albumForm, albumForms, albumGroups, albumFrameBelow, albumFrameRight, albumLines, albumNoRanges, albumPaper, albumParts, albumPeriod, albumPickKey, albumPixels, albumPlan, albumRefList, albumRefPages, albumRefPairs, albumShortLines, parseAlbumPicks, parseYmd } from '../../common/delivery/photo-album';
import type { AlbumCls, AlbumForm, AlbumLine, AlbumPage, AlbumRef } from '../../common/delivery/photo-album';
import { refIndexOf, refKey } from './ref-index';   // 【追加 0.3443】巻末の参考図
import { decodeTiffToBlobUrl } from '../formats/image/tiff-queue';   // 【追加 0.3443】TIFF の参考図
import { isTiffRouteName } from '../../tiff/jbig-file';   // 【追加 0.12361】
import { devLog } from '../../common/ignore';
import { showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import type { FileRec } from '../base/file-rec';
import { collectDescendantFiles } from './record-table';
import { AuthList } from './auth-list';
import { Exif } from '../formats/image/exif';
import { SvgLayers } from '../formats/image/svg-layers';
import { MetaImg } from '../formats/image/metafile-view';   // 【追加 0.12401】
import { Svgz } from '../formats/image/svgz';
import { PrintUi } from '../shell/print';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { xmlParserError } from '../../common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { yieldToMain } from '../../common/yield-main';   // 【追加 0.3756】K9

/* 台帳に載せる写真 1 枚 */
interface AlbumItem { idx: number; fd: FileRec; path: string; heads: string[]; date: string; }
interface AlbumScope { kind: 'one' | 'here' | 'all' | 'pick'; label: string; items: AlbumItem[]; }   // 台帳に入れる写真の範囲の選び方 1 つ
interface AlbumCover { no: string; name: string; place: string; period: string; orderer: string; contractor: string; }   // 台帳の表紙に書く事項
/* 【追加 0.3443】巻末の参考図の一覧 (idx: 参考図の AppState.files の添字、同梱なしは -1) */
interface AlbumRefs { refs: AlbumRef[]; byNo: Map<number, string[]>; idx: Map<string, number>; }

// esc は HTML に入れる文字の & < > " ' を置き換える。field は XML の欄 tag の値 (空白だけなら次を探し、無ければ '')
const esc = (s: unknown) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);
const field = (fd: FileRec, tag: string) => { for (const [k, v] of fd.fields || []) if (k === tag && String(v || '').trim()) return String(v).trim(); return ''; };   // 管理ファイルの項目 tag の値 (無ければ空)

let allMemo: { files: unknown; items: AlbumItem[] } | null = null;   // PhotoAlbum.all() の、処理の間だけの覚え

export const PhotoAlbum = {
  active: false,      // 印刷パネルが台帳の設定を出している
  seq: 0,             // 準備の番号 (設定が変わる・中止・成果品の切り替えで進め、古い準備の結果は使わない)
  running: false,
  part: 0,            // 印刷する部 (0 から)
  cover: {} as Partial<AlbumCover>,   // 表紙の上書き (印刷だけ。覚えない)。手を入れた欄だけ持つ (空にした欄は空のまま印刷する)
  coverFiles: null as unknown,   // 上書きを入れた成果品 (AppState.files)。別の成果品を開いたら消す
  checks: [] as string[],        // 前の準備で見つかった要確認 (No. とファイル名)
  // 【追加 0.3443】写真ごとの説明の手直し (印刷だけ。覚えない)。鍵は写真の AppState.files の添字、値は「項目: 値」の行。別の成果品を開いたら消す
  edits: new Map<number, string>(),
  editFiles: null as unknown,
  editSel: -1,
  editOpen: false,
  picks: new Set<string>(),      // 【追加 0.3472】台帳に載せると選んだ写真 (格納パス)
  picksFiles: null as unknown,   // 選びを読んだ成果品 (AppState.files)
  pickKey: '',

  // ---- 対象 ----
  /* 台帳に載せられる写真 (PHOTO の下の JPEG・SVG。参考図は入れない)。分類の順 */
  /* 同じ処理の中では並べ直さない (印刷のパネルを 1 回出す間に 6 回ほど呼ぶ)。処理が終わったら捨てるので、成果品の変化は次の呼び出しに反映する */
  all(): AlbumItem[] {
    if (allMemo?.files === AppState.files) return allMemo.items;
    const items = AuthList.targets().filter(t => t.sec < 2).map(t => ({ idx: t.idx, fd: t.fd, path: t.path, heads: t.heads, date: field(t.fd, '撮影年月日') }));
    allMemo = { files: AppState.files, items };
    queueMicrotask(() => { allMemo = null; });
    return items;
  },
  hasTargets() { return AuthList.hasTargets() && AppState.files.some(fd => !!fd && fd.type !== 'folder' && !!fd.file && AuthList.PHOTO_RE.test(String(fd.file.customPath || fd.name)) && !AuthList.REF_RE.test(String(fd.file.customPath || fd.name))); },   // 写真台帳にできる写真があるか
  /* 【追加 0.3472】選んだ写真 (成果品が変わっていたら読み直す) */
  pickSet(): Set<string> {
    if (PhotoAlbum.picksFiles !== AppState.files) {
      PhotoAlbum.picksFiles = AppState.files;
      const pi: { name?: string; folder?: string } = Reflect.get(AppState, 'projectInfo') || {};   // as any を増やさない
      PhotoAlbum.pickKey = pi.folder ? albumPickKey(pi.folder, pi.name || '') : '';
      let raw: string | null = null;
      try { raw = PhotoAlbum.pickKey ? localStorage.getItem(PhotoAlbum.pickKey) : null; } catch (e) { devLog('写真の選びを読めない', e); }
      PhotoAlbum.picks = parseAlbumPicks(raw);
    }
    return PhotoAlbum.picks;
  },
  savePicks() {   // 選んだ写真を保存する
    if (!PhotoAlbum.pickKey) return;
    try {
      if (PhotoAlbum.picks.size) localStorage.setItem(PhotoAlbum.pickKey, JSON.stringify(Array.from(PhotoAlbum.picks)));
      else localStorage.removeItem(PhotoAlbum.pickKey);
    } catch (e) { devLog('写真の選びを書けない (印刷には使える)', e); }
  },
  /* 今選んでいる所から決まる範囲。range: here = 選んでいる写真・フォルダ・分類、all = 全部、pick = 選んだ写真だけ (【追加 0.3472】) */
  scope(range: string): AlbumScope {
    const all = PhotoAlbum.all();
    if (range === 'pick') {
      const ps = PhotoAlbum.pickSet();
      const items = all.filter(t => ps.has(t.path));
      return { kind: 'pick', label: '選んだ写真', items };
    }
    const i = AppState.currentIndex;
    const fd = i >= 0 && i < AppState.files.length ? AppState.files[i] : null;
    if (range !== 'all' && fd) {
      if (fd.type !== 'folder') {
        const one = all.filter(t => t.idx === i);
        if (one.length) return { kind: 'one', label: 'この写真 (' + (fd.title && fd.title !== fd.name ? fd.title : fd.name) + ')', items: one };
      } else {
        const ids = new Set(collectDescendantFiles(fd.id, []).map(r => r.i));
        const here = all.filter(t => ids.has(t.idx));
        if (here.length && here.length < all.length) return { kind: 'here', label: String(fd.name || fd.title || '選んでいる場所'), items: here };
      }
    }
    return { kind: 'all', label: '全部の写真', items: all };
  },
  sorted(items: AlbumItem[], sort: string) {   // 写真を選んだ順 (分類・撮影日など) に並べる
    if (sort === 'class') return items;
    const cmp = new Intl.Collator('ja', { numeric: true }).compare;   // 【変更 0.4541】localeCompare に言語と numeric を渡すと呼ぶたびに照合の表を作り直す (同じ並び)
    // 撮影日を年月日の数 (YYYYMMDD) にする。日付が読めない写真は最後
    const key = (t: AlbumItem) => { const p = parseYmd(t.date); return p ? p.y * 10000 + p.m * 100 + p.d : 99999999; };
    const pos = new Map(items.map((t, k) => [t, k]));
    // 【追加 0.990】撮影日順・ファイル名順でも、写真区分「着手前及び完成写真」を先頭に置く (検査でまず見る写真なので。分類順では元から先頭)
    const first = (t: AlbumItem) => albumFirstKey(t.heads);
    return items.toSorted((a, b) => first(a) - first(b) || (sort === 'date' ? key(a) - key(b) || (pos.get(a)! - pos.get(b)!) : cmp(a.path, b.path)));
  },
  /* 印刷の設定から、並べた写真・部・各部のページ */
  layout() {
    const p = PrintUi.prefs;
    const sc = PhotoAlbum.scope(p.albumRange);
    const items = PhotoAlbum.sorted(sc.items, p.albumSort);
    // 【変更 0.3443】用紙と様式 (0.3442 までは A4 縦の 3 枚・2 枚だけ)
    const paper = ALBUM_PAPERS[p.albumPaper] ? p.albumPaper : 'A4-port';
    const form = albumForm(paper, +p.albumPer || 3);
    const per = form.per;
    const cls: AlbumCls = p.albumSort !== 'class' ? 'none' : (p.albumCls === 'break' ? 'break' : p.albumCls === 'none' ? 'none' : 'head');
    const heads = items.map(t => t.heads);
    const parts = p.albumSplit ? albumParts(heads, ALBUM_PART_PHOTOS) : [[0, items.length] as [number, number]];
    // 【追加 0.3443】巻末の参考図 (最後の部の後ろ)
    const refs = p.albumRefs ? PhotoAlbum.refsOf(items) : null;
    const extra = refs ? albumRefPages(refs.refs.length, PhotoAlbum.refRows(paper)) : [];
    let pageNo = 0;
    const plans = parts.map(([s, e], k) => {
      let pages = albumPlan(heads.slice(s, e), per, cls, p.albumCover && k === 0, s);
      if (k === parts.length - 1 && extra.length) pages = pages.concat(extra);
      const first = pageNo + 1;
      pageNo += pages.length;
      return { s, e, pages, first };
    });
    return { sc, items, per, cls, parts: plans, total: pageNo, paper, form, refs, refPages: extra.length };
  },
  /* 【追加 0.3443】写真の参考図を巻末の一覧に (同じ図は 1 回。図は関連の帯と同じ引き方 refIndexOf で、同梱されていない図も名前で載せる) */
  refsOf(items: AlbumItem[]): AlbumRefs {
    const idx = new Map<string, number>();
    const list = items.map((t, k) => {
      let pairs = albumRefPairs(t.fd.fields);
      if (!pairs.length && t.fd.refFiles && t.fd.refFiles.length) pairs = t.fd.refFiles.map(n => ({ name: String(n), title: '' }));
      return { no: k + 1, refs: pairs.map(r => {
        const i = refIndexOf(refKey(r.name), t.idx);
        const id = i >= 0 ? 'f' + i : 'n' + refKey(r.name);
        idx.set(id, i);
        return { id, name: r.name, title: r.title };
      }) };
    });
    const { refs, byNo } = albumRefList(list);
    return { refs, byNo, idx };
  },
  /* 対応表の 1 ページの行の数 */
  refRows(paper: string) { return Math.max(5, Math.floor((albumPaper(paper).BODY_H - 16) / 9)); },
  /* 手直しの表 (別の成果品を開いたら消す) */
  editMap() {
    if (PhotoAlbum.editFiles !== AppState.files) { PhotoAlbum.editFiles = AppState.files; PhotoAlbum.edits = new Map(); PhotoAlbum.editSel = -1; }
    return PhotoAlbum.edits;
  },
  /* 写真 1 枚の説明の行 (手直しがあればそれ)。refs があれば参考図の行を巻末の番号にする */
  linesOf(it: AlbumItem, no: number, detail: boolean, refs: AlbumRefs | null, exifDate?: string): { lines: AlbumLine[]; edited: boolean } {
    const ed = PhotoAlbum.editMap().get(it.idx);
    if (ed !== undefined) return { lines: albumEditLines(no, ed), edited: true };
    let lines = albumLines(no, it.fd.fields, { title: it.fd.title && it.fd.title !== it.fd.name ? it.fd.title : '', file: it.path.replace(/^.*?\/PHOTO\/(PIC\/)?/i, ''), exifDate, detail });
    const labs = refs && refs.byNo.get(no);
    if (refs && labs && labs.length) {
      lines = lines.filter(l => l.k !== '参考図');
      lines.push({ k: '参考図', v: labs.map(lb => { const r = refs.refs.find(x => x.label === lb); return lb + (r && r.title ? ' ' + r.title : ''); }).join('、') + ' (巻末)' });
    }
    return { lines, edited: false };
  },
  coverValues(): AlbumCover {   // 表紙の値 (工事名など。書き換えたものを先に)
    const info = (AppState as any).projectInfo || {};
    if (PhotoAlbum.coverFiles !== AppState.files) { PhotoAlbum.coverFiles = AppState.files; PhotoAlbum.cover = {}; }
    const o = PhotoAlbum.cover;
    const yr = info.year ? String(info.year).trim() : '';
    const no = info.no ? (yr ? (/^\d+$/.test(yr) ? yr + '年度 ' : yr + ' ') : '') + '第 ' + String(info.no).replace(/^第\s*|\s*号$/g, '') + ' 号' : '';
    const v = (k: keyof AlbumCover, d: string) => (o[k] !== undefined ? o[k] as string : d);   // 表紙の項目の値 (直していなければ元の値 d)
    return {
      no: v('no', no), name: v('name', info.name || ''), place: v('place', info.place || ''),
      period: v('period', albumPeriod(info.start || '', info.end || '')), orderer: v('orderer', info.orderer || ''), contractor: v('contractor', info.contractor || '')
    };
  },

  // ---- パネル ----
  /* 印刷パネルの下に出す入口 (写真があるときだけ) */
  entryHtml(): string {
    if (!PhotoAlbum.hasTargets()) return '';
    return '<div class="pr-album-entry"><button type="button" class="pr-btn" id="pr-album">工事写真台帳…</button>' +
      '<span class="set-note">写真を表紙付きの台帳 (A4・A3) にして印刷します</span></div>';   // 【変更 0.3443】A3 も
  },
  bindEntry(pop: HTMLElement) {   // 印刷の欄の「写真台帳」ボタンを用意する
    const b = pop.querySelector('#pr-album');
    if (b) b.addEventListener('click', () => { PhotoAlbum.active = true; PhotoAlbum.checks = []; PhotoAlbum.part = 0; PrintUi.open(); });
  },
  /* パネルの中身 (PrintUi.open が、台帳のときに呼ぶ) */
  panelHtml(): string {
    const p = PrintUi.prefs;
    // 設定の欄の HTML を作る小さな道具 (opt は選び、chk は箱、row は名前と値の 1 行)
    const opt = (name: string, value: unknown, list: string[][]) => '<select data-album="' + name + '">' + list.map(([v, t]) =>
      '<option value="' + v + '"' + (String(value) === String(v) ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>';
    const chk = (name: string, on: boolean, text: string) => '<label><input type="checkbox" data-album="' + name + '"' + (on ? ' checked' : '') + '>' + esc(text) + '</label>';   // チェック欄 1 つの HTML
    const row = (label: string, h: string) => '<div class="set-row"><div class="set-label">' + label + '</div><div class="set-value">' + h + '</div></div>';   // 設定の 1 行 (見出しと中身) の HTML
    const L = PhotoAlbum.layout();
    const here = PhotoAlbum.scope('here');
    let h = '<h2>工事写真台帳</h2><button type="button" class="pop-close" id="pr-x" aria-label="印刷を閉じる" title="閉じる (Esc)">&times;</button>';
    const n = L.items.length;
    h += '<p class="pr-preflight" id="pr-album-sum" role="status">' + esc(PhotoAlbum.sumText(L)) + '</p>';   // 【変更 0.3472】要約は sumText (選ぶたびに合わせる)
    const allN = PhotoAlbum.all().length;
    const ranges = [['here', here.kind === 'all' ? '全部の写真' : here.kind === 'one' ? here.label : '選んでいる所: ' + here.label + ' (' + here.items.length + ' 枚)'], ['all', '全部の写真 (' + allN + ' 枚)'],
      ['pick', PhotoAlbum.pickLabel()]];   // 【追加 0.3472】
    h += row('範囲', opt('albumRange', p.albumRange, here.kind === 'all' ? ranges.slice(1) : ranges));
    if (allN) h += PhotoAlbum.pickHtml(p.albumRange === 'pick');   // 【追加 0.3472】
    h += row('並び', opt('albumSort', p.albumSort, [['class', '分類の順 (PHOTO.XML の順)'], ['date', '撮影年月日の順'], ['name', 'ファイル名の順']]));
    // 【変更 0.3443】用紙 (A4 縦・横、A3 縦・横) と、用紙ごとの様式 (4・6・12 枚と見開き)
    h += row('用紙', opt('albumPaper', L.paper, Object.entries(ALBUM_PAPERS).map(([k, v]) => [k, v.label])));
    h += row('様式', opt('albumPer', String(L.form.per), albumForms(L.paper).map((f: AlbumForm) => [String(f.per), f.label])));
    h += row('分類', p.albumSort === 'class' ? opt('albumCls', p.albumCls, [['head', '変わる所に見出し'], ['break', '分類ごとに改ページ'], ['none', '見出しなし']]) : '<span class="set-note">分類の順で並べたときだけ見出しを入れます</span>');
    h += row('説明', opt('albumDetail', p.albumDetail ? '1' : '0', [['0', '標準 (工種・題・撮影箇所・撮影年月日など)'], ['1', '詳しく (写真区分・参考図・ファイル名も)']]));
    h += row('表紙', chk('albumCover', p.albumCover, '表紙を付ける'));
    // 【追加 0.3443】巻末の参考図 (写真に参考図があるときだけ)
    const allRefs = L.refs || PhotoAlbum.refsOf(L.items);
    if (allRefs.refs.length) h += row('参考図', chk('albumRefs', p.albumRefs, '巻末にまとめる (' + allRefs.refs.length + ' 枚。R-01 などの番号・関連写真の No.・対応表)'));
    h += row('画質', opt('albumHi', p.albumHi ? '1' : '0', [['0', '標準 (200 dpi)'], ['1', '高画質 (300 dpi。準備と印刷が重くなります)']]));
    if (n > ALBUM_PART_PHOTOS) {
      let ph = chk('albumSplit', p.albumSplit, ALBUM_PART_PHOTOS + ' 枚くらいずつ部に分けて印刷する (おすすめ)');
      if (p.albumSplit && L.parts.length > 1) {
        if (PhotoAlbum.part >= L.parts.length) PhotoAlbum.part = 0;
        ph += '<select id="pr-album-part">' + L.parts.map((q, k) => '<option value="' + k + '"' + (k === PhotoAlbum.part ? ' selected' : '') + '>第 ' + (k + 1) + ' 部 / 全 ' + L.parts.length +
          ' 部 (No.' + (q.s + 1) + '〜' + q.e + '、' + q.first + '〜' + (q.first + q.pages.length - 1) + ' ページ)</option>').join('') + '</select>';
      } else if (!p.albumSplit) ph += '<span class="set-note">分けずに印刷すると、印刷の間に多くのメモリーを使います。</span>';
      h += row('部', ph);
    }
    const cv = PhotoAlbum.coverValues();
    if (p.albumCover) {
      const inp = (k: keyof AlbumCover, label: string) => '<label class="pr-album-cv">' + label + ' <input type="text" data-cover="' + k + '" value="' + esc(cv[k]) + '"></label>';   // 表紙の項目の入力欄の HTML
      h += '<details class="pr-album-cover"><summary>表紙の値を直す (印刷だけ。XML は変えません)</summary>' +
        inp('no', '工事番号') + inp('name', '工事名') + inp('place', '工事箇所') + inp('period', '工期') + inp('orderer', '発注者') + inp('contractor', '施工者') + '</details>';
    }
    // 【追加 0.3443】写真ごとの説明の手直し (印刷だけ)
    if (n) {
      const ed = PhotoAlbum.editMap();
      if (!L.items.some(t => t.idx === PhotoAlbum.editSel)) PhotoAlbum.editSel = L.items[0].idx;
      const selK = L.items.findIndex(t => t.idx === PhotoAlbum.editSel);
      const cur = L.items[selK];
      const text = ed.has(cur.idx) ? ed.get(cur.idx)! : albumEditText(PhotoAlbum.linesOf(cur, selK + 1, p.albumDetail, L.refs).lines);
      const label = (t: AlbumItem, k: number) => 'No.' + (k + 1) + ' ' + String(t.fd.title && t.fd.title !== t.fd.name ? t.fd.title : t.fd.name).slice(0, 40) + (ed.has(t.idx) ? ' (直した)' : '');   // 写真の選択肢の文字 (番号・表題・直した印)
      h += '<details class="pr-album-edit"' + (PhotoAlbum.editOpen ? ' open' : '') + '><summary>写真の説明を直す (印刷だけ。XML は変えません)' + (ed.size ? ' — 直した写真 ' + ed.size + ' 枚' : '') + '</summary>' +
        '<label class="pr-album-cv">写真 <select id="pr-album-edit-no">' + L.items.map((t, k) => '<option value="' + t.idx + '"' + (t.idx === cur.idx ? ' selected' : '') + '>' + esc(label(t, k)) + '</option>').join('') + '</select></label>' +
        '<textarea id="pr-album-edit-text" class="pr-album-edit-text" rows="7" spellcheck="false" aria-label="説明 (1 行に 項目: 値)">' + esc(text) + '</textarea>' +
        '<div class="pr-album-edit-btns"><button type="button" class="pr-btn" id="pr-album-edit-reset">元に戻す</button><span class="set-note">1 行に「項目: 値」。消した行は印刷しません。No. はいつも付けます。</span></div></details>';
    }
    const notes = [
      '撮影年月日・工期は「2026(R8).12.4」のように西暦と和暦を並べて書きます。',
      'レイヤー化写真 (SVG) は、写真・黒板・注釈を全部重ねて印刷します。画面で R キーで回した向きは使いません。',
      '印刷画面の「その他の設定」で「ヘッダーとフッター」を外し、余白は「なし」か「既定」のままにしてください。「PDF に保存」も選べます。'
    ];
    const other = PhotoAlbum.otherImages();
    if (other) notes.unshift('PHOTO の下の JPEG・SVG 以外の画像 ' + other + ' 件は台帳に入れません。');
    h += '<div class="set-note pr-notes">' + notes.map(t => '<p>' + esc(t) + '</p>').join('') + '</div>';
    if (PhotoAlbum.checks.length) h += '<div class="pr-album-checks" role="status"><b>要確認 ' + PhotoAlbum.checks.length + ' 件</b> (印刷はしています)<ul>' +
      PhotoAlbum.checks.slice(0, 50).map(t => '<li>' + esc(t) + '</li>').join('') + (PhotoAlbum.checks.length > 50 ? '<li>ほか ' + (PhotoAlbum.checks.length - 50) + ' 件</li>' : '') + '</ul></div>';
    h += '<p class="pr-album-busy" id="pr-album-busy" hidden></p>';
    h += '<div class="pr-actions"><button type="button" class="pr-btn" id="pr-album-back">戻る</button>' +
      (n || p.albumRange === 'pick' ? '<button type="button" class="pr-btn pr-go" id="pr-go"' + (n ? '' : ' disabled') + '>印刷…</button>' : '') +   // 【変更 0.3472】選ぶ途中で 0 枚から増えても押せるように
      '<button type="button" class="pr-btn" id="pr-close">閉じる</button></div>';
    return h;
  },
  /* 【追加 0.3472】パネルの頭の要約 */
  sumText(L: { sc: AlbumScope; items: AlbumItem[]; per: number; total: number; paper: string; refPages: number }): string {
    const p = PrintUi.prefs, n = L.items.length;
    if (!n) return L.sc.kind === 'pick' ? '台帳に載せる写真をまだ選んでいません。下の「台帳に載せる写真を選ぶ」で選んでください。' : '台帳に載せる写真 (PHOTO の下の JPEG・SVG) がありません。';
    const photoPages = L.total - (p.albumCover ? 1 : 0) - L.refPages;
    const parts = [p.albumCover ? '表紙 1' : '', '写真 ' + photoPages, L.refPages ? '巻末の参考図 ' + L.refPages : ''].filter(Boolean);
    return '対象: ' + L.sc.label + ' / 写真 ' + n + ' 枚 / ' + ALBUM_PAPERS[L.paper as keyof typeof ALBUM_PAPERS].label + '・' + L.per + ' 枚ずつ / ' + (parts.length > 1 ? parts.join('+') + ' = 計 ' : '計 ') + L.total + ' ページ';
  },
  pickLabel(): string {   // 「選んだ写真だけ」の字 (枚数つき)
    const ps = PhotoAlbum.pickSet();
    return '選んだ写真だけ (' + PhotoAlbum.all().filter(t => ps.has(t.path)).length + ' 枚)';
  },
  /* 【追加 0.3472】写真を 1 枚ずつ選ぶ欄 (分類ごとにまとめ、分類の印で全部を付け外し)。分類の順で、No. は PHOTO.XML の順 */
  pickHtml(open: boolean): string {
    const all = PhotoAlbum.all(), ps = PhotoAlbum.pickSet();
    const groups = albumGroups(all);
    let no = 0;
    let h = '<details class="pr-album-pick" id="pr-album-pick"' + (open ? ' open' : '') + '><summary>台帳に載せる写真を選ぶ</summary>' +
      '<div class="pr-album-pick-bar"><button type="button" class="pr-btn" data-pick-all="1">全部選ぶ</button><button type="button" class="pr-btn" data-pick-all="0">全部外す</button>' +
      '<span class="set-note">選んだ写真は、範囲「選んだ写真だけ」で台帳にします。選びはこのブラウザーに残ります。</span></div><div class="pr-album-pick-list">';
    groups.forEach((g, gi) => {
      const on = g.items.filter(t => ps.has(t.path)).length;
      h += '<div class="pr-album-pick-group"><label class="pr-album-pick-head"><input type="checkbox" data-pick-group="' + gi + '"' + (on && on === g.items.length ? ' checked' : '') + '>' +
        esc(g.key || '(分類なし)') + ' <span class="set-note">(' + g.items.length + ' 枚)</span></label>';
      for (const t of g.items) {
        no++;
        const title = t.fd.title && t.fd.title !== t.fd.name ? String(t.fd.title) : '';
        h += '<label class="pr-album-pick-item" title="' + esc(t.path) + '"><input type="checkbox" data-pick="' + esc(t.path) + '"' + (ps.has(t.path) ? ' checked' : '') + '>' +
          '<span class="pr-album-pick-no">' + no + '</span> ' + esc(title || t.fd.name) + (title ? ' <span class="set-note">' + esc(t.fd.name) + '</span>' : '') + (t.date ? ' <span class="set-note">' + esc(albumDate(t.date)) + '</span>' : '') + '</label>';
      }
      h += '</div>';
    });
    return h + '</div></details>';
  },
  /* 【追加 0.3472】選びを変えた: 残して、要約・範囲の数・分類の印・印刷のボタンだけ合わせる (欄のスクロールを保つため、パネルは作り直さない) */
  pickChanged(pop: HTMLElement) {
    PhotoAlbum.savePicks();
    PhotoAlbum.stop();
    PhotoAlbum.checks = [];
    PhotoAlbum.part = 0;
    const p = PrintUi.prefs;
    const o = pop.querySelector('select[data-album="albumRange"] option[value="pick"]');
    if (o) o.textContent = PhotoAlbum.pickLabel();
    const ps = PhotoAlbum.picks;
    pop.querySelectorAll<HTMLInputElement>('input[data-pick]').forEach(x => { x.checked = ps.has(x.dataset.pick || ''); });
    PhotoAlbum.syncGroups(pop);
    if (p.albumRange !== 'pick') return;
    // 選んだ写真が範囲そのものなので、枚数・部の数が変わる。部の欄が要る (ALBUM_PART_PHOTOS 枚を超える)・要る・要らないが変わる・
    // 要確認の欄があるときは、パネルごと作り直す
    const L = PhotoAlbum.layout();
    if (L.items.length > ALBUM_PART_PHOTOS || pop.querySelector('[data-album="albumSplit"]') || pop.querySelector('.pr-album-checks')) {
      const list = pop.querySelector('.pr-album-pick-list'), top = list ? list.scrollTop : 0;
      const had = document.activeElement as HTMLElement | null, key = had?.dataset?.pick, grp = had?.dataset?.pickGroup;
      PrintUi.open();
      const nl = pop.querySelector('.pr-album-pick-list');
      if (nl) nl.scrollTop = top;
      const again = key !== undefined ? Array.from(pop.querySelectorAll<HTMLElement>('input[data-pick]')).find(x => x.dataset.pick === key)
        : grp !== undefined ? pop.querySelector<HTMLElement>('input[data-pick-group="' + grp + '"]') : null;
      if (again) again.focus();
      return;
    }
    const sum = pop.querySelector('#pr-album-sum');
    if (sum) sum.textContent = PhotoAlbum.sumText(L);
    const go = pop.querySelector('#pr-go') as HTMLButtonElement | null;
    if (go) go.disabled = !L.items.length;
  },
  syncGroups(pop: HTMLElement) {   // 分類ごとの印を、選んだ写真に合わせる
    const groups = albumGroups(PhotoAlbum.all()), ps = PhotoAlbum.picks;
    pop.querySelectorAll<HTMLInputElement>('input[data-pick-group]').forEach(x => {
      const g = groups[+(x.dataset.pickGroup || 0)];
      const on = g ? g.items.filter(t => ps.has(t.path)).length : 0;
      x.checked = !!g && on === g.items.length;
      x.indeterminate = on > 0 && !!g && on < g.items.length;
    });
  },
  // 写真台帳に入れる分類の選び欄をつなぐ
  bindPick(pop: HTMLElement) {
    const box = pop.querySelector('#pr-album-pick');
    if (!box) return;
    PhotoAlbum.syncGroups(pop);
    box.addEventListener('change', e => {
      const x = e.target as HTMLInputElement;
      const ps = PhotoAlbum.pickSet();
      if (x.dataset.pick !== undefined) { if (x.checked) ps.add(x.dataset.pick); else ps.delete(x.dataset.pick); }
      else if (x.dataset.pickGroup !== undefined) {
        const g = albumGroups(PhotoAlbum.all())[+x.dataset.pickGroup];
        if (g) for (const t of g.items) { if (x.checked) ps.add(t.path); else ps.delete(t.path); }
      } else return;
      PhotoAlbum.pickChanged(pop);
    });
    box.querySelectorAll<HTMLButtonElement>('[data-pick-all]').forEach(b => b.addEventListener('click', () => {
      const ps = PhotoAlbum.pickSet();
      if (b.dataset.pickAll === '1') for (const t of PhotoAlbum.all()) ps.add(t.path); else ps.clear();
      PhotoAlbum.pickChanged(pop);
    }));
  },
  // 写真台帳の設定の欄をつなぐ (変えたら覚えて見本を作り直す)
  bindPanel(pop: HTMLElement) {
    PhotoAlbum.bindPick(pop);   // 【追加 0.3472】
    pop.querySelectorAll('[data-album]').forEach((x: Element) => x.addEventListener('change', () => {
      const e = x as HTMLInputElement, k = e.dataset.album || '';
      const p = PrintUi.prefs;   // 【変更 0.1564】as any を外した
      if (e.type === 'checkbox') p[k] = e.checked;
      else if (k === 'albumDetail' || k === 'albumHi') p[k] = e.value === '1';
      else p[k] = e.value;
      PrintUi.save();
      PhotoAlbum.stop();   // 準備の途中で設定を変えたら、その準備をやめる (「印刷…」が押せないまま残らないように)
      PhotoAlbum.checks = [];
      PhotoAlbum.part = 0;
      PrintUi.open();
      const again = pop.querySelector('[data-album="' + k + '"]') as HTMLElement | null;
      if (again) again.focus();
    }));
    pop.querySelectorAll('[data-cover]').forEach((x: Element) => x.addEventListener('input', () => {
      const e = x as HTMLInputElement;
      PhotoAlbum.cover[(e.dataset.cover || 'no') as keyof AlbumCover] = e.value;
    }));
    // 【追加 0.3443】説明の手直し
    const det = pop.querySelector('.pr-album-edit') as HTMLDetailsElement | null;
    if (det) det.addEventListener('toggle', () => { PhotoAlbum.editOpen = det.open; });
    const edNo = pop.querySelector('#pr-album-edit-no') as HTMLSelectElement | null;
    const edText = pop.querySelector('#pr-album-edit-text') as HTMLTextAreaElement | null;
    const defaultText = (idx: number) => {   // 直す前の、その写真の説明の文
      const L = PhotoAlbum.layout();
      const k = L.items.findIndex(t => t.idx === idx);
      return k < 0 ? '' : albumEditText(PhotoAlbum.linesOf(L.items[k], k + 1, PrintUi.prefs.albumDetail, L.refs).lines);
    };
    if (edNo && edText) {
      edNo.addEventListener('change', () => {
        PhotoAlbum.editSel = +edNo.value;
        const ed = PhotoAlbum.editMap();
        edText.value = ed.has(PhotoAlbum.editSel) ? ed.get(PhotoAlbum.editSel)! : defaultText(PhotoAlbum.editSel);
      });
      edText.addEventListener('input', () => { PhotoAlbum.editMap().set(PhotoAlbum.editSel, edText.value); });
      const rs = pop.querySelector('#pr-album-edit-reset');
      if (rs) rs.addEventListener('click', () => { PhotoAlbum.editMap().delete(PhotoAlbum.editSel); edText.value = defaultText(PhotoAlbum.editSel); });
    }
    const part = pop.querySelector('#pr-album-part') as HTMLSelectElement | null;
    if (part) part.addEventListener('change', () => { PhotoAlbum.part = +part.value || 0; });
    const back = pop.querySelector('#pr-album-back');
    if (back) back.addEventListener('click', () => { PhotoAlbum.stop(); PhotoAlbum.active = false; PrintUi.open(); });
  },
  otherImages() {   // 写真のフォルダーの、JPEG でない画像の数
    let n = 0;
    for (const fd of AppState.files) {
      if (!fd || fd.type === 'folder' || !fd.file) continue;
      const path = String(fd.file.customPath || fd.name);
      if (AuthList.PHOTO_RE.test(path) && !AuthList.REF_RE.test(path) && /\.(png|tiff?|jbi?g|bie|jb2|jbig2|bmp|gif|heic|heif|webp|jxl|jp2)$/i.test(fd.name)) n++;
    }
    return n;
  },
  busyText(t: string) {   // 作っている途中の知らせを出す・消す
    const b = PrintUi.pop && PrintUi.pop.querySelector('#pr-album-busy') as HTMLElement | null;
    if (!b) return;
    b.hidden = !t;
    b.textContent = '';
    if (!t) return;
    b.appendChild(document.createTextNode(t + ' '));
    const stop = htmlEl('button', 'pr-btn', '中止');
    (stop as HTMLButtonElement).type = 'button';
    stop.addEventListener('click', () => { PhotoAlbum.stop(); showToast('写真台帳の準備を中止しました', 'warning'); });
    b.appendChild(stop);
  },
  /* 準備をやめる (古い準備の結果は捨てる) */
  stop() {
    PhotoAlbum.seq++;
    if (PhotoAlbum.running) {
      PhotoAlbum.running = false;
      PrintUi.busy = false;
      PrintUi.cleanup();
      PhotoAlbum.busyText('');
      const go = PrintUi.pop && PrintUi.pop.querySelector('#pr-go') as HTMLButtonElement | null;
      if (go) { go.disabled = false; go.textContent = '印刷…'; }
    }
  },
  /* 成果品を開き直したとき */
  reset() { PhotoAlbum.stop(); PhotoAlbum.active = false; PhotoAlbum.checks = []; PhotoAlbum.part = 0; PhotoAlbum.coverFiles = null; PhotoAlbum.editFiles = null; PhotoAlbum.edits = new Map(); PhotoAlbum.editSel = -1; PhotoAlbum.editOpen = false; PhotoAlbum.picksFiles = null; PhotoAlbum.picks = new Set(); },

  // ---- 写真を縮める ----
  async exifDate(file: File): Promise<string> {
    try {
      const ex = Exif.fromJpeg(await file.slice(0, EXIF_HEAD_BYTES).arrayBuffer());
      const v = ex && (ex['撮影日時'] || ex['デジタル化日時']);
      return v ? String(v) : '';
    } catch (e) { devLog('PhotoAlbum.exifDate', e); return ''; }
  },
  /* SVG を、外の画像を埋め込んだ Blob にする (閲覧と同じく <img> で描くので、スクリプトは動かない) */
  async svgBlob(fd: FileRec, file: File): Promise<Blob> {
    const z = Svgz.isName(fd.name) || await Svgz.sniffGzip(file);
    const src: Blob = z ? await Svgz.toSvg(file) : file;
    const text = await src.text();
    if (!/<image\b/i.test(text)) return new Blob([text], { type: 'image/svg+xml' });
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (!doc.documentElement || xmlParserError(doc)) return new Blob([text], { type: 'image/svg+xml' });
    try { await SvgLayers.inlineExternal(doc, fd, () => false); } catch (e) { devLog('PhotoAlbum.svgBlob', e); }
    return new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
  },
  /* 1 枚を枠に収まる JPEG にする。返すのは Object URL (作れなければ null) */
  async shrink(fd: FileRec, fw: number, fh: number, dpi: number, my: number): Promise<string | null> {
    const file = fd.file as File | undefined;
    if (!file || file.size > ALBUM_PHOTO_BYTES) return null;
    let bmp: ImageBitmap | null = null, url: string | null = null, img: HTMLImageElement | null = null;
    const cv = document.createElement('canvas');
    try {
      let iw = 0, ih = 0;
      let draw: CanvasImageSource;
      if (/\.svgz?$/i.test(fd.name) || MetaImg.isName(fd.name)) {   // 【変更 0.12401】EMF・WMF も
        url = URL.createObjectURL(MetaImg.isName(fd.name) ? await MetaImg.toSvg(file, false) : await PhotoAlbum.svgBlob(fd, file));
        img = new Image();
        img.src = url;
        await img.decode();
        iw = img.naturalWidth || 1600; ih = img.naturalHeight || 1200;
        draw = img;
      } else {
        bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        iw = bmp.width; ih = bmp.height;
        draw = bmp;
      }
      if (my !== PhotoAlbum.seq) return null;
      const px = albumPixels(iw, ih, fw, fh, dpi);
      cv.width = px.w; cv.height = px.h;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, px.w, px.h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(draw, 0, 0, px.w, px.h);
      const blob = await new Promise<Blob | null>(res => cv.toBlob(res, 'image/jpeg', 0.85));
      return blob ? URL.createObjectURL(blob) : null;
    } catch (e) {
      devLog('PhotoAlbum.shrink', e);
      return null;
    } finally {
      if (bmp) bmp.close();
      if (url) URL.revokeObjectURL(url);
      if (img) img.removeAttribute('src');
      cv.width = 0; cv.height = 0;
    }
  },

  // ---- 紙面 ----
  page(no: number, total: number, runLeft: string, runRight: string, cls: string, paper = 'A4-port') {
    const pg = htmlEl('div', 'pa-page ' + cls);
    // 【追加 0.3443】用紙の大きさ (A4 縦は CSS のまま)
    if (paper !== 'A4-port') { const B = albumPaper(paper); pg.style.width = B.W + 'mm'; pg.style.height = B.pageH + 'mm'; }
    if (runLeft || runRight) {
      const run = htmlEl('div', 'pa-run');
      run.appendChild(htmlEl('span', 'pa-run-l', runLeft));
      run.appendChild(htmlEl('span', 'pa-run-r', runRight));
      pg.appendChild(run);
    }
    pg.appendChild(htmlEl('div', 'pa-foot', no + ' / ' + total));
    return pg;
  },
  coverPage(pg: HTMLElement, cv: AlbumCover, count: string) {   // 表紙のページを作る
    const box = htmlEl('div', 'pa-cover');
    box.appendChild(htmlEl('h1', '', '工事写真台帳'));
    const tb = htmlEl('table', 'pa-cover-tbl');
    // 表紙の表に 1 行足す (値が空なら足さない)
    const add = (k: string, v: string) => { if (!v) return; const tr = htmlEl('tr'); tr.appendChild(htmlEl('th', '', k)); tr.appendChild(htmlEl('td', '', v)); tb.appendChild(tr); };
    add('工事番号', cv.no); add('工事名', cv.name); add('工事箇所', cv.place); add('工期', cv.period);
    add('発注者', cv.orderer); add('施工者', cv.contractor); add('写真枚数', count);
    box.appendChild(tb);
    pg.appendChild(box);
    const d = new Date();
    pg.appendChild(htmlEl('div', 'pa-stamp', 'Qolédé ' + APP_VERSION + ' で出力　' + albumDate(d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate())));
  },
  /* 【追加 0.3443】巻末の対応表 (参考図の番号・題・ファイル・関連写真の No.) */
  refTablePage(pg: HTMLElement, refs: AlbumRefs, range: [number, number]) {
    const box = htmlEl('div', 'pa-ref');
    box.appendChild(htmlEl('h2', 'pa-ref-h', '参考図と関連写真の対応' + (range[0] > 0 ? ' (続き)' : '')));
    const tb = htmlEl('table', 'pa-ref-tbl');
    const tr0 = htmlEl('tr');
    for (const t of ['番号', '参考図', 'ファイル', '関連写真 No.']) tr0.appendChild(htmlEl('th', '', t));
    tb.appendChild(tr0);
    for (let k = range[0]; k < range[1]; k++) {
      const r = refs.refs[k];
      const fi = refs.idx.get(r.id) ?? -1;
      const tr = htmlEl('tr');
      tr.appendChild(htmlEl('td', '', r.label));
      tr.appendChild(htmlEl('td', '', r.title || ''));
      tr.appendChild(htmlEl('td', '', PhotoAlbum.refPath(r, fi)));
      const nos = albumNoRanges(r.photos);
      tr.appendChild(htmlEl('td', '', nos.length > 60 ? nos.slice(0, 60) + '… (参考図のページ)' : nos));
      tb.appendChild(tr);
    }
    box.appendChild(tb);
    pg.appendChild(box);
  },
  refPath(r: AlbumRef, fi: number) {   // 参考図の道筋 (成果品に無ければその旨)
    const fd = fi >= 0 ? AppState.files[fi] : null;
    return fd ? String((fd.file && fd.file.customPath) || fd.name).replace(/^[^/]*\//, '') : r.name + ' (成果品にありません)';
  },
  /* 【追加 0.3443】巻末の参考図 1 枚 (番号と題、関連写真の No.、ファイル、図) */
  refPage(pg: HTMLElement, r: AlbumRef, fi: number, url: string | null, paper: string) {
    const B = albumPaper(paper);
    const box = htmlEl('div', 'pa-ref');
    box.appendChild(htmlEl('h2', 'pa-ref-h', '参考図 ' + r.label + (r.title ? '　' + r.title : '')));
    const nos = albumNoRanges(r.photos);
    box.appendChild(htmlEl('p', 'pa-ref-no', '関連写真 No. ' + (nos.length > 300 ? nos.slice(0, 300) + '… (対応表を見てください)' : nos)));
    box.appendChild(htmlEl('p', 'pa-ref-file', 'ファイル: ' + PhotoAlbum.refPath(r, fi)));
    const frame = htmlEl('div', 'pa-frame pa-ref-frame');
    frame.style.width = B.BODY_W + 'mm'; frame.style.height = (B.BODY_H - 24) + 'mm';
    if (url) { const im = htmlEl('img') as HTMLImageElement; im.src = url; im.alt = ''; frame.appendChild(im); }
    else {
      const fd = fi >= 0 ? AppState.files[fi] : null;
      frame.appendChild(htmlEl('div', 'pa-noimg', !fd ? '参考図のファイルが成果品にありません' : /\.(jpe?g|png|gif|bmp|webp|svgz?|tiff?|jbi?g|bie|jb2|jbig2|[ew]m[fz])$/i.test(fd.name) ? '参考図を表示できません' : 'この形式の参考図は台帳に描きません。ファイルを開いて見てください'));
      PhotoAlbum.checks.push('参考図 ' + r.label + ' ' + (fd ? fd.name : r.name) + ': 図を載せていません');
    }
    box.appendChild(frame);
    pg.appendChild(box);
  },
  /* 説明欄を枠に収める: 100% → 92% → 85% と縮め、なお溢れたら末尾を「…(続き)」にして true を返す */
  fit(desc: HTMLElement, lines: AlbumLine[], base: number): boolean {
    const fill = (limit: number) => {   // 説明の行を limit 文字まで入れる
      desc.textContent = '';
      let left = limit;
      for (const ln of lines) {
        if (left <= 0) break;
        const v = ln.v.length > left ? ln.v.slice(0, left) + '…(続き)' : ln.v;
        left -= ln.v.length;
        const row = htmlEl('div', 'pa-dl');
        row.appendChild(htmlEl('span', 'pa-dk', ln.k));
        row.appendChild(htmlEl('span', 'pa-dv', v));
        desc.appendChild(row);
      }
    };
    const over = () => desc.scrollHeight > desc.clientHeight + 1;   // 説明が枠からあふれているか
    const total = lines.reduce((t, l) => t + l.v.length, 0);
    fill(total);
    for (const k of [1, 0.92, 0.85]) {
      desc.style.fontSize = (base * k) + 'pt';
      if (!over()) return false;
    }
    let lo = 0, hi = total;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      fill(mid);
      if (over()) hi = mid - 1; else lo = mid;
    }
    fill(lo);
    return true;
  },

  // ---- 印刷 ----
  async run() {
    if (PhotoAlbum.running || PrintUi.busy) return;
    const my = ++PhotoAlbum.seq;
    const L = PhotoAlbum.layout();
    if (!L.items.length) { showToast('台帳に載せる写真がありません', 'warning'); return; }
    const part = L.parts[Math.min(PhotoAlbum.part, L.parts.length - 1)];
    const p = PrintUi.prefs;
    const dpi = p.albumHi ? 300 : Math.min(200, PrintUi.dpi());
    PhotoAlbum.running = true;
    PrintUi.busy = true;
    PhotoAlbum.checks = [];
    const go = PrintUi.pop.querySelector('#pr-go') as HTMLButtonElement | null;
    if (go) { go.disabled = true; go.textContent = '準備しています…'; }
    const urls: string[] = [];
    PrintUi.cleanup();
    PrintUi.undo.push(() => { for (const u of urls.splice(0)) URL.revokeObjectURL(u); });
    // この台帳づくりが、後から始めた台帳づくり (seq が進む) に追い越されたか
    const stale = () => my !== PhotoAlbum.seq;
    try {
      // 写真を縮める (同時に ALBUM_PREP_PARALLEL 件)。枠は見出しで小さくなることがあるので、見出しの無いときの大きさで縮める
      // 【変更 0.3443】用紙と様式の枠 (下に説明を置く様式はこまの枠)
      const fr = L.form.desc === 'right' ? albumFrameRight(L.form, L.paper, 0) : albumFrameBelow(L.form, L.paper, false);
      const idxs: number[] = [];
      for (let k = part.s; k < part.e; k++) idxs.push(k);
      const out = new Map<number, string | null>();
      const exif = new Map<number, string>();
      let next = 0, done = 0;
      PhotoAlbum.busyText('写真を準備しています 0 / ' + idxs.length);
      const worker = async () => {   // 写真を用意する担当 1 つ。残りを順に取る
        while (!stale()) {
          const j = next++;
          if (j >= idxs.length) return;
          const k = idxs[j], it = L.items[k];
          const u = await PhotoAlbum.shrink(it.fd, fr.w, fr.h, dpi, my);
          // 【修正 0.1321】縮める途中 (toBlob の待ち) で中止・やり直しになった 1 枚は、片付け (undo) がもう済んでいることがあるので、ここで放す
          // (0.966 の N-7 の見直し。18 回目のレビューの R4)
          if (u && stale()) { URL.revokeObjectURL(u); return; }
          if (u) urls.push(u);
          out.set(k, u);
          if (!it.date && it.fd.file && /\.jpe?g$/i.test(it.fd.name)) exif.set(k, await PhotoAlbum.exifDate(it.fd.file as File));
          done++;
          if (!stale()) PhotoAlbum.busyText('写真を準備しています ' + done + ' / ' + idxs.length);
        }
      };
      await Promise.all(Array.from({ length: ALBUM_PREP_PARALLEL }, worker));
      if (stale()) return;
      // 【追加 0.3443】巻末の参考図を縮める (最後の部だけ)。画像 (JPEG・PNG・SVG・TIFF) は絵を、ほかの形式は名前だけ
      const refUrl = new Map<number, string | null>();
      const isLast = part === L.parts[L.parts.length - 1];
      if (isLast && L.refs && L.refs.refs.length) {
        const B = albumPaper(L.paper);
        let rd = 0;
        for (const r of L.refs.refs) {
          if (stale()) return;
          const fi = L.refs.idx.get(r.id) ?? -1;
          const fd = fi >= 0 ? AppState.files[fi] : null;
          let u: string | null = null;
          if (fd && fd.file) {
            if (isTiffRouteName(fd.name)) {
              try {
                const px = albumPixels(100000, 100000, B.BODY_W, B.BODY_H - 24, dpi);
                u = await decodeTiffToBlobUrl(fd.file as File, stale, Math.max(px.w, px.h));
              } catch (e) { devLog('PhotoAlbum.refTiff', e); u = null; }
            } else if (/\.(jpe?g|png|gif|bmp|webp|svgz?|[ew]m[fz])$/i.test(fd.name)) u = await PhotoAlbum.shrink(fd, B.BODY_W, B.BODY_H - 24, dpi, my);
          }
          if (u && stale()) { URL.revokeObjectURL(u); return; }
          if (u) urls.push(u);
          refUrl.set(fi, u);
          PhotoAlbum.busyText('参考図を準備しています ' + (++rd) + ' / ' + L.refs.refs.length);
        }
      }
      PhotoAlbum.busyText('紙面を組んでいます…');
      await yieldToMain();
      if (stale()) return;
      // 紙面を組む (説明の収まりを計るため、画面の外に置いてから印刷の箱へ移す)
      const book = htmlEl('div', 'pa-book');
      const meas = htmlEl('div', 'pa-measure');
      meas.appendChild(book);
      document.body.appendChild(meas);
      PrintUi.undo.push(() => meas.remove());
      const info = (AppState as any).projectInfo || {};
      const cv = PhotoAlbum.coverValues();
      const scopeName = L.sc.kind === 'here' ? ' — ' + L.sc.label : '';
      const partText = L.parts.length > 1 ? '　第 ' + (L.parts.indexOf(part) + 1) + ' 部 / 全 ' + L.parts.length + ' 部' : '';
      const runL = '工事写真台帳' + scopeName + partText;
      const runR = [cv.name ? (info.nameLabel || '工事名称') + ': ' + cv.name : '', cv.no ? '工事番号: ' + cv.no : ''].filter(Boolean).join('　');
      const base = 10;
      const withHead = L.cls !== 'none';
      const descData = new WeakMap<Element, { lines: AlbumLine[]; no: number }>();   // 【変更 0.3443】説明欄の行 (0.3442 までは要素に _lines を付けていた)
      part.pages.forEach((pgPlan: AlbumPage, n: number) => {
        const no = part.first + n;
        if (pgPlan.cover) {
          const pg = PhotoAlbum.page(no, L.total, '', '', 'pa-cover-page', L.paper);
          PhotoAlbum.coverPage(pg, cv, L.items.length + ' 枚' + (L.sc.kind !== 'all' ? ' (' + L.sc.label + ')' : ''));
          book.appendChild(pg);
          return;
        }
        // 【追加 0.3443】巻末: 参考図と関連写真の対応表、参考図を 1 枚ずつ
        if (pgPlan.refTable && L.refs) {
          const pg = PhotoAlbum.page(no, L.total, runL, runR, 'pa-ref-page', L.paper);
          PhotoAlbum.refTablePage(pg, L.refs, pgPlan.refTable);
          book.appendChild(pg);
          return;
        }
        if (pgPlan.ref !== undefined && L.refs) {
          const pg = PhotoAlbum.page(no, L.total, runL, runR, 'pa-ref-page', L.paper);
          const r = L.refs.refs[pgPlan.ref];
          const fi = L.refs.idx.get(r.id) ?? -1;
          PhotoAlbum.refPage(pg, r, fi, refUrl.get(fi) || null, L.paper);
          book.appendChild(pg);
          return;
        }
        const pg = PhotoAlbum.page(no, L.total, runL, runR, 'pa-per' + L.per + ' pa-' + L.form.desc, L.paper);
        const fillDesc = (desc: HTMLElement, s: { i: number }, short: boolean) => {   // 写真 1 枚分の説明を枠に入れる (short なら短い形)
          const it = L.items[s.i];
          const { lines, edited } = PhotoAlbum.linesOf(it, s.i + 1, p.albumDetail, L.refs, exif.get(s.i));
          descData.set(desc, { lines: short && !edited ? albumShortLines(lines, (L.refs && L.refs.byNo.get(s.i + 1)) || []) : lines, no: s.i + 1 });
        };
        const photo = (frame: HTMLElement, s: { i: number }) => {   // 写真を枠に入れる (用意できていなければ代わりの文字)
          const it = L.items[s.i];
          const u = out.get(s.i);
          if (u) { const im = htmlEl('img') as HTMLImageElement; im.src = u; im.alt = ''; frame.appendChild(im); }
          else { frame.appendChild(htmlEl('div', 'pa-noimg', '表示できません')); PhotoAlbum.checks.push('No.' + (s.i + 1) + ' ' + it.path.split('/').pop() + ': 写真を表示できません'); }
        };
        if (L.form.desc === 'right') {
          // 写真の右に説明 (見開きは列を左右に並べる。こまは左の列の上から)
          const body = htmlEl('div', 'pa-body' + (L.form.cols > 1 ? ' pa-cols' : ''));
          let maxHeads = 0;
          for (let c = 0; c < L.form.cols; c++) maxHeads = Math.max(maxHeads, pgPlan.slots.slice(c * L.form.rows, (c + 1) * L.form.rows).filter(x => x.head).length);
          const f = albumFrameRight(L.form, L.paper, maxHeads);
          for (let c = 0; c < L.form.cols; c++) {
            const col = L.form.cols > 1 ? htmlEl('div', 'pa-col') : body;
            if (col !== body) { col.style.width = f.colW + 'mm'; body.appendChild(col); }
            for (let q = c * L.form.rows; q < (c + 1) * L.form.rows; q++) {
              const s = pgPlan.slots[q];
              if (s?.head) col.appendChild(htmlEl('div', 'pa-head', s.head));
              const row = htmlEl('div', 'pa-slot');
              const frame = htmlEl('div', 'pa-frame');
              frame.style.width = f.w + 'mm'; frame.style.height = f.h + 'mm';
              const desc = htmlEl('div', 'pa-desc');
              desc.style.width = f.desc + 'mm'; desc.style.height = f.h + 'mm';
              row.appendChild(frame); row.appendChild(desc);
              col.appendChild(row);
              if (!s) { row.classList.add('pa-empty'); continue; }
              photo(frame, s);
              fillDesc(desc, s, false);
            }
          }
          pg.appendChild(body);
        } else {
          // 【追加 0.3443】写真の下に説明 (列 × 段のこま、見出しは各こまの上の帯)
          const f = albumFrameBelow(L.form, L.paper, withHead);
          const body = htmlEl('div', 'pa-body pa-grid');
          body.style.gridTemplateColumns = 'repeat(' + L.form.cols + ', ' + f.cw + 'mm)';
          for (let q = 0; q < L.per; q++) {
            const s = pgPlan.slots[q];
            const cell = htmlEl('div', 'pa-cell');
            if (f.band) { const hb = htmlEl('div', 'pa-hb', s?.head || ''); hb.style.height = (f.band - 1) + 'mm'; cell.appendChild(hb); }
            const frame = htmlEl('div', 'pa-frame');
            frame.style.width = f.cw + 'mm'; frame.style.height = f.h + 'mm';
            const desc = htmlEl('div', 'pa-desc' + (f.short ? ' pa-short' : ''));
            desc.style.width = f.cw + 'mm'; desc.style.height = f.descH + 'mm';
            cell.appendChild(frame); cell.appendChild(desc);
            body.appendChild(cell);
            if (!s) { cell.classList.add('pa-empty'); continue; }
            photo(frame, s);
            fillDesc(desc, s, f.short);
          }
          pg.appendChild(body);
        }
        book.appendChild(pg);
      });
      // 説明を収める (字の大きさが決まった後で計る)
      book.querySelectorAll('.pa-desc').forEach((d: Element) => {
        const dd = descData.get(d);
        if (!dd) return;
        const { lines, no } = dd;
        // 【変更 0.3443】下に説明を置く様式は小さい字 (短い説明 8 pt、ほか 9 pt)
        const b = d.classList.contains('pa-short') ? 8 : L.form.desc === 'below' ? 9 : base;
        if (PhotoAlbum.fit(d as HTMLElement, lines, b)) PhotoAlbum.checks.push('No.' + no + ': 説明が枠に収まらないので、末尾を「…(続き)」で切りました');
      });
      // 絵が全部解けてから印刷画面を開く
      const imgs = Array.from(book.querySelectorAll('img')) as HTMLImageElement[];
      for (let k = 0; k < imgs.length; k++) {
        try { await imgs[k].decode(); } catch (e) { devLog('PhotoAlbum.decode', e); }
        if (stale()) return;
      }
      PrintUi.root.appendChild(book);
      meas.remove();
      { const B = albumPaper(L.paper); PrintUi.pageStyle('@page { size: ' + B.W + 'mm ' + B.H + 'mm; margin: 0; }'); }   // 【変更 0.3443】用紙
      PrintUi.markTarget(PrintUi.root);
      PhotoAlbum.running = false;
      PrintUi.busy = false;
      PhotoAlbum.busyText('');
      if (go) { go.disabled = false; go.textContent = '印刷…'; }
      PrintUi.prepared = true;
      // 要確認はパネルに出す (印刷は止めない)。次の部があれば選んでおく
      const checks = PhotoAlbum.checks.slice();
      if (L.parts.length > 1 && PhotoAlbum.part < L.parts.length - 1) PhotoAlbum.part++;
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
      if (stale()) { PrintUi.cleanup(); return; }
      try { window.print(); } finally {
        setTimeout(() => {
          PrintUi.cleanup();
          if (PhotoAlbum.active && PrintUi.pop && !PrintUi.pop.hidden) { PhotoAlbum.checks = checks; PrintUi.open(); }
        }, 0);
      }
    } catch (e) {
      console.error(e);
      showToast('写真台帳を準備できませんでした', 'error');
      PrintUi.cleanup();
    } finally {
      // 失敗で抜けたとき (中止は stop が片付けている)
      if (PhotoAlbum.running && my === PhotoAlbum.seq) {
        PhotoAlbum.running = false;
        PrintUi.busy = false;
        PhotoAlbum.busyText('');
        if (go) { go.disabled = false; go.textContent = '印刷…'; }
      }
    }
  }
};
// 印刷のパネルにつなぐ (印刷の側から台帳を import しない。回り込みを作らないため)
PrintUi.album = PhotoAlbum;
