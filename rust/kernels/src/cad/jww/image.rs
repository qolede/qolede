// =================================================================================================
// 【追加 0.10021】Jw_cad の画像を置く文字「^@BM<ファイル>,<幅>,<高さ>[,…]」を画像の枠にする所 (0.9943 までの jww.ts の
//   placeImages・parseImageText・imageKey と cad-engine/jww/image.ts の jwwImageTrim)。
//   図形の並び (cad/jww/tape.rs の OP_*) を読み終えた後に 1 回なめ、JS と同じ順 (図形の一覧 → 部分図を Object.keys の順。同じ並びは 1 度だけ) で
//   「^@」で始まる文字を OP_IMAGE (枠の 4 隅・ラスタの番号・ファイル・トリミング・同梱画像の番号) に替え、画像でない「^@」の文字は除く。
//   TypeScript (cad-engine/jww/reader.ts の buildList) は OP_IMAGE から CadPolyline とラスタを作るだけ。
// =================================================================================================
use crate::cad::jww::tape::{js_space, OP_ARC, OP_BLOCK, OP_BLOCK_END, OP_CIRCLE, OP_D25, OP_ELLIPSE, OP_HATCH, OP_IMAGE, OP_INSERT, OP_LINE, OP_MAIN_END, OP_MARK, OP_POINT, OP_SOLID, OP_TEXT};
use crate::cad::jww::text::SET_TXT;
use std::f64::consts::PI;

/// 代入の欄 (cad/jww/text.rs の SET_*) ごとの値の数 (cad-engine/jww/reader.ts の TEXT_SET_LEN)
fn set_len(c: f64) -> usize {
    match c as i64 { 1 | 2 | 11 => 2, 3 | 4 | 5 | 8 | 9 | 10 | 12 | 13 | 16 => 1, _ => 0 }
}
/// OP_TEXT の終わり (cad-engine/jww/reader.ts の textEnd)
pub(crate) fn text_end(o: &[f64], i: usize) -> usize {
    let k = i + 12;
    let mut j = k + 1;
    let mut n = o.get(k).copied().unwrap_or(0.0);
    while n > 0.0 { j += 1 + set_len(o.get(j).copied().unwrap_or(f64::NAN)); n -= 1.0; }
    j
}
/// 図形の並びの 1 つの長さ (図形でなければ None = 一覧・部分図の終わり)
fn op_end(o: &[f64], i: usize) -> Option<usize> {
    let op = o[i];
    Some(if op == OP_LINE { i + 6 } else if op == OP_TEXT { text_end(o, i) } else if op == OP_CIRCLE { i + 5 } else if op == OP_ARC { i + 7 }
    else if op == OP_ELLIPSE { i + 9 } else if op == OP_INSERT { i + 9 } else if op == OP_POINT { i + 5 } else if op == OP_MARK { i + 10 }
    else if op == OP_SOLID { i + 10 } else if op == OP_D25 { i + 6 } else if op == OP_IMAGE { i + 27 }
    else if op == OP_HATCH {
        let mut k = i + 3;
        let mut n = o[i + 2];
        while n > 0.0 { let m = o[k] as usize; k += 1 + 2 * m; n -= 1.0; }
        k
    } else { return None; })
}
/// 図形の並び (start から) の終わり (cad-engine/jww/reader.ts の buildList と同じ所で止まる)
fn list_end(o: &[f64], mut i: usize) -> usize {
    while i < o.len() { match op_end(o, i) { Some(e) => i = e, None => break } }
    i
}

fn pool(p: f64, l: f64) -> Vec<u16> {   // 文字の出力 (OUT_TEXT) から (位置, 長さ) の文字を取り出す
    unsafe {
        let t = &*(&raw const crate::OUT_TEXT);
        let (a, n) = (p as usize, l as usize);
        t[a.min(t.len())..(a + n).min(t.len())].to_vec()
    }
}
/// 文字の欄が最後に入れる文字 (代入の SET_TXT が無ければ元の文字)
fn final_text(o: &[f64], i: usize) -> Vec<u16> {
    let (mut p, mut l) = (o[i + 9], o[i + 10]);
    let mut j = i + 13;
    let mut n = o[i + 12];
    while n > 0.0 {
        if o[j] == SET_TXT { p = o[j + 1]; l = o[j + 2]; }
        j += 1 + set_len(o[j]);
        n -= 1.0;
    }
    pool(p, l)
}

