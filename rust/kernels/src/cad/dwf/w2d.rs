// 【追加 0.9451】DWF の W2D (2D の描画の流れ) の読み取り。src/cad-engine/dwf-w2d.ts の 0.9441 までの decodeW2d を
// そのまま写した: 見出し・1 バイトの命令・拡張 ASCII の ( … )・2 進の拡張 { … }・圧縮 (zlib・古い LZ) の展開と入れ子・
// 途中で読めない記録があればそこまでの図形を残して止める所まで同じ。JS の値の決まり (Number()・String(配列)・slice の負の位置・
// Map の鍵・Math.round) も写した。
// ASCII でないバイトの文字は、読んだその場で text_encoding.rs の short_text (UTF-8 か Shift_JIS か。0.9970 までは JS の decodeShortText) で UTF-16 にする。
// 外枠の左辺の長さも JS の Math.hypot を呼ぶ (値を前と同じにするため)。W2D の読み方の決まりはこのファイルだけにある
// (JS は結果の並びから形の物を作るだけ。0.9441 までの TypeScript の版は tests/unit/ref/dwf-w2d-ts.ts に凍結した)。
// 受け渡し (w2d_begin・w2d_step・w2d_end): 結果は区切りごとに OUT_F64 (記録の並び) と RESULT (文字と画像の中身のバイト)。並びは cad-engine/dwf/w2d.ts の W2dOutReader が読む。
use std::collections::HashMap;
use std::vec::Vec;
use crate::{bytes, set_result, OUT_F64};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
}

// ---- 誤りの番号 (JS の文と種類は cad-engine/dwf/w2d.ts の W2D_ERRORS) ----
const E_DEEP: u32 = 1; const E_STR_CUT: u32 = 2; const E_STR_LEN: u32 = 3; const E_EOF: u32 = 4; const E_NUM: u32 = 5;
const E_TEXT_SPEC: u32 = 6; const E_NO_HEAD: u32 = 7; const E_NEST: u32 = 8; const E_TRAILER: u32 = 9; const E_TOO_BIG: u32 = 10;
const E_EXT_LEN: u32 = 11; const E_IMG_MAP: u32 = 12; const E_OP: u32 = 13; const E_ZHEAD: u32 = 14; const E_ZDICT: u32 = 15; const E_BROKEN: u32 = 16;

/// 誤り (番号と、知らない命令の番号)
struct Er { code: u32, op: u32 }
type R<T> = Result<T, Er>;   // 読みの結果 (だめなら誤り Er)
fn er<T>(code: u32) -> R<T> { Err(Er { code, op: 0 }) }   // エラー符号 code だけのエラーを返す

/// 文字 (JS の文字列と同じ UTF-16 の符号)
type S = Vec<u16>;
enum Node { S(S), L(Vec<Node>) }   // 拡張 ASCII の入れ子 (S 語・L ( ) の中の並び)

/// decodeBytes: decodeShortText (ASCII だけなら 1 バイト 1 字)、読めなければ Shift_JIS。【変更 0.9971】0.9970 までは JS の decodeShortText を呼んだ (js_text_decode)
fn dec_bytes(raw: Vec<u8>) -> S {
    crate::base::text_encoding::short_text(&raw).unwrap_or_else(|| crate::base::mime::td(&raw, &"shift_jis".encode_utf16().collect::<Vec<u16>>(), false).unwrap_or_default())
}
/// hexText: 4 字ずつの 16 進なら UTF-16 の符号として戻す。そうでなければ 1 バイト 1 字
fn hex_text(raw: &[u8]) -> Vec<u16> {
    let hex = |c: u8| -> Option<u16> { match c { b'0'..=b'9' => Some((c - b'0') as u16), b'a'..=b'f' => Some((c - b'a' + 10) as u16), b'A'..=b'F' => Some((c - b'A' + 10) as u16), _ => None } };
    if !raw.len().is_multiple_of(4) || raw.iter().any(|&c| hex(c).is_none()) { return raw.iter().map(|&c| c as u16).collect(); }
    raw.chunks(4).map(|g| g.iter().fold(0u16, |a, &c| (a << 4) | hex(c).unwrap())).collect()
}
fn is_js_space(c: u16) -> bool {   // JS の trim が空白とみなす文字か
    matches!(c, 9..=13 | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}
/// JS の Number(文字列)
fn js_number(s: &[u16]) -> R<f64> {
    let mut a = 0; let mut b = s.len();
    while a < b && is_js_space(s[a]) { a += 1; }
    while b > a && is_js_space(s[b - 1]) { b -= 1; }
    let t = &s[a..b];
    if t.is_empty() { return Ok(0.0); }
    if t.iter().any(|&c| c >= 0x80) { return Ok(f64::NAN); }
    let t: Vec<u8> = t.iter().map(|&c| c as u8).collect();
    match &t[..] { b"Infinity" | b"+Infinity" => return Ok(f64::INFINITY), b"-Infinity" => return Ok(f64::NEG_INFINITY), _ => {} }
    if t.len() > 2 && t[0] == b'0' {
        let radix = match t[1] { b'x' | b'X' => 16, b'o' | b'O' => 8, b'b' | b'B' => 2, _ => 0 };
        if radix != 0 {
            // ビットの並びにして、53 ビットに丸める (最も近い値、同じ近さなら偶数。JS と同じ)
            let w = match radix { 16 => 4, 8 => 3, _ => 1 };
            let mut bits: Vec<u8> = Vec::new();
            for &c in &t[2..] {
                let Some(d) = (c as char).to_digit(radix) else { return Ok(f64::NAN); };
                for k in (0..w).rev() { let b = ((d >> k) & 1) as u8; if b == 1 || !bits.is_empty() { bits.push(b); } }
            }
            if bits.len() <= 64 { return Ok(bits.iter().fold(0u64, |a, &b| (a << 1) | b as u64) as f64); }
            let mut m = bits[..53].iter().fold(0u64, |a, &b| (a << 1) | b as u64);
            let (half, sticky) = (bits[53] == 1, bits[54..].contains(&1));
            if half && (sticky || m & 1 == 1) { m += 1; }
            let e = (bits.len() - 53) as i32;
            return Ok(m as f64 * 2f64.powi(e));   // 2 の累乗を掛けるだけなので丸めは上の 1 回 (大きすぎれば Infinity)
        }
    }
    // 10 進: [+-]? (数字 [. 数字*] | . 数字) ([eE] [+-]? 数字)?
    let mut i = 0;
    if t[i] == b'+' || t[i] == b'-' { i += 1; }
    let d0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; }
    let int_digits = i - d0;
    let mut frac_digits = 0;
    if i < t.len() && t[i] == b'.' { i += 1; let f0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; } frac_digits = i - f0; }
    if int_digits + frac_digits == 0 { return Ok(f64::NAN); }
    if i < t.len() && (t[i] == b'e' || t[i] == b'E') {
        i += 1;
        if i < t.len() && (t[i] == b'+' || t[i] == b'-') { i += 1; }
        let e0 = i; while i < t.len() && t[i].is_ascii_digit() { i += 1; }
        if i == e0 { return Ok(f64::NAN); }
    }
    if i != t.len() { return Ok(f64::NAN); }
    // Rust の読みは "5." や ".5" も同じに読む (正しく丸める)。"+" は外して渡す
    let body = if t[0] == b'+' { &t[1..] } else { &t[..] };
    Ok(std::str::from_utf8(body).ok().and_then(|x| x.parse::<f64>().ok()).unwrap_or(f64::NAN))
}
/// String(節): 配列は「,」でつなぐ (Array.prototype.join)
fn node_str(n: &Node, out: &mut Vec<S>) {
    match n {
        Node::S(s) => out.push(s.clone()),
        Node::L(l) => for (i, c) in l.iter().enumerate() { if i > 0 { out.push(vec![0x2c]); } node_str(c, out); },
    }
}
fn segs_of(n: Option<&Node>) -> Vec<S> { let mut v = Vec::new(); if let Some(n) = n { node_str(n, &mut v); } v }   // 括弧の中の文字を並びに (無ければ空)
/// 切れ端をつなぐ
fn known(segs: &[S]) -> R<Vec<u16>> { Ok(segs.concat()) }
/// Number(節)。無い (undefined) なら NaN
fn node_num(n: Option<&Node>) -> R<f64> {
    match n { None => Ok(f64::NAN), Some(n) => js_number(&known(&segs_of(Some(n)))?) }
}
/// 節が文字で、中身が s と同じか (switch・=== の比べ)。配列・無いは違う
fn node_is(n: Option<&Node>, s: &str) -> R<bool> {
    match n {
        Some(Node::S(u)) => Ok(u.len() == s.len() && u.iter().zip(s.bytes()).all(|(&a, b)| a == b as u16)),
        _ => Ok(false),
    }
}
fn ascii_lower(u: &[u16]) -> Vec<u16> { u.iter().map(|&c| if (0x41..=0x5a).contains(&c) { c + 32 } else { c }).collect() }   // ASCII の大文字を小文字にする
fn eq_ascii(u: &[u16], s: &str) -> bool { u.len() == s.len() && u.iter().zip(s.bytes()).all(|(&a, b)| a == b as u16) }   // UTF-16 の列 u が ASCII の文字列 s と等しいか
fn contains(u: &[u16], s: &str) -> bool { let n: Vec<u16> = s.bytes().map(|b| b as u16).collect(); u.windows(n.len()).any(|w| w == &n[..]) }   // u の中に s があるか
/// flatNums: 入れ子の配列の文字を順に数にし、空でなく有限のものだけ
fn flat_nums(nodes: &[Node], out: &mut Vec<f64>) -> R<()> {
    for n in nodes {
        match n {
            Node::S(u) => { if !u.is_empty() { let v = js_number(u)?; if v.is_finite() { out.push(v); } } }
            Node::L(l) => flat_nums(l, out)?,
        }
    }
    Ok(())
}
/// Number(x) || d
fn or(v: f64, d: f64) -> f64 { if v.is_nan() || v == 0.0 { d } else { v } }
/// JS の Array.prototype.slice(start, end) (整数の位置)
fn js_slice(a: &[f64], start: f64, end: f64) -> Vec<f64> {
    let len = a.len() as f64;
    let rel = |x: f64| if x < 0.0 { (len + x).max(0.0) } else { x.min(len) };
    let (f, t) = (rel(start), rel(end));
    if f >= t { Vec::new() } else { a[f as usize..t as usize].to_vec() }
}
/// Map の鍵 (SameValueZero: -0 と 0、NaN どうしは同じ)
fn key(v: f64) -> u64 { if v.is_nan() { 0x7ff8_0000_0000_0000 } else if v == 0.0 { 0 } else { v.to_bits() } }

