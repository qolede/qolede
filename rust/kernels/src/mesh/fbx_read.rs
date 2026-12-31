// 【追加 0.10980】FBX の読み (src/mesh/fbx.ts の sniffFbx・parseBinary・parseAscii・numArr・readProps・行列・材質・テクスチャー・readFbx の物と
// つながりの回り。0.10979 までの TypeScript は tests/unit/ref/mesh-10980/fbx.ts)。形の多角形を材質ごとに分ける芯は前から fbx.rs (fbx_geom)。
// 形 (GeomBuilder) を作るのは JS。三角関数は JS の Math (acis.rs の sin・cos) を呼ぶので、行列は前と 1 ビットも同じ。
//
//   fbx_sniff(頭, 頭の長さ, ファイルの長さ) → 1 = FBX らしい (頭は 4096 バイトまで渡せば足りる)
//   fbx_open(位置, 長さ) → RESULT の JSON。位置のバイトは fbx_close まで部品の中に置いたままにする (alloc8 した所)。
//     {e: [種類 ("m" = MeshError・"r" = RangeError), 符号, 文], parsed: 0/1 (節の木を読み終えた後か)} か {w: [知らせ…], models: モデルの数}
//   fbx_model(番号) → モデル 1 つの手順の JSON (下)。OUT_F64 に行列 (要素があるとき)。形の組は fbx.rs の fbx_acc_* で読み、読んだら fbx_free
//     ["e", 名前, 分類, 形の名前 か null, 道筋] = 要素を作る (行列は OUT_F64)
//     ["w", 知らせ, 鍵 か null]
//     ["t", 番号, 名前 か null, 画像があるか, [wrapU, wrapV] か null] = 貼る画像 (中身は fbx_tex(番号) で RESULT に)
//     ["b", 鍵, 0] = 既定の入れ物、["b", 鍵, 1, 名前, [r, g, b] (文字), 不透明度 (文字) か null, 画像の名前 か null, 画像の番号 か null, 種類] = 材質の入れ物
//     ["m", 鍵, 組の番号, 法線を使うか, uv を使うか] = 組を入れ物に足す
//   fbx_end() → {w: [知らせ…], info: […]} (情報の値は readFbx の info と同じ順)。fbx_close() で放す
use crate::cad::common::acis::{cos, sin};
use crate::base::jsutil::{ja_int, js_num_str, js_to_fixed, FxMap};
use crate::base::xml;
use std::f64::consts::PI;

const NODES_MAX: u32 = 100_000_000;   // MESH_FBX_NODES
const DEPTH_MAX: u32 = 256;           // MESH_FBX_DEPTH
const ARRAY_BYTES: f64 = 1024.0 * 1048576.0;   // MESH_FBX_ARRAY_BYTES
const MAGIC: &[u8] = b"Kaydara FBX Binary  ";
const RANGE_MSG: &str = "Offset is outside the bounds of the DataView";
const DEFAULT_GREY: [f64; 3] = [0.72, 0.72, 0.72];

