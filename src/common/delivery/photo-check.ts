// =================================================================================================
// 【追加 0.1062】写真の確かめ (他の電子納品ビューアにある機能_1011 の B2、通しの実装計画の #12c)。簡易整合確認の続きとして、
// PHOTO.XML に書かれた写真 1 枚ずつについて、写真ファイルの中身 (Exif の撮影日時・画素数・中身の同じもの) と管理項目を突き合わせる。
// ほかの検査ソフト・県のチェックソフトが見ている観点のうち、要領の決まりから言えるものだけ:
//   1. PHOTO.XML の撮影年月日と、写真の Exif の撮影日時 (DateTimeOriginal) の日が違う (注意)
//   2. 撮影年月日が工期 (INDEX_C の工期開始日〜工期終了日、業務なら履行期間) の外 (注意)。着手前及び完成写真は、工期の前でも言わない
//   3. Exif の撮影日時が無い写真 (知らせ。まとめて 1 件)
//   4. 画素数が目安 (写真管理基準の「100万〜300万画素程度」) を大きく外れる写真 (注意。まとめて 1 件)。
//      カメラの「100万」「300万」の設定 (1280×960・2048×1536 など) を外れと言わないように、95 万画素未満・320 万画素超を外れとする
//   5. 中身が同じ写真 (SHA-256 が同じ。大きさの同じものだけ計算する) (注意)
//   6. 写真区分が写真管理基準の 9 つの区分に無い (注意。工事 (INDEX_C) だけ)
//   7. 【追加 0.1070】電子小黒板の記入内容 (写真の XMP。common/chalkboard) と PHOTO.XML の工種・種別・細別・撮影箇所などが違う (注意)
// 画面に触らない。写真のバイト列を読むのは呼ぶ側 (app/delivery/spec-check-view)。
// =================================================================================================
// 【変更 0.11946】確かめの中身は rust/kernels の photo_check.rs (0.11945 までの TypeScript は tests/unit/ref/small-11946/photo-check.ts、
//   同じ結果かは wasm-kernels-11946 が比べる)。ここは渡して受け取るだけ。
import { BOARD_COMPARE } from './chalkboard';
import { takeResult, withKernels, type KernelsExports, type Placed } from '../wasm/kernels';
import { DiffArgs } from './office-diff';
import { packU16, type SpecFinding, type SpecXml } from './spec-check';

/* PHOTO.XML に書かれた写真 1 枚 (path は成果品の中の格納パス。無ければ null) と、読んだ写真の中身 */
export interface SpecPhoto {
  xml: string;               // PHOTO.XML の格納パス
  name: string;              // 写真ファイル名 (PHOTO.XML に書かれたまま)
  path: string | null;       // 写真の格納パス (見つからなければ null。無いことは簡易整合確認の本体が言う)
  date: string;              // 撮影年月日
  division: string;          // 写真区分
  start: string; end: string;   // 工期 (履行期間)。分からなければ ''
  construction: boolean;     // 工事 (INDEX_C) の成果品か
  exifDate?: string | null;  // Exif の撮影日 (CCYY-MM-DD)。読んでいなければ undefined、無ければ null
  w?: number; h?: number;    // 画素数 (読めなければ undefined)
  size?: number;             // ファイルの大きさ (バイト)
  hash?: string;             // SHA-256 (大きさの同じ写真があるときだけ)
  terms?: Record<string, string>;        // 【追加 0.1070】PHOTO.XML の工種・撮影箇所など (chalkboard の BOARD_COMPARE の項目)
  board?: Record<string, string> | null; // 【追加 0.1070】写真の中の小黒板の記入内容 (無ければ null)
}

const json = <T>(f: (k: KernelsExports, put: (b: Uint8Array) => Placed) => void): T => withKernels((k, put) => { f(k, put); return JSON.parse(new TextDecoder().decode(takeResult(k))) as T; });   // 部品を呼び、結果の JSON を値にする

/* 成果品の PHOTO.XML から、確かめる写真の並び (写真の中身はまだ読まない) */
export function photoPlan(files: string[], xmls: SpecXml[]): SpecPhoto[] {
  const want = xmls.filter(x => /(^|\/)(INDEX_[CD]|PHOTO)\.XML$/i.test(x.path));
  if (!want.length) return [];
  return json((k, put) => {
    const f = put(packU16(files)), x = put(packU16(want.flatMap(x => [x.path, x.text])));
    k.photo_plan(f.ptr, f.len / 2, x.ptr, x.len / 2);
  });
}

/* JPEG の頭から、Exif の撮影日 (CCYY-MM-DD。無ければ null)・画素数・小黒板の記入内容を読む。JPEG でなければ null。
 *  more: 頭だけでは SOF (画素数) まで届かなかった (呼ぶ側はもっと長く読んで呼び直す) */
export function jpegFacts(u8: Uint8Array): { exifDate: string | null; w?: number; h?: number; more?: boolean; board?: Record<string, string> | null } | null {
  const r = json<{ exifDate: string | null; w?: number; h?: number; more?: boolean; terms?: [string, string][] } | null>((k, put) => { const d = put(u8); k.jpeg_facts(d.ptr, d.len); });
  if (!r?.terms) return r;
  const { terms, ...o } = r;
  return { ...o, board: Object.fromEntries(terms) };
}

/* 読んだ写真の中身と管理項目から指摘を作る */
export function photoSpecFindings(photos: SpecPhoto[]): SpecFinding[] {
  const g = new DiffArgs().num(photos.length);
  const items = (t: Record<string, string> | null | undefined) => { g.num(t ? 1 : 0); if (t) for (const n of BOARD_COMPARE) g.str(t[n] || ''); };   // 黒板の項目 1 組を足す (無ければ 0 だけ)
  for (const p of photos) {
    g.str(p.xml).str(p.name).str(p.path).str(p.date).str(p.division).str(p.start).str(p.end).num(p.construction ? 1 : 0);
    g.num(p.exifDate === undefined ? 0 : p.exifDate === null ? 1 : 2).str(p.exifDate || '').num(p.w || 0).num(p.h || 0).str(p.hash || null);
    items(p.terms);
    items(p.board);
  }
  return g.json((k, ...v) => k.photo_findings(...v));
}
