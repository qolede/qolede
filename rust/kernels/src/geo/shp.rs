// 【追加 0.9431】ESRI Shapefile (.shp・.shx) の読み取り (0.947〜0.9430 は TypeScript の src/cad-engine/geo/shapefile.ts)。
// 規格: ESRI Shapefile Technical Description (1998)。ヘッダー 100 バイト (ファイルコード 9994 は大きい方の端から、版 1000・図形の種類・
// 範囲は小さい方の端から)。記録は「番号・長さ (16 ビット語)」の見出し 8 バイト (大きい方の端から) と中身。
// 図形の種類: 0 なし、1 点、3 線、5 面、8 複数点、11・13・15・18 は Z 付き、21・23・25・28 は M 付き、31 マルチパッチ。
// Z と M は平面の図には使わない (Z の範囲だけ数える)。マルチパッチは面 (三角形の帯・扇・輪) の外形を線で描く。
//
// 読み方・上限・壊れの見分け・知らせの文はすべてここ。JS (shapefile.ts) は返った並びから図形 (CadPoint・CadPolyline) を作り、
// 知らせ (ParseWarn) と例外を文のまま出すだけ (直すのはこのファイルだけで済むように。作者の方針 2026-12-18)。
// 結果は f64 の置き場 (OUT_F64) と文の置き場 (OUT_TEXT、UTF-16) に並べ、JS は写さずに読む。並べ方は関数ごとの説明のとおり。
//
// これまでの直し (TypeScript の版の注釈から):
//  0.952 頂点の数の合計の上限。部分の始まりは前の部分の終わりより前へ戻さない。
//  0.969 記録が 1 件も無いファイル (長さ 50 語) は後ろのごみを読まない・その旨を出す。ヘッダーと違う種類の記録・番号の飛び・
//        閉じていない輪を数える (描くのは今までどおり)。M 付き・Z 付きはヘッダーの M の範囲も持つ (-10^38 より小さい値は「値なし」)。
//  0.972 索引 (.shx) があれば記録の位置を索引から取る (本体と合わなければ使わず頭から読む)。記録の位置と番号を持ち、地物を押したとき
//        その記録の Z・M を読み直せるようにした (shp_record_zm)。3D の表示のために Z を読む shp_read3d。
//  0.977 本体から見て多すぎる索引は使わない。索引の後ろに記録が続くなら索引は足りない。3D も索引の位置に従う。
use crate::{bytes, group3, text_clear, text_push, OUT_F64};

/// 規格の「値なし」: -10^38 より小さい浮動小数点数 (M だけに使う)
const SHP_NO_DATA: f64 = -1e38;
/// 例外の種類 (JS が投げる): 1 = FormatError (この形式ではない)、2 = UserError (読めたが中身が無い)
const ERR_FORMAT: f64 = 1.0;
const ERR_USER: f64 = 2.0;
/// 記録の外を読もうとしたときの知らせ (0.9430 までは DataView の RangeError の英語の文だった)
const OUT_OF_FILE: &str = "ファイルの終わりを越えて読もうとした";
/// shp_parse の結果の並びの始まり (その前は見出しの欄)
const HEAD: usize = 29;

