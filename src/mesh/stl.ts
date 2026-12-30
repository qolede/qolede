/*! 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/stl.ts を写した。 */
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// STL の読み取り (ASCII とバイナリ)。ほかのコードを見ずに、公開されている形式の説明
// (3D Systems の「StereoLithography Interface Specification」1989/1995、広く出回っている) と見本の調べから書いた。
// STL には単位も上の向きも無い: Z が上とみなし (3D 印刷の慣習)、単位は推し量る (guessUnits を見る)。

import { GeomBuilder, MeshError, decodeText, guessUnits, DEFAULT_GREY, type MeshResult, type Progress } from './common';
import { takeF64, takeResult, utf16Bytes, withKernels } from '../common/wasm/kernels';

// 【変更 0.10978】文字か 2 進かの見分け・2 進の見出し (三角形の数・見出しの文字・単位・COLOR=)・面の色の組分け・文字の STL の行の読みは
//   部品 (rust/kernels の mesh_stl.rs の stl_sniff・stl_plan・stl_ascii) が行う。ここは返った手順で形 (GeomBuilder) を作るだけ。
//   0.10977 までの TypeScript は tests/unit/ref/mesh-10978/stl.ts
type StlPlan = { err?: string; ascii: number; n: number; warns: string[]; header?: string; trap?: number; unit?: 'mm' | 'cm' | 'm' | 'in'; el: string; use: number;
  groups: [number, number, [number, number, number] | null][] };

export function sniffStl(bytes: Uint8Array): boolean {   // 中身が STL か
  return withKernels((k, put) => { const d = put(bytes); return k.stl_sniff(d.ptr, d.len); }) === 1;
}

// STL を読む (文字か 2 進かを見分ける)
export async function readStl(bytes: Uint8Array, onProgress?: Progress): Promise<MeshResult> {
  const t0 = Date.now();
  const gb = new GeomBuilder();
  const info: Record<string, string | number> = { format: 'STL' };
  const [plan, pos] = withKernels((k, put) => { const d = put(bytes); k.stl_plan(d.ptr, d.len); const r = JSON.parse(new TextDecoder().decode(takeResult(k))) as StlPlan; return [r, takeF64(k)] as const; });
  if (plan.err) throw new MeshError('not-format', plan.err);
  let unitHint: 'mm' | 'm' | 'cm' | 'in' | null = null;
  if (plan.ascii) {
    info.variant = 'ascii';
    readAscii(bytes, gb, onProgress, info);
  } else {
    for (const w of plan.warns) gb.warn(w);
    info.variant = 'binary';
    if (plan.header !== undefined) info.header = plan.header;
    if (plan.trap) info.headerTrap = 'binary file whose header starts with "solid"';
    if (plan.unit) unitHint = plan.unit;
    readBinary(bytes, plan, pos, gb, onProgress);
  }
  const ext = gb.extents();
  const u = guessUnits(ext, unitHint, 20);
  info.units = u.unit;
  info.unitAssumption = u.why;
  info.upAxis = 'Z (assumed; STL has no axis information)';
  if (!unitHint && u.why) gb.warn(`STL は単位を持たないので、${u.why}`);   // 【変更 0.5541】形が無ければ出さない
  const geometry = gb.finish({ postScale: u.scale });
  geometry.stats.ms = Date.now() - t0;
  info.triangles = geometry.stats.triangles;
  // 【削除 0.5541】三角形が無いときの英語の知らせ 'No triangles found'。表示の側が「面にできる形がありませんでした」と出していて、英語の文が並んで出た
  return { kind: '3d', geometry, info };
}

// 2 進の STL を足す (色は SolidView と Materialise の 2 つの書き方。組分けは部品の stl_plan、pos は組の順の三角形の頂点)
function readBinary(bytes: Uint8Array, plan: StlPlan, pos: Float64Array, gb: GeomBuilder, onProgress?: Progress) {
  const el = gb.element({ name: plan.el, className: 'StlSolid', categoryName: 'STL' });
  if (!plan.use) {
    // 【変更 0.9791】三角形の頂点を Float32Array に読んでから addMesh に渡す所を、計算の部品が記録から直に読むように (GeomBuilder.addStlBinary)
    const bi = gb.bucket('default', { name: 'STL', color: DEFAULT_GREY, schema: 'STL' });
    gb.addStlBinary(el, bi, bytes, plan.n, onProgress);
    return;
  }
  let at = 0;
  for (const [key, ntri, color] of plan.groups) {
    const bi = gb.bucket('c' + key, { name: key >= 0 ? `STL colour ${key}` : 'STL', color: color ?? DEFAULT_GREY, schema: 'STL face colour' });
    gb.addMesh(el, bi, Float32Array.from(pos.subarray(at, at + ntri * 9)), null, null, null);
    at += ntri * 9;
  }
}

// 文字の STL を読む (solid・facet・vertex の行。行の読みは部品の stl_ascii、ここは手順で形を作る)
function readAscii(bytes: Uint8Array, gb: GeomBuilder, onProgress: Progress | undefined, info: Record<string, string | number>) {
  const text = decodeText(bytes);
  const bi = gb.bucket('default', { name: 'STL', color: DEFAULT_GREY, schema: 'STL' });
  const [r, ops] = withKernels((k, put) => { const d = put(utf16Bytes(text)); k.stl_ascii(d.ptr, d.len >>> 1); const j = JSON.parse(new TextDecoder().decode(takeResult(k))) as { names: string[]; solids: number; bad: number }; return [j, takeF64(k)] as const; });
  let el = -1;
  for (let i = 0; i < ops.length;) {
    const op = ops[i++];
    if (op === 1) el = gb.element({ name: r.names[ops[i++]], className: 'StlSolid', categoryName: 'STL' });
    else if (op === 2) { const n = ops[i++]; if (el > 0 && n) gb.addMesh(el, bi, Array.from(ops.subarray(i, i + n)), null, null, null); i += n; }
    else if (op === 3) { if (el < 0) el = gb.element({ name: 'STL solid', className: 'StlSolid', categoryName: 'STL' }); }
    else if (op === 4) { const at = ops[i++]; onProgress?.('facets', at / text.length); }
  }
  info.solids = r.solids;
  if (r.bad) gb.warn(`壊れた頂点・面の行 ${r.bad} 行を読み飛ばしました`);
}
