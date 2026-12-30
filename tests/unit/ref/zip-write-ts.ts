// 【追加 0.10711】0.10601 までの ZIP の書き出し (src/common/zip-write.ts) を凍結した (rust/kernels/src/zip_write.rs の zip_heads・zip_dos に移した前の版)。
// import の位置だけ直した。直さない。
// 【追加 0.3471】ZIP を書く (圧縮しない「格納」だけ)。ほかの分野を import しない (crc32・reader-context だけ)。
//   ・名前は UTF-8 (汎用フラグのビット 11)。Windows 7 以降のエクスプローラー・7-Zip・Lhaplus などが読める。
//   ・大きなファイルは中身を写さず、Blob の部品としてつなぐ (検査用の書類の抜き出し、delivery/extract-files)。
//     CRC は先に少しずつ読んで計算する (zipCrcOf)。
//   ・ZIP64 は書かない。全体が 4 GB 近く・65,535 件を超えるときは zipFits が false を返し、使う側が絞ってもらう。
//   ・0.3470 までは office-core/ooxml/flat-opc の partsToZip が同じ見出しを自分で組んでいた (バイトは同じ)。
import { crc32, crc32Next } from '../../../src/common/archive/crc32';
import { streamBytes } from '../../../src/common/reader-context';

export const ZIP_WRITE_MAX_ENTRIES = 0xFFFF;
export const ZIP_WRITE_MAX_BYTES = 0xFFFFFFFF - 0x1000000;   // 見出しと中央の一覧の分 (16 MB) を残す

export interface ZipWriteEntry {
  name: string;
  data: Uint8Array | Blob;
  crc: number;
  /** 更新日時 (ミリ秒)。無ければ 0 (1980 年より前と同じ扱いで、日時の欄は 0) */
  mtime?: number;
}

/** 日時を DOS の形 (時刻・日付の 16 ビットずつ) に。1980〜2107 年の外は 0 */
export function dosDateTime(ms: number | undefined): [number, number] {
  if (!ms) return [0, 0];
  const d = new Date(ms);
  const y = d.getFullYear();
  if (!(y >= 1980 && y <= 2107)) return [0, 0];
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

/** 件数と大きさが ZIP64 なしで書けるか */
export function zipFits(count: number, bytes: number): boolean {
  return count <= ZIP_WRITE_MAX_ENTRIES && bytes <= ZIP_WRITE_MAX_BYTES;
}

/** ZIP の部品 (ローカルの見出し・中身・中央の一覧・終わりの記録) を並べる */
export function zipParts(entries: ZipWriteEntry[]): (Uint8Array | Blob)[] {
  const enc = new TextEncoder();
  const local: (Uint8Array | Blob)[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const f of entries) {
    const nm = enc.encode(f.name), n = f.data instanceof Uint8Array ? f.data.length : f.data.size;
    const [tm, dt] = dosDateTime(f.mtime);
    const h = new Uint8Array(30 + nm.length), hv = new DataView(h.buffer);
    hv.setUint32(0, 0x04034b50, true); hv.setUint16(4, 20, true); hv.setUint16(6, 0x0800, true);   // UTF-8 の名前
    hv.setUint16(10, tm, true); hv.setUint16(12, dt, true);
    hv.setUint32(14, f.crc >>> 0, true); hv.setUint32(18, n, true); hv.setUint32(22, n, true); hv.setUint16(26, nm.length, true);
    h.set(nm, 30);
    const c = new Uint8Array(46 + nm.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(12, tm, true); cv.setUint16(14, dt, true);
    cv.setUint32(16, f.crc >>> 0, true); cv.setUint32(20, n, true); cv.setUint32(24, n, true); cv.setUint16(28, nm.length, true); cv.setUint32(42, off, true);
    c.set(nm, 46);
    local.push(h, f.data); central.push(c);
    off += h.length + n;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(0, 0x06054b50, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
  return [...local, ...central, e];
}

/** 中身がすべて手元にあるときの ZIP (バイト列) */
export function zipStored(files: { name: string; data: Uint8Array; mtime?: number }[]): Uint8Array {
  const parts = zipParts(files.map(f => ({ name: f.name, data: f.data, crc: crc32(f.data), mtime: f.mtime }))) as Uint8Array[];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const x of parts) { out.set(x, p); p += x.length; }
  return out;
}

/** Blob の CRC-32 を少しずつ読んで計算する (common/reader-context の streamBytes)。onBytes で読んだ量を知らせる。stop() が真になったら null */
export async function zipCrcOf(b: Blob, onBytes?: (n: number) => void, stop?: () => boolean): Promise<number | null> {
  let c = 0;
  const ok = await streamBytes(b, v => { c = crc32Next(c, v); if (onBytes) onBytes(v.length); }, { after: () => !(stop && stop()) });
  return ok ? c : null;
}
