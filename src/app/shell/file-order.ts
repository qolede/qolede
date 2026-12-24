// 【追加 0.768】左ツリーの「ファイルの順序」(左ツリーソート_実装仕様書（統合版）_20261115)。並べ方の状態・保存・選択欄・写真の EXIF の時刻。
// 並べ替えそのもの (画面を触らない部品) は shell/tree-sort.ts。ツリーの組み直しは delivery/class-tree の TreeMode.reorder。
//   ・並べ方は「フォルダで表示」「分類で表示」で共通の 1 つ。【変更 0.950】端末には保存しない。成果品を開くたびに、管理番号があれば
//     管理番号順、無ければ実ファイル名順で始める (0.949 までは localStorage の KEY に保存して次の成果品にも当てた。そのキーは開いたときに消す)
//   ・並べ替えるのは表示の木だけ。AppState.files・fileIdMap・ファイルの id・分類のまとまりの並びは変えない
import { FILE_ORDER_EXIF_HEAD_BYTES } from '../../common/limits';
import { AppState } from '../base/app-state';
import { FILE_ORDER_LABEL, dateKeyOf, dateSourceOf, exifTimeOfDay, isFileOrderMode, missingCount, modeAvailable, sortFolderFileChildren } from './tree-sort';
import type { FileOrderMode, SortMeta } from './tree-sort';
import type { TreeDataNode } from './tree-view';

const HELP_HTML =
  '<p>同じフォルダ (分類表示では同じ分類) の直下のファイルだけを並べ替えます。フォルダ・分類の並びと親子関係は変わりません。' +
  '分類表示では、分類の並びはそのまま、分類内のファイルを並べ替えます。</p>' +
  '<ul>' +
  '<li><b>読み込み順</b>: 読み込んだときの順 (分類表示では分類を作ったときの順)。</li>' +
  '<li><b>管理XMLに書かれた順</b>: 写真・打合せ簿・図面・その他資料・施工計画書の管理 XML の記載の順。1 つのフォルダに別の XML の記載が混ざるときは、XML の相対パスの順、その中は記載の順。</li>' +
  '<li><b>管理番号順</b>: シリアル番号 (図面は図面番号) を数として比べます。</li>' +
  '<li><b>表題（図面名）順</b>: ツリーに出ている名前 (表題・図面名など。無ければファイル名) を、数字を数として比べます。同じ名前は実際のファイル名の順です。</li>' +
  '<li><b>実ファイル名順</b>: 実際のファイル名 (ツリーに表題が出ていても) を、数字を数として比べます。</li>' +
  '<li><b>日付順</b>: 写真は撮影年月日 (同じ日の中は写真の撮影時刻)、打合せ簿は発行日付 (無ければ受理日付・完了日付)。' +
  '日付の種類は資料により異なり、XML の日付がないときはファイル更新日時を使います。</li>' +
  '</ul><p>値の無いファイルは最後に表示します。管理 XML が無い・対象の値が 1 件も無い並べ方は選べません (この成果品には対象データがありません)。</p>' +
  '<p>成果品を開いたときは、管理番号があれば管理番号順、無ければ実ファイル名順で表示します。</p>';

