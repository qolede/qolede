// =================================================================================================
// 【追加 0.1193】7z 書庫 (.7z) の目次と取り出し。改良計画 format-research-1206 のお勧め 3。
// 展開は rust/sevenz (zesven 3.2.0、MIT OR Apache-2.0、純 Rust) を WebAssembly にしたもの (npm run wasm -- --only sevenz)。
// 方式は LZMA・LZMA2・PPMd・BZip2・Deflate と BCJ・ARM などの前処理 (7-Zip の既定の作りはほぼすべて)。
// 暗号化 (AES-256) した書庫は開かない (合言葉の入力は ZIP だけ)。目次まで暗号化したものは目次も読めない。
// 書庫は丸ごと読む (上限 ARCHIVE_READ_BYTES)。ソリッド書庫は塊を前から順に 1 度だけ展開するので、中身は extract でまとめて取り出す。
// 部品の中で止まったら (panic・メモリー不足の trap) 次は起こし直す。画面に触らない。
// =================================================================================================
import { FormatError, UserError } from './errors';
import { ignored } from './ignore';
import sevenzWasmGz from '../vendor/sevenz/sevenz.wasm.gz.b64.txt?raw';
import { base64ToBytes } from './base64';   // 【追加 0.1241】

interface SevenzMod {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  open(n: number): number;
  extract_all(each: number, total: number): number;
  out_ptr(): number; out_len(): number; idx_ptr(): number; idx_len(): number;
  err_ptr(): number; err_len(): number;
  close(): void;
}
/** 目次の 1 件 (open の JSON の 1 行) */
export interface SevenzItem { name: string; size: number; dir: boolean; encrypted: boolean; mtime?: number }
/** 取り出した 1 件。why: 0 = 取れた、1 = 壊れている・未対応、2 = 1 件の上限を超えた、3 = 合計の上限を超えた */
export interface SevenzOut { index: number; data: Uint8Array; why: number }

const unpack = async (b64: string) => {
  const gz = base64ToBytes(b64);
  return new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
};
let modPromise: Promise<SevenzMod> | null = null;
function sevenzMod(): Promise<SevenzMod> {
  if (!modPromise) {
    modPromise = (async () => (await WebAssembly.instantiate(await unpack(sevenzWasmGz))).instance.exports as unknown as SevenzMod)();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}
// 部品は 1 つなので、同時に 2 つの書庫を扱わない (順番待ち)
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {
  const p = queue.then(f, f);
  queue = p.catch(e => ignored('前の書庫の失敗は、次の順番に持ち越さない (失敗は呼んだ側が受ける)', e));
  return p;
}
const errText = (m: SevenzMod) => {
  const p = m.err_ptr() >>> 0;
  return new TextDecoder().decode(new Uint8Array(m.memory.buffer).slice(p, p + m.err_len())).slice(0, 120);
};
async function load(m: SevenzMod, u8: Uint8Array): Promise<void> {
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
const trapped = (e: any): never => {
  if (e instanceof UserError || e instanceof FormatError) throw e;
  modPromise = null;   // 部品の中で止まった。次は起こし直す
  throw new FormatError('7z 書庫を展開できません (' + (e && e.message ? String(e.message).slice(0, 120) : String(e)) + ')。');
};

/** 書庫の頭が 7z か ('7z' BC AF 27 1C) */
export const isSevenz = (h: Uint8Array) => h.length >= 6 && h[0] === 0x37 && h[1] === 0x7A && h[2] === 0xBC && h[3] === 0xAF && h[4] === 0x27 && h[5] === 0x1C;

/** 目次を読む */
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

/** 中身を前から順にすべて取り出す (フォルダは除く)。each・total は 1 件・合計のバイト数の上限 */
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
