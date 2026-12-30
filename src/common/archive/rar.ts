// =================================================================================================
// 【追加 0.4842】RAR 書庫 (.rar。RAR 1.5〜4.x と RAR 5.0) の目次と取り出し。作者の決定 (2026-12-15、RAR に圧縮した成果品も開く)。
// 展開は libarchive 3.8.12 (BSD-2-Clause) の RAR・RAR5 の読み取りだけを WebAssembly にしたもの (rust/rar、npm run wasm -- --only rar)。
// RAR の作者の unrar は使わない (unrar の使用許諾は「RAR の圧縮を作り直すのに使わない」という条件があり、GPL と両立しない。
// libarchive の RAR の読み取りは独自の実装)。受け渡しは 7z (common/archive/sevenz) と同じ形。
//   ・方式: RAR 2.9/3.x/4.x の LZSS・PPMd・フィルター (E8・デルタ・RGB・音)、RAR5 の LZ とフィルター。ソリッド書庫も読む。
//   ・暗号化した中身は取り出せない (合言葉は聞かない)。目次まで暗号化したものは目次も読めない。分割書庫 (.part1.rar …) は 1 つずつしか読めない。
// 書庫は丸ごと読む (上限 ARCHIVE_READ_BYTES)。中身は extract でまとめて取り出す。部品の中で止まったら次は起こし直す。画面に触らない。
// 【変更 0.12461】部品の文字 (HTML の埋め込み) を持つ所は common/rar-pack に分けた。本体の外の Worker (app/delivery/archive-worker) からも使う
// =================================================================================================
import { errorDetail, FormatError, UserError } from '../errors';
import { ignored } from '../ignore';
import { ARCHIVE_WASM_KEEP_BYTES } from '../limits';   // 【追加 0.4981】

interface RarMod {   // RAR の部品の口
  memory: WebAssembly.Memory;
  _initialize(): void;
  alloc(n: number): number;
  open(n: number): number;
  extract_all(each: number, total: number): number;
  out_ptr(): number; out_len(): number; idx_ptr(): number; idx_len(): number;
  err_ptr(): number; err_len(): number;
  close(): void;
}
/* 目次の 1 件。raw は名前のバイト列、utf8 はそれが UTF-8 か (古い RAR の Unicode でない名前は Shift_JIS などのまま) */
export interface RarItem { raw: Uint8Array; utf8: boolean; size: number; dir: boolean; encrypted: boolean; mtime?: number }
/* 取り出した 1 件。why: 0 = 取れた、1 = 壊れている・未対応・暗号化、2 = 1 件の上限を超えた、3 = 合計の上限を超えた */
export interface RarOut { index: number; data: Uint8Array; why: number }

// 部品 (wasi-libc) が呼ぶ WASI の関数の代わり。ファイル・環境変数・出力は使わないので、空か「使えない」を返す
const EBADF = 8;
function wasiStubs(get: () => WebAssembly.Memory) {   // 部品に渡す WASI の関数の代わり (get は部品のメモリーを返す)
  return {
    environ_sizes_get(cnt: number, size: number) { const d = new DataView(get().buffer); d.setUint32(cnt, 0, true); d.setUint32(size, 0, true); return 0; },   // 環境変数は無い (0 個)
    environ_get() { return 0; },   // 環境変数は無い
    fd_close() { return EBADF; },   // ファイルは使わせない
    fd_prestat_get() { return EBADF; },   // ファイルは使わせない
    fd_prestat_dir_name() { return EBADF; },   // ファイルは使わせない
    fd_seek() { return EBADF; },   // ファイルは使わせない
    fd_write() { return EBADF; },   // ファイルは使わせない
    proc_exit(code: number) { throw new Error('RAR の部品が止まりました (' + code + ')'); },   // 部品が終わろうとしたら誤りにする
  };
}

