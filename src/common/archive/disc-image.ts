// =================================================================================================
// 【追加 0.4843】CD・DVD・BD のイメージ (.iso・.udf) の目次と中身。作者の依頼 (2026-12-15、CD・DVD・BD のイメージファイルを開く)。
// 電子納品の媒体の形式 (電子納品運用ガイドライン): CD-R は ISO 9660 (レベル 1) → Joliet、DVD-R は UDF (UDF Bridge = UDF と ISO 9660 の両方)、
// BD-R は UDF 2.6 (UDF だけ。メタデータパーティションを使う)。
//   ・ISO 9660 (ECMA-119): 基本の名前 (8.3)・Joliet (UCS-2 の長い名前)・Rock Ridge (RRIP 1.12: NM・CE・CL・RE・SL・ZF)・複数の範囲に分けたファイル
//   ・UDF (ECMA-167 と OSTA UDF 1.02〜2.60): 種類 1 のパーティション・スペアリング (CD-RW・DVD-RW)・仮想 (VAT。追記で書いた CD-R・DVD-R)・
//     メタデータパーティション (UDF 2.5 以降。BD-R)、File Entry と Extended File Entry、short_ad・long_ad・埋め込み・割り付けの続き (AED)、間接の ICB
//   ・UDF と ISO 9660 の両方があるもの (UDF Bridge) は UDF を読む (読めなければ ISO 9660)。
// 中身は書庫のその範囲そのもの (圧縮が無い) なので、展開も写しもせず Blob.slice で渡す (イメージを丸ごと読まない。大きさの上限が要らない)。
// libarchive の iso9660 の読み取りを使わないのは、イメージを丸ごと WebAssembly のメモリーに読む形になる (DVD・BD の 4〜50 GB は入らない) のと、
// libarchive には UDF の読み取りが無い (3.8.11 の時点) ため。仕様書 (ECMA-119・ECMA-167・OSTA UDF 2.60) を読んで独自に書いた。画面に触らない。
// 【変更 0.9381】バイトをなめる所 (ディレクトリレコード・Rock Ridge の区域・UDF の目次・File Entry・割り付け記述子・日時) は rust/kernels の disc.rs に移した。
// 【変更 0.9752】目次を読む所は全部 rust/kernels の disc.rs に移した (見出しの見分け・たどり方・パーティションの対応・VAT・名前の文字・知らせの文。
// 0.9751 までの TypeScript を写したもの。前の版は tests/unit/ref/disc-image-ts.ts、同じ結果かは wasm-kernels-9381-disc が比べる)。
// ここに残すのは、イメージを読むこと (部品が求めた所を Blob.slice で読んで渡す) と、部品の返した数を DiscItem にすることだけ。
// discReader (小さな読みを塊でまとめる) は tar の目次 (common/archive/archive) が使う。
// =================================================================================================
import { FormatError, UserError } from '../errors';
import { DISC_DIR_BYTES, DISC_READ_CHUNK, DISC_READ_CHUNKS, DISC_SUSP_BYTES } from '../limits';
import { openKernels, takeF64, takeResult, withKernels } from '../wasm/kernels';   // 【追加 0.9381】【変更 0.9752】openKernels

/* 目次の 1 件。name は名前が Unicode で書かれたもの (Joliet・UDF)、raw は文字コードの分からないバイト列 (ISO 9660 の基本の名前・Rock Ridge。区切りは /) */
export interface DiscItem {
  name?: string; raw?: Uint8Array;
  dir: boolean;
  size: number;
  mtime?: number;
  /* 中身の範囲 (イメージの先頭からのバイト位置と長さ)。zero は記録されていない所 (0 で埋める) */
  extents?: { off: number; len: number; zero?: boolean }[];
  /* 中身が ICB に埋め込まれている小さなファイル */
  inline?: Uint8Array;
  bad?: string;
}
export interface DiscList { kind: 'udf' | 'joliet' | 'rockridge' | 'iso9660'; items: DiscItem[]; omitted: number; broken: number }   // ディスクイメージの一覧

export type Reader = (off: number, len: number) => Promise<Uint8Array>;   // 範囲を読む関数 (位置, 長さ)

/* 【追加 0.4941】小さな読み (ICB・フォルダの目次・Rock Ridge の続き) を 64 KB の塊でまとめて読み、最近の塊 (DISC_READ_CHUNKS 個) を覚える読み手。
 *  0.4843 は 1 回ずつ blob.slice().arrayBuffer() で読んだので、UDF のイメージでファイルごとの File Entry (2 KB) を 1 つずつ読み、
 *  Chrome では 1 回 0.5 ms ほどかかって 2 万件のイメージの目次に 10 秒かかった (速さのレビュー 8 巡目 1 回目の R1)。書き手は ICB を
 *  並べて書くので、塊で読めば読む回数が数十分の一になる。返すのは塊の一部の見え (写さない)。呼ぶ側は書き換えない */
