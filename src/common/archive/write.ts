// 【追加 0.3471】ZIP を書く (圧縮しない「格納」だけ)。ほかの分野を import しない (crc32・reader-context・kernels だけ)。
//   ・名前は UTF-8 (汎用フラグのビット 11)。Windows 7 以降のエクスプローラー・7-Zip・Lhaplus などが読める。
//   ・大きなファイルは中身を写さず、Blob の部品としてつなぐ (検査用の書類の抜き出し、delivery/extract-files)。
//     CRC は先に少しずつ読んで計算する (zipCrcOf)。
//   ・ZIP64 は書かない。全体が 4 GB 近く・65,535 件を超えるときは zipFits が false を返し、使う側が絞ってもらう。
//   ・【変更 0.10711】見出し・中央の一覧・終わりの記録を組むのと DOS の日時を詰めるのは rust/kernels/src/zip_write.rs。0.10601 までの
//     TypeScript は tests/unit/ref/zip-write-ts.ts (試験 wasm-kernels-10711 が比べる)。
//   ・0.3470 までは office-core/ooxml/flat-opc の partsToZip が同じ見出しを自分で組んでいた (バイトは同じ)。
import { crc32, crc32Next } from './crc32';
import { streamBytes } from '../reader-context';
import { takeResult, withKernels } from '../wasm/kernels';

export const ZIP_WRITE_MAX_ENTRIES = 0xFFFF;
export const ZIP_WRITE_MAX_BYTES = 0xFFFFFFFF - 0x1000000;   // 見出しと中央の一覧の分 (16 MB) を残す

export interface ZipWriteEntry {   // 書庫に入れるファイル 1 つ
  name: string;
  data: Uint8Array | Blob;
  crc: number;
  /* 更新日時 (ミリ秒)。無ければ 0 (1980 年より前と同じ扱いで、日時の欄は 0) */
  mtime?: number;
}

/* 日時を DOS の形 (時刻・日付の 16 ビットずつ) に。1980〜2107 年の外は 0。【変更 0.10711】地方時にするのは Date、詰めるのは Rust の zip_dos */
export function dosDateTime(ms: number | undefined): [number, number] {
  if (!ms) return [0, 0];
  const d = new Date(ms);
  const v = withKernels(k => k.zip_dos(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds())) >>> 0;
  return [v & 0xFFFF, v >>> 16];
}

/* 件数と大きさが ZIP64 なしで書けるか */
export function zipFits(count: number, bytes: number): boolean {
  return count <= ZIP_WRITE_MAX_ENTRIES && bytes <= ZIP_WRITE_MAX_BYTES;
}

/* ZIP の部品 (ローカルの見出し・中身・…・中央の一覧と終わりの記録) を並べる。【変更 0.10711】見出しと一覧は Rust の zip_heads が組み、
 *  ここは見出しの間に中身を挟むだけ (0.10601 までは中央の一覧を項目ごとの部品にしていた。つないだバイトは同じ) */
export function zipParts(entries: ZipWriteEntry[]): (Uint8Array | Blob)[] {
  const enc = new TextEncoder();
  const nms = entries.map(f => enc.encode(f.name));
  const names = new Uint8Array(nms.reduce((s, b) => s + b.length, 0));
  const meta = new Float64Array(entries.length * 5);
  let at = 0;
  entries.forEach((f, i) => {
    names.set(nms[i]!, at); at += nms[i]!.length;
    const [tm, dt] = dosDateTime(f.mtime);
    meta.set([nms[i]!.length, f.data instanceof Uint8Array ? f.data.length : f.data.size, f.crc, tm, dt], i * 5);
  });
  const { heads, starts } = withKernels((k, put) => {
    const nm = put(names), m = put(new Uint8Array(meta.buffer));
    k.zip_heads(nm.ptr, nm.len, m.ptr, entries.length);
    const st = new Int32Array(k.memory.buffer, k.i32_ptr() >>> 0, k.i32_len() >>> 0).slice();
    k.i32_free();
    return { heads: takeResult(k), starts: st };
  });
  const out: (Uint8Array | Blob)[] = [];
  entries.forEach((f, i) => { out.push(heads.subarray(starts[i]!, starts[i + 1]!), f.data); });
  out.push(heads.subarray(starts[entries.length]!));
  return out;
}

/* 中身がすべて手元にあるときの ZIP (バイト列) */
export function zipStored(files: { name: string; data: Uint8Array; mtime?: number }[]): Uint8Array {
  const parts = zipParts(files.map(f => ({ name: f.name, data: f.data, crc: crc32(f.data), mtime: f.mtime }))) as Uint8Array[];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const x of parts) { out.set(x, p); p += x.length; }
  return out;
}

/* Blob の CRC-32 を少しずつ読んで計算する (common/reader-context の streamBytes)。onBytes で読んだ量を知らせる。stop() が真になったら null */
export async function zipCrcOf(b: Blob, onBytes?: (n: number) => void, stop?: () => boolean): Promise<number | null> {
  let c = 0;
  const ok = await streamBytes(b, v => { c = crc32Next(c, v); if (onBytes) onBytes(v.length); }, { after: () => !(stop && stop()) });
  return ok ? c : null;
}
