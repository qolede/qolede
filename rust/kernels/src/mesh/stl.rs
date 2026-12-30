// 【追加 0.10978】STL の読み (src/mesh/stl.ts の sniffStl・readStl・readBinary・readAscii。0.10977 までの TypeScript は tests/unit/ref/mesh-10978/stl.ts)。
// 文字か 2 進かの見分け・2 進の見出し (三角形の数と大きさの食い違い・見出しの文字・単位の指定・COLOR=)・面の色の組分けと、
// 文字の STL の solid・vertex・endloop・endsolid の行の読みを Rust で行う。形 (GeomBuilder) を作るのは JS で、ここは何をどの順に足すかを返す。
// JS の決まりも同じにしてある: 見出しは Latin-1 の文字、正規表現の \s・\b・/i、trim と /\s+/ と Number。
//
//   stl_sniff(位置, 長さ) → 1 = STL らしい (sniffStl)
//   stl_plan(位置, 長さ) → RESULT の JSON:
//     {err: 文} (MeshError 'not-format') か {ascii: 1} か
//     {ascii: 0, n, warns: [文…], header?: 見出し (表に出す字だけ), trap?: 1, unit?: 'mm'・'cm'・'m'・'in', el: 要素の名前, use: 色を使うか,
//      groups: [[色の番号 (-1 = 色なし), 三角形の数, 色 [r, g, b] か null (= 灰色)]…]}。use のとき OUT_F64 は組の順の三角形の頂点 (9 個ずつ)
//   stl_ascii(UTF-16 の位置, 単位の数) → RESULT の JSON {names: [solid の名前…], solids, bad}、OUT_F64 は手順の並び:
//     1 名前の番号 = solid (今の分を足してから新しい要素)、2 数 値… = 今の分を足す (要素の番号が 0 より大きく、値があるとき)、
//     3 = 終わり (要素がまだ無ければ作る)、4 位置 = 進み具合 (1 MB ごと)
use crate::{bytes, set_result};
use crate::base::xml::{self, js_number};

/// JS の \s (Latin-1 の字)
fn ws1(c: u8) -> bool { matches!(c, 9..=13 | 32 | 0xA0) }
/// /^\s*solid/i
fn starts_solid(b: &[u8]) -> bool {
    let mut i = 0;
    while i < b.len() && ws1(b[i]) { i += 1; }
    b.len() >= i + 5 && b[i..i + 5].eq_ignore_ascii_case(b"solid")
}
fn has_ci(b: &[u8], k: &[u8]) -> bool { b.len() >= k.len() && b.windows(k.len()).any(|w| w.eq_ignore_ascii_case(k)) }   // b の中に k が (大文字小文字を区別せず) あるか
fn is_binary_shape(b: &[u8]) -> bool {   // 大きさが 2 進の STL の形 (84 バイト + 三角形の数 × 50) に合っているか
    if b.len() < 84 { return false; }
    let n = u32::from_le_bytes([b[80], b[81], b[82], b[83]]) as u64;
    n > 0 && 84 + n * 50 == b.len() as u64
}
fn looks_ascii(b: &[u8]) -> bool {   // 頭が文字の STL (ASCII) らしいか
    let head = &b[..b.len().min(2048)];
    if !starts_solid(head) { return false; }
    if head.iter().any(|&c| c < 9 || (c > 13 && c < 32)) { return false; }
    has_ci(head, b"facet") || has_ci(head, b"endsolid")
}
/// sniffStl
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn stl_sniff(data: *const u8, len: usize) -> u32 { unsafe {
    let b = bytes(data, len);
    (looks_ascii(b) || is_binary_shape(b)) as u32
}}
fn latin1_str(b: &[u8]) -> String { b.iter().map(|&c| c as char).collect() }   // バイトを Latin-1 の文字に
/// JS の String.prototype.trim (Latin-1 の字)
fn trim1(b: &[u8]) -> &[u8] {
    let (mut a, mut e) = (0, b.len());
    while a < e && ws1(b[a]) { a += 1; }
    while e > a && ws1(b[e - 1]) { e -= 1; }
    &b[a..e]
}
fn word(c: u8) -> bool { c.is_ascii_alphanumeric() || c == b'_' }   // 英数字か _ か (正規表現の \w)
/// /UNITS\s*=\s*(mm|cm|m|in|inch)\b/i の 1 の部分 (小文字)
fn unit_of(h: &[u8]) -> Option<&'static str> {
    for i in 0..h.len() {
        if h.len() < i + 5 || !h[i..i + 5].eq_ignore_ascii_case(b"UNITS") { continue; }
        let mut p = i + 5;
        while p < h.len() && ws1(h[p]) { p += 1; }
        if h.get(p) != Some(&b'=') { continue; }
        p += 1;
        while p < h.len() && ws1(h[p]) { p += 1; }
        for (k, u) in [(&b"mm"[..], "mm"), (b"cm", "cm"), (b"m", "m"), (b"in", "in"), (b"inch", "inch")] {
            let e = p + k.len();
            if h.len() >= e && h[p..e].eq_ignore_ascii_case(k) && h.get(e).is_none_or(|&c| !word(c)) { return Some(u); }
        }
    }
    None
}
fn json_s(s: &mut String, t: &str) { xml::json_str(s, &xml::u(t)); }   // 文字列 t を JSON の文字列として足す
fn err(msg: &str) { let mut s = String::from("{\"err\":"); json_s(&mut s, msg); s.push('}'); set_result(s.into_bytes()); }   // 誤りの知らせ {"err": …} を結果に入れる

