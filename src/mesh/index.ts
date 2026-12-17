// 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/index.ts を写した。
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// Mesh formats entry point: sniff by bytes and dispatch.
export { readGltf, sniffGltf } from './gltf';
export { readObj, sniffObj } from './obj';
export { readStl, sniffStl } from './stl';
export { read3ds, sniff3ds } from './tds';
export { readFbx, sniffFbx } from './fbx';
export { MeshError, type MeshErrorCode, type MeshResult } from './common';

import { readGltf, sniffGltf } from './gltf';
import { readObj, sniffObj } from './obj';
import { readStl, sniffStl } from './stl';
import { read3ds, sniff3ds } from './tds';
import { readFbx, sniffFbx } from './fbx';
import { readPly, sniffPly } from './ply';   // 【追加 0.6073】
import { MeshError, type MeshResult, type Progress } from './common';

export type MeshFormat = 'gltf' | 'fbx' | '3ds' | 'stl' | 'obj' | 'ply';   // 【変更 0.6073】ply

/** recognise the format from the bytes (order matters: binary signatures first, the loose OBJ test last) */
export function sniffMesh(bytes: Uint8Array): MeshFormat | null {
  if (sniffGltf(bytes)) return 'gltf';
  if (sniffFbx(bytes)) return 'fbx';
  if (sniff3ds(bytes)) return '3ds';
  if (sniffPly(bytes)) return 'ply';   // 【追加 0.6073】頭が「ply」の行
  if (sniffStl(bytes)) return 'stl';
  if (sniffObj(bytes)) return 'obj';
  return null;
}

/** 【変更 0.1168】extra: OBJ の材質のファイルの中身 (mtl)、glTF の別のファイルのデータ (externals) */
export async function readMesh(bytes: Uint8Array, onProgress?: Progress, extra?: { mtl?: string | null; externals?: Record<string, Uint8Array> | null }): Promise<MeshResult> {
  switch (sniffMesh(bytes)) {
    case 'gltf': return readGltf(bytes, onProgress, extra?.externals);
    case 'fbx': return readFbx(bytes, onProgress);
    case '3ds': return read3ds(bytes, onProgress);
    case 'stl': return readStl(bytes, onProgress);
    case 'obj': return readObj(bytes, onProgress, extra?.mtl);
    case 'ply': return readPly(bytes, onProgress);
    default: throw new MeshError('not-format', '3D の形のファイル (glTF・GLB・FBX・3DS・STL・OBJ・PLY) として見分けられません');
  }
}
