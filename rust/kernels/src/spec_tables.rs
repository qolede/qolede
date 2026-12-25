// 【追加 0.11011】簡易整合確認 (spec-check) と本体の表示が使う表と小道具。0.11342 までは TypeScript の
//   src/common/lg-codes.ts (地方公共団体コード)・soil-test-codes.ts (地質の試験コード)・cad-name.ts (CAD 製図基準の図面のファイル名)・
//   spec-check.ts の machineDependentChar (JIS X 0208 に無い字)・validDate・fiscalYear・parseDtd (tests/unit/ref/spec-check-ts/ に凍結)。
// 表はここだけに置く。JS (cad-name.ts・soil-test-codes.ts・spec-check.ts) は spec_probe で引く薄い入口だけ。
use crate::xml::js_ws;
use std::collections::HashMap;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

pub(crate) type S = Vec<u16>;   // UTF-16 の文字
pub(crate) fn w(s: &str) -> S { s.encode_utf16().collect() }   // &str を UTF-16 の列にする
pub(crate) fn eqs(a: &[u16], b: &str) -> bool { a.iter().copied().eq(b.encode_utf16()) }   // UTF-16 の列 a が文字列 b と等しいか
pub(crate) fn find(h: &[u16], n: &[u16], from: usize) -> Option<usize> {   // h の位置 from 以降で n が最初に現れる位置
    if n.is_empty() { return Some(from.min(h.len())); }
    if h.len() < n.len() { return None; }
    (from..=h.len() - n.len()).find(|&i| &h[i..i + n.len()] == n)
}
pub(crate) fn contains(h: &[u16], n: &[u16]) -> bool { find(h, n, 0).is_some() }   // h の中に n があるか
// 【変更 0.12131】下の 3 つは n を UTF-16 の列 (Vec) にせず、その場で比べる。写真管理ファイルの走査は記録の葉ごとに何十回も呼ぶので、
//   そのたびに置き場を取っては放す時間が目立っていた
pub(crate) fn ends(h: &[u16], n: &str) -> bool { let len = n.encode_utf16().count(); h.len() >= len && h[h.len() - len..].iter().copied().eq(n.encode_utf16()) }   // h の末尾が n か
pub(crate) fn starts(h: &[u16], n: &str) -> bool { let len = n.encode_utf16().count(); h.len() >= len && h[..len].iter().copied().eq(n.encode_utf16()) }   // h が n で始まるか
/// h の中に文字列 n があるか
pub(crate) fn has_str(h: &[u16], n: &str) -> bool {
    let Some(first) = n.encode_utf16().next() else { return true };
    let len = n.encode_utf16().count();
    h.len() >= len && h.windows(len).any(|win| win[0] == first && win.iter().copied().eq(n.encode_utf16()))
}
/// 大文字・小文字の区別が無いと分かっている字 (ASCII は含まない)。かな・漢字・全角の記号や数字などは、Unicode の対応表を引かずにそのまま写せる。
/// 【追加 0.12131】この範囲の字がどれも to_uppercase・to_lowercase で変わらないことは tests/unit/review-12131.test.ts が確かめる
pub(crate) fn caseless(c: u16) -> bool {
    matches!(c, 0x2000..=0x20FF | 0x2460..=0x24B5 | 0x2E80..=0xA63F | 0xFF00..=0xFF20 | 0xFF3B..=0xFF40 | 0xFF5B..=0xFFEF)
}
/// toUpperCase (字が対になっていないサロゲートは変えない)
pub(crate) fn upper(v: &[u16]) -> S {
    if v.iter().all(|&c| c < 0x80 || caseless(c)) { return v.iter().map(|&c| if (0x61..=0x7A).contains(&c) { c - 32 } else { c }).collect(); }   // 【変更 0.12131】かな・漢字の名前も
    let mut out = S::with_capacity(v.len());
    for r in char::decode_utf16(v.iter().copied()) {
        match r { Ok(ch) => for c in ch.to_uppercase() { let mut b = [0u16; 2]; out.extend_from_slice(c.encode_utf16(&mut b)); }, Err(e) => out.push(e.unpaired_surrogate()) }
    }
    out
}
pub(crate) fn trim(v: &[u16]) -> &[u16] { crate::xml::trim(v) }   // 前後の空白を除く (JS の trim)
/// 行の終わり (正規表現の . が越えない字)
pub(crate) fn line_end(c: u16) -> bool { matches!(c, 0x0A | 0x0D | 0x2028 | 0x2029) }
fn digit(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // ASCII の数字か
fn upper_az(c: u16) -> bool { (0x41..=0x5A).contains(&c) }   // ASCII の大文字か
fn an(c: u16) -> bool { digit(c) || upper_az(c) }   // 数字か英大文字か
/// 字の数 (Array.from(s).length。サロゲートの対は 1 字)
pub(crate) fn cp_len(v: &[u16]) -> usize { char::decode_utf16(v.iter().copied()).count() }
/// 全角の数字を半角に
fn fw_digits(v: &[u16]) -> S { v.iter().map(|&c| if (0xFF10..=0xFF19).contains(&c) { c - 0xFEE0 } else { c }).collect() }
pub(crate) fn nfkc(v: &[u16]) -> S { w(&String::from_utf16_lossy(v).nfkc().collect::<String>()) }   // NFKC で正規化する

// ---- 地方公共団体コード (lg_codes.txt。総務省「全国地方公共団体コード」令和 6 年 1 月 1 日現在を加工。政府標準利用規約 第 2.0 版) ----
// 形: 都道府県ごとに 1 行、「都道府県名|市区町村コードの後ろ 3 桁 + 名前,…」。行の並びがコードの上 2 桁 (01〜47) の順
pub(crate) const LG_CODES_AS_OF: &str = "令和 6 年 1 月 1 日";
static LG: OnceLock<HashMap<[u8; 5], (&'static str, &'static str)>> = OnceLock::new();
fn lg_table() -> &'static HashMap<[u8; 5], (&'static str, &'static str)> {   // lg_codes.txt から 5 文字の符号 → 名前の組の表を作る (最初に使うとき)
    LG.get_or_init(|| {
        let mut m = HashMap::new();
        for (i, row) in include_str!("lg_codes.txt").lines().enumerate() {
            let pc = format!("{:02}", i + 1);
            let (pref, list) = row.split_once('|').unwrap_or((row, ""));
            let key = |s: &str| -> [u8; 5] { let b = (pc.clone() + s).into_bytes(); [b[0], b[1], b[2], b[3], b[4]] };
            m.insert(key("000"), (pref, ""));
            for e in list.split(',') { if e.len() >= 3 { m.insert(key(&e[..3]), (pref, &e[3..])); } }
        }
        m
    })
}
/// 5 桁の住所コード (6 桁なら頭の 5 桁) を都道府県名・市区町村名に。表に無ければ None
pub(crate) fn lg_name(code: &[u16]) -> Option<(&'static str, &'static str)> {
    let c = nfkc(code);
    let c = trim(&c);
    if !(5..=6).contains(&c.len()) || !c.iter().all(|&x| digit(x)) { return None; }
    lg_table().get(&[c[0] as u8, c[1] as u8, c[2] as u8, c[3] as u8, c[4] as u8]).copied()
}

