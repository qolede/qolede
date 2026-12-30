// =================================================================================================
// 【追加 0.537】ZIP の納品物の読み取り (画面に触らない部分)。ZIP の目次を読み、中身を 1 件ずつ取り出して、
// フォルダを読んだときと同じ形のファイル (customPath は「ZIP の名前/中のパス」) の並びにする。
//   ・ZIP 全体を 1 度にメモリへ読まず、1 件ずつ必要な範囲だけ読んで展開する。展開した中身の合計には上限 (ZIP_DELIVERY_BYTES) がある。
//   ・暗号化された中身・未対応の圧縮方式・危ないパス (.. や絶対パス) は飛ばして、知らせの文を返す。ZIP の中の ZIP は開かない。
// 画面の部分 (起動画面のボタン・落とす・読み込みへの引き渡し) は src/app/delivery/zip-open.ts。ほかの分野を import しない。
// =================================================================================================
import { ARCHIVE_COPY_BYTES, ARCHIVE_YIELD_MS, ZIP_DELIVERY_BYTES, ZIP_ENTRIES, ZIP_EXPAND_BYTES, ZIP_PATH_DEPTH } from '../limits';
import { yieldToMain } from '../yield-main';   // 【追加 0.4961】
import { ZipReader } from '../archive/zip';
import type { ZipEntry, ZipWindow } from '../archive/zip';
import { mbText } from '../size-text';   // 【追加 0.1991】

/* 納品 ZIP から取り出した 1 件。customPath は「ZIP の名前/中のパス」 */
export type ZipFile = File & { customPath?: string };
export interface ZipOpened { rootName: string; files: ZipFile[]; notes: string[]; }   // 開いた成果品の ZIP

/* ZIP 内のパスを「/ 区切り・先頭の / なし」にそろえる。危ないもの (.. の段・ドライブ名) は null */
export function cleanEntryPath(name: string): string | null {
  const parts = name.replaceAll('\\', '/').split('/').filter(p => p !== '' && p !== '.');
  if (!parts.length) return null;
  if (parts.some(p => p === '..') || /^[A-Za-z]:$/.test(parts[0])) return null;
  return parts.join('/');
}

/* ZIP の名前 (拡張子なし) をフォルダの名前にする。【変更 0.4841】ZIP 以外の書庫 (.lzh・.lha・.7z・.tar・.tgz・.tar.gz・.gz) の拡張子も外す */
export function zipRootName(fileName: string): string {
  const n = fileName.replace(/\.(zip|lzh|lha|7z|rar|iso|udf|tar|tgz|tar\.gz|gz)$/i, '').replace(/[\\/]/g, '_').trim();
  return n || '電子成果品';
}

// 【追加 0.920】成果品の根として外す段 (「名前/」)。外さないときは ''。
//   ・PRODUCT/ の直下に管理ファイル (INDEX_*.XML) がある (オンライン電子納品の形。0.537 から)
//   ・ZIP の直下に管理ファイルが無く、直下のフォルダが 1 つだけで、その直下に管理ファイルがある (直下のファイル、たとえば chkres.pdf はあってもよい)
//   ・【追加 0.938】直下のフォルダが 1 つだけで、その中の PRODUCT/ の直下に管理ファイルがある (その 2 段を外す)
const INDEX_NAME = /^INDEX_[A-Z]+\.XML$/i;
// ZIP の中で成果品の根になるフォルダ (PRODUCT/ か、直下の 1 つのフォルダ) を返す
export function wrapperOf(paths: string[]): string {
  if (paths.some(p => /^PRODUCT\/INDEX_[A-Z]+\.XML$/i.test(p))) return 'PRODUCT/';
  if (paths.some(p => INDEX_NAME.test(p))) return '';
  const tops = new Map<string, string>();   // 小文字 → ZIP に書かれた名前
  for (const p of paths) { const i = p.indexOf('/'); if (i > 0) tops.set(p.slice(0, i).toLowerCase(), p.slice(0, i)); }
  if (tops.size !== 1) return '';
  const top = [...tops.values()][0];
  const pre = top.toLowerCase() + '/';
  if (paths.some(p => p.slice(0, top.length + 1).toLowerCase() === pre && INDEX_NAME.test(p.slice(top.length + 1)))) return top + '/';
  // 【追加 0.938】PRODUCT を入れたフォルダごと圧縮したもの (X/PRODUCT/INDEX_C.XML と X/chkres.pdf など) は、X/PRODUCT/ を外す (Fable レビュー B7)
  const inner = paths.find(p => p.slice(0, top.length + 1).toLowerCase() === pre && /^PRODUCT\/INDEX_[A-Z]+\.XML$/i.test(p.slice(top.length + 1)));
  return inner ? inner.slice(0, top.length + 1 + 'PRODUCT/'.length) : '';
}