/// 節の値 (JS の number・bigint・string・boolean・配列の参照・数の並び・Uint8Array)
#[derive(Clone)]
enum PV { Num(f64), Big(String), Str(Vec<u16>), Bool(bool), Arr { ty: u8, big_end: bool, count: u32, enc: u32, off: usize, len: usize }, List(Vec<f64>), Raw(usize, usize) }
struct Node { name: Vec<u16>, props: Vec<PV>, kids: Vec<u32> }   // 節 1 つ (名前・値・子の節の番号)
enum Er { Mesh(&'static str, Vec<u16>), Range }
fn er(code: &'static str, m: &str) -> Er { Er::Mesh(code, xml::u(m)) }   // メッシュ読み取りのエラー (符号 code と文 m) を作る
pub(crate) type Mat4 = [f64; 16];   // 4×4 の行列
type Props = FxMap<Vec<u16>, (u32, u32)>;   // 名前 → (節, 値の始まり)

// ------------------------------------------------------------------ 行列 (src/mesh/common.ts と同じ式・同じ順)
fn ident() -> Mat4 { let mut m = [0.0; 16]; m[0] = 1.0; m[5] = 1.0; m[10] = 1.0; m[15] = 1.0; m }   // 単位行列
fn mul(a: &Mat4, b: &Mat4) -> Mat4 {   // 4x4 行列の積 a×b
    let mut r = [0.0; 16];
    for c in 0..4 { for rr in 0..4 { let mut s = 0.0; for k in 0..4 { s += a[k * 4 + rr] * b[c * 4 + k]; } r[c * 4 + rr] = s; } }
    r
}
fn translation(x: f64, y: f64, z: f64) -> Mat4 { let mut m = ident(); m[12] = x; m[13] = y; m[14] = z; m }   // 平行移動の行列
fn scaling(x: f64, y: f64, z: f64) -> Mat4 { let mut m = ident(); m[0] = x; m[5] = y; m[10] = z; m }   // 拡大縮小の行列
fn rot_x(d: f64) -> Mat4 { let r = d * PI / 180.0; let (c, s) = (cos(r), sin(r)); let mut m = ident(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; m }   // X 軸まわりの回転の行列 (度)
fn rot_y(d: f64) -> Mat4 { let r = d * PI / 180.0; let (c, s) = (cos(r), sin(r)); let mut m = ident(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; m }   // Y 軸まわりの回転の行列 (度)
fn rot_z(d: f64) -> Mat4 { let r = d * PI / 180.0; let (c, s) = (cos(r), sin(r)); let mut m = ident(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; m }   // Z 軸まわりの回転の行列 (度)
pub(crate) fn invert(m: &Mat4) -> Mat4 {   // 4×4 行列の逆行列 (余因子展開)。行列式が 0 か有限でなければ単位行列を返す
    let mut inv = [0.0; 16];
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    let mut det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    if det == 0.0 || !det.is_finite() { return ident(); }
    det = 1.0 / det;
    for v in inv.iter_mut() { *v *= det; }
    inv
}
fn euler(r: [f64; 3], order: f64) -> Mat4 {   // オイラー角 r (度) を行列にする (order は FBX の回転順の番号、1〜5 以外は XYZ の既定)
    let (x, y, z) = (rot_x(r[0]), rot_y(r[1]), rot_z(r[2]));
    if order == 1.0 { mul(&y, &mul(&z, &x)) }
    else if order == 2.0 { mul(&x, &mul(&z, &y)) }
    else if order == 3.0 { mul(&z, &mul(&x, &y)) }
    else if order == 4.0 { mul(&y, &mul(&x, &z)) }
    else if order == 5.0 { mul(&x, &mul(&y, &z)) }
    else { mul(&z, &mul(&y, &x)) }
}

// ------------------------------------------------------------------ 文字の道具
fn sl(a: &Option<Vec<f64>>) -> &[f64] { a.as_deref().unwrap_or(&[]) }   // 数の並び (無ければ空)
fn lat(b: &[u8]) -> Vec<u16> { b.iter().map(|&c| c as u16).collect() }   // バイト列を Latin-1 として UTF-16 にする
fn eqs(a: &[u16], b: &str) -> bool { xml::eq(a, b) }   // UTF-16 の列 a が文字列 b と等しいか
fn utf8(b: &[u8]) -> Vec<u16> { crate::base::textdec::decode16(encoding_rs::UTF_8, b, false).unwrap_or_default() }   // バイト列を UTF-8 として UTF-16 にする (失敗したら空)
fn js_ws(c: u16) -> bool { xml::js_ws(c) }   // JS の空白文字か
/// 大文字小文字を問わない ASCII の部分一致 (正規表現の /…/i。探す語は小文字)
fn has_ci(s: &[u16], w: &str) -> bool {
    let w = w.as_bytes();
    if w.len() > s.len() { return false; }
    (0..=s.len() - w.len()).any(|i| w.iter().enumerate().all(|(j, &c)| { let x = s[i + j]; (if (65..=90).contains(&x) { x + 32 } else { x }) == c as u16 }))
}
/// JS の toLowerCase
fn lower(s: &[u16]) -> Vec<u16> {
    match String::from_utf16(s) {
        Ok(t) => t.to_lowercase().encode_utf16().collect(),
        Err(_) => {
            let mut out = Vec::with_capacity(s.len());
            for r in char::decode_utf16(s.iter().copied()) {
                match r { Ok(c) => { for l in c.to_lowercase() { let mut b = [0u16; 2]; out.extend_from_slice(l.encode_utf16(&mut b)); } } Err(e) => out.push(e.unpaired_surrogate()) }
            }
            out
        }
    }
}
/// String(数)
fn nstr(v: f64) -> Vec<u16> { xml::u(&js_num_str(v)) }
/// -0 を見分ける数の文字 (JSON で渡す)
fn ns(v: f64) -> String { if v == 0.0 && v.is_sign_negative() { "-0".into() } else { js_num_str(v) } }

impl PV {
    /// JS の Number(値)
    fn num(&self) -> f64 {
        match self {
            PV::Num(x) => *x,
            PV::Big(s) => s.parse::<f64>().unwrap_or(f64::NAN),
            PV::Str(s) => xml::js_number(s),
            PV::Bool(b) => *b as u32 as f64,
            PV::Arr { .. } => f64::NAN,
            PV::List(v) => match v.len() { 0 => 0.0, 1 => if v[0] == 0.0 { 0.0 } else { v[0] }, _ => f64::NAN },
            PV::Raw(_, n) => match n { 0 => 0.0, 1 => f64::NAN, _ => f64::NAN },   // 1 バイトの時は下の num_b で
        }
    }
    /// JS の String(値)
    fn string(&self, data: &[u8]) -> Vec<u16> {
        match self {
            PV::Num(x) => nstr(*x),
            PV::Big(s) => xml::u(s),
            PV::Str(s) => s.clone(),
            PV::Bool(b) => xml::u(if *b { "true" } else { "false" }),
            PV::Arr { .. } => xml::u("[object Object]"),
            PV::List(v) => { let t: Vec<String> = v.iter().map(|&x| js_num_str(x)).collect(); xml::u(&t.join(",")) }
            PV::Raw(o, n) => { let t: Vec<String> = data[*o..*o + *n].iter().map(|c| c.to_string()).collect(); xml::u(&t.join(",")) }
        }
    }
}
/// Number(値) (Uint8Array の 1 バイトはそのバイト)
fn num_of(v: &PV, data: &[u8]) -> f64 { if let PV::Raw(o, 1) = v { data[*o] as f64 } else { v.num() } }
/// idOf (bigint は toString、ほかは String。無ければ "undefined")
fn id_of(v: Option<&PV>, data: &[u8]) -> Vec<u16> { match v { Some(p) => p.string(data), None => xml::u("undefined") } }
/// String(値 ?? '')
fn str_or_empty(v: Option<&PV>, data: &[u8]) -> Vec<u16> { match v { Some(p) => p.string(data), None => Vec::new() } }

// ------------------------------------------------------------------ 見分け
fn ws_l1(c: u8) -> bool { matches!(c, 9..=13 | 32 | 160) }   // Latin-1 の 1 バイトが JS の空白か
/// 位置 i から「語 \s* : \s* 」の後の位置
fn after_colon(h: &[u8], mut i: usize) -> Option<usize> {
    while i < h.len() && ws_l1(h[i]) { i += 1; }
    if i >= h.len() || h[i] != b':' { return None; }
    i += 1;
    while i < h.len() && ws_l1(h[i]) { i += 1; }
    Some(i)
}
fn sniff(head: &[u8], total: usize) -> bool {   // FBX かを見分ける。バイナリは先頭 20 バイトの印 (全体が 27 バイト以上)、ASCII は先頭の "; FBX 数字" の注釈
    if total >= 27 && head.len() >= 20 && &head[..20] == MAGIC { return true; }
    let h = &head[..head.len().min(4096)];
    // /^\s*;\s*FBX\s+\d/
    let mut i = 0;
    while i < h.len() && ws_l1(h[i]) { i += 1; }
    if i < h.len() && h[i] == b';' {
        i += 1;
        while i < h.len() && ws_l1(h[i]) { i += 1; }
        if h[i..].starts_with(b"FBX") {
            let mut j = i + 3; let s = j;
            while j < h.len() && ws_l1(h[j]) { j += 1; }
            if j > s && j < h.len() && h[j].is_ascii_digit() { return true; }
        }
    }
    let find = |w: &[u8], tail: &dyn Fn(&[u8], usize) -> bool| -> bool {
        (0..h.len()).any(|k| h[k..].starts_with(w) && after_colon(h, k + w.len()).is_some_and(|e| tail(h, e)))
    };
    find(b"FBXHeaderExtension", &|h: &[u8], e: usize| e < h.len() && h[e] == b'{') && find(b"FBXVersion", &|h: &[u8], e: usize| e < h.len() && h[e].is_ascii_digit())
}
/// # Safety
/// head は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fbx_sniff(head: *const u8, len: usize, total: usize) -> u32 { unsafe { sniff(crate::bytes(head, len), total) as u32 }}

// ------------------------------------------------------------------ 2 進の読み
/// N バイトの数の並びを、リトルエンディアンの順にする (be なら逆順)
fn le<const N: usize>(q: &[u8], be: bool) -> [u8; N] { let mut a: [u8; N] = q.try_into().unwrap(); if be { a.reverse(); } a }
struct Bin<'a> { b: &'a [u8], be: bool, big: bool, hdr: usize, nodes: &'a mut Vec<Node>, guard: u32, warns: Vec<Vec<u16>> }   // バイナリの FBX の読み手 (32 ビットと 64 ビットの見出しの違いを hdr に持つ)
impl Bin<'_> {
    fn need(&self, p: usize, n: usize) -> Result<(), Er> { if p.checked_add(n).is_none_or(|e| e > self.b.len()) { Err(Er::Range) } else { Ok(()) } }   // 位置 p から n バイト読めるか確かめる (足りなければ範囲外のエラー)
    fn u32(&self, p: usize) -> Result<u32, Er> { self.need(p, 4)?; Ok(u32::from_le_bytes(le(&self.b[p..p + 4], self.be))) }   // 位置 p の 32 ビット整数
    fn rd(&self, o: usize) -> f64 {   // 節の記録の長さ・個数などの値を読む (big なら 64 ビット、そうでなければ 32 ビット)
        if self.big { u64::from_le_bytes(le(&self.b[o..o + 8], self.be)) as f64 } else { u32::from_le_bytes(le(&self.b[o..o + 4], self.be)) as f64 }
    }
    fn node(&mut self, o: usize, lim: usize, depth: u32) -> Result<(Option<u32>, usize), Er> {   // バイナリ FBX の節 (end・数・長さ・名前・性質・子) を位置 o から読み、(節の番号, 次の位置) を返す。範囲を越える・深さが DEPTH_MAX を超えるなら例外、終端の印なら None
        if depth > DEPTH_MAX { return Err(er("corrupt", "節の入れ子が深すぎます")); }
        let (b, hdr) = (self.b, self.hdr);
        if o + hdr > lim { return Err(er("corrupt", "節の見出しがファイルの終わりを越えています")); }
        let (end, np, pl) = (self.rd(o), self.rd(o + if self.big { 8 } else { 4 }), self.rd(o + if self.big { 16 } else { 8 }));
        let nl = b[o + hdr - 1] as usize;
        if end == 0.0 { return Ok((None, o + hdr)); }
        if end > lim as f64 || end < (o + hdr) as f64 { return Err(er("corrupt", &format!("位置 {o} の節が親の範囲を越えています"))); }
        let end = end as usize;
        let name = lat(&b[(o + hdr).min(b.len())..(o + hdr + nl).min(b.len())]);
        let mut p = o + hdr + nl;
        let pend = p as f64 + pl;
        let mut props: Vec<PV> = Vec::new();
        let mut i = 0.0;
        let len = b.len();
        while i < np && (p as f64) < pend {
            let t = if p < len { b[p] } else { 0 };
            p = p.saturating_add(1);
            match t {
                b'Y' => { self.need(p, 2)?; props.push(PV::Num(i16::from_le_bytes(le(&b[p..p + 2], self.be)) as f64)); p += 2; }
                b'C' => { props.push(PV::Bool(p >= len || b[p] != 0)); p += 1; }
                b'I' => { self.need(p, 4)?; props.push(PV::Num(i32::from_le_bytes(le(&b[p..p + 4], self.be)) as f64)); p += 4; }
                b'F' => { self.need(p, 4)?; props.push(PV::Num(f32::from_le_bytes(le(&b[p..p + 4], self.be)) as f64)); p += 4; }
                b'D' => { self.need(p, 8)?; props.push(PV::Num(f64::from_le_bytes(le(&b[p..p + 8], self.be)))); p += 8; }
                b'L' => {
                    self.need(p, 8)?;
                    let v = i64::from_le_bytes(le(&b[p..p + 8], self.be));
                    props.push(if (-9007199254740991..=9007199254740991).contains(&v) { PV::Num(v as f64) } else { PV::Big(v.to_string()) });
                    p += 8;
                }
                b'f' | b'd' | b'l' | b'i' | b'b' => {
                    let (count, enc, cl) = (self.u32(p)?, self.u32(p + 4)?, self.u32(p + 8)?);
                    p += 12;
                    if (p as f64) + cl as f64 > pend {
                        let mut m = name.clone(); m.extend(xml::u(" の配列が節の範囲を越えています"));
                        return Err(Er::Mesh("corrupt", m));
                    }
                    let (s, e) = (p.min(len), p.saturating_add(cl as usize).min(len));
                    props.push(PV::Arr { ty: t, big_end: self.be, count, enc, off: s, len: e - s });
                    p = p.saturating_add(cl as usize);
                }
                b'S' | b'R' => {
                    let n = self.u32(p)? as usize;
                    p += 4;
                    let (s, e) = (p.min(len), p.saturating_add(n).min(len));   // 【修正 0.11931】壊れた長さで 32 ビットの足し算があふれて部品が止まった
                    props.push(if t == b'S' { PV::Str(utf8(&b[s..e])) } else { PV::Raw(s, e - s) });
                    p = p.saturating_add(n);
                }
                _ => {
                    let mut m = xml::u("節 "); m.extend_from_slice(&name); m.extend(xml::u(" に知らない値の型「")); m.push(t as u16); m.extend(xml::u("」があります"));
                    self.warns.push(m);
                    break;
                }
            }
            i += 1.0;
        }
        self.guard += 1;
        if self.guard > NODES_MAX { return Err(er("corrupt", "節の木が大きすぎます")); }
        let mut kids = Vec::new();
        if pend < end as f64 {
            let mut q = pend as usize;
            while q < end {
                let (n, e) = self.node(q, end, depth + 1)?;
                match n { None => break, Some(k) => { kids.push(k); q = e; } }
            }
        }
        self.nodes.push(Node { name, props, kids });
        Ok((Some((self.nodes.len() - 1) as u32), end))
    }
}

// ------------------------------------------------------------------ 文字の読み
const FAST: [&str; 19] = ["Vertices", "PolygonVertexIndex", "Normals", "NormalsIndex", "Materials", "UV", "UVIndex", "Edges", "Smoothing", "KeyTime", "KeyValueFloat",
    "Colors", "ColorIndex", "Indexes", "Weights", "Transform", "TransformLink", "Matrix", "a"];
fn parse_ascii(t: &[u16], nodes: &mut Vec<Node>) {   // ASCII の FBX を字句にして節の木 nodes にする (; の注釈は読み飛ばす)
    let n = t.len();
    let mut i = 0usize;
    let mut stack: Vec<usize> = vec![0];
    let mut cur: Option<usize> = None;
    let skip_ws = |i: &mut usize| loop {
        while *i < n && matches!(t[*i], 32 | 9 | 10 | 13) { *i += 1; }
        if *i < n && t[*i] == 59 { *i = match t[*i..].iter().position(|&c| c == 10) { Some(e) => *i + e + 1, None => n }; continue; }
        break;
    };
    while i < n {
        skip_ws(&mut i);
        if i >= n { break; }
        let c = t[i];
        if c == 125 { i += 1; if stack.len() > 1 { stack.pop(); } cur = None; continue; }
        if c == 123 { i += 1; if let Some(k) = cur { stack.push(k); } cur = None; continue; }
        if c == 44 { i += 1; continue; }
        if c == 34 {
            let e = t[i + 1..].iter().position(|&x| x == 34).map(|k| i + 1 + k);
            let s = t[i + 1..e.unwrap_or(n)].to_vec();
            i = e.map_or(n, |e| e + 1);
            if let Some(k) = cur { nodes[k].props.push(PV::Str(s)); }
            continue;
        }
        let s0 = i;
        while i < n && !matches!(t[i], 44 | 123 | 125 | 58 | 32 | 9 | 10 | 13 | 34 | 59) { i += 1; }
        let tok = &t[s0..i];
        if tok.is_empty() { i += 1; continue; }
        while i < n && matches!(t[i], 32 | 9) { i += 1; }
        if i < n && t[i] == 58 {
            i += 1;
            nodes.push(Node { name: tok.to_vec(), props: Vec::new(), kids: Vec::new() });
            let nd = nodes.len() - 1;
            let top = *stack.last().unwrap();
            nodes[top].kids.push(nd as u32);
            cur = Some(nd);
            if FAST.iter().any(|w| eqs(tok, w)) {
                let mut arr: Vec<f64> = Vec::new();
                loop {
                    skip_ws(&mut i);
                    if i >= n { break; }
                    let ch = t[i];
                    if ch == 44 { i += 1; continue; }
                    if (48..=57).contains(&ch) || ch == 45 || ch == 43 || ch == 46 {
                        let s = i;
                        while i < n && ((48..=57).contains(&t[i]) || matches!(t[i], 45 | 43 | 46 | 101 | 69)) { i += 1; }
                        arr.push(xml::js_number(&t[s..i]));
                        continue;
                    }
                    break;
                }
                if !arr.is_empty() || eqs(tok, "a") { nodes[nd].props.push(PV::List(arr)); }
            }
            continue;
        }
        let Some(k) = cur else { continue };
        if tok[0] == 42 { nodes[k].props.push(PV::Str(tok.to_vec())); continue; }
        let num = xml::js_number(tok);
        if !num.is_nan() {
            let neg = tok[0] == 45;
            let digits = &tok[neg as usize..];
            if digits.len() >= 16 && digits.iter().all(|&c| (48..=57).contains(&c)) {
                let z = digits.iter().position(|&c| c != 48).unwrap_or(digits.len());
                let d: String = digits[z..].iter().map(|&c| c as u8 as char).collect();
                nodes[k].props.push(PV::Big(if d.is_empty() { "0".into() } else if neg { format!("-{d}") } else { d }));
            } else { nodes[k].props.push(PV::Num(num)); }
        } else { nodes[k].props.push(PV::Str(tok.to_vec())); }
    }
}
/// /FBX\s+(\d)\.(\d)/ の 2 つの数字をつないだもの
fn ascii_version(t: &[u16]) -> Option<f64> {
    let h = &t[..t.len().min(200)];
    for k in 0..h.len() {
        if !(h[k..].len() >= 3 && h[k] == 70 && h[k + 1] == 66 && h[k + 2] == 88) { continue; }
        let mut j = k + 3; let s = j;
        while j < h.len() && js_ws(h[j]) { j += 1; }
        if j == s { continue; }
        if j + 2 < h.len() && (48..=57).contains(&h[j]) && h[j + 1] == 46 && (48..=57).contains(&h[j + 2]) {
            return Some(((h[j] - 48) * 10 + (h[j + 2] - 48)) as f64);
        }
    }
    None
}

// ------------------------------------------------------------------ base64 (atob と同じ決まり)
pub(crate) fn atob(s: &[u16]) -> Option<Vec<u8>> {   // base64 をバイトに (空白は除く。正しくなければ None)
    let mut s: Vec<u16> = s.iter().copied().filter(|&c| !matches!(c, 9 | 10 | 12 | 13 | 32)).collect();
    if s.len().is_multiple_of(4) {
        if s.ends_with(&[61, 61]) { s.truncate(s.len() - 2); } else if s.ends_with(&[61]) { s.truncate(s.len() - 1); }
    }
    if s.len() % 4 == 1 { return None; }
    let val = |c: u16| -> Option<u32> {
        Some(match c { 65..=90 => c - 65, 97..=122 => c - 71, 48..=57 => c + 4, 43 => 62, 47 => 63, _ => return None } as u32)
    };
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut buf, mut bits) = (0u32, 0u32);
    for &c in &s {
        buf = (buf << 6) | val(c)?;
        bits += 6;
        if bits == 24 { out.push((buf >> 16) as u8); out.push((buf >> 8) as u8); out.push(buf as u8); buf = 0; bits = 0; }
    }
    if bits == 12 { out.push((buf >> 4) as u8); } else if bits == 18 { out.push((buf >> 10) as u8); out.push((buf >> 2) as u8); }
    Some(out)
}

// ------------------------------------------------------------------ 場面
struct Obj { id: Vec<u16>, cls: Vec<u16>, name: Vec<u16>, sub: Vec<u16>, node: u32 }   // Objects の物 1 つ (番号・種類・名前・細かい種類・節の番号)
struct Tex { bytes: Option<Vec<u8>>, xf: [f64; 4] }   // 貼る画像 1 つ (中身と、拡大・移動)
#[derive(Default)]
struct Count { mesh_models: f64, hidden: f64, non_mesh: f64, polys: f64, ngons: f64, shapes: f64, lines: f64, nurbs: f64 }   // 知らせに出す数 (隠れた物・面・多角形・線など)
#[derive(Clone, Copy)]
struct Placed { m: Mat4, plain: Mat4, pass: [f64; 3], given: [f64; 3] }   // 節の置き方: ワールド行列・親から来た分だけで自分の尺度を含めない行列・子に渡す尺度・自分が受けた尺度の出どころ
struct St {   // 開いている FBX の作業の状態
    data: (*const u8, usize), nodes: Vec<Node>, binary: bool, legacy: bool, blender: bool, version: f64, unit: f64, up_axis: f64, up_sign: f64,
    objs: Vec<Obj>, obj_ix: FxMap<Vec<u16>, usize>,
    parents: FxMap<Vec<u16>, Vec<Vec<u16>>>, children: FxMap<Vec<u16>, Vec<(Vec<u16>, Option<Vec<u16>>)>>,
    templates: FxMap<Vec<u16>, Props>, root_m: Mat4, models: Vec<usize>,
    world_cache: FxMap<Vec<u16>, Placed>, model_props: FxMap<Vec<u16>, Props>,
    bucket_cache: FxMap<Vec<u16>, (Vec<u16>, Option<usize>)>, tex_cache: FxMap<Vec<u16>, Option<usize>>, texs: Vec<Tex>,
    by_name: Option<FxMap<Vec<u16>, Vec<u8>>>, c: Count,
}
static mut S: Option<St> = None;
#[allow(static_mut_refs)]
fn st() -> &'static mut St { unsafe { S.as_mut().expect("fbx_open が先") } }   // 開いている FBX の作業状態を返す (fbx_open の後だけ)

/// 手順の JSON を書く道具
struct Ops(String);
impl Ops {
    fn sep(&mut self) { if !self.0.ends_with('[') { self.0.push(','); } }   // JSON の配列の途中なら , を足す
    fn s(&mut self, t: &[u16]) { xml::json_str(&mut self.0, t); }   // UTF-16 の文字列を JSON の引用符つきで足す
    fn a(&mut self, t: &str) { xml::json_str(&mut self.0, &xml::u(t)); }   // ASCII の文字列を JSON の引用符つきで足す
    fn warn(&mut self, m: &[u16], key: Option<&str>) {   // 知らせ ["w", 文, キー] を足す
        self.sep(); self.0.push_str("[\"w\",");
        self.s(m); self.0.push(',');
        match key { Some(k) => self.a(k), None => self.0.push_str("null") }
        self.0.push(']');
    }
}

impl St {
    fn data(&self) -> &'static [u8] { unsafe { crate::bytes(self.data.0, self.data.1) } }   // 元のバイト列を返す
    fn kid(&self, nd: Option<u32>, name: &str) -> Option<u32> { nd.and_then(|n| self.nodes[n as usize].kids.iter().copied().find(|&k| eqs(&self.nodes[k as usize].name, name))) }   // 節 nd の子から名前 name の最初のものを探す
    fn str_(&self, nd: Option<u32>, name: &str) -> Option<Vec<u16>> {   // 節 nd の子 name の最初の値を文字列で取り出す
        match self.kid(nd, name).and_then(|k| self.nodes[k as usize].props.first()) { Some(PV::Str(s)) => Some(s.clone()), _ => None }
    }
    fn props(&self, nd: Option<u32>, base: Option<&Props>) -> Props {   // 節 nd の Properties70・Properties60 の項目を名前 → 位置の表にする (base の表を土台に上書き)
        let mut m: Props = base.cloned().unwrap_or_default();
        if nd.is_none() { return m; }
        for (sec, item, skip) in [("Properties70", "P", 4usize), ("Properties60", "Property", 3)] {
            if let Some(p) = self.kid(nd, sec) {
                for &k in &self.nodes[p as usize].kids {
                    let q = &self.nodes[k as usize];
                    if eqs(&q.name, item) && let Some(PV::Str(key)) = q.props.first() { m.insert(key.clone(), (k, skip.min(q.props.len()) as u32)); }
                }
            }
        }
        m
    }
    fn get<'a>(&'a self, m: &Props, k: &str) -> Option<&'a [PV]> { m.get(&xml::u(k)).map(|&(n, s)| &self.nodes[n as usize].props[s as usize..]) }   // 性質の表 m からキー k の値の並びを取り出す
    fn has(&self, m: &Props, k: &str) -> bool { m.contains_key(&xml::u(k)) }   // 性質の表 m にキー k があるか
    fn vec3(&self, m: &Props, k: &str, d: [f64; 3]) -> [f64; 3] {   // 性質 k の 3 つの数を取り出す (無ければ既定値 d)
        let Some(v) = self.get(m, k) else { return d };
        if v.len() < 3 { return d; }
        let a = [num_of(&v[0], self.data()), num_of(&v[1], self.data()), num_of(&v[2], self.data())];
        if a.iter().all(|x| x.is_finite()) { a } else { d }
    }
    fn num(&self, m: &Props, k: &str, d: f64) -> f64 {   // 性質 k の数を取り出す (無ければ既定値 d)
        let x = self.get(m, k).and_then(|v| v.first()).map_or(f64::NAN, |p| num_of(p, self.data()));
        if x.is_finite() { x } else { d }
    }
    fn obj(&self, id: &[u16]) -> Option<&Obj> { self.obj_ix.get(id).map(|&i| &self.objs[i]) }   // 番号 id の物を探す
    fn local(&self, p: &Props) -> Mat4 {   // 節の局所の行列
        self.local_with(p, [1.0; 3], self.vec3(p, "Lcl Scaling", [1.0; 3]))
    }
    fn local_with(&self, p: &Props, tmul: [f64; 3], s: [f64; 3]) -> Mat4 {   // 移動に tmul を掛け、尺度を s にした局所の行列   // 節の局所の変換 (移動・回転・拡縮・オフセット・ピボット・前後の回転・回転の順) を 4×4 にする
        let z = [0.0; 3];
        let (t, r) = (self.vec3(p, "Lcl Translation", z), self.vec3(p, "Lcl Rotation", z));
        let t = [t[0] * tmul[0], t[1] * tmul[1], t[2] * tmul[2]];
        let (roff, rp) = (self.vec3(p, "RotationOffset", z), self.vec3(p, "RotationPivot", z));
        let (soff, sp) = (self.vec3(p, "ScalingOffset", z), self.vec3(p, "ScalingPivot", z));
        let (pre, post) = (self.vec3(p, "PreRotation", z), self.vec3(p, "PostRotation", z));
        let order = self.num(p, "RotationOrder", 0.0);
        let mut m = translation(t[0], t[1], t[2]);
        m = mul(&m, &translation(roff[0], roff[1], roff[2]));
        m = mul(&m, &translation(rp[0], rp[1], rp[2]));
        if pre.iter().any(|&v| v != 0.0) { m = mul(&m, &euler(pre, 0.0)); }
        m = mul(&m, &euler(r, order));
        if post.iter().any(|&v| v != 0.0) { m = mul(&m, &invert(&euler(post, 0.0))); }
        m = mul(&m, &translation(-rp[0], -rp[1], -rp[2]));
        m = mul(&m, &translation(soff[0], soff[1], soff[2]));
        m = mul(&m, &translation(sp[0], sp[1], sp[2]));
        m = mul(&m, &scaling(s[0], s[1], s[2]));
        mul(&m, &translation(-sp[0], -sp[1], -sp[2]))
    }
    fn geometric(&self, p: &Props) -> Option<Mat4> {   // 形だけにかかる移動・回転・拡大 (Geometric*) の行列 (無ければ None)
        let (t, r, s) = (self.vec3(p, "GeometricTranslation", [0.0; 3]), self.vec3(p, "GeometricRotation", [0.0; 3]), self.vec3(p, "GeometricScaling", [1.0; 3]));
        if !t.iter().any(|&v| v != 0.0) && !r.iter().any(|&v| v != 0.0) && s.iter().all(|&v| v == 1.0) { return None; }
        Some(mul(&translation(t[0], t[1], t[2]), &mul(&euler(r, 0.0), &scaling(s[0], s[1], s[2]))))
    }
    fn props_of(&mut self, id: &[u16]) -> Props {   // Model id の性質の表を返す (作った表は覚える)
        if let Some(p) = self.model_props.get(id) { return p.clone(); }
        let nd = self.obj(id).unwrap().node;
        let p = self.props(Some(nd), self.templates.get(&xml::u("Model")));
        self.model_props.insert(id.to_vec(), p.clone());
        p
    }
    fn parent_model(&self, id: &[u16]) -> Option<Vec<u16>> {   // id の親のうち Model であるものの番号
        self.parents.get(id)?.iter().find(|p| self.obj(p).is_some_and(|o| eqs(&o.cls, "Model"))).cloned()
    }
    fn world(&mut self, id: &[u16], guard: u32) -> Mat4 { self.placed(id, guard).m }   // Model id のワールド行列
    /**
     * Model id の置き方を求める (guard は循環を防ぐ深さ)。InheritType 1 (無し) はふつうの行列の掛け算。0 は移動と尺度に親の
     * 「受け継ぐ尺度」を軸ごとに掛け、親の尺度を含めない行列に続ける。2 はすぐ上の親の尺度を受け継がない
     */
    fn placed(&mut self, id: &[u16], guard: u32) -> Placed {   // モデル id の、親から順に掛けた配置 (結果は控える)
        if let Some(m) = self.world_cache.get(id) { return *m; }
        let par = if guard < 200 { self.parent_model(id) } else { None };
        let base = match par { Some(p) if !p.is_empty() => self.placed(&p, guard + 1), _ => Placed { m: self.root_m, plain: self.root_m, pass: [1.0; 3], given: [1.0; 3] } };
        let p = self.props_of(id);
        let kind = self.num(&p, "InheritType", 1.0);
        let own = self.vec3(&p, "Lcl Scaling", [1.0; 3]);
        let out = if kind == 0.0 || kind == 2.0 {
            let by = if kind == 0.0 { base.pass } else { base.given };
            let s = [own[0] * by[0], own[1] * by[1], own[2] * by[2]];
            Placed { m: mul(&base.plain, &self.local_with(&p, base.pass, s)), plain: mul(&base.plain, &self.local_with(&p, base.pass, [1.0; 3])),
                pass: s, given: if kind == 0.0 { base.pass } else { base.given } }
        } else {
            Placed { m: mul(&base.m, &self.local(&p)), plain: mul(&base.m, &self.local_with(&p, [1.0; 3], [1.0; 3])), pass: own, given: base.pass }
        };
        self.world_cache.insert(id.to_vec(), out);
        out
    }
    fn path_of(&self, id: &[u16]) -> Vec<Vec<u16>> {   // オブジェクト id から親の名前をたどって、根から順の名前の並び (パス) にする (200 段まで)
        let mut out: Vec<Vec<u16>> = Vec::new();
        let mut cur = Some(id.to_vec());
        let mut g = 0;
        while let Some(c) = cur {
            if c.is_empty() || g >= 200 { break; }
            g += 1;
            let nm = self.obj(&c).map(|o| o.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| xml::u("?"));
            out.insert(0, nm);
            cur = self.parent_model(&c);
        }
        out
    }
    /// 版 6000 より前: 一番上に並ぶ Model の節
    fn old_models(&self) -> Vec<u32> { self.nodes[0].kids.iter().copied().filter(|&k| eqs(&self.nodes[k as usize].name, "Model")).collect() }
    /// 版 6000 より前の節の名前。文字の形は Model::X、2 進の 5800 は X\0\1Model で、どれも X にする
    fn old_name(&self, nd: u32) -> Vec<u16> {
        match self.nodes[nd as usize].props.first() { Some(PV::Str(s)) => old_name_of(s), _ => Vec::new() }
    }
    /// 名前 name の節を作り、番号を返す
    fn push_node(&mut self, name: &str, props: Vec<PV>, kids: Vec<u32>) -> u32 {
        self.nodes.push(Node { name: xml::u(name), props, kids });
        (self.nodes.len() - 1) as u32
    }
    /// nd の子のうち Channel: "名前" の節
    fn channel(&self, nd: Option<u32>, name: &str) -> Option<u32> {
        nd.and_then(|n| self.nodes[n as usize].kids.iter().copied().find(|&k| { let c = &self.nodes[k as usize]; eqs(&c.name, "Channel") && matches!(c.props.first(), Some(PV::Str(s)) if eqs(s, name)) }))
    }
    /**
     * 版 3000〜5999 の場面を作る。Objects・Connections は無く、一番上の Model の中に形・材料 (Material)・子の名前 (Children)・
     * 止まった姿勢 (Channel: "Transform") がある。6 系と同じ読み手で描けるように、LayerElement と Properties60 の節を足す
     */
    fn old_scene(&mut self) -> Result<(), Er> {   // 旧い形式の FBX の、現在のテイクを使う場面を作る
        let root = Some(0u32);
        let takes = self.kid(root, "Takes");
        let cur = self.str_(takes, "Current");
        let take = takes.and_then(|t| {
            let all: Vec<u32> = self.nodes[t as usize].kids.iter().copied().filter(|&k| eqs(&self.nodes[k as usize].name, "Take")).collect();
            all.iter().copied().find(|&k| matches!((self.nodes[k as usize].props.first(), &cur), (Some(PV::Str(a)), Some(b)) if a == b)).or_else(|| all.first().copied())
        });
        let mut take_models: FxMap<Vec<u16>, u32> = FxMap::default();
        if let Some(t) = take {
            for &k in &self.nodes[t as usize].kids {
                if eqs(&self.nodes[k as usize].name, "Model") { take_models.entry(self.old_name(k)).or_insert(k); }
            }
        }
        let models = self.old_models();
        let mut by_name: FxMap<Vec<u16>, Vec<u16>> = FxMap::default();
        let mut ids: Vec<Vec<u16>> = Vec::with_capacity(models.len());
        for (i, &nd) in models.iter().enumerate() {
            let name = self.old_name(nd);
            let mut id = name.clone();
            if id.is_empty() || by_name.contains_key(&name) { id.push(1); id.extend(xml::u(&i.to_string())); }   // 同じ名前の物は番号で分ける
            by_name.entry(name.clone()).or_insert_with(|| id.clone());
            ids.push(id);
        }
        for (i, &nd) in models.iter().enumerate() {
            let (name, id) = (self.old_name(nd), ids[i].clone());
            let sub = match self.nodes[nd as usize].props.get(1) { Some(PV::Str(s)) => s.clone(), _ => self.str_(Some(nd), "Type").unwrap_or_default() };
            let mut added = Vec::new();
            // 置き方 (Model の中、無ければ Takes の同じ名前の Model の中)
            let tf = self.channel(Some(nd), "Transform").or_else(|| self.channel(take_models.get(&name).copied(), "Transform"));
            let mut rows = Vec::new();
            for (ch, key, d) in [("T", "Lcl Translation", 0.0), ("R", "Lcl Rotation", 0.0), ("S", "Lcl Scaling", 1.0)] {
                let c = self.channel(tf, ch);
                let mut p = vec![PV::Str(xml::u(key)), PV::Str(Vec::new()), PV::Str(Vec::new())];
                for axis in ["X", "Y", "Z"] {
                    let v = self.kid(self.channel(c, axis), "Default").and_then(|k| self.nodes[k as usize].props.first()).map_or(f64::NAN, |v| v.num());
                    p.push(PV::Num(if v.is_finite() { v } else { d }));
                }
                rows.push(self.push_node("Property", p, Vec::new()));
            }
            added.push(self.push_node("Properties60", Vec::new(), rows));
            // 形
            let drawn = !["Light", "Camera", "LimbNode", "Null"].iter().any(|w| eqs(&sub, w));
            let vn = self.kid(Some(nd), "Vertices");
            let pn = self.kid(Some(nd), "PolygonVertexIndex");
            if let (Some(vn), Some(pn), true) = (vn, pn, drawn) {
                if let Some(nn) = self.kid(Some(nd), "Normals") {
                    let count = |a: Option<Vec<f64>>| a.map_or(0, |a| a.len());
                    let (n, verts, corners) = (count(self.num_arr(Some(nn))?) / 3, count(self.num_arr(Some(vn))?) / 3, count(self.num_arr(Some(pn))?));
                    // 個数が頂点の数なら頂点ごと、角の数なら角ごと (両方同じなら版 5000 は頂点ごと)
                    let by = if n == verts && (n != corners || self.version == 5000.0) { Some("ByVertice") } else if n == corners { Some("ByPolygonVertex") } else { None };
                    if let Some(by) = by {
                        let m = self.push_node("MappingInformationType", vec![PV::Str(xml::u(by))], Vec::new());
                        added.push(self.push_node("LayerElementNormal", Vec::new(), vec![m, nn]));
                    }
                }
                if let Some(mn) = self.kid(Some(nd), "Materials") {
                    let by = self.str_(Some(nd), "MaterialAssignation").unwrap_or_else(|| xml::u("AllSame"));
                    let m = self.push_node("MappingInformationType", vec![PV::Str(by)], Vec::new());
                    added.push(self.push_node("LayerElementMaterial", Vec::new(), vec![m, mn]));
                }
            } else if let Some(vn) = vn {
                self.nodes[vn as usize].name = Vec::new();   // 面の形でない物の頂点は描かない
            }
            // 材料 (Model の中の子。並びの順が番号)
            let mats: Vec<u32> = self.nodes[nd as usize].kids.iter().copied().filter(|&k| eqs(&self.nodes[k as usize].name, "Material")).collect();
            for (j, &mn) in mats.iter().enumerate() {
                let mut mid = id.clone(); mid.push(2); mid.extend(xml::u(&j.to_string()));
                let mut rows = Vec::new();
                for (from, to, len) in [("Diffuse", "DiffuseColor", 3usize), ("Alpha", "Opacity", 1)] {   // 不透明度は Alpha (推測)
                    let Some(k) = self.kid(Some(mn), from) else { continue };
                    let v = self.nodes[k as usize].props.clone();
                    if v.len() < len { continue; }
                    let mut p = vec![PV::Str(xml::u(to)), PV::Str(Vec::new()), PV::Str(Vec::new())];
                    p.extend(v.into_iter().take(len));
                    rows.push(self.push_node("Property", p, Vec::new()));
                }
                let p60 = self.push_node("Properties60", Vec::new(), rows);
                self.nodes[mn as usize].kids.insert(0, p60);
                let mname = self.old_name(mn);
                self.obj_ix.insert(mid.clone(), self.objs.len());
                self.objs.push(Obj { id: mid.clone(), cls: xml::u("Material"), name: mname, sub: Vec::new(), node: mn });
                self.children.entry(id.clone()).or_default().push((mid, None));
            }
            // 子の名前
            let kids: Vec<u32> = self.nodes[nd as usize].kids.iter().copied().filter(|&k| eqs(&self.nodes[k as usize].name, "Children")).collect();
            for k in kids {
                let names: Vec<Vec<u16>> = self.nodes[k as usize].props.iter().filter_map(|p| if let PV::Str(s) = p { Some(old_name_of(s)) } else { None }).collect();
                for c in names {
                    let Some(cid) = by_name.get(&c).cloned() else { continue };
                    if cid != id { self.parents.entry(cid).or_default().push(id.clone()); }
                }
            }
            self.nodes[nd as usize].kids.splice(0..0, added);
            self.obj_ix.insert(id.clone(), self.objs.len());
            self.objs.push(Obj { id, cls: xml::u("Model"), name, sub, node: nd });
        }
        Ok(())
    }
    /// numArr
    fn num_arr(&self, nd: Option<u32>) -> Result<Option<Vec<f64>>, Er> {
        let Some(nd) = nd else { return Ok(None) };
        let props = &self.nodes[nd as usize].props;
        let mut v = props.iter().find(|p| matches!(p, PV::Arr { .. } | PV::List(_)));
        if v.is_none() { v = self.kid(Some(nd), "a").and_then(|a| self.nodes[a as usize].props.iter().find(|p| matches!(p, PV::List(_)))); }
        let Some(v) = v else {
            let nums: Vec<f64> = props.iter().filter_map(|p| if let PV::Num(x) = p { Some(*x) } else { None }).collect();
            return Ok(if nums.is_empty() { None } else { Some(nums) });
        };
        let (ty, be, count, enc, off, len) = match v { PV::List(a) => return Ok(Some(a.clone())), PV::Arr { ty, big_end, count, enc, off, len } => (*ty, *big_end, *count, *enc, *off, *len), _ => unreachable!() };
        let size = match ty { b'f' | b'i' => 4usize, b'd' | b'l' => 8, _ => 1 };
        if count as f64 * size as f64 > ARRAY_BYTES { return Err(er("corrupt", &format!("配列が大きすぎます ({} 個)", ja_int(count as u64)))); }
        let src = &self.data()[off..off + len];
        let owned;
        let raw: &[u8] = if enc == 1 {
            owned = crate::codec::inflate::zlib_stream(src, count as usize * size).ok_or_else(|| er("corrupt", "圧縮した配列を展開できませんでした (壊れています)"))?;
            &owned
        } else if enc != 0 { return Err(er("corrupt", &format!("配列の符号の種類 {enc} を知りません"))); } else { src };
        let cnt = (count as usize).min(raw.len() / size);
        let mut out = Vec::with_capacity(cnt);
        for k in 0..cnt {
            let q = &raw[k * size..k * size + size];
            out.push(match ty {
                b'i' => i32::from_le_bytes(le(q, be)) as f64,
                b'b' => q[0] as f64,
                b'd' => f64::from_le_bytes(le(q, be)),
                b'f' => f32::from_le_bytes(le(q, be)) as f64,
                _ => i64::from_le_bytes(le(q, be)) as f64,
            });
        }
        Ok(Some(out))
    }
    /// Video の Content (埋め込みの画像)。2 進は生のバイト、文字の FBX は base64 (分けたものは 1 つずつ解いてつなぐ)
    fn video_content(&self, vn: u32) -> Option<Vec<u8>> {
        let empty = Vec::new();
        let cps = self.kid(Some(vn), "Content").map_or(&empty, |c| &self.nodes[c as usize].props);
        let ct = cps.first();
        let strs: Option<Vec<&Vec<u16>>> = if cps.len() > 1 && cps.iter().all(|x| matches!(x, PV::Str(_))) {
            Some(cps.iter().map(|x| if let PV::Str(s) = x { s } else { unreachable!() }).collect())
        } else if let Some(PV::Str(s)) = ct { if s.len() > 12 { Some(vec![s]) } else { None } } else { None };
        if let Some(PV::Raw(o, n)) = ct { return if *n > 8 { Some(self.data()[*o..*o + *n].to_vec()) } else { None }; }
        let strs = strs?;
        let mut all = Vec::new();
        for s in strs {
            let clean: Vec<u16> = s.iter().copied().filter(|&c| !(js_ws(c) || c == 34 || c == 44)).collect();
            all.extend(atob(&clean)?);
        }
        if all.len() > 8 { Some(all) } else { None }
    }
    fn file_name(&self, nd: u32) -> Option<Vec<u16>> {   // 画像の節 nd のファイル名 (RelativeFilename → Filename → FileName の順)
        self.str_(Some(nd), "RelativeFilename").or_else(|| self.str_(Some(nd), "Filename")).or_else(|| self.str_(Some(nd), "FileName"))
    }
    fn embedded_by_name(&mut self) -> &FxMap<Vec<u16>, Vec<u8>> {   // 埋め込まれた Video の中身をファイル名 (基本名) → バイト列の表にして返す (初回だけ作る)
        if self.by_name.is_none() {
            let mut m: FxMap<Vec<u16>, Vec<u8>> = FxMap::default();
            for v in &self.objs {
                if !eqs(&v.cls, "Video") { continue; }
                let f = self.file_name(v.node);
                let Some(f) = f.filter(|f| !f.is_empty()) else { continue };
                if let Some(b) = self.video_content(v.node) { m.entry(base_name(&f)).or_insert(b); }
            }
            self.by_name = Some(m);
        }
        self.by_name.as_ref().unwrap()
    }
    fn texture_of(&mut self, ti: usize, ops: &mut Ops) -> Option<usize> {   // テクスチャー ti の画像を、つながった Video の埋め込みか外のファイル名から決めて番号にする (同じ id は覚えておく)
        let (tid, tnode) = (self.objs[ti].id.clone(), self.objs[ti].node);
        if let Some(c) = self.tex_cache.get(&tid) { return *c; }
        let mut bytes: Option<Vec<u8>> = None;
        let mut vname: Option<Vec<u16>> = None;
        for (cid, _) in self.children.get(&tid).cloned().unwrap_or_default() {
            let Some(v) = self.obj(&cid) else { continue };
            if !eqs(&v.cls, "Video") { continue; }
            let vn = v.node;
            vname = self.file_name(vn);
            bytes = self.video_content(vn);
            if bytes.is_some() || vname.as_ref().is_some_and(|s| !s.is_empty()) { break; }
        }
        if bytes.is_none() && let Some(vn) = vname.as_ref().filter(|s| !s.is_empty()) { let k = base_name(vn); bytes = self.embedded_by_name().get(&k).cloned(); }
        let name = self.str_(Some(tnode), "RelativeFilename").or_else(|| self.str_(Some(tnode), "FileName")).or(vname);
        let p = self.props(Some(tnode), self.templates.get(&xml::u("Texture")));
        let (wu, wv) = (self.num(&p, "WrapModeU", 0.0), self.num(&p, "WrapModeV", 0.0));
        let named = name.as_ref().is_some_and(|s| !s.is_empty());
        if bytes.is_none() && !named { self.tex_cache.insert(tid, None); return None; }
        let (mut sc, mut tr) = (self.vec3(&p, "Scaling", [1.0; 3]), self.vec3(&p, "Translation", [0.0; 3]));
        let own = self.props(Some(tnode), None);
        let pair = |nm: &str| -> Option<[f64; 2]> {
            let v = self.kid(Some(tnode), nm).map(|k| &self.nodes[k as usize].props)?;
            match (v.first(), v.get(1)) { (Some(PV::Num(a)), Some(PV::Num(b))) if a.is_finite() && b.is_finite() => Some([*a, *b]), _ => None }
        };
        let ms = if self.has(&own, "Scaling") { None } else { pair("ModelUVScaling") };
        let mt = if self.has(&own, "Translation") { None } else { pair("ModelUVTranslation") };
        if let Some(m) = ms { sc = [m[0], m[1], 1.0]; }
        if let Some(m) = mt { tr = [m[0], m[1], 0.0]; }
        let idx = self.texs.len();
        ops.sep();
        ops.0.push_str(&format!("[\"t\",{idx},"));
        match name.as_ref().filter(|s| !s.is_empty()) { Some(s) => ops.s(s), None => ops.0.push_str("null") }
        ops.0.push_str(if bytes.is_some() { ",1," } else { ",0," });
        if wu != 0.0 || wv != 0.0 { ops.0.push_str(&format!("[{},{}]", if wu != 0.0 { 33071 } else { 10497 }, if wv != 0.0 { 33071 } else { 10497 })); } else { ops.0.push_str("null"); }
        ops.0.push(']');
        self.texs.push(Tex { bytes, xf: [sc[0], tr[0], sc[1], tr[1]] });
        self.tex_cache.insert(tid, Some(idx));
        Some(idx)
    }
    /// bucketFor: 入れ物の鍵と貼る画像
    fn bucket_for(&mut self, mid: Option<&[u16]>, tint: Option<[u8; 3]>, ops: &mut Ops) -> (Vec<u16>, Option<usize>) {
        let mut key = mid.map_or_default(|m| m.to_vec());
        // 頂点の色のある面は、色ごとに別の組にする (材質の色と掛け合わせる。掛け合わせは推測)
        let suffix = tint.map(|c| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]));
        if let Some(s) = &suffix { key.push(0); key.extend(xml::u(s)); }
        let mul_tint = |k: usize, v: f64| tint.map_or(v, |c| v * c[k] as f64 / 255.0);
        if let Some(c) = self.bucket_cache.get(&key) { return c.clone(); }
        let oi = mid.filter(|m| !m.is_empty()).and_then(|m| self.obj_ix.get(m).copied());
        let r = match oi {
            Some(oi) => {
                let (oid, onode) = (self.objs[oi].id.clone(), self.objs[oi].node);
                let p = self.props(Some(onode), self.templates.get(&xml::u("Material")));
                let mut col = self.vec3(&p, "DiffuseColor", self.vec3(&p, "Diffuse", [0.8, 0.8, 0.8]));
                if !self.has(&p, "DiffuseColor") && !self.has(&p, "Diffuse") { col = DEFAULT_GREY; }
                let mut opacity = self.num(&p, "Opacity", 1.0);
                let tf = self.num(&p, "TransparencyFactor", 0.0);
                if !self.has(&p, "Opacity") && tf > 0.0 && tf < 1.0 { opacity = 1.0 - tf; }
                let (mut tname, mut tex) = (None, None);
                for (cid, prop) in self.children.get(&oid).cloned().unwrap_or_default() {
                    let Some(&ti) = self.obj_ix.get(&cid) else { continue };
                    if eqs(&self.objs[ti].cls, "Texture") && prop.as_ref().is_none_or(|p| has_ci(p, "diffuse") || has_ci(p, "base") || has_ci(p, "tex_color_map")) {
                        let tn = self.objs[ti].node;
                        tname = Some(self.str_(Some(tn), "RelativeFilename").or_else(|| self.str_(Some(tn), "FileName")).unwrap_or_else(|| self.objs[ti].name.clone()));
                        tex = self.texture_of(ti, ops);
                        break;
                    }
                }
                let mut gk = xml::u("m"); gk.extend_from_slice(mid.unwrap());
                if let Some(s) = &suffix { gk.extend(xml::u(s)); }
                let name = if self.objs[oi].name.is_empty() { xml::u("material") } else { self.objs[oi].name.clone() };
                let mut schema = xml::u("FBX "); schema.extend(self.str_(Some(onode), "ShadingModel").unwrap_or_else(|| xml::u("material")));
                ops.sep(); ops.0.push_str("[\"b\","); ops.s(&gk); ops.0.push_str(",1,"); ops.s(&name); ops.0.push_str(",[");
                for (i, c) in col.iter().enumerate() {
                    if i > 0 { ops.0.push(','); }
                    let v = if c.is_nan() { f64::NAN } else { mul_tint(i, 1f64.min(0f64.max(*c))) };
                    ops.a(&ns(if v == 0.0 { 0.0 } else { v }));
                }
                ops.0.push_str("],");
                if opacity < 1.0 { ops.a(&ns(0.05f64.max(opacity))); } else { ops.0.push_str("null"); }
                ops.0.push(',');
                match &tname { Some(t) => ops.s(t), None => ops.0.push_str("null") }
                ops.0.push(',');
                match tex { Some(t) => ops.0.push_str(&t.to_string()), None => ops.0.push_str("null") }
                ops.0.push(','); ops.s(&schema); ops.0.push(']');
                (gk, tex)
            }
            None => match &suffix {
                None => { ops.sep(); ops.0.push_str("[\"b\",\"\",0]"); (Vec::new(), None) }
                Some(s) => {   // 材質の無い形の色は、頂点の色そのまま
                    let gk = xml::u(s);
                    ops.sep(); ops.0.push_str("[\"b\","); ops.s(&gk); ops.0.push_str(",1,"); ops.s(&xml::u("vertex color")); ops.0.push_str(",[");
                    for i in 0..3 { if i > 0 { ops.0.push(','); } ops.a(&ns(mul_tint(i, 1.0))); }
                    ops.0.push_str("],null,null,null,"); ops.s(&xml::u("FBX vertex color")); ops.0.push(']');
                    (gk, None)
                }
            }
        };
        self.bucket_cache.insert(key, r.clone());
        r
    }
    /// 形 id につながる子のうち、種類 cls・細かい種類 sub の物 (番号と節)。つながりの順
    fn linked(&self, id: &[u16], cls: &str, sub: &str) -> Vec<(Vec<u16>, u32)> {
        self.children.get(id).map_or(Vec::new(), |ch| ch.iter().filter_map(|(c, _)| self.obj(c).filter(|o| eqs(&o.cls, cls) && eqs(&o.sub, sub)).map(|o| (c.clone(), o.node))).collect())
    }
    /// 形の変化 (ブレンドシェイプ) の重みが残っていれば、頂点 v にずれを足す。形 ← BlendShape ← BlendShapeChannel ← Shape。
    /// 頂点 = 元の頂点 + DeformPercent/100 × ずれ。1 つのチャンネルに形が複数 (中間の形) の時は、FullWeights/100 を各形の目標の重みにして、間を直線でつなぐ
    fn blend_shapes(&self, gid: &[u16], v: &mut [f64]) -> Result<(), Er> {
        for (bs, _) in self.linked(gid, "Deformer", "BlendShape") {
            for (ch, cn) in self.linked(&bs, "Deformer", "BlendShapeChannel") {
                let p = self.props(Some(cn), None);
                let node_value = self.kid(Some(cn), "DeformPercent").and_then(|k| self.nodes[k as usize].props.first()).map_or(0.0, |x| num_of(x, self.data()));
                let w = self.num(&p, "DeformPercent", node_value) / 100.0;
                if w == 0.0 || !w.is_finite() { continue; }
                let shapes = self.linked(&ch, "Geometry", "Shape");
                let Some(last) = shapes.last().map(|x| x.1) else { continue };
                // (目標の重み, 形の節)。重み 0 は「ずれ無し」
                let mut keys: Vec<(f64, Option<u32>)> = vec![(0.0, None)];
                if shapes.len() > 1 {
                    let full = self.num_arr(self.kid(Some(cn), "FullWeights"))?.unwrap_or_default();
                    for (i, (_, n)) in shapes.iter().enumerate() {
                        if let Some(t) = full.get(i).map(|t| t / 100.0) && t.is_finite() && keys.iter().all(|k| k.0 != t) { keys.push((t, Some(*n))); }
                    }
                }
                let mix: Vec<(Option<u32>, f64)> = if keys.len() < 2 { vec![(Some(last), w)] } else {
                    keys.sort_by(|a, b| a.0.total_cmp(&b.0));
                    // w を挟む 2 つ (端より外は、端の区間を延ばす)
                    let hi = keys.iter().position(|k| k.0 >= w).unwrap_or(keys.len() - 1).max(1);
                    let (a, b) = (keys[hi - 1], keys[hi]);
                    let t = (w - a.0) / (b.0 - a.0);
                    vec![(a.1, 1.0 - t), (b.1, t)]
                };
                // Blender の書き出しは、形が 1 個の時の FullWeights が頂点ごとの重み (%)
                let per_vertex = if shapes.len() == 1 && self.blender { self.num_arr(self.kid(Some(cn), "FullWeights"))? } else { None };
                for (node, f) in mix {
                    let Some(node) = node.filter(|_| f != 0.0) else { continue };
                    let ix = self.num_arr(self.kid(Some(node), "Indexes"))?;
                    let d = self.num_arr(self.kid(Some(node), "Vertices"))?;
                    let (Some(ix), Some(d)) = (ix, d) else { continue };
                    let per_vertex = per_vertex.as_ref().filter(|w| w.len() == ix.len());
                    for (k, (&i, d)) in ix.iter().zip(d.chunks_exact(3)).enumerate() {
                        let f = f * per_vertex.map_or(1.0, |w| if w[k].is_finite() { w[k] / 100.0 } else { 0.0 });
                        if i < 0.0 || i.fract() != 0.0 || i >= (v.len() / 3) as f64 { continue; }
                        for (x, &dx) in v[i as usize * 3..][..3].iter_mut().zip(d) { if dx.is_finite() { *x += f * dx; } }
                    }
                }
            }
        }
        Ok(())
    }
    fn add_geometry(&mut self, g: u32, gid: Option<&[u16]>, mats: &[Vec<u16>], ops: &mut Ops) -> Result<(f64, f64), Er> {   // 形 g の頂点・多角形の並び・法線・UV・材質の割り当てを読んで描く物に足し、(三角形の数, 点の数) を返す
        let v = self.num_arr(self.kid(Some(g), "Vertices"))?;
        let pvi = self.num_arr(self.kid(Some(g), "PolygonVertexIndex"))?;
        let (Some(mut v), Some(pvi)) = (v, pvi) else { return Ok((0.0, 0.0)) };
        if let Some(id) = gid { self.blend_shapes(id, &mut v)?; }
        let ref_ix = |r: &Option<Vec<u16>>| r.as_ref().is_some_and(|r| eqs(r, "IndexToDirect") || eqs(r, "Index"));
        let ln = self.kid(Some(g), "LayerElementNormal");
        let (mut nr, mut ni, mut n_map) = (None, None, Vec::new());
        if ln.is_some() {
            nr = self.num_arr(self.kid(ln, "Normals"))?;
            n_map = self.str_(ln, "MappingInformationType").unwrap_or_default();
            if ref_ix(&self.str_(ln, "ReferenceInformationType")) { ni = self.num_arr(self.kid(ln, "NormalsIndex"))?; }
        }
        let lu = self.kid(Some(g), "LayerElementUV");
        let (mut uv, mut ui, mut u_map) = (None, None, Vec::new());
        if lu.is_some() {
            uv = self.num_arr(self.kid(lu, "UV"))?;
            u_map = self.str_(lu, "MappingInformationType").unwrap_or_default();
            if ref_ix(&self.str_(lu, "ReferenceInformationType")) { ui = self.num_arr(self.kid(lu, "UVIndex"))?; }
        }
        let lm = self.kid(Some(g), "LayerElementMaterial");
        let (mut mi, mut m_map) = (None, xml::u("AllSame"));
        if lm.is_some() { mi = self.num_arr(self.kid(lm, "Materials"))?; m_map = self.str_(lm, "MappingInformationType").unwrap_or_else(|| xml::u("AllSame")); }
        let code = |m: &[u16], ctl: bool| -> u32 {
            if eqs(m, "ByVertice") || eqs(m, "ByVertex") || (ctl && eqs(m, "ByControlPoint")) { 1 } else if eqs(m, "ByPolygon") { 2 } else if eqs(m, "AllSame") { 3 } else { 0 }
        };
        let has = (nr.is_some() as u32) | (ni.is_some() as u32) << 1 | (uv.is_some() as u32) << 2 | (ui.is_some() as u32) << 3 | (mi.is_some() as u32) << 4 | (eqs(&m_map, "AllSame") as u32) << 5;
        // 頂点の色。ByPolygon でも、番号 (無ければ値) の個数が多角形の頂点の総数と同じなら、角ごとの色とみなす
        let lc = self.kid(Some(g), "LayerElementColor");
        let (mut cv, mut ci, mut c_map) = (None, None, Vec::new());
        if lc.is_some() {
            cv = self.num_arr(self.kid(lc, "Colors"))?;
            c_map = self.str_(lc, "MappingInformationType").unwrap_or_default();
            if ref_ix(&self.str_(lc, "ReferenceInformationType")) { ci = self.num_arr(self.kid(lc, "ColorIndex"))?; }
        }
        let mut c_code = code(&c_map, false);
        if c_code == 2 && ci.as_ref().map(|c| c.len()).or_else(|| cv.as_ref().map(|c| c.len() / 4)) == Some(pvi.len()) { c_code = 0; }
        let colors = crate::mesh::fbx::Colors { values: sl(&cv), index: ci.as_deref(), map: c_code };
        crate::mesh::fbx::run(&v, &pvi, sl(&nr), sl(&ni), code(&n_map, false), sl(&uv), sl(&ui), code(&u_map, true), sl(&mi), has, &colors);
        let (bad, normals_ok, ng) = (crate::mesh::fbx::state(2), crate::mesh::fbx::state(3) != 0.0, crate::mesh::fbx::state(4) as usize);
        let (poly, ngon) = (crate::mesh::fbx::state(0), crate::mesh::fbx::state(1));
        if bad != 0.0 { ops.warn(&xml::u(&format!("つぶれた・正しくない面 {} 個を描いていません", js_num_str(bad))), Some("fbx-badpoly")); }
        for gi in 0..ng {
            let m = crate::mesh::fbx::acc_mi(gi);
            let mid: Option<Vec<u16>> = if m >= 0.0 && m.fract() == 0.0 && (m as usize) < mats.len() { Some(mats[m as usize].clone()) } else if !mats.is_empty() { Some(mats[0].clone()) } else { None };
            let (gk, tex) = self.bucket_for(mid.as_deref(), crate::mesh::fbx::acc_tint(gi), ops);
            let tex = if mid.as_ref().is_some_and(|m| !m.is_empty()) { tex } else { None };
            let mut uvf = 0;
            if let Some(t) = tex {
                if uv.is_some() {
                    let xf = self.texs[t].xf;
                    let a = crate::mesh::fbx::acc_uv_mut(gi);
                    for i in (0..a.len()).step_by(2) {
                        let (u, w) = (a[i], a[i + 1]);
                        let (x, y) = (xf[0] * u + xf[1], xf[2] * w + xf[3]);
                        a[i] = if x.is_finite() { x } else { 0.0 };
                        a[i + 1] = if y.is_finite() { 1.0 - y } else { 0.0 };
                    }
                    uvf = 1;
                } else { ops.warn(&xml::u("テクスチャーの座標 (LayerElementUV) の無い形には、画像を貼れません"), Some("fbx-nouv")); }
            }
            ops.sep(); ops.0.push_str("[\"m\","); ops.s(&gk);
            ops.0.push_str(&format!(",{},{},{}]", gi, (normals_ok && nr.is_some()) as u32, uvf));
        }
        Ok((poly, ngon))
    }
    fn model(&mut self, i: usize) -> String {   // モデル i を描く物の並び (JSON) にする。つながった形と材質を集め、変換を掛けて出す
        let mut ops = Ops(String::from("["));
        let oi = self.models[i];
        let (mid, mnode) = (self.objs[oi].id.clone(), self.objs[oi].node);
        let ch = self.children.get(&mid).cloned().unwrap_or_default();
        let (mut geo, mut geo_name): (Option<u32>, Option<Vec<u16>>) = (None, None);
        let mut geo_id: Option<Vec<u16>> = None;
        for (cid, _) in &ch {
            let Some(o) = self.obj(cid) else { continue };
            if !eqs(&o.cls, "Geometry") { continue; }
            if eqs(&o.sub, "Mesh") || self.kid(Some(o.node), "Vertices").is_some() { geo = Some(o.node); geo_id = Some(cid.clone()); geo_name = Some(o.name.clone()); break; }
            let k = if eqs(&o.sub, "Shape") { 1 } else if eqs(&o.sub, "Line") { 2 } else if has_ci(&o.sub, "nurbs") { 3 } else { 0 };
            match k { 1 => self.c.shapes += 1.0, 2 => self.c.lines += 1.0, 3 => self.c.nurbs += 1.0, _ => {} }
        }
        if geo.is_none() && self.legacy && self.kid(Some(mnode), "Vertices").is_some() { geo = Some(mnode); }
        let Some(geo) = geo else {
            let s = &self.objs[oi].sub;
            if !s.is_empty() && !["Null", "Root", "LimbNode", "Mesh"].iter().any(|w| eqs(s, w)) { self.c.non_mesh += 1.0; }
            ops.0.push(']'); return ops.0;
        };
        let mp = self.props_of(&mid);
        if self.has(&mp, "Visibility") && self.num(&mp, "Visibility", 1.0) == 0.0 { self.c.hidden += 1.0; ops.0.push(']'); return ops.0; }
        let mats: Vec<Vec<u16>> = ch.iter().filter(|(c, _)| self.obj(c).is_some_and(|o| eqs(&o.cls, "Material"))).map(|(c, _)| c.clone()).collect();
        let w = self.world(&mid, 0);
        let m = match self.geometric(&mp) { Some(g) => mul(&w, &g), None => w };
        let path = self.path_of(&mid);
        let mo_name = self.objs[oi].name.clone();
        ops.sep(); ops.0.push_str("[\"e\",");
        ops.s(&if mo_name.is_empty() { xml::u("mesh") } else { mo_name.clone() });
        ops.0.push(',');
        if path.len() > 1 { ops.s(&path[0]); } else { ops.a("FBX"); }
        ops.0.push(',');
        match geo_name.filter(|g| !g.is_empty()) { Some(g) => ops.s(&g), None => ops.0.push_str("null") }
        ops.0.push(',');
        let joined: Vec<u16> = path.join(&xml::u(" / ")[..]);
        ops.s(&joined);
        ops.0.push(']');
        unsafe { crate::OUT_F64 = m.to_vec(); }
        self.c.mesh_models += 1.0;
        match self.add_geometry(geo, geo_id.as_deref(), &mats, &mut ops) {
            Ok((p, n)) => { self.c.polys += p; self.c.ngons += n; }
            Err(e) => {
                let msg = match e { Er::Mesh(_, m) => m, Er::Range => xml::u(RANGE_MSG) };
                let mut w = xml::u("形「"); w.extend_from_slice(&mo_name); w.extend(xml::u("」を描いていません (")); w.extend(msg); w.push(41);
                ops.warn(&w, None);
            }
        }
        ops.0.push(']');
        ops.0
    }
}

/// 版 6000 より前の名前から種類の印を除く
fn old_name_of(s: &[u16]) -> Vec<u16> {
    if let Some(k) = s.windows(2).position(|w| w == [0, 1]) { return s[..k].to_vec(); }
    for p in ["Model::", "Material::"] {
        let p = xml::u(p);
        if s.starts_with(&p) { return s[p.len()..].to_vec(); }
    }
    s.to_vec()
}

/// base の名前 (前の道筋を外して小文字に)。/^.*[\\/]/ の . は改行の類に合わない
fn base_name(f: &[u16]) -> Vec<u16> {
    let lt = f.iter().position(|&c| matches!(c, 10 | 13 | 0x2028 | 0x2029)).unwrap_or(f.len());
    let cut = f[..lt].iter().rposition(|&c| c == 47 || c == 92).map_or(0, |k| k + 1);
    lower(&f[cut..])
}

fn split_name(s: &[u16], binary: bool) -> Vec<u16> {   // 名前から種類の接頭辞を除く (2 進は \0\x01 の前、文字は :: の後ろを残す)
    if binary { return match s.windows(2).position(|w| w == [0, 1]) { Some(k) => s[..k].to_vec(), None => s.to_vec() }; }
    match s.windows(2).position(|w| w == [58, 58]) { Some(k) => s[k + 2..].to_vec(), None => s.to_vec() }
}

fn err_json(kind: &str, code: &str, msg: &[u16], parsed: bool) -> String {   // エラーを JSON の文字列にする
    let mut o = format!("{{\"e\":[\"{kind}\",\"{code}\",");
    xml::json_str(&mut o, msg);
    o.push_str(&format!("],\"parsed\":{}}}", parsed as u32));
    o
}

fn open(data: &'static [u8], ptr: *const u8) -> String {   // FBX を開く入口。バイナリか ASCII かを見分けて節の木にし、モデル・材質・テクスチャーの表を作って結果の JSON を返す
    if !sniff(data, data.len()) { return err_json("m", "not-format", &xml::u("FBX のファイルではありません"), false); }
    let binary = data.len() >= 20 && &data[..20] == MAGIC;
    let mut nodes: Vec<Node> = vec![Node { name: Vec::new(), props: Vec::new(), kids: Vec::new() }];
    let mut warns: Vec<Vec<u16>> = Vec::new();
    let version;
    if binary {
        let be = data[22] != 0;   // 0 でなければ、数は全部ビッグエンディアン
        version = u32::from_le_bytes(le(&data[23..27], be)) as f64;
        let big = version >= 7500.0;
        let hdr = if big { 25 } else { 13 };
        let mut top = Vec::new();
        {
            let mut b = Bin { b: data, be, big, hdr, nodes: &mut nodes, guard: 0, warns: Vec::new() };
            let mut o = 27usize;
            while o + hdr <= data.len() {
                match b.node(o, data.len(), 0) {
                    Err(e) => {
                        if !top.is_empty() {
                            let mut m = xml::u(&format!("一番上の {} 個の区分の後が壊れています (", top.len()));
                            m.extend(match e { Er::Mesh(_, s) => s, Er::Range => xml::u(RANGE_MSG) }); m.push(41);
                            b.warns.push(m);
                            break;
                        }
                        return match e { Er::Mesh(c, s) => err_json("m", c, &s, false), Er::Range => err_json("r", "", &xml::u(RANGE_MSG), false) };
                    }
                    Ok((None, _)) => break,
                    Ok((Some(k), e)) => { top.push(k); o = e; }
                }
            }
            warns = std::mem::take(&mut b.warns);
        }
        nodes[0].kids = top;
    } else {
        let text = utf8(data);
        parse_ascii(&text, &mut nodes);
        let mut s = St::empty(nodes);
        let hv = s.kid(s.kid(Some(0), "FBXHeaderExtension"), "FBXVersion").and_then(|k| s.nodes[k as usize].props.first());
        version = match hv { Some(PV::Num(x)) => *x, _ => ascii_version(&text).unwrap_or(0.0) * 100.0 };
        nodes = std::mem::take(&mut s.nodes);
    }
    let mut s = St::empty(nodes);
    s.data = (ptr, data.len());
    // 版 5000・5800 の 2 進は、頭の版が 3000 のままで、FBXHeaderExtension の FBXVersion が本当の版
    let mut version = version;
    if binary && version >= 3000.0 && version < 6000.0 {
        let hv = s.kid(s.kid(Some(0), "FBXHeaderExtension"), "FBXVersion").and_then(|k| s.nodes[k as usize].props.first());
        if let Some(PV::Num(x)) = hv && *x > version && *x < 6000.0 { version = *x; }
    }
    s.binary = binary;
    s.version = version;
    let root = Some(0u32);
    let hdr = s.kid(root, "FBXHeaderExtension");
    if let Some(PV::Num(e)) = s.kid(hdr, "EncryptionType").and_then(|k| s.nodes[k as usize].props.first())
        && *e != 0.0 { return err_json("m", "encrypted", &xml::u("FBX のファイルが暗号化されています"), true); }
    if version < 3000.0 && version != 0.0 { return err_json("m", "unsupported-version", &xml::u(&format!("FBX の版 {} は読めません", js_num_str(version))), true); }
    s.legacy = version < 7000.0;
    {
        let hdr = s.kid(Some(0), "FBXHeaderExtension");
        let creator = s.str_(hdr, "Creator").or_else(|| s.str_(Some(0), "Creator")).unwrap_or_default();
        s.blender = has_ci(&creator, "blender");
    }
    let old = version >= 3000.0 && version < 6000.0;   // Objects・Connections の無い作り (版 6000 より前)
    if old { warns.push(xml::u(&format!("FBX {} (2006 年より前の作り) は、形と色だけを描いています (質感と動きは描きません)", js_to_fixed(version / 1000.0, 1)))); }
    else if s.legacy { warns.push(xml::u(&format!("FBX {} (2011 年より前の作り) は、読めた所まで描いています", js_to_fixed(version / 1000.0, 1)))); }
    if version > 7700.0 { warns.push(xml::u(&format!("FBX の版 {} は確かめた版 (7300〜7700) より新しいものです", js_num_str(version)))); }
    // 全体の設定
    // 6 系は全体の設定が一番上でなく Objects の直下にある (公開の ufbx の読み方)
    let gn = s.kid(root, "GlobalSettings").or_else(|| if s.legacy { s.kid(s.kid(root, "Objects"), "GlobalSettings") } else { None });
    let gs = s.props(gn, None);
    // 版 5800 は、軸を直す物 Fbx_Root が無ければ Z が上 (推測)
    let z_up = old && version >= 5800.0 && !s.old_models().iter().any(|&k| eqs(&s.old_name(k), "Fbx_Root"));
    let (up_axis, up_sign) = (s.num(&gs, "UpAxis", if z_up { 2.0 } else { 1.0 }), s.num(&gs, "UpAxisSign", 1.0));
    let (coord_axis, coord_sign) = (s.num(&gs, "CoordAxis", 0.0), s.num(&gs, "CoordAxisSign", 1.0));
    let unit = s.num(&gs, "UnitScaleFactor", 1.0);
    let (mut ex, mut ez) = ([0.0f64; 3], [0.0f64; 3]);
    let ix = |a: f64| if a == 0.0 || a == 1.0 || a == 2.0 { Some(a as usize) } else { None };
    if let Some(k) = ix(coord_axis) { ex[k] = if coord_sign < 0.0 { -1.0 } else { 1.0 }; }
    if let Some(k) = ix(up_axis) { ez[k] = if up_sign < 0.0 { -1.0 } else { 1.0 }; }
    if coord_axis == up_axis { ex = [1.0, 0.0, 0.0]; ez = [0.0, 1.0, 0.0]; warns.push(xml::u("軸の向きの設定が正しくないので、Y を上とみなしました")); }
    let ey = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
    let mut axis = [0.0f64; 16];
    for c in 0..3 { axis[c * 4] = ex[c]; axis[c * 4 + 1] = ey[c]; axis[c * 4 + 2] = ez[c]; }
    axis[15] = 1.0;
    s.root_m = mul(&scaling(unit / 100.0, unit / 100.0, unit / 100.0), &axis);
    s.unit = unit; s.up_axis = up_axis; s.up_sign = up_sign;
    // 属性の雛形
    let defs = s.kid(root, "Definitions");
    if let Some(d) = defs {
        for &ot in &s.nodes[d as usize].kids.clone() {
            if !eqs(&s.nodes[ot as usize].name, "ObjectType") { continue; }
            let pt = s.kid(Some(ot), "PropertyTemplate");
            if let (Some(pt), Some(PV::Str(nm))) = (pt, s.nodes[ot as usize].props.first()) {
                let nm = nm.clone();
                let p = s.props(Some(pt), None);
                s.templates.insert(nm, p);
            }
        }
    }
    if old {
        if let Err(Er::Mesh(c, m)) = s.old_scene() { return err_json("m", c, &m, true); }
    } else {
        // 物
        let Some(on) = s.kid(root, "Objects") else { return err_json("m", "corrupt", &xml::u("FBX に Objects の区分がありません"), true) };
        let d = s.data();
        for &nd in &s.nodes[on as usize].kids.clone() {
            let n = &s.nodes[nd as usize];
            if eqs(&n.name, "GlobalSettings") { continue; }   // 全体の設定は物に数えない
            let (id, raw, sub) = if s.legacy {
                let raw = str_or_empty(n.props.first(), d);
                (raw.clone(), raw, str_or_empty(n.props.get(1), d))
            } else { (id_of(n.props.first(), d), str_or_empty(n.props.get(1), d), str_or_empty(n.props.get(2), d)) };
            let o = Obj { name: split_name(&raw, binary && !s.legacy), cls: n.name.clone(), sub, node: nd, id: id.clone() };
            match s.obj_ix.get(&id) { Some(&k) => s.objs[k] = o, None => { s.obj_ix.insert(id, s.objs.len()); s.objs.push(o); } }
        }
        // つながり
        if let Some(cn) = s.kid(root, "Connections") {
            for &c in &s.nodes[cn as usize].kids.clone() {
                let n = &s.nodes[c as usize];
                if !(eqs(&n.name, "C") || eqs(&n.name, "Connect")) { continue; }
                let ty = id_of(n.props.first(), d);
                let (child, parent) = (id_of(n.props.get(1), d), id_of(n.props.get(2), d));
                let prop = if eqs(&ty, "OP") { if let Some(PV::Str(p)) = n.props.get(3) { Some(p.clone()) } else { None } } else { None };
                s.children.entry(parent.clone()).or_default().push((child.clone(), prop));
                if eqs(&ty, "OO") { s.parents.entry(child).or_default().push(parent); }
            }
        }
    }
    s.models = (0..s.objs.len()).filter(|&i| eqs(&s.objs[i].cls, "Model")).collect();
    let mut o = String::from("{\"w\":[");
    for (i, w) in warns.iter().enumerate() { if i > 0 { o.push(','); } xml::json_str(&mut o, w); }
    o.push_str(&format!("],\"models\":{}}}", s.models.len()));
    unsafe { S = Some(s); }
    o
}

impl St {
    fn empty(nodes: Vec<Node>) -> St {   // 何も読まない空の作業状態を作る
        St { data: (std::ptr::null(), 0), nodes, binary: false, legacy: false, blender: false, version: 0.0, unit: 1.0, up_axis: 1.0, up_sign: 1.0,
             objs: Vec::new(), obj_ix: FxMap::default(), parents: FxMap::default(), children: FxMap::default(), templates: FxMap::default(),
             root_m: ident(), models: Vec::new(), world_cache: FxMap::default(), model_props: FxMap::default(), bucket_cache: FxMap::default(),
             tex_cache: FxMap::default(), texs: Vec::new(), by_name: None, c: Count::default() }
    }
}

/// # Safety
/// data は len バイトで、fbx_close まで動かさない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fbx_open(data: *const u8, len: usize) { unsafe {
    S = None;
    let b: &'static [u8] = crate::bytes(data, len);
    let o = open(b, data);
    crate::set_result(o.into_bytes());
}}
#[unsafe(no_mangle)]
pub extern "C" fn fbx_model(i: usize) { let o = st().model(i); crate::set_result(o.into_bytes()); }   // i 番目のモデルを描く物の並び (JSON) を結果に出す
#[unsafe(no_mangle)]
pub extern "C" fn fbx_tex(i: usize) { let t = &st().texs[i]; crate::set_result(t.bytes.clone().unwrap_or_default()); }   // i 番目の画像の中身を結果に出す (無ければ空)
#[unsafe(no_mangle)]
pub extern "C" fn fbx_end() {   // 読みの最後に、描かなかったもの (形の変化・線・NURBS・隠した形など) の件数を知らせの文にまとめる
    let s = st();
    let c = &s.c;
    let mut w: Vec<String> = Vec::new();
    if c.shapes != 0.0 { w.push(format!("形の変化 {} 個は見ず、元の形を描きました", js_num_str(c.shapes))); }
    if c.lines != 0.0 { w.push(format!("線の形 {} 個は描いていません", js_num_str(c.lines))); }
    if c.nurbs != 0.0 { w.push(format!("NURBS の形 {} 個は描いていません", js_num_str(c.nurbs))); }
    if c.hidden != 0.0 { w.push(format!("隠した形 (Visibility 0) {} 個は描いていません", js_num_str(c.hidden))); }
    if (!s.objs.is_empty() || (3000.0..6000.0).contains(&s.version)) && c.mesh_models == 0.0 { w.push("この FBX には形 (メッシュ) がありません".into()); }
    if s.objs.iter().any(|o| eqs(&o.cls, "Deformer")) { w.push("骨組みで動く形は元の姿勢で描き、動きは見ません".into()); }
    let mut o = String::from("{\"w\":[");
    for (i, x) in w.iter().enumerate() { if i > 0 { o.push(','); } xml::json_str(&mut o, &xml::u(x)); }
    o.push_str("],\"info\":[");
    let root = Some(0u32);
    let hdr = s.kid(root, "FBXHeaderExtension");
    let creator = s.str_(hdr, "Creator").or_else(|| s.str_(root, "Creator")).unwrap_or_default();
    let p = s.props(s.kid(hdr, "SceneInfo"), None);
    let app = match s.get(&p, "LastSaved|ApplicationName").or_else(|| s.get(&p, "Original|ApplicationName")) { Some(v) => match v.first() { Some(PV::Str(t)) => t.clone(), _ => Vec::new() }, None => Vec::new() };
    let unit = s.unit;
    let units = if unit == 100.0 { "m".into() } else if unit == 1.0 { "cm".into() } else if unit == 0.1 { "mm".into() } else if unit == 2.54 { "in".into() } else { format!("{} cm", js_num_str(unit)) };
    let ax = if s.up_axis == 0.0 { "X" } else if s.up_axis == 1.0 { "Y" } else if s.up_axis == 2.0 { "Z" } else { "?" };
    let up = format!("{}{} (converted to Z-up)", if s.up_sign < 0.0 { "-" } else { "+" }, ax);
    let mats = s.objs.iter().filter(|o| eqs(&o.cls, "Material")).count();
    xml::json_str(&mut o, &xml::u(if s.binary { "FBX binary" } else { "FBX ASCII" }));
    o.push(','); xml::json_str(&mut o, &xml::u(&ns(s.version)));
    o.push(','); xml::json_str(&mut o, &creator);
    o.push(','); xml::json_str(&mut o, &app);
    o.push(','); xml::json_str(&mut o, &xml::u(&ns(unit)));
    o.push(','); xml::json_str(&mut o, &xml::u(&units));
    o.push(','); xml::json_str(&mut o, &xml::u(&up));
    o.push_str(&format!(",{},{},{},{},{},{}]}}", s.models.len(), js_num_str(c.mesh_models), js_num_str(c.polys), js_num_str(c.ngons), mats, js_num_str(c.non_mesh)));
    crate::set_result(o.into_bytes());
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fbx_close() { unsafe { S = None; }}   // 作業状態を捨てる