// ---- 地質の試験コード ----
// 【追加 0.11011】地質・土質調査成果電子納品要領 R8.2 第 6 編 表 4-2〜4-6 の試験コード (0.11342 までは src/common/soil-test-codes.ts)。
// 正誤表 (2026-09-04) を当てた後のもの: B2564「パルス透過法による岩石の超音波速度測定」は削除 (「岩石の弾性波速度計測」へ)、B2551 の基準番号は JGS 2551-2020。
// 国の要領の表の値を書き写したもの。(コード, 試験名称, JIS 規格番号, JGS 基準番号) (無いものは "")
pub(crate) const SOIL_TEST_CODES: &[(&str, &str, &str, &str)] = &[
    ("99999", "上記以外の試験", "", ""),
    ("A1201", "地盤材料試験のための乱した土の試料調製", "JIS A 1201-2020", "JGS 0101-2009"),
    ("B0102", "力学試験のための乱さない粘性土試料の取扱い", "", "JGS 0102-2020"),
    ("B0051", "地盤材料の工学的分類", "", "JGS 0051-2020"),
    ("A1202", "土粒子の密度試験", "JIS A 1202-2020", "JGS 0111-2009"),
    ("A1203", "土の含水比試験", "JIS A 1203-2020", "JGS 0121-2009"),
    ("B0122", "電子レンジを用いた土の含水比試験", "", "JGS 0122-2020"),
    ("B2134", "岩石の含水比試験", "", "JGS 2134-2020"),
    ("A1204", "土の粒度試験", "JIS A 1204-2020", "JGS 0131-2009"),
    ("B0132", "石分を含む地盤材料の粒度試験", "", "JGS 0132-2020"),
    ("A1223", "土の細粒分含有率試験", "JIS A 1223-2020", "JGS 0135-2009"),
    ("A1205", "土の液性限界・塑性限界試験", "JIS A 1205-2020", "JGS 0141-2009"),
    ("B0142", "フォールコーンを用いた土の液性限界試験", "", "JGS 0142-2020"),
    ("A1209", "土の収縮定数試験", "JIS A 1209-2020", "JGS 0145-2009"),
    ("B0151", "土の保水性試験", "", "JGS 0151-2020"),
    ("A1224", "砂の最小密度・最大密度試験", "JIS A 1224-2020", "JGS 0161-2009"),
    ("B0162", "礫の最小密度・最大密度試験", "", "JGS 0162-2020"),
    ("B0171", "凍上量予測のための土の凍上試験", "", "JGS 0171-2020"),
    ("B0172", "凍上性判定のための土の凍上試験", "", "JGS 0172-2020"),
    ("A1225", "土の湿潤密度試験", "JIS A 1225-2020", "JGS 0191-2009"),
    ("B2121", "岩石の吸水膨張試験", "", "JGS 2121-2020"),
    ("B2124", "岩石のスレーキング試験", "", "JGS 2124-2020"),
    ("B2125", "岩石の促進スレーキング試験", "", "JGS 2125-2020"),
    ("B2132", "岩石の密度試験", "", "JGS 2132-2020"),
    ("B0211", "土懸濁液の pH 試験", "", "JGS 0211-2020"),
    ("B0212", "土懸濁液の電気伝導度試験", "", "JGS 0212-2020"),
    ("A1226", "土の強熱減量試験", "JIS A 1226-2020", "JGS 0221-2009"),
    ("B0231", "土の有機炭素含有量試験", "", "JGS 0231-2020"),
    ("B0241", "土の水溶性成分含有量試験", "", "JGS 0241-2020"),
    ("B0251", "粘土鉱物判定のための試料調製", "", "JGS 0251-2020"),
    ("B0261", "土の陽イオン交換容量（ＣＥＣ）及び交換性陽イオン含有量の試験", "", "JGS 0261-2020"),
    ("B0271", "過酸化水素水による土及び岩石の酸性化可能性試験", "", "JGS 0271-2020"),
    ("A1218", "土の透水試験", "JIS A 1218-2020", "JGS 0311-2009"),
    ("B0312", "低透水性材料の透水試験", "", "JGS 0312-2018"),
    ("A1217", "土の段階載荷による圧密試験", "JIS A 1217-2021", "JGS 0411-2009"),
    ("A1227", "土の定ひずみ速度載荷による圧密試験", "JIS A 1227-2021", "JGS 0412-2009"),
    ("A1216", "土の一軸圧縮試験", "JIS A 1216-2020", "JGS 0511-2009"),
    ("B0520", "土の三軸試験の供試体作製・設置", "", "JGS 0520-2020"),
    ("B0521", "土の非圧密非排水(UU)三軸圧縮試験", "", "JGS 0521-2020"),
    ("B0522", "土の圧密非排水(CU)三軸圧縮試験", "", "JGS 0522-2020"),
    ("B0523", "土の圧密非排水(CUb)三軸圧縮試験", "", "JGS 0523-2020"),
    ("B0524", "土の圧密排水(CD)三軸圧縮試験", "", "JGS 0524-2020"),
    ("B0525", "土の K0 圧密非排水三軸圧縮(K0CUbC)試験", "", "JGS 0525-2020"),
    ("B0526", "土の K0 圧密非排水三軸伸張(K0CUbE)試験", "", "JGS 0526-2020"),
    ("B0527", "不飽和土の三軸圧縮試験", "", "JGS 0527-2020"),
    ("B0530", "粗粒土の三軸試験の供試体作製・設置", "", "JGS 0530-2020"),
    ("B0541", "土の繰返し非排水三軸試験", "", "JGS 0541-2020"),
    ("B0542", "土の変形特性を求めるための繰返し三軸試験", "", "JGS 0542-2020"),
    ("B0543", "土の変形特性を求めるための中空円筒供試体による繰返しねじりせん断試験", "", "JGS 0543-2020"),
    ("B0544", "ベンダーエレメント法による土のせん断波速度測定", "", "JGS 0544-2020"),
    ("B0550", "土のねじりせん断試験用中空円筒供試体の作製・設置", "", "JGS 0550-2020"),
    ("B0551", "土の中空円筒供試体によるねじりせん断試験", "", "JGS 0551-2020"),
    ("B0560", "土の圧密定体積一面せん断試験", "", "JGS 0560-2020"),
    ("B0561", "土の圧密定圧一面せん断試験", "", "JGS 0561-2020"),
    ("B2521", "岩石の一軸圧縮試験", "", "JGS 2521-2020"),
    ("B2531", "岩石の非圧密非排水（UU）三軸圧縮試験", "", "JGS 2531-2020"),
    ("B2532", "軟岩の圧密非排水（ＣＵ）三軸圧縮試験", "", "JGS 2532-2020"),
    ("B2533", "軟岩の圧密非排水（ＣＵb）三軸圧縮試験", "", "JGS 2533-2020"),
    ("B2534", "岩石の圧密排水（ＣＤ)三軸圧縮試験", "", "JGS 2534-2020"),
    ("B2541", "岩盤不連続面の一面せん断試験", "", "JGS 2541-2020"),
    ("B2551", "岩石の圧裂引張り試験", "", "JGS 2551-2020"),
    ("B2552", "岩石の一軸引張り試験", "", "JGS 2552-2020"),
    ("B2561", "岩石の多段階繰返し非排水三軸圧縮試験", "", "JGS 2561-2020"),
    ("B2562", "岩石の疲労特性を求めるための繰返し非排水三軸圧縮試験", "", "JGS 2562-2020"),
    ("B2563", "軟石の変形特性を求めるための繰返し三軸試験", "", "JGS 2563-2020"),
    ("B2564", "岩石の弾性波速度計測", "", "JGS 2564-2020"),
    ("A1210", "突固めによる土の締固め試験", "JIS A 1210-2020", "JGS 0711-2009"),
    ("A1228", "締固めた土のコーン指数試験", "JIS A 1228-2020", "JGS 0716-2009"),
    ("A1211", "CBR 試験", "JIS A 1211-2020", "JGS 0721-2009"),
    ("B0811", "安定処理土の突固めによる供試体作製", "", "JGS 0811-2020"),
    ("B0812", "安定処理土の静的締固めによる供試体作製", "", "JGS 0812-2020"),
    ("B0821", "安定処理土の締固めをしない供試体作製", "", "JGS 0821-2020"),
    ("B0831", "薬液注入による安定処理土の供試体作製", "", "JGS 0831-2020"),
    ("B0911", "ジオテキスタイルの開孔径試験方法 湿式開孔径試験", "", "JGS 0911-2020"),
    ("B0931", "ジオテキスタイル及びその関連製品の垂直方向透水性能試験", "", "JGS 0931-2020"),
    ("B0932", "ジオテキスタイル及びその関連製品の面内方向通水性能試験", "", "JGS 0932-2020"),
    ("B0941", "土とジオシンセティックスの一面せん断試験", "", "JGS 0941-2020"),
    ("B0942", "ジオシンセティックスの土中引抜き試験", "", "JGS 0942-2020"),
    ("B0004", "土質試験機用力計基準", "", "JGS 0004-2020"),
    ("B3811", "岩盤の工学的分類", "", "JGS 3811-2011"),
    ("B3821", "岩盤不連続面分布の幾何学的情報に関する調査", "", "JGS 3821-2011"),
    ("B1121", "地盤の電気検層", "", "JGS 1121-2012"),
    ("B1122", "地盤の弾性波速度検層", "", "JGS 1122-2012"),
    ("B1221", "固定ピストン式シンウォールサンプラーによる土試料の採取", "JIS A 1232-2023", "JGS 1221-2012"),
    ("B1222", "ロータリー式二重管サンプラーによる土試料の採取", "", "JGS 1222-2012"),
    ("B1223", "ロータリー式三重管サンプラーによる土試料の採取", "", "JGS 1223-2012"),
    ("B1224", "ロータリー式スリーブ内蔵二重管サンプラーによる試料の採取", "", "JGS 1224-2012"),
    ("B1231", "ブロックサンプリングによる土試料の採取", "", "JGS 1231-2012"),
    ("B3211", "ロータリー式チューブサンプリングによる軟岩の採取", "", "JGS 3211-2012"),
    ("B1311", "ボーリング孔を利用した砂質・礫質地盤の地下水位測定", "", "JGS 1311-2012"),
    ("B1312", "観測井による砂質・礫質地盤の地下水位測定", "", "JGS 1312-2012"),
    ("B1313", "ボーリング孔内に設置した電気式間隙水圧計による間隙水圧の測定", "", "JGS 1313-2012"),
    ("B1314", "単孔を利用した透水試験", "", "JGS 1314-2012"),
    ("B1315", "揚水試験", "", "JGS 1315-2012"),
    ("B1316", "締め固めた地盤の透水試験", "", "JGS 1316-2012"),
    ("B1317", "トレーサーによる地下水流動層検層", "", "JGS 1317-2012"),
    ("B1318", "単孔を利用した地下水流向流速測定", "", "JGS 1318-2015"),
    ("B1319", "地下水面より上の地盤を対象とした透水試験", "", "JGS 1319-2017"),
    ("B1321", "孔内水位回復法による岩盤の透水試験", "", "JGS 1321-2012"),
    ("B1322", "注水による岩盤の透水試験", "", "JGS 1322-2012"),
    ("B1323", "ルジオン試験", "", "JGS 1323-2012"),
    ("A1219", "標準貫入試験", "JIS A 1219-2013", ""),
    ("A1220", "機械式コーン貫入試験", "JIS A 1220-2013", ""),
    ("A1221", "スクリューウエイト貫入試験", "JIS A 1221-2020", ""),
    ("B1411", "原位置ベーンせん断試験", "", "JGS 1411-2012"),
    ("B1431", "ポータブルコーン貫入試験", "", "JGS 1431-2012"),
    ("B1433", "簡易動的コーン貫入試験", "", "JGS 1433-2012"),
    ("B1435", "電気式コーン貫入試験", "", "JGS 1435-2012"),
    ("B1437", "動的コーン貫入試験", "JIS A 1230-2018", "JGS 1437-2014"),
    ("B1441", "土壌硬度試験", "", "JGS 1441-2012"),
    ("B3411", "岩盤のシュミット式ハンマー試験", "", "JGS 3411-2012"),
    ("B3421", "岩石の点載荷試験", "", "JGS 3421-2012"),
    ("B3431", "針貫入試験", "", "JGS 3431-2012"),
    ("A1215", "道路の平板載荷試験", "JIS A 1215-2013", ""),
    ("A1222", "現場 CBR 試験", "JIS A 1222-2013", ""),
    ("B1521", "地盤の平板載荷試験", "", "JGS 1521-2012"),
    ("B1531", "地盤の指標値を求めるためのプレッシャーメータ試験", "", "JGS 1531-2012"),
    ("B3511", "岩盤のせん断試験", "", "JGS 3511-2012"),
    ("B3531", "地盤の物性を評価するためのプレッシャーメータ試験", "", "JGS 3531-2012"),
    ("B3532", "ボアホールジャッキ試験", "", "JGS 3532-2012"),
    ("B3541", "岩盤の原位置三軸圧縮試験", "", "JGS 3541-2020"),
    ("B3551", "岩盤の原位置一軸引張り試験", "", "JGS 3551-2020"),
    ("B1611", "突き砂による土の密度試験", "", "JGS 1611-2012"),
    ("B1612", "水置換による土の密度試験", "", "JGS 1612-2012"),
    ("A1214", "砂置換法による土の密度試験", "JIS A 1214-2013", ""),
    ("B1613", "コアカッターによる土の密度試験", "", "JGS 1613-2012"),
    ("B1614", "RI 計器による土の密度試験", "", "JGS 1614-2012"),
    ("B1711", "変位杭を用いた地表面変位測定", "", "JGS 1711-2012"),
    ("B1712", "沈下板を用いた地表面沈下量測定", "", "JGS 1712-2012"),
    ("B1718", "クロスアーム式沈下計を用いた盛土内鉛直変位測定", "", "JGS 1718-2012"),
    ("B1721", "水管式地盤傾斜計を用いた地表面の傾斜変動量測定", "", "JGS 1721-2012"),
    ("B1725", "伸縮計を用いた地表面移動量測定", "", "JGS 1725-2012"),
    ("B1731", "地中ひずみ計を用いた地すべり面測定", "", "JGS 1731-2012"),
    ("B3711", "岩盤の内空変位・天端沈下測定", "", "JGS 3711-2012"),
    ("B3721", "ボアホール・エクステンソメータによる岩盤内変位測定", "", "JGS 3721-2012"),
    ("B3722", "孔内傾斜計による地中変位測定", "", "JGS 3722-2012"),
    ("B3731", "ロックボルト引抜き試験", "", "JGS 3731-2012"),
    ("B3741", "埋設ひずみ法による初期地圧の測定", "", "JGS 3741-2012"),
    ("B3751", "円錐孔底ひずみ法による初期地圧の測定", "", "JGS 3751-2012"),
    ("B3761", "水圧破砕法による初期地圧の測定", "", "JGS 3761-2017"),
    ("B1911", "ロータリー式スリーブ内蔵二重管サンプラーによる環境化学分析のための試料の採取", "", "JGS 1911-2012"),
    ("B1912", "打撃貫入法による環境化学分析のための試料の採取", "", "JGS 1912-2012"),
    ("B1921", "環境化学分析のための表層土試料の採取", "", "JGS 1921-2012"),
    ("B1931", "観測井からの環境化学分析のための地下水試料の採取", "", "JGS 1931-2012"),
    ("B1941", "環境化学分析のための土中ガス試料の直接導入による採取", "", "JGS 1941-2012"),
    ("B1942", "環境化学分析のための土中ガス試料の能動的採取", "", "JGS 1942-2012"),
    ("B1943", "環境化学分析のための土中ガス試料の受働的採取", "", "JGS 1943-2012"),
    ("B1951", "不飽和地盤の透気試験", "", "JGS 1951-2012"),
    ("B1811", "杭の押込み試験", "", "JGS 1811-2002"),
    ("B1812", "杭の先端載荷試験", "", "JGS 1812-2002"),
    ("B1813", "杭の引抜き試験", "", "JGS 1813-2002"),
    ("B1814", "杭の鉛直交番載荷試験", "", "JGS 1814-2002"),
    ("B1815", "杭の急速載荷試験", "", "JGS 1815-2002"),
    ("B1816", "杭の衝撃載荷試験", "", "JGS 1816-2002"),
    ("B1831", "杭の水平載荷試験", "", "JGS 1831-2010"),
    ("B4001", "性能設計概念に基づいた基礎構造物等に関する設計原則", "", "JGS 4001-2004"),
    ("B4101", "グラウンドアンカー設計・施工基準", "", "JGS 4101-2012"),
    ("C0110", "原位置岩盤の平板載荷試験", "", ""),
    ("C0120", "原位置岩盤のせん断試験", "", ""),
    ("C0130", "岩盤の孔内載荷試験", "", ""),
];
/// R8.2 の正誤表で消えた試験の名前 (コードは残り、別の試験を指すようになったもの)
pub(crate) const SOIL_TEST_RENAMED: &[(&str, &str)] = &[("B2564", "パルス透過法による岩石の超音波速度測定")];
pub(crate) fn soil_row(code: &[u16]) -> Option<&'static (&'static str, &'static str, &'static str, &'static str)> {   // 土質試験の符号から表の行を引く
    SOIL_TEST_CODES.iter().find(|r| eqs(code, r.0))
}
pub(crate) fn soil_renamed(code: &[u16]) -> Option<&'static str> { SOIL_TEST_RENAMED.iter().find(|r| eqs(code, r.0)).map(|r| r.1) }   // 土質試験の古い記号に当たる新しい記号
/// 試験コードの試験名称。表に無ければ ''
pub(crate) fn soil_test_name(code: &[u16]) -> &'static str { soil_row(&upper(trim(code))).map_or("", |r| r.1) }
/// 規格・基準の番号から年を除いたもの (例 'JGS 0561-2020' → 'JGS0561')。比べるときに使う。/(JIS\s*A|JGS)\s*(\d{4})/i の最初の合う所
pub(crate) fn soil_std_key(v: &[u16]) -> S {
    let v: S = v.iter().map(|&c| if (0xFF01..=0xFF5E).contains(&c) { c - 0xFEE0 } else { c }).collect();
    let lc = |c: u16| if (0x41..=0x5A).contains(&c) { c + 32 } else { c };
    let at = |i: usize, s: &str| -> bool { let s = w(s); i + s.len() <= v.len() && (0..s.len()).all(|k| lc(v[i + k]) == s[k]) };
    let ws = |mut i: usize| { while i < v.len() && js_ws(v[i]) { i += 1; } i };
    for i in 0..v.len() {
        let mut head: Option<(usize, S)> = None;
        if at(i, "jis") {
            let j = ws(i + 3);
            if at(j, "a") { head = Some((j + 1, v[i..j + 1].to_vec())); }
        }
        if head.is_none() && at(i, "jgs") { head = Some((i + 3, v[i..i + 3].to_vec())); }
        let Some((e, h)) = head else { continue };
        let j = ws(e);
        if j + 4 <= v.len() && v[j..j + 4].iter().all(|&c| digit(c)) {
            let mut out = upper(&h.into_iter().filter(|&c| !js_ws(c)).collect::<S>());
            out.extend_from_slice(&v[j..j + 4]);
            return out;
        }
    }
    S::new()
}

