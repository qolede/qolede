// 【追加 0.1595】E57 のビットで詰めた整数 (bitPackCodec) の取り出し。src/app/formats/points/point-read.ts の E57Stream.feed
// (0.1502〜0.1594) を写した。【変更 0.11941】読み取りでは pts_e57.rs が unpack を直に使い、e57_unpack・e57_acc・e57_nb は凍結した前の TypeScript (tests/unit/ref) だけが呼ぶ。
// 下の桁から詰めた幅 bits (1〜56。読む側が 45 ビットまでに絞っている) の整数を順に取り出し、f64 の並びにする。
// 持ち越し (前の組の残りのビット、bits + 7 ビットまで) は JS が持ち、呼ぶたびに渡す (項目ごとに別の流れなので)。
use crate::set_result;

static mut ACC: [u32; 2] = [0; 2];   // e57_unpack の後の持ち越し。JS が e57_acc・e57_nb で読み、次の呼び出しに渡す
static mut NB: u32 = 0;

/// d を幅 bits (1〜56) で下の桁から取り出し、値を 1 つずつ f に渡す。1 バイトずつ溜め、bits ビット以上溜まったら下から取り出す
/// (溜めるのは 64 ビットまでなので幅は 56 ビットまで)。acc・nb は持ち越しのビットとその数
#[inline]
pub(crate) fn unpack(d: &[u8], bits: u32, acc: &mut u64, nb: &mut u32, mut f: impl FnMut(f64)) {
    if bits == 0 || bits > 56 { return; }
    let mask: u64 = (1u64 << bits) - 1;
    let (mut a, mut n) = (*acc, *nb);
    for &b in d {
        a |= (b as u64) << n;
        n += 8;
        while n >= bits { f((a & mask) as f64); a >>= bits; n -= bits; }
    }
    *acc = a;
    *nb = n;
}
/// data を幅 bits で取り出す。持ち越しは acc (a0 が下の 32 ビット)・nb ビット。取り出した数を返し、値は result (f64 の並び)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn e57_unpack(data: *const u8, len: usize, bits: u32, a0: u32, a1: u32, nb: u32) -> usize { unsafe {
    let d = crate::bytes(data, len);
    let mut acc: u64 = a0 as u64 | (a1 as u64) << 32;
    let mut nb = nb;
    let mut out: Vec<u8> = Vec::with_capacity(if bits == 0 { 0 } else { (len * 8 + nb as usize) / bits as usize * 8 });
    unpack(d, bits, &mut acc, &mut nb, |v| out.extend_from_slice(&v.to_le_bytes()));
    let n = out.len() / 8;
    set_result(out);
    ACC = [acc as u32, (acc >> 32) as u32];
    NB = nb;
    n
}}
/// e57_unpack の後の持ち越し (i = 0・1、下の 32 ビットから)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn e57_acc(i: usize) -> u32 { unsafe { ACC[i.min(1)] }}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn e57_nb() -> u32 { unsafe { NB }}   // e57_unpack の後の持ち越しのビット数

