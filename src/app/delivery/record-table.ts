import { RECORD_TABLE_ROWS } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { SafeHtml, html, raw } from '../../common/text/html';   // 【追加 0.547】
import { AppState } from '../base/app-state';
import type { FileRec } from '../base/file-rec';
import { TreeMode } from './class-tree';
import { Icons } from './file-kinds';
import { refSourcesOf } from './ref-index';
import { parentFolderId } from '../shell/history-nav';
import { StatusBar } from '../shell/status-bar';
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// -------------------------------------------------------------------------------------------------
// =================================================================================================
// 【v0.98】管理項目一覧表
//
// 以前はフォルダを選ぶと XML の構造そのもの(タグの入れ子)を出していた。
// ツールを作るときには要るが、写真や図面を閲覧・検査するときに見るものではない。
// 市販ソフトの右ペインと同じく、配下のファイル 1 件を 1 行にした表に置き換える。
//
//   ・行  = 選択したノードの配下にあるファイル(孫以下も含む)
//           ギャラリーは「直下の子」だけだが、表は「配下すべて」。
//           分類を選んで、その分類の管理項目をまとめて突き合わせるための表なので。
//   ・列  = 配下のレコードに実際に現れたタグの和集合(最初に出てきた順)
//           空だけの列は出さない。要領が違っても定義を書き足さずに追従できる。
//   ・行をクリックすると、そのファイルを開く。
// =================================================================================================
const RECORD_TABLE_MAX_ROWS = RECORD_TABLE_ROWS;   // 描画コスト対策。超えたら件数を明示して打ち切る

// 【追加 0.332】型。一覧の 1 行 (f: ファイル、i: AppState.files の添字)
interface RecRow { f: FileRec; i: number; }
export function collectDescendantFiles(nodeId: string, out: RecRow[]): RecRow[] {   // フォルダ nodeId の配下すべてのファイルを out に集める
  const kids = TreeMode.childIds.get(nodeId);
  if (!kids) return out;
  for (const id of kids) {
    const i = AppState.fileIdMap.get(id);
    if (i === undefined) continue;
    const f = AppState.files[i];
    if (f.type === 'folder') collectDescendantFiles(id, out);
    else out.push({ f: f, i: i });
  }
  return out;
}

// フォルダ配下のファイルを「管理項目一覧表」として組み立てる。
//
// 電子納品の管理 XML には、図面名・工種・撮影年月日といった項目が
// ファイルごとに入っている。それを表にしてフォルダを開いたときに
// 一覧で見比べられるようにするのがこの関数。
// 行のクリックでそのファイルを開く (リスナ登録は呼び出し側)。
// 項目を持つファイルが 1 つも無ければ、その旨だけを出す。
// 【追加 0.246】表に載せる行と列 (画面の表と印刷で同じものを使う)
// 【追加 0.1045】一覧の並べ替え (見出しを押す。もう一度で逆順、3 度目で元の順)。この閲覧の間だけ。印刷も同じ順にする (#8)
//   col は列の名前 ('ファイル名' か管理項目の名前)。'' は元の順 (ツリーの順)。数を含む値は数の大きさで比べる
const RecordSort = { col: '', dir: 1 as 1 | -1 };
export function recordSortClick(col: string) {   // 列の見出しを押したときの並べ替え (昇順 → 降順 → 並べ替えなし)
  if (RecordSort.col !== col) { RecordSort.col = col; RecordSort.dir = 1; }
  else if (RecordSort.dir === 1) RecordSort.dir = -1;
  else RecordSort.col = '';
}
// フォルダの下のファイルと、管理ファイルの項目の列を集める (選んだ列で並べる)
export function recordTableData(nodeId: string) {
  const rows = collectDescendantFiles(nodeId, []);
  const withFields = rows.filter(r => r.f.fields && r.f.fields.length);
  const sc = RecordSort.col;
  if (sc) {
    const val = (r: { f: FileRec }) => sc === 'ファイル名' ? r.f.name : ((r.f.fields || []).find(([t]) => t === sc) || [])[1] || '';   // 並べ替えに使う列の値
    const cmp = new Intl.Collator('ja', { numeric: true }).compare;
    // 空の値は向きによらず後ろに
    withFields.sort((a, b) => { const x = val(a), y = val(b); return !x === !y ? cmp(x, y) * RecordSort.dir : (x ? -1 : 1); });
  }
  // 列は「最初に現れた順」。ファイル名だけは先頭に固定する。
  const cols: string[] = [];
  const colSet = new Set<string>();
  for (const r of withFields) {
    for (const [tag] of r.f.fields || []) {
      if (!colSet.has(tag)) { colSet.add(tag); cols.push(tag); }
    }
  }
  return { rows, withFields, cols };
}