// ---- CAD 製図基準の図面・SAF・ラスタのファイル名 (CAD 製図基準 令和 7 年 12 月 1-5-2〜1-5-4、地質の正誤表 2026-08-27・09-04) ----
//   図面番号 (半角数字 3 字) + ライフサイクル (S・D・C・M) + 整理番号 (0〜9・A〜Z) + 図面種類 (英大文字 2 字) + 改訂履歴 (0〜9・A〜Z) の 8 字、
//   続けて「-」で始まるユーザ定義領域 (「-」を含めて 52 字以下)。全体 64 字以下。古い形 (平成 16〜20 年) は ライフサイクル + 整理番号 + 図面種類 + 図面番号 + 改訂履歴
pub(crate) struct CadName { pub new: bool, pub number: S, pub life: S, pub seq: S, pub kind: S, pub rev: S, pub user: S, pub ext: S }
const CAD_NAME_MAX: usize = 64;
const CAD_USER_MAX: usize = 52;
fn life(c: u16) -> bool { matches!(c, 0x53 | 0x44 | 0x43 | 0x4D) }   // ライフサイクルの字 (S・D・C・M) か
/// ファイル名 (フォルダを除く) を読む。形に合わなければ None
pub(crate) fn cad_name(file: &[u16]) -> Option<CadName> {
    let dot = file.iter().rposition(|&c| c == 0x2E)?;
    if dot == 0 { return None; }
    let (b, ext) = (&file[..dot], upper(&file[dot + 1..]));
    if b.len() >= 8 && b[..3].iter().all(|&c| digit(c)) && life(b[3]) && an(b[4]) && upper_az(b[5]) && upper_az(b[6]) && an(b[7])
        && (b.len() == 8 || (b[8] == 0x2D && !b[9..].iter().any(|&c| line_end(c)))) {
        return Some(CadName { new: true, number: b[..3].to_vec(), life: vec![b[3]], seq: vec![b[4]], kind: b[5..7].to_vec(), rev: vec![b[7]], user: if b.len() > 8 { b[9..].to_vec() } else { S::new() }, ext });
    }
    if b.len() == 8 && life(b[0]) && an(b[1]) && upper_az(b[2]) && upper_az(b[3]) && b[4..7].iter().all(|&c| digit(c)) && an(b[7]) {
        return Some(CadName { new: false, number: b[4..7].to_vec(), life: vec![b[0]], seq: vec![b[1]], kind: b[2..4].to_vec(), rev: vec![b[7]], user: S::new(), ext });
    }
    None
}
/// 図面のファイル名の指摘 (合っていれば空)
pub(crate) fn cad_name_issues(file: &[u16]) -> Vec<S> {
    let mut out = Vec::new();
    let Some(n) = cad_name(file) else {
        out.push(w("図面のファイル名が CAD 製図基準の形 (図面番号 3 字・ライフサイクル・整理番号・図面種類 2 字・改訂履歴、続けて「-」とユーザ定義領域。例 001D0PL1-平面図.P21) に合いません"));
        return out;
    };
    let fl = cp_len(file);
    if fl > CAD_NAME_MAX { out.push(w(&format!("図面のファイル名が {CAD_NAME_MAX} 字を超えています ({fl} 字)"))); }
    if n.new && file.contains(&0x2D) {
        let ul = cp_len(&n.user) + 1;
        if ul > CAD_USER_MAX { out.push(w(&format!("図面のファイル名のユーザ定義領域が「-」を含めて {CAD_USER_MAX} 字を超えています ({ul} 字)"))); }
        if n.user.is_empty() { out.push(w("図面のファイル名の「-」の後ろが空です")); }
        if n.user.iter().any(|&c| (0x61..=0x7A).contains(&c)) { out.push(w("図面のファイル名のユーザ定義領域に半角の英小文字があります (半角は英数大文字)")); }
        if n.user.iter().any(|&c| js_ws(c) || c == 0x3000) { out.push(w("図面のファイル名のユーザ定義領域に空白があります")); }
        if n.user.iter().any(|&c| (0xFF61..=0xFF9F).contains(&c)) { out.push(w("図面のファイル名のユーザ定義領域に半角カナがあります")); }
        else if n.user.iter().any(|&c| matches!(c, 0x21..=0x2C | 0x2E | 0x2F | 0x3A..=0x40 | 0x5B..=0x5E | 0x60 | 0x7B..=0x7E)) { out.push(w("図面のファイル名のユーザ定義領域に半角の記号があります (半角は英数大文字。- と _ は使える)")); }
        else {
            let c = machine_dep(&n.user);
            if !c.is_empty() { let mut m = w("図面のファイル名のユーザ定義領域に機種依存文字「"); m.extend(c); m.extend(w("」があります")); out.push(m); }
        }
    }
    out
}
// 図面種類の 2 字と名前 (CAD 製図基準 令和 7 年 12 月 付属資料 1「ファイル名一覧」2-1 道路〜2-9 ダム。同じ略語が分野で違う図を指すものは「・」で並べる)。
// GEO_KINDS は地質・土質調査成果電子納品要領 R8.2 の第 3 編・第 4 編の表 (2026-08-27・09-04 の正誤表の後)
const CAD_KINDS: &[(&str, &str)] = &[
    ("AE", "その他施設図付帯設備用"),
    ("AL", "線形図"),
    ("AR", "道路線形図"),
    ("AS", "付帯構造物図・付帯工詳細図・付帯物詳細図・付属物設計図"),
    ("BR", "支承図"),
    ("CB", "横げた図"),
    ("CE", "掘削横断図"),
    ("CM", "製作キャンバー図"),
    ("CP", "施工計画図・基礎工処理計画図"),
    ("CR", "堆砂地横断図"),
    ("CS", "横断図・標準横断図"),
    ("DD", "堤体下流面図"),
    ("DF", "用排水工詳細図・排水設備詳細図"),
    ("DH", "立坑構造詳細図"),
    ("DL", "細部構造図・細部詳細図"),
    ("DP", "用排水系統図・基礎工詳細図・堤体平面図"),
    ("DR", "排水装置図・堤体横断面図"),
    ("DS", "構造物詳細図・堤体標準断面図"),
    ("DT", "立坑仮設構造物詳細図"),
    ("DU", "堤体上流面図"),
    ("DW", "水替え工法図"),
    ("EJ", "伸縮装置図"),
    ("EW", "土工図"),
    ("FB", "床組図"),
    ("GA", "橋台構造一般図"),
    ("GF", "基礎工一般図・基礎構造一般図"),
    ("GP", "橋脚構造一般図"),
    ("GS", "構造一般図・本体工一般図・特殊部構造図"),
    ("GT", "立坑仮設構造物一般図"),
    ("GV", "一般図・全体一般図"),
    ("HR", "高欄防護柵図"),
    ("IP", "交差点位置図"),
    ("IW", "検査路図"),
    ("JN", "継手詳細図"),
    ("LC", "位置図"),
    ("LH", "立坑位置図"),
    ("LR", "セグメント配置図"),
    ("LS", "小構造物図・打設順序図"),
    ("LT", "横構図"),
    ("MC", "土積図"),
    ("MG", "主げた図"),
    ("MM", "主構図"),
    ("NB", "遮音壁図"),
    ("PF", "縦断図・一般縦断図"),
    ("PL", "平面図・一般平面図・全体平面図"),
    ("PR", "埋設物件平面図"),
    ("PS", "管路部構造図"),
    ("PV", "舗装工詳細図"),
    ("RA", "橋台配筋図"),
    ("RB", "配筋図・支保工詳細図・特殊部配筋図"),
    ("RF", "基礎配筋図"),
    ("RH", "立坑配筋図"),
    ("RL", "二次覆工配筋図"),
    ("RP", "橋脚配筋図"),
    ("RR", "セグメント配筋図"),
    ("RS", "本体工補強鉄筋図"),
    ("SH", "立坑構造一般図"),
    ("SL", "床版図・系統図"),
    ("SS", "標準横断図・標準断面図"),
    ("ST", "応力図"),
    ("SW", "対傾構図"),
    ("TC", "仮設横断図"),
    ("TF", "仮設全体縦断図"),
    ("TL", "仮設全体平面図"),
    ("TP", "全体図"),
    ("TS", "仮設図・仮設構造図・仮設工詳細図"),
    ("VP", "坑門工一般図"),
    ("VS", "構造図・本体工詳細図・立坑全体一般図"),
    ("WP", "施工要領図・防水工図"),
];
const GEO_KINDS: &[(&str, &str)] = &[
    ("GP", "地質平面図"),
    ("GF", "地質縦断図"),
    ("GC", "地質断面図"),
    ("GH", "地質水平断面図"),
    ("GT", "地質斜め断面図"),
    ("GD", "地質展開図"),
];
const CAD_LIFE: &[(&str, &str)] = &[
    ("S", "測量"),
    ("D", "設計"),
    ("C", "施工"),
    ("M", "維持管理"),
];
fn look(t: &[(&'static str, &'static str)], k: &[u16]) -> Option<&'static str> { t.iter().find(|r| eqs(k, r.0)).map(|r| r.1) }   // 表から記号 k の名前を引く
/// 図面種類の名前。地質 (BORING の下) は地質の表を先に引く。無ければ ''
pub(crate) fn cad_kind_name(kind: &[u16], geology: bool) -> &'static str {
    (if geology { look(GEO_KINDS, kind) } else { None }).or_else(|| look(CAD_KINDS, kind)).or_else(|| if geology { None } else { look(GEO_KINDS, kind) }).unwrap_or("")
}
/// 図面のフォルダのラスタの拡張子 (1-5-4)
pub(crate) fn cad_raster_ext(e: &[u16]) -> bool { eqs(e, "TIF") || eqs(e, "JPG") }
/// 属性の欄に出す 1 行 (例「図面番号 001・設計 (D)・整理番号 0・平面図 (PL)・改訂履歴 1」)。名前が形に合わなければ ''
pub(crate) fn cad_name_label(file: &[u16], geology: bool) -> S {
    let Some(n) = cad_name(file) else { return S::new() };
    let raster = cad_raster_ext(&n.ext);
    let kind = cad_kind_name(&n.kind, geology);
    let mut s = w("図面番号 ");
    s.extend(&n.number); s.extend(w("・"));
    match look(CAD_LIFE, &n.life) { Some(l) => s.extend(w(l)), None => s.extend(&n.life) }
    s.extend(w(" (")); s.extend(&n.life); s.extend(w(")・整理番号 ")); s.extend(&n.seq); s.extend(w("・"));
    if !kind.is_empty() { s.extend(w(kind)); s.extend(w(" (")); s.extend(&n.kind); s.extend(w(")")); }
    else { s.extend(w("図面種類 ")); s.extend(&n.kind); s.extend(w(" (基準の表に無い略語)")); }
    s.extend(w("・"));
    if raster && n.new { s.extend(w("改訂履歴またはラスタの番号 ")); s.extend(&n.rev); }
    else { s.extend(w("改訂履歴 ")); s.extend(&n.rev); if eqs(&n.rev, "Z") { s.extend(w(" (最終成果)")); } }
    if !n.new { s.extend(w(" [旧基準の名前]")); }
    s
}

