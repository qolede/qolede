// 花子の図面の塗りの模様。番号と見え方の対応は docs/formats/hanako-jhd.md の「塗りの模様の番号」。
// ファイルには模様の番号だけがあり、点や線の間隔は無いので、間隔と線の太さは見た目が近くなる値を置いている。
use std::fmt::Write;
use crate::jtd_fig::B;

/// どちらの形の図面か。bare は、記録の +16 の下の 1 ビットが 0 (模様の地を 2 色めで塗る。1 なら透ける)
#[derive(Clone, Copy)]
pub(crate) enum Ground {
    /// 花子 9 以降 (.jhd)
    Drawing(bool),
    /// 古い版 (.jbh)
    Old(bool),
}

/// 模様の番号と、8 行ぶんの点 (上の行が上の桁、左の点が最上位)
const BITS: [(i64, u64); 56] = [
    (2, 0xEEDDBB77EEDDBB77),
    (3, 0x77BBDDEE77BBDDEE),
    (4, 0x70E0C183070E1C38),
    (5, 0x83C1E070381C0E07),
    (6, 0x1122448811224488),
    (7, 0x1188442211884422),
    (8, 0x0204081020408001),
    (9, 0x2010080402018040),
    (10, 0x5555555555555555),
    (11, 0x00FF00FF00FF00FF),
    (12, 0x8888888888888888),
    (13, 0x00FF000000FF0000),
    (14, 0x0404040404040404),
    (15, 0x00FF000000000000),
    (16, 0x55AA55AA55AA55AA),
    (17, 0xFFAAFFAAFFAAFFAA),
    (18, 0xFF444444FF444444),
    (19, 0x81818181FFFF8181),
    (20, 0x80808080FF808080),
    (21, 0x0609906060900906),
    (22, 0x6600990066009900),
    (23, 0x4444111144441111),
    (24, 0xAA005500AA005500),
    (25, 0x5500550055005500),
    (26, 0x0011000000440000),
    (27, 0x0011000000110000),
    (30, 0x1BD8C00C8DB13003),
    (31, 0x0840021001200480),
    (32, 0x0000022000000110),
    (33, 0x0000900004000090),
    (35, 0x0088008000AA0080),
    (36, 0x0001020408100000),
    (41, 0x0000996600009966),
    (46, 0x336666CCCC999933),
    (49, 0x4080000804020020),
    (50, 0x30C0030C30C0030C),
    (51, 0x1806816018068160),
    (53, 0x3C0FC3F03C0FC3F0),
    (54, 0xC183070783C1E0E0),
    (55, 0x1E0C0000C0E1F33F),
    (60, 0x80FF080808FF8080),
    (61, 0x3810204080018344),
    (64, 0x3C7E3C99C3E7C399),
    (68, 0x2250882588502205),
    (69, 0x15AA150A0400040A),
    (70, 0x11A44A11A411A44A),
    (71, 0x2B44A49A11718A94),
    (72, 0x0022440000224400),
    (73, 0x4400110044001100),
    (75, 0x1100490011005400),
    (77, 0x8800AA008800AA00),
    (79, 0xAA00A200AA002A00),
    (81, 0x5508550055805500),
    (83, 0xAA44AA00AA44AA00),
    (87, 0xAA11AA44AA11AA44),
    (89, 0x8787878778787878),
];

/// 8 × 8 の点の模様の defs。bits は上の行が上の桁で、左の点が最上位。base は地の色 (無ければ地は透ける)
pub(crate) fn dots(name: &str, bits: u64, c1: &str, base: Option<&str>) -> String {
    let mut d = String::new();
    for (y, row) in bits.to_be_bytes().iter().enumerate() {
        let mut x = 0;
        while x < 8 {
            let n = (row << x).leading_ones().min(8 - x);
            if n > 0 { let _ = write!(d, "M{x} {y}h{n}v1h-{n}z"); }
            x += n.max(1);
        }
    }
    let base = base.map_or_else(String::new, |c| format!("<rect width=\"8\" height=\"8\" fill=\"{c}\"/>"));
    format!("<defs><pattern id=\"{name}\" width=\"8\" height=\"8\" patternUnits=\"userSpaceOnUse\" patternTransform=\"scale(10.583)\">{base}<path d=\"{d}\" fill=\"{c1}\"/></pattern></defs>")
}

