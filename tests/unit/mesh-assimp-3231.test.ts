// 【追加 0.3231】FBX・3DS の読み取りを見本で確かめる。0.2680 までは FBX・3DS の見本の試験が無く、ezpzfile-cad から写したまま確かめていなかった。
// 見本は assimp (BSD-3-Clause) の test/models (tests/fixtures/assimp-mesh-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
// 下の三角形の数と大きさは、assimp (assimpjs 0.0.10、npm、MIT) で読んだものと突き合わせた (2026-12-12)。三角形の数はすべて同じ。
// 大きさは Qolédé が m・Z が上に直す分を戻すと同じ。違うのは 3DS の 2 つ (下の kf) だけで、assimp は動き (キーフレーム) の最初の姿勢に
// 動かし、Qolédé は形の欄 (0x4100) に書かれた頂点のまま描く (three.js の TDSLoader と同じ)。
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { readFbx } from '../../src/mesh/fbx';
import { read3ds } from '../../src/mesh/tds';
import { MeshError } from '../../src/mesh/common';
import { bytesToBase64 } from '../../src/common/wasm/base64';

const FX = path.resolve(__dirname, '../fixtures/assimp-mesh');
const has = fs.existsSync(path.join(FX, '3DS_test1.3ds'));
const load = (n: string) => new Uint8Array(fs.readFileSync(path.join(FX, n)));

// 名前: [三角形の数, X・Y・Z の大きさ (m、有効 4 桁)]
const EXPECT: Record<string, [number, [number, number, number]]> = {
  'FBX_animation_with_skeleton.fbx': [2112, [71.21, 1.833, 1.833]],
  'FBX_box.fbx': [12, [0.5106, 0.5293, 0.4062]],
  'FBX_boxWithCompressedCTypeArray.FBX': [12, [0.01, 0.01, 0.01]],
  'FBX_boxWithUncompressedCTypeArray.FBX': [12, [0.01, 0.01, 0.01]],
  'FBX_box_orphant_embedded_texture.fbx': [12, [1, 1, 1]],
  'FBX_close_to_identity_transforms.fbx': [420, [0.2258, 0.2258, 0.2211]],
  'FBX_cubes_nonames.fbx': [420, [0.2093, 0.3277, 0.2051]],
  'FBX_cubes_with_mirroring_and_pivot.fbx': [420, [0.2093, 0.3277, 0.305]],
  'FBX_cubes_with_names.fbx': [420, [0.2093, 0.3277, 0.2051]],
  'FBX_cubes_with_outofrange_float.fbx': [420, [0.2093, 0.3277, 0.2051]],
  'FBX_global_settings.fbx': [1352, [57.07, 57.07, 57.07]],   // UnitScaleFactor 500 (1 単位 = 5 m)。assimp は単位を掛けない
  'FBX_huesitos.fbx': [120, [5.358, 3.215, 5.438]],
  'FBX_maxPbrMaterial_metalRough.fbx': [12, [17.82, 21.96, 16.79]],
  'FBX_phong_cube.fbx': [12, [0.01, 0.01, 0.01]],
  'FBX_spider.fbx': [1368, [150.6, 193.4, 79.74]],
  'FBX_embedded_ascii_box.FBX': [12, [1.2, 1.2, 1.2]],
  'FBX_embedded_ascii_box_embedded_texture_fragmented.fbx': [12, [1, 1, 1]],
  '3DS_CameraRollAnim.3ds': [12, [70.66, 47.86, 38.75]],
  '3DS_CameraRollAnimWithChildObject.3ds': [24, [100.8, 120.5, 38.75]],   // kf
  '3DS_RotatingCube.3DS': [12, [54.85, 66.7, 74.63]],   // kf
  '3DS_cube_with_diffuse_texture.3DS': [12, [50, 50, 50]],
  '3DS_cubes_with_alpha.3DS': [60, [0.9551, 1.282, 0.5166]],
  '3DS_fels.3ds': [768, [3.505, 3.206, 4.682]],
  '3DS_test1.3ds': [108, [20.19, 10.42, 20.4]],
};

const stats = async (n: string) => {
  const r = /^FBX_/.test(n) ? await readFbx(load(n)) : await read3ds(load(n));
  const g = r.geometry;
  const tris = g.buckets.reduce((a, b) => a + b.indices.length / 3, 0);
  const size = g.bbox.max.map((v, i) => +(v - g.bbox.min[i]).toPrecision(4));
  return { r, g, tris, size };
};