fn trim(t: &[u16]) -> &[u16] {   // 前後の空白を除く
    let mut a = 0;
    let mut b = t.len();
    while a < b && js_space(t[a]) { a += 1; }
    while b > a && js_space(t[b - 1]) { b -= 1; }
    &t[a..b]
}
/// JS の Number(s) (s は前後の空白を除いたもの)
fn number(s: &[u16]) -> f64 {
    if s.iter().any(|&c| c > 0x7F) { return f64::NAN; }
    let b: Vec<u8> = s.iter().map(|&c| c as u8).collect();
    crate::base::jsnum::js_number(&b)
}
fn split_seps(t: &[u16], sep: impl Fn(u16) -> bool) -> Vec<&[u16]> {   // sep が真の字で区切った断片の並び
    let mut out = Vec::new();
    let mut st = 0;
    for (i, &c) in t.iter().enumerate() { if sep(c) { out.push(&t[st..i]); st = i + 1; } }
    out.push(&t[st..]);
    out
}
fn last_seg(t: &[u16]) -> &[u16] { split_seps(t, |c| c == 0x5C || c == 0x2F).last().unwrap() }   // パスの最後の部分 (\ か / より後ろ)
fn ends_gz(t: &[u16]) -> bool {   // 名前が .gz で終わるか
    let n = t.len();
    n >= 3 && t[n - 3] == 0x2E && (t[n - 2] | 0x20) == 0x67 && (t[n - 1] | 0x20) == 0x7A
}
/// JS の toLowerCase (はぐれた代理は残す)
fn lower(t: &[u16]) -> Vec<u16> {
    let mut out = Vec::with_capacity(t.len());
    let mut run: Vec<u16> = Vec::new();
    let flush = |run: &mut Vec<u16>, out: &mut Vec<u16>| {
        if !run.is_empty() { out.extend(String::from_utf16(run).unwrap().to_lowercase().encode_utf16()); run.clear(); }
    };
    for r in char::decode_utf16(t.iter().copied()) {
        match r {
            Ok(c) => { let mut b = [0u16; 2]; run.extend_from_slice(c.encode_utf16(&mut b)); }
            Err(e) => { flush(&mut run, &mut out); out.push(e.unpaired_surrogate()); }
        }
    }
    flush(&mut run, &mut out);
    out
}
/// imageKey: フォルダ・.gz を除き小文字に
fn image_key(name: &[u16]) -> Vec<u16> {
    let b = last_seg(name);
    let base = if b.is_empty() { name } else { b };
    let base = if ends_gz(base) { &base[..base.len() - 3] } else { base };
    lower(base)
}

struct Img { path: Vec<u16>, width: f64, height: f64, extra: Vec<Vec<u16>> }
/// parseImageText
fn parse_image(t: &[u16]) -> Option<Img> {
    if !(t.len() >= 4 && t[..4] == [0x5E, 0x40, 0x42, 0x4D]) { return None; }
    let parts = split_seps(&t[4..], |c| c == 0x2C);
    if parts.len() < 2 { return None; }
    // 【修正 0.12451】ファイルの名前の中の「,」: 数の並びが始まる所 (そこから後ろが全部、数か空) の前までを名前にする。0.12421 までは名前の後ろ半分を幅と
    //   読もうとして、画像も枠も出なかった。そういう所が無ければ今までどおり最初の「,」で分ける
    let is_num = |x: &[u16]| { let x = trim(x); x.is_empty() || number(x).is_finite() };
    let k = (1..parts.len() - 1).find(|&k| !trim(parts[k]).is_empty() && parts[k..].iter().all(|x| is_num(x))).unwrap_or(1);
    let path = parts[..k].join(&0x2C);
    let parts = &parts[k - 1..];
    let (p1, p2) = (trim(parts[1]), parts.get(2).map_or(&[] as &[u16], |x| trim(x)));
    let width = number(p1);
    // 【変更 0.12991】値が 1 つだけなら高さは幅と同じ。幅か高さが 0.1 未満なら描かない (仕様書 7)
    let height = if p2.is_empty() { width } else { number(p2) };
    if path.is_empty() || p1.is_empty() || !(width >= 0.1 && width.is_finite()) || !(height >= 0.1 && height.is_finite()) { return None; }
    Some(Img { path, width, height, extra: parts.iter().skip(3).map(|x| trim(x).to_vec()).collect() })
}
/// jwwImageTrim: (左, 下, 幅, 縦横比)。トリミングしていなければ None
fn image_trim(r: &Img) -> Option<[f64; 4]> {
    let v = |k: usize| r.extra.get(k).map(|x| if x.is_empty() { f64::NAN } else { number(x) });
    let (left, bottom, width) = (v(0), v(1), v(2));
    // 【変更 0.12991】a・b・c がそろわなければ 0,0,1 (トリミングなし)。左端が負なら 0 (下端の負は描く側で下を切る)
    let (width, l, b) = (width?, left?, bottom?);
    if !(width > 0.0) || !width.is_finite() || !l.is_finite() || !b.is_finite() { return None; }
    let l = l.max(0.0);
    if width == 1.0 && l == 0.0 && b == 0.0 { return None; }
    Some([l, b, width, (r.height / r.width).abs()])
}

