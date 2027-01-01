// 【追加 0.3484】DrawingML の形の計算 (ECMA-376 第 1 部 20.1.9 の調整値 avLst・計算式 gdLst・経路 pathLst)。
// 【変更 0.9992】計算 (既定図形 187 種の定義と式・自由曲線・定義に無い名前の予備の四角) は rust/kernels/src/office/common/dml_geom.rs の dml_geom。
//   定義は rust/kernels/src/office/common/preset_shapes.txt (ECMA-376 第 1 部 附属書 D の presetShapeDefinitions.xml を縮めたもの。元の XML は LibreOffice
//   と Apache POI が同じものを持つ。手で直さない)。
//   0.9991 までの TypeScript は tests/unit/ref/dml-geom-ts.ts・preset-shapes-ts.ts・dml-shape-geom-ts.ts
import { takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';

/* 経路 1 本 (fill: norm・none・lighten・lightenLess・darken・darkenLess、stroke: 線を引くか、evenodd: 穴の塗り方) */
export interface GeomPart { d: string; fill: string; stroke: boolean; evenodd?: boolean; }

// 【変更 0.10671】図形の prstGeom・custGeom の要素を形の記述にするのは rust/kernels/src/office/common/dml_geom.rs の geom_text (図の読み dml_node の中)。
//   0.10631 までの geomText・shapeParts は tests/unit/ref/dml-geom-text-ts.ts。ここに残すのは形の記述から経路を作る入口と名前の一覧 (試験用)
/* 形の記述 (記録は U+0002、欄は U+0001、U+0003 だけの欄は null) を経路にする */
export function geomParts(text: string, w: number, h: number): GeomPart[] {
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.dml_geom(t.ptr, text.length, w, h);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as GeomPart[];
  });
}
/* 既定図形の名前の一覧 (試験用) */
export function presetNames(): string[] {
  return withKernels(k => { k.dml_geom_names(); return new TextDecoder().decode(takeResult(k)).split('\n'); });
}