// ---- 機種依存文字 (JIS X 0208 に無い字) ----
// JIS X 0208 の文字の集まり (Shift_JIS の 1〜8 区・16〜84 区を、ブラウザーの Shift_JIS の読み (WHATWG) で文字にしたもの)。ASCII と半角カナの
// ほかで、この集まりに無い字を機種依存文字とする。丸数字・ローマ数字・括弧付き・単位の組文字 (IZON の範囲) は先に見る
static JIS: OnceLock<Vec<u64>> = OnceLock::new();
fn jis_has(c: u32) -> bool {   // JIS X 0208 にある文字か
    if c > 0xFFFF { return false; }
    let t = JIS.get_or_init(|| {
        let mut set = vec![0u64; 0x10000 / 64];
        let add = |set: &mut Vec<u64>, c: u32| set[(c >> 6) as usize] |= 1 << (c & 63);
        let has = |set: &Vec<u64>, c: u32| set[(c >> 6) as usize] >> (c & 63) & 1 == 1;
        let leads = (0x81u8..=0x84).chain(0x88..=0x9F).chain(0xE0..=0xEA);
        for l in leads {
            for t in 0x40u8..=0xFC {
                if t == 0x7F { continue; }
                let pair = [l, t];
                let (s, _) = encoding_rs::SHIFT_JIS.decode_without_bom_handling(&pair);
                let u: Vec<u16> = s.encode_utf16().collect();
                if u.len() == 1 && u[0] != 0xFFFD { add(&mut set, u[0] as u32); }
            }
        }
        // 同じ符号を Unicode の別の字で表す組 (〜 と ～、‖ と ∥、− と －、¢ £ ¬ と全角、— と ―、¥ と \、‾ と ~)
        for (a, b) in [(0x301C, 0xFF5E), (0x2016, 0x2225), (0x2212, 0xFF0D), (0x00A2, 0xFFE0), (0x00A3, 0xFFE1), (0x00AC, 0xFFE2), (0x2014, 0x2015), (0x00A5, 0x005C), (0x203E, 0x007E)] {
            if has(&set, a) || has(&set, b) || b < 0x80 { add(&mut set, a); add(&mut set, b); }
        }
        set
    });
    t[(c >> 6) as usize] >> (c & 63) & 1 == 1
}
fn izon(c: u16) -> bool { matches!(c, 0x2460..=0x24FF | 0x2160..=0x217F | 0x3220..=0x325F | 0x3280..=0x33FF) }   // 囲み文字・ローマ数字・単位などの記号の字か
/// 機種依存文字 (JIS X 0208 に無い字) の最初の 1 字。無ければ空
pub(crate) fn machine_dep(v: &[u16]) -> S {
    if let Some(&c) = v.iter().find(|&&c| izon(c)) { return vec![c]; }
    let mut i = 0;
    while i < v.len() {
        let c = v[i];
        let (cp, n) = if (0xD800..0xDC00).contains(&c) && i + 1 < v.len() && (0xDC00..0xE000).contains(&v[i + 1]) {
            (0x10000 + (((c as u32) - 0xD800) << 10) + (v[i + 1] as u32 - 0xDC00), 2)
        } else { (c as u32, 1) };
        if !(cp < 0x80 || (0xFF61..=0xFF9F).contains(&cp)) && !jis_has(cp) { return v[i..i + n].to_vec(); }
        i += n;
    }
    S::new()
}

