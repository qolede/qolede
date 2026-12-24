// 【追加 0.1168】3D メッシュの読み取り結果の型。ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File) の src/rvt/types.ts から、メッシュの読み取りが使う所だけを写した。コメントを日本語に (0.6171)。
export type BBox3 = { min: [number, number, number]; max: [number, number, number] };

export interface GeomBucket {   // 同じ材質の三角形のまとまり
  category: number | null;
  categoryName: string | null;
  color: [number, number, number];          // 0〜1。材質の色が読めればその色、無ければ分類の既定の色
  opacity?: number;                           // 任意: ガラス・透ける材質は 1 未満
  materialId?: number | null;                 // MaterialElem の id (RvtGeometry.materials)、または null (分類の既定の色)
  positions: Float32Array;                    // xyz、メートル
  normals: Float32Array;
  indices: Uint32Array;
  ranges: Array<{ elementId: number; start: number; count: number }>;   // indices の中の始まり・数
  uvs?: Float32Array;                         // 【追加 0.2062】テクスチャーの座標 (頂点ごとに u・v。v は画像の上が 0 の向き = glTF の決まり)
  texture?: number;                           // 【追加 0.2062】RvtGeometry.textures の番号
}

/**
 * 【追加 0.2062】面に貼る画像 (テクスチャー)。中身 (bytes) があればそれ、無ければ name を同じフォルダから探す (本体の側で)。
 * wrap: 端の扱い (横・縦。WebGL の数: 10497 繰り返す (既定)・33071 端で止める・33648 折り返して繰り返す)。
 * cut: 画像の透明な所 (α < 0.5) を描かない (glTF の alphaMode が MASK・BLEND のとき)
 */
export interface MeshTexture { name?: string; bytes?: Uint8Array; mime?: string; wrap?: [number, number]; cut?: boolean }

export interface GeomElement {   // 物 1 つの名前と分類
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

type AppearanceKind =   // 見た目の種類
  | 'generic' | 'masonry' | 'concrete' | 'wood' | 'ceramic' | 'stone' | 'metal' | 'glass'
  | 'plastic' | 'paint' | 'water' | 'fabric' | 'site' | 'mirror';
interface RvtAppearance {   // 材質の見た目
  kind: AppearanceKind;
  schema: string | null;                    // 資産の書式か資産の id (例 'MasonryCMUSchema'・'PrismOpaqueSchema'・'Masonry-002')
  assetName: string | null;                 // 資産の表示名 (例 'Non-Uniform Running - Burgundy')
  assetCategory: string | null;             // 資産の分類 (例 ':Masonry/Brick:Default:Brick')
  color?: [number, number, number];         // 値で持つときの、元の色 (拡散・アルベド) 0〜1
  textureName?: string;                     // 持っているままの拡散の画像のファイル名、最初のもの (例 '1\\mats\\brick_non_uniform_running_burgundy.png')
  bumpName?: string;                        // 凹凸・模様・法線の画像
  sizeM?: [number, number];                 // テクスチャーの 1 枚の実物の大きさ (メートル)
  offsetM?: [number, number];
  rotationDeg?: number;
  tint?: [number, number, number];          // 色合いの切り替えが入のときだけ
  roughness?: number;                       // 持っているとき 0〜1 (光沢を逆にしたもの)
  metallic?: boolean;
}
/** モデルの表面の模様 (陰を付けた表示で面に引く線): メートルで表した平行線の格子 */
interface RvtSurfacePattern {
  name: string;
  color: [number, number, number];
  grids: Array<{ angle: number; origin: [number, number]; shift: number; spacing: number; dashes: number[] }>;
}
export interface RvtMaterial {   // 材質 1 つ
  id: number;                               // MaterialElem の id
  name: string;
  materialClass: string | null;             // 例 'Masonry'・'Wood'・'Unassigned'
  color: [number, number, number];          // 陰を付けた表示の色 0〜1
  opacity: number;                          // 0..1
  appearance: RvtAppearance;
  surfacePattern?: RvtSurfacePattern;       // モデルの模様だけ
}

export interface RvtGeometry {   // 3D の形の全体
  units: 'm';
  up: 'z';
  bbox: BBox3;
  buckets: GeomBucket[];
  edges?: Array<{ category: number | null; categoryName?: string | null; positions: Float32Array }>;
  elements: GeomElement[];
  materials?: RvtMaterial[];                 // buckets が参照する材質 (bucket.materialId)
  textures?: MeshTexture[];                  // 【追加 0.2062】bucket.texture の番号で引く
  detailLevel?: 1 | 2 | 3;                   // ファミリの形の作り分けに使った詳しさ (1 粗い・2 中・3 細かい)
  viewDetailLevel?: 1 | 2 | 3 | null;        // ファイルの既定の 3D ビューの詳しさ
  viewName?: string | null;                  // 見せる・隠すの設定を使った 3D ビュー
  stats: { elements: number; triangles: number; skippedFaces: number; ms: number };
  warnings: string[];
}