#[inline]
fn be(d: &[u8], o: i64) -> Option<i64> {   // 位置 o の 32 ビット (ビッグエンディアン。範囲外は None)
    if o < 0 || o + 4 > d.len() as i64 { return None; }
    let o = o as usize;
    Some(i32::from_be_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) as i64)
}
#[inline]
fn le(d: &[u8], o: i64) -> Option<i64> {   // 位置 o の 32 ビット (リトルエンディアン。範囲外は None)
    if o < 0 || o + 4 > d.len() as i64 { return None; }
    let o = o as usize;
    Some(i32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) as i64)
}
#[inline]
fn f(d: &[u8], o: i64) -> Option<f64> {   // 位置 o の 64 ビット浮動小数 (範囲外は None)
    if o < 0 || o + 8 > d.len() as i64 { return None; }
    let o = o as usize;
    let mut b = [0u8; 8];
    b.copy_from_slice(&d[o..o + 8]);
    Some(f64::from_le_bytes(b))
}
/// Z・M を除いた基本の種類 (1 点・3 線・5 面・8 複数点・31 マルチパッチ・0 なし、ほかは -1)
fn base_type(t: i64) -> i64 {
    if t == 0 || t == 31 { return t; }
    let b = t % 10;
    if b == 1 || b == 3 || b == 5 || b == 8 { b } else { -1 }
}
fn has_z(t: i64) -> bool { (11..=18).contains(&t) || t == 31 }   // 高さ z を持つ形の種類か
/// M (計測値) を持つ種類か。M 付き (21〜28)・Z 付き (11〜18、M は省けるが範囲の欄はある)・マルチパッチ
fn has_m(t: i64) -> bool { (11..=18).contains(&t) || (21..=28).contains(&t) || t == 31 }
fn type_name(t: i64) -> Option<&'static str> {   // 図形の種類番号 t の名前 (知らなければ None)
    Some(match t {
        0 => "なし", 1 => "点", 3 => "線", 5 => "面", 8 => "複数点",
        11 => "点 (Z 付き)", 13 => "線 (Z 付き)", 15 => "面 (Z 付き)", 18 => "複数点 (Z 付き)",
        21 => "点 (M 付き)", 23 => "線 (M 付き)", 25 => "面 (M 付き)", 28 => "複数点 (M 付き)",
        31 => "マルチパッチ", _ => return None,
    })
}
/// 描ける数か (数でない値・1e300 以上の「値なし」を除く)
#[inline]
fn ok(v: f64) -> bool { v.is_finite() && v.abs() < 1e300 }
/// JS の Math.min・Math.max (同じ値の 0 と -0 の選び方も同じ)
fn js_min(a: f64, b: f64) -> f64 { if a < b { a } else if b < a { b } else if a.is_sign_negative() { a } else { b } }
fn js_max(a: f64, b: f64) -> f64 { if a > b { a } else if b > a { b } else if a.is_sign_negative() { b } else { a } }   // JS の Math.max と同じ (0 は -0 より大きい。NaN は来ない前提)

fn put_out(v: Vec<f64>) { unsafe { OUT_F64 = v; } }   // 数の並びを OUT_F64 に出す

/// ヘッダー (図形の種類・ファイルの長さ (語)・範囲・Z・M)。この形式でなければ Err(文)
struct Header { shape_type: i64, file_words: i64, bbox: [f64; 4], z: [f64; 2], m: [f64; 2] }
fn header(d: &[u8]) -> Result<Header, String> {   // 100 バイトの見出しを読む (足りなければエラー)
    if d.len() < 100 { return Err("Shapefile のヘッダー (100 バイト) がありません".into()); }
    if be(d, 0) != Some(9994) { return Err("Shapefile のファイルコード (9994) がありません".into()); }
    let t = le(d, 32).unwrap_or(0);
    if type_name(t).is_none() { return Err(format!("知らない図形の種類です ({t})")); }
    let g = |o: i64| f(d, o).unwrap_or(0.0);
    Ok(Header { shape_type: t, file_words: be(d, 24).unwrap_or(0), bbox: [g(36), g(44), g(52), g(60)], z: [g(68), g(76)], m: [g(84), g(92)] })
}

/// 本体の大きさから見た索引 (.shx) の大きさの上限 (記録は少なくとも 12 バイト)。呼ぶ側はこれより 8 バイト多くまでしか読まない
fn shx_max(shp_bytes: i64) -> i64 { 100 + 8 * ((shp_bytes - 100).div_euclid(12)).max(0) }
#[unsafe(no_mangle)]
pub extern "C" fn shp_shx_max(shp_bytes: f64) -> f64 { shx_max(shp_bytes as i64) as f64 }   // .shp の大きさから .shx の記録数の上限を返す
#[unsafe(no_mangle)]
pub extern "C" fn shp_base_type(t: i32) -> i32 { base_type(t as i64) as i32 }   // 図形の種類番号を基本の種類 (Z・M なし) にする

