// 花子の図面の塗りの模様。番号と見え方の対応は docs/formats/hanako-jhd.md の「塗りの模様の番号」。
// ファイルには模様の番号だけがあり、点や線の間隔は無いので、間隔と線の太さは見た目が近くなる値を置いている。
use std::fmt::Write;

/// 模様の地 (2 色め) を塗るかの決め方
#[derive(Clone, Copy)]
pub(crate) enum Ground {
    /// 花子 9 以降 (.jhd)。地を塗ると分かっているのは 4・5・7 だけ。中の値は、記録の +16 の下の 1 ビットが 0 か
    Drawing(bool),
    /// 古い版 (.jbh)。2 色め (+32) が地の色かは分かっていないので、模様の地は塗らない (2 色めは、色の変わる塗りだけ)
    Old,
}

/// 塗りの色 c1 と地の色 c2 と番号 no から、[SVG の defs, fill の値]。id は図面の中で重ならない番号
pub(crate) fn fill(no: i64, id: i64, c1: &str, c2: &str, ground: Ground) -> (String, String) {
    match no {
        0 => return (String::new(), c1.to_string()),
        1 => return (String::new(), "none".to_string()),
        96 | 128 | 192 | 255 => return (String::new(), "#000000".to_string()),
        // 色の変わる塗り。向きを決める欄は分かっていない。.jhd は上から下へ、古い版は見本で見えた左上から右下へ
        256 => return (format!("<defs><linearGradient id=\"g{id}\" x1=\"0\" y1=\"0\" x2=\"{}\" y2=\"1\"><stop offset=\"0\" stop-color=\"{c1}\"/><stop offset=\"1\" stop-color=\"{c2}\"/></linearGradient></defs>", if matches!(ground, Ground::Old) { 1 } else { 0 }), format!("url(#g{id})")),
        _ => {}
    }
    let name = format!("p{id}");
    let paint = format!("url(#{name})");
    let under = match ground { Ground::Drawing(bare) => matches!(no, 4 | 5) || (no == 7 && bare), Ground::Old => false };
    if matches!(no, 6 | 8 | 9 | 10 | 13 | 16 | 27) {
        return (format!("<defs>{}</defs>", crate::taro_fig::tile(no as usize, &name, c1)), paint);
    }
    let line = |d: &str, w: u32| format!("<path d=\"{d}\" fill=\"none\" stroke=\"{c1}\" stroke-width=\"{w}\"/>");
    let dot = |x: u32, y: u32, r: u32| format!("<circle cx=\"{x}\" cy=\"{y}\" r=\"{r}\" fill=\"{c1}\"/>");
    // [1 升の大きさ, 傾き (度), 絵]。45 度は右上がり、-45 度は右下がり (縦線を回す)
    let (step, turn, art) = match no {
        2 | 3 => (20, if no == 2 { 45 } else { -45 }, line("M10 0V20", 12)),
        4 | 5 => (48, if no == 4 { 45 } else { -45 }, line("M12 0V48", 24)),
        7 => (20, -45, line("M10 0V20", 8)),
        12 => (40, 0, line("M20 0V40", 6)),
        14 => (56, 0, line("M28 0V56", 6)),
        11 => (20, 90, line("M10 0V20", 6)),
        15 => (56, 90, line("M28 0V56", 6)),
        17 => (14, 45, dot(7, 7, 6)),
        18 => (16, 0, line("M8 0V16M0 8H16", 3)),
        19 | 20 => (40, 0, line("M20 0V40M0 20H40", if no == 19 { 10 } else { 4 })),
        21 => (40, 45, line("M20 0V40M0 20H40", 5)),
        22 => (14, 45, dot(7, 7, 5)),
        23 | 24 => { let r = if no == 23 { 5 } else { 4 }; (24, 0, dot(6, 6, r) + &dot(18, 18, r)) }
        25 => (14, 45, dot(7, 7, 3)),
        26 => (32, 45, dot(16, 16, 5)),
        28 => (56, 0, dot(28, 28, 5)),
        29 => (40, 0, line("M0 26L10 14L20 26L30 14L40 26", 4)),
        30 => (40, 45, dot(20, 20, 14)),
        31 => (24, 45, dot(12, 12, 7)),
        32 => (32, 30, dot(16, 16, 4)),
        33 => (32, 0, dot(16, 16, 4)),
        34 => (40, 0, dot(20, 20, 4)),
        35 => (32, 0, dot(4, 4, 3) + &dot(12, 4, 3) + &dot(20, 4, 3) + &dot(28, 4, 3) + &dot(4, 12, 3) + &dot(4, 20, 3) + &dot(4, 28, 3)),
        36 => (40, 0, line("M10 30L30 10", 6)),
        37 => (40, 0, line("M10 10L30 30", 6)),
        38 => (40, 0, line("M20 0C30 10 30 10 20 20C10 30 10 30 20 40", 4)),
        39 => (40, 0, line("M0 20C10 10 10 10 20 20C30 30 30 30 40 20", 4)),
        40 => (16, 0, line("M5 0L11 4L5 8L11 12L5 16", 3)),
        44 => (32, 30, line("M16 0V32", 6)),
        48 => (40, 0, line("M4 10H16M24 30H36", 5)),
        49 => (24, 0, line("M7 7L17 17M17 7L7 17", 3)),
        50 => (32, 70, line("M16 0V32", 6)),
        56 => (24, 0, line("M0 12C4 6 8 6 12 12C16 18 20 18 24 12", 3)),
        64 => (48, 45, line("M24 0V48M0 24H48", 12)),
        // 知らない番号は、色 1 の点の模様 (地の色で塗ると、白い地では図形が見えなくなる)
        _ => (24, 0, "<circle cx=\"6\" cy=\"6\" r=\"4.5\" fill=\"C\"/><circle cx=\"18\" cy=\"18\" r=\"4.5\" fill=\"C\"/>".replace('C', c1)),
    };
    let mut defs = format!("<defs><pattern id=\"{name}\" width=\"{step}\" height=\"{step}\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate({turn})\">");
    if under { let _ = write!(defs, "<rect width=\"{step}\" height=\"{step}\" fill=\"{c2}\"/>"); }
    let _ = write!(defs, "{art}</pattern></defs>");
    (defs, paint)
}