export const FileOrder = {
  KEY: 'edeliv-viewer-file-order',
  mode: 'scan' as FileOrderMode,          // いま表示に使っている並べ方
  meta: new Map<string, SortMeta>(),      // ファイルの id → 並べ替えの材料
  views: new Map<string, TreeDataNode[]>(),   // (表示モード:並べ方) → 表示の木
  treeMode: 'folder',                     // いまの表示モード (TreeMode が知らせる。説明の文に使う)
  exifState: 'none' as 'none' | 'reading' | 'done',
  gen: 0,
  /** 並べ方が変わったときにツリーを組み直す (TreeMode.reorder。delivery/class-tree が入れる) */
  onChange: null as null | (() => void),
  /** JPEG の先頭から DateTimeOriginal の文字を読む (信憑性確認と同じ読み取り専用の経路。shell/start が入れる) */
  exifReader: null as null | ((u8: Uint8Array) => string | null),
  EXIF_HEAD: FILE_ORDER_EXIF_HEAD_BYTES,   // 読むのは JPEG の先頭だけ (APP1 は 64 KB まで。上限は台帳から)

  /** 【追加 0.950】成果品を開いたときの並べ方 (作者の決定)。管理ファイルの管理番号 (写真・打合せ簿などのシリアル番号、図面番号) が
   *  1 件でもあれば管理番号順、無ければ (管理ファイルが無い成果品・普通のフォルダ) 実ファイル名順 */
  initialMode(meta: Map<string, SortMeta>): FileOrderMode {
    return modeAvailable('serial', meta.values()) ? 'serial' : 'name';
  },
  /** 成果品を読み込んだとき (delivery/folder-scan)。
   *  【変更 0.950】初期値の決まり (initialMode) で並べる。0.949 までは前に選んだ並べ方を端末に保存して次の成果品にも当て、
   *  保存が無ければ読み込み順だった。選んだ並べ方は、その成果品を開いている間だけ効く */
  setData(meta: Map<string, SortMeta>) {
    FileOrder.meta = meta;
    FileOrder.views.clear();
    FileOrder.exifState = 'none';
    FileOrder.gen++;
    FileOrder.mode = FileOrder.initialMode(meta);
    try { localStorage.removeItem(FileOrder.KEY); } catch { /* 0.949 までの保存を片付ける。できない環境でも表示には関係しない */ }
    if (FileOrder.mode === 'date-desc' || FileOrder.mode === 'date-asc') void FileOrder.ensureExif();
    FileOrder.syncUi();
  },
  /** 表示の木 (元の木は変えない。並べ方とモードごとに 1 度だけ作る) */
  view(treeMode: string, base: TreeDataNode[]): TreeDataNode[] {
    if (FileOrder.mode === 'scan') return base;
    const k = treeMode + ':' + FileOrder.mode;
    let v = FileOrder.views.get(k);
    if (!v) {
      const meta = FileOrder.meta;
      v = sortFolderFileChildren(base, FileOrder.mode, id => meta.get(id));
      FileOrder.views.set(k, v);
    }
    return v;
  },
  /** 選択欄で選んだとき */
  choose(mode: string) {
    if (!isFileOrderMode(mode)) return;
    if (!modeAvailable(mode, FileOrder.meta.values())) { FileOrder.syncUi(); return; }
    const changed = mode !== FileOrder.mode;
    FileOrder.mode = mode;
    if (changed && FileOrder.onChange) FileOrder.onChange();
    FileOrder.syncUi();
    FileOrder.announce('ファイルの順序: ' + FILE_ORDER_LABEL[mode]);
    if (mode === 'date-desc' || mode === 'date-asc') void FileOrder.ensureExif();
  },
  // 写真の同じ撮影年月日の中を EXIF の撮影時刻で並べるため、同じ日に 2 件以上ある (か、同じ日に更新日時で並ぶファイルがある) 写真の JPEG の先頭だけを読む。
  // 読み終えたら 1 度だけ組み直す。読めない写真は 0 時 0 分 0 秒として扱う (管理番号・名前・元の順で安定させる)
  async ensureExif() {
    if (FileOrder.exifState !== 'none' || !FileOrder.exifReader) return;
    const gen = FileOrder.gen;
    const byDay = new Map<number, string[]>();
    FileOrder.meta.forEach((m, id) => {
      if (m.profile !== 'photo' || m.dup || m.day == null || m.exifTime !== undefined) return;
      if (!/\.(jpe?g|jpe)$/i.test(m.name)) { m.exifTime = null; return; }
      let l = byDay.get(m.day);
      if (!l) byDay.set(m.day, l = []);
      l.push(id);
    });
    // 【修正 0.940】その日の写真が 1 件だけでも、同じ暦日に更新日時で並ぶファイル (管理 XML に日付の無いもの) があれば EXIF を読む (938-05)。
    // 0.939 までは 1 件の日は読まずに 0 時として並べたので、同じフォルダの朝のファイルより前に夜の写真が並び、別のフォルダに同じ日の
    // 写真があるかどうかで、同じフォルダの中の順が変わった。更新日時で並ぶファイルが無い日は、1 件なら読まなくても順は変わらない
    const mtimeDays = new Set<number>();
    FileOrder.meta.forEach(m => {
      if (dateSourceOf(m) !== 'mtime' || m.mtime == null) return;
      const d = new Date(m.mtime);
      mtimeDays.add(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    });
    const ids: string[] = [];
    // 【修正 0.5361】ids へ広げて足す書き方 (push と ...l) は同じ日の写真が 12 万枚を超えると RangeError (並べ替えの EXIF 読みが止まった) なので 1 つずつ
    byDay.forEach((l, day) => { if (l.length > 1 || mtimeDays.has(day)) { for (const id of l) ids.push(id); } else FileOrder.meta.get(l[0])!.exifTime = null; });
    if (!ids.length) { FileOrder.exifState = 'done'; return; }
    FileOrder.exifState = 'reading';
    FileOrder.syncUi();
    let found = 0, k = 0;
    const worker = async () => {   // 日付などを読む担当 1 つ。残りを順に取る
      while (k < ids.length && gen === FileOrder.gen) {
        const id = ids[k++];
        const m = FileOrder.meta.get(id)!;
        const i = AppState.fileIdMap.get(id);
        const f = i === undefined ? null : AppState.files[i].file;
        let t: number | null = null;
        try {
          if (f) {
            const u8 = new Uint8Array(await f.slice(0, FileOrder.EXIF_HEAD).arrayBuffer());
            t = exifTimeOfDay(FileOrder.exifReader!(u8));
          }
        } catch { t = null; }   // 読めない写真は時刻なし
        m.exifTime = t;
        if (t) found++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (gen !== FileOrder.gen) return;   // 別の成果品を読み込んだ
    FileOrder.exifState = 'done';
    if (found) {
      FileOrder.views.clear();
      if ((FileOrder.mode === 'date-desc' || FileOrder.mode === 'date-asc') && FileOrder.onChange) FileOrder.onChange();
    }
    FileOrder.syncUi();
  },
  // ---------------------------------------------------------------------------------------------
  // 選択欄 (左ツリーの「分類／フォルダ」のすぐ下、検索欄の上。shell/touch-ui の initPhase3 が置く)
  buildUi(): HTMLElement {
    const g = document.createElement('div');
    g.className = 'tb-group';
    g.id = 'tb-order-group';
    g.innerHTML =
      '<div class="tb-order-row">' +
      '<label for="tb-order">ファイルの順序</label>' +
      '<select id="tb-order" aria-describedby="tb-order-note">' +
      (Object.keys(FILE_ORDER_LABEL) as FileOrderMode[]).map(k => '<option value="' + k + '">' + FILE_ORDER_LABEL[k] + '</option>').join('') +
      '</select>' +
      '<button type="button" id="tb-order-info" class="tb-order-info" aria-expanded="false" aria-controls="tb-order-help" aria-label="ファイルの順序の説明" title="ファイルの順序の説明">?</button>' +
      '</div>' +
      '<div id="tb-order-note" class="tb-order-note"></div>' +
      '<div id="tb-order-help" class="tb-order-help" hidden>' + HELP_HTML + '</div>' +
      '<span id="tb-order-live" class="tb-order-live" aria-live="polite"></span>';
    const sel = g.querySelector('select') as HTMLSelectElement;
    sel.addEventListener('change', () => FileOrder.choose(sel.value));
    // 選択欄の中の矢印・Space・Enter は、選択欄の操作だけに使う (ファイル送りのキーへ流さない)
    sel.addEventListener('keydown', e => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Enter', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) e.stopPropagation();
    });
    const info = g.querySelector('#tb-order-info') as HTMLButtonElement;
    const help = g.querySelector('#tb-order-help') as HTMLElement;
    info.addEventListener('click', () => {
      help.hidden = !help.hidden;
      info.setAttribute('aria-expanded', String(!help.hidden));
      sel.setAttribute('aria-describedby', help.hidden ? 'tb-order-note' : 'tb-order-note tb-order-help');
    });
    queueMicrotask(() => FileOrder.syncUi());
    return g;
  },
  announce(text: string) {   // 並べ替えたことを読み上げに伝える
    const l = document.getElementById('tb-order-live');
    if (l) { l.textContent = ''; setTimeout(() => { l.textContent = text; }, 30); }
  },
  /** 選択欄・無効の選択肢・選択欄の下の短い説明を、今の状態に合わせる */
  syncUi() {
    const sel = document.getElementById('tb-order') as HTMLSelectElement | null;
    const note = document.getElementById('tb-order-note');
    if (!sel || !note) return;
    const metas = Array.from(FileOrder.meta.values());
    const loaded = metas.length > 0;
    for (const o of Array.from(sel.options)) {
      const m = o.value as FileOrderMode;
      const ok = !loaded || modeAvailable(m, metas);
      o.disabled = !ok;
      o.textContent = FILE_ORDER_LABEL[m] + (ok ? '' : '（対象データなし）');
      o.title = ok ? '' : 'この成果品には対象データがありません';
    }
    sel.value = FileOrder.mode;
    const lines: string[] = [];
    const mode = FileOrder.mode;
    if (loaded && mode !== 'scan') {
      const miss = missingCount(mode, metas);
      if (miss > 0) {
        if (mode === 'xml') lines.push('管理XMLに記載のない ' + miss + ' 件は最後に表示');
        else if (mode === 'serial') lines.push('番号のない ' + miss + ' 件は最後に表示');
        else lines.push('日付のない ' + miss + ' 件は最後に表示');
      }
      if (mode === 'date-desc' || mode === 'date-asc') {
        let mt = 0;
        for (const m of metas) if (dateSourceOf(m) === 'mtime' && dateKeyOf(m) !== null) mt++;
        if (mt > 0) lines.push(mt + ' 件はファイル更新日時で並べています');
        if (FileOrder.exifState === 'reading') lines.push('写真の撮影時刻を読み取り中…');
      }
      if (FileOrder.treeMode === 'group') lines.push('分類の並びはそのまま、分類内のファイルを並べ替えます');
    }
    note.textContent = lines.join('。');
    note.hidden = !lines.length;
  }
};