#[derive(Clone, Copy)]
enum Layer { Sid(usize), Num(f64) }
/// 色 (0〜4 個の数。None は色なし)。書式を変えるたびに写すので Vec にしない (読みの速さ)
type Color = Option<([f64; 4], usize)>;
fn color_of(v: &[f64]) -> Color { let mut c = [0.0; 4]; c[..v.len()].copy_from_slice(v); Some((c, v.len())) }   // 数 v (0〜4 個) から色を作る
#[derive(Clone, Copy)]
struct Style { color: Color, layer: Layer, weight: f64, pattern: u8, font_h: f64, font_rot: f64, font_width: f64 }   // 図形の見え方 (色・レイヤ・線の太さと模様・文字の高さと回転と幅)

/// 形の種類の番号 (JS の W2dOutReader と同じ)
const K_LINE: f64 = 10.0; const K_POLY: f64 = 11.0; const K_TRI: f64 = 12.0; const K_MARK: f64 = 13.0; const K_BEZ: f64 = 14.0;
const K_FILL: f64 = 15.0; const K_ELL: f64 = 16.0; const K_TEXT: f64 = 17.0; const K_IMAGE: f64 = 18.0; const K_STYLE: f64 = 1.0;

struct W {   // W2D を読む作業の状態 (残りのバイト・展開の辞書・今の色と位置と見え方・出力)
    b: Vec<u8>, p: i64,
    zdict: Vec<u8>, lzhist: Vec<u8>, limit: u64, nest_max: u32, depth_max: u32,
    out: Vec<f64>, pool: Vec<u8>, strs: Vec<Vec<u16>>,
    cx: f64, cy: f64, colors: Vec<f64>, color_index: f64, visible: bool, fill: bool,
    layers: HashMap<u64, usize>, styles: Vec<Style>, sent: Vec<u32>, nsent: u32, st: usize,
    images: f64, complete: bool, nest: u32, rev: f64, revision: f64, tmp: Vec<f64>,
    version: usize, strs_sent: usize, done: bool, ecode: u32, estart: f64, eop: u32,
}

