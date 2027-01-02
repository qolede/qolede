// =================================================================================================
// 【追加 0.1193】7z 書庫 (.7z) の目次と取り出し。改良計画 format-research-1206 のお勧め 3。
// 展開は rust/sevenz (sevenz-rust2 0.30.0、Apache-2.0、純 Rust。【変更】zesven 3.2.0 はファイルの CRC を確かめず、壊れた中身が取れたことになった) を WebAssembly にしたもの (npm run wasm -- --only sevenz)。
// 方式は LZMA・LZMA2・PPMd・BZip2・Deflate と BCJ・ARM などの前処理 (7-Zip の既定の作りはほぼすべて)。
// 暗号化 (AES-256) した書庫は開かない (合言葉の入力は ZIP だけ)。目次まで暗号化したものは目次も読めない。
// 書庫は丸ごと読む (上限 ARCHIVE_READ_BYTES)。ソリッド書庫は塊を前から順に 1 度だけ展開するので、中身は extract でまとめて取り出す。
// 部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直す。画面に触らない。
// 【変更 0.12461】部品の文字 (HTML の埋め込み) を持つ所は common/sevenz-pack に分けた。本体の外の Worker (app/delivery/archive-worker) からも使う
// =================================================================================================
import { errorDetail, FormatError, UserError } from '../errors';   // 【変更 0.1971】errorDetail
import { ignored } from '../ignore';
import { ARCHIVE_WASM_KEEP_BYTES } from '../limits';   // 【追加 0.4981】
import { crc32 } from './crc32';   // 【追加 0.5621】

interface SevenzMod {   // 7z の部品の口
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  open(n: number): number;
  extract_all(each: number, total: number): number;
  out_ptr(): number; out_len(): number; idx_ptr(): number; idx_len(): number;
  err_ptr(): number; err_len(): number;
  close(): void;
  zip_decode(method: number, size: number, limit: number): number;   // 【追加 0.12102】ZIP の Deflate 以外の方式 (zipm.rs)
}
/* 目次の 1 件 (open の JSON の 1 行) */
export interface SevenzItem { name: string; size: number; dir: boolean; encrypted: boolean; mtime?: number }
/* 取り出した 1 件。why: 0 = 取れた、1 = 壊れている・未対応、2 = 1 件の上限を超えた、3 = 合計の上限を超えた */
export interface SevenzOut { index: number; data: Uint8Array; why: number }

