// 【追加 0.10753】.ppt の図形と図 (OfficeArt、[MS-ODRAW])。
//   図形: OfficeArtSpContainer (0xF004) の FSP (0xF00A。instance が形の番号 MSOSPT、印)・FSPGR (0xF009。グループの中の座標)・
//         OPT (0xF00B)・TertiaryOPT (0xF122) の性質・ClientAnchor (0xF010。スライドの上の位置、マスター単位)・ChildAnchor (0xF00F。グループの中の位置)。
//   性質: 6 バイトずつ (番号 14 ビット・fBid・fComplex、値 4 バイト)。fComplex の中身は性質の並びの後ろに、並びの順に値の長さずつ続く。
//         配列 (IMsoArray: 数・確保した数・1 つの大きさ、0xFFF0 は 4 バイトを 2 バイト 2 つ) は、値が頭 6 バイトを含まないことがある
//         (並べた大きさと値が等しければ、頭の分を足して読む。POI と同じ)。
//   図: 文書の DrawingGroup (0x040B) → DggContainer (0xF000) → BStoreContainer (0xF001) の FBSE (0xF007) が 1 から順に図の番号 (pib)。
//       中身の BLIP は Pictures の流れの foDelay の位置 (FBSE の後ろに埋め込まれていることもある)。
//       BLIP: 頭 → UID 16 バイト (instance が 1 つ上の値なら 2 つ) → 画像は 1 バイトの印の後に中身、EMF・WMF・PICT は 34 バイトの頭
//       (展開後の大きさ・範囲・大きさ (EMU)・縮めた大きさ・縮め方 0 = Deflate / 0xFE = 無し) の後に中身。
use crate::rec::*;
use std::fmt::Write as _;

pub const SP: u16 = 0xF004;
pub const SPGR: u16 = 0xF003;
pub const DG: u16 = 0xF002;
const FSPGR: u16 = 0xF009;
const FSP: u16 = 0xF00A;
const OPT: u16 = 0xF00B;
const TOPT: u16 = 0xF122;
const CHILD_ANCHOR: u16 = 0xF00F;
const CLIENT_ANCHOR: u16 = 0xF010;
pub const RT_DRAWING_GROUP: u16 = 0x040B;
const DGG: u16 = 0xF000;
const BSTORE: u16 = 0xF001;
const FBSE: u16 = 0xF007;

/// 性質 1 つ。data は fComplex の中身 (流れの中の範囲)
#[derive(Clone, Debug)]
pub struct Prop { pub id: u16, pub blip: bool, pub val: u32, pub data: Option<(usize, usize)> }

/// OPT・TertiaryOPT の性質を読む (後に読んだもので同じ番号を上書きしない。OPT が先)
pub fn read_props(s: &[u8], r: &Rec, out: &mut Vec<Prop>) {
    let n = r.inst as usize;
    let mut p = r.start;
    let mut list = Vec::with_capacity(n.min(512));
    for _ in 0..n {
        if p + 6 > r.end { break; }
        let a = u16le(s, p) as u16;
        list.push((a & 0x3FFF, a & 0x4000 != 0, a & 0x8000 != 0, u32le(s, p + 2)));
        p += 6;
    }
    for (id, blip, complex, val) in list {
        let mut data = None;
        if complex {
            let mut len = val as usize;
            if is_array(id) && len > 0 && p + 6 <= r.end {
                let ne = u16le(s, p) as usize;
                let cb = u16le(s, p + 4) as u16;
                let es = if cb == 0xFFF0 { 4 } else { (cb as usize).min(64) };
                if ne * es == len { len += 6; }
            }
            let e = p.saturating_add(len).min(r.end);
            data = Some((p, e));
            p = e;
        }
        if !out.iter().any(|x| x.id == id) { out.push(Prop { id, blip, val, data }); }
    }
}
/// 配列の性質 ([MS-ODRAW] 2.3.6 Geometry・2.3.7 Fill・2.3.8 Line ほか)
fn is_array(id: u16) -> bool {
    matches!(id, 0x0145 | 0x0146 | 0x0151 | 0x0152 | 0x0155 | 0x0156 | 0x0157 | 0x0158 | 0x0197 | 0x01CF)
}
/// 文字の性質 (UTF-16、終わりの 0 まで)
fn is_text(id: u16) -> bool {
    matches!(id, 0x00C0 | 0x00C5 | 0x0105 | 0x0187 | 0x0380 | 0x0381 | 0x038D)
}
pub fn prop<'a>(ps: &'a [Prop], id: u16) -> Option<&'a Prop> { ps.iter().find(|p| p.id == id) }   // 番号の性質を探す