/// JS の Object.keys の順 (配列の添字になる名前を小さい順に先、ほかは足した順)
fn array_index(k: &[u16]) -> Option<u64> {
    if k.is_empty() || k.len() > 10 || !k.iter().all(|&c| (0x30..=0x39).contains(&c)) || (k.len() > 1 && k[0] == 0x30) { return None; }
    let v = k.iter().fold(0u64, |a, &c| a * 10 + (c - 0x30) as u64);
    if v <= 4_294_967_294 { Some(v) } else { None }
}

/// 図形の一覧と部分図の並びを分けたもの
/// 並びの切れ目 (cad-engine/jww/reader.ts の buildBody と同じ読み方): 図形の一覧と登録できた部分図の範囲、部分図の名前の表 (JS のオブジェクトに入れた順。同じ名前は後の物)
pub(crate) struct Lists { pub lists: Vec<(usize, usize)>, pub keys: Vec<(Vec<u16>, usize)>, at: crate::base::jsutil::FxMap<Vec<u16>, usize> }
pub(crate) fn lists_of(o: &[f64]) -> Lists {   // 数の並び o を図形の一覧 (Lists) に分ける
    let main_end = list_end(o, 0);
    let mut lists: Vec<(usize, usize)> = vec![(0, main_end)];
    let mut i = main_end;
    if i < o.len() && o[i] == OP_MAIN_END { i += 1; }
    let mut keys: Vec<(Vec<u16>, usize)> = Vec::new();
    let mut at: crate::base::jsutil::FxMap<Vec<u16>, usize> = Default::default();
    let mut put = |keys: &mut Vec<(Vec<u16>, usize)>, k: Vec<u16>, id: usize| {
        match at.get(&k) { Some(&n) => keys[n].1 = id, None => { at.insert(k.clone(), keys.len()); keys.push((k, id)); } }
    };
    while i < o.len() && o[i] == OP_BLOCK {
        let name = pool(o[i + 1], o[i + 2]);
        let num = o[i + 3];
        let s = i + 4;
        let e = list_end(o, s);
        if !(e < o.len() && o[e] == OP_BLOCK_END) { break; }
        let id = lists.len();
        lists.push((s, e));
        let alias: Vec<u16> = format!("BLOCK_{}", crate::base::jsutil::js_num_str(num)).encode_utf16().collect();
        let nm = if name.is_empty() { alias.clone() } else { name };
        let same = nm == alias;
        put(&mut keys, nm, id);
        if !same { put(&mut keys, alias, id); }
        i = e + 1;
    }
    drop(put);
    Lists { lists, keys, at }
}
impl Lists {
    /// blocks[name] の並びの番号
    pub(crate) fn get(&self, name: &[u16]) -> Option<usize> { self.at.get(name).map(|&n| self.keys[n].1) }
}

