// 【追加 0.3231】FBX・3DS の試験の見本を取ってくる (リポジトリには入れない)。
//   node tests/fixtures/assimp-mesh-fetch.mjs      (tests/fixtures/assimp-mesh/ に置く。もうあれば何もしない)
// 見本は assimp (https://github.com/assimp/assimp、BSD-3-Clause) のコミット e1380658 の test/models/FBX・3DS
// (models-nonbsd は使わない)。SHA-256 が違えば置かない。取れないとき (つながらない場所) は何もせずに終わり、見本を使う試験は飛ばす。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ASSIMP_MESH_DIR = path.join(here, 'assimp-mesh');
const BASE = 'https://raw.githubusercontent.com/assimp/assimp/e1380658ea0b47a549c8326d48ee86e3d07cf0c3/test/models/';
export const ASSIMP_MESH_FILES = {
  'FBX/animation_with_skeleton.fbx': 'eb4d07ccc536aff6c7f8c1ecae82c171719b32115d4d4c30ed0be32eb7ab89e3',
  'FBX/box.fbx': 'ad2d79fe89d4d646bc7930dc952eb28e69976a321b387bf7851ecd3f37e667f8',
  'FBX/boxWithCompressedCTypeArray.FBX': '924eb76d8d03b05cb96bdbefbb4f4c4f23e14a3737cde1cd7263e06d8dec444c',
  'FBX/boxWithUncompressedCTypeArray.FBX': '168f431efd75e7ca49d9ba9fd7c0ffad513d8ce5733689263f979253e65214e7',
  'FBX/box_orphant_embedded_texture.fbx': '38c555e3c13564a70bdef1e36cf4956636542df70066ed220f57d2ecb5b976b3',
  'FBX/close_to_identity_transforms.fbx': '98aca32e26f1c1f35a167f0a6cbb6a04a1af3d6fd3392411bb76ca7d9a532274',
  'FBX/cubes_nonames.fbx': '6e042e26c8c2dd3b8155c1786553e78d46df8cbdbfc3521ccfe7e970b096c973',
  'FBX/cubes_with_mirroring_and_pivot.fbx': 'b0cfc3d7b6e84ae5aa408bf5cd328225b627a3fc0f751a02913e4bb7f313dc1c',
  'FBX/cubes_with_names.fbx': '1070eab19a0af80f31a18d49e47ee522cce86acd08daf2a80c63cfb615ed4006',
  'FBX/cubes_with_outofrange_float.fbx': '4f2910bffaad5268e9d26cf126092f95494504417e00f117eff765c1101de1c1',
  'FBX/embedded_integer_uv.fbx': '6068d5d17f08614147f49086128b91f37da4b47ab33aee584646fb436330679f',
  'FBX/embedded_override_uv.fbx': '19b6da4e99a0dfe3dca8d9c8a9322f5affb952f3a0fd92591d4e6c25024aece0',
  'FBX/global_settings.fbx': '4baae0f0f176f6a221749451ec23fd7378ce32906341396ece9d99cc74ecc9c5',
  'FBX/huesitos.fbx': '1f15e2f0e0b637e97ecd37102330f311d04a95389d3cb009a0309cbd5f4f171d',
  'FBX/maxPbrMaterial_metalRough.fbx': '4b259489329f8dae292faae826f319e26bbd70a9fe91ac95cc6f9691c3b34b2e',
  'FBX/phong_cube.fbx': '49bb59603b077c726ced3c3250b8ea88caf447442ec4c371288987ab3dc4a0ca',
  'FBX/spider.fbx': '37ca4979dec31f5fbf41eaac2594918d56459cad3461e4b35425396142d4fe0a',
  'FBX/transparentTest.fbx': 'db56b36bec8f3b3899d06a68f748d8dc5097665c0c6ae2b631a1ec161b0b88b9',   // 0 を空白に置き換えた壊れたファイル
  'FBX/embedded_ascii/box.FBX': '88ce2946d940ff4d532d2c80cef6af1c0b3d67c527bb854c29e8afa37abdb87c',
  'FBX/embedded_ascii/box_embedded_texture_fragmented.fbx': '9dabf90a6fbf7ed17941abd7302e8e7d674e2bc97c178892738fb576730561f3',
  '3DS/CameraRollAnim.3ds': '07371f9091c366f61518fc381598b1ef87d35fa6c466196b86a97ef982dec2c0',
  '3DS/CameraRollAnimWithChildObject.3ds': '470896dbcb5e0449e5e52e16855b0bcd849bffabee46101cd28e76967c8cc621',
  '3DS/RotatingCube.3DS': '55d0c540a059029fee276fb5e849aa34ebcfad37b619d87d53b5fee3094ea242',
  '3DS/cube_with_diffuse_texture.3DS': '9cfce93003482aaffa378d1d61eb48d1d393fab24dae4388fcf018b9e416039d',
  '3DS/cubes_with_alpha.3DS': '1884df02c56909523bba287f230a0ff637fc06d68f62b3cf9f4dee46e0bac77c',
  '3DS/fels.3ds': '9ca9e930b40d04273925d87d6683f766421b94b4bb1ad1934f2d7a0c2e190f04',
  '3DS/test1.3ds': '9b74f3bdc7b0232a71122171a87f8651287dded70d8f6a3650403b7a2c332c7f',
};
/** 置き場での名前 (embedded_ascii/box.FBX と box.fbx がぶつからないように、フォルダの名前を前に付ける) */
export const assimpLocalName = (name) => name.replaceAll('/', '_');

export async function fetchAssimpMesh() {
  for (const [name, sum] of Object.entries(ASSIMP_MESH_FILES)) {
    const to = path.join(ASSIMP_MESH_DIR, assimpLocalName(name));
    if (fs.existsSync(to)) continue;
    const res = await fetch(BASE + name, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + name);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== sum) throw new Error('SHA-256 が違う: ' + name + ' ' + got);
    fs.mkdirSync(ASSIMP_MESH_DIR, { recursive: true });
    fs.writeFileSync(to, buf);
  }
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchAssimpMesh().then(() => console.log('見本を置いた:', ASSIMP_MESH_DIR), (e) => { console.log('見本を取れなかった (試験は飛ばす):', e.message); });
}
