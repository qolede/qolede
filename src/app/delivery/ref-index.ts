// 【移動 0.1008】参考図の対応づけ (逆引きの索引・鍵・成果品の根)。0.1007 までは shell/navigation.ts にあった (中身は同じ)。
// 画面を作らず、AppState の一覧から索引を作って引くだけ。ツリー・関連の帯・管理項目の表・フォルダの読み込みが使う。
import { AppState } from '../base/app-state';
import type { FileRec } from '../base/file-rec';

// =================================================================================================
// 【追加 0.148】参考図の逆引き索引
//
// 管理XMLには「この写真の参考図は ○○.jpg」という向きしか書かれていない。
// 画面で出したいのは逆向き —— 参考図を開いたときの「この図を参照している
// 写真」—— なので、全ファイルを 1 回走査して逆引きの Map を作る。
//
// ● ファイル名の正規化について
//   XML の参考図ファイル名は、フォルダ付き (PHOTO/REF/位置図.JPG) で
//   書かれていることがある。一方 AppState.fileNameMap の鍵はファイル名
//   だけ (位置図.jpg) なので、そのままでは一致せず「参考図が見つかりま
//   せん」になる。区切り (/ と \) より後ろだけを取り出し、前後の空白を
//   落として小文字に揃える。全角空白は refFiles を作る時点 (XML 解析)
//   で半角にしてあるので、ここでは触らない。
//
// ● 索引の値を添字にした理由
//   ファイルの id ではなく AppState.files の添字 (Index) にした。画面側の
//   showPreview() が添字を受け取るので、そのまま渡せる。添字は files を
//   並べ替えた後に確定し、それ以降に files へ増えるのは分類ツリー用の
//   擬似フォルダ (末尾へ push) だけなので、既存の添字はずれない。
// =================================================================================================
export function normRefName(name: string | null | undefined) {
  if (!name) return '';
  let t = String(name).trim();
  // フォルダ付きで書かれていたら、ファイル名だけにする
  const cut = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  if (cut >= 0) t = t.slice(cut + 1);
  return t.trim().toLowerCase();
}
// -------------------------------------------------------------------------------------------------
// AppState.files の並べ替えと fileIdMap / fileNameMap の構築が終わった後に
// 1 回だけ呼ぶ。走査量は (ファイル数 + 参考図の記載数) で O(n)。
// 【追加 0.279】名前 (normRefName の形) からファイルの添字を引く (コードレビュー_0277 の R1)。
// 成果品が 1 つのときは今までどおり AppState.fileNameMap。INDEX_*.XML のある成果品を 2 つ以上開いたときは、
// from (参照元の添字) と同じ成果品の中のものだけを返す (別の成果品の同じ名前の図を指さない)。無ければ -1
// 【追加 0.280】ファイルのパス (customPath) から成果品の根 (deliveryOf と同じ形) を引く。ツリーの id を作る前に使う
export function deliveryOfPath(customPath: string | null | undefined) {
  return deliveryOf(['root'].concat(String(customPath || '').split('/').filter(p => p !== '').slice(1)).join('/'));
}
export function deliveryOf(id: string | null | undefined) {   // id の属する成果品の根 (いちばん長く一致するもの、無ければ root/)。結果は覚えておく
  const s = String(id || '');
  let d = AppState.deliveryCache.get(s);
  if (d !== undefined) return d;
  d = 'root/';
  for (const r of AppState.deliveryRoots) if (s.startsWith(r) && r.length > d.length) d = r;
  AppState.deliveryCache.set(s, d);
  return d;
}
// 【追加 0.622】参考図の鍵。フォルダ付きで書かれていればフォルダも残す (区切りは /、先頭の ./ と / は外す、小文字)。
// 0.621 までは normRefName でファイル名だけにしてから引いていたので、A/map.jpg と B/map.jpg があると、
// B/map.jpg と書かれていても先に見つかった A の図を開いていた (第 3 回の別レビューの R7)
export function refKey(raw: string | null | undefined) {
  if (!raw) return '';
  const parts = String(raw).trim().replaceAll('\\', '/').split('/').map(x => x.trim()).filter(x => x !== '' && x !== '.');
  return parts.join('/').toLowerCase();
}
// 【追加 0.622】ファイルの鍵 (成果品の根からのパス、小文字)。札の基準に使う。refIndexOf で引くとそのファイルだけに当たる
export function refKeyOfFile(f: FileRec | null | undefined) {
  if (!f) return '';
  const id = String(f.id || '');
  const d = deliveryOf(id);
  return (id.startsWith(d) ? id.slice(d.length) : id).toLowerCase();
}
// 【変更 0.622】key は refKey の形 (フォルダ付きでもよい)。決め方 (第 3 回の別レビューの R7):
//   1. 同じ名前のファイルを候補にする。成果品が 2 つ以上なら、参照元と同じ成果品の中だけ (0.279 から)
//   2. フォルダ付きなら、パスの後ろがそのフォルダと名前に合う候補がちょうど 1 つのときそれ。2 つ以上なら決めない (-1)。
//      1 つも合わなければ (成果品の根からの書き方でないなど) 3 へ
//   3. 名前だけで引くのは、候補がちょうど 1 つのとき。2 つ以上なら、参照元の写真のフォルダの隣の DRA
//      (写真管理基準の参考図のフォルダ。PHOTO/PIC の写真なら PHOTO/DRA) の中にちょうど 1 つあればそれ。ほかは決めない (-1)
//   0.621 までは名前だけで引き、同じ名前が何件あっても 1 つを選んで返していた
export function refIndexOf(key: string, from: number) {
  if (!key) return -1;
  const name = key.slice(key.lastIndexOf('/') + 1);
  let cands = (AppState.fileNameAll.get(name) || []).filter(i => !!AppState.files[i]);
  const f = AppState.files[from];
  if (AppState.deliveryRoots.length >= 2 && f) {
    const d = deliveryOf(f.id);
    cands = cands.filter(i => deliveryOf(AppState.files[i].id) === d);
  }
  if (cands.length === 0) return -1;
  const idOf = (i: number) => String(AppState.files[i].id || '').toLowerCase();   // i 番目のファイルの項目の番号 (小文字)
  if (key.includes('/')) {
    const tail = '/' + key;
    const hits = cands.filter(i => idOf(i).endsWith(tail));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return -1;
  }
  if (cands.length === 1) return cands[0];
  if (!f) return -1;
  const fid = String(f.id || '').toLowerCase(), dir = fid.slice(0, fid.lastIndexOf('/'));
  const dra = dir.slice(0, dir.lastIndexOf('/') + 1) + 'dra/';
  const inDra = cands.filter(i => idOf(i).startsWith(dra));
  return inDra.length === 1 ? inDra[0] : -1;
}
// 管理ファイルに書かれたファイル名から、参照の引き表と、見つからないファイルの一覧を作る
export function buildRefIndex() {
  AppState.refByMap.clear();
  AppState.refMissing = [];
  // 正規化した名前 → 管理XMLに書かれていたとおりの綴り。欠落を知らせる
  // ときはこちらを出す。小文字に均した名前を見せても、利用者は XML や
  // フォルダの中でそれを探せない。
  const rawOf = new Map();
  AppState.files.forEach((f, index) => {
    if (!f || !f.refFiles || f.refFiles.length === 0) return;
    // 同じ写真が同じ図を 2 回挙げていても 1 回だけ数える
    const seen = new Set();
    f.refFiles.forEach(raw => {
      const key = normRefName(raw);
      if (!key || seen.has(key)) return;
      seen.add(key);
      if (!rawOf.has(key)) rawOf.set(key, String(raw).trim());
      let list = AppState.refByMap.get(key);
      if (!list) { list = []; AppState.refByMap.set(key, list); }
      list.push(index);
    });
  });
  // 【追加 0.152】管理XMLに書かれているのに実体が同梱されていない参考図を
  // 数える。これは成果品の不備なので、読み込みが終わった時点で 1 度だけ
  // 知らせる。押してみるまで分からない、という状態を避ける。
  // 【変更 0.280】成果品を 2 つ以上開いたときは、写真ごとに同じ成果品の中で引けるかを見る (コードレビュー_0279 の
  // C4・Codex R5)。0.279 は全体の名前で見ていたので、A に無い参考図でも B に同じ名前の図があると数えなかった
  // (開こうとすると「見つかりませんでした」になる)。数えるのは成果品ごとに 1 回で、名前に成果品のフォルダ名を添える
  // 【変更 0.622】写真ごとに、書かれたとおりの鍵 (refKey。フォルダ付きならフォルダも) で引けるかを見る。
  // 同じ名前の図が 2 つ以上あって決められないものも、開けないので数える (R7)
  const multi = AppState.deliveryRoots.length >= 2;
  AppState.refByMap.forEach((list, key) => {
    const seen = new Set<string>();
    for (const i of list) {
      for (const r of AppState.files[i].refFiles) {
        const k = refKey(r);
        if (normRefName(r) !== key || refIndexOf(k, i) >= 0) continue;
        const d = multi ? deliveryOf(AppState.files[i].id) : '';
        if (seen.has(d + '|' + k)) continue;
        seen.add(d + '|' + k);
        const raw = String(r).trim() || rawOf.get(key) || key;
        if (!multi) { AppState.refMissing.push(raw); continue; }
        const dn = d === 'root/' ? (((AppState as any).projectInfo && (AppState as any).projectInfo.folder) || '成果品') : d.replace(/\/$/, '').split('/').pop();
        AppState.refMissing.push(dn + ' の ' + raw);
      }
    }
  });
}
// -------------------------------------------------------------------------------------------------
// 参考図 → その図を参照している写真。Index の配列を返す (無ければ空配列)。
// 呼び出し側が並べ替えても索引が壊れないよう、控えを返す。
export function refSourcesOf(fileObj: FileRec | null | undefined) {
  if (!fileObj || !fileObj.name) return [];
  const key = normRefName(fileObj.name);
  const list = AppState.refByMap.get(key);
  if (!list) return [];
  // 【変更 0.279】成果品が複数あるときは、この図を引き当てる写真 (同じ成果品のもの) だけ (コードレビュー_0277 の R1)
  // 【変更 0.622】成果品が 1 つでも、書かれた参考図 (フォルダ付きならそのフォルダ) がこの図に当たる写真だけ (R7)
  const me = AppState.fileIdMap.get(fileObj.id);
  if (me === undefined) return list.slice();
  return list.filter(i => (AppState.files[i].refFiles || []).some(r => normRefName(r) === key && refIndexOf(refKey(r), i) === me));
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.152】ツリーの行末に付ける参考図の印。
//   🗺️     この写真は参考図を持つ
//   📷 n   この図を n 枚の写真が参照している
// 逆引き索引 (buildRefIndex) が出来た後でないと枚数が分からないので、
// 呼べるのはツリーを組み終えた後だけ。
//
// 【重要】素の文字列を返す。ツリーのノードの text は HTML ではない。
// buildNativeTreeData が jsTreeNode.text から
//   rawText = text.replace(/<[^>]*>?/gm, '')
// でタグを落として作っており、描画側もその素の文字列を出す。ここで
// <span> を返すと、行に生のタグがそのまま並ぶ (実測で確認)。
export function treeRefMark(f: FileRec | null | undefined) {
  if (!f) return '';
  if (f.hasRef) return '  🗺️';
  const n = refSourcesOf(f).length;
  return n > 0 ? '  📷' + n : '';
}
