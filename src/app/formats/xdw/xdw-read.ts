// =================================================================================================
// 【追加 0.2662】DocuWorks の文書 (.xdw)・バインダー (.xbd) を読む (作者の依頼「OSS の状況を調べて DocuWorks へ対応」)。
// 読み取りは rust/xdw (EZPZ File XDW の ezpzxdw-core、MIT) を WebAssembly にしたもの (npm run wasm -- --only xdw)。
// ページは「絵を描く命令の並び」(塗り・線・文字・画像) で受け取り、formats/xdw/xdw-paint が canvas に描く。
// 部品は 1 つなので、同時に 2 つの文書を扱わない (順番待ち)。最後に開いた文書は部品の中に残し、同じファイルのページ送りでは読み直さない。
// 部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直す。画面に触らない。
// =================================================================================================
import { errorDetail, FormatError, UserError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { unpackGzipBase64 } from '../../../common/base64';
import { XDW_FILE_BYTES } from '../../../common/limits';
import { mbText } from '../../../common/size-text';
import xdwWasmGz from '../../../vendor/xdw/xdw.wasm.br.b64.txt?pack';

interface XdwMod {   // DocuWorks の部品の口
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  open(n: number): number;
  render(page: number): number;
  image(k: number): number;
  text(page: number): number;
  out_ptr(): number; out_len(): number;
  err_ptr(): number; err_len(): number;
  close(): void;
}
/** バインダーの中の 1 文書 (first_page は 0 から) */
export interface XdwBinderDoc { name: string; first_page: number; pages: number }
/** 原本 (DocuWorks の「原本添付」で文書に付けた元のファイル) */
export interface XdwOriginal { name: string; size: number; time?: number }
/** 文書の概要。ページの大きさは 1/100 mm */
export interface XdwInfo {
  pages: [number, number][];
  binder: { name: string; docs: XdwBinderDoc[] } | null;
  originals: XdwOriginal[];
  signed: boolean;
}
/** ページの絵 (rust/xdw の display_json と同じ形)。items の各行は ["f" 塗り | "s" 線 | "t" 文字 | "i" 画像, ...] */
export interface XdwDisplay {
  w: number; h: number; hidden: number;
  clips: number[][][];
  images: { w: number; h: number; k: 'jpeg' | 'rgba' }[];
  items: any[][];
}
/** 描いたページと、その画像のバイト列 (JPEG か RGBA の画素) */
export interface XdwPageData { d: XdwDisplay; images: Uint8Array[] }

let modPromise: Promise<XdwMod> | null = null;
function xdwMod(): Promise<XdwMod> {   // DocuWorks の部品 (初めてのときだけ起こす。失敗したら次に起こし直す)
  if (!modPromise) {
    modPromise = (async () => (await WebAssembly.instantiate(await unpackGzipBase64(await xdwWasmGz()))).instance.exports as unknown as XdwMod)();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {   // f を前の文書が済んでから動かす (1 件ずつ)
  const p = queue.then(f, f);
  queue = p.catch(e => ignored('前の文書の失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
  return p;
}
// 部品の中に開いている文書 (同じ File なら読み直さない)
let openFile: Blob | null = null;
let openInfo: XdwInfo | null = null;

const bytesOut = (m: XdwMod) => { const p = m.out_ptr() >>> 0; return new Uint8Array(m.memory.buffer).slice(p, p + m.out_len()); };   // 部品の答えのバイト列 (写し)
const errText = (m: XdwMod) => { const p = m.err_ptr() >>> 0; return new TextDecoder().decode(new Uint8Array(m.memory.buffer).slice(p, p + m.err_len())).slice(0, 160); };   // 部品の誤りの文 (160 字まで)
const jsonOut = (m: XdwMod) => JSON.parse(new TextDecoder().decode(bytesOut(m)));   // 部品の答えの JSON

function failOf(st: number, why: string): Error {   // 部品の失敗の番号 st を、画面に出す誤りにする
  if (st === 2) return new UserError('この DocuWorks 文書は合言葉 (パスワード) か電子証明書で保護されていて、中身を読めません。DocuWorks でセキュリティを解除してから開いてください。');
  if (st === 3) return new UserError('この DocuWorks 文書は大きすぎるか壊れています (' + why + ')。');
  if (st === 4) return new FormatError('この DocuWorks 文書は対応していない作りです (' + why + ')。');
  return new FormatError('DocuWorks の文書として読めませんでした (壊れているか、DocuWorks のファイルではありません' + (why ? '。' + why : '') + ')。');
}
const trapped = (e: unknown): never => {   // 部品の中で止まったときの誤りに直して投げる
  if (e instanceof UserError || e instanceof FormatError) throw e;
  modPromise = null; openFile = null; openInfo = null;   // 部品の中で止まった。次は起こし直す
  throw new FormatError('DocuWorks の文書を読めません (' + errorDetail(e, 120) + ')。');
};

/** 先頭が DocuWorks の印か (0x60 の要素の中に 0x82 の世代 (7 か 10)) */
export const isXdwHead = (h: Uint8Array) => h.length >= 4 && h[0] === 0x60 && (h[2] === 0x82 || (h[1] === 0x81 && h[3] === 0x82));
/** 拡張子が DocuWorks か */
export const isXdwName = (name: string) => /\.(xdw|xbd)$/i.test(name);

// DocuWorks の文書を WebAssembly で開く (同じファイルは開いたものを使い回す)
async function ensureOpen(m: XdwMod, file: Blob): Promise<XdwInfo> {
  if (openFile === file && openInfo) return openInfo;
  openFile = null; openInfo = null;
  if (file.size > XDW_FILE_BYTES) throw new UserError('DocuWorks の文書が大きすぎます (' + mbText(file.size) + '。' + mbText(XDW_FILE_BYTES) + ' まで)。');
  const u8 = new Uint8Array(await file.arrayBuffer());
  if (!isXdwHead(u8)) throw new FormatError('DocuWorks の文書として読めませんでした (先頭の印が違います)。');
  const p = m.alloc(u8.length) >>> 0;
  if (!p) throw new UserError('DocuWorks の文書を読むメモリーが足りません。');
  new Uint8Array(m.memory.buffer).set(u8, p);
  const st = m.open(u8.length);
  if (st !== 0) { const why = errText(m); m.close(); throw failOf(st, why); }
  const j = jsonOut(m);
  const info: XdwInfo = {
    pages: Array.isArray(j.pages) ? j.pages : [],
    binder: j.binder && Array.isArray(j.binder.docs) ? j.binder : null,
    originals: Array.isArray(j.originals) ? j.originals : [],
    signed: !!j.signed,
  };
  openFile = file; openInfo = info;
  return info;
}

/** 文書の概要 (ページの数・大きさ、バインダーの文書、原本) */
export function xdwInfo(file: Blob): Promise<XdwInfo> {
  return serial(async () => {
    const m = await xdwMod();
    try { return await ensureOpen(m, file); } catch (e) { return trapped(e); }
  });
}

/** page 番 (0 から) のページの絵と画像 */
export function xdwPage(file: Blob, page: number): Promise<{ info: XdwInfo; page: XdwPageData }> {
  return serial(async () => {
    const m = await xdwMod();
    try {
      const info = await ensureOpen(m, file);
      if (!(page >= 0 && page < info.pages.length)) throw new FormatError('ページの番号が範囲の外です (' + (page + 1) + ' / ' + info.pages.length + ')。');
      const st = m.render(page);
      if (st !== 0) throw failOf(st, errText(m));
      const d = jsonOut(m) as XdwDisplay;
      const images: Uint8Array[] = [];
      for (let k = 0; k < d.images.length; k++) images.push(m.image(k) === 0 ? bytesOut(m) : new Uint8Array(0));
      return { info, page: { d, images } };
    } catch (e) { return trapped(e); }
  });
}

/** page 番のページの文字 (隠れた文字は除く。本文で探す・属性で使う) */
export function xdwText(file: Blob, page: number): Promise<string> {
  return serial(async () => {
    const m = await xdwMod();
    try {
      await ensureOpen(m, file);
      const st = m.text(page);
      if (st !== 0) throw failOf(st, errText(m));
      return new TextDecoder().decode(bytesOut(m));
    } catch (e) { return trapped(e); }
  });
}

/** 部品に持たせている文書を手放す (別の種類のファイルへ移ったとき。メモリーを返す) */
export function xdwForget(): Promise<void> {
  if (!openFile) return Promise.resolve();
  return serial(async () => {
    if (!modPromise) return;
    try { (await modPromise).close(); } catch (e) { ignored('手放せなくても次の open で置き換わる', e); }
    openFile = null; openInfo = null;
  });
}
