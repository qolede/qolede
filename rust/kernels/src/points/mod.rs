//! 点群

pub(crate) mod e57;   // E57 の読み
pub(crate) mod nearest;   // 比べ合わせの計算
pub(crate) mod textpts;   // 文字の点群の行の読み
pub(crate) mod thin;   // 【追加 0.9781】点群の読み取りの芯 (間引き・決まった長さの記録・PCD の LZF)
pub(crate) mod view;   // 【追加 0.9811】点群の画面の操作 (描く点の選び・断面の帯・格子・切り出し・選ぶ点・LAS と CSV の書き出し)
pub(crate) mod las_head;   // 【追加 0.10975】点群の LAS・LAZ の見出し (point-read.ts の lasHeader・lasCs・lasNotes・colScaleOf)
pub(crate) mod text_head;   // 【追加 0.10976】点群の PLY・PCD の見出し (point-read.ts の readPly・readPcd・plyFaceCount)
pub(crate) mod gs;   // 3D Gaussian Splatting
pub(crate) mod cmp;   // 【追加 0.11251】点群と面の比べの前処理 (TIN の升分け・面の描く形・差の集計・点を升の順に)
pub(crate) mod e57_feed;   // 【追加 0.11941】E57 の点の組 (パケット) を点にして間引きに足す (src/app/formats/points/point-read.ts の E57Stream と readE57 の emit から)
pub(crate) mod lines;   // 【追加 0.11942】文字の PLY・PCD・OBJ・PTX の点の行を読んで間引きに足す (point-read.ts の plyLine・pcdLine・readObj・readPtx から)
pub(crate) mod draw;   // 【追加 0.11971】点群の断面図と地図重ねの描き・色の段と範囲 (point-profile.ts・point-map.ts・point-style.ts から)
pub(crate) mod measure;   // 【追加 0.11946】点群の測定の計算