// ---- 【追加 0.10977】E57 の XML の見出しの読み (src/app/formats/points/point-read.ts の e57Doc・e57Scans・e57Images。0.10976 までの TypeScript は
//      tests/unit/ref/points-10977/point-read.ts)。ブラウザーの DOMParser の代わりに xml.rs で読み、走査 (data3D) ごとの点の区画の位置・数・項目・
//      位置と向き・色の範囲と、写真 (images2D) の一覧を JSON で返す。JS は文字にした XML (UTF-16) を置き、返った値で読み進めるだけ。
//      数は Number(文字) と同じ決まり (xml.rs の js_number)。NaN・-0・大きな数もそのまま戻せるよう、値の数は文字で渡す ----
use crate::xml::{self, eq, Doc};
use crate::jsutil::js_num_str;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_log2(x: f64) -> f64;   // Math.log2 (整数の幅を前と同じにする)
}
/// String(数) を Number で戻せる文字 (-0 は "-0")
fn ns(v: f64) -> String { if v == 0.0 && v.is_sign_negative() { "-0".into() } else { js_num_str(v) } }
/// e の子の要素のうち、局所名が n の最初のもの
fn kid(d: &Doc, e: usize, n: &str) -> Option<usize> {
    d.els[e].kids.iter().find_map(|c| match c { xml::Child::E(k) if eq(&d.els[*k].local, n) => Some(*k), _ => None })
}
fn kids(d: &Doc, e: usize) -> Vec<usize> { d.els[e].kids.iter().filter_map(|c| match c { xml::Child::E(k) => Some(*k), _ => None }).collect() }   // 直下の子の要素の番号の並び
/// attrNum: 属性が無いか空なら既定、ほかは Number(値)
fn attr_num(d: &Doc, e: usize, k: &str, def: f64) -> f64 {
    match d.attr(e, &xml::u(k)) { None => def, Some(v) if v.is_empty() => def, Some(v) => xml::js_number(v) }
}
/// Number(子の textContent) || 0 (子が無ければ 0)
fn kid_num(d: &Doc, e: Option<usize>, n: &str) -> f64 {
    let Some(c) = e.and_then(|e| kid(d, e, n)) else { return 0.0 };
    let v = xml::js_number(&d.text(c));
    if v.is_nan() || v == 0.0 { 0.0 } else { v }
}
/// 数を文字で (Infinity・NaN・-0 も Number で戻せる)
fn put(o: &mut String, v: f64) { xml::json_str(o, &xml::u(&ns(v))); }
fn safe_int(v: f64) -> bool { v.is_finite() && v.trunc() == v && v.abs() <= 9007199254740991.0 }   // JS で正確に表せる整数か
fn err(kind: u8, msg: &str) {   // 誤りの知らせ {"err": [種類, 文]} を結果に入れる
    let mut s = String::from("{\"err\":[");
    xml::json_num(&mut s, kind as f64);
    s.push(',');
    xml::json_str(&mut s, &xml::u(msg));
    s.push_str("]}");
    crate::set_result(s.into_bytes());
}
const REPS: [&str; 4] = ["pinholeRepresentation", "sphericalRepresentation", "cylindricalRepresentation", "visualReferenceRepresentation"];

