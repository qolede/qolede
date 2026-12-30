//! 3D の形

pub(crate) mod geom_thumb;   // 【追加 0.10871】3D の形と点群の一覧の縮小画像 (z バッファーの小さな描き手)
pub(crate) mod ifc;   // IFC
pub(crate) mod build;   // 【追加 0.9791】3D メッシュの組み立て (addMesh・倍率と範囲・目立つ辺・2 進の STL)
pub(crate) mod obj;   // 【追加 0.9801】Wavefront OBJ の読みの芯
pub(crate) mod ply;   // 【追加 0.9801】PLY の面の読みの芯
pub(crate) mod tds;   // 【追加 0.9801】3DS の物ごとの法線と三角形
pub(crate) mod fbx;   // 【追加 0.9801】FBX の形の多角形を材質ごとの三角形に
pub(crate) mod gltf;   // 【追加 0.9801】glTF の accessor の読み・帯と扇・線
pub(crate) mod cut;   // 【追加 0.10812】3D の形の断面 (切り口の線・ふた) と光線 (IFC・STEP・3D メッシュの画面)
pub(crate) mod stl;   // 【追加 0.10978】STL の見分け・2 進の見出しと色の組分け・文字の STL の行 (src/mesh/stl.ts)
pub(crate) mod tds_read;   // 【追加 0.10979】3DS の塊の木 (src/mesh/tds.ts の read3ds)
pub(crate) mod fbx_read;   // 【追加 0.10980】FBX の節の木・配列・属性・行列・材質 (src/mesh/fbx.ts の readFbx)
pub(crate) mod gltf_read;   // 【追加 0.10981】glTF の JSON・GLB・バッファー・accessor・材質・節の木・Draco の当てはめ (src/mesh/gltf.ts の readGltf)
pub(crate) mod tex;   // 【追加 0.10982】材質のファイル (.mtl) と TGA (src/mesh/obj.ts の parseMtl・parseMapArgs、mesh-texture.ts の decodeTga)
pub(crate) mod step_geom;   // 【追加 0.10983】STEP・IGES と 3D メッシュの三角形を表示の頂点の束に (src/occt/convert.ts の convertOcct)