// ---- 日付・年度 ----
/// CCYY-MM-DD のありうる日付か (JS の Date.UTC と同じく、0〜99 年は 1900 年代として月の日数を見る)
pub(crate) fn valid_date(v: &[u16]) -> bool {
    if v.len() != 10 || v[4] != 0x2D || v[7] != 0x2D || ![0, 1, 2, 3, 5, 6, 8, 9].iter().all(|&i| digit(v[i])) { return false; }
    let n = |a: usize, b: usize| v[a..b].iter().fold(0i64, |s, &c| s * 10 + (c - 0x30) as i64);
    let (mut y, mo, d) = (n(0, 4), n(5, 7), n(8, 10));
    if !(1..=12).contains(&mo) || d < 1 { return false; }
    if y <= 99 { y += 1900; }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = match mo { 2 => if leap { 29 } else { 28 }, 4 | 6 | 9 | 11 => 30, _ => 31 };
    d <= dim
}
/// 発注年度の値を西暦の年に (「2025」「2025年度」。和暦や 2 桁は None)
pub(crate) fn fiscal_year(v: &[u16]) -> Option<i64> {
    let t: S = fw_digits(&v.iter().copied().filter(|&c| !js_ws(c)).collect::<S>());
    if t.len() < 4 || !t[..4].iter().all(|&c| digit(c)) { return None; }
    let rest = &t[4..];
    if !(rest.is_empty() || eqs(rest, "年") || eqs(rest, "年度")) { return None; }
    Some(t[..4].iter().fold(0i64, |s, &c| s * 10 + (c - 0x30) as i64))
}