export function discReader(blob: Blob, size = DISC_READ_CHUNK, keep = DISC_READ_CHUNKS): Reader {   // 【追加 0.4941】size・keep は塊の大きさと数 (archive の写しは 1 MB を 4 つ)
  const chunks = new Map<number, Promise<Uint8Array>>();
  const chunkOf = (c: number): Promise<Uint8Array> => {   // c 番目のまとまりを読む (最近使ったものは覚えておく)
    let p = chunks.get(c);
    if (p) { chunks.delete(c); chunks.set(c, p); return p; }   // 最近使った順に並べ直す
    const at = c * size;
    p = blob.slice(at, Math.min(blob.size, at + size)).arrayBuffer().then(b => new Uint8Array(b));
    p.catch(() => chunks.delete(c));
    chunks.set(c, p);
    if (chunks.size > keep) chunks.delete(chunks.keys().next().value as number);
    return p;
  };
  return async (off, len) => {
    if (off < 0 || len < 0 || off + len > blob.size) throw new FormatError('イメージの範囲の外を指しています (壊れているか、途中で切れています)。');
    const c = Math.floor(off / size);
    if (len <= size && Math.floor((off + len - 1) / size) === c) {
      const at = off - c * size;
      return (await chunkOf(c)).subarray(at, at + len);
    }
    return new Uint8Array(await blob.slice(off, off + len).arrayBuffer());
  };
}

/* 見出しから、ISO 9660 か UDF のイメージかを見る (先頭 64 KB 以降の区画 16〜)。【変更 0.9752】rust/kernels の disc_is_head */
export function isDiscImageHead(h: Uint8Array): boolean {
  return withKernels((k, put) => { const d = put(h); return k.disc_is_head(d.ptr, d.len); }) === 1;
}

const KINDS: DiscList['kind'][] = ['udf', 'joliet', 'rockridge', 'iso9660'];
const BAD = ['', 'リンク', '圧縮 (zisofs) は未対応', '未対応の種類 ', '大きさが壊れている', '範囲が読めない'];

/*
 * イメージの目次を読む。limit は件数の上限 (超えた分は omitted に数える)。
 * 【変更 0.9752】読むのは rust/kernels の disc.rs (disc_open・disc_step)。部品が読みたい位置と長さを返すので、Blob.slice で読んで渡す。
 * 部品はこの目次のために起こし (openKernels)、読み終えたら捨てる
 */
export async function discList(blob: Blob, limit: number): Promise<DiscList> {
  const k = openKernels();
  const fails: unknown[] = [];   // 読めなかったときの JS の例外 (部品には番号で知らせる)
  k.disc_open(blob.size, DISC_READ_CHUNK, DISC_READ_CHUNKS, limit, DISC_DIR_BYTES, DISC_SUSP_BYTES);
  for (;;) {
    const st = k.disc_step();
    if (st === 0) break;
    const v = takeF64(k);
    if (st === 2) {
      const msg = new TextDecoder().decode(takeResult(k));
      if (v[1]) throw fails[v[1] - 1];
      throw v[0] === 1 ? new UserError(msg) : new FormatError(msg);
    }
    let d: Uint8Array;
    try { d = new Uint8Array(await blob.slice(v[0], v[0] + v[1]).arrayBuffer()); } catch (e) { fails.push(e); k.disc_feed_fail(fails.length); continue; }
    const p = k.alloc8(d.length) >>> 0;
    new Uint8Array(k.memory.buffer, p, d.length).set(d);
    k.disc_feed(p, d.length);
    k.free8(p, d.length);
  }
  k.disc_items();
  const f = takeF64(k), b = takeResult(k);
  const u16 = new TextDecoder('utf-16le', { ignoreBOM: true }), u8 = new TextDecoder();
  const out: DiscList = { kind: KINDS[f[0]], items: [], omitted: f[1], broken: f[2] };
  let at = 5;
  for (let n = f[3]; n > 0; n--) {
    // 1 件: 名前の種類・位置・長さ、フォルダか、大きさ、日時、壊れの印・その数、埋め込みの位置・長さ、extents の鍵・範囲の数、範囲 (位置・長さ・0 か)
    const name = b.subarray(f[at + 1], f[at + 1] + f[at + 2]);
    const it = (f[at] ? { name: u16.decode(name) } : { raw: name.slice() }) as DiscItem;
    it.dir = f[at + 3] === 1;
    it.size = f[at + 4];
    it.mtime = Number.isNaN(f[at + 5]) ? undefined : f[at + 5];
    const bad = f[at + 6], badN = f[at + 7], ek = f[at + 10], ne = f[at + 11];
    if (f[at + 8] >= 0) it.inline = b.slice(f[at + 8], f[at + 8] + f[at + 9]);
    at += 12;
    if (ek) {
      const ex: { off: number; len: number; zero?: boolean }[] = [];
      for (let i = 0; i < ne; i++, at += 3) ex.push(f[at + 2] ? { off: 0, len: f[at + 1], zero: true } : { off: f[at], len: f[at + 1] });
      it.extents = ek === 1 ? ex : undefined;
    }
    if (bad) it.bad = BAD[bad] + (bad === 3 ? badN : '');
    out.items.push(it);
  }
  // 知らせ (UDF の読めなかったフォルダ・ファイルなど) は名前の後に続けて置いてある
  const lens = Array.from(f.subarray(at, at + f[4]));
  let wp = b.length - lens.reduce((a, x) => a + x, 0);
  for (const n of lens) { console.warn(u8.decode(b.subarray(wp, wp + n))); wp += n; }
  return out;
}
