// =================================================================================================
// 【追加 0.9471】写真の Exif の読みを計算の芯 (rust/kernels の exif.rs) で行う所 (作者の依頼「EXIF に関係する処理を Rust/WebAssembly
// に移す」2026-12-18)。0.9462 までは formats/image/exif・delivery/photo-auth・common/photo-check・formats/image/jpeg-fallback が
// それぞれ TypeScript で IFD をたどっていた (控えは tests/unit/ref/exif-ts.ts。同じ結果かは wasm-kernels-9471.test.ts)。
// 【第 2 段】項目の名前・表示の文字・GPS の計算も部品。ここに残したのは、部品が頼む文字の欄の復号 (UTF-8・Shift_JIS の見分けは
// ブラウザの TextDecoder を使うため) と受け渡しだけ。Exif の読み方・出し方を直すときは exif.rs だけを直す。
// 部品の中で止まった (trap) ときは「Exif が無い」と同じに扱う (前の TypeScript も壊れた写真は Exif なしにしていた)。
// =================================================================================================
import { withKernels } from './kernels';
import { decodeShortText } from './text-encoding';

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });   // 部品が作った文字 (UTF-8) を読む。BOM は部品が扱ったので残す
const utf8Exif = new TextDecoder('utf-8');                     // 型 129 (Exif 3.0 の UTF-8) の欄
const enc = new TextEncoder();
/** 1 バイト 1 文字 (長い欄でも引数の数の上限に当たらないよう区切って) */
function latin1(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}
/** Exif の文字の欄を復号して前後の空白を除く (ASCII だけの欄は部品が作るので来ない)。kind 1 = ASCII の外のバイトのある型 2 (UTF-8 → Shift_JIS の順に読んでみる。
 *  【追加 0.952】日本のソフトが作成者・著作権などに書く。【変更 0.2501】短い Shift_JIS の半角カナを UTF-8 の欧文字と読まない)、2 = 型 129 (UTF-8) */
function exifText(kind: number, b: Uint8Array): string {
  if (kind === 2) return utf8Exif.decode(b).trim();
  if (kind === 1) { const t = decodeShortText(b); if (t !== null) return t.trim(); }
  return latin1(b).trim();
}

/** 写真 (JPEG か、先頭が TIFF の頭のもの) の Exif の項目 (名前 → 表示の値。属性の欄などに出す形)。Exif が無い・読めなければ null。
 *  読み方・名前・表示の文字はすべて部品 (exif.rs の exif_read・exif_finish)。ここは部品が頼む文字の復号だけ */
export function exifFields(bytes: Uint8Array, isTiff: boolean): Record<string, unknown> | null {
  try {
    return withKernels((k, put) => {
      const p = put(bytes);
      const n = k.exif_read(p.ptr, p.len, isTiff ? 1 : 0) >>> 0;
      if (n === 0xFFFFFFFF) return null;
      const r = new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0).slice();
      k.result_clear();
      const dv = new DataView(r.buffer), parts: Uint8Array[] = [];
      let o = 0, total = 0;
      for (let i = 0; i < n; i++) {
        const kind = r[o], len = dv.getUint32(o + 1, true);
        const t = enc.encode(exifText(kind, r.subarray(o + 5, o + 5 + len)));
        o += 5 + len;
        const head = new Uint8Array(4);
        new DataView(head.buffer).setUint32(0, t.length, true);
        parts.push(head, t);
        total += 4 + t.length;
      }
      const all = new Uint8Array(total);
      for (let i = 0, at = 0; i < parts.length; at += parts[i].length, i++) all.set(parts[i], at);
      const q = put(all);
      if (k.exif_finish(q.ptr, q.len) !== 0) return null;
      const json = utf8.decode(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0));
      k.result_clear();
      return JSON.parse(json) as Record<string, unknown>;
    });
  } catch {
    return null;
  }
}

/** APP1 の区画 1 つ (「Exif\0\0」から) の撮影日時・その秒の端のバイト列 (型 2 のものだけ)、ソフトウェアの文字、向き。
 *  Exif の区画でなければ 'skip' (呼ぶ側は次の区画を見る)、部品が止まったら null */
export function exifRawOf(seg: Uint8Array): { dto: Uint8Array | null; sub: Uint8Array | null; software: string; orient: number } | 'skip' | null {
  try {
    return withKernels((k, put) => {
      const p = put(seg);
      if (k.exif_raw(p.ptr, p.len) !== 0) return 'skip' as const;
      const r = new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0).slice();
      k.result_clear();
      const dv = new DataView(r.buffer);
      let o = 0;
      const next = () => {   // 次の文字を取り出す (長さが負なら null)
        const n = dv.getInt32(o, true);
        o += 4;
        if (n < 0) return null;
        const s = r.slice(o, o + n);
        o += n;
        return s;
      };
      const dto = next(), sub = next(), sw = next();
      return { dto, sub, software: sw ? utf8.decode(sw) : '', orient: dv.getUint16(o, true) };
    });
  } catch {
    return null;
  }
}

/** APP1 の区画 1 つの撮影日時 (DateTimeOriginal) の日「CCYY-MM-DD」。無ければ null */
export function exifDateOfSeg(seg: Uint8Array): string | null {
  try {
    return withKernels((k, put) => {
      const p = put(seg);
      if (k.exif_date(p.ptr, p.len) !== 0) return null;
      const r = new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0);
      const s = String.fromCharCode(...r);
      k.result_clear();
      return s;
    });
  } catch {
    return null;
  }
}

/** Exif の TIFF の頭 (「Exif\0\0」の後) から IFD0 の向き (Orientation) の値。無ければ 0 */
export function exifOrientOf(t: Uint8Array): number {
  try {
    return withKernels((k, put) => { const p = put(t); return k.exif_orient(p.ptr, p.len) >>> 0; });
  } catch {
    return 0;
  }
}