// ---- DTD (要素の宣言から、必須の子と葉を読む) ----
pub(crate) struct DtdElem { pub required: Vec<S>, pub pcdata: bool }
/// DTD の要素の宣言を出てきた順に (同じ名前が 2 度あれば後のものが勝つ。並びは最初の位置)
pub(crate) fn parse_dtd_list(text: &[u16]) -> Vec<(S, DtdElem)> {
    // 注釈 <!-- … --> を除く
    let mut src = S::with_capacity(text.len());
    let (open, close) = (w("<!--"), w("-->"));
    let mut i = 0;
    while i < text.len() {
        if let Some(a) = find(text, &open, i)
            && let Some(b) = find(text, &close, a + 4) { src.extend_from_slice(&text[i..a]); i = b + 3; continue; }
        src.extend_from_slice(&text[i..]);
        break;
    }
    let mut out: Vec<(S, DtdElem)> = Vec::new();
    let key = w("<!ELEMENT");
    let mut p = 0;
    while let Some(a) = find(&src, &key, p) {
        let mut j = a + key.len();
        let ws0 = j;
        while j < src.len() && js_ws(src[j]) { j += 1; }
        let ns = j;
        while j < src.len() && !js_ws(src[j]) && src[j] != 0x3E { j += 1; }
        if ns == ws0 || ns == j || j >= src.len() || !js_ws(src[j]) { p = a + 1; continue; }
        let name = src[ns..j].to_vec();
        while j < src.len() && js_ws(src[j]) { j += 1; }
        let Some(gt) = src[j..].iter().position(|&c| c == 0x3E).map(|k| k + j) else { p = a + 1; continue };
        let model = trim(&src[j..gt]).to_vec();
        p = gt + 1;
        out.push((name, dtd_model(&model)));
    }
    out
}
fn dtd_model(model: &[u16]) -> DtdElem {   // DTD の要素の内容モデルを読む (#PCDATA の有無など)
    let pcdata = contains(model, &w("#PCDATA"));
    let mut required = Vec::new();
    let mut inner: &[u16] = model;
    if inner.first() == Some(&0x28) { inner = &inner[1..]; }
    let n = inner.len();
    if n >= 1 && inner[n - 1] == 0x29 { inner = &inner[..n - 1]; }
    else if n >= 2 && matches!(inner[n - 1], 0x3F | 0x2A | 0x2B) && inner[n - 2] == 0x29 { inner = &inner[..n - 2]; }
    let mn = model.len();
    let optional_group = mn >= 2 && matches!(model[mn - 1], 0x3F | 0x2A) && model[mn - 2] == 0x29;
    if !pcdata && !optional_group && !eqs(model, "EMPTY") && !eqs(model, "ANY") {
        let mut depth = 0i64;
        let mut cur = S::new();
        let mut items: Vec<S> = Vec::new();
        for &ch in inner {
            if ch == 0x28 { depth += 1; }
            if ch == 0x29 { depth -= 1; }
            if ch == 0x2C && depth == 0 { items.push(trim(&cur).to_vec()); cur.clear(); } else { cur.push(ch); }
        }
        if !trim(&cur).is_empty() { items.push(trim(&cur).to_vec()); }
        if !(items.len() == 1 && items[0].contains(&0x7C)) {
            for it in &items {
                if !it.is_empty() && it.iter().all(|&c| !js_ws(c) && !matches!(c, 0x28 | 0x29 | 0x7C | 0x3F | 0x2A | 0x2C | 0x25)) {
                    let mut r = it.clone();
                    if r.last() == Some(&0x2B) { r.pop(); }
                    required.push(r);
                }
            }
        }
    }
    DtdElem { required, pcdata }
}
pub(crate) fn parse_dtd(text: &[u16]) -> HashMap<S, DtdElem> { parse_dtd_list(text).into_iter().collect() }   // DTD の文字から要素の表を作る