/// readStl の見分けと 2 進の STL の見出し・色の組分け
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn stl_plan(data: *const u8, len: usize) -> u32 { unsafe {
    let b = bytes(data, len);
    crate::OUT_F64 = Vec::new();
    if b.is_empty() { err("空のファイルです"); return 0; }
    let ascii = looks_ascii(b);
    let binary = !ascii && is_binary_shape(b);
    let h256 = &b[..b.len().min(256)];
    if ascii || (!binary && starts_solid(h256) && !h256.iter().any(|&c| c <= 8)) { set_result(b"{\"ascii\":1}".to_vec()); return 0; }
    if b.len() < 84 { err("バイナリの STL としては小さすぎます"); return 0; }
    let mut n = u32::from_le_bytes([b[80], b[81], b[82], b[83]]) as usize;
    let fit = (b.len() - 84) / 50;
    let mut warns: Vec<String> = Vec::new();
    if !binary {
        if n == 0 || n > fit {
            if fit == 0 || n == 0 { err("STL のファイルではありません (文字の solid が無く、バイナリの三角形の数もファイルの大きさと合いません)"); return 0; }
            warns.push(format!("バイナリの STL の見出しは三角形 {n} 個ですが、ファイルには {fit} 個分しか無いので {fit} 個を読みました"));
            n = fit;
        } else { warns.push(format!("バイナリの STL の三角形の後ろに余りの {} バイトがあります (見ていません)", b.len() - 84 - n * 50)); }
    }
    // 見出し: 80 バイトを \0 の所で切って trim
    let h80 = &b[..80];
    let header = trim1(&h80[..h80.iter().position(|&c| c == 0).unwrap_or(80)]);
    let mut o = String::from("{\"ascii\":0,\"n\":");
    xml::json_num(&mut o, n as f64);
    o.push_str(",\"warns\":[");
    for (i, w) in warns.iter().enumerate() { if i > 0 { o.push(','); } json_s(&mut o, w); }
    o.push(']');
    if !header.is_empty() { o.push_str(",\"header\":"); json_s(&mut o, &latin1_str(&header.iter().copied().filter(|c| (0x20..=0x7e).contains(c)).collect::<Vec<u8>>())); }
    if header.len() >= 5 && header[..5].eq_ignore_ascii_case(b"solid") { o.push_str(",\"trap\":1"); }
    if let Some(u) = unit_of(header) { o.push_str(",\"unit\":"); json_s(&mut o, if u.starts_with("in") { "in" } else { u }); }
    o.push_str(",\"el\":");
    let printable = !header.is_empty() && header.iter().all(|c| (0x20..=0x7e).contains(c));
    json_s(&mut o, &if printable { latin1_str(header) } else { "STL solid".into() });
    // 色: SolidView (bit 15 が立てば 5:5:5 の BGR) か Materialise (見出しに COLOR=、bit 15 が 0 なら RGB、COLOR= の後ろ 3 バイトは色の無い面の色)
    let def = (0..=70).find(|&i| &b[i..i + 6] == b"COLOR=").map(|i| [b[i + 6] as f64 / 255.0, b[i + 7] as f64 / 255.0, b[i + 8] as f64 / 255.0]);
    let materialise = def.is_some() || header.windows(6).any(|w| w == b"COLOR=");
    let attr = |t: usize| u16::from_le_bytes([b[84 + t * 50 + 48], b[84 + t * 50 + 49]]);
    let valid = |a: u16| if materialise { a & 0x8000 == 0 } else { a & 0x8000 != 0 };
    let mut colors: Vec<u16> = Vec::new();
    let mut any = false;
    for t in 0..n {
        let a = attr(t);
        if valid(a) { any = true; if !colors.contains(&(a & 0x7fff)) { colors.push(a & 0x7fff); } if colors.len() > 64 { break; } }
    }
    let use_colors = (any && colors.len() <= 64 && (colors.len() > 1 || materialise)) || (materialise && def.is_some() && !any);
    o.push_str(if use_colors { ",\"use\":1,\"groups\":[" } else { ",\"use\":0,\"groups\":[" });
    if use_colors {
        let mut keys: Vec<i32> = Vec::new();
        let mut tris: Vec<Vec<usize>> = Vec::new();
        for t in 0..n {
            let a = attr(t);
            let key = if valid(a) { (a & 0x7fff) as i32 } else { -1 };
            match keys.iter().position(|&k| k == key) { Some(g) => tris[g].push(t), None => { keys.push(key); tris.push(vec![t]); } }
        }
        let mut out: Vec<f64> = Vec::new();
        for (g, &key) in keys.iter().enumerate() {
            if g > 0 { o.push(','); }
            o.push('[');
            xml::json_num(&mut o, key as f64);
            o.push(',');
            xml::json_num(&mut o, tris[g].len() as f64);
            o.push(',');
            let col = if key >= 0 {
                let k = key as u32;
                let (c0, c1, c2) = ((k & 31) as f64 / 31.0, ((k >> 5) & 31) as f64 / 31.0, ((k >> 10) & 31) as f64 / 31.0);
                Some(if materialise { [c0, c1, c2] } else { [c2, c1, c0] })
            } else if materialise { def } else { None };
            match col { Some(c) => { o.push('['); for (i, v) in c.iter().enumerate() { if i > 0 { o.push(','); } xml::json_num(&mut o, *v); } o.push(']'); } None => o.push_str("null") }
            o.push(']');
            for &t in &tris[g] { let r = 84 + t * 50 + 12; for k in 0..9 { let q = r + k * 4; out.push(f32::from_le_bytes([b[q], b[q + 1], b[q + 2], b[q + 3]]) as f64); } }
        }
        crate::OUT_F64 = out;
    }
    o.push_str("]}");
    set_result(o.into_bytes());
    0
}}