pub(crate) fn place_images(o: Vec<f64>, names: &[Vec<u16>]) -> Vec<f64> {   // 画像の名前 names に合わせて図形の並びに画像を置く。図形の一覧・OP_MAIN_END・部分図の「^@」の文字を画像の枠にした並びを返す。names は同梱画像の名前 (読んだ順)
    let Lists { lists, keys, .. } = lists_of(&o);
    // 直す順: 図形の一覧、部分図を Object.keys の順に (同じ並びは 1 度だけ)
    let mut order: Vec<usize> = vec![0];
    let mut idx: Vec<(u64, usize)> = keys.iter().filter_map(|(k, id)| array_index(k).map(|v| (v, *id))).collect();
    idx.sort_by_key(|x| x.0);
    order.extend(idx.iter().map(|x| x.1));
    order.extend(keys.iter().filter(|(k, _)| array_index(k).is_none()).map(|x| x.1));
    let mut done = vec![false; lists.len()];
    // 文字の位置 → 替え方 (Some(ラスタの番号) = 枠、None = 除く)
    let mut plan: crate::base::jsutil::FxMap<usize, (Option<usize>, Option<Img>)> = Default::default();
    let mut raster = 0usize;
    for id in order {
        if done[id] { continue; }
        done[id] = true;
        let (mut k, e) = lists[id];
        while k < e {
            let n = op_end(&o, k).unwrap();
            if o[k] == OP_TEXT {
                let t = final_text(&o, k);
                if t.len() >= 2 && t[0] == 0x5E && t[1] == 0x40 {
                    match parse_image(&t) { Some(r) => { plan.insert(k, (Some(raster), Some(r))); raster += 1; } None => { plan.insert(k, (None, None)); } }
                }
            }
            k = n;
        }
    }
    if plan.is_empty() { return o; }
    // 同梱画像の名前の表 (同じ名前は先のもの)
    let mut by_name: Vec<(Vec<u16>, usize)> = Vec::new();
    for (n, nm) in names.iter().enumerate() { let k = image_key(nm); if !by_name.iter().any(|x| x.0 == k) { by_name.push((k, n)); } }
    let mut at: Vec<usize> = plan.keys().copied().collect();
    at.sort_unstable();
    let mut out: Vec<f64> = Vec::with_capacity(o.len());
    let mut last = 0;
    for i in at {
        out.extend_from_slice(&o[last..i]);
        let (ri, img) = plan.remove(&i).unwrap();
        let end = text_end(&o, i);
        let (p, sx, sy, d25) = (o[i + 1], o[i + 2], o[i + 3], (o[i + 6] as u32) & 1);
        let (tp, tl) = (o[i + 9], o[i + 10]);
        match (ri, img) {
            (Some(ri), Some(r)) => {
                // 角度は代入の SET_ROT があればその値
                let mut rot = o[i + 5];
                let mut j = i + 13;
                let mut n = o[i + 12];
                while n > 0.0 { if o[j] == crate::cad::jww::text::SET_ROT { rot = o[j + 1]; } j += 1 + set_len(o[j]); n -= 1.0; }
                // 【追加 0.12991】^@BM の 7 番目の値は回転角 (度、反時計回り。仕様書 7)。0 か無ければ文字の角度
                if let Some(x) = r.extra.get(3).filter(|x| !x.is_empty()).map(|x| number(x)).filter(|x| x.is_finite() && *x != 0.0) { rot = x; }
                let a = rot * PI / 180.0;
                let (c, s) = (crate::cad::common::acis::cos(a), crate::cad::common::acis::sin(a));
                let at = |u: f64, v: f64| [sx + u * c - v * s, sy + u * s + v * c];
                let corners = [at(0.0, 0.0), at(0.0, r.height), at(r.width, r.height), at(r.width, 0.0)];
                let embedded = r.path.len() >= 6 && { let q: Vec<u16> = r.path[..6].iter().map(|&c| if (0x41..=0x5A).contains(&c) { c | 0x20 } else { c }).collect(); q == "%temp%".encode_utf16().collect::<Vec<u16>>() };
                let file = last_seg(if embedded { &r.path[6..] } else { &r.path[..] }).to_vec();
                let (pp, pl) = crate::text_push_u16(&r.path);
                let (fp, fl) = if file.is_empty() { (-1.0, 0.0) } else { crate::text_push_u16(&file) };
                let im = if embedded && !file.is_empty() { let k = image_key(&file); by_name.iter().find(|x| x.0 == k).map(|x| x.1) } else { None };
                let packed = im.is_some_and(|n| ends_gz(&names[n]));
                let crop = image_trim(&r).unwrap_or([f64::NAN; 4]);
                out.extend_from_slice(&[OP_IMAGE, p, d25 as f64, sx, sy, tp, tl]);
                for q in &corners { out.extend_from_slice(q); }
                out.extend_from_slice(&[ri as f64, pp, pl, fp, fl, if embedded { 1.0 } else { 0.0 }, im.map_or(-1.0, |n| n as f64), if packed { 1.0 } else { 0.0 }]);
                out.extend_from_slice(&crop);
            }
            _ => { if d25 != 0 { out.extend_from_slice(&[OP_D25, p, sx, sy, tp, tl]); } }
        }
        last = end;
    }
    out.extend_from_slice(&o[last..]);
    out
}

