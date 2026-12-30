//! 図面の形式で分け合う所 (形・寸法・注記・描く・測る)

pub(crate) mod geom;   // 【追加 0.11002】CAD の共通の後始末のうち形の計算 (ハッチングの境界の辺を点に)
pub(crate) mod dim;   // 【追加 0.11054】寸法のブロックの無い寸法の組み立て (dim-build.ts の計算)
pub(crate) mod mline;   // 【追加 0.11055】多重線の組み立て (mline.ts の計算)
pub(crate) mod build;   // 【追加 0.11056】注釈の図形の組み立て (annot.ts の build* の計算)
pub(crate) mod spline;   // 【追加 0.11111】通過点のスプラインの制御点とノット (transform.ts の fromFitPoints の計算)
pub(crate) mod mtext;   // 【追加 0.11114】図面の文字の書き方の印 (decodeCadTextCodes)。MTEXT の書式の読みと組み版もここへ
pub(crate) mod annot;   // 【追加 0.10855】DXF と DWG で分け合う注記の読み (MTEXT の段組み)
pub(crate) mod acis;   // 【追加 0.9481】DWG・DXF の ACIS (3D のソリッドの形) の読みと上から見た辺
pub(crate) mod proxy_gfx;   // 【追加 0.9481】DWG・DXF の代理図形 (proxy entity graphics)
pub(crate) mod draw;   // 【追加 0.10741】図面の 1 コマの描く手順 (命令の束) を作る
pub(crate) mod gl;     // 【追加 0.10742】図面の線・円・円弧・折れ線・塗りを GPU (WebGL2) に送る並び
pub(crate) mod thumb;   // 【追加 0.9961】DWG・DXF の埋め込み縮小画像の取り出しと一覧に置く RGBA
pub(crate) mod measure;   // 【追加 0.11257】図面で測る・文字を探す (common/measure.ts)
pub(crate) mod box_grid;   // 【追加 0.10712】外接矩形の格子の索引 (描くときの CadGrid・測るときの BoxGrid)
pub(crate) mod pick;   // 【追加 0.10714】図面で測るときの線の形 (離れ・交点・近い形・押して調べる候補・折れ線の長さと面積)
pub(crate) mod flat;   // 【追加 0.11944】図形の並びから計算する小さな処理 (スプライン・線の形・地図の線・図枠・新旧の比べ)