/// 図形 1 つ (グループなら kids に中の図形)
#[derive(Clone, Debug, Default)]
pub struct Art {
    pub spid: u32, pub typ: u16, pub flags: u32,
    pub anchor: Option<[i32; 4]>,   // 左・上・右・下 (マスター単位)
    pub child: Option<[i32; 4]>,    // グループの中の位置 (グループの座標)
    pub group: Option<[i32; 4]>,    // グループの座標の範囲 (FSPGR)
    pub props: Vec<Prop>,
    pub client: Option<Rec>,        // OfficeArtClientData (0xF011)
    pub textbox: Option<Rec>,       // OfficeArtClientTextbox (0xF00D)
    pub kids: Vec<Art>,
}
/// 1 つの SpContainer を読む
pub fn read_sp(s: &[u8], r: &Rec) -> Art {
    let mut a = Art::default();
    for c in kids(s, r) {
        match c.typ {
            FSP if c.len() >= 8 => { a.spid = u32le(s, c.start); a.flags = u32le(s, c.start + 4); a.typ = c.inst; }
            FSPGR if c.len() >= 16 => a.group = Some(rect(s, c.start)),
            OPT | TOPT => read_props(s, &c, &mut a.props),
            CHILD_ANCHOR if c.len() >= 16 => a.child = Some(rect(s, c.start)),
            CLIENT_ANCHOR => {
                // 8 バイトなら 2 バイトずつ 上・左・右・下、16 バイトなら 4 バイトずつ ([MS-PPT] 2.13.? PptOfficeArtClientAnchor)
                if c.len() >= 16 { a.anchor = Some([i32le(s, c.start + 4), i32le(s, c.start), i32le(s, c.start + 8), i32le(s, c.start + 12)]); }
                else if c.len() >= 8 { let v = |k: usize| u16le(s, c.start + k) as u16 as i16 as i32; a.anchor = Some([v(2), v(0), v(4), v(6)]); }
            }
            0xF011 => a.client = Some(c),
            0xF00D => a.textbox = Some(c),
            _ => {}
        }
    }
    a
}
fn rect(s: &[u8], p: usize) -> [i32; 4] { [i32le(s, p), i32le(s, p + 4), i32le(s, p + 8), i32le(s, p + 12)] }   // 4 つの 32 ビットの数の四角

/// グループ (SpgrContainer) を木にする。初めの SpContainer がグループそのもの
pub fn read_group(s: &[u8], r: &Rec, depth: u32, budget: &mut usize) -> Art {
    let mut g: Option<Art> = None;
    let mut kids_out = Vec::new();
    for k in kids(s, r) {
        if *budget == 0 { break; }
        match k.typ {
            SP => { *budget -= 1; let a = read_sp(s, &k); if g.is_none() { g = Some(a); } else { kids_out.push(a); } }
            SPGR if depth < 32 => { *budget -= 1; let a = read_group(s, &k, depth + 1, budget); if g.is_none() { g = Some(Art::default()); } kids_out.push(a); }
            _ => {}
        }
    }
    let mut g = g.unwrap_or_default();
    g.kids = kids_out;
    g
}
/// 描画 (DgContainer) の図形の木 (一番上のグループ) と背景の図形
pub fn read_drawing(s: &[u8], dg: &Rec) -> (Option<Art>, Option<Art>) {
    let mut tree = None;
    let mut bg = None;
    let mut budget = 50_000usize;
    for k in kids(s, dg) {
        match k.typ {
            SPGR if tree.is_none() => tree = Some(read_group(s, &k, 0, &mut budget)),
            SP => { let a = read_sp(s, &k); if a.flags & 0x400 != 0 || bg.is_none() { bg = Some(a); } }
            _ => {}
        }
    }
    (tree, bg)
}