/// 【追加 0.10021】埋め込み文字の記号を含むか (jww-embed.ts の jwwHasEmbed の正規表現を手で写した)
pub(crate) fn has_embed(t: &[u16]) -> bool {
    let at = |i: usize| t.get(i).copied().unwrap_or(0);
    let date = |c1: u16, c2: u16| -> bool {
        match c1 {
            0x47 | 0x45 | 0x59 | 0x79 | 0x64 | 0x77 | 0x68 | 0x48 | 0x4D | 0x53 | 0x6E | 0x4E | 0x4A | 0x6A => true,   // G E Y y d w h H M S n N J j
            0x6D => c2 == 0x61 || !(c2 == 0x6D || c2 == 0x31 || c2 == 0x32),   // ma・m(?![m12])
            _ => false,
        }
    };
    for i in 0..t.len() {
        let (c0, c1, c2) = (t[i], at(i + 1), at(i + 2));
        let hit = match c0 {
            0x26 => c1 == 0x46 || (c1 == 0x66 && c2 != 0x73) || date(c1, c2),   // &F・&f(?!s)
            0x25 => c1 == 0x66 || (c1 == 0x53 && (c2 == 0x53 || c2 == 0x50)) || (c1 == 0x73 && (c2 == 0x73 || c2 == 0x70)) || (c1 == 0x6D && (c2 == 0x6D || c2 == 0x31 || c2 == 0x32)) || date(c1, c2),
            0x24 => c1 == 0x66 || c1 == 0x46 || date(c1, c2),
            0x3D => c1 == 0x46 || c1 == 0x66 || date(c1, c2),
            0x5F => date(c1, c2),
            _ => false,
        };
        if hit { return true; }
    }
    false
}