// 【追加 0.246】一覧の表題 (reports/管理項目一覧の改善案_0243.md の 2-B)。
// ツリーで選んだフォルダ (分類) の名前に「一覧」を付ける。
//   ・日本語で終わる名前 → 「施工状況写真一覧」
//   ・英字・数字・記号で終わる名前 → 「PIC の一覧」(くっつけると読みにくい)
//   ・要領で決まったフォルダで日本語名が取れないもの → 決まった日本語名
//   ・いちばん上 (電子成果品のフォルダ) → 「電子成果品一覧」
//   ・もともと「一覧」で終わる名前には重ねない
export const RECORD_SPEC_JA: Record<string, string> = {
  PHOTO: '写真', PIC: '写真ファイル', DRA: '参考図', DRAWINGS: '発注図', DRAWINGF: '完成図',
  DRAWING: '図面', MEET: '打合せ簿', PLAN: '施工計画書', OTHRS: 'その他', SPEC: '特記仕様書',
  REPORT: '報告書', BORING: '地質データ', SURVEY: '測量'
};
// ツリーに出ている名前 (分類は「護岸工  (12)」の件数を外す)
function recordNodeLabel(id: string) {
  const i = AppState.fileIdMap.get(id);
  const d = (i === undefined) ? null : AppState.files[i];
  const t = (typeof StatusBar !== 'undefined' && StatusBar._label(id)) || (d && d.name) || '';
  // 要領のフォルダは「写真 <PHOTO>」のように出ているので、日本語名だけにする
  return String(t).replace(/\s+\(\d+\)$/, '').replace(/^(.*\S)\s*<[^<>]+>$/, '$1').trim();
}
export function recordListTitle(id: string) {   // 一覧表の題 (フォルダの名前に「一覧」を付ける。英字だけの名前は表にあれば日本語にする)
  if (id === 'root') return '電子成果品一覧';
  let base = recordNodeLabel(id);
  if (/^[\x21-\x7e]+$/.test(base) && RECORD_SPEC_JA[base.toUpperCase()]) base = RECORD_SPEC_JA[base.toUpperCase()];
  if (!base) return '一覧';
  if (/一覧$/.test(base)) return base;
  return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff々〆ヶ]$/.test(base) ? base + '一覧' : base + ' の一覧';
}
// 場所 (パンくずと同じ並び。いちばん上から選んだものまで)
export function recordListPlace(id: string) {
  const chain: string[] = [];
  let n: string | null = id, guard = 0;
  while (n && guard++ < 200) { chain.unshift(recordNodeLabel(n)); n = parentFolderId(n); }
  return chain.filter(Boolean).join(' › ');
}
// 件数の文 (画面と印刷で同じ)
export function recordCountText(d: ReturnType<typeof recordTableData>, shown?: number) {
  return '管理項目 ' + d.withFields.length + ' 件' +
    (shown !== undefined && d.withFields.length > shown ? '（先頭 ' + shown + ' 件を表示）' : '') +
    (d.rows.length !== d.withFields.length ? '　※XMLに項目の無いファイル ' + (d.rows.length - d.withFields.length) + ' 件は除く' : '');
}

