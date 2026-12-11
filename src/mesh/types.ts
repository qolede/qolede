// 【追加 0.1168】3D メッシュの読み取り結果の型。ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File) の src/rvt/types.ts から、メッシュの読み取りが使う所だけを写した。
export type BBox3 = { min: [number, number, number]; max: [number, number, number] };

export interface GeomBucket {
  category: number | null;
  categoryName: string | null;
  color: [number, number, number];          // 0..1, material colour if decoded, else category default
  opacity?: number;                           // optional extra: < 1 for glass / transparent materials
  materialId?: number | null;                 // MaterialElem id (RvtGeometry.materials) or null (category default colour)
  positions: Float32Array;                    // xyz, metres
  normals: Float32Array;
  indices: Uint32Array;
  ranges: Array<{ elementId: number; start: number; count: number }>;   // start/count in indices
  uvs?: Float32Array;                         // 【追加 0.2062】テクスチャーの座標 (頂点ごとに u・v。v は画像の上が 0 の向き = glTF の決まり)
  texture?: number;                           // 【追加 0.2062】RvtGeometry.textures の番号
}

/**
 * 【追加 0.2062】面に貼る画像 (テクスチャー)。中身 (bytes) があればそれ、無ければ name を同じフォルダから探す (本体の側で)。
 * wrap: 端の扱い (横・縦。WebGL の数: 10497 繰り返す (既定)・33071 端で止める・33648 折り返して繰り返す)。
 * cut: 画像の透明な所 (α < 0.5) を描かない (glTF の alphaMode が MASK・BLEND のとき)
 */
export interface MeshTexture { name?: string; bytes?: Uint8Array; mime?: string; wrap?: [number, number]; cut?: boolean }

export interface GeomElement {
  id: number;
  category: number | null;
  categoryName: string | null;
  className: string;
  name: string | null;
  typeName: string | null;
  familyName: string | null;
  levelId: number | null;
  levelName: string | null;
  bbox: BBox3 | null;
}

type AppearanceKind =
  | 'generic' | 'masonry' | 'concrete' | 'wood' | 'ceramic' | 'stone' | 'metal' | 'glass'
  | 'plastic' | 'paint' | 'water' | 'fabric' | 'site' | 'mirror';
interface RvtAppearance {
  kind: AppearanceKind;
  schema: string | null;                    // asset schema or library asset id, e.g. 'MasonryCMUSchema', 'PrismOpaqueSchema', 'Masonry-002'
  assetName: string | null;                 // asset UI name, e.g. 'Non-Uniform Running - Burgundy'
  assetCategory: string | null;             // asset library category, e.g. ':Masonry/Brick:Default:Brick'
  color?: [number, number, number];         // base (diffuse / albedo) colour 0..1 when given as a value
  textureName?: string;                     // diffuse bitmap file as stored, first entry, e.g. '1\\mats\\brick_non_uniform_running_burgundy.png'
  bumpName?: string;                        // bump / pattern / normal bitmap
  sizeM?: [number, number];                 // real-world size of one texture tile, metres
  offsetM?: [number, number];
  rotationDeg?: number;
  tint?: [number, number, number];          // only when a tint toggle is on
  roughness?: number;                       // 0..1 when stored (glossiness inverted)
  metallic?: boolean;
}
/** Model surface pattern (lines drawn on faces in shaded views): grids of parallel lines in metres */
interface RvtSurfacePattern {
  name: string;
  color: [number, number, number];
  grids: Array<{ angle: number; origin: [number, number]; shift: number; spacing: number; dashes: number[] }>;
}
export interface RvtMaterial {
  id: number;                               // MaterialElem id
  name: string;
  materialClass: string | null;             // e.g. 'Masonry', 'Wood', 'Unassigned'
  color: [number, number, number];          // graphics (shaded) colour 0..1
  opacity: number;                          // 0..1
  appearance: RvtAppearance;
  surfacePattern?: RvtSurfacePattern;       // model pattern only
}

export interface RvtGeometry {
  units: 'm';
  up: 'z';
  bbox: BBox3;
  buckets: GeomBucket[];
  edges?: Array<{ category: number | null; categoryName?: string | null; positions: Float32Array }>;
  elements: GeomElement[];
  materials?: RvtMaterial[];                 // materials referenced by buckets (bucket.materialId)
  textures?: MeshTexture[];                  // 【追加 0.2062】bucket.texture の番号で引く
  detailLevel?: 1 | 2 | 3;                   // detail level used for family geometry variants (1 coarse, 2 medium, 3 fine)
  viewDetailLevel?: 1 | 2 | 3 | null;        // detail level of the file's default 3D view
  viewName?: string | null;                  // the 3D view whose visibility settings were applied
  stats: { elements: number; triangles: number; skippedFaces: number; ms: number };
  warnings: string[];
}

