// 【追加 0.1067】成果品の目録 (総括表) を印刷する (他の電子納品ビューアにある機能_1011 の A8、通しの実装計画の #43e)。
//   印刷パネル (ツールバーの「印刷」) の「成果品の目録…」で、今の表示にかかわらず A4 縦で印刷する。成果品を開いているときだけ出す。
//   中身: 工事 (業務) の要点 (管理ファイルの工事名称・番号・発注者・受注者・工期・場所・適用要領基準)、合計の大きさと収まる媒体、
//   簡易整合確認と検査の印の数 (済んでいれば)、フォルダごとのファイルの数・大きさ・多い形式 (一番上のフォルダとその 1 つ下まで)。
//   数え方は common/delivery/catalog。紙面は信憑性確認の一覧の印刷 (pr-auth) と同じ組み方にする。
import { catalogRows, extText } from '../../common/delivery/catalog';
import { AppState } from '../base/app-state';
import { isMissingScanFile } from '../base/file-rec';
import { PrintUi } from '../shell/print';
import { MEDIA } from './file-kinds';
import { sizeText } from '../../common/size-text';   // 【変更 0.2011】file-kinds から移した
import { InspectStore } from './inspect-store';
import { RECORD_SPEC_JA } from './record-table';
import { SpecCheck } from './spec-check-view';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { localStamp } from '../../common/date-text';   // 【追加 0.1951】日時の文字 (37 回目のレビュー RF1)