// ---- JSON ----
pub fn props_json(o: &mut String, s: &[u8], ps: &[Prop]) {   // 図形の性質の並びを [番号, 値, …] の JSON に
    o.push('[');
    for (i, p) in ps.iter().enumerate() {
        if i > 0 { o.push(','); }
        let _ = write!(o, "[{},{}", p.id, p.val);
        if p.blip { o.push_str(",1"); }
        if let Some((a, e)) = p.data {
            o.push(',');
            let d = &s[a..e];
            if is_text(p.id) {
                let u: Vec<u16> = d.chunks_exact(2).map(|c| c[0] as u16 | (c[1] as u16) << 8).take_while(|&c| c != 0).collect();
                crate::text::text_json(o, &u);
            } else if is_array(p.id) && d.len() >= 6 {
                let ne = u16le(d, 0) as usize;
                let cb = u16le(d, 4) as u16;
                o.push('[');
                let mut q = 6;
                let mut first = true;
                for _ in 0..ne.min(100_000) {
                    let (vals, es): (Vec<i64>, usize) = match cb {
                        0xFFF0 => (vec![u16le(d, q) as u16 as i16 as i64, u16le(d, q + 2) as u16 as i16 as i64], 4),
                        2 => (vec![u16le(d, q) as i64], 2),
                        4 => (vec![i32le(d, q) as i64], 4),
                        8 => (vec![i32le(d, q) as i64, i32le(d, q + 4) as i64], 8),
                        _ => (d.get(q..(q + cb as usize).min(d.len())).unwrap_or(&[]).iter().map(|&b| b as i64).collect(), (cb as usize).max(1)),
                    };
                    if q + es > d.len() { break; }
                    for v in vals { if !first { o.push(','); } first = false; let _ = write!(o, "{}", v); }
                    q += es;
                }
                let _ = write!(o, "],{}", if cb == 0xFFF0 { 4 } else { cb as u32 });
            } else {
                o.push('"');
                for b in d.iter().take(4096) { let _ = write!(o, "{:02x}", b); }
                o.push('"');
            }
        }
        o.push(']');
    }
    o.push(']');
}
fn rect_json(o: &mut String, k: &str, r: &Option<[i32; 4]>) { if let Some(r) = r { let _ = write!(o, ",\"{}\":[{},{},{},{}]", k, r[0], r[1], r[2], r[3]); } }   // 四角 (数 4 つ) があれば "名前":[…] で足す
/// 図形の共通の部分 (番号・形・印・位置・性質)。呼ぶ側が文字・子を足して閉じる
pub fn art_head_json(o: &mut String, s: &[u8], a: &Art) {
    let _ = write!(o, "{{\"spid\":{},\"t\":{},\"fl\":{}", a.spid, a.typ, a.flags);
    rect_json(o, "a", &a.anchor); rect_json(o, "ca", &a.child); rect_json(o, "g", &a.group);
    if !a.props.is_empty() { o.push_str(",\"p\":"); props_json(o, s, &a.props); }
}