/// 索引 (.shx) から記録の位置 (バイト) を読む。本体と合わなければ理由の文 (本体は 100 バイト以上)
fn shx_offsets(s: &[u8], x: &[u8]) -> Result<Vec<i64>, String> {
    let xl = x.len() as i64;
    let sl = s.len() as i64;
    if xl < 100 || be(x, 0) != Some(9994) { return Err("索引 (.shx) のファイルコードがありません".into()); }
    if le(x, 32) != le(s, 32) { return Err("索引 (.shx) と本体 (.shp) の図形の種類が違います".into()); }
    // 本体から見て多すぎる索引は使わない (小さい .shp と大きい .shx で同じ記録を何百万回も読ませない)
    if xl > shx_max(sl) { return Err("索引 (.shx) が本体 (.shp) に比べて大きすぎます".into()); }
    let words = be(x, 24).unwrap_or(0);
    let end = xl.min(if words >= 50 { words * 2 } else { xl });
    let n = (end - 100).div_euclid(8);
    if n <= 0 { return Err("索引 (.shx) に記録がありません".into()); }
    let mut offs: Vec<i64> = Vec::with_capacity(n as usize);
    let mut next: i64 = 100;   // 記録は前から順に、重ならずに並ぶ
    for i in 0..n {
        let o = be(x, 100 + i * 8).unwrap_or(0) * 2;
        let len = be(x, 104 + i * 8).unwrap_or(0) * 2;
        if o < 100 || o + 8 + len > sl || len < 4 { return Err(format!("索引 (.shx) の {} 番目の位置が本体 (.shp) の外を指しています", i + 1)); }
        if o < next { return Err(format!("索引 (.shx) の {} 番目の位置が前の記録と重なっています", i + 1)); }
        if be(s, o + 4).map(|v| v * 2) != Some(len) { return Err(format!("索引 (.shx) の {} 番目の長さが本体 (.shp) と違います", i + 1)); }
        offs.push(o);
        next = o + 8 + len;
    }
    // 索引の後ろにまだ記録が続くなら、索引は足りない (本体を頭から読む)
    let shp_words = be(s, 24).unwrap_or(0);
    let shp_end = sl.min(if shp_words >= 50 { shp_words * 2 } else { sl });
    if next + 12 <= shp_end {
        let no = be(s, next).unwrap_or(0);
        let len = be(s, next + 4).unwrap_or(0) * 2;
        if no == n + 1 && len >= 4 && next + 8 + len <= sl { return Err("索引 (.shx) の記録が本体 (.shp) より少なくなっています".into()); }
    }
    Ok(offs)
}

/// 索引を確かめる。0 = 使える (位置を OUT_F64 に)、1 = 使えない (理由は OUT_TEXT)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_shx(shp: *const u8, shp_len: usize, shx: *const u8, shx_len: usize) -> u32 { unsafe {
    let (s, x) = (bytes(shp, shp_len), bytes(shx, shx_len));
    text_clear();
    put_out(Vec::new());
    match shx_offsets(s, x) {
        Ok(o) => { put_out(o.into_iter().map(|v| v as f64).collect()); 0 }
        Err(e) => { text_push(&e); 1 }
    }
}}

