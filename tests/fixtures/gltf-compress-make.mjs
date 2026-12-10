// 【追加 0.1422】glTF の圧縮の見本 (tests/fixtures/mesh/sphere2-*.glb) を作る。球 2 つ (赤・青) を圧縮なし・meshopt・Draco で書き出す。
// 道具は @gltf-transform/core・extensions・functions、meshoptimizer、draco3dgltf (どれも試験の見本を作るときだけ。npm i を別の場所で):
//   node tests/fixtures/gltf-compress-make.mjs tests/fixtures/mesh   (その場所の node_modules から読む)
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { draco, meshopt, quantize, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
// 球に近い形 (UV 球 24×16) 2 つ: 色の違う材質
function sphere(doc, buf, r, cx, color) {
  const pos = [], nor = [], idx = [];
  const S = 24, T = 16;
  for (let j = 0; j <= T; j++) for (let i = 0; i <= S; i++) {
    const th = j / T * Math.PI, ph = i / S * 2 * Math.PI;
    const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
    nor.push(...n); pos.push(cx + r * n[0], r * n[1], r * n[2]);
  }
  for (let j = 0; j < T; j++) for (let i = 0; i < S; i++) { const a = j * (S + 1) + i, b = a + S + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(nor)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buf))
    .setMaterial(doc.createMaterial().setBaseColorFactor(color));
  return doc.createNode('s' + cx).setMesh(doc.createMesh('m' + cx).addPrimitive(prim));
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder, 'draco3d.encoder': await draco3d.createEncoderModule(), 'draco3d.decoder': await draco3d.createDecoderModule() });
async function base() {
  const doc = new Document(); const buf = doc.createBuffer();
  doc.createScene().addChild(sphere(doc, buf, 1, 0, [1, 0, 0, 1])).addChild(sphere(doc, buf, 0.5, 3, [0, 0, 1, 1]));
  return doc;
}
// 【変更 0.1791】名前は試験 (tests/unit/gltf-compress-1422) が読む sphere2-*.glb にする。0.1422〜0.1790 は plain.glb などと書き、
//   試験は見本が無いとして飛んでいた。置き場が無ければ作る (30 回目のレビュー T1)
const out = process.argv[2] || 'tests/fixtures/mesh';
(await import('node:fs')).mkdirSync(out, { recursive: true });
let d = await base(); await io.write(out + '/sphere2-plain.glb', d);
d = await base(); await MeshoptEncoder.ready; await d.transform(reorder({ encoder: MeshoptEncoder }), quantize(), meshopt({ encoder: MeshoptEncoder, level: 'high' })); await io.write(out + '/sphere2-meshopt.glb', d);
d = await base(); await d.transform(draco()); await io.write(out + '/sphere2-draco.glb', d);
console.log('done');
