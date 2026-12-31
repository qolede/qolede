//! 3D Gaussian Splatting

pub(crate) mod sog;   // 【追加 0.11082】SOG (ZIP の WebP) の画素からガウスを作る
pub(crate) mod ksplat;   // 【追加 0.11203】.ksplat から
pub(crate) mod glb;   // 【追加 0.11202】glTF の KHR_gaussian_splatting から
pub(crate) mod spz;   // 【追加 0.11201】SPZ (gzip の 1 つの流れ) からガウスを作る
pub(crate) mod lod;   // 段階つき SOG を見ている場所に合わせて組み立てる
pub(crate) mod lcc;   // XGRIDS の LCC の記録から
pub(crate) mod read;   // 【追加 0.11081】3D Gaussian Splatting の読みと並べ替え・canvas 用の射影