fn w16(c: u16) -> bool { c < 128 && word(c as u8) }   // ASCII の単語の文字か
const KW: [&str; 6] = ["solid", "vertex", "endsolid", "endloop", "facet", "outer"];
/// 文字の STL (decodeText で読んだ文字の UTF-16) の手順
/// # Safety
/// p は n 単位の u16
#[unsafe(no_mangle)]
pub unsafe extern "C" fn stl_ascii(p: *const u16, n: usize) -> u32 { unsafe {
    let s: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let mut ops: Vec<f64> = Vec::new();
    let mut names: Vec<Vec<u16>> = Vec::new();
    let (mut pos, mut lp): (Vec<f64>, Vec<f64>) = (Vec::new(), Vec::new());
    let (mut solids, mut bad, mut last_tick) = (0usize, 0usize, 0usize);
    let flush = |ops: &mut Vec<f64>, pos: &mut Vec<f64>| { ops.push(2.0); ops.push(pos.len() as f64); ops.append(pos); };
    let mut i = 0;
    while i < s.len() {
        // /\b(solid|vertex|endsolid|endloop|facet|outer)\b([^\n\r]*)/g
        let hit = if !matches!(s[i], 0x73 | 0x76 | 0x65 | 0x66 | 0x6F) || (i > 0 && w16(s[i - 1])) { None } else {   // 先に頭の字 (s v e f o) を見て、ほかの字は語を比べない (0.14101)
            KW.iter().find(|k| { let e = i + k.len(); s.len() >= e && xml::eq(&s[i..e], k) && s.get(e).is_none_or(|&c| !w16(c)) })
        };
        let Some(kw) = hit else { i += 1; continue };
        let a = i + kw.len();
        let mut e = a;
        while e < s.len() && s[e] != 10 && s[e] != 13 { e += 1; }
        let rest = &s[a..e];
        let at = i;
        i = e.max(i + 1);
        match *kw {
            "vertex" => {
                let t = xml::trim(rest);
                // 頂点の行ごとに並びを作らず、頭の 3 語を読む (0.14101)
                let (mut v, mut got) = ([0.0f64; 3], 0);
                for w in t.split(|&c| xml::js_ws(c)).filter(|w| !w.is_empty()).take(3) { v[got] = js_number(w); got += 1; }
                if got < 3 || !v.iter().all(|x| x.is_finite()) { bad += 1; continue; }
                lp.extend_from_slice(&v);
            }
            "endloop" => {
                let nv = lp.len() / 3;
                if nv >= 3 { for k in 1..nv - 1 { pos.extend_from_slice(&lp[0..3]); pos.extend_from_slice(&lp[k * 3..k * 3 + 6]); } }
                else if nv > 0 { bad += 1; }
                lp.clear();
            }
            "solid" => {
                flush(&mut ops, &mut pos);
                solids += 1;
                let t = xml::trim(rest);
                names.push(if t.is_empty() { xml::u(&format!("solid {solids}")) } else { t.to_vec() });
                ops.push(1.0);
                ops.push((names.len() - 1) as f64);
            }
            "endsolid" => flush(&mut ops, &mut pos),
            _ => {}
        }
        if at - last_tick > 1 << 20 { last_tick = at; ops.push(4.0); ops.push(at as f64); }
    }
    ops.push(3.0);
    flush(&mut ops, &mut pos);
    crate::OUT_F64 = ops;
    let mut o = String::from("{\"names\":[");
    for (k, nm) in names.iter().enumerate() { if k > 0 { o.push(','); } xml::json_str(&mut o, nm); }
    o.push_str("],\"solids\":");
    xml::json_num(&mut o, solids as f64);
    o.push_str(",\"bad\":");
    xml::json_num(&mut o, bad as f64);
    o.push('}');
    set_result(o.into_bytes());
    0
}}