impl W {
    fn len(&self) -> i64 { self.b.len() as i64 }   // バイト列の長さ
    fn at(&self, i: i64) -> Option<u8> { if i >= 0 && i < self.len() { Some(self.b[i as usize]) } else { None } }   // 位置 i のバイト (範囲外は None)
    fn white(c: Option<u8>) -> bool { matches!(c, Some(0x20) | Some(9) | Some(13) | Some(10)) }   // 空白 (スペース・タブ・改行) か
    fn skip_ws(&mut self) { while self.p < self.len() && Self::white(self.at(self.p)) { self.p += 1; } }   // 空白を読み飛ばす
    fn u8(&mut self) -> R<u8> { if self.p >= self.len() { return er(E_EOF); } let v = self.b[self.p as usize]; self.p += 1; Ok(v) }   // 1 バイト読む (終わりなら E_EOF)
    fn need(&self, n: i64) -> R<()> { if self.p + n > self.len() { er(E_EOF) } else { Ok(()) } }   // あと n バイト読めるか確かめる (足りなければ E_EOF)
    fn i16(&mut self) -> R<f64> { self.need(2)?; let i = self.p as usize; self.p += 2; Ok(i16::from_le_bytes([self.b[i], self.b[i + 1]]) as f64) }   // 符号つき 16 ビットを読む (リトルエンディアン)
    fn ru16(&mut self) -> R<f64> { self.need(2)?; let i = self.p as usize; self.p += 2; Ok(u16::from_le_bytes([self.b[i], self.b[i + 1]]) as f64) }   // 符号なし 16 ビットを読む
    fn i32(&mut self) -> R<f64> { self.need(4)?; let i = self.p as usize; self.p += 4; Ok(i32::from_le_bytes([self.b[i], self.b[i + 1], self.b[i + 2], self.b[i + 3]]) as f64) }   // 符号つき 32 ビットを読む
    fn ru32(&mut self) -> R<f64> { self.need(4)?; let i = self.p as usize; self.p += 4; Ok(u32::from_le_bytes([self.b[i], self.b[i + 1], self.b[i + 2], self.b[i + 3]]) as f64) }   // 符号なし 32 ビットを読む
    fn count(&mut self) -> R<f64> { let f = self.u8()?; if f == 0 { Ok(self.ru16()? + 256.0) } else { Ok(f as f64) } }   // 個数を読む (1 バイトが 0 なら続く 16 ビット + 256)
    fn rel16(&mut self, o: &mut Vec<f64>) -> R<()> { let dx = self.i16()?; let dy = self.i16()?; self.cx += dx; self.cy += dy; o.push(self.cx); o.push(self.cy); Ok(()) }   // 16 ビットの相対座標 (dx, dy) を読んで現在位置に足し、位置を o に出す
    fn rel32(&mut self, o: &mut Vec<f64>) -> R<()> { let dx = self.i32()?; let dy = self.i32()?; self.cx += dx; self.cy += dy; o.push(self.cx); o.push(self.cy); Ok(()) }   // 32 ビットの相対座標 (dx, dy) を読んで現在位置に足し、位置を o に出す
    fn pts(&mut self, n: f64, wide: bool) -> R<Vec<f64>> {   // n 個の点の並びを読む。座標は前の点からの差分 (wide なら 32 ビット・でなければ 16 ビット) で、足しながら絶対の座標にして返す (残りが足りなければ E_EOF)
        if n * (if wide { 8.0 } else { 4.0 }) > (self.len() - self.p) as f64 { return er(E_EOF); }
        let mut o = std::mem::take(&mut self.tmp);   // 使い回しの器 (形ごとに Vec を作らない。使い終わったら give で返す)
        o.clear();
        // 長さは上で確かめたので 1 つずつは確かめない (rel16・rel32 と同じ値)
        let n = n as usize;
        o.reserve(n * 2);
        let (mut cx, mut cy) = (self.cx, self.cy);
        let at = self.p as usize;
        if wide {
            for c in self.b[at..at + n * 8].as_chunks::<8>().0 {
                cx += i32::from_le_bytes([c[0], c[1], c[2], c[3]]) as f64; cy += i32::from_le_bytes([c[4], c[5], c[6], c[7]]) as f64;
                o.push(cx); o.push(cy);
            }
        } else {
            for c in self.b[at..at + n * 4].as_chunks::<4>().0 {
                cx += i16::from_le_bytes([c[0], c[1]]) as f64; cy += i16::from_le_bytes([c[2], c[3]]) as f64;
                o.push(cx); o.push(cy);
            }
        }
        self.p += (n * if wide { 8 } else { 4 }) as i64;
        self.cx = cx; self.cy = cy;
        Ok(o)
    }
    fn give(&mut self, v: Vec<f64>) { self.tmp = v; }   // 使い終えた数の並びを置き場に返す (次に使い回す)
    fn ascii_int(&mut self) -> R<f64> {   // ASCII の整数を 1 つ読む (空白とカンマは読み飛ばす)
        while self.p < self.len() && (Self::white(self.at(self.p)) || self.at(self.p) == Some(0x2c)) { self.p += 1; }
        let s = self.p;
        if matches!(self.at(self.p), Some(0x2b) | Some(0x2d)) { self.p += 1; }
        let d = self.p;
        while matches!(self.at(self.p), Some(0x30..=0x39)) { self.p += 1; }
        if self.p == d { return er(E_NUM); }
        let t = std::str::from_utf8(&self.b[s as usize..self.p as usize]).unwrap();
        Ok(t.parse::<f64>().unwrap_or(f64::NAN))
    }
    fn ascii_pts(&mut self, n: f64) -> R<Vec<f64>> {   // ASCII の整数 n 組 (2n 個) を読む
        let mut o = Vec::new(); let mut i = 0.0;
        while i < n * 2.0 { o.push(self.ascii_int()?); i += 1.0; }
        Ok(o)
    }

    // ---- 書式と形の出力 ----
    fn set(&mut self, f: impl FnOnce(&mut Style)) { let mut s = self.styles[self.st]; f(&mut s); self.styles.push(s); self.sent.push(u32::MAX); self.st = self.styles.len() - 1; }   // 今の様式を写して f で変え、新しい様式にする
    fn set_color_index(&mut self, i: f64) {   // 色の番号を設定し、色の表にあればその色にする
        self.color_index = i;
        if i * 4.0 + 3.0 < self.colors.len() as f64 { let c = color_of(&js_slice(&self.colors, i * 4.0, i * 4.0 + 4.0)); self.set(|s| s.color = c); }
    }
    fn sid(&mut self, segs: Vec<S>) -> usize { self.strs.push(segs.concat()); self.strs.len() - 1 }   // 文字の表に足す (切れ端はつなぐ)
    /// 形の頭 (種類と書式の番号)。書式はまだ出していなければ先に出す (番号は出した順に 0 から。JS は順に並べる)
    fn head(&mut self, kind: f64) {
        let i = self.st;
        if self.sent[i] == u32::MAX {
            self.sent[i] = self.nsent;
            self.nsent += 1;
            let s = &self.styles[i];
            self.out.push(K_STYLE);
            match s.color { None => self.out.push(-1.0), Some((c, n)) => { self.out.push(n as f64); self.out.extend_from_slice(&c[..n]); } }
            match s.layer { Layer::Sid(k) => { self.out.push(0.0); self.out.push(k as f64); } Layer::Num(v) => { self.out.push(1.0); self.out.push(v); } }
            self.out.extend_from_slice(&[s.pattern as f64, s.weight, s.font_h, s.font_rot, s.font_width]);
        }
        self.out.push(kind); self.out.push(self.sent[i] as f64);
    }
    fn arr(&mut self, kind: f64, p: &[f64]) { if !self.visible { return; } self.head(kind); self.out.push(p.len() as f64); self.out.extend_from_slice(p); }   // 形を 1 つ出す (種類・数の個数・数の並び)。見えない状態なら出さない
    fn fill_loops(&mut self, loops: &[Vec<f64>]) {   // 塗りつぶしの輪郭 (複数の輪) を出す
        if !self.visible { return; }
        self.head(K_FILL); self.out.push(loops.len() as f64);
        for l in loops { self.out.push(l.len() as f64); self.out.extend_from_slice(l); }
    }
    fn poly(&mut self, p: Vec<f64>) { if self.fill { self.fill_loops(std::slice::from_ref(&p)); } else { self.arr(K_POLY, &p); } self.give(p); }   // 折れ線を出す (塗りなら塗りつぶしの輪郭として出す)
    fn ell(&mut self, c: &[f64], a: f64, b: f64, s: f64, e: f64, t: f64) {   // 楕円 (中心・半径 a,b・始め s・終わり e・傾き t) を出す
        if !self.visible { return; }
        self.head(K_ELL); self.out.extend_from_slice(&[c[0], c[1], a, b, s, e, t]);
    }
    /// 高さは外枠の左辺の長さ (JS の Math.hypot を呼ぶ。値を前と同じにするため)。無ければ 0
    fn text(&mut self, at: &[f64], segs: Vec<S>, hx: f64, hy: f64) {
        if !self.visible || segs.iter().all(|x| x.is_empty()) { return; }   // 空の文字は描かない
        let k = self.sid(segs);
        let h = unsafe { js_hypot(hx, hy) };
        self.head(K_TEXT); self.out.extend_from_slice(&[at[0], at[1], k as f64, h]);
    }
    fn image(&mut self, p: &[f64], fmt: Vec<S>, cols: f64, rows: f64, map: &[f64], data: &[u8]) {   // 画像 (位置の数 p・形式・列数・行数・対応表 map・中身) を出す
        if !self.visible { return; }
        let k = self.sid(fmt);
        self.head(K_IMAGE); self.out.extend_from_slice(&[p[0], p[1], p[2], p[3], k as f64, cols, rows, map.len() as f64]);
        self.out.extend_from_slice(map);
        self.out.push(self.pool.len() as f64); self.out.push(data.len() as f64);
        self.pool.extend_from_slice(data);
    }

