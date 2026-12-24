// =================================================================================================
// 【追加 0.2101】写真を ← → で送るとき、次に出しそうな写真を先に展開しておく (PhotoAhead。42 回目のレビュー R1)。
//   ・写真を出し終えて少し (PHOTO_AHEAD_WAIT_MS) たってもまだその写真なら、最後に送った向きの隣のファイル (ファイル送りの範囲・ツリーの並びの
//     とおり。shell/navigation の peekNeighborIndex) が写真なら、その Blob URL を作って見えない Image で展開しておく。
//   ・その写真へ送ったとき、shell/show-preview は新しい URL を作らずに、先に作った URL を受け取る (take)。ブラウザーは同じ URL の
//     展開済みの絵を使うので、→ を押してから出るまでが展開の分だけ短くなる (4000×3000 の JPEG で 0.11 秒 → 0.03 秒ほど)。
//   ・先に展開するのは 1 枚だけ。ブラウザーがそのまま出せる形式 (JPEG・PNG・GIF・WebP・BMP) で PHOTO_AHEAD_BYTES 以下のものだけ。
//     別のファイルへ移った・写真でないものを出した・成果品を読み直したときは手放す (drop)。押しっぱなしで送っている間は、
//     止まるまで (同じ写真のまま待つ時間が過ぎるまで) 始めない。
//   ・出す手順 (preview-strategies の image) は変えない。先に展開した絵を使えなかったとき (ブラウザーが描けない JPEG など) は、今までどおり描く。
// 画面の部品は読まない (隣の求め方は navigation が neighbor に入れる)。
// =================================================================================================
import { PHOTO_AHEAD_BYTES, PHOTO_AHEAD_WAIT_MS } from '../../common/limits';
import { AppState } from '../base/app-state';
import type { FileRec } from '../base/file-rec';

/** ブラウザーがそのまま出せる写真の拡張子 (自前の道・SVG・TIFF は先に展開しない) */
const AHEAD_EXT = /\.(jpe?g|jpe|jfif|png|gif|webp|bmp)$/i;

interface Ahead { fd: FileRec; file: File; url: string; img: HTMLImageElement }   // 先に読んだ写真 1 枚

export const PhotoAhead = {
  /** 最後に送った向き (navigation の navStep が入れる。1: 次・-1: 前) */
  dir: 1,
  /** 隣の添字を、送りの範囲どおりに (何も動かさずに) 求める。navigation が入れる。無ければ -1 */
  neighbor: ((_dir: number) => -1) as (dir: number) => number,
  entry: null as Ahead | null,
  /** 受け取った (今出している) 写真の Image。展開した絵を出し終えるまで手放さない */
  held: null as HTMLImageElement | null,
  timer: 0 as ReturnType<typeof setTimeout> | 0,
  eligible(fd: FileRec | undefined): fd is FileRec & { file: File } {   // 先読みしてよい写真か
    return !!fd && fd.type === 'image' && !!fd.file && AHEAD_EXT.test(fd.name || '') && fd.file.size > 0 && fd.file.size <= PHOTO_AHEAD_BYTES;
  },
  /** 写真を出し終えたときに呼ぶ (token はその表示の世代番号)。少し待ってまだその写真なら、隣を先に展開する */
  schedule(token: number) {
    clearTimeout(PhotoAhead.timer);
    PhotoAhead.timer = setTimeout(() => {
      PhotoAhead.timer = 0;
      if (AppState.previewToken !== token || document.hidden) return;
      let i = -1;
      try { i = PhotoAhead.neighbor(PhotoAhead.dir); } catch { i = -1; }
      const fd = i >= 0 ? AppState.files[i] : undefined;
      if (!PhotoAhead.eligible(fd)) { PhotoAhead.drop(); return; }
      if (PhotoAhead.entry && PhotoAhead.entry.fd === fd && PhotoAhead.entry.file === fd.file) return;   // もう展開してある
      PhotoAhead.drop();
      const url = URL.createObjectURL(fd.file);
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      PhotoAhead.entry = { fd, file: fd.file, url, img };
      img.decode().catch(() => { /* 描けない写真は、開いたときに今までどおり理由を出す */ });
    }, PHOTO_AHEAD_WAIT_MS);
  },
  /** fd を出すときに呼ぶ。先に展開してあればその URL を渡し (以後は AppState.activeUrls で解放する)、無ければ null */
  take(fd: FileRec): string | null {
    clearTimeout(PhotoAhead.timer);
    PhotoAhead.timer = 0;
    const e = PhotoAhead.entry;
    if (!e || e.fd !== fd || e.file !== fd.file) return null;
    PhotoAhead.entry = null;
    AppState.activeUrls.push(e.url);
    PhotoAhead.held = e.img;
    return e.url;
  },
  /** 先に展開したものを手放す (成果品の読み直し・写真でないものを出したとき) */
  drop() {
    clearTimeout(PhotoAhead.timer);
    PhotoAhead.timer = 0;
    const e = PhotoAhead.entry;
    PhotoAhead.entry = null;
    if (e) { e.img.src = ''; URL.revokeObjectURL(e.url); }
  },
  /** 受け取った Image を手放す (次の表示に移ったとき) */
  release() { PhotoAhead.held = null; }
};