let modPromise: Promise<SevenzMod> | null = null;
// 【追加 0.4981】部品のメモリー (WebAssembly.Memory) は縮まないので、大きな書庫の後は部品ごと放す (次は起こし直す)。0.4980 までは
// 一度大きな書庫を開くと、書庫と取り出した中身の分 (数百 MB〜数 GB) をページを閉じるまで抱えた (誤り・安定性のレビュー 8 巡目 1 回目の S3)
let held: SevenzMod | null = null;
function releaseIfBig() {   // 部品のメモリーが大きくなっていたら、部品を手放す (次に使うとき起こし直す)
  if (held && held.memory.buffer.byteLength > ARCHIVE_WASM_KEEP_BYTES) { held = null; modPromise = null; }
}
// 【追加 0.12461】組み立て済みの部品の出どころ。本体では common/sevenz-pack (HTML の埋め込み) が、本体の外の Worker では渡されたものが入る
let source: () => Promise<WebAssembly.Module> = () => Promise.reject(new Error('7z の部品がありません。'));
export const setSevenzSource = (f: () => Promise<WebAssembly.Module>): void => { source = f; };
function sevenzMod(): Promise<SevenzMod> {   // 7z の部品 (初めてのときだけ起こす。失敗したら次に起こし直す)
  if (!modPromise) {
    modPromise = (async () => (held = (await WebAssembly.instantiate(await source())).exports as unknown as SevenzMod))();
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
const errText = (m: SevenzMod) => {   // 部品の誤りの文 (120 字まで)
  const p = m.err_ptr() >>> 0;
  return new TextDecoder().decode(new Uint8Array(m.memory.buffer).slice(p, p + m.err_len())).slice(0, 120);
};
async function load(m: SevenzMod, u8: Uint8Array): Promise<void> {   // 書庫の中身を部品のメモリーに写して開く (開けなければ理由を付けて失敗にする)
  const p = m.alloc(u8.length) >>> 0;
  if (!p) throw new UserError('7z 書庫を読むメモリーが足りません。');
  new Uint8Array(m.memory.buffer).set(u8, p);
  const st = m.open(u8.length);
  if (st !== 0) {
    const why = errText(m);
    m.close();
    if (st === 2) throw new UserError('暗号化 (合言葉つき) の 7z 書庫は開けません' + (why ? ' (' + why + ')' : '') + '。');
    throw new FormatError('7z 書庫として読めませんでした (壊れているか、対応していない作りです' + (why ? '。' + why : '') + ')。');
  }
}
const trapped = (e: any): never => {   // 部品の中で止まったときの誤りに直して投げる
  if (e instanceof UserError || e instanceof FormatError) throw e;
  modPromise = null;   // 部品の中で止まった。次は起こし直す
  throw new FormatError('7z 書庫を展開できません (' + errorDetail(e, 120) + ')。');
};

/* 書庫の頭が 7z か ('7z' BC AF 27 1C) */
export const isSevenz = (h: Uint8Array) => h.length >= 6 && h[0] === 0x37 && h[1] === 0x7A && h[2] === 0xBC && h[3] === 0xAF && h[4] === 0x27 && h[5] === 0x1C;

/* 目次を読む */
export function sevenzList(u8: Uint8Array): Promise<SevenzItem[]> {
  return serial(async () => {
    if (!isSevenz(u8)) throw new FormatError('7z 書庫として読めませんでした (頭が違います)。');
    const m = await sevenzMod();
    try {
      await load(m, u8);
      const p = m.out_ptr() >>> 0;
      const rows = JSON.parse(new TextDecoder().decode(new Uint8Array(m.memory.buffer).slice(p, p + m.out_len()))) as [string, number, number, number, number][];
      m.close();
      return rows.map(([name, size, dir, enc, mt]) => ({ name, size, dir: !!dir, encrypted: !!enc, mtime: mt >= 0 ? mt : undefined }));
    } catch (e) { return trapped(e); }
  });
}

/* 中身を前から順にすべて取り出す (フォルダは除く)。each・total は 1 件・合計のバイト数の上限 */
export function sevenzExtract(u8: Uint8Array, each: number, total: number): Promise<SevenzOut[]> {
  return serial(async () => {
    const m = await sevenzMod();
    try {
      await load(m, u8);
      const st = m.extract_all(each, total);
      if (st !== 0) { const why = errText(m); m.close(); throw new FormatError('7z 書庫を展開できません (' + why + ')。'); }
      const mem = new Uint8Array(m.memory.buffer);   // 展開でメモリーが増えると buffer は作り直されるので、呼んだ後に引く
      const ip = m.idx_ptr() >>> 0, n = m.idx_len(), op = m.out_ptr() >>> 0;
      const idx = new Uint32Array(mem.slice(ip, ip + n * 4).buffer);
      const out: SevenzOut[] = [];
      for (let i = 0; i + 3 < idx.length; i += 4) {
        const at = op + idx[i + 1], len = idx[i + 2];
        out.push({ index: idx[i] === 0xFFFFFFFF ? -1 : idx[i], data: mem.slice(at, at + len), why: idx[i + 3] });
      }
      m.close();
      return out;
    } catch (e) { return trapped(e); }
  });
}

/* 【追加 0.12102】ZIP の 1 件を BZip2・LZMA・Zstandard・XZ・PPMd で展開する (ZipReader.otherDecoder) */
export function sevenzZipDecode(method: number, raw: Uint8Array, size: number, cap: number): Promise<{ st: number; out: Uint8Array }> {
  return serial(async () => {
    const m = await sevenzMod();
    try {
      const p = m.alloc(raw.length) >>> 0;
      if (!p) return { st: 3, out: new Uint8Array(0) };
      new Uint8Array(m.memory.buffer).set(raw, p);
      const st = m.zip_decode(method, size, cap);
      const op = m.out_ptr() >>> 0;
      const out = new Uint8Array(m.memory.buffer).slice(op, op + m.out_len());
      m.close();
      return { st, out };
    } catch (e) {
      modPromise = null; held = null;   // 部品の中で止まった (メモリー不足など)。次は起こし直す
      ignored('ZIP の展開が部品の中で止まった', e);
      return { st: 3, out: new Uint8Array(0) };
    }
  });
}

// ---- 【追加 0.5621】目次だけの小さな書庫 ----
// 7z の目次 (Header) は書庫の末尾にある。7-Zip の既定では目次そのものも LZMA で詰めてあり (EncodedHeader)、その詰めたものは
// 目次のすぐ前に置かれる。縮小画像で中身の名前を出すのに書庫を丸ごと読むと大きな書庫で重いので、[頭 32 バイト][詰めた目次][目次] だけの
// 小さな書庫を組み立てて部品に渡す (中身の詰めたデータは含めない。目次の名前・大きさ・フォルダの印は読めるが、取り出しはできない)。
// 0.5620 までは 16 MB (ARCHIVE_THUMB_BYTES) を超える 7z は縮小画像をアイコンにしていた (作者の依頼 2026-12-17)。
/* 7z の数 (先頭のバイトの上の 1 の数だけ後ろにバイトが続く)。[値, 次の位置] */
function szNumber(a: Uint8Array, p: number): [number, number] {
  if (p >= a.length) throw new FormatError('7z の目次が途中で切れています。');
  const first = a[p++];
  let mask = 0x80, n = 0;
  while (n < 8 && (first & mask)) { n++; mask >>= 1; }
  if (p + n > a.length) throw new FormatError('7z の目次が途中で切れています。');
  let v = 0;
  for (let i = 0; i < n; i++) v += a[p + i] * 2 ** (8 * i);
  if (n < 8) v += (first & (mask - 1)) * 2 ** (8 * n);
  return [v, p + n];
}
// リトルエンディアンの 8 バイトの数 (2^53 までは正しい)
const le64 = (dv: DataView, at: number) => dv.getUint32(at, true) + dv.getUint32(at + 4, true) * 2 ** 32;
/* 目次だけの小さな書庫を組み立てる。目次の場所が読めないとき・大きすぎるときは null (呼ぶ側は丸ごと読むかアイコンにする) */
export async function sevenzHeadOnly(blob: Blob, limit: number): Promise<Uint8Array | null> {
  if (blob.size < 32) return null;
  const sh = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  if (!isSevenz(sh)) return null;
  const sdv = new DataView(sh.buffer);
  const nho = le64(sdv, 12), nhs = le64(sdv, 20);
  const hAt = 32 + nho;
  if (!nhs || nhs > limit || hAt + nhs > blob.size) return null;
  const h = new Uint8Array(await blob.slice(hAt, hAt + nhs).arrayBuffer());
  if (crc32(h) !== sdv.getUint32(28, true)) return null;
  let packed = new Uint8Array(0), head = h;
  if (h[0] === 0x17) {   // EncodedHeader: [17][06 PackInfo][packPos][numPackStreams][09 Size][大きさ…][00]…
    if (h[1] !== 0x06) return null;
    const [packPos, p1] = szNumber(h, 2);
    const [num, p2] = szNumber(h, p1);
    if (num < 1 || num > 64 || h[p2] !== 0x09) return null;
    let q = p2 + 1, sum = 0;
    for (let i = 0; i < num; i++) { const [s, n] = szNumber(h, q); sum += s; q = n; }
    const at = 32 + packPos;
    if (sum > limit || at + sum > hAt) return null;
    packed = new Uint8Array(await blob.slice(at, at + sum).arrayBuffer());
    // packPos を 0 に書き換える (詰めた目次を頭のすぐ後ろに置くため)
    head = new Uint8Array(h.length - (p1 - 2) + 1);
    head.set(h.subarray(0, 2));
    head[2] = 0;
    head.set(h.subarray(p1), 3);
  } else if (h[0] !== 0x01) return null;
  const out = new Uint8Array(32 + packed.length + head.length);
  out.set(sh.subarray(0, 12));
  out.set(packed, 32);
  out.set(head, 32 + packed.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(12, packed.length, true); dv.setUint32(16, 0, true);
  dv.setUint32(20, head.length, true); dv.setUint32(24, 0, true);
  dv.setUint32(28, crc32(head), true);
  dv.setUint32(8, crc32(out.subarray(12, 32)), true);
  return out;
}