    // ---- 文字の形 ----
    /// 拡張 ASCII の中の { 長さ … }。長さは文字数 (UTF-16) かバイト数
    fn skip_brace(&self, p: i64, end: i64) -> R<(i64, Vec<u16>)> {
        if p + 5 > end { return er(E_STR_CUT); }
        let g = |i: i64| self.at(i).unwrap_or(0) as u32;
        let n = (g(p + 1) | (g(p + 2) << 8) | (g(p + 3) << 16) | (g(p + 4) << 24)) as i64;
        let body = p + 5;
        for len in [n * 2, n, n - 1] {
            let q = body + len;
            if len >= 0 && q < end && self.at(q) == Some(0x7d) {
                let mut text = Vec::new();
                if len == n * 2 { for i in 0..n { text.push(g(body + i * 2) as u16 | ((g(body + i * 2 + 1) as u16) << 8)); } }
                return Ok((q + 1, text));
            }
        }
        er(E_STR_LEN)
    }
    fn scan_ascii(&self, start: i64) -> R<i64> {   // ASCII の記録の終わりを探して位置を返す (括弧の深さと引用符を数える)
        let (mut q, mut depth, mut quote) = (start, 0i64, 0u8);
        let len = self.len();
        while q < len {
            let c = self.b[q as usize];
            if quote != 0 { if c == 0x5c { q += 1; } else if c == quote { quote = 0; } q += 1; continue; }
            if c == 0x27 || c == 0x22 { quote = c; q += 1; continue; }
            if c == 0x28 { depth += 1; q += 1; continue; }
            if c == 0x29 { q += 1; depth -= 1; if depth == 0 { return Ok(q); } continue; }
            if c == 0x7b { q = self.skip_brace(q, len)?.0; continue; }
            q += 1;
        }
        er(E_EOF)
    }
    /// 拡張 ASCII の ( … ) を木にする (入れ子は積み木で。深さの上限は depth_max)
    fn parse_ascii(&self, start: i64, end: i64) -> R<Vec<Node>> {
        let mut p = start + 1;
        let mut stack: Vec<Vec<Node>> = vec![Vec::new()];
        while p < end {
            let c = self.b[p as usize];
            if c == 0x29 {
                p += 1;
                let done = stack.pop().unwrap();
                match stack.last_mut() { Some(t) => { t.push(Node::L(done)); continue; } None => return Ok(done) }
            }
            if c == 0x28 {
                if stack.len() as u32 > self.depth_max { return er(E_DEEP); }
                stack.push(Vec::new()); p += 1; continue;
            }
            if c == 0x20 || c == 9 || c == 10 || c == 13 || c == 0x2c { p += 1; continue; }
            let top = stack.last_mut().unwrap();
            if c == 0x27 || c == 0x22 {
                let mut raw = Vec::new();
                p += 1;
                while p < end && self.b[p as usize] != c {
                    if self.b[p as usize] == 0x5c { p += 1; }
                    raw.push(self.at(p).unwrap_or(0)); p += 1;
                }
                p += 1;
                top.push(Node::S(if c == 0x22 { hex_text(&raw) } else { dec_bytes(raw) }));
                continue;
            }
            if c == 0x7b { let (e, t) = self.skip_brace(p, end)?; top.push(Node::S(t)); p = e; continue; }
            let mut s = Vec::new();
            while p < end && !matches!(self.b[p as usize], 0x20 | 9 | 10 | 13 | 0x2c | 0x28 | 0x29) { s.push(self.b[p as usize] as u16); p += 1; }
            top.push(Node::S(s));
        }
        while stack.len() > 1 { let done = stack.pop().unwrap(); stack.last_mut().unwrap().push(Node::L(done)); }
        Ok(stack.pop().unwrap())
    }
    /// 文字の形の命令の文字列
    fn string(&mut self) -> R<S> {
        self.skip_ws();
        let c = self.at(self.p);
        if c == Some(0x27) {
            let mut raw = Vec::new();
            self.p += 1;
            loop {
                if self.p >= self.len() { return er(E_EOF); }
                let x = self.b[self.p as usize]; self.p += 1;
                if x == 0x5c { raw.push(self.u8()?); } else if x == 0x27 { break; } else { raw.push(x); }
            }
            return Ok(dec_bytes(raw));
        }
        if c == Some(0x22) {
            let mut raw = Vec::new();
            self.p += 1;
            while self.p < self.len() && self.b[self.p as usize] != 0x22 { raw.push(self.b[self.p as usize]); self.p += 1; }
            self.p += 1;
            return Ok(hex_text(&raw));
        }
        if c == Some(0x7b) { let (e, t) = self.skip_brace(self.p, self.len())?; self.p = e; return Ok(t); }
        let s0 = self.p;
        while self.p < self.len() && !Self::white(self.at(self.p)) && self.at(self.p) != Some(0x28) && self.at(self.p) != Some(0x29) { self.p += 1; }
        let raw = if s0 < self.p { self.b[s0 as usize..self.p as usize].to_vec() } else { Vec::new() };
        Ok(dec_bytes(raw))
    }
    fn utf16_counted(&mut self) -> R<S> {   // 個数つきの UTF-16 文字列を読む
        let n = self.count()?;
        if n * 2.0 > (self.len() - self.p) as f64 { return er(E_EOF); }
        let mut t = Vec::new();
        for _ in 0..n as usize { t.push(self.ru16()? as u16); }
        Ok(t)
    }
    fn skip_count_vector(&mut self) -> R<()> { let n = self.count()?; if n == 0.0 { return er(E_TEXT_SPEC); } let mut i = 1.0; while i < n { self.count()?; i += 1.0; } Ok(()) }   // 個数つきの個数の並びを読み飛ばす (先頭が 0 なら文字の指定が不正)
    fn layer_of(&self, n: f64) -> Layer { match self.layers.get(&key(n)) { Some(&k) => Layer::Sid(k), None => Layer::Num(n) } }   // 層の番号 n を層の名前の番号か数値の層にする