// =================================================================================================
// 【追加 0.10022】文字の高さの直し (0.10021 までの jww.ts の applyTextHeightCorrection・isDimensionLikeBlock の決め方)。
//   図形の一覧の寸法でない部分図の参照 (CadInsert) がいくつか (2 つ以上) あり、どれも同じ 1 より大きい縦の倍率なら、その倍率を返す
//   (TypeScript が図形の一覧の文字の高さに掛ける)。直さないなら 0。数え方は TypeScript が並びから作る図形 (点の印は形の数) のとおり
// =================================================================================================
/// 並びの 1 つから TypeScript が作る図形の (数, 文字か, 線か, 円・円弧か)
fn kinds(o: &[f64], i: usize) -> (usize, usize, usize, usize) {
    let op = o[i];
    if op == OP_LINE { return (1, 0, 1, 0); }
    if op == OP_TEXT { return if o[i + 11] != 0.0 && final_text(o, i).is_empty() { (0, 0, 0, 0) } else { (1, 1, 0, 0) }; }
    if op == OP_CIRCLE || op == OP_ARC { return (1, 0, 0, 1); }
    if op == OP_D25 { return (0, 0, 0, 0); }
    if op == OP_MARK {
        // tenMarker (SxfAnnot.arrow・marker。描けなければ点)
        let (x, y, code, ux, uy) = (o[i + 2], o[i + 3], o[i + 4], o[i + 5], o[i + 6]);
        if (1.0..=11.0).contains(&code) {
            if !(crate::cad::common::acis::hypot2(ux, uy) > 0.0) || !x.is_finite() || !y.is_finite() { return (1, 0, 0, 0); }
            return if code == 10.0 { (1, 0, 1, 0) } else { (1, 0, 0, 0) };
        }
        if (-7.0..=-1.0).contains(&code) {
            if !x.is_finite() || !y.is_finite() { return (1, 0, 0, 0); }
            let m = -code;
            return if m == 1.0 { (3, 0, 3, 0) } else if m == 2.0 { (1, 0, 0, 1) } else if m == 4.0 || m == 7.0 { (2, 0, 2, 0) } else { (1, 0, 0, 0) };
        }
        return (1, 0, 0, 0);
    }
    (1, 0, 0, 0)
}
pub(crate) fn text_scale(o: &[f64]) -> f64 {   // 部分図ごとの図形・文字・線の数から文字の大きさの倍率を決める
    let l = lists_of(o);
    // 部分図ごとの (図形の数, 文字の数, 線の数, 円・円弧の数)
    let sums: Vec<(usize, usize, usize, usize)> = l.lists.iter().map(|&(s, e)| {
        let mut t = (0, 0, 0, 0);
        let mut k = s;
        while k < e { let q = kinds(o, k); t = (t.0 + q.0, t.1 + q.1, t.2 + q.2, t.3 + q.3); k = op_end(o, k).unwrap(); }
        t
    }).collect();
    let dim_like = |id: usize| { let t = sums[id]; t.0 <= 15 && t.1 > 0 && t.2 > 0 && t.3 == 0 };
    let (mut unan_scale, mut count) = (0.0f64, 0usize);
    let (s, e) = l.lists[0];
    let mut k = s;
    while k < e {
        if o[k] == OP_INSERT {
            let name: Vec<u16> = format!("BLOCK_{}", crate::base::jsutil::js_num_str(o[k + 7])).encode_utf16().collect();
            if let Some(id) = l.get(&name)
                && !dim_like(id) {
                    let ys = if o[k + 5].is_finite() { o[k + 5].abs() } else { 1.0 };   // CadInsert は数でない倍率を 1 にする
                    count += 1;
                    if unan_scale == 0.0 { unan_scale = ys; } else if (unan_scale - ys).abs() > 0.001 { return 0.0; }
                }
        }
        k = op_end(o, k).unwrap();
    }
    if count < 2 || unan_scale <= 1.001 { 0.0 } else { unan_scale }
}

// =================================================================================================
// 【追加 0.10022】保存時の表示・範囲記憶・マークジャンプ (0.10021 までの jww.ts の viewMarks)。用紙の大きさ ÷ 倍率の範囲で、中心は記録した原点。
//   既定 (倍率 1・原点 0,0) と、でたらめな値は外す
// =================================================================================================
pub(crate) fn view_marks(j: &mut crate::base::jsutil::Json, views: &[(f64, f64, f64)], paper_w: f64, paper_h: f64) {   // 保存された表示の範囲 (倍率と中心) を [名前, 左, 下, 右, 上] の JSON に
    j.raw("[");
    for (i, &(sc, x, y)) in views.iter().enumerate() {
        if !(sc > 0.001 && sc < 1e6) || !x.is_finite() || !y.is_finite() || x.abs() > 1e7 || y.abs() > 1e7 { continue; }
        if (sc - 1.0).abs() < 1e-9 && x == 0.0 && y == 0.0 { continue; }
        let (hw, hh) = (paper_w / sc / 2.0, paper_h / sc / 2.0);
        let label = match i { 0 => "保存時の表示".to_string(), 1 => "範囲記憶".to_string(), _ => format!("マーク {}", i - 1) };
        j.sep().raw("[").str(&label).raw(",").num(x - hw).raw(",").num(y - hh).raw(",").num(x + hw).raw(",").num(y + hh).raw("]");
    }
    j.raw("]");
}
/// paperSize の幅と高さ (A0〜A4・2A〜5A、横長)
pub(crate) fn paper_size(code: i32) -> Option<(f64, f64)> {
    Some(match code { 0 => (1189.0, 841.0), 1 => (841.0, 594.0), 2 => (594.0, 420.0), 3 => (420.0, 297.0), 4 => (297.0, 210.0), 8 => (1682.0, 1189.0), 9 => (2378.0, 1682.0), 10 => (3364.0, 2378.0), 11 => (4756.0, 3364.0), _ => return None })
}
/// 用紙の名前 (paperSize の name)
pub(crate) fn paper_name(code: i32) -> &'static str {
    match code { 0 => "A0", 1 => "A1", 2 => "A2", 3 => "A3", 4 => "A4", 8 => "2A", 9 => "3A", 10 => "4A", 11 => "5A", _ => "" }
}

