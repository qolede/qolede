// =================================================================================================
// 【追加 0.10021】Jw_cad の画像を置く文字「^@BM<ファイル>,<幅>,<高さ>[,…]」を画像の枠にする所 (0.9943 までの jww.ts の
//   placeImages・parseImageText・imageKey と jww-image.ts の jwwImageTrim)。
//   図形の並び (jww.rs の OP_*) を読み終えた後に 1 回なめ、JS と同じ順 (図形の一覧 → 部分図を Object.keys の順。同じ並びは 1 度だけ) で
//   「^@」で始まる文字を OP_IMAGE (枠の 4 隅・ラスタの番号・ファイル・トリミング・同梱画像の番号) に替え、画像でない「^@」の文字は除く。
//   TypeScript (jww.ts の buildList) は OP_IMAGE から CadPolyline とラスタを作るだけ。
// =================================================================================================
use crate::jww::{js_space, OP_ARC, OP_BLOCK, OP_BLOCK_END, OP_CIRCLE, OP_D25, OP_ELLIPSE, OP_HATCH, OP_IMAGE, OP_INSERT, OP_LINE, OP_MAIN_END, OP_MARK, OP_POINT, OP_SOLID, OP_TEXT};
use crate::jww_text::SET_TXT;
use std::f64::consts::PI;

/// 代入の欄 (jww_text.rs の SET_*) ごとの値の数 (jww.ts の TEXT_SET_LEN)
fn set_len(c: f64) -> usize {
    match c as i64 { 1 | 2 | 11 => 2, 3 | 4 | 5 | 8 | 9 | 10 | 12 | 13 => 1, _ => 0 }
}
/// OP_TEXT の終わり (jww.ts の textEnd)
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
    else if op == OP_ELLIPSE { i + 9 } else if op == OP_INSERT { i + 8 } else if op == OP_POINT { i + 5 } else if op == OP_MARK { i + 10 }
    else if op == OP_SOLID { i + 10 } else if op == OP_D25 { i + 6 }
    else if op == OP_HATCH {
        let mut k = i + 3;
        let mut n = o[i + 2];
        while n > 0.0 { let m = o[k] as usize; k += 1 + 2 * m; n -= 1.0; }
        k
    } else { return None; })
}
/// 図形の並び (start から) の終わり (jww.ts の buildList と同じ所で止まる)
fn list_end(o: &[f64], mut i: usize) -> usize {
    while i < o.len() { match op_end(o, i) { Some(e) => i = e, None => break } }
    i
}