    // 文字の形の命令 ((名前 …)) 1 つ
    fn ascii(&mut self, raw: Vec<Node>) -> R<()> {
        let name = raw.first();
        let rest = if raw.is_empty() { &raw[..] } else { &raw[1..] };
        let is = |s: &str| node_is(name, s);
        if is("Layer")? {
            let num = node_num(rest.first())?;
            if let Some(Node::S(s)) = rest.get(1) { let k = self.sid(vec![s.clone()]); self.layers.insert(key(num), k); }
            let l = self.layer_of(num);
            self.set(|s| s.layer = l);
        } else if is("Color")? {
            let mut v = Vec::new(); flat_nums(rest, &mut v)?;
            if v.len() == 4 { self.color_index = -1.0; let c = color_of(&v); self.set(|s| s.color = c); }
        } else if is("ColorMap")? {
            let mut v = Vec::new(); flat_nums(rest.get(1..).unwrap_or(&[]), &mut v)?;
            if v.len() >= 4 { self.colors = v; if self.color_index >= 0.0 { self.set_color_index(self.color_index); } }
        } else if is("LineWeight")? {
            let w = or(node_num(rest.first())?, 0.0); self.set(|s| s.weight = w);
        } else if is("LinePattern")? {
            let u = ascii_lower(&known(&segs_of(rest.first()))?);
            let pat = if u.is_empty() || eq_ascii(&u, "solid") || eq_ascii(&u, "null") { 0 }
                else if contains(&u, "dot") && contains(&u, "dash") { 2 } else if contains(&u, "dot") { 1 } else { 3 };
            self.set(|s| s.pattern = pat);
        } else if is("Font")? {
            let (mut h, mut r, mut w) = (None, None, None);
            for n in rest {
                if let Node::L(n) = n {
                    if node_is(n.first(), "Height")? { h = Some(or(node_num(n.get(1))?, 0.0)); }
                    if node_is(n.first(), "Rotation")? { r = Some(or(node_num(n.get(1))?, 0.0) * 360.0 / 65536.0); }
                    if node_is(n.first(), "Widthscale")? { w = Some(or(node_num(n.get(1))?, 1024.0) / 1024.0); }
                }
            }
            self.set(|s| { if let Some(h) = h { s.font_h = h; } if let Some(r) = r { s.font_rot = r; } if let Some(w) = w { s.font_width = w; } });
        } else if is("Line")? {
            let mut v = Vec::new(); flat_nums(rest, &mut v)?;
            if v.len() == 4 { self.arr(K_LINE, &v); }
        } else if is("Polyline")? || is("Polygon")? {
            let mut v = Vec::new(); flat_nums(rest.get(1..).unwrap_or(&[]), &mut v)?;
            if is("Polygon")? { self.fill_loops(&[v]); } else { self.arr(K_POLY, &v); }
        } else if is("Bezier")? {
            let mut v = Vec::new(); flat_nums(rest.get(1..).unwrap_or(&[]), &mut v)?;
            self.arr(K_BEZ, &v);
        } else if is("Text")? {
            let x = node_num(rest.first())?; let y = node_num(rest.get(1))?;
            let t = segs_of(rest.get(2));
            self.text(&[x, y], t, 0.0, 0.0);
        } else if is("Image")? {
            let mut v = Vec::new();
            for i in 4..8 { if let Some(n) = rest.get(i) { v.push(node_num(Some(n))?); } }
            let cols = node_num(rest.get(2))?; let rows = node_num(rest.get(3))?;
            let mut map: Vec<f64> = if node_is(rest.first(), "indexed")? { self.colors.clone() } else { Vec::new() };
            let mut data: Option<Vec<u8>> = None;
            for n in rest.get(8..).unwrap_or(&[]) {
                let n = match n { Node::L(n) if !n.is_empty() => n, _ => continue };
                let h = ascii_lower(&known(&segs_of(n.first()))?);
                if eq_ascii(&h, "colormap") || eq_ascii(&h, "colourmap") { map.clear(); flat_nums(&n[2.min(n.len())..], &mut map)?; }
                else if !h.is_empty() && h.iter().all(|&c| (0x30..=0x39).contains(&c)) {
                    let mut hex: Vec<u8> = Vec::new();
                    for x in &n[1..] { if let Node::S(s) = x { for &c in &known(std::slice::from_ref(s))? { if (c as u8 as u16) == c && (c as u8).is_ascii_hexdigit() { hex.push(c as u8); } } } }
                    let size = js_number(&h)?;
                    if hex.len() as f64 == size * 2.0 {
                        let hv = |c: u8| (c as char).to_digit(16).unwrap() as u8;
                        data = Some(hex.chunks(2).map(|p| (hv(p[0]) << 4) | hv(p[1])).collect());
                    }
                }
            }
            let ok = v.len() == 4 && v.iter().all(|x| x.is_finite());
            match data { Some(d) if ok => { let fmt = segs_of(rest.first()); self.image(&v, fmt, cols, rows, &map, &d); } _ => self.images += 1.0 }
        } else if is("Group4PNGImage")? {
            self.images += 1.0;
        } else if is("EndOfDWF")? {
            self.p = self.len();
        }
        Ok(())
    }

