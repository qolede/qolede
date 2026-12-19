// 【追加 0.11341】地質・土質の XML で分け合う小さな表 (src/common/soil-test-codes.ts の geodeticName を移した。土質試験の表 (soil.rs) と
// 柱状図 (boring.rs) が使う)。
use crate::xml::trim;

/// 測地系のコードの名前 (要領の表。00〜03 と 1 桁の古い書き方)。表にないコードはそのコードを添えて知らせる。
/// 0.11332 までの TypeScript は表をふつうの物で引いたので、toString・constructor のような名前で物の関数を拾った。表そのものの名前だけを見る
pub(crate) fn geodetic_name(code: &[u16]) -> String {
    let c = String::from_utf16_lossy(trim(code));
    if c.is_empty() { return String::new(); }
    let two = [("00", "日本測地系 (旧)"), ("01", "世界測地系 (JGD2000)"), ("02", "世界測地系 (JGD2011)"), ("03", "世界測地系 (JGD2024)")];
    if let Some((_, n)) = two.iter().find(|(k, _)| *k == c) { return format!("{} [{}]", n, c); }
    match c.as_str() {
        "0" => "日本測地系 (旧) [0]".into(),
        "1" => "世界測地系 [1]".into(),
        "2" => "世界測地系 (JGD2011) [2]".into(),
        "3" => "世界測地系 (JGD2024) [3]".into(),
        _ => format!("コード {} (要領の表にありません)", c),
    }
}