// ---- 図 ----
/// 図の一覧 (FBSE)。(種類 btWin32, Pictures の中の位置 or 埋め込みの位置, 埋め込みか)
#[derive(Clone, Copy, Debug)]
pub struct Bse { pub bt: u8, pub off: usize, pub embedded: bool, pub size: u32 }
pub fn blip_store(s: &[u8], doc: Option<Rec>) -> Vec<Bse> {   // 文書の画像の一覧を読む
    let mut out = Vec::new();
    let Some(dr) = doc else { return out };
    let Some(g) = kid(s, &dr, RT_DRAWING_GROUP) else { return out };
    let Some(dgg) = kid(s, &g, DGG) else { return out };
    let Some(bs) = kid(s, &dgg, BSTORE) else { return out };
    for f in kids(s, &bs) {
        if f.typ != FBSE || f.len() < 36 { out.push(Bse { bt: 0, off: usize::MAX, embedded: false, size: 0 }); continue; }
        let cb_name = s[f.start + 33] as usize;
        let size = u32le(s, f.start + 20);
        let fo = u32le(s, f.start + 28) as usize;
        let emb = f.start + 36 + cb_name;
        if emb + 8 <= f.end { out.push(Bse { bt: s[f.start], off: emb, embedded: true, size }); }
        else { out.push(Bse { bt: s[f.start], off: fo, embedded: false, size }); }
    }
    out
}
/// 図の種類: 1 PNG・2 JPEG・3 BMP (DIB に頭を付けた)・4 TIFF・5 EMF・6 WMF・7 PICT・0 読めない
/// 【追加 0.10754】最後に読んだ EMF・WMF・PICT の大きさ (EMU、メタファイルの頭の ptSize)
pub static mut LAST_EXT: (u32, u32) = (0, 0);
pub fn blip_bytes(d: &[u8], off: usize, cap: usize) -> (u8, Vec<u8>) {   // 画像の種類と中身のバイトを取り出す
    unsafe { LAST_EXT = (0, 0); }
    let Some(r) = rec_at(d, off) else { return (0, vec![]) };
    let uid2 = |base: u16| if r.inst == base + 1 { 32 } else { 16 };
    let (kind, meta, base) = match r.typ {
        0xF01A => (5, true, 0x3D4), 0xF01B => (6, true, 0x216), 0xF01C => (7, true, 0x542),
        0xF01D => (2, false, 0x46A), 0xF02A => (2, false, 0x6E2), 0xF01E => (1, false, 0x6E0), 0xF01F => (3, false, 0x7A8),
        0xF029 => (4, false, 0x6E4),
        _ => return (0, vec![]),
    };
    let p = r.start + uid2(base);
    if meta {
        if p + 34 > r.end { return (0, vec![]); }
        let raw = u32le(d, p) as usize;
        unsafe { LAST_EXT = (u32le(d, p + 20), u32le(d, p + 24)); }
        let comp = d[p + 32];
        let body = &d[p + 34..r.end];
        let mut out = if comp == 0 {
            match inflate(body, raw.clamp(1, cap), cap) { Some(v) => v, None => return (0, vec![]) }
        } else { body.to_vec() };
        if kind == 7 { let mut v = vec![0u8; 512]; v.append(&mut out); out = v; }   // PICT はファイルの頭 512 バイトを付ける
        (kind, out)
    } else {
        if p + 1 > r.end { return (0, vec![]); }
        let body = &d[p + 1..r.end];
        if kind == 3 { (3, dib_to_bmp(body)) } else { (kind, body.to_vec()) }
    }
}
/// DIB に BMP の頭 14 バイトを付ける (色の表の大きさから絵の位置を出す)
fn dib_to_bmp(dib: &[u8]) -> Vec<u8> {
    if dib.len() >= 2 && &dib[..2] == b"BM" { return dib.to_vec(); }
    let hs = if dib.len() >= 4 { u32le(dib, 0) as usize } else { 40 };
    let bits = if dib.len() >= 16 { u16le(dib, 14) } else { 24 };
    let used = if dib.len() >= 36 { u32le(dib, 32) as usize } else { 0 };
    let comp = if dib.len() >= 20 { u32le(dib, 16) } else { 0 };
    let colors = if used > 0 { used.min(256) } else if bits <= 8 { 1usize << bits } else { 0 };
    let masks = if hs == 40 && comp == 3 { 12 } else { 0 };
    let off = 14 + hs.min(dib.len()) + masks + colors * if hs == 12 { 3 } else { 4 };
    let mut v = Vec::with_capacity(dib.len() + 14);
    v.extend_from_slice(b"BM");
    v.extend_from_slice(&((dib.len() + 14) as u32).to_le_bytes());
    v.extend_from_slice(&[0, 0, 0, 0]);
    v.extend_from_slice(&(off as u32).to_le_bytes());
    v.extend_from_slice(dib);
    v
}
/// zlib の形の Deflate を展開する (cap を超えたら打ち切って、そこまでを返す)
fn inflate(src: &[u8], hint: usize, cap: usize) -> Option<Vec<u8>> {
    use std::mem::MaybeUninit;
    use zlib_rs::{Inflate, InflateFlush, Status};
    let mut z = Inflate::new(true, 15);
    let mut out: Vec<u8> = Vec::with_capacity(hint.min(cap));
    let mut used = 0usize;
    loop {
        let room = cap - out.len();
        if room == 0 { return Some(out); }
        let want = (out.capacity() - out.len()).max(1 << 16).min(room);
        out.reserve(want);
        let spare: &mut [MaybeUninit<u8>] = &mut out.spare_capacity_mut()[..want];
        let (i0, o0) = (z.total_in(), z.total_out());
        let r = z.decompress_uninit(&src[used..], spare, InflateFlush::NoFlush);
        let wrote = (z.total_out() - o0) as usize;
        // SAFETY: zlib-rs が書いたのは先頭の wrote バイト
        unsafe { out.set_len(out.len() + wrote); }
        used += (z.total_in() - i0) as usize;
        match r {
            Ok(Status::StreamEnd) => return Some(out),
            Err(_) => return if out.is_empty() { None } else { Some(out) },
            Ok(_) => {
                if wrote == want { continue; }
                if used >= src.len() || (wrote == 0 && z.total_in() == i0) { return if out.is_empty() { None } else { Some(out) }; }
            }
        }
    }
}