    // ---- 圧縮の展開 (cad-engine/inflate.ts の expandZlib・expandLz と同じ) ----
    fn expand_zlib(&self, start: i64) -> R<(Vec<u8>, i64)> {   // 位置 start からの zlib の圧縮を展開し、中身と次の位置を返す
        if start + 2 > self.len() { return er(E_BROKEN); }
        let g = |i: i64| self.at(i).unwrap_or(0) as u32;
        let (h, flg) = (g(start), g(start + 1));
        if (h & 0x0f) != 8 || ((h << 8) | flg) % 31 != 0 { return er(E_ZHEAD); }
        let mut p = start + 2;
        let mut dict: &[u8] = &[];
        if flg & 0x20 != 0 {
            let id = (g(p) << 24) | (g(p + 1) << 16) | (g(p + 2) << 8) | g(p + 3);
            if id != 0x5cbc15b9 { return er(E_ZDICT); }
            dict = &self.zdict; p += 4;
        }
        let s = p.max(0).min(self.len()) as usize;
        let lim = self.limit.min(0xffff_ffff) as usize;
        match crate::codec::inflate::run(&self.b, s, dict, lim) {
            Ok((mut buf, used)) => { buf.drain(..dict.len()); Ok((buf, p - start + used as i64 + 4)) }
            Err(crate::codec::inflate::E::Broken) => er(E_BROKEN),
            Err(crate::codec::inflate::E::TooBig) => er(E_TOO_BIG),
        }
    }
    fn expand_lz(&self, start: i64) -> R<(Vec<u8>, i64)> {   // 古い LZ の圧縮を start から展開する。版 23 以上は前の履歴 (lzhist) を足し、コピー元は末尾から (符号+1) 戻る。古い版は窓 (64KB) の先頭からの位置。0 の符号で終わり、展開後の大きさとたどったバイト数を返す
        const HIST: usize = 65536;
        let newer = self.revision >= 23.0;
        let preset: &[u8] = if newer { &self.lzhist } else { &[] };
        let mut out = preset.to_vec();
        let input = &self.b; let len = input.len();
        let mut p = start as usize;
        let limit = self.limit;
        let need = |n: usize, k: usize| -> R<()> { if (n + k) as u64 > limit { er(E_TOO_BIG) } else { Ok(()) } };
        loop {
            if p >= len { return er(E_BROKEN); }
            let code = input[p]; p += 1;
            if code == 0 { return Ok((out[preset.len()..].to_vec(), (p - start as usize) as i64)); }
            let mut lit = (code & 0x0f) as usize; let mut comp = (code >> 4) as usize;
            if lit == 15 { if p >= len { return er(E_BROKEN); } lit += input[p] as usize; p += 1; }
            if p + lit > len { return er(E_BROKEN); }
            need(out.len(), lit)?; out.extend_from_slice(&input[p..p + lit]); p += lit;
            if comp == 0 { continue; }
            let ext = comp == 15;
            comp += 3;
            if ext { if p >= len { return er(E_BROKEN); } comp += input[p] as usize; p += 1; }
            if p + 2 > len { return er(E_BROKEN); }
            let enc = input[p] as usize | ((input[p + 1] as usize) << 8); p += 2;
            let n = out.len();
            let window = n.min(HIST); let win_start = n - window;
            if newer && enc + 1 > window { return er(E_BROKEN); }
            let from = if newer { n - (enc + 1) } else { win_start + enc };
            if from >= n { return er(E_BROKEN); }
            need(n, comp)?;
            for i in 0..comp { let c = out[from + i]; out.push(c); }
        }
    }

    // 2 進の拡張の命令 ({ 長さ 番号 中身 })
    fn extended_binary(&mut self, start: i64) -> R<()> {
        self.p = start + 1;
        let length = self.ru32()?; let op = self.ru16()? as u32;
        if length == 0.0 {
            if op != 0x10 && op != 0x11 && op != 0x123 { self.complete = false; self.p = self.len(); return Ok(()); }
            self.nest += 1;
            if self.nest > self.nest_max { return er(E_NEST); }
            let (ex, used) = if op == 0x11 { self.expand_zlib(self.p)? } else { self.expand_lz(self.p)? };
            let trailer = self.p + used;
            if self.at(trailer) != Some(0x7d) { return er(E_TRAILER); }
            let rest = &self.b[(trailer + 1) as usize..];
            if (ex.len() + rest.len()) as u64 > self.limit { return er(E_TOO_BIG); }
            let mut next = ex; next.extend_from_slice(rest);
            self.b = next; self.p = 0;
            return Ok(());
        }
        let rec_end = start + 5 + length as i64;
        if length < 3.0 || rec_end > self.len() || self.at(rec_end - 1) != Some(0x7d) { return er(E_EXT_LEN); }
        if op == 1 {
            let enc = self.u8()?; let n = if enc == 0 { 256 } else { enc as i64 };
            if self.p + n * 4 < rec_end { self.colors = self.b[self.p as usize..(self.p + n * 4) as usize].iter().map(|&c| c as f64).collect(); if self.color_index >= 0.0 { self.set_color_index(self.color_index); } }
        } else if (2..=9).contains(&op) || op == 0x0c || op == 0x0d {
            let fmt = match op { 2 => "bitonal_mapped", 3 => "group3x_mapped", 4 => "indexed", 5 => "mapped", 6 => "rgb", 7 => "rgba", 8 => "jpeg", 9 => "group4", 0x0c => "png", _ => "group4x_mapped" };
            let cols = self.ru16()?; let rows = self.ru16()?;
            let mut v = Vec::new(); self.rel32(&mut v)?; self.rel32(&mut v)?;
            self.i32()?;
            let mut map: Vec<f64> = Vec::new();
            if op == 2 || op == 3 || op == 5 || op == 0x0d {
                let enc = self.u8()?; let n = if enc == 0 { 256 } else { enc as i64 };
                if self.p + n * 4 > rec_end - 1 { return er(E_IMG_MAP); }
                map = self.b[self.p as usize..(self.p + n * 4) as usize].iter().map(|&c| c as f64).collect();
                self.p += n * 4;
            } else if op == 4 { map = self.colors.clone(); }
            let size = self.ru32()?;
            if self.p as f64 + size != (rec_end - 1) as f64 { self.images += 1.0; }
            else {
                let d = self.b[self.p as usize..(self.p as usize + size as usize)].to_vec();
                self.image(&v, vec![fmt.encode_utf16().collect()], cols, rows, &map, &d);
            }
        }
        self.p = rec_end;
        Ok(())
    }