fn pool(p: f64, l: f64) -> Vec<u16> {
    unsafe {
        let t = &*std::ptr::addr_of!(crate::OUT_TEXT);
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

fn trim(t: &[u16]) -> &[u16] {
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
    crate::jsnum::js_number(&b)
}
fn split_seps(t: &[u16], sep: impl Fn(u16) -> bool) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let mut st = 0;
    for (i, &c) in t.iter().enumerate() { if sep(c) { out.push(&t[st..i]); st = i + 1; } }
    out.push(&t[st..]);
    out
}
fn last_seg(t: &[u16]) -> &[u16] { *split_seps(t, |c| c == 0x5C || c == 0x2F).last().unwrap() }
fn ends_gz(t: &[u16]) -> bool {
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
    if parts.len() < 3 { return None; }
    let (p1, p2) = (trim(parts[1]), trim(parts[2]));
    let (width, height) = (number(p1), number(p2));
    if parts[0].is_empty() || p1.is_empty() || p2.is_empty() || !width.is_finite() || !height.is_finite() || width == 0.0 || height == 0.0 { return None; }
    Some(Img { path: parts[0].to_vec(), width, height, extra: parts[3..].iter().map(|x| trim(x).to_vec()).collect() })
}
/// jwwImageTrim: (左, 下, 幅, 縦横比)。トリミングしていなければ None
fn image_trim(r: &Img) -> Option<[f64; 4]> {
    let v = |k: usize| r.extra.get(k).map(|x| if x.is_empty() { f64::NAN } else { number(x) });
    let (left, bottom, width) = (v(0), v(1), v(2));
    let width = width?;
    if !(width > 0.0) || !width.is_finite() { return None; }
    let l = match left { Some(x) if x.is_finite() => x, _ => 0.0 };
    let b = match bottom { Some(x) if x.is_finite() => x, _ => 0.0 };
    if width == 1.0 && l == 0.0 && b == 0.0 { return None; }
    Some([l, b, width, (r.height / r.width).abs()])
}

/// JS の Object.keys の順 (配列の添字になる名前を小さい順に先、ほかは足した順)
fn array_index(k: &[u16]) -> Option<u64> {
    if k.is_empty() || k.len() > 10 || !k.iter().all(|&c| (0x30..=0x39).contains(&c)) || (k.len() > 1 && k[0] == 0x30) { return None; }
    let v = k.iter().fold(0u64, |a, &c| a * 10 + (c - 0x30) as u64);
    if v <= 4_294_967_294 { Some(v) } else { None }
}

/// 図形の並び (図形の一覧・OP_MAIN_END・部分図) の「^@」の文字を画像の枠にした並びを返す。names は同梱画像の名前 (読んだ順)
pub(crate) fn place_images(o: Vec<f64>, names: &[Vec<u16>]) -> Vec<f64> {
    // 並びの切れ目 (jww.ts の buildBody と同じ読み方)
    let main_end = list_end(&o, 0);
    let mut lists: Vec<(usize, usize)> = vec![(0, main_end)];
    let mut i = main_end;
    if i < o.len() && o[i] == OP_MAIN_END { i += 1; }
    let mut keys: Vec<(Vec<u16>, usize)> = Vec::new();
    let put = |keys: &mut Vec<(Vec<u16>, usize)>, k: Vec<u16>, id: usize| {
        if let Some(e) = keys.iter_mut().find(|e| e.0 == k) { e.1 = id; } else { keys.push((k, id)); }
    };
    while i < o.len() && o[i] == OP_BLOCK {
        let name = pool(o[i + 1], o[i + 2]);
        let num = o[i + 3];
        let s = i + 4;
        let e = list_end(&o, s);
        if !(e < o.len() && o[e] == OP_BLOCK_END) { break; }
        let id = lists.len();
        lists.push((s, e));
        let alias: Vec<u16> = format!("BLOCK_{}", crate::jsutil::js_num_str(num)).encode_utf16().collect();
        let nm = if name.is_empty() { alias.clone() } else { name };
        let same = nm == alias;
        put(&mut keys, nm, id);
        if !same { put(&mut keys, alias, id); }
        i = e + 1;
    }
    // 直す順: 図形の一覧、部分図を Object.keys の順に (同じ並びは 1 度だけ)
    let mut order: Vec<usize> = vec![0];
    let mut idx: Vec<(u64, usize)> = keys.iter().filter_map(|(k, id)| array_index(k).map(|v| (v, *id))).collect();
    idx.sort_by_key(|x| x.0);
    order.extend(idx.iter().map(|x| x.1));
    order.extend(keys.iter().filter(|(k, _)| array_index(k).is_none()).map(|x| x.1));
    let mut done = vec![false; lists.len()];
    // 文字の位置 → 替え方 (Some(ラスタの番号) = 枠、None = 除く)
    let mut plan: crate::jsutil::FxMap<usize, (Option<usize>, Option<Img>)> = Default::default();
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
                while n > 0.0 { if o[j] == crate::jww_text::SET_ROT { rot = o[j + 1]; } j += 1 + set_len(o[j]); n -= 1.0; }
                let a = rot * PI / 180.0;
                let (c, s) = (crate::acis::cos(a), crate::acis::sin(a));
                let at = |u: f64, v: f64| [sx + u * c - v * s, sy + u * s + v * c];
                let corners = [at(0.0, 0.0), at(0.0, r.height), at(r.width, r.height), at(r.width, 0.0)];
                let embedded = r.path.len() >= 6 && { let q: Vec<u16> = r.path[..6].iter().map(|&c| if (0x41..=0x5A).contains(&c) { c | 0x20 } else { c }).collect(); q == "%temp%".encode_utf16().collect::<Vec<u16>>() };
                let file = last_seg(if embedded { &r.path[6..] } else { &r.path[..] }).to_vec();
                let (pp, pl) = crate::text_push_u16(&r.path);
                let (fp, fl) = if file.is_empty() { (-1.0, 0.0) } else { crate::text_push_u16(&file) };
                let im = if embedded && !file.is_empty() { let k = image_key(&file); by_name.iter().find(|x| x.0 == k).map(|x| x.1) } else { None };
                let packed = im.map(|n| ends_gz(&names[n])).unwrap_or(false);
                let crop = image_trim(&r).unwrap_or([f64::NAN; 4]);
                out.extend_from_slice(&[OP_IMAGE, p, d25 as f64, sx, sy, tp, tl]);
                for q in &corners { out.extend_from_slice(q); }
                out.extend_from_slice(&[ri as f64, pp, pl, fp, fl, if embedded { 1.0 } else { 0.0 }, im.map(|n| n as f64).unwrap_or(-1.0), if packed { 1.0 } else { 0.0 }]);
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