let modPromise: Promise<RarMod> | null = null;
// 【追加 0.4981】部品のメモリー (WebAssembly.Memory) は縮まないので、大きな書庫の後は部品ごと放す (次は起こし直す)。0.4980 までは
// 一度大きな書庫を開くと、書庫と取り出した中身の分 (数百 MB〜数 GB) をページを閉じるまで抱えた (誤り・安定性のレビュー 8 巡目 1 回目の S3)
let held: RarMod | null = null;
function releaseIfBig() {   // 部品のメモリーが大きくなっていたら、部品を手放す (次に使うとき起こし直す)
  if (held && held.memory.buffer.byteLength > ARCHIVE_WASM_KEEP_BYTES) { held = null; modPromise = null; }
}
// 【追加 0.12461】組み立て済みの部品の出どころ。本体では common/rar-pack (HTML の埋め込み) が、本体の外の Worker では渡されたものが入る
let source: () => Promise<WebAssembly.Module> = () => Promise.reject(new Error('RAR の部品がありません。'));
export const setRarSource = (f: () => Promise<WebAssembly.Module>): void => { source = f; };
// RAR を展開する WebAssembly を一度だけ起こす
function rarMod(): Promise<RarMod> {
  if (!modPromise) {
    modPromise = (async () => {
      let mem: WebAssembly.Memory | null = null;
      const instance = await WebAssembly.instantiate(await source(), { wasi_snapshot_preview1: wasiStubs(() => mem as WebAssembly.Memory) });
      const m = instance.exports as unknown as RarMod;
      mem = m.memory;
      held = m;
      m._initialize();
      return m;
    })();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}
// 部品は 1 つなので、同時に 2 つの書庫を扱わない (順番待ち)
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {   // f を前の頼みごとが済んでから動かす (部品は 1 つなので 1 件ずつ)
  const p = queue.then(f, f).finally(releaseIfBig);   // 【変更 0.4981】終わるたびに大きくなった部品を放す
  queue = p.catch(e => ignored('前の書庫の失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
  return p;
}
const errText = (m: RarMod) => {   // 部品の誤りの文 (120 字まで)
  const p = m.err_ptr() >>> 0;
  return new TextDecoder().decode(new Uint8Array(m.memory.buffer).slice(p, p + m.err_len())).slice(0, 120);
};
async function load(m: RarMod, u8: Uint8Array): Promise<void> {   // 書庫の中身を部品のメモリーに写して開く (開けなければ理由を付けて失敗にする)
  const p = m.alloc(u8.length) >>> 0;
  if (!p) throw new UserError('RAR 書庫を読むメモリーが足りません。');
  new Uint8Array(m.memory.buffer).set(u8, p);
  const st = m.open(u8.length);
  if (st !== 0) {
    const why = errText(m);
    m.close();
    if (st === 2) throw new UserError('ファイル名まで暗号化 (合言葉つき) した RAR 書庫は開けません' + (why ? ' (' + why + ')' : '') + '。');
    throw new FormatError('RAR 書庫として読めませんでした (壊れているか、対応していない作りです' + (why ? '。' + why : '') + ')。');
  }
}
const trapped = (e: any): never => {   // 部品の中で止まったときの誤りに直して投げる
  if (e instanceof UserError || e instanceof FormatError) throw e;
  modPromise = null;   // 部品の中で止まった。次は起こし直す
  throw new FormatError('RAR 書庫を展開できません (' + errorDetail(e, 120) + ')。');
};

/* 書庫の頭が RAR か ('Rar!' 1A 07 00 = RAR 1.5〜4.x、'Rar!' 1A 07 01 00 = RAR 5.0)。自己解凍 (先頭が MZ) は中を探す */
export function isRar(h: Uint8Array): boolean {
  const at = (i: number) => h[i] === 0x52 && h[i + 1] === 0x61 && h[i + 2] === 0x72 && h[i + 3] === 0x21 && h[i + 4] === 0x1A && h[i + 5] === 0x07 && (h[i + 6] === 0 || (h[i + 6] === 1 && h[i + 7] === 0));   // i の位置に RAR の印があるか (RAR4 と RAR5)
  if (at(0)) return true;
  if (h[0] !== 0x4D || h[1] !== 0x5A) return false;
  for (let i = 2; i + 8 <= h.length && i < 0x400000; i++) if (at(i)) return true;
  return false;
}

const hexBytes = (s: string) => { const u = new Uint8Array(s.length >> 1); for (let i = 0; i < u.length; i++) u[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16); return u; };   // 16 進の字をバイト列にする

/* 目次を読む */
export function rarList(u8: Uint8Array): Promise<RarItem[]> {
  return serial(async () => {
    if (!isRar(u8)) throw new FormatError('RAR 書庫として読めませんでした (頭が違います)。');
    const m = await rarMod();
    try {
      await load(m, u8);
      const p = m.out_ptr() >>> 0;
      const rows = JSON.parse(new TextDecoder().decode(new Uint8Array(m.memory.buffer).slice(p, p + m.out_len()))) as [string, number, number, number, number, number][];
      m.close();
      return rows.map(([name, utf8, size, dir, enc, mt]) => ({ raw: hexBytes(name), utf8: !!utf8, size, dir: !!dir, encrypted: !!enc, mtime: mt >= 0 ? mt : undefined }));
    } catch (e) { return trapped(e); }
  });
}

/* 中身を前から順にすべて取り出す (フォルダは除く)。index は目次の番号。each・total は 1 件・合計のバイト数の上限 */
export function rarExtract(u8: Uint8Array, each: number, total: number): Promise<RarOut[]> {
  return serial(async () => {
    const m = await rarMod();
    try {
      await load(m, u8);
      const st = m.extract_all(each, total);
      if (st !== 0) { const why = errText(m); m.close(); throw new FormatError('RAR 書庫を展開できません (' + why + ')。'); }
      const mem = new Uint8Array(m.memory.buffer);   // 展開でメモリーが増えると buffer は作り直されるので、呼んだ後に引く
      const ip = m.idx_ptr() >>> 0, n = m.idx_len(), op = m.out_ptr() >>> 0;
      const idx = new Uint32Array(mem.slice(ip, ip + n * 4).buffer);
      const out: RarOut[] = [];
      for (let i = 0; i + 3 < idx.length; i += 4) {
        const at = op + idx[i + 1], len = idx[i + 2];
        out.push({ index: idx[i], data: mem.slice(at, at + len), why: idx[i + 3] });
      }
      m.close();
      return out;
    } catch (e) { return trapped(e); }
  });
}
