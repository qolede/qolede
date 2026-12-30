// =================================================================================================
// 【追加 0.12341】DjVu の文書 (.djvu・.djv) を読む (作者の依頼「DjVu を表示可能に」)。
// 読み取りと絵の復号は Rust (rust/kernels の djvu.rs・djvu_codec.rs)。ここは部品とのやりとりだけ。
// 文書のバイト列は部品の記憶に置いたままにし、同じファイルのページ送りでは読み直さない。部品は文書ごとに起こすので、
// 大きな文書を閉じれば記憶ごと返る。部品の中で止まったら (trap) 捨てて、次は起こし直す。画面に触らない。
// =================================================================================================
import { errorDetail, FormatError, UserError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { DJVU_FILE_BYTES, DJVU_PAGE_PIXELS } from '../../../common/limits';
import { kernelsTextExact, openKernels, takeF64, takeResult } from '../../../common/wasm/kernels';
import type { KernelsExports } from '../../../common/wasm/kernels';
import { mbText } from '../../../common/size-text';

/* 1 ページの大きさ (画素。回転した後) と 1 インチの画素の数、ページの見出し (無ければ空) */
export interface DjvuPageInfo { w: number; h: number; dpi: number; title: string }
/* 描いたページ (RGBA) */
export interface DjvuPixels { w: number; h: number; rgba: Uint8Array<ArrayBuffer> }
interface DjvuOpened { file: Blob; k: KernelsExports; pages: DjvuPageInfo[] }

let opened: DjvuOpened | null = null;   // 部品の中に開いている文書 (最後の 1 つ)
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {   // 前の頼みが済んでから f を動かす (1 件ずつ。失敗しても次は動く)
  const p = queue.then(f, f);
  queue = p.catch(e => ignored('前の頼みの失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
  return p;
}
const whyOf = (k: KernelsExports) => new TextDecoder().decode(takeResult(k)).slice(0, 160);   // 部品の誤りの文

/* 拡張子が DjVu か */
export const isDjvuName = (name: string) => /\.(djvu|djv)$/i.test(name);

/* DjVu の文書を部品で開く (同じファイルは開いたものを使い回す) */
async function ensureOpen(file: Blob): Promise<DjvuOpened> {
  if (opened?.file === file) return opened;
  opened = null;
  if (file.size > DJVU_FILE_BYTES) throw new UserError('DjVu の文書が大きすぎます (' + mbText(file.size) + '。' + mbText(DJVU_FILE_BYTES) + ' まで)。');
  const u8 = new Uint8Array(await file.arrayBuffer());
  const k = openKernels();
  const p = k.alloc8(u8.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, u8.length).set(u8);
  const st = k.djvu_open(p, u8.length);
  if (st === 2) throw new UserError('この DjVu は、ページが別々のファイルに分かれている作り (目次だけのファイル) なので表示できません。同じフォルダのページのファイルを開くか、1 つにまとめた DjVu を用意してください。');
  if (st !== 0) throw new FormatError('DjVu の文書として読めませんでした (' + whyOf(k) + ')。');
  const f = takeF64(k), text = kernelsTextExact(k);
  const pages: DjvuPageInfo[] = [];
  for (let i = 0; i + 4 < f.length; i += 5) pages.push({ w: f[i], h: f[i + 1], dpi: f[i + 2], title: text(f[i + 3], f[i + 4]) });
  opened = { file, k, pages };
  return opened;
}
/* 文書を開いて f を呼ぶ。部品の中で止まったら捨て、形式の誤りにして投げる */
function withDoc<T>(file: Blob, f: (d: DjvuOpened) => T): Promise<T> {
  return serial(async () => {
    try { return f(await ensureOpen(file)); }
    catch (e) {
      if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) {
        opened = null;
        throw new FormatError('DjVu の文書を読めません (' + errorDetail(e, 120) + ')。');
      }
      throw e;
    }
  });
}
// ページの番号が範囲の外なら知らせる
const inRange = (d: DjvuOpened, page: number) => { if (!d.pages[page]) throw new FormatError('ページの番号が範囲の外です (' + (page + 1) + ' / ' + d.pages.length + ')。'); };

/* 文書のページの一覧 */
export const djvuInfo = (file: Blob): Promise<DjvuPageInfo[]> => withDoc(file, d => d.pages);

/* page 番 (0 から) のページの絵。maxSide があれば、長い辺がそれを下回らない一番小さい整数分の 1 に縮める */
export const djvuPage = (file: Blob, page: number, maxSide = 0): Promise<{ pages: DjvuPageInfo[]; image: DjvuPixels }> => withDoc(file, d => {
  inRange(d, page);
  if (d.k.djvu_page(page, maxSide, DJVU_PAGE_PIXELS) !== 0) throw new FormatError('DjVu の ' + (page + 1) + ' ページ目を描けませんでした (' + whyOf(d.k) + ')。');
  const [w, h] = takeF64(d.k);
  return { pages: d.pages, image: { w, h, rgba: takeResult(d.k) as Uint8Array<ArrayBuffer> } };
});

/* page 番のページの文字の層 (無ければ空。本文で探すのに使う) */
export const djvuText = (file: Blob, page: number): Promise<string> => withDoc(file, d => {
  inRange(d, page);
  if (d.k.djvu_text(page) !== 0) throw new FormatError('DjVu の ' + (page + 1) + ' ページ目の文字を読めませんでした (' + whyOf(d.k) + ')。');
  return new TextDecoder().decode(takeResult(d.k));
});

/* 開いている文書を手放す (別の成果品を開くとき。記憶を返す) */
export const djvuForget = (): Promise<void> => serial(async () => { opened = null; });