/// Shapefile を読む。has_shx が 0 でなければ shx は索引 (.shx)。budget は頂点の数の合計の上限。
/// OUT_F64 の並び (文は OUT_TEXT の位置と長さ):
///  [0] 例外の種類 (0 なし・1 FormatError・2 UserError)、[1]・[2] 例外の文、[3] 図形の種類 (ヘッダー)、[4]・[5] 種類の名前、
///  [6..10) 範囲、[10] Z あり、[11]・[12] Z の範囲、[13] M あり、[14]〜[17] M の最小・最大 (それぞれ 値ありか と 値)、
///  [18] 索引 (0 なし・1 使った・2 使えなかった)、[19]・[20] 索引を使えなかった理由、[21] 記録の数、[22] なし、[23] 部分、[24] 頂点、
///  [25] 違う種類、[26] 番号の飛び、[27] 閉じていない輪、[28] 基本の種類、[29] 以降は並び:
///  記録 [0, 位置, 番号]、点 [1, x, y]、線 [2, 閉じた (1・0), 頂点の数, x, y, …]、知らせ [3, 場所の文の位置, 長さ, 理由の文の位置, 長さ]。
/// 例外があっても知らせは並べる (知らせを出してから投げる)。ヘッダーが違うときは [0]〜[2] だけ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_parse(data: *const u8, len: usize, shx: *const u8, shx_len: usize, has_shx: u32, budget: f64) -> u32 { unsafe {
    let d = bytes(data, len);
    text_clear();
    let h = match header(d) {
        Ok(h) => h,
        Err(e) => { let (a, b) = text_push(&e); put_out(vec![ERR_FORMAT, a, b]); return 0; }
    };
    let total = d.len() as i64;
    let st = h.shape_type;
    // 点 1 つは 16 バイトから f64 2 つ (+ 見出し) になるので、ファイルの 8 分の 1 ほどを先に取っておく (伸ばし直しを減らす)
    let mut out: Vec<f64> = Vec::with_capacity(len / 8 + 64);
    out.resize(HEAD, 0.0);
    let (tn_a, tn_b) = text_push(type_name(st).unwrap_or(""));
    out[3] = st as f64; out[4] = tn_a; out[5] = tn_b;
    out[6..10].copy_from_slice(&h.bbox);
    if has_z(st) { out[10] = 1.0; out[11] = h.z[0]; out[12] = h.z[1]; }
    if has_m(st) {
        out[13] = 1.0;
        for (k, &v) in h.m.iter().enumerate() { if v.is_finite() && v >= SHP_NO_DATA { out[14 + 2 * k] = 1.0; out[15 + 2 * k] = v; } }
    }
    out[28] = base_type(st) as f64;
    // 索引 (.shx)
    let offs: Option<Vec<i64>> = if has_shx != 0 {
        match shx_offsets(d, bytes(shx, shx_len)) {
            Ok(o) => { out[18] = 1.0; Some(o) }
            Err(e) => { out[18] = 2.0; let (a, b) = text_push(&e); out[19] = a; out[20] = b; None }
        }
    } else { None };
    // ファイルの長さはヘッダーの値より実際の大きさを信じる (途中で切れたファイルでも、読める所までは描く)。長さ 50 語なら後ろは読まない
    let end = total.min(if h.file_words >= 50 { h.file_words * 2 } else { total });
    let (mut nulls, mut parts, mut points, mut mismatch, mut gaps, mut open_rings) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
    let budget0 = budget;
    let mut budget = budget;
    let mut over = false;
    let mut drawn = false;
    let mut off: i64 = 100;
    let mut idx: usize = 0;
    let mut records = 0usize;
    let mut vs: Vec<(f64, f64)> = Vec::new();
    let mut starts: Vec<i64> = Vec::new();
    let warn = |out: &mut Vec<f64>, at: &str, why: &str| {
        let (a, b) = text_push(at);
        let (c, e) = text_push(why);
        out.extend_from_slice(&[3.0, a, b, c, e]);
    };
    while !over {
        if let Some(o) = &offs {
            if idx >= o.len() { break; }
            off = o[idx];   // 索引の位置 (shx_offsets で確かめ済み)
        } else if off + 8 > end { break; }
        let rl = be(d, off + 4).unwrap_or(0) * 2;   // 中身の長さ (バイト)
        let c = off + 8;
        if rl < 4 || c + rl > total {
            warn(&mut out, &format!("記録 {}", idx + 1), if rl < 4 { "長さが不正" } else { "ファイルの終わりで切れている" });
            break;
        }
        let i = idx;
        idx += 1;
        records += 1;
        let no = be(d, off).unwrap_or(0);
        if no != (i + 1) as i64 { gaps += 1.0; }   // 記録の番号は 1 から (大きい方の端から)
        out.extend_from_slice(&[0.0, off as f64, no as f64]);
        // 記録の中身。Err は知らせの文
        let r: Result<(), String> = (|| {
            let t = le(d, c).ok_or(OUT_OF_FILE)?;
            let base = base_type(t);
            if t != 0 && t != st && base >= 0 { mismatch += 1.0; }   // 描くが、数えて知らせる
            if t == 0 { nulls += 1.0; }
            else if base == 1 {
                if rl < 20 { return Err("点の長さが足りない".into()); }
                let (x, y) = (f(d, c + 4).ok_or(OUT_OF_FILE)?, f(d, c + 12).ok_or(OUT_OF_FILE)?);
                if ok(x) && ok(y) { out.extend_from_slice(&[1.0, x, y]); points += 1.0; drawn = true; }
            } else if base == 8 {
                let n = le(d, c + 36).ok_or(OUT_OF_FILE)?;
                if n < 0 || 40 + n * 16 > rl { return Err("点の数が不正".into()); }
                if n as f64 > budget { over = true; return Ok(()); }
                budget -= n as f64;
                for k in 0..n {
                    let (x, y) = (f(d, c + 40 + k * 16).ok_or(OUT_OF_FILE)?, f(d, c + 48 + k * 16).ok_or(OUT_OF_FILE)?);
                    if ok(x) && ok(y) { out.extend_from_slice(&[1.0, x, y]); points += 1.0; drawn = true; }
                }
            } else if base == 3 || base == 5 || base == 31 {
                let np = le(d, c + 36).ok_or(OUT_OF_FILE)?;
                let n = le(d, c + 40).ok_or(OUT_OF_FILE)?;
                let types = if base == 31 { 4 * np } else { 0 };   // マルチパッチは部分の種類の表がある
                let pts_at = c + 44 + 4 * np + types;
                if np < 0 || n < 0 || pts_at - c + n * 16 > rl { return Err("部分・点の数が不正".into()); }
                starts.clear();
                for k in 0..np { starts.push(le(d, c + 44 + 4 * k).ok_or(OUT_OF_FILE)?); }
                let mut prev_end: i64 = 0;   // 部分の始まりは前の部分の終わりより前へ戻さない (規格では増えていく並び)
                for k in 0..np as usize {
                    if over { break; }
                    let a = prev_end.max(n.min(starts[k]));
                    let b = if k + 1 < np as usize { a.max(n.min(starts[k + 1])) } else { n };
                    prev_end = b;
                    if (b - a) as f64 > budget { over = true; break; }
                    budget -= (b - a) as f64;
                    let ptype = if base == 31 { le(d, c + 44 + 4 * np + 4 * k as i64).ok_or(OUT_OF_FILE)? } else { -1 };
                    vs.clear();
                    for q in a..b {
                        let (x, y) = (f(d, pts_at + q * 16).ok_or(OUT_OF_FILE)?, f(d, pts_at + q * 16 + 8).ok_or(OUT_OF_FILE)?);
                        if ok(x) && ok(y) { vs.push((x, y)); }
                    }
                    if vs.is_empty() { continue; }
                    points += vs.len() as f64;
                    drawn = true;
                    if vs.len() == 1 { out.extend_from_slice(&[1.0, vs[0].0, vs[0].1]); continue; }
                    if base == 31 && (ptype == 0 || ptype == 1) {
                        // 三角形の帯 (0)・扇 (1): 三角形ごとに閉じた線で描く
                        for q in 2..vs.len() {
                            let tri = if ptype == 0 { [vs[q - 2], vs[q - 1], vs[q]] } else { [vs[0], vs[q - 1], vs[q]] };
                            out.extend_from_slice(&[2.0, 1.0, 3.0, tri[0].0, tri[0].1, tri[1].0, tri[1].1, tri[2].0, tri[2].1]);
                        }
                        parts += 1.0;
                        continue;
                    }
                    // 面の輪は始点と終点が同じ点。閉じた線にして最後の点を落とす (閉じていない輪は規格違反。閉じた線として描く)
                    let closed = base != 3;
                    let mut m = vs.len();
                    if closed && m > 2 {
                        let (fx, fy) = vs[0];
                        let (lx, ly) = vs[m - 1];
                        if fx == lx && fy == ly { m -= 1; } else { open_rings += 1.0; }
                    }
                    out.extend_from_slice(&[2.0, if closed { 1.0 } else { 0.0 }, m as f64]);
                    for p in &vs[..m] { out.push(p.0); out.push(p.1); }
                    parts += 1.0;
                }
            } else {
                return Err(format!("知らない図形の種類 ({t})"));
            }
            Ok(())
        })();
        if let Err(why) = r { warn(&mut out, &format!("記録 {}", i + 1), &why); }
        off = c + rl;
    }
    if over { warn(&mut out, &format!("記録 {idx} から後ろ"), &format!("頂点の数が上限 ({}) を超えたので読むのをやめた", group3(budget0 as u64))); }
    out[21] = records as f64; out[22] = nulls; out[23] = parts; out[24] = points; out[25] = mismatch; out[26] = gaps; out[27] = open_rings;
    // 例外 (知らせは出してから)
    let err: Option<(f64, &str)> = if records == 0 && h.file_words * 2 > 100 { Some((ERR_FORMAT, "図形の記録を読めませんでした")) }
        else if records == 0 { Some((ERR_USER, "図形の記録が 1 件もない (空の) Shapefile です。")) }   // 規格では範囲の値も決まっていない
        else if !drawn && nulls as usize == records { Some((ERR_USER, "図形がすべて「なし」(Null) です。")) }
        else { None };
    if let Some((k, e)) = err { let (a, b) = text_push(e); out[0] = k; out[1] = a; out[2] = b; }
    put_out(out);
    0
}}