// フォルダの下のファイルの記録を表 (HTML) にする
export function buildRecordTableHtml(nodeId: string): SafeHtml {
  const d = recordTableData(nodeId);
  const { rows, withFields, cols } = d;
  if (rows.length === 0) return html``;
  if (withFields.length === 0) {
    // 【変更 0.210】見出しと大きな注記をやめ、1 行の注記だけにした
    return html`<div class="mgmt-empty">※ このフォルダのファイルに紐づく管理 XML の項目はありません</div>`;
  }
  const shown = withFields.slice(0, RECORD_TABLE_MAX_ROWS);
  // 【変更 0.246】表題をフォルダ名からの「○○一覧」にし、場所・件数を下に、右に「印刷…」
  const body = shown.map((r, n) => {
    const map = new Map(r.f.fields);
    // 【追加 0.1040】無いファイルの行は薄く出し、名前の後ろに「ファイルなし」
    const miss = r.f.type === 'missing';
    return html`<tr data-preview-index="${r.i}" class="${miss ? 'rt-missing-row' : ''}"><td class="rt-num">${n + 1}</td><td class="rt-name">${r.f.name}${miss ? html`<span class="rt-missing" title="管理ファイルに書かれていますが、電子成果品の中にありません">ファイルなし</span>` : ''}</td>${cols.map(c => html`<td>${map.get(c) || ''}</td>`)}</tr>`;
  });
  return html`<div class="folder-dashboard-header rt-head"><div class="rt-head-row"><span class="rt-title">${recordListTitle(nodeId)}</span><button type="button" class="tb-btn rt-print" title="この一覧を印刷 (Ctrl+P)">印刷…</button></div><div class="rt-sub">${recordListPlace(nodeId)}<span class="rt-count">${recordCountText(d, shown.length)}</span></div></div><div class="record-table-wrap"><table class="record-table"><thead><tr><th class="rt-num">#</th>${['ファイル名'].concat(cols).map(c => html`<th class="rt-sort" tabindex="${(RecordSort.col ? RecordSort.col === c : c === 'ファイル名') ? 0 : -1}" data-sort="${c}" aria-sort="${RecordSort.col === c ? (RecordSort.dir > 0 ? 'ascending' : 'descending') : 'none'}" title="押すとこの列で並べ替え (もう一度で逆順、3 度目で元の順。← → で隣の列へ)">${c}${RecordSort.col === c ? (RecordSort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`)}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// 【v1.00】管理ファイル(*.xml)に載っているファイルは、キャプションを
// ファイル名ではなく表題(写真タイトル・図面名・打合せ簿名称など)にする。
// 「P0000001.JPG」より「法面整形 その3」の方が閲覧時に意味がある。
// ファイル名は残す価値があるので tooltip 側に回す。
function galleryCaption(file: FileRec | null | undefined) {
  return (file?.title) ? file.title : (file ? file.name : '');
}

// 一覧のタイルに出すツールチップの文字列を作る。
// 管理 XML に図面名などの題目があれば「題目 + 改行 + ファイル名」、
// 無ければファイル名だけ。題目とファイル名は別物なので両方見せる。
function galleryCaptionTooltip(file: FileRec | null | undefined) {
  if (!file) return '';
  if (file.title) return file.title + '\n' + file.name;
  return file.name;
}

// 右の一覧に、今のツリーの直下の子を縮小画像の並びで出す (HTML)
export function buildGalleryHtmlForFolder(folderId: string): SafeHtml {
  // 【v0.97】右ペインの一覧は「いま表示しているツリーの直下の子」だけを出す。
  //
  // 以前は id の前方一致と階層の深さから子を割り出していた。フォルダ表示では
  // それで合っていたが、分類表示ではグループノードの id が実パスではないため、
  //   ・打合せ簿 <MEET> を選ぶと、8 つの種類ではなく配下の PDF 47 件が全部出る
  //   ・完成図 <DRAWINGF> を選ぶと、4 つの図面種類ではなく dxf 8 件が全部出る
  //   ・ルートを選ぶと、フォルダとグループと書類が混ざって並ぶ
  // という具合に、ツリーの見え方と食い違っていた。
  // TreeMode がツリーから作った子リストを引くことで、両モードとも
  // 「ツリーで開いたときに出てくるもの」と必ず一致する。
  const kidIds = TreeMode.childIds.get(folderId);
  let children: { fileData: FileRec; originalIndex: number }[];
  if (kidIds) {
    children = kidIds.map((id: string) => {
      const i = AppState.fileIdMap.get(id);
      return (i === undefined) ? null : { fileData: AppState.files[i], originalIndex: i };
    }).filter(Boolean) as { fileData: FileRec; originalIndex: number }[];
  } else {
    const parentParts = folderId.split('/').length;
    children = AppState.files.map((f, i) => ({
        fileData: f,
        originalIndex: i
      }))
      .filter(item => {
        if (!item.fileData.id.startsWith(folderId + '/')) return false;
        const childParts = item.fileData.id.split('/').length;
        return childParts === parentParts + 1;
      });
  }
  if (children.length === 0) return html``;
  const icon = (kind: string) => html`<div class="gallery-icon">${raw(Icons.html(kind))}</div>`;
  // 【追加 0.981】写真区分・工種などの分類 (写真が直下に無く、下の階層にある) を開いたら、下の写真をすべて縮小画像で並べ、
  //   フォルダ・分類ごとに「工種 › 種別 › 細別」の見出しを付ける (UIUX改良案 4)。0.980 までは「道路改良工」のフォルダの絵が
  //   1 つ出るだけで、写真を見るには 3 段降りる必要があった。写真が多すぎる (PHOTO_GROUP_MAX 枚を超える) ときは今までどおり
  const grouped = photoGroupsOf(folderId, children.map(c => c.fileData));
  if (grouped) {
    const parts = grouped.map(g => html`${g.label ? html`<div class="gallery-group-head" role="heading" aria-level="3">${g.label}<span class="gallery-group-n">${g.items.every(r => r.f.type === 'image') ? g.items.length + ' 枚' : g.items.length + ' 件'}</span></div>` : ''}${g.items.map(r => galleryTile(r.f, r.i, icon))}`);
    return html`<div id="gallery-container" class="gallery-grouped">${parts}</div>`;
  }
  // 【変更 0.1048】0 件の分類 (打合せ簿の使っていない 指示・提示・通知 など) は一覧に並べない (ツリーには薄く残す。#12)
  const items = children.filter(item => !(item.fileData.type === 'folder' && item.fileData.groupMembers && item.fileData.groupMembers.length === 0))
    .map(item => galleryTile(item.fileData, item.originalIndex, icon));
  return html`<div id="gallery-container">${items}</div>`;
}

export const PHOTO_GROUP_MAX = 400;
/*
 * 【追加 0.981】分類 (フォルダ) の下の写真を、写真のすぐ上の分類ごとにまとめる。まとめないときは null。
 * まとめるのは、直下に写真が無くフォルダ (分類) があり、下の階層のファイルの半分以上が写真で、写真が 1〜PHOTO_GROUP_MAX 枚のとき。
 * 見出しは開いた分類より下の分類の名前を「 › 」でつないだもの (並びはツリーと同じ)。
 * 【変更 0.994】写真でないファイルも、置かれた分類の見出しの下に並べる (件数は写真だけなら「枚」、ほかもあれば「件」)。
 */
export function photoGroupsOf(folderId: string, kids: FileRec[]): { label: string; items: RecRow[] }[] | null {
  if (!kids.some(f => f.type === 'folder') || kids.some(f => f.type === 'image')) return null;
  const all = collectDescendantFiles(folderId, []);
  const nImg = all.filter(r => r.f.type === 'image').length;
  if (nImg === 0 || nImg > PHOTO_GROUP_MAX || nImg * 2 < all.length) return null;
  const groups: { label: string; items: RecRow[] }[] = [];
  const walk = (id: string, path: string[]) => {   // フォルダをたどって、行を表の順に集める
    const ids = TreeMode.childIds.get(id) || [];
    const imgs: RecRow[] = [];
    const subs: string[] = [];
    for (const cid of ids) {
      const i = AppState.fileIdMap.get(cid);
      if (i === undefined) continue;
      const f = AppState.files[i];
      if (f.type === 'folder') subs.push(cid);
      else imgs.push({ f, i });   // 【修正 0.994】写真でないファイル (PDF など) も並べる (0.994 のレビュー R6。0.981〜0.993 は一覧から消えた)
    }
    if (imgs.length) groups.push({ label: path.join(' › '), items: imgs });
    for (const cid of subs) walk(cid, path.concat(recordNodeLabel(cid)));
  };
  walk(folderId, []);
  return groups;
}

// 一覧の 1 枚 (縮小画像か印と名前) を作る
function galleryTile(file: FileRec, i: number, icon: (kind: string) => SafeHtml): SafeHtml {
    let content: SafeHtml;
    if (file.type === 'folder') {
      content = icon('folder');   // 【変更 0.210】
    } else if (file.type === 'image') {
      content = html`<img data-file-index="${i}" alt="" />`;   // 【変更 0.903】名前は下に出ているので、絵は読み上げない (alt=""。K13)
    } else if (file.type === 'text') {
      // 【変更 0.183】文字ファイルも縮小画像を作る (TextThumb)。空のときはアイコンに差し替える
      content = html`<canvas data-file-index="${i}"></canvas>`;
    } else if (file.type === 'office') {
      // 【追加 0.178】Excel は緑、Word は青、PowerPoint は橙の本
      const oe = fileExt(file.name);
      // 【変更 0.181】新しい形式 (拡張子が 4 文字: xlsx・docm・ppsx など) は縮小画像を作る。
      // 作れなかったときは renderOfficeThumbnail がアイコンに差し替える。
      content = (oe.length === 4 || ['xls', 'xlt', 'doc', 'dot', 'ppt', 'pps', 'pot', 'jtd', 'jtt', 'jfw', 'jvw', 'jxw', 'jsw', 'jaw', 'jtw', 'jbw', 'juw', 'jhd', 'jhdc', 'jhtc', 'jbh', 'jah', 'jsh', 'jsd', 'jst', 'jac', 'wk1', 'wks', 'wj2', 'wk3', 'wj3', 'wk4', 'wt4', 'wj4', '123', 'rtf', 'ods', 'ots', 'odt', 'ott', 'odp', 'otp', 'odg', 'otg', 'odi', 'oti', 'odc', 'otc', 'odf', 'odm', 'otm'].includes(oe))   // 【変更 0.485】ppt・pps・pot も (旧形式の読みで作れたものだけ。作れなければアイコン)。【変更 0.182】古い形式も (0.247 一太郎も、0.405 RTF も)
        ? html`<canvas data-file-index="${i}"></canvas>`
        : icon(Icons.kindOf(file.name));   // 【変更 0.210】
    } else if (file.type === 'video') {
      content = html`<canvas data-file-index="${i}"></canvas>`;   // 【追加 0.525】描けなければアイコンに差し替える
    } else if (file.type === 'ebook') {
      content = html`<canvas data-file-index="${i}"></canvas>`;   // 【追加 0.1141】EPUB の表紙。無ければアイコンに差し替える
    } else if (file.type === 'points' || file.type === 'audio' || file.type === 'archive') {
      content = html`<canvas data-file-index="${i}"></canvas>`;   // 【追加 0.2241】点群・音声・書庫 (shell/thumb-extra)。描けなければアイコンに差し替える
    } else if (file.type === 'unsupported' || file.type === 'missing') {   // 【変更 0.1040】無いファイルもアイコン
      content = icon(Icons.kindOf(file.name));   // 【変更 0.210】
    } else if (file.type === 'cad' || file.type === 'dvi' || (file.file?.name.toLowerCase().endsWith('.pdf'))) {   // 【変更 0.12371】DVI も
      content = html`<canvas data-file-index="${i}"></canvas>`;
    } else {
      content = icon(Icons.kindOf(file.name));   // 【変更 0.210】
    }
    // 【変更 0.152】参考図には「参照している写真の枚数」を出す。ツリーと
    // 揃える。写真であり参考図でもある (別の写真から参照されている) 場合は
    // 🗺️ を優先する。写真の側の印は 0.151 までと同じ。
    let badge = html``;
    if (file.hasRef) {
      badge = html`<div class="gallery-badge">🗺️</div>`;
    } else {
      const nSrc = refSourcesOf(file).length;
      if (nSrc > 0) {
        badge = html`<div class="gallery-badge" title="この図を参照している写真 ${nSrc} 枚">📷${nSrc}</div>`;
      }
    }
    const miss = file.type === 'missing';   // 【追加 0.1040】
    return html`
            <div class="gallery-item${miss ? ' is-missing' : ''}" data-preview-index="${i}" title="${galleryCaptionTooltip(file)}${miss ? '\n管理ファイルに書かれていますが、電子成果品の中にありません' : ''}">
              <div class="gallery-thumb">
                ${content}
                ${badge}
                ${miss ? html`<div class="gallery-missing-badge">ファイルなし</div>` : ''}
              </div>
              <div class="gallery-name">${galleryCaption(file)}</div>
            </div>
          `;
}