describe.skipIf(!has)('assimp の見本 (FBX・3DS)', () => {
  for (const [n, [tris, size]] of Object.entries(EXPECT)) {
    it(n, async () => {
      const s = await stats(n);
      expect(s.tris).toBe(tris);
      expect(s.size).toEqual(size);
    });
  }

  it('0 を空白に置き換えた壊れた FBX は「壊れている」と断る (落ちない)', async () => {
    await expect(readFbx(load('FBX_transparentTest.fbx'))).rejects.toBeInstanceOf(MeshError);
  });

  it('分けて書いた base64 の埋め込み画像を一つずつ解く (0.2680 までは落としていた)', async () => {
    const { g } = await stats('FBX_embedded_ascii_box_embedded_texture_fragmented.fbx');
    const b = g.textures?.[0]?.bytes;
    expect(b?.length).toBe(968029);
    expect(Array.from(b!.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);   // PNG
  });

  it('繋がっていない Video にある中身を、同じ名前の画像として使う (0.2680 までは落としていた)', async () => {
    const { g } = await stats('FBX_box_orphant_embedded_texture.fbx');
    expect(g.textures?.[0]?.bytes?.length).toBe(9026);
  });

  it('2 進の FBX の埋め込み画像 (R の値)', async () => {
    const { g } = await stats('FBX_embedded_integer_uv.fbx');
    expect(g.textures?.[0]?.bytes?.length).toBe(21);
  });
});

// ------------------------------------------------------------------ 古い書き方の ModelUVScaling・ModelUVTranslation (見本では UV が無く見えないので、文字の FBX を作る)
const tga = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 24, 0, 255, 0, 0]);   // 1×1 の TGA
const asciiFbx = (texExtra: string) => `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
Objects:  {
	Geometry: 1, "Geometry::Tri", "Mesh" {
		Vertices: *9 {
			a: 0,0,0,1,0,0,0,1,0
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
		LayerElementUV: 0 {
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
			UV: *6 {
				a: 0,0,1,0,0,1
			}
		}
		LayerElementMaterial: 0 {
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: *1 {
				a: 0
			}
		}
	}
	Model: 2, "Model::Tri", "Mesh" {
		Version: 232
	}
	Material: 3, "Material::M", "" {
		ShadingModel: "phong"
	}
	Texture: 4, "Texture::T", "" {
		FileName: "pixel.tga"
		RelativeFilename: "pixel.tga"
${texExtra}
	}
	Video: 5, "Video::V", "Clip" {
		RelativeFilename: "pixel.tga"
		Content: "${bytesToBase64(tga)}"
	}
}
Connections:  {
	C: "OO",1,2
	C: "OO",2,0
	C: "OO",3,2
	C: "OP",4,3, "DiffuseColor"
	C: "OO",5,4
}
`;
const uvsOf = async (texExtra: string) => {
  const r = await readFbx(new TextEncoder().encode(asciiFbx(texExtra)));
  const b = r.geometry.buckets.find((k) => k.uvs);
  return Array.from(b!.uvs!);
};

describe('FBX の画像の拡大・移動', () => {
  it('ModelUVScaling・ModelUVTranslation を使う', async () => {
    // u' = 4u − 2、v' = 5v + 3 (v は画像の上からの向きに 1 − v')
    expect(await uvsOf('\t\tModelUVTranslation: -2,3\n\t\tModelUVScaling: 4,5')).toEqual([-2, -2, 2, -2, -2, -7]);
  });
  it('Properties70 の Scaling・Translation があればそちらが勝つ', async () => {
    const p70 = '\t\tProperties70:  {\n\t\t\tP: "Translation", "Vector3D", "Vector", "",6,7,0\n\t\t\tP: "Scaling", "Vector3D", "Vector", "",8,9,1\n\t\t}';
    expect(await uvsOf('\t\tModelUVTranslation: -2,3\n\t\tModelUVScaling: 4,5\n' + p70)).toEqual([6, -6, 14, -6, 6, -15]);
  });
  it('どちらも無ければそのまま', async () => {
    expect(await uvsOf('')).toEqual([0, 1, 1, 1, 0, 0]);
  });
});