    // 1 バイトの命令
    fn single(&mut self, op: u8) -> R<()> {
        let rev = self.rev;
        match op {
            0x56 => self.visible = true,
            0x76 => self.visible = false,
            0x46 => self.fill = true,
            0x66 => self.fill = false,
            0x03 => {
                self.color_index = -1.0;
                let mut c = [self.u8()? as f64, self.u8()? as f64, self.u8()? as f64, self.u8()? as f64];
                if rev < 33.0 { c.swap(0, 2); }
                self.set(|s| s.color = Some((c, 4)));
            }
            0x43 => { let i = self.ascii_int()?; self.set_color_index(i); }
            0x63 => { let i = self.u8()? as f64; self.set_color_index(i); }
            0x06 => {
                if rev < 31.0 { let n = self.count()?; if n > (self.len() - self.p) as f64 { return er(E_EOF); } self.p += n as i64; self.u8()?; self.i32()?; self.i32()?; return Ok(()); }
                let f = self.ru16()? as u32;
                let (mut h, mut r, mut w) = (None, None, None);
                if f & 1 != 0 { self.string()?; }
                for bit in [2, 4, 8, 0x10] { if f & bit != 0 { self.u8()?; } }
                if f & 0x20 != 0 { h = Some(self.i32()?); }
                if f & 0x40 != 0 { r = Some(self.ru16()? * 360.0 / 65536.0); }
                if f & 0x80 != 0 { w = Some(self.ru16()? / 1024.0); }
                if f & 0x100 != 0 { self.ru16()?; }
                if f & 0x200 != 0 { self.ru16()?; }
                if f & 0x400 != 0 { self.ru32()?; }
                self.set(|s| { if let Some(h) = h { s.font_h = h; } if let Some(r) = r { s.font_rot = r; } if let Some(w) = w { s.font_width = w; } });
            }
            0x17 => { let w = self.i32()?; self.set(|s| s.weight = w); }
            0xac => { let n = self.count()?; let l = self.layer_of(n); self.set(|s| s.layer = l); }
            0xcc => {
                let i = self.count()?;
                let pat = if i <= 1.0 { 0 } else if matches!(i as u32, 3 | 17 | 23) { 1 } else if matches!(i as u32, 4 | 14 | 15 | 16 | 20 | 21 | 22 | 26 | 27 | 28) { 2 } else { 3 };
                self.set(|s| s.pattern = pat);
            }
            0x4f => { self.cx = self.i32()?; self.cy = self.i32()?; }
            0x0c => { let v = self.pts(2.0, false)?; self.arr(K_LINE, &v); self.give(v); }
            0x6c => { let v = self.pts(2.0, true)?; self.arr(K_LINE, &v); self.give(v); }
            0x8c => { let n = self.count()?; let v = self.pts(n * 2.0, false)?; let mut i = 0; while i + 3 < v.len() { self.arr(K_LINE, &v[i..i + 4]); i += 4; } self.give(v); }
            0x4c => { let v = self.ascii_pts(2.0)?; self.arr(K_LINE, &v); }
            0x10 => { let n = self.count()?; let v = self.pts(n, false)?; self.poly(v); }
            0x14 => { let n = self.count()?; let v = self.pts(n, false)?; self.arr(K_TRI, &v); self.give(v); }
            0x70 => { let n = self.count()?; let v = self.pts(n, true)?; self.poly(v); }
            0x74 => { let n = self.count()?; let v = self.pts(n, true)?; self.arr(K_TRI, &v); self.give(v); }
            0x50 => { let n = self.ascii_int()?; let v = self.ascii_pts(n)?; self.poly(v); }
            0x54 => { let n = self.ascii_int()?; let v = self.ascii_pts(n)?; self.arr(K_TRI, &v); }
            0x62 => { let n = self.count()?; let v = self.pts(n * 3.0 + 1.0, true)?; self.arr(K_BEZ, &v); self.give(v); }
            0x02 => { let n = self.count()?; let v = self.pts(n * 3.0 + 1.0, false)?; self.arr(K_BEZ, &v); self.give(v); }
            0x12 => { let mut c = Vec::new(); self.rel16(&mut c)?; let r = self.ru16()?; self.ell(&c, r, r, 0.0, 65536.0, 0.0); }
            0x72 => { let mut c = Vec::new(); self.rel32(&mut c)?; let r = self.ru32()?; self.ell(&c, r, r, 0.0, 65536.0, 0.0); }
            0x92 => { let mut c = Vec::new(); self.rel32(&mut c)?; let r = self.ru32()?; let s = self.ru16()?; let e = self.ru16()?; self.ell(&c, r, r, s, e, 0.0); }
            0x52 => { let c = self.ascii_pts(1.0)?; let r = self.ascii_int()?; self.ell(&c, r, r, 0.0, 65536.0, 0.0); }
            0x65 => { let mut c = Vec::new(); self.rel32(&mut c)?; let a = self.ru32()?; let b = self.ru32()?; let s = self.ru16()?; let e = self.ru16()?; let t = self.ru16()?; self.ell(&c, a, b, s, e, t); }
            0x45 => { let c = self.ascii_pts(1.0)?; let ax = self.ascii_pts(1.0)?; self.ell(&c, ax[0], ax[1], 0.0, 65536.0, 0.0); }
            0x78 => {
                if rev < 32.0 {
                    let wscale = self.ru16()?; self.ru16()?; self.ru32()?; self.ru16()?;
                    self.skip_count_vector()?; self.skip_count_vector()?;
                    let rot = self.ru16()?; let h = self.i32()?;
                    self.set(|s| { s.font_rot = rot * 360.0 / 65536.0; s.font_h = h; s.font_width = if wscale != 0.0 { wscale / 1024.0 } else { 1.0 }; });
                    let mut at = Vec::new(); self.rel32(&mut at)?;
                    for _ in 0..8 { self.i32()?; }
                    let t = self.utf16_counted()?; self.text(&at, vec![t], 0.0, 0.0);
                    return Ok(());
                }
                let mut at = Vec::new(); self.rel32(&mut at)?; let t = self.string()?; self.text(&at, vec![t], 0.0, 0.0);
            }
            0x18 => {
                if rev < 32.0 {
                    let rot = self.ru16()?; let h = self.i32()?;
                    self.set(|s| { s.font_rot = rot * 360.0 / 65536.0; s.font_h = h; });
                    let mut at = Vec::new(); self.rel32(&mut at)?;
                    let t = self.utf16_counted()?; self.text(&at, vec![t], 0.0, 0.0);
                    return Ok(());
                }
                let mut at = Vec::new(); self.rel32(&mut at)?;
                let t = self.string()?;
                self.skip_count_vector()?; self.skip_count_vector()?;
                let mut bx = Vec::new();
                for _ in 0..4 { self.rel32(&mut bx)?; }
                if self.revision >= 600.0 { self.skip_count_vector()?; }   // 末尾の予備の並びは 06.00 から。00.55 までは枠のすぐ後ろが次の命令 (ezdwf PR #3、0.14031)
                self.text(&at, vec![t], bx[6] - bx[0], bx[7] - bx[1]);
            }
            0x07 | 0x67 | 0x11 | 0x71 => {
                let wide = op == 0x67 || op == 0x71;
                let n = self.count()?;
                let (mut v, mut c) = (Vec::new(), [0.0f64; 4]);
                for _ in 0..n as usize { if wide { self.rel32(&mut v)?; } else { self.rel16(&mut v)?; } for k in c.iter_mut() { *k += self.u8()? as f64; } }
                let saved = self.st;
                if n != 0.0 {
                    let avg = c.map(|x| { let q = x / n; let f = q.floor(); if q - f >= 0.5 { f + 1.0 } else { f } });
                    self.set(|s| s.color = Some((avg, 4)));
                }
                self.arr(if op == 0x07 || op == 0x67 { K_TRI } else { K_POLY }, &v);
                self.st = saved;
            }
            0x0b | 0x6b => {
                let n = self.count()?;
                let (mut counts, mut total) = (Vec::new(), 0.0);
                for _ in 0..n as usize { let c = self.count()?; counts.push(c as usize); total += c; }
                let v = self.pts(total, op == 0x6b)?;
                let mut loops = Vec::new(); let mut at = 0;
                for c in counts { loops.push(v[at..at + c * 2].to_vec()); at += c * 2; }
                if self.fill { self.fill_loops(&loops); } else { for l in &loops { self.arr(K_POLY, l); } }
            }
            0x4d => { let n = self.ascii_int()?; let v = self.ascii_pts(n)?; self.arr(K_MARK, &v); }
            0x6d => { let n = self.count()?; let v = self.pts(n, true)?; self.arr(K_MARK, &v); self.give(v); }
            0x8d => { let n = self.count()?; let v = self.pts(n, false)?; self.arr(K_MARK, &v); self.give(v); }
            0x47 | 0x53 => { self.ascii_int()?; }
            0x73 => { self.ru32()?; }
            0x87 => { self.ru16()?; }
            0x4e => { self.ru32()?; }
            0x6e => { self.i16()?; }
            0x0e => {}
            _ => return Err(Er { code: E_OP, op: op as u32 }),
        }
        Ok(())
    }