/// E57 の XML (UTF-16、n 単位) を読む。結果は RESULT の JSON:
///   {err: [0 FormatError・1 UserError・2 XML が読めない, 文]} か
///   {scans: [{fo, count, fields: [[名前, 種類 (0 f32・1 f64・2 整数), ビット, 最小, 最大, 倍率, 足す数, 倍率つきか]…], t: [x, y, z], q: [w, x, y, z] か null,
///             cl: {colorRed: [下, 上]…} か null}…],
///    images: [[名前 (空なら「写真 n」、n は images2D の子の番号), 0 jpeg・1 png, 表し方の番号 (REPS), 幅, 高さ, 中身の位置, 長さ]…]}
/// fo・count・最小・最大・倍率・足す数は文字 (Number で戻す)
/// # Safety
/// p は n 単位の u16
#[unsafe(no_mangle)]
pub unsafe extern "C" fn e57_xml(p: *const u16, n: usize) -> u32 { unsafe {
    let s: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let d = xml::parse(s);
    let Some(root) = d.root.filter(|_| !d.broken) else { err(2, ""); return 0 };
    // ---- 走査 (e57Scans) ----
    let Some(d3) = kid(&d, root, "data3D") else { err(0, "E57 に 3D の点 (data3D) がありません"); return 0 };
    let mut o = String::from("{\"scans\":[");
    let mut nscan = 0;
    for sc in kids(&d, d3) {
        let Some(pts) = kid(&d, sc, "points") else { continue };
        let Some(proto) = kid(&d, pts, "prototype") else { continue };
        let mut fs = String::new();
        let mut nf = 0;
        for f in kids(&d, proto) {
            let ty = d.attr(f, &xml::u("type"));
            let name = &d.els[f].local;
            let mut push = |fs: &mut String, kind: f64, bits: f64, mn: f64, mx: f64, scale: f64, off: f64, scaled: bool| {
                if nf > 0 { fs.push(','); }
                nf += 1;
                fs.push('[');
                xml::json_str(fs, name);
                for v in [kind, bits] { fs.push(','); xml::json_num(fs, v); }
                for v in [mn, mx, scale, off] { fs.push(','); put(fs, v); }
                fs.push_str(if scaled { ",1]" } else { ",0]" });
            };
            if ty.is_some_and(|t| eq(t, "Float")) {
                let single = d.attr(f, &xml::u("precision")).is_some_and(|v| eq(v, "single"));
                push(&mut fs, if single { 0.0 } else { 1.0 }, if single { 32.0 } else { 64.0 }, 0.0, 0.0, 1.0, 0.0, false);
            } else if ty.is_some_and(|t| eq(t, "Integer") || eq(t, "ScaledInteger")) {
                if d.attr(f, &xml::u("minimum")).is_none() || d.attr(f, &xml::u("maximum")).is_none() {
                    err(1, &format!("E57 の整数の欄 ({}) に最小・最大が書かれていません (64 ビットの整数)。この形には対応していません", String::from_utf16_lossy(name)));
                    return 0;
                }
                let mn = attr_num(&d, f, "minimum", 0.0);
                let mx = attr_num(&d, f, "maximum", 0.0);
                let bits = if mx > mn { js_log2(mx - mn + 1.0).ceil() } else { 0.0 };
                if bits > 45.0 { err(1, &format!("E57 の整数の幅 {} ビットには対応していません", js_num_str(bits))); return 0; }
                let sc2 = ty.is_some_and(|t| eq(t, "ScaledInteger"));
                push(&mut fs, 2.0, bits, mn, mx, if sc2 { attr_num(&d, f, "scale", 1.0) } else { 1.0 }, if sc2 { attr_num(&d, f, "offset", 0.0) } else { 0.0 }, sc2);
            }
        }
        let pose = kid(&d, sc, "pose");
        let tr = pose.and_then(|e| kid(&d, e, "translation"));
        let ro = pose.and_then(|e| kid(&d, e, "rotation"));
        if nscan > 0 { o.push(','); }
        nscan += 1;
        o.push_str("{\"fo\":");
        xml::json_str(&mut o, &xml::u(&ns(attr_num(&d, pts, "fileOffset", 0.0))));
        o.push_str(",\"count\":");
        xml::json_str(&mut o, &xml::u(&ns(attr_num(&d, pts, "recordCount", 0.0))));
        o.push_str(",\"fields\":[");
        o.push_str(&fs);
        o.push_str("],\"t\":[");
        for (k, c) in ["x", "y", "z"].iter().enumerate() { if k > 0 { o.push(','); } put(&mut o, kid_num(&d, tr, c)); }
        o.push_str("],\"q\":");
        if ro.is_some() {
            o.push('[');
            for (k, c) in ["w", "x", "y", "z"].iter().enumerate() { if k > 0 { o.push(','); } put(&mut o, kid_num(&d, ro, c)); }
            o.push(']');
        } else { o.push_str("null"); }
        o.push_str(",\"cl\":");
        match kid(&d, sc, "colorLimits") {
            None => o.push_str("null"),
            Some(lim) => {
                o.push('{');
                let mut nc = 0;
                for c in ["Red", "Green", "Blue"] {
                    let v = |k: String| kid(&d, lim, &k).map_or(f64::NAN, |e| xml::js_number(&d.text(e)));
                    let (a, b) = (v(format!("color{c}Minimum")), v(format!("color{c}Maximum")));
                    if a.is_finite() && b.is_finite() && b > a {
                        if nc > 0 { o.push(','); }
                        nc += 1;
                        o.push_str(&format!("\"color{c}\":["));
                        put(&mut o, a);
                        o.push(',');
                        put(&mut o, b);
                        o.push(']');
                    }
                }
                o.push('}');
            }
        }
        o.push('}');
    }
    if nscan == 0 { err(0, "E57 に点の並び (CompressedVector) がありません"); return 0; }
    // ---- 写真 (e57Images) ----
    o.push_str("],\"images\":[");
    let mut ni = 0;
    if let Some(im) = kid(&d, root, "images2D") {
        for (i, c) in kids(&d, im).into_iter().enumerate() {
            let mut nm = kid(&d, c, "name").map_or_default(|e| xml::trim(&d.text(e)).to_vec());
            if nm.is_empty() { nm = xml::u(&format!("写真 {}", i + 1)); }
            for (ri, rep) in REPS.iter().enumerate() {
                let Some(r) = kid(&d, c, rep) else { continue };
                for (ti, tag) in ["jpegImage", "pngImage"].iter().enumerate() {
                    let Some(b) = kid(&d, r, tag) else { continue };
                    let (off, len) = (attr_num(&d, b, "fileOffset", -1.0), attr_num(&d, b, "length", -1.0));
                    if !safe_int(off) || !safe_int(len) || off < 0.0 || len <= 0.0 { continue; }
                    let at = (off / 1024.0).floor() * 1020.0 + off % 1024.0 + 16.0;
                    if ni > 0 { o.push(','); }
                    ni += 1;
                    o.push('[');
                    xml::json_str(&mut o, &nm);
                    o.push(','); xml::json_num(&mut o, ti as f64); o.push(','); xml::json_num(&mut o, ri as f64);
                    for v in [kid_num(&d, Some(r), "imageWidth"), kid_num(&d, Some(r), "imageHeight"), at, len] { o.push(','); put(&mut o, v); }
                    o.push(']');
                }
                break;
            }
        }
    }
    o.push_str("]}");
    crate::set_result(o.into_bytes());
    0
}}