/// 塗りの色 c1 と地の色 c2 と番号 no から、[SVG の defs, fill の値]。id は図面の中で重ならない番号
pub(crate) fn fill(no: i64, id: i64, c1: &str, c2: &str, ground: Ground) -> (String, String) {
    match no {
        0 => return (String::new(), c1.to_string()),
        1 => return (String::new(), "none".to_string()),
        96 | 128 | 192 | 255 => return (String::new(), "#000000".to_string()),
        // 色の変わる塗り (.jhd の形の指定が読めないときと、古い版)。.jhd は上から下へ、古い版は見本で見えた左上から右下へ
        256 => return (format!("<defs><linearGradient id=\"g{id}\" x1=\"0\" y1=\"0\" x2=\"{}\" y2=\"1\"><stop offset=\"0\" stop-color=\"{c1}\"/><stop offset=\"1\" stop-color=\"{c2}\"/></linearGradient></defs>", if matches!(ground, Ground::Old(_)) { 1 } else { 0 }), format!("url(#g{id})")),
        _ => {}
    }
    let name = format!("p{id}");
    let paint = format!("url(#{name})");
    // 地を塗るのは 2〜89 の模様だけ (その外の番号は、地の決まりを確かめていない)
    let under = matches!(ground, Ground::Drawing(true) | Ground::Old(true)) && (2..=89).contains(&no);
    // 花子ビューアの画面の点から読んだ 8 × 8 の模様。1 こまは 96 dpi の 8 点 (84.67 単位) とみなす
    if let Some(&(_, bits)) = BITS.iter().find(|x| x.0 == no) {
        return (dots(&name, bits, c1, under.then_some(c2)), paint);
    }
    let line = |d: &str, w: u32| format!("<path d=\"{d}\" fill=\"none\" stroke=\"{c1}\" stroke-width=\"{w}\"/>");
    let dot = |x: u32, y: u32, r: u32| format!("<circle cx=\"{x}\" cy=\"{y}\" r=\"{r}\" fill=\"{c1}\"/>");
    // [1 升の大きさ, 傾き (度), 絵]。45 度は右上がり、-45 度は右下がり (縦線を回す)
    let (step, turn, art) = match no {
        28 => (56, 0, dot(28, 28, 5)),
        29 => (40, 0, line("M0 26L10 14L20 26L30 14L40 26", 4)),
        34 => (40, 0, dot(20, 20, 4)),
        37 => (40, 0, line("M10 10L30 30", 6)),
        38 => (40, 0, line("M20 0C30 10 30 10 20 20C10 30 10 30 20 40", 4)),
        39 => (40, 0, line("M0 20C10 10 10 10 20 20C30 30 30 30 40 20", 4)),
        40 => (16, 0, line("M5 0L11 4L5 8L11 12L5 16", 3)),
        44 => (32, 30, line("M16 0V32", 6)),
        48 => (40, 0, line("M4 10H16M24 30H36", 5)),
        56 => (24, 0, line("M0 12C4 6 8 6 12 12C16 18 20 18 24 12", 3)),
        // 知らない番号は、色 1 の点の模様 (地の色で塗ると、白い地では図形が見えなくなる)
        _ => (24, 0, "<circle cx=\"6\" cy=\"6\" r=\"4.5\" fill=\"C\"/><circle cx=\"18\" cy=\"18\" r=\"4.5\" fill=\"C\"/>".replace('C', c1)),
    };
    let mut defs = format!("<defs><pattern id=\"{name}\" width=\"{step}\" height=\"{step}\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate({turn})\">");
    if under { let _ = write!(defs, "<rect width=\"{step}\" height=\"{step}\" fill=\"{c2}\"/>"); }
    let _ = write!(defs, "{art}</pattern></defs>");
    (defs, paint)
}