/*
 * 【追加 0.4841】成果品の根として外す段 (wrapperOf) を、取り出す前の並び (path を持つもの) から外す。ZIP (ZipDelivery.read) と、
 * ZIP 以外の書庫 (LZH・7z・tar・tar.gz。common/archive/archive の readDeliveryArchive) で分け合う。0.4821 までは ZipDelivery.read の中にあった。
 * kept は残すもの (path は外した後)、dup は外した後に同じパスになって捨てた数
 */
export function stripWrapper<T extends { path: string }>(work: T[]): { kept: T[]; dup: number } {
  const wrapper = wrapperOf(work.map(w => w.path));
  if (!wrapper) return { kept: work, dup: 0 };
  const inner = new Set<T>();
  const wl = wrapper.toLowerCase();
  for (const w of work) if (w.path.slice(0, wrapper.length).toLowerCase() === wl) { w.path = w.path.slice(wrapper.length); inner.add(w); }
  // 【追加 0.938】X/PRODUCT/ を外したときは、PRODUCT の外の X/chkres.pdf なども X/ を外す (PRODUCT が直下にあるときと同じ並びにする)
  const outer = wrapper.split('/').length > 2 ? wrapper.slice(0, wrapper.indexOf('/') + 1) : '';
  if (outer) for (const w of work) if (!inner.has(w) && w.path.slice(0, outer.length).toLowerCase() === outer.toLowerCase()) w.path = w.path.slice(outer.length);
  // 【追加 0.604】PRODUCT/ を外した後にもう一度重複を調べる。PRODUCT の内と外に同じパスがあると、同じ ID のファイルが 2 つできていた
  // (コードレビュー_0602 の R4)。PRODUCT の中のものを残し、外のものは重複の件数に数える
  const innerPaths = new Set<string>();
  for (const w of inner) innerPaths.add(w.path.toLowerCase());
  // 【修正 0.939】外のものどうしも確かめる (Fable レビュー C4)。X/ を外した X/chkres.pdf と、もともと直下にあった chkres.pdf が
  // 同じパスになり、同じ ID のファイルが 2 つできていた。先に出てきた方を残す
  const outerPaths = new Set<string>();
  const kept = work.filter(w => {
    if (inner.has(w)) return true;
    const k = w.path.toLowerCase();
    if (innerPaths.has(k) || outerPaths.has(k)) return false;
    outerPaths.add(k);
    return true;
  });
  return { kept, dup: work.length - kept.length };
}