const CatalogPrint = {
  /* 目録に載せるファイル。管理ファイルはツリー (AppState.files) に出ないことがあるので、読み込みで集めた全ファイル (SpecCheck.scanned) を数える。
   *  管理ファイルにあって成果品に無いファイル (ツリーだけにある印の行) は入らない。
   *  開いたフォルダの中に成果品のフォルダがある (INDEX_C.XML が 1 段以上下にある) ときは、そのフォルダを基準にする
   *  (path の頭はいつも成果品のフォルダの名前。基準の外のファイルは「(成果品のフォルダの外)」にまとめる)。root はその道筋 */
  files(): { list: { path: string; size: number }[]; root: string } {
    const all = SpecCheck.scanned.filter(f => f && !isMissingScanFile(f)).map(f => ({ path: String(f.customPath || f.name), size: f.size || 0 }));
    const idx = all.map(f => f.path).filter(p => /(^|\/)INDEX_(?:[CD]|[A-Z]C)\.XML$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)[0];   // 【変更 0.2951】農林水産省の INDEX_MC・INDEX_EC も
    const pre = idx && idx.split('/').length > 2 ? idx.replace(/[^/]+$/, '') : '';   // 'CHECK/R/' (一番上の直下なら '' のまま)
    if (!pre) return { list: all, root: all.length ? all[0].path.split('/')[0] : '' };
    const name = pre.slice(0, -1).split('/').pop() || '';
    const list = all.map(f => ({ size: f.size, path: f.path.startsWith(pre) ? name + '/' + f.path.slice(pre.length) : name + '/(成果品のフォルダの外)/' + f.path.split('/').pop() }));
    return { list, root: pre.slice(0, -1) };
  },
  entryHtml(): string {   // 印刷の欄に出す「成果品の目録」ボタンの HTML
    if (!CatalogPrint.files().list.length) return '';
    return '<div class="pr-album-entry"><button type="button" class="pr-btn" id="pr-catalog">成果品の目録…</button>' +
      '<span class="set-note">工事の要点・フォルダごとのファイル数と大きさ・合計の大きさを A4 縦にまとめて印刷します</span></div>';
  },
  bindEntry(pop: HTMLElement) {   // 「成果品の目録」ボタンの操作を用意する
    const b = pop.querySelector('#pr-catalog');
    if (b) b.addEventListener('click', () => void PrintUi.printWith(() => CatalogPrint.prepare()));
  },
  /* 紙面を PrintUi.root に入れる */
  prepare(): boolean {
    const { list: files, root } = CatalogPrint.files();
    if (!files.length) return false;
    PrintUi.pageStyle('@page { size: 210mm 297mm; margin: 14mm 12mm 12mm; @bottom-center { content: counter(page) " / " counter(pages); font-size: 8pt; } }');
    const info = (AppState as any).projectInfo || {};
    const box = htmlEl('div', 'pr-auth pr-catalog');
    box.appendChild(htmlEl('h1', '', '電子成果品の目録'));
    const it = htmlEl('table', 'pr-auth-info');
    // 工事の情報の表に 1 行 (値が空なら足さない)
    const add = (k: string, v: string) => { if (!v) return; const tr = htmlEl('tr'); tr.appendChild(htmlEl('th', '', k)); tr.appendChild(htmlEl('td', '', v)); it.appendChild(tr); };
    add(info.nameLabel || '工事名称', info.name);
    add('工事番号', info.no);
    add('発注者', info.orderer);
    add('受注者', info.contractor);
    add(info.nameLabel === '業務名称' ? '履行期間' : '工期', info.start || info.end ? (info.start || '') + ' 〜 ' + (info.end || '') : '');
    add('場所', info.place);
    add('適用要領基準', CatalogPrint.field('適用要領基準'));
    const media = [CatalogPrint.field('メディア番号'), CatalogPrint.field('メディア総枚数')];
    if (media[0] || media[1]) add('メディア', (media[0] ? media[0] + ' 枚目' : '') + (media[1] ? ' / 全 ' + media[1] + ' 枚' : ''));
    add('電子成果品のフォルダ', root || info.folder);
    const total = files.reduce((a, f) => a + f.size, 0);
    add('合計の大きさ', sizeText(total) + ' (' + files.length.toLocaleString('ja-JP') + ' ファイル、' + total.toLocaleString('ja-JP') + ' バイト)');
    const fit = MEDIA.find(([, cap]) => total <= cap);
    add('収まる媒体', fit ? fit[0] + ' 1 枚' : '1 枚に収まりません (分けて納めるか、発注者と協議)');
    const c = SpecCheck.counts;
    if (c.ran && !c.running) add('簡易整合確認', c.error || c.warn ? '誤り ' + c.error + '・注意 ' + c.warn + ' (Qolédé の簡易整合確認。公式のチェックシステムの代わりではありません)' : '気になる所なし (Qolédé の簡易整合確認)');
    const ic = InspectStore.counts();
    if (ic.done || ic.issue || ic.note) add('検査の印', '検査済 ' + ic.done + '・指摘あり ' + ic.issue + (ic.note ? '・ひとことだけ ' + ic.note : ''));
    add('出力日時', localStamp(Date.now()));   // 【変更 0.1951】common/date-text (このファイルの写しを外した)
    add('出力ソフトウェア', 'Qolédé ' + APP_VERSION);
    box.appendChild(it);
    box.appendChild(htmlEl('h2', '', 'フォルダごとのファイル'));
    const tb = htmlEl('table', 'pr-auth-tbl pr-catalog-tbl');
    const hr = htmlEl('tr');
    for (const [h, cls] of [['フォルダ', 'c-path'], ['内容', 'c-soft'], ['ファイル数', 'c-n'], ['大きさ', 'c-n'], ['多い形式', 'c-soft']]) hr.appendChild(htmlEl('th', cls, h));
    const th = htmlEl('thead'); th.appendChild(hr); tb.appendChild(th);
    const body = htmlEl('tbody');
    for (const r of catalogRows(files)) {
      const tr = htmlEl('tr', r.depth ? 'c-sub' : 'c-top');
      const leaf = r.dir.split('/').pop() || '';
      tr.appendChild(htmlEl('td', 'c-path', r.dir ? (r.depth ? '　' + leaf : leaf) : '(フォルダの直下)'));
      tr.appendChild(htmlEl('td', 'c-soft', r.dir ? (RECORD_SPEC_JA[leaf.toUpperCase()] || '') : '管理ファイル・DTD など'));
      tr.appendChild(htmlEl('td', 'c-n', r.files.toLocaleString('ja-JP')));
      tr.appendChild(htmlEl('td', 'c-n', sizeText(r.bytes)));
      tr.appendChild(htmlEl('td', 'c-soft', extText(r.exts)));
      body.appendChild(tr);
    }
    tb.appendChild(body);
    box.appendChild(tb);
    box.appendChild(htmlEl('p', 'pr-auth-note', '大きさは 1 KB = 1,024 バイトで数えています。2 段より深いフォルダのファイルは、2 段目のフォルダに含めています。'));
    PrintUi.root.appendChild(box);
    PrintUi.markTarget(PrintUi.root);
    return true;
  },
  /* 全体情報 (成果品のいちばん上の記録) の項目の値 */
  field(tag: string): string {
    const root = AppState.files.find(f => f && f.id === 'root');
    for (const it of (root?.attrs) || []) if (it.tag === tag && String(it.value || '').trim()) return String(it.value).trim();
    return '';
  }
};
PrintUi.catalog = CatalogPrint;