/// "#rrggbb" を色相 (度)・鮮やかさ・明るさにする
fn hsv(c: &str) -> Option<(f64, f64, f64)> {
    let v = u32::from_str_radix(c.strip_prefix('#')?, 16).ok()?;
    let [_, r, g, b] = v.to_be_bytes().map(|x| x as f64 / 255.0);
    let (hi, lo) = (r.max(g).max(b), r.min(g).min(b));
    let d = hi - lo;
    let h = if d == 0.0 { 0.0 } else if hi == r { (g - b) / d } else if hi == g { (b - r) / d + 2.0 } else { (r - g) / d + 4.0 };
    Some(((h * 60.0 + 360.0) % 360.0, if hi == 0.0 { 0.0 } else { d / hi }, hi))
}
/// 色の並びを stop にする。色どうしの間は、花子は色相を回して作る (赤と青の間が明るい赤紫になる)。近い側に回すとみて、
/// 間に 3 つ置く。白・黒・灰色との間の作り方は分かっていないので、そのまま直線で混ぜる
fn stops_of(marks: &[(f64, String)]) -> String {
    let stop = |o: f64, c: &str| format!("<stop offset=\"{o}\" stop-color=\"{c}\"/>");
    let mut s = marks.first().map_or_else(String::new, |m| stop(m.0, &m.1));
    for w in marks.windows(2) {
        let ((o0, c0), (o1, c1)) = (&w[0], &w[1]);
        if let (Some(a), Some(b)) = (hsv(c0), hsv(c1)) && a.1 > 0.0 && b.1 > 0.0 {
            let turn = (b.0 - a.0 + 540.0) % 360.0 - 180.0;
            if turn.abs() >= 30.0 {
                for i in 1..4 {
                    let t = i as f64 / 4.0;
                    let (h, sat, v) = ((a.0 + turn * t + 360.0) % 360.0, a.1 + (b.1 - a.1) * t, a.2 + (b.2 - a.2) * t);
                    let ch = |n: f64| { let k = (n + h / 60.0) % 6.0; ((v - v * sat * k.min(4.0 - k).clamp(0.0, 1.0)) * 255.0).round() as u8 };
                    s.push_str(&stop(o0 + (o1 - o0) * t, &format!("#{:02x}{:02x}{:02x}", ch(5.0), ch(3.0), ch(1.0))));
                }
            }
        }
        s.push_str(&stop(*o1, c1));
    }
    s
}
/// .jhd の色の変わる塗り。記録 (o から end) の後ろの指定 [u16 種類][u16 長さ][i32 × 2 の点 × 3][4 バイト][途中の色] を読む。
/// 点は図形の四角 (+20) の左上からの位置。読めなければ None
pub(crate) fn gradient(b: &B, o: i64, end: i64, id: i64, c1: &str, c2: &str) -> Option<(String, String)> {
    let shape = b.at(o + 18);
    let (left, top, right, bottom) = (b.bei(o + 20)?, b.bei(o + 24)?, b.bei(o + 28)?, b.bei(o + 32)?);
    // 指定は記録のいちばん後ろ。2 語目が、そこから終わりまでの長さと同じ
    let (at, len, kind) = (32..=34 + 6 * 98).step_by(2).filter(|&len| end - len >= o + 36).find_map(|len| {
        let (kind, said) = (b.be16(end - len)?, b.be16(end - len + 2)?);
        (said == len && (kind == 1 && len == 32 || kind == 2 && len >= 34 && (len - 34) % 6 == 0)).then_some((end - len, len, kind))
    })?;
    let p = |i: i64| -> Option<(i64, i64)> { Some((b.bei(at + 4 + 8 * i)?, b.bei(at + 8 + 8 * i)?)) };
    let ((x0, y0), (x1, y1)) = (p(0)?, p(1)?);
    let mut marks = vec![(0.0, c1.to_string())];
    if kind == 2 {
        let n = (b.be16(at + 32)? - 2).clamp(0, (len - 34) / 6);
        for i in 0..n {
            let q = at + 34 + 6 * i;
            marks.push((b.be16(q)?.min(100) as f64 / 100.0, b.bgr(q + 2)));
        }
    }
    marks.push((1.0, c2.to_string()));
    let stops = stops_of(&marks);
    let paint = format!("url(#g{id})");
    let (hw, hh) = ((x1 - x0).abs().max(1), (y1 - y0).abs().max(1));
    let defs = match shape {
        0x22 => format!("<defs><linearGradient id=\"g{id}\" gradientUnits=\"userSpaceOnUse\" x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\">{stops}</linearGradient></defs>", left + x0, top + y0, left + x1, top + y1),
        0x28 => format!("<defs><radialGradient id=\"g{id}\" gradientUnits=\"userSpaceOnUse\" cx=\"0\" cy=\"0\" r=\"1\" gradientTransform=\"translate({} {}) scale({hw} {hh})\">{stops}</radialGradient></defs>", left + x0, top + y0),
        // 四角の濃淡は SVG に無いので、中心から 4 辺へ向かう三角 4 つを、それぞれ直線の濃淡で塗った模様にする。
        // 0x24 は図形の四角の 4 辺で 2 色め。0x2a は中心 P0、頂点の 1 つが P1 の正方形
        0x24 | 0x2a => {
            let (w, h) = ((right - left).max(1), (bottom - top).max(1));
            // (三角の底の 2 点, その辺の上で中心にいちばん近い点)
            let sides = if shape == 0x24 {
                [((w, 0), (w, h), (w, y0)), ((w, h), (0, h), (x0, h)), ((0, h), (0, 0), (0, y0)), ((0, 0), (w, 0), (x0, 0))]
            } else {
                let (ux, uy) = (x1 - x0, y1 - y0);
                let (a, b) = (((ux - uy) / 2, (uy + ux) / 2), ((ux + uy) / 2, (uy - ux) / 2));
                let at = |s: i64, t: i64| (x0 + s * a.0 + t * b.0, y0 + s * a.1 + t * b.1);
                [(at(1, 1), at(1, -1), at(1, 0)), (at(1, -1), at(-1, -1), at(0, -1)), (at(-1, -1), at(-1, 1), at(-1, 0)), (at(-1, 1), at(1, 1), at(0, 1))]
            };
            let (mut grads, mut tris) = (String::new(), String::new());
            for (i, ((ax, ay), (bx, by), (tx, ty))) in sides.into_iter().enumerate() {
                let _ = write!(grads, "<linearGradient id=\"g{id}s{i}\" gradientUnits=\"userSpaceOnUse\" x1=\"{x0}\" y1=\"{y0}\" x2=\"{tx}\" y2=\"{ty}\">{stops}</linearGradient>");
                let _ = write!(tris, "<path d=\"M{x0} {y0}L{ax} {ay}L{bx} {by}Z\" fill=\"url(#g{id}s{i})\"/>");
            }
            format!("<defs>{grads}<pattern id=\"g{id}\" x=\"{left}\" y=\"{top}\" width=\"{w}\" height=\"{h}\" patternUnits=\"userSpaceOnUse\"><rect width=\"{w}\" height=\"{h}\" fill=\"{c2}\"/>{tris}</pattern></defs>")
        }
        _ => return None,
    };
    Some((defs, paint))
}

/// 模様 512 (図面ごとの模様)。記録 (end まで) の終わりの [1][0][0][8][8][8 × 8 の絵][16][16][16 × 16 の絵] の 8 × 8 を並べる。
/// 1 の点が 1 色め、0 の点が 2 色め (割り当ては推測)。読めなければ None
pub(crate) fn user(b: &B, end: i64, id: i64, c1: &str, c2: &str) -> Option<(String, String)> {
    let at = end - 50;
    if b.be16(at)? != 1 || b.be16(at + 6)? != 0x0808 || b.be16(at + 16)? != 0x1010 { return None; }
    let bits = (0..4).try_fold(0u64, |v, i| Some(v << 16 | b.be16(at + 8 + 2 * i)? as u64))?;
    let name = format!("p{id}");
    Some((dots(&name, bits, c1, Some(c2)), format!("url(#{name})")))
}