export const ZipDelivery = {
  isZipName(name: string) { return /\.zip$/i.test(name); },
  // ZIP を読んで、中のファイルの並びにする。onProgress は (取り出した件数, 全件数, 今のパス)
  // 【変更 0.954】opts.base を渡すと、包みの段 (PRODUCT/ など) を外さず、customPath を「base/中のパス」にする (フォルダの中の ZIP を
  // ツリーに広げるとき。src/app/delivery/zip-in-folder.ts)。渡さなければ 0.953 までと同じ (納品 ZIP)
  async read(zip: Blob & { name?: string }, onProgress: (done: number, total: number, path: string) => void = () => {},
    opts: { base?: string; password?: string | null } = {}): Promise<ZipOpened> {   // 【変更 0.1118】password: 暗号化した中身を解く合言葉
    const entries = await ZipReader.listEntriesOfBlob(zip);
    const rootName = opts.base !== undefined ? opts.base : zipRootName(zip.name || '');
    const notes: string[] = [];
    const files: ZipFile[] = [];
    const seen = new Set<string>();
    let work: { e: ZipEntry; path: string }[] = [];
    let unsafe = 0, dir = 0, dup = 0, deep = 0;
    for (const e of entries) {
      if (/[\\/]$/.test(e.name)) { dir++; continue; }
      const path = cleanEntryPath(e.name);
      if (path === null) { unsafe++; continue; }
      // 【追加 0.704】階層が深すぎるパスは開かない。0.701 までは数を見ずに受け、ツリーを作る再帰でスタックが尽きた (0.680 のレビューの ZIP の深いパス)
      if (path.split('/').length > ZIP_PATH_DEPTH) { deep++; continue; }
      if (/^__MACOSX\//.test(path)) continue;
      if (seen.has(path.toLowerCase())) { dup++; continue; }
      seen.add(path.toLowerCase());
      work.push({ e, path });
    }
    // オンライン電子納品では PRODUCT フォルダを ZIP にする (chkres.pdf はその外)。PRODUCT の直下に管理ファイル (INDEX_C.XML など) が
    // あるときは、PRODUCT の中身を成果品の根として並べる (PRODUCT のまま開くと、フォルダの名前が要領に無いものとして扱われる)
    // 【追加 0.920】PRODUCT でなくても、直下にフォルダが 1 つだけあり、その中に管理ファイルがあるとき (成果品のフォルダごと圧縮したもの。
    // Windows の「送る → 圧縮 (zip 形式) フォルダー」など) は、同じようにその段を外す (作者の依頼)。0.919 までは包んだフォルダが
    // 要領に無い名前の 1 段 (要領外) として残った。直下に管理ファイルがあるときは外さない
    if (opts.base === undefined) { const r = stripWrapper(work); work = r.kept; dup += r.dup; }   // 【変更 0.4841】書庫の種類によらず使えるよう stripWrapper に分けた
    let total = 0, enc = 0, bad = 0, capped = 0, big = 0, wrongPw = 0;
    const lastModified = (zip as File).lastModified || 0;
    const win: ZipWindow = { start: 0, buf: null };   // 【追加 0.2101】書庫の続きをまとめて読んだ範囲 (ZipReader.extractOfBlobWindow)
    let lastYield = performance.now();
    for (let i = 0; i < work.length; i++) {
      const { path } = work[i];
      let e = work[i].e;
      // 【追加 0.4961】50 ms ごとに画面へ手を離す (無圧縮の中身の CRC の確かめはまとめて読んだ範囲の中で続けて回り、2 万件の ZIP で 0.2 秒止まった)
      if (performance.now() - lastYield > ARCHIVE_YIELD_MS) { await yieldToMain(); lastYield = performance.now(); }
      onProgress(i, work.length, path);
      if (e.encrypted) { if (!opts.password) { enc++; continue; } e = { ...e, password: opts.password }; }   // 【変更 0.1118】合言葉があれば解く
      // 【変更 0.704】展開の残りの量を渡し、大きさの記録が 0 (分からない) のものも合計の上限で止める。0.701 までは記録の大きさだけで
      // 確かめたので、記録を 0 にしたものは合計の上限を超えて取り込んだ (0.680 のレビューの ZIP 展開上限)
      const room = ZIP_DELIVERY_BYTES - total;
      // 【変更 0.948】合計の上限を超えるものは飛ばして、後ろの小さなものは開く (0.946 までは止めたので、大きなファイルの後ろの INDEX_C.XML も
      // 開かなかった)。1 件の上限 (ZIP_EXPAND_BYTES) を超えるものは「大きすぎる」と知らせる (0.946 までは「壊れているか、未対応」と出た)
      if (e.uSize > ZIP_EXPAND_BYTES) { big++; continue; }
      if (room <= 0 || total + e.uSize > ZIP_DELIVERY_BYTES) { capped++; continue; }
      let bytes: Uint8Array;
      const at = { data: -1 };
      try { bytes = await ZipReader.extractOfBlobWindow(zip, e, win, room, at); }   // 【変更 0.2101】extractOfBlob → まとめて読む
      catch (err: any) {
        if (err && err.tooLarge) { if (room < ZIP_EXPAND_BYTES) capped++; else big++; continue; }   // 残りの量か 1 件の上限を超えた
        if (err && err.badPassword) { wrongPw++; continue; }   // 【追加 0.1118】ファイルごとに違う合言葉のもの
        console.warn('ZIP の中身を取り出せませんでした:', path, err); bad++; continue;
      }
      total += bytes.length;
      // 【変更 0.692】中身ごとの更新日時を付ける (読めなければ書庫の日時)。0.653 までは書庫の日時をすべてに付けていた (0.653 のレビューの X49)
      // 【変更 0.2101】無圧縮 (暗号化なし) の中身は、確かめ (大きさ・CRC) の済んだ書庫の一部をそのまま File にする (写さない。42 回目のレビュー R4)。
      //   0.2091 までは取り出したバイト列を File に写して持ち、無圧縮の写真の ZIP では書庫と同じ大きさをメモリーに抱えた
      // 【変更 0.4941】小さなもの (ARCHIVE_COPY_BYTES 以下) は写す。切り出しの File は Chrome で 1 つ 0.4 ms かかる (速さのレビュー 8 巡目 1 回目の R3)
      const body: BlobPart = e.method === 0 && !e.encrypted && at.data >= 0 && bytes.length > ARCHIVE_COPY_BYTES ? zip.slice(at.data, at.data + bytes.length) : bytes as BlobPart;
      const f = new File([body], path.split('/').pop() as string, { lastModified: e.mtime ?? lastModified }) as ZipFile;
      f.customPath = rootName + '/' + path;
      files.push(f);
    }
    onProgress(work.length, work.length, '');
    if (capped) notes.push('展開する合計の上限 (' + mbText(ZIP_DELIVERY_BYTES) + ') を超えるため、' + capped.toLocaleString('ja-JP') + ' 件は開いていません');
    if (big) notes.push('1 件の大きさの上限 (' + mbText(ZIP_EXPAND_BYTES) + ') を超える ' + big.toLocaleString('ja-JP') + ' 件は開いていません');
    if (enc) notes.push('暗号化された ' + enc + ' 件は開けません (合言葉を入れていません)');
    if (wrongPw) notes.push('合言葉が合わない ' + wrongPw + ' 件は開いていません');   // 【追加 0.1118】
    if (bad) notes.push('取り出せなかった ' + bad + ' 件があります (壊れているか、未対応の圧縮方式)');
    if (unsafe) notes.push('パスが正しくない ' + unsafe + ' 件を飛ばしました');
    if (deep) notes.push('フォルダの階層が ' + ZIP_PATH_DEPTH + ' を超える ' + deep + ' 件を飛ばしました');
    if (dup) notes.push('同じパスの重複 ' + dup + ' 件は最初のものだけ開きました');
    // 【追加 0.650】目次の件数の上限を超えた分は開いていないことを知らせる (0.640 までは黙って捨てていた。0.642 のレビューの X03)
    if (entries.omitted) notes.push('書庫の中身が ' + ZIP_ENTRIES.toLocaleString('ja-JP') + ' 件を超えるため、残り ' + entries.omitted.toLocaleString('ja-JP') + ' 件は開いていません');
    // 【追加 0.704】目次が途中で壊れていて読めなかった分を知らせる
    if (entries.broken) notes.push('書庫の目次が途中で壊れているため、残り ' + entries.broken.toLocaleString('ja-JP') + ' 件は開いていません');
    void dir;
    return { rootName, files, notes };
  },
};