    fn header(&mut self) -> R<()> {   // W2D の見出し (…) を読み、版の文字 (V を除く) の「主.副」から revision (主 × 100 + 副) を決める (読めなければ revision は 0、rev は無限大)
        self.skip_ws();
        if self.at(self.p) != Some(0x28) { return er(E_NO_HEAD); }
        let end = self.scan_ascii(self.p)?;
        let head = self.parse_ascii(self.p, end)?;
        let mut v = match head.get(1) {
            None => Vec::new(),
            Some(n) => {  known(&segs_of(Some(n)))? }
        };
        if v.first() == Some(&(b'V' as u16)) { v.remove(0); }
        // /^(\d+)\.(\d+)/
        let digits = |from: usize| { let mut i = from; while i < v.len() && (0x30..=0x39).contains(&v[i]) { i += 1; } i };
        let a = digits(0);
        let (mut revision, mut matched) = (0.0, false);
        if a > 0 && v.get(a) == Some(&0x2e) {
            let b = digits(a + 1);
            if b > a + 1 {
                let num = |s: &[u16]| String::from_utf16_lossy(s).parse::<f64>().unwrap_or(f64::NAN);
                revision = num(&v[..a]) * 100.0 + num(&v[a + 1..b]);
                matched = true;
            }
        }
        self.revision = revision;
        self.rev = if matched { revision } else { f64::INFINITY };
        self.version = self.sid(vec![v]);
        self.p = end;
        Ok(())
    }
}

static mut W2D: Option<Box<W>> = None;   // 読みかけの W2D (w2d_begin で作り、w2d_step で少しずつ読み、w2d_end で放す)

/// W2D を読み始める (見出しまで)。続けて w2d_step を呼ぶ (見出しの誤りも w2d_step の終わりの記録で返す)
/// colors は既定の色表 (r, g, b, a のバイト)、zdict・lzhist は展開の辞書、limit は展開後の上限、nest・depth は入れ子の上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn w2d_begin(data: *const u8, len: usize, colors: *const u8, colors_len: usize, zdict: *const u8, zdict_len: usize,
    lzhist: *const u8, lzhist_len: usize, limit: f64, nest: u32, depth: u32) { unsafe {
    W2D = None;
    let mut w = Box::new(W {
        b: bytes(data, len).to_vec(), p: 0, zdict: bytes(zdict, zdict_len).to_vec(), lzhist: bytes(lzhist, lzhist_len).to_vec(), limit: limit as u64, nest_max: nest, depth_max: depth,
        out: Vec::new(), pool: Vec::new(), strs: Vec::new(),
        cx: 0.0, cy: 0.0, colors: bytes(colors, colors_len).iter().map(|&c| c as f64).collect(), color_index: -1.0, visible: true, fill: false,
        layers: HashMap::new(), styles: Vec::new(), sent: Vec::new(), nsent: 0, st: 0, images: 0.0, complete: true, nest: 0, rev: 0.0, revision: 0.0, tmp: Vec::new(),
        version: 0, strs_sent: 0, done: false, ecode: 0, estart: -1.0, eop: 0,
    });
    let zero = w.sid(vec![vec![0x30]]);
    w.styles.push(Style { color: None, layer: Layer::Sid(zero), weight: 0.0, pattern: 0, font_h: 0.0, font_rot: 0.0, font_width: 1.0 });
    w.sent.push(u32::MAX);
    if let Err(e) = w.header() { w.ecode = e.code; w.eop = e.op; w.estart = -1.0; w.done = true; }
    W2D = Some(w);
}}

/// 続きを読む。並びが max 個を超えたら区切って返す (部品のメモリーを膨らませない)。0 = まだ続く、1 = 終わり、2 = 読み始めていない
/// 並び (OUT_F64): [記録の終わりの位置, 記録…, 終わりか (0・1), 終わりなら (描けない画像の数・最後まで読めたか・誤りの番号・
/// 誤りの位置 (-1 は見出し)・知らない命令・版の文字の番号), 新しい文字の数, 文字ごとに (位置, 符号の数)]。
/// 位置は RESULT (この区切りの画像と文字のバイト) の中
#[unsafe(no_mangle)]
pub unsafe extern "C" fn w2d_step(max: usize) -> i32 { unsafe {
    let Some(w) = (*(&raw mut W2D)).as_mut() else { return 2; };
    w.out = std::mem::take(&mut *(&raw mut OUT_F64));   // 前の区切りの器を使い回す (JS は読み終えている)
    w.out.clear();
    w.out.push(0.0);
    while !w.done {
        if w.p >= w.len() { w.done = true; break; }
        w.skip_ws();
        if w.p >= w.len() { w.done = true; break; }
        let start = w.p;
        let c = w.b[w.p as usize];
        let r = if c == 0x28 {
            w.scan_ascii(w.p).and_then(|end| { let raw = w.parse_ascii(w.p, end)?; w.p = end; w.ascii(raw) })
        } else if c == 0x7b { w.extended_binary(start) } else { w.p += 1; w.single(c) };
        if let Err(e) = r {
            w.ecode = e.code; w.eop = e.op; w.estart = start as f64; w.complete = false; w.done = true;
            break;
        }
        if w.out.len() >= max { break; }
    }
    w.out[0] = w.out.len() as f64;
    w.out.push(if w.done { 1.0 } else { 0.0 });
    if w.done { w.out.extend_from_slice(&[w.images, if w.complete { 1.0 } else { 0.0 }, w.ecode as f64, w.estart, w.eop as f64, w.version as f64]); }
    let mut pool = std::mem::take(&mut w.pool);
    w.out.push((w.strs.len() - w.strs_sent) as f64);
    if pool.len() % 2 == 1 { pool.push(0); }   // UTF-16 の符号は 2 バイトの区切りに置く
    for u in &w.strs[w.strs_sent..] {
        w.out.extend_from_slice(&[pool.len() as f64, u.len() as f64]);
        for &c in u { pool.extend_from_slice(&c.to_le_bytes()); }
    }
    w.strs_sent = w.strs.len();
    set_result(pool);
    OUT_F64 = std::mem::take(&mut w.out);
    if w.done { 1 } else { 0 }
}}

/// 読みかけの W2D を放す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn w2d_end() { unsafe { W2D = None; OUT_F64 = Vec::new(); }}