// =================================================================================================
// 【追加 0.10022】同じ位置に置かれた違う文字 (0.10021 までの jww.ts の overlappingTexts)。同じレイヤで、位置 (始点、用紙の mm) と角度が同じで、
//   中身 (前後の空白を除く) が違う文字の組を数える。空の文字は数えない。text は文字をつないだ UTF-16、prm は文字ごとに
//   (レイヤの位置, 長さ, 文字の位置, 長さ, x, y, 角度) の 7 つ。結果は JSON {"count":数,"samples":[[[位置, 長さ], …], …]}
//   (見本は 5 組・3 つまで。前後の空白を除いた文字の text の中の位置)
// =================================================================================================
fn js_round_key(v: f64) -> u64 {   // 丸めた整数を比べるための鍵に
    // String(Math.round(v)) が同じなら同じ鍵 (-0 は 0、NaN は 1 つ)
    if v.is_nan() { return f64::NAN.to_bits(); }
    let r = v.floor();
    let r = if v - r >= 0.5 { r + 1.0 } else { r };
    (if r == 0.0 { 0.0 } else { r }).to_bits()
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jww_overlaps(text: *const u16, tlen: usize, prm: *const f64, n: usize) { unsafe {   // 重なっている文字を調べて結果に出す
    let t = if tlen == 0 { &[][..] } else { std::slice::from_raw_parts(text, tlen) };
    let p = if n == 0 { &[][..] } else { std::slice::from_raw_parts(prm, n * 7) };
    let sl = |a: f64, l: f64| -> (usize, usize) { let a = (a as usize).min(t.len()); (a, (a + l as usize).min(t.len())) };
    let mut at: crate::base::jsutil::FxMap<(Vec<u16>, u64, u64, u64), usize> = Default::default();
    let mut sets: Vec<Vec<(usize, usize)>> = Vec::new();
    for q in p.chunks(7) {
        let (a, b) = sl(q[2], q[3]);
        let mut a = a;
        let mut b = b;
        while a < b && js_space(t[a]) { a += 1; }
        while b > a && js_space(t[b - 1]) { b -= 1; }
        if a == b { continue; }
        let rot = if q[6].is_nan() || q[6] == 0.0 { 0.0 } else { q[6] };
        let (la, lb) = sl(q[0], q[1]);
        let key = (t[la..lb].to_vec(), js_round_key(q[4] * 1000.0), js_round_key(q[5] * 1000.0), js_round_key(rot * 1000.0));
        let id = match at.get(&key) { Some(&i) => i, None => { at.insert(key, sets.len()); sets.push(Vec::new()); sets.len() - 1 } };
        if !sets[id].iter().any(|&(x, y)| t[x..y] == t[a..b]) { sets[id].push((a, b)); }
    }
    // 見本は文字の位置と長さ (text の中) で返す
    let many: Vec<&Vec<(usize, usize)>> = sets.iter().filter(|s| s.len() >= 2).collect();
    let mut j = crate::base::jsutil::Json::new();
    j.raw("{").k("count").num(many.len() as f64).k("samples").raw("[");
    for set in many.iter().take(5) {
        j.sep().raw("[");
        for &(x, y) in set.iter().take(3) { j.sep().raw("[").num(x as f64).raw(",").num((y - x) as f64).raw("]"); }
        j.raw("]");
    }
    j.raw("]}");
    crate::set_result(j.s.into_bytes());
}}
