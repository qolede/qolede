// =================================================================================================
// 【追加 0.3503】Visio 2000〜2010 の .vsd・.vss・.vst (版 6 と 11) を、.vsdx と同じ模型 (model.ts の VDoc) にする。
//
// 【変更 0.10985】読み (ストリームの木・チャンクの木・置き方や線や塗りや文字の枠のセル・形の行と式・文字と書式の区切り・差し込みの値・
//   貼った画像の種類と BMP の頭・図形の木と重なりの順・スタイル・マスター・ページ・名前の一覧) は計算の部品 (rust/kernels の office/visio/doc.rs の
//   vsd_doc・vsd_doc_bytes) に移した。チャンクの中の値の位置は libvisio (MPL-2.0) の VSDParser・VSD6Parser を手がかりにした (コードは写していない)。
//   0.10984 までの TypeScript は tests/unit/ref/visio-10985/ (vsd.ts・vsd-stream.ts)。ここは部品の結果 (JSON) から模型の物を作るだけ。
// ・.vsdx と違い、図形が自分の形の一覧を持てばマスターの形は使わない (libvisio と同じ。geomOwn)。
// ・版 5 以前 (Visio 5) も読む (【変更】並びの違いは visio/doc.rs。版 1〜4 は見本が無く、読めなければ縮小画像)。
// =================================================================================================
import type { VDoc, VMaster, VPage, VRow, VSection, VShape, VStyle } from './model';
import { VISIO_MASTERS, VISIO_PAGES, VISIO_SHAPES, VISIO_VSD_BYTES, VISIO_VSD_CHUNKS, VISIO_VSD_POINTS, VISIO_VSD_STREAMS } from '../../common/limits';
import { takeResult, withKernels } from '../../common/wasm/kernels';

export interface VsdResult { doc: VDoc; notes: string[]; cut: boolean; version: number; }   // .vsd を読んだ結果

type Cells = [string, string][];   // セルの名前と値の組の並び
type Secs = [string, string, string, Cells, [string, string, Cells][]][];   // 部品の返す節の並び
type ShapeRow = [number, string, number | null, number | null, number | null, number | null, number | null, Cells, Secs,   // 部品の返す図形 1 つ
  [string, string, string][] | null, number[], [number, number, string] | null, 0 | 1, string[] | null];
interface Raw {   // 部品の返す全体
  err?: 'range' | 'error'; msg?: string;
  v: number; colors: string[]; fonts: [number, string][];
  styles: [number, number | null, number | null, number | null, Cells, Secs][];
  shapes: ShapeRow[]; masters: [number, string, number[], [number, number][], 0 | 1, [number, number]?][];
  pages: [number, string, boolean, number | null, Cells, Secs, number[]][];
  notes: string[]; cut: boolean;
}
const cellsOf = (c: Cells) => new Map(c);   // セルの組を表にする
const secsOf = (s: Secs) => new Map(s.map(([k, n, ix, cells, rows]): [string, VSection] =>   // 節の並びを表にする
  [k, { n, ix, del: false, cells: cellsOf(cells), rows: new Map(rows.map(([rk, t, rc]): [string, VRow] => [rk, { t, del: false, cells: cellsOf(rc) }])) }]));

/* VisioDocument ストリームを読む */
export function readVsd(bytes: Uint8Array): VsdResult {
  const [r, foreign] = withKernels((k, put) => {
    const d = put(bytes);
    const lims = put(new Uint8Array(Float64Array.of(VISIO_VSD_STREAMS, VISIO_VSD_BYTES, VISIO_VSD_CHUNKS, VISIO_VSD_POINTS, VISIO_SHAPES, VISIO_MASTERS, VISIO_PAGES).buffer));
    k.vsd_doc(d.ptr, d.len, lims.ptr);
    const json = JSON.parse(new TextDecoder().decode(takeResult(k))) as Raw;
    k.vsd_doc_bytes();
    return [json, takeResult(k)] as const;
  });
  if (r.err === 'range') throw new RangeError(r.msg);
  if (r.err) throw new Error(r.msg);
  const shapes: VShape[] = r.shapes.map(([id, type, master, masterShape, lineStyle, fillStyle, textStyle, cells, secs, text, , fo]) => ({
    id, type, master, masterShape, lineStyle, fillStyle, textStyle, cells: cellsOf(cells), sections: secsOf(secs),
    text: text ? text.map(([t, cp, pp]) => ({ text: t, cp, pp })) : null, children: [],
    foreign: fo ? { bytes: foreign.subarray(fo[0], fo[0] + fo[1]), kind: fo[2] } : null,
  }));
  r.shapes.forEach((s, i) => {
    shapes[i].children = s[10].map(c => shapes[c]);
    if (s[12]) shapes[i].geomOwn = true;
    if (s[13]) shapes[i].fields = s[13];
  });
  const doc: VDoc = { pages: [], masters: new Map(), styles: new Map(), colors: r.colors, fonts: new Map(r.fonts), theme: null };
  for (const [id, lineStyle, fillStyle, textStyle, cells, secs] of r.styles) {
    const st: VStyle = { id, lineStyle, fillStyle, textStyle, cells: cellsOf(cells), sections: secsOf(secs) };
    doc.styles.set(id, st);
  }
  for (const [id, name, top, byId, hidden, icon] of r.masters) {
    const vm: VMaster = { id, name, shapes: top.map(i => shapes[i]), byId: new Map(byId.map(([sid, i]) => [sid, shapes[i]])) };
    if (hidden) vm.hidden = true;
    if (icon) vm.icon = foreign.subarray(icon[0], icon[0] + icon[1]);
    doc.masters.set(id, vm);
  }
  for (const [id, name, background, backPage, cells, secs, top] of r.pages) {
    const page: VPage = { id, name, background, backPage, cells: cellsOf(cells), sections: secsOf(secs), shapes: top.map(i => shapes[i]) };
    doc.pages.push(page);
  }
  const notes = r.notes;
  if (r.cut) notes.push('図形が多いため、' + VISIO_SHAPES.toLocaleString('ja-JP') + ' 個までを読みました。');
  return { doc, notes, cut: r.cut, version: r.v };
}