/// 3D の表示のために Z 付き・マルチパッチの図形を (X, Y, Z) で読む (頂点の数は max までで打ち切る)。offs (use_offs が 0 でないとき) は
/// 索引で読んだ記録の位置 (記録の間に空きのある本体で、2D と同じ記録を描く)。0 = 読めた、4 = Z の無い種類、1・3 = 例外 (文は OUT_TEXT)。
/// OUT_F64 の並び: 点 [1, x, y, z]、線 [2, 頂点の数, x, y, z, …]、三角形の頂点 [3, x, y, z]。最後に打ち切ったか (1・0)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_read3d(data: *const u8, len: usize, offs: *const f64, n_offs: usize, use_offs: u32, max: f64) -> u32 { unsafe {
    let d = bytes(data, len);
    text_clear();
    put_out(Vec::new());
    let h = match header(d) { Ok(h) => h, Err(e) => { text_push(&e); return 1; } };
    if !has_z(h.shape_type) { return 4; }
    let offs: &[f64] = if use_offs != 0 && n_offs > 0 { std::slice::from_raw_parts(offs, n_offs) } else { &[] };
    let total = d.len() as i64;
    let end = total.min(if h.file_words >= 50 { h.file_words * 2 } else { total });
    let fin3 = |p: &[f64; 3]| p.iter().all(|&v| ok(v));
    let mut out: Vec<f64> = Vec::new();
    let (mut off, mut budget, mut k0) = (100i64, max, 0usize);
    let mut cut = false;
    let mut vs: Vec<[f64; 3]> = Vec::new();
    let use_o = !offs.is_empty();
    macro_rules! g { ($e:expr) => { match $e { Some(v) => v, None => { text_push(OUT_OF_FILE); return 3; } } }; }
    while if use_o { k0 < offs.len() } else { off + 8 <= end } {
        if use_o { off = offs[k0] as i64; k0 += 1; }
        let rl = g!(be(d, off + 4)) * 2;
        let c = off + 8;
        if rl < 4 || c + rl > total { break; }
        off = c + rl;
        let t = g!(le(d, c));
        let base = base_type(t);
        if !has_z(t) { continue; }
        if base == 1 {
            if rl >= 28 {
                let p = [g!(f(d, c + 4)), g!(f(d, c + 12)), g!(f(d, c + 20))];
                if fin3(&p) { out.extend_from_slice(&[1.0, p[0], p[1], p[2]]); budget -= 1.0; }
            }
        } else if base == 8 {
            let n = g!(le(d, c + 36));
            let z_at = c + 40 + 16 * n + 16;
            if n < 0 || z_at - c + 8 * n > rl { continue; }
            for k in 0..n {
                let p = [g!(f(d, c + 40 + 16 * k)), g!(f(d, c + 48 + 16 * k)), g!(f(d, z_at + 8 * k))];
                if fin3(&p) { out.extend_from_slice(&[1.0, p[0], p[1], p[2]]); }
            }
            budget -= n as f64;
        } else {
            // 線・面・マルチパッチ (と、基本の種類の分からない Z 付き) は部分ごとに
            let np = g!(le(d, c + 36));
            let n = g!(le(d, c + 40));
            let pts_at = c + 44 + 4 * np + if base == 31 { 4 * np } else { 0 };
            let z_at = pts_at + 16 * n + 16;
            if np < 0 || n < 0 || z_at - c + 8 * n > rl { continue; }
            let mut prev: i64 = 0;
            for k in 0..np {
                let a = prev.max(n.min(g!(le(d, c + 44 + 4 * k))));
                let b = if k + 1 < np { a.max(n.min(g!(le(d, c + 48 + 4 * k)))) } else { n };
                prev = b;
                vs.clear();
                for q in a..b {
                    let p = [g!(f(d, pts_at + 16 * q)), g!(f(d, pts_at + 16 * q + 8)), g!(f(d, z_at + 8 * q))];
                    if fin3(&p) { vs.push(p); }
                }
                let ptype = if base == 31 { g!(le(d, c + 44 + 4 * np + 4 * k)) } else { -1 };
                if ptype == 0 || ptype == 1 {
                    for q in 2..vs.len() {
                        let tri = if ptype == 0 { [vs[q - 2], vs[q - 1], vs[q]] } else { [vs[0], vs[q - 1], vs[q]] };
                        for p in tri { out.extend_from_slice(&[3.0, p[0], p[1], p[2]]); }
                    }
                } else if vs.len() >= 2 {
                    // 面の輪は閉じる (始点に戻る点が無ければ足す)
                    let m = vs.len();
                    let close = !(base == 3 || m < 3) && !(vs[0][0] == vs[m - 1][0] && vs[0][1] == vs[m - 1][1]);
                    out.extend_from_slice(&[2.0, (m + close as usize) as f64]);
                    for p in &vs { out.extend_from_slice(p); }
                    if close { let p0 = vs[0]; out.extend_from_slice(&p0); }
                }
                budget -= vs.len() as f64;
            }
        }
        if budget <= 0.0 { cut = true; break; }
    }
    out.push(if cut { 1.0 } else { 0.0 });
    put_out(out);
    0
}}

