//! 地図・測量・地質

pub(crate) mod landxml;   // LandXML
pub(crate) mod geotech;   // 【追加 0.10945】地質・土質の XML で分け合う表 (測地系)
pub(crate) mod soil;   // 【追加 0.10945】土質試験結果一覧表・データシートの読み
pub(crate) mod boring;   // 【追加 0.10946】ボーリング交換用データ (柱状図) の読み
pub(crate) mod photo;   // 【追加 0.9411】写真地図の重ねの GeoTIFF の座標のタグとワールドファイル
pub(crate) mod plane;   // 【追加 0.9411】平面直角座標と緯度経度の変換 (三角関数は JS の Math を import)
pub(crate) mod shp;   // 【追加 0.9431】ESRI Shapefile の図形 (.shp)・索引 (.shx) の読み取り
pub(crate) mod dbf;   // 【追加 0.9431】dBASE の表 (.dbf) のヘッダー・行の値・メモ
pub(crate) mod grid;   // 【追加 0.9701】グリッドデータの数の読み・段彩・3D の網
pub(crate) mod shp_view;   // 【追加 0.9721】Shapefile の本体の側の座標系の定義 (.prj)・文字コードの決め方・地物の選び方
pub(crate) mod dm_codes;   // 【追加 0.9741】DM の分類コードの名前
pub(crate) mod dm;   // 【追加 0.9741】数値地形図データ (DM) の読み取り
pub(crate) mod sima;   // 【追加 0.9741】SIMA の読み取り
pub(crate) mod boring_svg;   // 【追加 0.11259】ボーリング柱状図の SVG の文字列 (boring-draw.ts の buildSvg)
pub(crate) mod cs_name;   // 【追加 0.10715】座標系の名前・番号から平面直角座標系の系と測地系を見分ける (PlaneCoords.info)
pub(crate) mod map;   // 【追加 0.10990】地図の KML・GML・TopoJSON を GeoJSON の形に (src/app/formats/geo/geo-map.ts の fromKml・fromGml・fromTopoJson・planeOfSrs)