/// 記録 1 件 (見出しの位置 off) の Z・M の範囲と頂点の数。Z・M の無い種類・省いた M は「なし」。M の「値なし」(-10^38 より小さい) は
/// 数えない (すべて値なしなら「M がすべて値なし」)。読めなければ 0。読めたら 1 で、OUT_F64 は
/// [頂点の数, Z あり, zmin, zmax, M あり, mmin, mmax, M がすべて値なし]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shp_record_zm(data: *const u8, len: usize, off: f64) -> u32 { unsafe {
    let d = bytes(data, len);
    put_out(Vec::new());
    let total = d.len() as i64;
    let off = off as i64;
    if off < 0 || off + 12 > total { return 0; }
    let rl = be(d, off + 4).unwrap_or(0) * 2;
    let c = off + 8;
    if rl < 4 || c + rl > total { return 0; }
    let t = le(d, c).unwrap_or(0);
    let base = base_type(t);
    let (hz, hm) = (has_z(t), has_m(t));
    if t == 0 || base < 0 { return 0; }
    let range_of = |at: i64, n: i64, no_data: bool| -> Option<[f64; 2]> {
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        for k in 0..n {
            let v = f(d, at + 8 * k).unwrap_or(f64::NAN);
            if !v.is_finite() || (no_data && v < SHP_NO_DATA) { continue; }
            lo = js_min(lo, v);
            hi = js_max(hi, v);
        }
        if lo <= hi { Some([lo, hi]) } else { None }
    };
    let res = |n: i64, z: Option<[f64; 2]>, m: Option<[f64; 2]>, no_data: bool| {
        let zz = z.unwrap_or([0.0, 0.0]);
        let mm = m.unwrap_or([0.0, 0.0]);
        put_out(vec![n as f64, z.is_some() as u8 as f64, zz[0], zz[1], m.is_some() as u8 as f64, mm[0], mm[1], no_data as u8 as f64]);
        1
    };
    if base == 1 {
        let z = if hz && rl >= 28 { let v = f(d, c + 20).unwrap_or(f64::NAN); Some([v, v]) } else { None };
        let m_at = if hz { 28 } else { 20 };
        let m = if hm && rl >= m_at + 8 { range_of(c + m_at, 1, true) } else { None };
        return res(1, z, m, hm && rl >= m_at + 8 && m.is_none());
    }
    if rl < if base == 8 { 40 } else { 44 } { return 0; }   // 数の欄まで無い記録
    let n: i64;
    let mut after: i64;
    if base == 8 {
        n = le(d, c + 36).unwrap_or(0);
        after = 40 + 16 * n;
    } else {
        let np = le(d, c + 36).unwrap_or(0);
        n = le(d, c + 40).unwrap_or(0);
        if np < 0 { return 0; }   // 部分の数が負
        after = 44 + 4 * np + if base == 31 { 4 * np } else { 0 } + 16 * n;
    }
    if n < 0 || after > rl { return 0; }
    let mut z = None;
    if hz && after + 16 + 8 * n <= rl { z = range_of(c + after + 16, n, false); after += 16 + 8 * n; }
    let m_ok = hm && after + 16 + 8 * n <= rl;   // M は省ける (仕様の「optional」)
    let m = if m_ok { range_of(c + after + 16, n, true) } else { None };
    res(n, z, m, m_ok && m.is_none())
}}
