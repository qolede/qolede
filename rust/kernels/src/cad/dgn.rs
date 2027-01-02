// 【追加 0.9421】MicroStation の DGN V7 (ISFF) と V8 (OLE 複合文書) の読み取りのうち、バイトをなめて数を求める所。
// 作者の方針「速さが同等なら Rust/WebAssembly にする」と 2026-12-18 の依頼「DGN V7/V8 の処理を Rust/WebAssembly に安全に移す」による。
// 0.9420 までの TypeScript (src/cad-engine/dgn/v7.ts・dgn-v8.ts。tests/unit/ref/dgn-v7-ts.ts・dgn-v8-ts.ts に凍結) をそのまま写した。
// ここは記録・頁・複合文書・zlib を読み、座標の換算・共有セルの変換・寸法・タグ・B スプラインの点まで求めて「手順の並び」(f64 の並びと
// バイトの置き場) にする。図形の物 (CadLine など)・属性 (EntityProperties)・文字の変換 (cp932・UTF-8・UTF-16)・知らせ (ParseWarn)・
// 型 11 の曲線と楕円の図形 (cad-curves) は TypeScript (cad-engine/dgn/v7.ts・cad-engine/dgn/v8.ts の replay) が手順の順に行う。
//   ・三角関数と Math.hypot は JS の Math を呼ぶ (js_sin など)。値を前と 1 ビットも同じにするため。
//   ・JS の読み (b[o] が範囲の外なら undefined → 0、DataView は範囲の外で RangeError) をそのまま写した (b8・f64le など)。
//   ・V8 の名前 (共有セルの定義と配置) は JS が文字にして比べる (js_dgn_name。同じ文字になる別のバイト列を同じ名前とみなす)。
// 手順の並び (OUT_F64) の形は cad-engine/dgn/v7.ts の DgnReplay (run) に書いた。バイトの置き場 (RESULT) は文字と名前のバイト列。
use crate::bytes;
use crate::codec::inflate::{run as inflate, E as IE};
use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
    fn js_hypot4(a: f64, b: f64, c: f64, d: f64) -> f64;   // JS の Math.hypot (4 引数) を呼ぶ (wasm の外の部品)
    fn js_dgn_name(p: *const u8, n: usize) -> f64;   // 名前のバイト列を JS が文字にし、同じ文字に同じ番号を返す (空なら -1)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 を呼ぶ (値を前と同じにするため)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin を呼ぶ
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos を呼ぶ
fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot を呼ぶ
fn hypot4(a: f64, b: f64, c: f64, d: f64) -> f64 { unsafe { js_hypot4(a, b, c, d) } }   // JS の Math.hypot (4 引数) を呼ぶ
const PI: f64 = std::f64::consts::PI;

// ---- 手順 (cad-engine/dgn/v7.ts の DGN_OP と同じ番号) ----------------------------------------------------------
const BEGIN: f64 = 1.0;      // (種類, a, b) 例外を受ける区切りの始まり。種類 1 = V7 の記録 (型, 位置)、2 = V7 の共有セルの配置 (型, 位置。JS が図形の数の上限を見る)、
                             //   3 = V8 の要素 (型)、4 = V8 の共有セルの部品 (名前の番号)、5 = V8 の名前の頁 (名前)、6 = V8 のモデル (名前)、7 = V8 のモデルの目次
const END: f64 = 2.0;
const FAIL: f64 = 3.0;       // (知らせの番号, 置き場の位置, 長さ, 数) 区切りの中で止まった (区切りの名前で知らせる)
const NOTE: f64 = 4.0;       // (名前の番号 1 = 'DGN'・2 = 'DGN V8', 知らせの番号, 数) 止まらずに知らせる
const PROPS: f64 = 10.0;     // (P4) 属性を求める (画層を使ったことにする)
const LINE: f64 = 11.0;      // (x1, y1, x2, y2, P4)
const POINT: f64 = 12.0;     // (x, y, P4)
const POLY: f64 = 13.0;      // (閉じる, 点, P4) 有限の点が 2 つ以上なら折れ線
const CURVE: f64 = 14.0;     // (点, P4) 型 11 の曲線 (cadCurvePoints) を折れ線に
const ELLIPSE: f64 = 15.0;   // (cx, cy, ux, uy, vx, vy, start, sweep, P4) cadEllipseEntity
const HATCH: f64 = 16.0;     // (点, P4) 塗り 1 つ (点はそのまま)
const FILL: f64 = 17.0;      // (的にする, 点, P4) V8 の塗り
const HOLE: f64 = 18.0;      // (点) V8 の穴 (的の塗りに輪を足す)
const H7B: f64 = 19.0;       // (P4) V7 の複合の形の塗りの始まり
const H7P: f64 = 20.0;       // (点)
const H7E: f64 = 21.0;       // (cx, cy, ux, uy, vx, vy, start, sweep) 楕円の点 (cadEllipsePoints)
const H7END: f64 = 22.0;     // 点が 3 つ以上なら塗る
const TEXT: f64 = 23.0;      // (置き場の位置, 長さ, x, y, h, 角度 (V7 は度・V8 はラジアン), 幅の比, P4)
const TAG: f64 = 24.0;       // (種類, 位置, 長さ, 数, x, y, h, 角度 (ラジアン), 幅の比, 水平, 垂直, 揃えの点あり, P4)
const DIMTEXT: f64 = 25.0;   // (cx, cy, upx, upy, 角度, 高さ, すき間, 離した, 長さ, 切れ端の数, (位置, 長さ)…, 末尾の数, (位置, 長さ)…, P4)
const COLORS: f64 = 26.0;    // (256 × 3) V7 の色の表
const LEVEL: f64 = 27.0;     // (番号, 名前の位置, 長さ (無ければ -1), 印) V8 のレベル
const MODEL_OK: f64 = 28.0;  // (共有セル, 寸法, 隠した, タグ) V8 のモデルを読み終えた
const INFO7: f64 = 29.0;     // (3D, 単位の 2 字, 単位あり, 寸法の数)
const INFO8: f64 = 30.0;     // (次元 0 = 無し・1 = 2D・2 = 3D)
const MODEL: f64 = 31.0;     // (名前の位置, 長さ (無ければ -1), 換算) V8 のモデルの見出しを読めた
const LTDEF: f64 = 32.0;     // (線種の番号, 名前の位置, 長さ, 区切りの数, (長さ, 線なら 1)…) V8 の名前の付いた線種
const LSTYLE: f64 = 33.0;    // (通し番号, 線種の番号, 尺度) 属性の線種の欄の -(通し番号 + 1) が指すもの
const EXTCOLORS: f64 = 34.0; // (数, (R, G, B)…) V8 の 255 を超える色の表 (読めない項目は R = -1)

// 知らせ・例外の番号 (cad-engine/dgn/v7.ts の DGN_MSG)
const E_SHORT: u32 = 1; const E_VERTS: u32 = 2; const E_TEXT: u32 = 3; const E_POLES: u32 = 4; const E_SC3D: u32 = 5; const E_NODEF: u32 = 6;
const E_MATRIX: u32 = 7; const E_DV: u32 = 8; const E_MHEAD: u32 = 9; const E_ZHEAD: u32 = 10; const E_ZBROKEN: u32 = 11; const E_ZBIG: u32 = 12;
const E_CFB: u32 = 20;   // 20〜29 は複合文書 (CFB_MSG の順)
const E_CUT: u32 = 30; const E_NOTV8: u32 = 31; const E_NOTCB: u32 = 32; const E_SETOFF: u32 = 33;
const N_RECHEAD: u32 = 40; const N_REC: u32 = 41; const N_TCB: u32 = 42; const N_PAGE: u32 = 43; const N_OBJ: u32 = 44;

pub(crate) struct Er { code: u32, data: Vec<u8> }   // 読みの誤り (知らせの番号と、知らせに使うバイト列)
type R<T> = Result<T, Er>;   // 読みの結果 (だめなら誤り Er)
fn er<T>(code: u32) -> R<T> { Err(Er { code, data: Vec::new() }) }   // 番号 code だけの例外 (Err) を作る

struct Tape { t: Vec<f64>, pool: Vec<u8> }   // JS に返す手順の並び (数と、文字のバイト列)
type Xy = (f64, f64);   // 点 (x・y)
type P4 = [f64; 4];   // 4 つの数の組
impl Tape {
    #[inline] fn n(&mut self, v: f64) { self.t.push(v); }
    fn bytes(&mut self, b: &[u8]) { let o = self.pool.len(); self.pool.extend_from_slice(b); self.t.push(o as f64); self.t.push(b.len() as f64); }   // バイト列を置き場 (pool) に足し、手順の並びには [位置, 長さ] を書く
    fn pts(&mut self, p: &[Xy]) { self.t.push(p.len() as f64); for q in p { self.t.push(q.0); self.t.push(q.1); } }   // 点の数と各点の (x, y) を手順の並びに書く
    fn p4(&mut self, p: P4) { self.t.extend_from_slice(&p); }   // 属性 4 つ (画層・色・線種・太さ) を手順の並びに書く
    fn begin(&mut self, kind: f64, a: f64, b: f64) { self.t.extend_from_slice(&[BEGIN, kind, a, b]); }   // 例外を受ける区切りの始まり (BEGIN, 種類, a, b) を書く
    fn fail(&mut self, e: &Er, num: f64) { self.n(FAIL); self.n(e.code as f64); let d = e.data.clone(); self.bytes(&d); self.n(num); }   // 区切りの中で止まったこと (例外の番号・データ・数) を FAIL として書く
    fn note(&mut self, label: f64, code: u32, num: f64) { self.t.extend_from_slice(&[NOTE, label, code as f64, num]); }   // 止まらずに知らせる NOTE (名前の番号・知らせの番号・数) を書く
    fn ellipse(&mut self, g: &Geom) { self.t.extend_from_slice(&[g.c.0, g.c.1, g.ux, g.uy, g.vx, g.vy, g.start, g.sweep]); }   // 楕円の中心・長軸・短軸・始点・掃引角の 8 つの数を書く
}

// ---- JS の読みを写したもの -----------------------------------------------------------------------
#[inline] fn b8(b: &[u8], i: u64) -> u32 { if i < b.len() as u64 { b[i as usize] as u32 } else { 0 } }   // b[i] (範囲の外は undefined → ビット演算で 0)
#[inline] fn u16le(b: &[u8], o: u64) -> u32 { b8(b, o) | b8(b, o + 1) << 8 }
#[inline] fn u32le(b: &[u8], o: u64) -> u32 { b8(b, o) | b8(b, o + 1) << 8 | b8(b, o + 2) << 16 | b8(b, o + 3) << 24 }
fn f64le(b: &[u8], o: u64) -> R<f64> {   // DataView.getFloat64 (範囲の外は RangeError)
    if o + 8 > b.len() as u64 { return er(E_DV); }
    let o = o as usize;
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[o..o + 8]);
    Ok(f64::from_le_bytes(a))
}
fn u32dv(b: &[u8], o: u64) -> R<u32> { if o + 4 > b.len() as u64 { er(E_DV) } else { Ok(u32le(b, o)) } }   // DataView.getUint32
fn sub(b: &[u8], s: u64, e: u64) -> &[u8] { let n = b.len() as u64; let s = s.min(n); let e = e.min(n).max(s); &b[s as usize..e as usize] }   // subarray (負でない位置)

/** TextDecoder('utf-16le') と同じに UTF-16 の単位にする (対にならない代理は U+FFFD、先頭の BOM は外す) */
fn utf16le(b: &[u8]) -> Vec<u16> {   // 下位が先の UTF-16 のバイトを文字の並びに (対になっていないサロゲートと半端なバイトは U+FFFD、先頭の BOM は除く)
    let mut out: Vec<u16> = Vec::with_capacity(b.len() / 2 + 1);
    let mut lead_sur: Option<u16> = None;
    let mut i = 0;
    while i + 1 < b.len() {
        let mut cu = b[i] as u16 | (b[i + 1] as u16) << 8;
        i += 2;
        loop {
            if let Some(ls) = lead_sur {
                lead_sur = None;
                if (0xdc00..=0xdfff).contains(&cu) { out.push(ls); out.push(cu); break; }
                out.push(0xfffd);
                continue;   // cu を改めて読む
            }
            if (0xd800..=0xdbff).contains(&cu) { lead_sur = Some(cu); break; }
            if (0xdc00..=0xdfff).contains(&cu) { out.push(0xfffd); break; }
            out.push(cu);
            break;
        }
        let _ = &mut cu;
    }
    if i < b.len() || lead_sur.is_some() { out.push(0xfffd); }
    if out.first() == Some(&0xfeff) { out.remove(0); }
    out
}
fn units_bytes(u: &[u16]) -> Vec<u8> { let mut v = Vec::with_capacity(u.len() * 2); for &c in u { v.push(c as u8); v.push((c >> 8) as u8); } v }   // UTF-16 の並びをリトルエンディアンのバイト列にする

// ---- V7 ----------------------------------------------------------------------------------------
const TCB: u32 = 9; const CELL: u32 = 2; const LINE_T: u32 = 3; const LINE_STRING: u32 = 4; const GROUP_DATA: u32 = 5; const SHAPE: u32 = 6;
const TEXT_NODE: u32 = 7; const CURVE_T: u32 = 11; const COMPLEX_CHAIN: u32 = 12; const COMPLEX_SHAPE: u32 = 14; const ELLIPSE_T: u32 = 15;
const ARC: u32 = 16; const TEXT_T: u32 = 17; const BS_POLE: u32 = 21; const BS_KNOT: u32 = 26; const BS_CURVE: u32 = 27; const BS_WEIGHT: u32 = 28;
const DIMENSION: u32 = 33; const SC_DEF: u32 = 34; const SC_INST: u32 = 35;
const ANGLE_UNIT: f64 = 360000.0;
const INT_UNIT: f64 = 2147483647.0;

fn i32mid(b: &[u8], o: u64) -> f64 { (b8(b, o + 2) | b8(b, o + 3) << 8 | b8(b, o) << 16 | b8(b, o + 1) << 24) as i32 as f64 }   // dgnReadI32 (中端)
fn vax(b: &[u8], o: u64) -> f64 {   // dgnReadVax
    let hi0 = b8(b, o + 2) | b8(b, o + 3) << 8 | b8(b, o) << 16 | b8(b, o + 1) << 24;
    let lo0 = b8(b, o + 6) | b8(b, o + 7) << 8 | b8(b, o + 4) << 16 | b8(b, o + 5) << 24;
    let exp = (hi0 >> 23) & 0xff;
    if exp == 0 { return 0.0; }
    let sign = if hi0 & 0x80000000 != 0 { -1.0 } else { 1.0 };
    let frac = (hi0 & 0x7fffff) as f64 * 4294967296.0 + lo0 as f64;
    let p2 = f64::from_bits(((exp as i64 - 129 + 1023) as u64) << 52);   // 2 ** (exp - 129) (exp は 1〜255 なのでいつも正規の数)
    sign * (1.0 + frac / 36028797018963968.0) * p2
}

#[derive(Clone, Copy)]
struct Rec { off: usize, s: usize, e: usize, level: u32, typ: u32, deleted: bool, component: bool }   // V7 の記録 1 つ (ファイルの中の位置・中身の範囲・レイヤ・型・消されたか・複合の部品か)
#[derive(Clone, Copy)]
struct Xf { ox: f64, oy: f64, a: f64, b: f64, c: f64, d: f64 }   // 平面の変換 (原点と 2×2 の行列)
struct Geom { c: Xy, ux: f64, uy: f64, vx: f64, vy: f64, start: f64, sweep: f64 }   // 楕円弧 (中心・2 つの軸のベクトル・始まりの角・回る角)

/// 共有セルの配置で展開する部品の数の上限 (src/common/limits.ts の CAD_EXPAND_DOC_ENTITIES と同じ)
const SC_PARTS_MAX: u32 = 2_000_000;
struct V7<'a> { b: &'a [u8], three: bool, stride: u64, scale: f64, origin: Xy, recs: Vec<Rec>, t: Tape, targets: HashMap<u32, Option<Vec<Xy>>>, sc_parts: u32 }   // DGN V7 を読む作業の状態 (ファイル・3 次元か・1 点のバイト数・尺度と原点・記録・出力・寸法の点が結び付く図形の番号 → 頂点。None は同じ番号で座標が違う)
impl<'a> V7<'a> {
    fn rb(&self, r: &Rec) -> &'a [u8] { &self.b[r.s..r.e] }   // 記録 r のバイト列 (b[s..e]) を返す
    fn scan(&mut self) {   // ファイルを記録の連なりとして先頭から区切り、recs に集める
        let b = self.b;
        let three = b.first() == Some(&0xc8);
        let mut p: usize = 0;
        while p + 2 <= b.len() {
            if b[p] == 0xff && b[p + 1] == 0xff { break; }
            if p + 4 > b.len() { self.t.note(1.0, N_RECHEAD, p as f64); break; }
            let len = (u16le(b, p as u64 + 2) as usize + 2) * 2;
            if p + len > b.len() { self.t.note(1.0, N_REC, p as f64); break; }
            let rec = &b[p..p + len];
            let nested = Self::nested_text_node(rec, three);
            if nested > 0 {
                self.push(p, p, p + nested);
                let mut q = nested;
                while q < len { let n = (u16le(rec, q as u64 + 2) as usize + 2) * 2; self.push(p + q, p + q, p + q + n); q += n; }
            } else { self.push(p, p, p + len); }
            p += len;
        }
    }
    fn push(&mut self, off: usize, s: usize, e: usize) {   // 位置 s〜e の記録を、画層・部品の印・型・削除の印を読んで recs に足す
        let b0 = self.b[s] as u32; let b1 = self.b[s + 1] as u32;
        self.recs.push(Rec { off, s, e, level: b0 & 0x3f, component: b0 & 0x80 != 0, typ: b1 & 0x7f, deleted: b1 & 0x80 != 0 });
    }
    fn nested_text_node(rec: &[u8], three: bool) -> usize {   // 型 7 (文字の節) が、続く型 17 の文字をいくつ抱えるかを確かめ、頭の長さを返す (合わなければ 0)
        if (b8(rec, 1) & 0x7f) != TEXT_NODE { return 0; }
        let head: usize = if three { 86 } else { 70 };
        if rec.len() < head + 36 { return 0; }
        let total = u16le(rec, 36) as usize; let want = u16le(rec, 38) as usize;
        if want == 0 || 38 + total * 2 != rec.len() { return 0; }
        let (mut q, mut n) = (head, 0usize);
        while q < rec.len() {
            if q + 4 > rec.len() { return 0; }
            let len = (u16le(rec, q as u64 + 2) as usize + 2) * 2;
            if (rec[q + 1] & 0x7f) as u32 != TEXT_T || rec[q] & 0x80 == 0 || len < 36 || q + len > rec.len() { return 0; }
            q += len; n += 1;
        }
        if n == want { head } else { 0 }
    }
    fn master(&self, x: f64, y: f64, xf: Option<&Xf>) -> Xy {   // 図面の座標を、共有セルの変換 xf (あれば) と原点・倍率で本来の座標にする
        match xf {
            None => (x * self.scale - self.origin.0, y * self.scale - self.origin.1),
            Some(f) => { let lx = x * self.scale; let ly = y * self.scale; (f.ox + f.a * lx + f.b * ly, f.oy + f.c * lx + f.d * ly) }
        }
    }
    fn attr_offset(b: &[u8]) -> i64 {   // 記録の付属データ (リンケージ) の始まりの位置を返す (無ければ -1)
        if u16le(b, 32) & 0x0800 == 0 { return -1; }
        let o = 32 + u16le(b, 30) as i64 * 2;
        if o >= 36 && o < b.len() as i64 { o } else { -1 }
    }
    /** eachLinkage。f が真を返したら止める */
    fn each_linkage(b: &[u8], f: &mut dyn FnMut(u32, &[u8]) -> bool) {   // V7 の要素に付いた属性を先頭から 1 つずつ f に渡す (f が真を返せば止める)
        let p0 = Self::attr_offset(b);
        if p0 < 0 { return; }
        let mut p = p0 as usize;
        while p + 4 <= b.len() {
            let size = if b[p] == 0 && (b[p + 1] == 0 || b[p + 1] == 0x80) { 8 } else if b[p + 1] & 0x10 != 0 { b[p] as usize * 2 + 2 } else { return; };
            if size < 4 || p + size > b.len() { return; }
            let typ = if size == 8 && b[p + 1] & 0x10 == 0 { 0 } else { u16le(b, p as u64 + 2) };
            if f(typ, &b[p..p + size]) { return; }
            p += size;
        }
    }
    fn deltas(&self, b: &[u8]) -> Option<Vec<i16>> {   // 型 0x51a9 のリンケージから、差分の座標 (i16 の並び) を取り出す (3D では None)
        if self.three { return None; }
        let mut out = None;
        Self::each_linkage(b, &mut |typ, raw| {
            if typ != 0x51a9 || raw.len() < 8 { return false; }
            let words = u16le(raw, 4) as usize;
            if words as i64 * 2 > raw.len() as i64 - 8 || !words.is_multiple_of(2) { return false; }
            out = Some((0..words).map(|i| u16le(raw, 8 + i as u64 * 2) as u16 as i16).collect());
            true
        });
        out
    }
    fn verts(&self, r: &Rec, xf: Option<&Xf>) -> R<Vec<Xy>> {   // 折れ線・形の頂点の並びを座標に直して返す (差分があれば差分から)
        let b = self.rb(r);
        let n = u16le(b, 36) as u64;
        let end = Self::attr_offset(b);
        if 38 + n * self.stride > (if end >= 0 { end as u64 } else { b.len() as u64 }) { return er(E_VERTS); }
        let d = self.deltas(b);
        let mut pts = Vec::with_capacity(n as usize);
        for i in 0..n {
            let o = 38 + i * self.stride;
            let (mut x, mut y) = (i32mid(b, o), i32mid(b, o + 4));
            if let Some(d) = &d && d.len() as u64 >= (i + 1) * 2 { x += d[(i * 2) as usize] as f64 / 32767.0; y += d[(i * 2 + 1) as usize] as f64 / 32767.0; }
            pts.push(self.master(x, y, xf));
        }
        Ok(pts)
    }
    fn props(&self, r: &Rec, color_override: i32) -> P4 {   // 記録から属性 4 つ (画層・色・線種・太さ) を作る。color_override が 0 以上ならその色
        let sym = u16le(self.rb(r), 34);
        let color = if color_override >= 0 { color_override as u32 } else { sym >> 8 };
        [r.level as f64, color as f64, (sym & 7) as f64, ((sym >> 3) & 31) as f64]
    }
    fn fill_color(b: &[u8]) -> i32 {   // 型 0x0041 のリンケージから塗りの色の番号を取り出す (無ければ -1)
        let mut c = -1;
        Self::each_linkage(b, &mut |typ, raw| { if typ == 0x0041 && raw.len() >= 9 { c = raw[8] as i32; return true; } false });
        c
    }
    fn polyline(&mut self, pts: &[Xy], closed: bool, p: P4) { self.t.n(POLY); self.t.n(if closed { 1.0 } else { 0.0 }); self.t.pts(pts); self.t.p4(p); }   // 折れ線 (閉じる印・点・属性) を POLY の手順で書く

    fn element(&mut self, r: &Rec, xf: Option<&Xf>) -> R<()> {   // 記録 r の型ごとに図形の手順を書く (短すぎる記録は飛ばし、セル・文字の節などは何も出さない)
        if r.e - r.s < 36 { return Ok(()); }
        match r.typ {
            LINE_T => self.line(r, xf),
            LINE_STRING => { let v = self.verts(r, xf)?; let p = self.props(r, -1); self.polyline(&v, false, p); Ok(()) }
            BS_POLE => Ok(()),
            SHAPE => self.shape(r, xf),
            CURVE_T => { let v = self.verts(r, xf)?; let p = self.props(r, -1); self.t.n(CURVE); self.t.pts(&v); self.t.p4(p); Ok(()) }
            ELLIPSE_T | ARC => { let g = self.ellipse_geom(r, xf)?; let p = self.props(r, -1); self.t.n(ELLIPSE); self.t.ellipse(&g); self.t.p4(p); Ok(()) }
            TEXT_T => self.text(r, xf),
            CELL | TEXT_NODE | COMPLEX_CHAIN => Ok(()),
            _ => Ok(()),
        }
    }
    fn line(&mut self, r: &Rec, xf: Option<&Xf>) -> R<()> {   // 型 3 (線) を LINE か、2 点が同じなら POINT の手順にする
        let b = self.rb(r);
        let s = self.stride;
        if (b.len() as u64) < 36 + 2 * s { return er(E_SHORT); }
        let d = self.deltas(b);
        let dx = |i: usize| match &d { Some(d) if d.len() >= (i + 1) * 2 => d[i * 2] as f64 / 32767.0, _ => 0.0 };
        let dy = |i: usize| match &d { Some(d) if d.len() >= (i + 1) * 2 => d[i * 2 + 1] as f64 / 32767.0, _ => 0.0 };
        let p = self.master(i32mid(b, 36) + dx(0), i32mid(b, 40) + dy(0), xf);
        let q = self.master(i32mid(b, 36 + s) + dx(1), i32mid(b, 40 + s) + dy(1), xf);
        let pr = self.props(r, -1);
        if p.0 == q.0 && p.1 == q.1 { self.t.n(POINT); self.t.n(p.0); self.t.n(p.1); } else { self.t.n(LINE); self.t.n(p.0); self.t.n(p.1); self.t.n(q.0); self.t.n(q.1); }
        self.t.p4(pr);
        Ok(())
    }
    fn shape(&mut self, r: &Rec, xf: Option<&Xf>) -> R<()> {   // 型 6 (形) を閉じた折れ線にし、塗りがあれば塗りの手順も書く
        let pts = self.verts(r, xf)?;
        let b = self.rb(r);
        let fill = Self::fill_color(b);
        if fill >= 0 && u16le(b, 32) & 0x8000 == 0 { let p = self.props(r, fill); self.t.n(HATCH); self.t.pts(&pts); self.t.p4(p); }
        let p = self.props(r, -1);
        self.polyline(&pts, true, p);
        Ok(())
    }
    fn ellipse_geom(&self, r: &Rec, xf: Option<&Xf>) -> R<Geom> {   // 型 15 (楕円)・16 (円弧) の中心・長軸・短軸の向きと始点・掃引角を求める (共有セルの変換 xf があれば掛ける)
        let b = self.rb(r);
        let is_arc = r.typ == ARC;
        let base: u64 = if is_arc { 44 } else { 36 };
        let need = if self.three { if is_arc { 100 } else { 92 } } else if is_arc { 80 } else { 72 };
        if b.len() < need { return er(E_SHORT); }
        let prim = vax(b, base) * self.scale; let sec = vax(b, base + 8) * self.scale;
        let (mut ux, mut uy, mut vx, mut vy, c_off);
        if self.three {
            let ax = conjugate_axes(Self::quat_axes(b, base + 16));
            ux = prim * ax[0]; uy = prim * ax[1]; vx = sec * ax[2]; vy = sec * ax[3];
            c_off = base + 32;
        } else {
            let rot = i32mid(b, base + 16) / ANGLE_UNIT * PI / 180.0;
            ux = prim * cos(rot); uy = prim * sin(rot); vx = -sec * sin(rot); vy = sec * cos(rot);
            c_off = base + 20;
        }
        let c = self.master(vax(b, c_off), vax(b, c_off + 8), xf);
        if let Some(f) = xf {
            let nu = (f.a * ux + f.b * uy, f.c * ux + f.d * uy); let nv = (f.a * vx + f.b * vy, f.c * vx + f.d * vy);
            ux = nu.0; uy = nu.1; vx = nv.0; vy = nv.1;
        }
        let (mut start, mut sweep) = (0.0, 360.0);
        if is_arc {
            start = i32mid(b, 36) / ANGLE_UNIT;
            let se = i32mid(b, 40) as i32 as u32;
            let mag = (se & 0x7fffffff) as f64 / ANGLE_UNIT;
            sweep = if mag == 0.0 { 360.0 } else if se & 0x80000000 != 0 { -mag } else { mag };
        }
        Ok(Geom { c, ux, uy, vx, vy, start, sweep })
    }
    fn quat_axes(b: &[u8], o: u64) -> [f64; 4] {   // V7 3D の向きの 4 元数 (中端の並び) から、x・y 軸の向きの成分 [ux, uy, vx, vy] を求める (大きさが小さすぎれば単位の向き)
        let (mut w, mut x, mut y, mut z) = (i32mid(b, o), i32mid(b, o + 4), i32mid(b, o + 8), i32mid(b, o + 12));
        let n = hypot4(w, x, y, z);
        if !(n > 2147.483648) { return [1.0, 0.0, 0.0, 1.0]; }
        w /= n; x /= n; y /= n; z /= n;
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + z * w), 2.0 * (x * y - z * w), 1.0 - 2.0 * (x * x + z * z)]
    }
    fn text(&mut self, r: &Rec, xf: Option<&Xf>) -> R<()> {   // 型 17 (文字) の置き場・高さ・角度・幅の比を求めて TEXT の手順にする (共有セルの変換があれば高さと角度に掛ける)
        let b = self.rb(r);
        let off: usize = if self.three { 76 } else { 60 };
        if b.len() < off { return er(E_SHORT); }
        let n = b[off - 2] as usize;
        if off + n > b.len() { return er(E_TEXT); }
        let lm = i32mid(b, 38); let hm = i32mid(b, 42);
        let mut h = hm * self.scale * 6.0 / 1000.0;
        let (mut rot, o);
        if self.three {
            let ax = conjugate_axes(Self::quat_axes(b, 46));
            rot = text_angle(ax) * 180.0 / PI;
            o = self.master(i32mid(b, 62), i32mid(b, 66), xf);
        } else {
            rot = i32mid(b, 46) / ANGLE_UNIT;
            o = self.master(i32mid(b, 50), i32mid(b, 54), xf);
        }
        if let Some(f) = xf {
            let k = hypot(f.c, f.d);
            h *= if k == 0.0 || k.is_nan() { 1.0 } else { k };
            rot += atan2(f.c, f.a) * 180.0 / PI;
        }
        let pr = self.props(r, -1);
        self.t.n(TEXT); self.t.bytes(&b[off..off + n]);
        self.t.n(o.0); self.t.n(o.1); self.t.n(h); self.t.n(rot); self.t.n(if hm > 0.0 && lm > 0.0 { lm / hm } else { 1.0 });
        self.t.p4(pr);
        Ok(())
    }
    /**
     * 型 33 の寸法 (種類 1 = 長さ、53 = 引出線つきの注記)。描いたら true。3D の長さの寸法 (と向きの回った注記)・ほかの種類・結び付いた点 (点の旗の下の 1 ビット)
     * の座標が出せない寸法・範囲の足りない記録は false。値はふつうのリトルエンディアン
     */
    fn dimension(&mut self, r: &Rec) -> R<bool> {   // 寸法・引出線つきの注記の記録を描く (読み方が分かる形だけ。描いたら true)
        let b = self.rb(r);
        if b.len() < 136 { return Ok(false); }
        let end = Self::attr_offset(b);
        let end = if end >= 0 { end as usize } else { b.len() };
        let (kind, n) = (b[47], b[49] as usize);
        if (kind != 1 && kind != 53) || !(2..=64).contains(&n) || 136 + 20 * n > end { return Ok(false); }
        // 3D は、向き (+120 の四元数) が回っていない引出線つきの注記だけ描く。長さの寸法と回した向きは読み方が分からない
        if self.three && !(kind == 53 && b[124..136].iter().all(|&c| c == 0)) { return Ok(false); }
        let int = |o: usize| i32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64;
        let (mut pts, mut values) = (Vec::with_capacity(n), Vec::with_capacity(n));
        for k in 0..n {
            let q = 136 + 20 * k;
            if b[q + 18] & 1 != 0 {
                let Some(p) = self.attached(&b[q..q + 20]) else { return Ok(false); };
                pts.push(p);
            } else { pts.push(self.master(int(q), int(q + 4), None)); }
            values.push(int(q + 12) * self.scale);
        }
        let size = |k: usize| (int(72 + 4 * k) * self.scale).max(0.0);
        let (ext_off, ext_ext, gap, arrow_l) = (size(0), size(1), size(2), size(5));
        let arrow_w = if size(6) > 0.0 { size(6) } else { arrow_l / 3.0 };
        let props = self.props(r, -1);
        if kind == 53 {
            self.t.n(PROPS); self.t.p4(props);
            self.polyline(&pts, false, props);
            self.arrow_head(pts[0], pts[1], arrow_l, arrow_w, props);
            return Ok(true);
        }
        // 向き: 寸法線 = (1 つ目, 3 つ目)、補助線 = (2 つ目, 4 つ目)。最大の整数が 1
        let dir = |i: usize, j: usize| -> Option<Xy> {
            let (x, y) = (int(120 + 4 * i) / INT_UNIT, int(120 + 4 * j) / INT_UNIT);
            let l = hypot(x, y);
            (l > 1e-6).then(|| (x / l, y / l))
        };
        let (Some(mut xv), Some(yv)) = (dir(0, 2), dir(1, 3)) else { return Ok(false); };
        let dot = |a: Xy, v: Xy| a.0 * v.0 + a.1 * v.1;
        if dot((pts[n - 1].0 - pts[0].0, pts[n - 1].1 - pts[0].1), xv) < 0.0 { xv = (-xv.0, -xv.1); }
        let base: Xy = (pts[0].0 + yv.0 * values[0], pts[0].1 + yv.1 * values[0]);
        let on: Vec<Xy> = pts.iter().map(|p| { let t = dot((p.0 - base.0, p.1 - base.1), xv); (base.0 + xv.0 * t, base.1 + xv.1 * t) }).collect();
        self.t.n(PROPS); self.t.p4(props);
        for k in 0..n {
            let dy = dot((on[k].0 - pts[k].0, on[k].1 - pts[k].1), yv); let sg = if dy >= 0.0 { 1.0 } else { -1.0 };
            if dy.abs() <= ext_off { continue; }
            self.t.n(LINE);
            self.t.n(pts[k].0 + yv.0 * sg * ext_off); self.t.n(pts[k].1 + yv.1 * sg * ext_off);
            self.t.n(on[k].0 + yv.0 * sg * ext_ext); self.t.n(on[k].1 + yv.1 * sg * ext_ext);
            self.t.p4(props);
        }
        for k in 1..n {
            let (a, c) = (on[k - 1], on[k]);
            if hypot(c.0 - a.0, c.1 - a.1) < 1e-12 { continue; }
            self.t.n(LINE); self.t.n(a.0); self.t.n(a.1); self.t.n(c.0); self.t.n(c.1); self.t.p4(props);
            self.arrow_head(a, c, arrow_l, arrow_w, props);
            self.arrow_head(c, a, arrow_l, arrow_w, props);
        }
        // 文字列: 点の表の後の塊 ([語数][種類 0x20 以下]…) を飛ばした後の、NUL 終わりの並び
        let mut p = 136 + 20 * n;
        while p + 2 <= end && b[p] > 0 && b[p + 1] <= 0x20 && p + 2 * b[p] as usize <= end { p += 2 * b[p] as usize; }
        // 点の旗の 0x0800・0x0100 が 1 つにつき文字列 1 個をその点に付ける (点の順)。文字列は NUL 終わりですき間なく並び、
        // 詰め物は塊全体の後ろにだけあるので、旗の数だけ読んで残りは捨てる。数に足りなければ文字列は使わない
        let bits: Vec<usize> = (0..n).map(|k| (u16::from_le_bytes([b[136 + 20 * k + 18], b[136 + 20 * k + 19]]) & 0x0900).count_ones() as usize).collect();
        let total: usize = bits.iter().sum();
        let mut all: Vec<&[u8]> = Vec::new();
        while p < end && all.len() < total { let Some(l) = b[p..end].iter().position(|&c| c == 0) else { break }; all.push(&b[p..p + l]); p += l + 1; }
        let mut owned: Vec<Vec<&[u8]>> = vec![Vec::new(); n];   // 区間 (点の番号。1 から) ごと
        if all.len() == total {
            let mut next = all.into_iter();
            for k in 0..n { for _ in 0..bits[k] { if let Some(s) = next.next() { owned[k.max(1)].push(s); } } }
        }
        let th = int(60) * self.scale;
        if !(th > 0.0) { return Ok(true); }
        let mut ang = atan2(xv.1, xv.0);
        if ang > PI / 2.0 + 1e-9 || ang <= -PI / 2.0 + 1e-9 { ang += PI; }
        let up_n: Xy = (-sin(ang), cos(ang));
        let up = if dot(yv, up_n) < 0.0 { (-yv.0, -yv.1) } else { yv };
        let scale = vax(b, 36);
        let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
        // 区間ごとに文字を 1 つ (付いた文字列。無ければ測った長さ)
        for k in 1..n {
            let (a, c) = (on[k - 1], on[k]);
            let own: &[&[u8]] = &owned[k];
            // 値が 0 なら区間の中央。0 でなければ、前の補助線から文字の始まりまでの距離 (字の幅は見積もり)
            let (cx, cy) = if values[k] == 0.0 { ((a.0 + c.0) / 2.0, (a.1 + c.1) / 2.0) } else {
                let chars = own.first().map_or(6, |s| s.len());
                let back = dot((c.0 - a.0, c.1 - a.1), xv) < 0.0;   // 寸法線の向きと逆へ戻る区間は、前の点から今の点への向きに測る
                let t = (values[k] + th * 0.3 * chars as f64) * if back { -1.0 } else { 1.0 };
                (a.0 + xv.0 * t, a.1 + xv.1 * t)
            };
            let meas = dot((c.0 - a.0, c.1 - a.1), xv).abs() * scale;
            self.t.n(DIMTEXT);
            for v in [cx, cy, up.0, up.1, ang, th, gap, 0.0, meas, 0.0, own.len() as f64] { self.t.n(v); }
            for s in own { self.t.bytes(s); }
            self.t.p4(props);
        }
        Ok(true)
    }
    fn arrow_head(&mut self, tip: Xy, from: Xy, len: f64, wid: f64, p: P4) {   // 矢じり (先端・向き・長さ・幅) を塗りの三角形の手順にする
        let dx = tip.0 - from.0; let dy = tip.1 - from.1; let l = hypot(dx, dy);
        if !(len > 0.0) || !(l > 0.0) { return; }
        let ux = dx / l; let uy = dy / l; let bx = tip.0 - ux * len; let by = tip.1 - uy * len; let hw = wid / 2.0;
        self.t.n(HATCH); self.t.pts(&[tip, (bx - uy * hw, by + ux * hw), (bx + uy * hw, by - ux * hw)]); self.t.p4(p);
    }
    /** 寸法が結び付く図形 (線・折れ線・面) を、属性 0x7D2F の番号で引けるようにする。消した図形と共有セルの定義の中は使わない */
    fn collect_targets(&mut self, recs: &[Rec], end_index: &HashMap<usize, usize>) {   // 後で注記などが指せるように、線・連続線・面の頂点を番号ごとに控える
        let mut i = 1;
        while i < recs.len() {
            let r = recs[i];
            if !r.deleted && r.typ == SC_DEF { i = *end_index.get(&i).unwrap_or(&i) + 1; continue; }
            i += 1;
            if r.deleted || !matches!(r.typ, LINE_T | LINE_STRING | SHAPE) { continue; }
            let b = self.rb(&r);
            if b.len() < 38 { continue; }
            let mut id = None;
            Self::each_linkage(b, &mut |typ, raw| {
                if typ != 0x7D2F || raw.len() != 8 { return false; }
                id = Some(u32::from_le_bytes([raw[4], raw[5], raw[6], raw[7]]));
                true
            });
            let Some(id) = id else { continue; };
            let v = if r.typ == LINE_T {
                if b.len() < 52 { continue; }
                [36, 44].map(|o| self.master(i32mid(b, o), i32mid(b, o + 4), None)).to_vec()
            } else {
                let Ok(v) = self.verts(&r, None) else { continue; };
                v
            };
            match self.targets.entry(id) {
                Entry::Vacant(e) => { e.insert(Some(v)); }
                Entry::Occupied(mut e) => if e.get().as_ref() != Some(&v) { e.insert(None); }
            }
        }
    }
    /** 結び付いた点 (20 バイト: +0 図形の番号、+4 場所、+8 区間、+11 結び方) の座標。分からなければ None */
    fn attached(&self, q: &[u8]) -> Option<Xy> {   // 結び付けの指定 q から、控えた図形の上の点を引く (引けなければ None)
        let u = |o: usize| u32::from_le_bytes([q[o], q[o + 1], q[o + 2], q[o + 3]]);
        let (place, seg) = (u(4), u16::from_le_bytes([q[8], q[9]]) as usize);
        let v = self.targets.get(&u(0))?.as_ref()?;
        let along = |k: usize, t: f64| -> Option<Xy> {
            let (a, c) = (*v.get(k)?, *v.get(k + 1)?);
            Some((a.0 + (c.0 - a.0) * t, a.1 + (c.1 - a.1) * t))
        };
        match q[11] {
            1 if place == 0x0001_0000 => along(0, 0.5),
            1 => v.get(place as usize).copied(),
            6 if place <= 0x8000_0000 => along(seg, place as f64 / 2147483648.0),
            _ => None,
        }
    }
    fn fill_complex_shape(&mut self, i: usize, recs: &[Rec], xf: Option<&Xf>) -> R<()> {   // 型 14 (複合の形) の塗りの手順 (H7B…H7END) を作る。続く部品 (線・形・曲線・円弧) を点の並びにして集め、塗らない印があれば何も出さない
        let h = recs[i];
        let hb = self.rb(&h);
        let fill = Self::fill_color(hb);
        if fill < 0 || u16le(hb, 32) & 0x8000 != 0 { return Ok(()); }
        let want = u16le(hb, 38) as usize;
        let mut seg = Tape { t: Vec::new(), pool: Vec::new() };
        let (mut j, mut n) = (i + 1, 0usize);
        while j < recs.len() && n < want && recs[j].component {
            let c = recs[j];
            if c.typ == LINE_STRING || c.typ == SHAPE || c.typ == CURVE_T { let v = self.verts(&c, xf)?; seg.n(H7P); seg.pts(&v); }
            else if c.typ == LINE_T {
                let cb = self.rb(&c);
                let s = self.stride;
                let mut v = Vec::with_capacity(2);
                for o in [36, 36 + s] { v.push(self.master(i32mid(cb, o), i32mid(cb, o + 4), xf)); }
                seg.n(H7P); seg.pts(&v);
            } else if c.typ == ARC { let g = self.ellipse_geom(&c, xf)?; seg.n(H7E); seg.ellipse(&g); }
            j += 1; n += 1;
        }
        let p = self.props(&h, fill);
        self.t.n(H7B); self.t.p4(p);
        self.t.t.extend_from_slice(&seg.t);
        self.t.n(H7END);
        Ok(())
    }
    /** 型 27 と続く節点・極・重み。最後に読んだ記録の番号を返す */
    fn bspline_curve(&mut self, i: usize, recs: &[Rec], xf: Option<&Xf>) -> R<usize> {   // B スプライン曲線 (続く極・節点・重みの要素を集めて折れ線にする)。返すのは最後に使った要素の番号
        let h = recs[i];
        let b = self.rb(&h);
        if b.len() < 46 { return er(E_SHORT); }
        let order = (b[40] & 0x0f) as usize + 2; let pb = (b[40] & 0xf0) as u32; let num_poles = u16le(b, 42) as usize;
        let (mut knots, mut poles, mut weights): (Vec<f64>, Vec<Xy>, Vec<f64>) = (vec![], vec![], vec![]);
        let mut j = i + 1;
        while j < recs.len() {
            let c = recs[j];
            if c.typ == BS_KNOT { knots = Self::scalars(self.rb(&c)); }
            else if c.typ == BS_POLE { poles = self.verts(&c, xf)?; }
            else if c.typ == BS_WEIGHT { weights = Self::scalars(self.rb(&c)); }
            else { break; }
            j += 1;
        }
        if poles.len() != num_poles || num_poles < 2 { return er(E_POLES); }
        let closed = pb & 0x80 != 0; let rational = pb & 0x40 != 0 && weights.len() == poles.len();
        let p = self.props(&h, -1);
        self.t.n(PROPS); self.t.p4(p);
        if pb & 0x20 != 0 || pb & 0x10 == 0 { self.polyline(&poles, closed, p); }
        if pb & 0x10 != 0 {
            let e = eval_bspline(&poles, if rational { Some(&weights) } else { None }, order.min(poles.len()), &knots, closed);
            self.polyline(&e, closed, p);
        }
        Ok(j - 1)
    }
    fn scalars(b: &[u8]) -> Vec<f64> {   // 記録の付属データの前までの 4 バイトずつを、整数の上限で割った実数の並びにする
        let a = Self::attr_offset(b);
        let end = if a >= 0 { a as u64 } else { b.len() as u64 };
        let mut out = Vec::new();
        let mut o = 36u64;
        while o + 4 <= end { out.push(i32mid(b, o) / INT_UNIT); o += 4; }
        out
    }
    fn shared_cell_name(b: &[u8]) -> &[u8] {   // 型 34・35 の記録の先頭 164 から終端 0 までを名前として返す
        let mut e = 164;
        while e < b.len().min(180) && b[e] != 0 { e += 1; }
        if e <= 164 { &[] } else { &b[164..e] }
    }
    fn shared_cell_instance(&mut self, r: &Rec, defs: &HashMap<Vec<u8>, Vec<usize>>) -> R<()> {
        if self.sc_parts >= SC_PARTS_MAX { return Ok(()); }   // V8 と同じく、配置で展開する部品の数に上限を置く (手順の置き場が際限なく増えない)   // 型 35 (共有セルの配置) を、名前で見つけた定義の部品を行列と原点で変換しながら手順にする。定義が無い・行列が不正なら例外
        if self.three { return er(E_SC3D); }
        let b = self.rb(r);
        if b.len() < 164 { return er(E_SHORT); }
        let name = Self::shared_cell_name(b);
        let parts: Vec<Rec> = match defs.get(name) { Some(v) => v.iter().map(|&k| self.recs[k]).collect(), None => return Err(Er { code: E_NODEF, data: name.to_vec() }) };
        let m = [76u64, 84, 92, 100].map(|o| vax(b, o));
        if m.iter().any(|v| !v.is_finite() || v.abs() > 1e12) { return er(E_MATRIX); }
        let gi = |o: usize| i32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64;
        let o = self.master(gi(148), gi(152), None);
        let xf = Xf { ox: o.0, oy: o.1, a: m[0], b: m[1], c: m[2], d: m[3] };
        let mut i = 0;
        while i < parts.len() {
            let p = parts[i];
            self.sc_parts += 1;
            if self.sc_parts > SC_PARTS_MAX { break; }
            if !p.deleted {
                if p.typ == COMPLEX_SHAPE { self.fill_complex_shape(i, &parts, Some(&xf))?; }
                else if p.typ == BS_CURVE { i = self.bspline_curve(i, &parts, Some(&xf))?; }
                else { self.element(&p, Some(&xf))?; }
            }
            i += 1;
        }
        Ok(())
    }
    fn collect_shared_cells(&self) -> (HashMap<Vec<u8>, Vec<usize>>, HashMap<usize, usize>) {   // 型 34 (共有セルの定義) を集め、名前 → 部品の記録の番号の表と、定義の番号 → 最後の部品の番号の表を返す (壊れた並びは捨てる)
        let (mut map, mut end_index) = (HashMap::new(), HashMap::new());
        if self.three { return (map, end_index); }
        let recs = &self.recs;
        let mut i = 1;
        while i < recs.len() {
            let r = recs[i];
            if r.typ != SC_DEF || r.deleted || r.e - r.s < 164 { i += 1; continue; }
            let rb = self.rb(&r);
            let end = r.off + 38 + u16le(rb, 36) as usize * 2;
            let name = Self::shared_cell_name(rb).to_vec();
            let mut parts = Vec::new();
            let mut j = i + 1;
            while j < recs.len() && recs[j].off < end { parts.push(j); j += 1; }
            let bad = if j < recs.len() { recs[j].off != end } else { end != self.b.len() && end < recs[recs.len() - 1].off };
            if bad { i += 1; continue; }
            if !name.is_empty() { map.insert(name, parts); }
            end_index.insert(i, j - 1);
            i = j;   // i = j - 1 の後の i++
        }
        (map, end_index)
    }
    fn run(&mut self, limit_doc: f64) -> u32 {   // V7 全体を読み、設定 (単位・原点)・色の表・記録ごとの手順を Tape に出す。先頭が TCB でなければ E_NOTCB を返す
        let _ = limit_doc;
        self.three = self.b.first() == Some(&0xc8);
        self.stride = if self.three { 12 } else { 8 };
        self.scan();
        if self.recs.is_empty() || self.recs[0].typ != TCB { return E_NOTCB; }
        // 先頭の設定 (readSettings)
        self.scale = 1.0; self.origin = (0.0, 0.0);
        let t = self.rb(&self.recs[0].clone());
        let (mut u0, mut u1, mut has_unit) = (0.0, 0.0, 0.0);
        if t.len() < 1264 { self.t.note(1.0, N_TCB, 0.0); } else {
            let su = i32mid(t, 1112) as i32 as u32; let uor = i32mid(t, 1116) as i32 as u32;
            if su > 0 && uor > 0 { self.scale = 1.0 / (su as f64 * uor as f64); }
            self.origin = (vax(t, 1240) * self.scale, vax(t, 1248) * self.scale);
            u0 = t[1120] as f64; u1 = t[1121] as f64; has_unit = 1.0;
        }
        // 色の表 (後のものが勝つ)
        let mut colors: Option<usize> = None;
        for (k, r) in self.recs.iter().enumerate() { if !r.deleted && r.typ == GROUP_DATA && r.level == 1 && r.e - r.s >= 806 { colors = Some(k); } }
        if let Some(k) = colors {
            let r = self.rb(&self.recs[k].clone());
            let mut c = [0f64; 768];
            c[765] = r[38] as f64; c[766] = r[39] as f64; c[767] = r[40] as f64;
            for i in 0..255 { let o = 41 + i * 3; c[i * 3] = r[o] as f64; c[i * 3 + 1] = r[o + 1] as f64; c[i * 3 + 2] = r[o + 2] as f64; }
            self.t.n(COLORS); self.t.t.extend_from_slice(&c);
        }
        let (defs, end_index) = self.collect_shared_cells();
        let mut dims = 0.0;
        let recs = std::mem::take(&mut self.recs);
        self.recs = recs.clone();
        if !self.three && recs.iter().any(|r| !r.deleted && r.typ == DIMENSION) { self.collect_targets(&recs, &end_index); }
        let mut i = 1;
        while i < recs.len() {
            let r = recs[i];
            if r.deleted { i += 1; continue; }
            if r.typ == DIMENSION {   // 描けない寸法は、今までどおり数える
                self.t.begin(1.0, r.typ as f64, r.off as f64);
                match self.dimension(&r) { Ok(true) => {} Ok(false) => dims += 1.0, Err(e) => self.t.fail(&e, 0.0) }
                self.t.n(END);
                i += 1; continue;
            }
            let kind = if r.typ == SC_INST { 2.0 } else { 1.0 };
            if r.typ == SC_DEF { i = *end_index.get(&i).unwrap_or(&i) + 1; continue; }
            self.t.begin(kind, r.typ as f64, r.off as f64);
            let res = match r.typ {
                COMPLEX_SHAPE => self.fill_complex_shape(i, &recs, None),
                BS_CURVE => match self.bspline_curve(i, &recs, None) { Ok(j) => { i = j; Ok(()) } Err(e) => Err(e) },
                SC_INST => self.shared_cell_instance(&r, &defs),
                _ => self.element(&r, None),
            };
            if let Err(e) = res { self.t.fail(&e, 0.0); }
            self.t.n(END);
            i += 1;
        }
        self.t.n(INFO7); self.t.n(if self.three { 1.0 } else { 0.0 }); self.t.n(u0); self.t.n(u1); self.t.n(has_unit); self.t.n(dims);
        0
    }
}

/** de Boor の算法 (前の TS の DgnV7Reader.evalBspline)。JS の配列の外 (undefined) は NaN として読む */
fn eval_bspline(poles: &[Xy], weights: Option<&Vec<f64>>, order: usize, inner: &[f64], closed: bool) -> Vec<Xy> {   // B スプラインを折れ線の点にする (重みつき。closed は閉じた曲線)
    let deg = order - 1;
    let mut pp: Vec<[f64; 3]> = poles.iter().enumerate().map(|(i, p)| { let w = match weights { Some(w) => w[i], None => 1.0 }; [p.0 * w, p.1 * w, w] }).collect();
    let mut t: Vec<f64> = Vec::new();
    if closed {
        let n = poles.len();
        let base: Vec<f64> = if inner.len() + 1 == n { let mut v = vec![0.0]; v.extend_from_slice(inner); v.push(1.0); v } else { (0..=n).map(|i| i as f64 / n as f64).collect() };
        let deg_i = deg as i64; let ni = n as i64;
        for i in -deg_i..=ni + deg_i {
            let q = (i as f64 / n as f64).floor();
            let m = (i as f64 - q * n as f64) as usize;
            t.push(base.get(m).copied().unwrap_or(f64::NAN) + q);
        }
        let head: Vec<[f64; 3]> = pp[..deg].to_vec();
        pp.extend(head);
    } else {
        let n = poles.len(); let mid = n - order;
        let interior: Vec<f64> = if inner.len() == mid { inner.to_vec() } else { (0..mid).map(|i| (i + 1) as f64 / (mid + 1) as f64).collect() };
        t.extend(std::iter::repeat_n(0.0, order)); t.extend_from_slice(&interior); t.extend(std::iter::repeat_n(1.0, order));
    }
    let tt = |i: usize| t.get(i).copied().unwrap_or(f64::NAN);
    let lo = tt(deg); let hi = tt(pp.len());
    let steps = 4000usize.min(16usize.max(poles.len() * 16));
    let mut out = Vec::with_capacity(steps + 1);
    let mut d: Vec<[f64; 3]> = vec![[0.0; 3]; deg + 1];
    let (mut k, mut last) = (deg, f64::NAN);
    for s in 0..=steps {
        let u = lo + (hi - lo) * s as f64 / steps as f64;
        if !(u >= last) { k = deg; }   // 【変更】u が増える間は前の節点の番号から探す (結果は同じ)
        last = u;
        while k < pp.len() - 1 && u >= tt(k + 1) { k += 1; }
        for i in 0..=deg { d[i] = pp[k - deg + i]; }
        for r in 1..=deg {
            let mut i = deg;
            while i >= r {
                let l = tt(k - deg + i); let den = tt(k + 1 + i - r) - l;
                let a = if den > 0.0 { (u - l) / den } else { 0.0 };
                for c in 0..3 { d[i][c] = (1.0 - a) * d[i - 1][c] + a * d[i][c]; }
                i -= 1;
            }
        }
        out.push((d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]));
    }
    out
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn dgn7_read(data: *const u8, len: usize) -> u32 { unsafe {   // V7 の DGN (記録の連なり) を読む入口。結果の手順は OUT_F64 と RESULT に出す
    let b = bytes(data, len);
    let mut r = V7 { b, three: false, stride: 8, scale: 1.0, origin: (0.0, 0.0), recs: Vec::new(), t: Tape { t: Vec::new(), pool: Vec::new() }, targets: HashMap::new(), sc_parts: 0 };
    let st = r.run(0.0);
    crate::OUT_F64 = std::mem::take(&mut r.t.t);
    crate::set_result(std::mem::take(&mut r.t.pool));
    st
}}

// ---- V8 ----------------------------------------------------------------------------------------
/** 読むだけの複合文書 (readCompound) */
struct Cfb<'a> { u: &'a [u8], ss: u64, ms: f64, fat: Vec<u32>, mini_fat: Vec<u32>, mini: Vec<u8>, names: Vec<Vec<u16>>, files: HashMap<Vec<u16>, (u32, u32)>, cut: bool }
fn bad<T>(k: u32) -> R<T> { er(E_CFB + k) }   // 複合文書 (CFB) の k 番目の例外 (E_CFB + k) を作る
fn chain(start: u32, table: &[u32]) -> R<Vec<u32>> {   // FAT の鎖を start からたどって区画の番号の並びにする (表の外・輪になる鎖は例外)
    let mut out = Vec::new();
    let lim = table.len() + 1;
    let mut s = start;
    while s < 0xfffffffc {
        if s as usize >= table.len() || out.len() > lim { return bad(4); }
        out.push(s);
        s = table[s as usize];
    }
    Ok(out)
}
impl<'a> Cfb<'a> {
    fn sector(&self, n: u32) -> u64 { (n as u64 + 1) * self.ss }   // 区画の番号 n のファイルの先頭からの位置 ((n + 1) × 区画の大きさ)
    fn big(&self, start: u32, size: u64) -> R<Vec<u8>> {   // 通常の区画の鎖から size バイトを集める (満たなければ例外)
        let u = self.u;
        if size > u.len() as u64 { return bad(5); }
        let mut out = vec![0u8; size as usize];
        let mut at = 0u64;
        for s in chain(start, &self.fat)? {
            if at >= size { break; }
            let o = self.sector(s); let n = self.ss.min(size - at);
            if o + n > u.len() as u64 { return bad(6); }
            out[at as usize..(at + n) as usize].copy_from_slice(&u[o as usize..(o + n) as usize]);
            at += n;
        }
        if at < size { return bad(7); }
        Ok(out)
    }
    fn open(u: &'a [u8], difat_max: f64, tree_depth: f64) -> R<Cfb<'a>> {   // 複合文書 (CFB) の見出し・FAT・DIFAT・ミニ FAT・目次の木を読んで Cfb を作る
        if u.len() < 512 { return bad(0); }
        let ss = 1u64.wrapping_shl(u16le(u, 30) & 31) as i32 as i64;
        let ms = (1i32.wrapping_shl(u16le(u, 32) & 31)) as f64;
        if ss != 512 && ss != 4096 { return bad(1); }
        let mut c = Cfb { u, ss: ss as u64, ms, fat: Vec::new(), mini_fat: Vec::new(), mini: Vec::new(), names: Vec::new(), files: HashMap::new(), cut: false };
        let len = u.len() as u64;
        let n_fat_max = (len as f64 / ss as f64).ceil() as usize + 1;
        let mut fat_secs: Vec<u32> = Vec::new();
        let mut i = 0;
        while i < 109 && fat_secs.len() < n_fat_max { let v = u32le(u, 76 + i * 4); if v < 0xfffffffc { fat_secs.push(v); } i += 1; }
        let mut di = u32le(u, 68);
        let mut guard = 0f64;
        let mut seen = std::collections::HashSet::new();
        while di < 0xfffffffc && fat_secs.len() < n_fat_max && { let g = guard; guard += 1.0; g < difat_max } {
            if !seen.insert(di) { return bad(2); }
            let o = c.sector(di); let n = c.ss / 4 - 1;
            if o + c.ss > len { return bad(3); }
            let mut k = 0;
            while k < n && fat_secs.len() < n_fat_max { let v = u32le(u, o + k * 4); if v < 0xfffffffc { fat_secs.push(v); } k += 1; }
            di = u32le(u, o + n * 4);
        }
        let per = (c.ss / 4) as usize;
        let mut fat = vec![0xffffffffu32; fat_secs.len() * per];
        for (i, &s) in fat_secs.iter().enumerate() {
            let o = c.sector(s);
            if o + c.ss <= len { for k in 0..per { fat[i * per + k] = u32le(u, o + k as u64 * 4); } } else { c.cut = true; }
        }
        c.fat = fat;
        let dir_secs = chain(u32le(u, 48), &c.fat)?;
        if dir_secs.len() as u64 * c.ss > (len * 4).max(16 << 20) { return bad(4); }   // 【追加】目次だけがファイルより大きくなる形は壊れている
        let mut dir = vec![0u8; dir_secs.len() * c.ss as usize];
        for (i, &s) in dir_secs.iter().enumerate() {
            let o = c.sector(s);
            if o + c.ss <= len { let ssz = c.ss as usize; dir[i * ssz..(i + 1) * ssz].copy_from_slice(&u[o as usize..(o + c.ss) as usize]); } else { c.cut = true; }
        }
        let count = (dir.len() >> 7) as u64;
        let entry = |i: u64| {
            let o = i * 128;
            let name_len = u16le(&dir, o + 64) as u64;
            let name = if name_len >= 2 { utf16le(sub(&dir, o, o + name_len - 2)) } else { Vec::new() };
            (name, b8(&dir, o + 66), u32le(&dir, o + 68), u32le(&dir, o + 72), u32le(&dir, o + 76), u32le(&dir, o + 116), u32le(&dir, o + 120))
        };
        let root = entry(0);
        let first = u32le(u, 60);
        if first < 0xfffffffc {
            let n = chain(first, &c.fat)?.len() as u64;
            let bytes = c.big(first, n * c.ss)?;
            c.mini_fat = (0..bytes.len() / 4).map(|i| u32le(&bytes, i as u64 * 4)).collect();
        }
        if root.6 != 0 { c.mini = c.big(root.5, root.6 as u64)?; }
        // 目次の木をたどる (左・右・自分・子の順。見た項目には 2 度入らない)
        let mut visited = std::collections::HashSet::new();
        let max_depth = tree_depth * 64.0;
        // 手で積む: (項目, 前置き, 深さ, 段階)
        let mut stack: Vec<(u64, Rc<Vec<u16>>, f64, u8, Option<(Vec<u16>, u32, u32, u32, u32, u32, u32)>)> = Vec::new();
        if (root.4 as u64) < count { stack.push((root.4 as u64, Rc::new(Vec::new()), 0.0, 0, None)); }
        while let Some(top) = stack.last_mut() {
            let (i, depth) = (top.0, top.2);
            match top.3 {
                0 => {
                    if i >= count || depth > max_depth || visited.contains(&i) { stack.pop(); continue; }
                    visited.insert(i);
                    let e = entry(i);
                    top.3 = 1;
                    let left = e.2;
                    let prefix = top.1.clone();
                    top.4 = Some(e);
                    if (left as u64) < count { stack.push((left as u64, prefix, depth + 1.0, 0, None)); }
                }
                1 => {
                    top.3 = 2;
                    let right = top.4.as_ref().unwrap().3;
                    let prefix = top.1.clone();
                    if (right as u64) < count { stack.push((right as u64, prefix, depth + 1.0, 0, None)); }
                }
                2 => {
                    top.3 = 3;
                    let e = top.4.as_ref().unwrap();
                    let mut path: Vec<u16> = (*top.1).clone();
                    path.push(b'/' as u16);
                    path.extend_from_slice(&e.0);
                    let (typ, child, start, size) = (e.1, e.4, e.5, e.6);
                    if typ == 2 {
                        if !c.files.contains_key(&path) { c.names.push(path.clone()); }
                        c.files.insert(path, (start, size));
                    } else if typ == 1 && (child as u64) < count {
                        stack.push((child as u64, Rc::new(path), depth + 1.0, 0, None));
                    }
                }
                _ => { stack.pop(); }
            }
        }
        Ok(c)
    }
    fn read(&self, path: &[u16]) -> R<Option<Vec<u8>>> {   // 目次の path にある流れを読む。4096 バイト以上は通常の区画、未満はミニ流れから集める (無ければ None)
        let Some(&(start, size)) = self.files.get(path) else { return Ok(None); };
        if size >= 4096 { return self.big(start, size as u64).map(Some); }
        if size as usize > self.mini.len() { return bad(8); }
        let mut out = vec![0u8; size as usize];
        let ml = self.mini.len() as f64;
        let mut at = 0f64;
        let sz = size as f64;
        for s in chain(start, &self.mini_fat)? {
            if at >= sz { break; }
            let o = s as f64 * self.ms; let n = self.ms.min(sz - at);
            if o + n > ml { return bad(9); }
            // subarray (負は後ろから) と set (負の位置は RangeError)
            let rel = |x: f64| if x < 0.0 { (ml + x).max(0.0) } else { x.min(ml) };
            let (bs, be) = (rel(o), rel(o + n));
            if at < 0.0 { return er(E_SETOFF); }
            if be > bs {
                let (bs, be) = (bs as usize, be as usize);
                let a = at as usize;
                if a + (be - bs) > out.len() { return er(E_SETOFF); }
                out[a..a + (be - bs)].copy_from_slice(&self.mini[bs..be]);
            }
            at += n;
        }
        Ok(Some(out))
    }
}
fn units(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // Rust の文字列を UTF-16 の並びにする
fn starts(a: &[u16], p: &[u16]) -> bool { a.len() >= p.len() && &a[..p.len()] == p }   // a が p で始まるか

fn zlib(b: &[u8], off: u64, limit: usize) -> R<Vec<u8>> {   // 位置 off から zlib の流れを検査して展開する (上限 limit まで。見出しが不正なら例外)
    if !((b8(b, off) << 8) | b8(b, off + 1)).is_multiple_of(31) || (b8(b, off) & 0x0f) != 8 { return er(E_ZHEAD); }
    let start = ((off + 2).min(b.len() as u64)) as usize;
    match inflate(b, start, &[], limit) {
        Ok((v, _)) => Ok(v),
        Err(IE::Broken) => er(E_ZBROKEN),
        Err(IE::TooBig) => er(E_ZBIG),
    }
}
#[derive(Clone, Copy)]
struct Obj { typ: u32, role: u32, s: usize, e: usize, attr: u64 }   // V8 のページの中の物 1 つ (型・役・中身の範囲・属性)
/** 1 頁を展開してオブジェクトに分ける */
fn page_objects(stream: &[u8], t: &mut Tape, limit: usize) -> R<(Vec<u8>, Vec<Obj>)> {   // V8 の 1 ページを展開し、中身と、その中の要素の並びを返す
    if stream.len() < 16 { return Ok((Vec::new(), Vec::new())); }
    let n = u32le(stream, 0);
    if n == 0 || stream.len() == 16 { return Ok((Vec::new(), Vec::new())); }
    let b = zlib(stream, 16, limit)?;
    let mut out = Vec::new();
    let mut p = 0u64;
    let bl = b.len() as u64;
    for _ in 0..n {
        let r = p + 4;
        if r + 12 > bl { t.note(2.0, N_PAGE, 0.0); break; }
        let tf = u32le(&b, r); let words = u32le(&b, r + 4) as u64; let attr = u32le(&b, r + 8) as u64 * 2; let len = words * 2;
        if len < 12 || r + len > bl { t.note(2.0, N_OBJ, 0.0); break; }
        out.push(Obj { typ: tf & 0xffff, role: tf & 0x60000000, s: r as usize, e: (r + len) as usize, attr });
        p = r + len;
    }
    Ok((b, out))
}
fn sorted_pages(names: &[Vec<u16>], prefix: &[u16]) -> Vec<Vec<u16>> {   // prefix で始まり「/$数字」で終わる名前を、数字の順に並べて返す
    let mut v: Vec<(f64, Vec<u16>)> = Vec::new();
    for n in names {
        if !starts(n, prefix) { continue; }
        // /\/\$\d+$/
        let mut k = n.len();
        while k > 0 && (b'0' as u16..=b'9' as u16).contains(&n[k - 1]) { k -= 1; }
        if k == n.len() || k < 2 || n[k - 1] != b'$' as u16 || n[k - 2] != b'/' as u16 { continue; }
        let digits: String = n[k..].iter().map(|&c| c as u8 as char).collect();
        v.push((digits.parse::<f64>().unwrap_or(f64::NAN), n.clone()));
    }
    v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    v.into_iter().map(|x| x.1).collect()
}
/** eachLinkage (V8) */
fn each_linkage8(b: &[u8], attr: u64, f: &mut dyn FnMut(u32, u64, u64) -> bool) {   // V8 の要素に付いた属性を先頭から 1 つずつ f (番号, 位置, 長さ) に渡す (f が真を返せば止める)
    let mut p = attr;
    let bl = b.len() as u64;
    while p + 4 <= bl {
        let size = 2 * (b8(b, p) as u64 + 1);
        if size < 4 || p + size > bl { return; }
        if f(u16le(b, p + 2), p, size) { return; }
        p += size;
    }
}
fn name_linkage(b: &[u8], attr: u64) -> Option<Vec<u8>> {   // V8 のリンケージ 0x56d2 から名前のバイト列を取り出す
    let mut out = None;
    each_linkage8(b, attr, &mut |typ, p, _| {
        if typ != 0x56d2 { return false; }
        let bl = b.len() as u64;
        if p + 12 <= bl { let n = u32le(b, p + 8) as u64; if p + 12 + n <= bl { out = Some(b[(p + 12) as usize..(p + 12 + n) as usize].to_vec()); } }
        true
    });
    out
}
fn fill_linkage(b: &[u8], attr: u64) -> f64 {   // V8 のリンケージ 0x0041 から塗りの色を取り出す (無ければ -1)
    let mut c = -1.0;
    each_linkage8(b, attr, &mut |typ, p, size| { if typ == 0x0041 && size >= 12 { c = u32le(b, p + 8) as f64; return true; } false });
    c
}
const PROP_HIDDEN: u32 = 0x0080; const PROP_HOLE: u32 = 0x8000;
const LT_BY_LEVEL: u32 = 0x7fffffff; const LT_BY_CELL: u32 = 0x7ffffffe;   // 線種の番号の「レベルに従う」「セルに従う」
const BSPLINE_MAX_POLES: usize = 20000;   // これより制御点の多い曲線は制御点の折れ線のままにする
const BSPLINE_MAX_STEPS: usize = 100000;  // 1 本の曲線を分ける点の数の上限
const SURFACE_MAX_LINES: usize = 32;      // 曲面の 1 つの向きに引く線の本数の上限
const LT_MAX_DASHES: u64 = 1024;          // 線種の模様の区切りの数の上限
const EXT_TRIES: usize = 256;             // 拡張の色の表を探して展開を試す回数の上限
const EXT_BYTES: usize = 1 << 20;         // 拡張の色の表 1 つを展開する大きさの上限
const EXT_MAX_COLORS: usize = 65536;

/** 名前の付いた線種: 模様のある番号と、(番号, 尺度) に付けた通し番号 */
struct LineStyles { named: std::collections::HashSet<i32>, used: HashMap<(i32, u64), usize> }

/** 要素の属性 0x79f9 の線種の尺度 (+4 の一番下のビットが立つときの +8 の f64)。無い・数でない・0 以下なら 1 */
fn line_scale_linkage(b: &[u8], attr: u64) -> f64 {   // 線の属性の付け足し (0x79f9) から線種の尺度を読む (無ければ 1)
    let mut k = 1.0;
    each_linkage8(b, attr, &mut |typ, p, size| {
        if typ != 0x79f9 || size < 16 || u32le(b, p + 4) & 1 == 0 { return false; }
        if let Ok(v) = f64le(b, p + 8) && v.is_finite() && v > 0.0 { k = v; }
        true
    });
    k
}
/** t (0〜1) での基底の値 n 個。節点は両端を重ねたもの (長さは点の数 + 階数) */
fn bspline_basis(t: f64, k: usize, n: usize, u: &[f64]) -> Vec<f64> {   // B スプラインの基底関数の値 (t の位置、階数 k、節点の並び u)
    let span = (k - 1..n).rev().find(|&i| u[i] <= t && u[i] < u[i + 1]).unwrap_or(k - 1);
    let mut b = vec![0.0; n + k];
    b[span] = 1.0;
    for d in 1..k {
        for i in span.saturating_sub(d)..=span {
            let left = if u[i + d] > u[i] { (t - u[i]) / (u[i + d] - u[i]) * b[i] } else { 0.0 };
            let right = if u[i + d + 1] > u[i + 1] { (u[i + d + 1] - t) / (u[i + d + 1] - u[i + 1]) * b[i + 1] } else { 0.0 };
            b[i] = left + right;
        }
    }
    b.truncate(n);
    b
}
/** 節点ベクトル (長さは点の数 + 階数) のとおりに B スプライン (重みがあれば有理) の点を求める。節点の区間ごとに 16 等分 (1 次は端だけ) */
fn nurbs_points(p: &[Xy], w: Option<&[f64]>, k: usize, u: &[f64]) -> Vec<Xy> {   // 制御点・重み・節点から曲線の点の並びを作る
    let n = p.len(); let deg = k - 1;
    let spans: Vec<usize> = (deg..n).filter(|&i| u[i + 1] > u[i]).collect();
    let steps = if deg < 2 { 1 } else { (BSPLINE_MAX_STEPS / spans.len().max(1)).clamp(1, 16) };
    let mut out = Vec::with_capacity(spans.len() * steps + 1);
    let mut d = vec![(0.0, 0.0, 0.0); k];
    for (s, &i) in spans.iter().enumerate() {
        for j in (if s == 0 { 0 } else { 1 })..=steps {
            let x = u[i] + (u[i + 1] - u[i]) * j as f64 / steps as f64;
            for r in 0..k { let q = p[i - deg + r]; let wt = w.map_or(1.0, |w| w[i - deg + r]); d[r] = (q.0 * wt, q.1 * wt, wt); }
            for l in 1..k {
                for r in (l..k).rev() {
                    let lo = u[i - deg + r]; let den = u[i + 1 + r - l] - lo;
                    let a = if den > 0.0 { (x - lo) / den } else { 0.0 };
                    d[r] = (d[r - 1].0 * (1.0 - a) + d[r].0 * a, d[r - 1].1 * (1.0 - a) + d[r].1 * a, d[r - 1].2 * (1.0 - a) + d[r].2 * a);
                }
            }
            out.push((d[deg].0 / d[deg].2, d[deg].1 / d[deg].2));
        }
    }
    out
}
/** 型 95 の名前の表 (表の番号 7) と模様 (8) を集める */
#[derive(Default)]
struct LineTables { names: HashMap<i32, (u32, Vec<u8>)>, patterns: HashMap<u32, Vec<(f64, bool)>> }
impl LineTables {
    fn add(&mut self, b: &[u8]) {   // 定義の要素 b を読んで、線種の表に足す
        let bl = b.len() as u64;
        match u32le(b, 0x0c) {
            7 if bl >= 0x62 => {
                let mut e = 0x60u64;
                while e + 1 < bl && u16le(b, e) != 0 { e += 2; }
                let name: Vec<u16> = utf16le(sub(b, 0x60, e));
                self.names.insert(u32le(b, 0x5c) as i32, (u32le(b, 0x50), units_bytes(&name)));
            }
            8 if bl >= 0x19c => {
                let n = u32le(b, 0x198) as u64;
                if n == 0 || n > LT_MAX_DASHES || 0x19c + 48 * n > bl { return; }
                let seg: Option<Vec<(f64, bool)>> = (0..n).map(|i| { let o = 0x19c + 48 * i; f64le(b, o).ok().filter(|v| v.is_finite() && *v >= 0.0).map(|v| (v, u32le(b, o + 0x2c) & 1 != 0)) }).collect();
                if let Some(seg) = seg && seg.iter().map(|s| s.0).sum::<f64>() > 0.0 { self.patterns.insert(u32le(b, 0x10), seg); }
            }
            _ => {}
        }
    }
}
/** 色の表 (型 5、+0x0C が 1、長さ 868) を番号 0〜255 の順の R・G・B にする */
fn color_table(b: &[u8]) -> Vec<f64> {   // 色の表の記録から 256 色 (R・G・B を並べたもの) を作る
    let mut c = Vec::with_capacity(768);
    for n in 0..255usize { for k in 0..3 { c.push(b[0x25 + 3 * n + k] as f64); } }
    for k in 0..3 { c.push(b[0x22 + k] as f64); }
    c
}
/** 255 を超える色の表 (/Dgn^NmA/ の中の <ExtendedColors>)。並びの順が番号 (1 始まり)。読めない項目は R = -1 */
fn extended_colors(cf: &Cfb, limit: usize) -> Vec<[f64; 3]> {
    let pre = units("/Dgn^NmA/");
    let head: Vec<u8> = units_bytes(&units("<ExtendedColors>"));
    let mut tries = 0;
    for n in &cf.names {
        if !starts(n, &pre) { continue; }
        let Ok(Some(page)) = cf.read(n) else { continue; };
        if page.len() < 18 { continue; }
        let Ok(body) = zlib(&page, 16, limit) else { continue; };
        for at in 0..body.len().saturating_sub(1) {
            if body[at] != 0x78 || body[at + 1] != 0x9c { continue; }
            if tries >= EXT_TRIES { return Vec::new(); }
            tries += 1;
            let Ok((v, _)) = inflate(&body, at + 2, &[], EXT_BYTES) else { continue; };
            let v = v.strip_prefix(&[0xff, 0xfe]).unwrap_or(&v);
            if !v.starts_with(&head) { continue; }
            let text = String::from_utf16_lossy(&utf16le(v));
            return text.split("<Entry").skip(1).take(EXT_MAX_COLORS).map(|e| {
                let rgb = || -> Option<[f64; 3]> {
                    let e = e.split('>').next()?;
                    let v = e.split_once("Color=\"(")?.1.split_once(')')?.0;
                    let mut it = v.split(',').map(|x| x.trim().parse::<u8>().ok());
                    let c = [it.next()?? as f64, it.next()?? as f64, it.next()?? as f64];
                    if it.next().is_some() { return None; }
                    Some(c)
                };
                rgb().unwrap_or([-1.0, 0.0, 0.0])
            }).collect();
        }
    }
    Vec::new()
}

#[derive(Clone, Copy)]
struct Level { style: u32, weight: u32, color: u32 }   // V8 のレイヤの既定の見え方 (線種・太さ・色)
type Def = (Rc<Vec<u8>>, Vec<Obj>);   // セルの定義 (ページの中身と、その中の物)
struct Names { cache: HashMap<Vec<u8>, f64> }   // 名前のバイト列 → JS が付けた番号 の控え
impl Names {
    fn id(&mut self, raw: Option<Vec<u8>>) -> f64 {   // 名前のバイト列に番号を付ける (同じ名前は同じ番号。JS が文字にして比べる)。無ければ -1
        let Some(raw) = raw else { return -1.0; };
        if let Some(&v) = self.cache.get(&raw) { return v; }
        let v = unsafe { js_dgn_name(raw.as_ptr(), raw.len()) };
        self.cache.insert(raw, v);
        v
    }
}
#[derive(Clone, Copy)]
struct Xf8 { a: f64, b: f64, c: f64, d: f64, ox: f64, oy: f64 }   // V8 のセルの変換 (2×2 の行列と原点)

struct Mr<'d> {   // V8 の図形を手順にする作業の状態 (レイヤ・セルの定義・尺度・今の変換・入れ子の深さ・読み飛ばした数・上限)
    t: &'d mut Tape, levels: &'d HashMap<u32, Level>, defs: &'d HashMap<i64, Def>, names: &'d mut Names,
    scale: f64, origin: Xy, xf: Option<Xf8>, cell_sym: Option<[u32; 3]>, depth: f64, count: f64, fill_target: bool,
    lt: &'d mut LineStyles, lt_scale: f64, model_lt: f64, ext_len: u32, eaten: HashSet<usize>,
    sk_shared: f64, sk_dim: f64, sk_hidden: f64, sk_tags: f64, lim_depth: f64, lim_ents: f64,
}
impl<'d> Mr<'d> {
    fn pt(&self, b: &[u8], o: u64) -> R<Xy> {   // 位置 o の (x, y) を読み、変換と倍率・原点を掛けた座標にする
        let x = f64le(b, o)?; let y = f64le(b, o + 8)?;
        Ok(match &self.xf {
            Some(m) => (m.ox + (m.a * x + m.b * y) * self.scale, m.oy + (m.c * x + m.d * y) * self.scale),
            None => ((x - self.origin.0) * self.scale, (y - self.origin.1) * self.scale),
        })
    }
    fn vec(&self, x: f64, y: f64) -> Xy { match &self.xf { Some(m) => (m.a * x + m.b * y, m.c * x + m.d * y), None => (x, y) } }   // 向きだけの変換 (行列の掛け算) をかける
    fn xf_scale(&self) -> f64 { match &self.xf { Some(m) => hypot(m.a, m.c), None => 1.0 } }   // 変換 xf の拡大の倍率 (無ければ 1)
    // V8 の要素から属性 4 つ (画層・色・線種・太さ) を作る。色・太さは 0xFFFFFFFF なら画層から、0xFFFFFFFE なら共有セルの記号から取る。
    // 線種は 0x7FFFFFFF が画層、0x7FFFFFFE が共有セル、負の値が名前の付いた線種 (-1 は実線)
    fn props(&mut self, b: &[u8], color_index: Option<f64>) -> P4 {
        let lv = u32le(b, 0x0c);
        let level = self.levels.get(&lv);
        let mut style = u32le(b, 0x2c); let mut weight = u32le(b, 0x30) as f64;
        let mut color = match color_index { Some(c) => c, None => u32le(b, 0x34) as f64 };
        if let Some(cs) = &self.cell_sym {
            if style == LT_BY_CELL { style = cs[0]; }
            if weight == 4294967294.0 { weight = cs[1] as f64; }
            if color == 4294967294.0 { color = cs[2] as f64; }
        }
        if style == LT_BY_LEVEL { style = level.map_or(0, |l| l.style); }
        if weight == 4294967295.0 { weight = level.map_or(0.0, |l| l.weight as f64); }
        if color == 4294967295.0 { color = level.map_or(0.0, |l| l.color as f64); }
        if weight > 31.0 { weight = 0.0; }
        let style = self.line_style(style as i32);
        [lv as f64, color, style, weight]
    }
    /** 属性の線種の欄の値。0〜7 は標準の線種。名前の付いた線種 (模様のあるもの) は -(通し番号 + 1)。ほかは実線 (0) */
    fn line_style(&mut self, style: i32) -> f64 {   // 線種の番号を描く側の番号にする (名前の付いた線種は尺度ごとに表に足す)
        if (0..=7).contains(&style) { return style as f64; }
        if style >= -1 || !self.lt.named.contains(&style) { return 0.0; }
        let scale = self.scale * self.lt_scale * self.model_lt;
        let next = self.lt.used.len();
        let i = match self.lt.used.entry((style, scale.to_bits())) {
            std::collections::hash_map::Entry::Occupied(e) => *e.get(),
            std::collections::hash_map::Entry::Vacant(e) => {
                e.insert(next);
                self.t.t.extend_from_slice(&[LSTYLE, next as f64, style as f64, scale]);
                next
            }
        };
        -(i as f64 + 1.0)
    }
    fn poly(&mut self, pts: &[Xy], closed: bool, p: P4) { self.t.n(POLY); self.t.n(if closed { 1.0 } else { 0.0 }); self.t.pts(pts); self.t.p4(p); }   // 折れ線 (閉じる印・点・属性) を POLY の手順で書く
    fn vertices(&self, b: &[u8], three: bool) -> R<Vec<Xy>> {   // V8 の折れ線・形の頂点の並びを読んで座標にする
        let n = u32dv(b, 0x68)? as u64; let w: u64 = if three { 24 } else { 16 };
        if 0x70 + n * w > b.len() as u64 { return er(E_VERTS); }
        let mut pts = Vec::with_capacity(n as usize);
        for i in 0..n { pts.push(self.pt(b, 0x70 + i * w)?); }
        Ok(pts)
    }
    fn fill_loop(&mut self, b: &[u8], attr: u64, pts: &[Xy], in_cell: bool) {   // 塗りの輪の点を有限な点だけにして、塗りの手順 (FILL・HOLE) を書く
        let lp: Vec<Xy> = pts.iter().copied().filter(|p| p.0.is_finite() && p.1.is_finite()).collect();
        if lp.len() < 3 { return; }
        let hole = u32le(b, 0x28) & PROP_HOLE != 0;
        if hole && in_cell && self.fill_target { self.t.n(HOLE); self.t.pts(&lp); return; }
        let fill = fill_linkage(b, attr);
        if fill < 0.0 { return; }
        let ext = (256.0..4294967294.0).contains(&fill) && (fill as u32 >> 8) <= self.ext_len;
        let p = self.props(b, if fill < 256.0 || fill >= 4294967294.0 || ext { Some(fill) } else { None });
        let set = in_cell && !hole;
        self.t.n(FILL); self.t.n(if set { 1.0 } else { 0.0 }); self.t.pts(&lp); self.t.p4(p);
        if set { self.fill_target = true; }
    }
    fn element(&mut self, buf: &[u8], objs: &[Obj], i: usize) -> R<()> {   // V8 の要素 1 つを型ごとに手順にする。隠し・小さすぎるものは数えて飛ばす
        let o = objs[i];
        let b = &buf[o.s..o.e];
        let in_cell = o.role == 0x40000000 || self.depth > 0.0;
        if !in_cell { self.fill_target = false; }
        if b.len() < 0x68 { return Ok(()); }
        if o.typ != 34 && u32le(b, 0x28) & PROP_HIDDEN != 0 { self.sk_hidden += 1.0; return Ok(()); }
        self.lt_scale = line_scale_linkage(b, o.attr);
        if o.typ == 21 && self.eaten.remove(&o.s) { return Ok(()); }   // B スプラインの曲線か曲面として描いた制御点
        let three = u32le(b, 0x28) & 0x800 != 0; let w: u64 = if three { 24 } else { 16 };
        let bl = b.len() as u64;
        match o.typ {
            3 => {
                if bl < 0x68 + 2 * w { return er(E_SHORT); }
                let p = self.pt(b, 0x68)?; let q = self.pt(b, 0x68 + w)?; let pr = self.props(b, None);
                if p.0 == q.0 && p.1 == q.1 { self.t.n(POINT); self.t.n(p.0); self.t.n(p.1); } else { self.t.n(LINE); self.t.n(p.0); self.t.n(p.1); self.t.n(q.0); self.t.n(q.1); }
                self.t.p4(pr);
            }
            4 | 21 => { let v = self.vertices(b, three)?; let p = self.props(b, None); self.poly(&v, false, p); }
            6 => { let pts = self.vertices(b, three)?; self.fill_loop(b, o.attr, &pts, in_cell); let p = self.props(b, None); self.poly(&pts, true, p); }
            14 => self.complex_shape_fill(buf, objs, i, in_cell)?,
            11 => { let v = self.vertices(b, three)?; let p = self.props(b, None); self.t.n(CURVE); self.t.pts(&v); self.t.p4(p); }
            22 => {
                let p = self.props(b, None);
                self.t.n(PROPS); self.t.p4(p);
                for q in self.vertices(b, three)? { self.t.n(POINT); self.t.n(q.0); self.t.n(q.1); self.t.p4(p); }
            }
            15 | 16 => {
                let arc = o.typ == 16; let base: u64 = if arc { 0x78 } else { 0x68 };
                if bl < base + if three { 72 } else { 40 } { return er(E_SHORT); }
                let prim = f64le(b, base)? * self.scale; let sec = f64le(b, base + 8)? * self.scale;
                let (ax, c_off);
                if three { ax = conjugate_axes(quat_axes8(b, base + 16)?); c_off = base + 48; }
                else { let r = f64le(b, base + 16)?; ax = [cos(r), sin(r), -sin(r), cos(r)]; c_off = base + 24; }
                let start = if arc { f64le(b, 0x68)? * 180.0 / PI } else { 0.0 };
                let mut sweep = if arc { f64le(b, 0x70)? * 180.0 / PI } else { 360.0 };
                if sweep == 0.0 { sweep = 360.0; }
                let u = self.vec(prim * ax[0], prim * ax[1]); let v = self.vec(sec * ax[2], sec * ax[3]);
                let c = self.pt(b, c_off)?;
                if !arc && sweep.abs() >= 360.0 {
                    let mut ring = Vec::with_capacity(72);
                    for k in 0..72 { let t = k as f64 * PI / 36.0; ring.push((c.0 + u.0 * cos(t) + v.0 * sin(t), c.1 + u.1 * cos(t) + v.1 * sin(t))); }
                    self.fill_loop(b, o.attr, &ring, in_cell);
                }
                let p = self.props(b, None);
                self.t.n(ELLIPSE); self.t.ellipse(&Geom { c, ux: u.0, uy: u.1, vx: v.0, vy: v.1, start, sweep }); self.t.p4(p);
            }
            17 => {
                let edit: u64 = if three { 0xc8 } else { 0xa8 }; let start = edit + 2; let n = u16le(b, 0x6e) as u64;
                if start + n > bl { return er(E_TEXT); }
                let wm = f64le(b, 0x70)?; let hm = f64le(b, 0x78)?;
                let k = match &self.xf { Some(m) => hypot(m.b, m.d), None => 1.0 };
                let h = hm * 6.0 / 1000.0 * self.scale * k;
                let rot = (if three { text_angle(conjugate_axes(quat_axes8(b, 0x90)?)) } else { f64le(b, 0x90)? }) + match &self.xf { Some(m) => atan2(m.c, m.a), None => 0.0 };
                let p = self.pt(b, if three { 0xb0 } else { 0x98 })?;
                let pr = self.props(b, None);
                self.t.n(TEXT); self.t.bytes(&b[start as usize..(start + n) as usize]);
                self.t.n(p.0); self.t.n(p.1); self.t.n(h); self.t.n(rot); self.t.n(if hm > 0.0 && wm > 0.0 { wm / hm } else { 1.0 });
                self.t.p4(pr);
            }
            23 => if three { self.cylinder(b)?; },
            24 => self.surface(buf, objs, i)?,
            27 => self.bspline(buf, objs, i)?,
            34 => {}
            35 => self.shared_cell(buf, &o)?,
            33 => { if !self.dimension(b, o.attr)? { self.sk_dim += 1.0; } }
            36 => self.sk_dim += 1.0,
            37 => self.tag(b, three)?,
            105 => self.mesh(buf, objs, i)?,
            _ => {}
        }
        Ok(())
    }
    /**
     * 型 27 (B スプラインの見出し) と続く部品 (26 節点・28 重み・21 制御点) を曲線の点にする。節点や重みが決まりに合わないときは
     * 何もしないので、後で型 21 が制御点の折れ線になる
     */
    fn bspline(&mut self, buf: &[u8], objs: &[Obj], i: usize) -> R<()> {   // B スプライン曲線の図形を、続く節点・重み・制御点の要素と合わせて描く
        let o = objs[i]; let h = &buf[o.s..o.e];
        if h.len() < 0x78 { return Ok(()); }
        let k = (b8(h, 0x6c) & 0x0f) as usize + 2; let rational = b8(h, 0x6c) & 0x80 != 0;
        let n = u32le(h, 0x70) as usize; let inner = u32le(h, 0x74) as usize;
        let (mut knots, mut weights, mut poles) = (None, None, None);
        for c in objs.iter().skip(i + 1).take(3) {
            if c.role != 0x40000000 { break; }
            match c.typ { 26 => knots = Some(*c), 28 => weights = Some(*c), 21 => { poles = Some(*c); break; } _ => break }
        }
        let Some(pc) = poles else { return Ok(()); };
        let pb = &buf[pc.s..pc.e];
        if pb.len() < 0x70 || u32le(pb, 0x28) & PROP_HIDDEN != 0 || n < 2 || n < k || n > BSPLINE_MAX_POLES || u32le(pb, 0x68) as usize != n { return Ok(()); }
        // 値の並び (+0x20 から属性の手前まで f64)
        let scalars = |c: Obj| -> Option<Vec<f64>> {
            let b = &buf[c.s..c.e];
            let end = c.attr.min(b.len() as u64);
            if end < 0x20 || (end - 0x20) / 8 > 2 * BSPLINE_MAX_POLES as u64 { return None; }
            (0..(end - 0x20) / 8).map(|j| f64le(b, 0x20 + j * 8).ok()).collect()
        };
        let knots = match knots {
            Some(c) => {
                let Some(v) = scalars(c) else { return Ok(()); };
                if v.len() == n + k { v }
                else if v.len() == inner && inner == n - k { let mut u = vec![0.0; k]; u.extend(v); u.extend(std::iter::repeat_n(1.0, k)); u }
                else { return Ok(()); }
            }
            None => {
                if inner != 0 { return Ok(()); }
                let spans = n - k + 1;
                let mut u = vec![0.0; k];
                u.extend((1..spans).map(|j| j as f64 / spans as f64));
                u.extend(std::iter::repeat_n(1.0, k));
                u
            }
        };
        if knots.iter().any(|v| !v.is_finite()) || knots.windows(2).any(|w| w[1] < w[0]) || !(knots[n] > knots[k - 1]) { return Ok(()); }
        let weights = if rational {
            let Some(w) = weights.and_then(scalars) else { return Ok(()); };
            if w.len() != n || w.iter().any(|v| !v.is_finite() || !(*v > 0.0)) { return Ok(()); }
            Some(w)
        } else { None };
        let w3 = u32le(pb, 0x28) & 0x800 != 0;
        let pts = self.vertices(pb, w3)?;
        let curve = nurbs_points(&pts, weights.as_deref(), k, &knots);
        let p = self.props(h, None);
        self.poly(&curve, false, p);
        self.eaten.insert(pc.s);
        Ok(())
    }
    /**
     * 型 23 (円柱・円錐、3D)。端の円の面の軸は四元数の共役で回した X・Y。2 つの端の円を XY に投影して描き (真横から見た円は線分)、
     * 投影した軸に直角な向きのいちばん外の点を結ぶ 2 本を足す (側面の線の出し方は推測)
     */
    fn cylinder(&mut self, b: &[u8]) -> R<()> {   // 円柱 (円すい) の図形を描く。向きは四元数
        if b.len() < 0xd0 { return Ok(()); }
        let q = [f64le(b, 0x70)?, f64le(b, 0x78)?, f64le(b, 0x80)?, f64le(b, 0x88)?];
        let len = q.iter().map(|v| v * v).sum::<f64>().sqrt();
        if !(len > 0.0 && len.is_finite()) { return Ok(()); }
        let [w, x, y, z] = q.map(|v| v / len);
        let ax: Xy = (1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - w * z));
        let ay: Xy = (2.0 * (x * y + w * z), 1.0 - 2.0 * (x * x + z * z));
        let radii = [f64le(b, 0xa8)?, f64le(b, 0xc8)?];
        if radii.iter().any(|r| !(r.is_finite() && *r >= 0.0)) { return Ok(()); }
        let ends = [self.pt(b, 0x90)?, self.pt(b, 0xb0)?];
        if ends.iter().any(|c| !(c.0.is_finite() && c.1.is_finite())) { return Ok(()); }
        let axes = radii.map(|r| { let r = r * self.scale; (self.vec(r * ax.0, r * ax.1), self.vec(r * ay.0, r * ay.1)) });
        let p = self.props(b, None);
        // 向き d でいちばん外の点 (半径が 0 なら中心)
        let outer = |c: Xy, (u, v): (Xy, Xy), d: Xy| -> Xy {
            let (a, e) = (u.0 * d.0 + u.1 * d.1, v.0 * d.0 + v.1 * d.1);
            let l = hypot(a, e);
            if l > 0.0 { (c.0 + (u.0 * a + v.0 * e) / l, c.1 + (u.1 * a + v.1 * e) / l) } else { c }
        };
        for (c, (u, v)) in ends.into_iter().zip(axes) {
            let big = hypot(u.0, u.1).max(hypot(v.0, v.1));
            if !(big > 0.0) { continue; }
            if (u.0 * v.1 - u.1 * v.0).abs() > 1e-6 * big * big {
                self.t.n(ELLIPSE); self.t.ellipse(&Geom { c, ux: u.0, uy: u.1, vx: v.0, vy: v.1, start: 0.0, sweep: 360.0 }); self.t.p4(p);
            } else {   // 真横から見た円は線分
                let d = if hypot(u.0, u.1) >= hypot(v.0, v.1) { u } else { v };
                let (s0, s1) = (outer(c, (u, v), d), outer(c, (u, v), (-d.0, -d.1)));
                self.poly(&[s0, s1], false, p);
            }
        }
        let d = (ends[1].0 - ends[0].0, ends[1].1 - ends[0].1);
        let l = hypot(d.0, d.1);
        let big = axes.iter().map(|(u, v)| hypot(u.0, u.1).max(hypot(v.0, v.1))).fold(0.0, f64::max);
        if l > 1e-6 * big && l > 0.0 {
            for n in [(-d.1 / l, d.0 / l), (d.1 / l, -d.0 / l)] {
                let (a, e) = (outer(ends[0], axes[0], n), outer(ends[1], axes[1], n));
                self.poly(&[a, e], false, p);
            }
        }
        Ok(())
    }
    /**
     * 型 24 (B スプライン曲面)。続く部品は 行ごとの 型 21 (制御点)・型 28 (重み、有理のときだけ)。4 辺と、表示用の本数で等間隔の
     * 中の線を描く (中の線の出し方は推測)。節点のある曲面・並びが合わないものは何もしない (型 21 が折れ線になる)
     */
    fn surface(&mut self, buf: &[u8], objs: &[Obj], i: usize) -> R<()> {   // B スプライン曲面を、制御点の行と列の線で描く
        let o = objs[i]; let h = &buf[o.s..o.e];
        if h.len() < 0x8c { return Ok(()); }
        let (ku, kv) = ((b8(h, 0x6c) & 0x0f) as usize + 2, (b8(h, 0x7c) & 0x0f) as usize + 2);
        let rational = (b8(h, 0x6c) | b8(h, 0x7c)) & 0x80 != 0;
        let (nu, nv) = (u32le(h, 0x70) as usize, u32le(h, 0x80) as usize);
        if u32le(h, 0x74) != 0 || u32le(h, 0x84) != 0 || nu < 2 || nv < 2 || nu < ku || nv < kv || nu.saturating_mul(nv) > BSPLINE_MAX_POLES { return Ok(()); }
        let (mut rows, mut used, mut j) = (Vec::with_capacity(nv), Vec::with_capacity(nv), i + 1);
        while rows.len() < nv {
            let Some(&pc) = objs.get(j) else { return Ok(()); };
            let pb = &buf[pc.s..pc.e];
            if pc.role != 0x40000000 || pc.typ != 21 || pb.len() < 0x70 || u32le(pb, 0x28) & PROP_HIDDEN != 0 || u32le(pb, 0x68) as usize != nu { return Ok(()); }
            let pts = self.vertices(pb, u32le(pb, 0x28) & 0x800 != 0)?;
            j += 1;
            let mut weights = vec![1.0; nu];
            if rational {
                let Some(&wc) = objs.get(j) else { return Ok(()); };
                let wb = &buf[wc.s..wc.e];
                let end = wc.attr.min(wb.len() as u64);
                if wc.role != 0x40000000 || wc.typ != 28 || end < 0x20 + 8 * nu as u64 { return Ok(()); }
                for (k, w) in weights.iter_mut().enumerate() {
                    *w = f64le(wb, 0x20 + 8 * k as u64)?;
                    if !(w.is_finite() && *w > 0.0) { return Ok(()); }
                }
                j += 1;
            }
            used.push(pc.s);
            rows.push((pts, weights));
        }
        let clamped = |n: usize, k: usize| -> Vec<f64> {
            let spans = n - k + 1;
            let mut u = vec![0.0; k];
            u.extend((1..spans).map(|j| j as f64 / spans as f64));
            u.extend(std::iter::repeat_n(1.0, k));
            u
        };
        let (knots_u, knots_v) = (clamped(nu, ku), clamped(nv, kv));
        let p = self.props(h, None);
        // 片方の値を決めると、残りの向きの曲線になる: 制御点は Σ(基底 × 重み × 点) ÷ Σ(基底 × 重み)、重みは Σ(基底 × 重み)
        for along_u in [true, false] {
            let lines = (u32le(h, if along_u { 0x88 } else { 0x78 }) as usize).clamp(2, SURFACE_MAX_LINES);
            let (fixed_n, fixed_k, fixed_knots, n) = if along_u { (nv, kv, &knots_v, nu) } else { (nu, ku, &knots_u, nv) };
            for line in 0..lines {
                let basis = bspline_basis(line as f64 / (lines - 1) as f64, fixed_k, fixed_n, fixed_knots);
                let (mut poles, mut weights) = (Vec::with_capacity(n), Vec::with_capacity(n));
                for a in 0..n {
                    let (mut x, mut y, mut w) = (0.0, 0.0, 0.0);
                    for (first, value) in basis.iter().enumerate().filter(|(_, v)| **v != 0.0) {
                        let (pts, ws) = if along_u { (&rows[first].0, &rows[first].1) } else { (&rows[a].0, &rows[a].1) };
                        let at = if along_u { a } else { first };
                        let m = value * ws[at];
                        x += m * pts[at].0; y += m * pts[at].1; w += m;
                    }
                    poles.push((x / w, y / w)); weights.push(w);
                }
                let curve = nurbs_points(&poles, Some(&weights), if along_u { ku } else { kv }, if along_u { &knots_u } else { &knots_v });
                self.poly(&curve, false, p);
            }
        }
        self.eaten.extend(used);
        Ok(())
    }
    fn complex_shape_fill(&mut self, buf: &[u8], objs: &[Obj], i: usize, in_cell: bool) -> R<()> {   // V8 の複合の形 (型 14) の塗りの輪を、続く部品 (線・折れ線) の点から作って塗る
        let o = objs[i]; let ob = &buf[o.s..o.e];
        let hole = u32le(ob, 0x28) & PROP_HOLE != 0;
        if !hole && fill_linkage(ob, o.attr) < 0.0 { return Ok(()); }
        if hole && !(in_cell && self.fill_target) && fill_linkage(ob, o.attr) < 0.0 { return Ok(()); }
        let n = u32le(ob, 0x68) as u64;
        let mut pts: Vec<Xy> = Vec::new();
        let mut j = i + 1;
        while j < objs.len() && (j as u64) <= i as u64 + n && objs[j].role == 0x40000000 {
            let c = objs[j]; let b = &buf[c.s..c.e];
            if b.len() < 0x70 { return Ok(()); }
            let three = u32le(b, 0x28) & 0x800 != 0; let w: u64 = if three { 24 } else { 16 };
            if c.typ == 3 && b.len() as u64 >= 0x68 + 2 * w { pts.push(self.pt(b, 0x68)?); pts.push(self.pt(b, 0x68 + w)?); }
            else if c.typ == 4 { pts.extend(self.vertices(b, three)?); }
            else { return Ok(()); }
            j += 1;
        }
        self.fill_loop(ob, o.attr, &pts, in_cell);
        Ok(())
    }
    fn shared_cell(&mut self, buf: &[u8], o: &Obj) -> R<()> {   // V8 の共有セルの配置を、定義の部品を行列と原点で変換しながら手順にする (深さ・数の上限を超えたら数えて飛ばす)
        let b = &buf[o.s..o.e];
        let id = self.names.id(name_linkage(b, o.attr));
        let defs = self.defs;
        let def = defs.get(&(id as i64)).filter(|_| id >= 0.0);
        let def = match def { Some(d) if !(o.attr < 0xa0 + 72 + 24 || o.attr > b.len() as u64) => d, _ => { self.sk_shared += 1.0; return Ok(()); } };
        if self.depth >= self.lim_depth || self.count >= self.lim_ents { self.sk_shared += 1.0; return Ok(()); }
        let r = [0u64, 1, 3, 4].map(|i| f64le(b, 0xa0 + i * 8));
        let mut rv = [0f64; 4];
        for k in 0..4 { rv[k] = match &r[k] { Ok(v) => *v, Err(_) => return er(E_DV) }; }
        if !rv.iter().all(|v| v.is_finite()) { self.sk_shared += 1.0; return Ok(()); }
        let at = self.pt(b, o.attr - 24)?;
        let saved = self.xf; let saved_sym = self.cell_sym;
        let lin = |x: f64, y: f64| -> Xy { match &saved { Some(s) => (s.a * x + s.b * y, s.c * x + s.d * y), None => (x, y) } };
        let c0 = lin(rv[0], rv[2]); let c1 = lin(rv[1], rv[3]);
        self.xf = Some(Xf8 { a: c0.0, c: c0.1, b: c1.0, d: c1.1, ox: at.0, oy: at.1 });
        self.cell_sym = Some([u32le(b, 0x2c), u32le(b, 0x30), u32le(b, 0x34)]);
        self.depth += 1.0;
        let (pbuf, parts) = (def.0.clone(), &def.1);
        for i in 0..parts.len() {
            self.t.begin(4.0, id, 0.0);
            if let Err(e) = self.element(&pbuf, parts, i) { self.t.fail(&e, 0.0); }
            self.t.n(END);
            self.count += 1.0;
        }
        self.depth -= 1.0;
        self.xf = saved; self.cell_sym = saved_sym;
        Ok(())
    }
    fn arrow_head(&mut self, tip: Xy, from: Xy, len: f64, wid: f64, p: P4) {   // 矢じり (先端・向き・長さ・幅) を塗りの三角形の手順にする
        let dx = tip.0 - from.0; let dy = tip.1 - from.1; let l = hypot(dx, dy);
        if !(len > 0.0) || !(l > 0.0) { return; }
        let ux = dx / l; let uy = dy / l; let bx = tip.0 - ux * len; let by = tip.1 - uy * len; let hw = wid / 2.0;
        self.t.n(HATCH); self.t.pts(&[tip, (bx - uy * hw, by + ux * hw), (bx + uy * hw, by - ux * hw)]); self.t.p4(p);
    }
    fn dimension(&mut self, b: &[u8], attr: u64) -> R<bool> {   // V8 の寸法 (線形・半径などの印のもの) を点・矢じり・文字の手順にする。読めなければ false を返し通常の要素として扱わせる
        if b.len() <= 0x85 { return Ok(false); }   // 種類 (b[0x85]) が undefined
        let kind = b8(b, 0x85); let n = b8(b, 0x87) as u64;
        if kind != 1 && kind != 0x35 { return Ok(false); }
        if b.len() <= 0x87 {   // 点の数 (b[0x87]) が undefined: JS は点を読まずに属性を求め、0xe8 を DataView で読んで RangeError
            let props = self.props(b, None);
            self.t.n(PROPS); self.t.p4(props);
            return er(E_DV);
        }
        if (kind != 1 && kind != 0x35) || !(2..=64).contains(&n) || 0x130 + n * 0x30 > attr { return Ok(false); }
        let mut pts: Vec<Xy> = Vec::new(); let mut vals: Vec<[f64; 2]> = Vec::new();
        for k in 0..n {
            let q = 0x130 + k * 0x30; let p = self.pt(b, q)?;
            let v = [f64le(b, q + 0x18)?, f64le(b, q + 0x20)?];
            if !p.0.is_finite() || !p.1.is_finite() || !v.iter().all(|x| x.is_finite()) { return Ok(false); }
            pts.push(p); vals.push(v);
        }
        let props = self.props(b, None);
        self.t.n(PROPS); self.t.p4(props);
        let u = |s: &Self, off: u64| -> R<f64> { let v = f64le(b, off)? * s.scale * s.xf_scale(); Ok(if v.is_finite() && v > 0.0 { v } else { 0.0 }) };
        let arrow_l = u(self, 0xe8)?; let aw = u(self, 0xf0)?; let arrow_w = if aw != 0.0 { aw } else { arrow_l / 3.0 };
        if kind == 0x35 {
            self.poly(&pts, false, props);
            self.arrow_head(pts[0], pts[1], arrow_l, arrow_w, props);
            return Ok(true);
        }
        let n = n as usize;
        let (w, x, y, z) = (f64le(b, 0x110)?, f64le(b, 0x118)?, f64le(b, 0x120)?, f64le(b, 0x128)?);
        let sq = w * w + x * x + y * y + z * z;
        let (mut xv, mut yv);
        if (sq - 1.0).abs() < 1e-6 { xv = self.vec(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w)); yv = self.vec(2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z)); }
        else if (sq - 2.0).abs() < 1e-6 { xv = self.vec(w, y); yv = self.vec(x, z); }
        else { return Ok(false); }
        let xl = hypot(xv.0, xv.1); let yl = hypot(yv.0, yv.1);
        if !(xl > 1e-12) || !(yl > 1e-12) { return Ok(false); }
        xv.0 /= xl; xv.1 /= xl; yv.0 /= yl; yv.1 /= yl;
        if (pts[n - 1].0 - pts[0].0) * xv.0 + (pts[n - 1].1 - pts[0].1) * xv.1 < 0.0 { xv.0 = -xv.0; xv.1 = -xv.1; }
        let s = self.scale * self.xf_scale(); let h = vals[0][0] * s;
        let dot = |a: Xy, v: Xy| a.0 * v.0 + a.1 * v.1;
        let base: Xy = (pts[0].0 + yv.0 * h, pts[0].1 + yv.1 * h);
        let on: Vec<Xy> = pts.iter().map(|p| { let t = dot((p.0 - base.0, p.1 - base.1), xv); (base.0 + xv.0 * t, base.1 + xv.1 * t) }).collect();
        let ext_off = u(self, 0xc0)?; let ext_ext = u(self, 0xc8)?;
        for k in 0..n {
            let dy = dot((on[k].0 - pts[k].0, on[k].1 - pts[k].1), yv); let sg = if dy >= 0.0 { 1.0 } else { -1.0 };
            if dy.abs() <= ext_off { continue; }
            self.t.n(LINE);
            self.t.n(pts[k].0 + yv.0 * sg * ext_off); self.t.n(pts[k].1 + yv.1 * sg * ext_off);
            self.t.n(on[k].0 + yv.0 * sg * ext_ext); self.t.n(on[k].1 + yv.1 * sg * ext_ext);
            self.t.p4(props);
        }
        for k in 1..n {
            let a = on[k - 1]; let c = on[k];
            if hypot(c.0 - a.0, c.1 - a.1) < 1e-12 { continue; }
            self.t.n(LINE); self.t.n(a.0); self.t.n(a.1); self.t.n(c.0); self.t.n(c.1); self.t.p4(props);
            self.arrow_head(a, c, arrow_l, arrow_w, props);
            self.arrow_head(c, a, arrow_l, arrow_w, props);
        }
        // 文字 (dimTexts の切れ目を求め、文字にするのは JS)
        let mut runs: Vec<(u64, u64)> = Vec::new();
        each_linkage8(b, attr, &mut |typ, p, size| {
            if typ == 0x56de && size > 71 && u32le(b, p + 4) == 5 {
                let mut q = p + 70;
                if b8(b, q) == 0xff && b8(b, q + 1) == 0xfd { q += 2; while q + 1 < p + size && (b8(b, q) != 0 || b8(b, q + 1) != 0) { q += 2; } }
                else { while q < p + size && b8(b, q) != 0 { q += 1; } }
                runs.push((p + 70, q));
            }
            false
        });
        let mut tail: Vec<(u64, u64)> = Vec::new();
        let lo = 0x130 + b8(b, 0x87) as i64 * 0x30; let end = (attr as i64).min(b.len() as i64);
        let mut p = lo;
        while p + 4 <= end {
            let pu = p as u64;
            if b8(b, pu) == 0xff && b8(b, pu + 1) == 0xfe && b8(b, pu + 2) == 1 && b8(b, pu + 3) == 0 {
                let mut q = p + 4;
                while q < end && b8(b, q as u64) != 0 { q += 1; }
                tail.push(((p + 4) as u64, q as u64));
                p = q;
            }
            p += 1;
        }
        if tail.is_empty() {
            let mut e = end - 1;
            while e > lo && b8(b, e as u64) != 0 { e -= 1; }
            if e > lo && end - e <= 2 {
                let mut s0 = e;
                while s0 > lo && { let c = b8(b, (s0 - 1) as u64); (0x20..0x7f).contains(&c) } { s0 -= 1; }
                if e - s0 >= 2 { tail.push((s0 as u64, e as u64)); }
            }
        }
        let meas = { let v = dot((on[n - 1].0 - on[0].0, on[n - 1].1 - on[0].1), xv).abs(); let xs = self.xf_scale(); v / if xs == 0.0 || xs.is_nan() { 1.0 } else { xs } };
        let th = u(self, 0x98)?; let gap = u(self, 0xd8)?;
        if !(th > 0.0) { return Ok(true); }
        let mut ang = atan2(xv.1, xv.0);
        let mut up: Xy = (yv.0, yv.1);
        if ang > PI / 2.0 + 1e-9 || ang <= -PI / 2.0 + 1e-9 { ang += PI; }
        let up_n: Xy = (-sin(ang), cos(ang));
        if dot(up, up_n) < 0.0 { up = (-up.0, -up.1); }
        let cx = base.0 + xv.0 * vals[1][0] * s + yv.0 * vals[1][1] * s; let cy = base.1 + xv.1 * vals[1][0] * s + yv.1 * vals[1][1] * s;
        self.t.n(DIMTEXT);
        for v in [cx, cy, up.0, up.1, ang, th, gap, if vals[1][1] != 0.0 { 1.0 } else { 0.0 }, meas] { self.t.n(v); }
        self.t.n(runs.len() as f64); for (s0, e0) in &runs { self.t.bytes(sub(b, *s0, *e0)); }
        self.t.n(tail.len() as f64); for (s0, e0) in &tail { self.t.bytes(sub(b, *s0, *e0)); }
        self.t.p4(props);
        Ok(true)
    }
    fn tag(&mut self, b: &[u8], three: bool) -> R<()> {   // V8 のタグ (属性の見出し) の文字・数・置き場・向き・揃えを TAG の手順にする
        if b.len() < 0x140 { self.sk_tags += 1.0; return Ok(()); }
        let typ = u16le(b, 0xd2); let len = u32le(b, 0x138) as u64;
        if 0x140 + len > b.len() as u64 { self.sk_tags += 1.0; return Ok(()); }
        let raw = &b[0x140..(0x140 + len) as usize];
        let num = if typ == 3 && len >= 4 { i32::from_le_bytes([b[0x140], b[0x141], b[0x142], b[0x143]]) as f64 } else if typ == 4 && len >= 8 { f64le(b, 0x140)? } else { 0.0 };
        let hm = f64le(b, 0xf8)?; let wm = f64le(b, 0xf0)?;
        let k = match &self.xf { Some(m) => hypot(m.b, m.d), None => 1.0 };
        let h = hm * 6.0 / 1000.0 * self.scale * k;
        let org = self.pt(b, 0xa0)?; let off = self.vec(f64le(b, 0xb8)? * self.scale, f64le(b, 0xc0)? * self.scale);
        let p: Xy = (org.0 + off.0, org.1 + off.1);
        let q = [f64le(b, 0x100)?, f64le(b, 0x108)?, f64le(b, 0x110)?, f64le(b, 0x118)?];
        let falsy = |v: f64| v == 0.0 || v.is_nan();
        let mut rot = if three || (q[0] == -1.0 && falsy(q[1]) && falsy(q[2]) && falsy(q[3])) { text_angle(conjugate_axes(quat_axes8(b, 0x100)?)) } else { q[0] };
        if let Some(m) = &self.xf { rot += atan2(m.c, m.a); }
        let j = u32le(b, 0x130);
        let (mut ha, mut va, mut has_at) = (0.0, 0.0, 0.0);
        if j <= 14 && j % 6 <= 2 { ha = (j / 6) as f64; va = (3 - j % 6) as f64; has_at = 1.0; }
        let pr = self.props(b, None);
        self.t.n(TAG); self.t.n(typ as f64);
        if typ == 1 { self.t.bytes(raw); } else { self.t.n(0.0); self.t.n(0.0); }
        for v in [len as f64, num, p.0, p.1, h, rot, if hm > 0.0 && wm > 0.0 { wm / hm } else { 1.0 }, ha, va, has_at] { self.t.n(v); }
        self.t.p4(pr);
        Ok(())
    }
    fn mesh(&mut self, buf: &[u8], objs: &[Obj], i: usize) -> R<()> {   // V8 のメッシュ (型 102・103 の組) を面ごとの閉じた折れ線にする
        let (mut dbl, mut int) = (None, None);
        let mut j = i + 1;
        while j < objs.len() && j <= i + 4 { if objs[j].typ == 103 { dbl = Some(objs[j]); } if objs[j].typ == 102 { int = Some(objs[j]); } j += 1; }
        let o = objs[i]; let ob = &buf[o.s..o.e];
        let (dbl, int) = match (dbl, int) { (Some(d), Some(n)) if u32le(ob, 0x6c) == 1 => (d, n), _ => return Ok(()) };
        let db = &buf[dbl.s..dbl.e]; let ib = &buf[int.s..int.e];
        let n = u32le(db, 0x68) as u64;
        let mut pts: Vec<Xy> = Vec::new();
        let mut k = 0u64;
        while k + 2 < n && 0x78 + (k + 3) * 8 <= db.len() as u64 { pts.push(self.pt(db, 0x78 + k * 8)?); k += 3; }
        let props = self.props(ob, None);
        self.t.n(PROPS); self.t.p4(props);
        let m = u32le(ib, 0x68) as u64;
        let mut lp: Vec<Xy> = Vec::new();
        let mut k = 0u64;
        while k < m && 0x78 + (k + 1) * 4 <= ib.len() as u64 {
            let v = u32le(ib, 0x78 + k * 4) as i32 as i64;
            k += 1;
            if v == 0 { if lp.len() >= 3 { self.poly(&lp, true, props); } lp.clear(); continue; }
            let idx = v.abs() - 1;
            if idx >= 0 && (idx as usize) < pts.len() { lp.push(pts[idx as usize]); }
        }
        if lp.len() >= 3 { self.poly(&lp, true, props); }
        Ok(())
    }
}
/// 円弧・楕円・文字の四元数は共役で読む。共役の回転は元の行列の転置なので、長軸の y と短軸の x を入れ替える (円弧は要素の範囲と合うことで確かめた)
fn conjugate_axes(a: [f64; 4]) -> [f64; 4] { [a[0], a[2], a[1], a[3]] }
/// 3D の文字の角度 (ラジアン)。文字の向きが XY にほとんど映らない (真横・真下を向く) ときは 0
fn text_angle(a: [f64; 4]) -> f64 { if hypot(a[0], a[1]) > 1e-6 { atan2(a[1], a[0]) } else { 0.0 } }
fn quat_axes8(b: &[u8], o: u64) -> R<[f64; 4]> {   // V8 の向きの 4 元数 (f64 4 つ) から x・y 軸の向きの成分を求める (小さすぎれば単位の向き)
    let (mut w, mut x, mut y, mut z) = (f64le(b, o)?, f64le(b, o + 8)?, f64le(b, o + 16)?, f64le(b, o + 24)?);
    let n = hypot4(w, x, y, z);
    if !(n > 1e-9) || !n.is_finite() { return Ok([1.0, 0.0, 0.0, 1.0]); }
    w /= n; x /= n; y /= n; z /= n;
    Ok([1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + z * w), 2.0 * (x * y - z * w), 1.0 - 2.0 * (x * x + z * z)])
}

/** params: [W2D_EXPANDED_BYTES, CFB_DIFAT_SECTORS, CFB_TREE_DEPTH, CAD_EXPAND_DEPTH, CAD_EXPAND_DOC_ENTITIES] */
fn v8_run(u: &[u8], prm: &[f64], t: &mut Tape) -> R<()> {   // DGN V8 の全体を読んで手順の並びにする
    let limit = prm[0] as usize;
    let cf = Cfb::open(u, prm[1], prm[2])?;
    let has = |s: &str| cf.files.contains_key(&units(s));
    let md = units("/Dgn-Md/");
    if !has("/Dgn~H") || !cf.names.iter().any(|n| starts(n, &md)) {
        return er(if cf.cut { E_CUT } else { E_NOTV8 });
    }
    let mut names = Names { cache: HashMap::new() };
    let mut levels: HashMap<u32, Level> = HashMap::new();
    let mut defs: HashMap<i64, Def> = HashMap::new();
    let mut colors: Option<Vec<f64>> = None;
    let mut tables = LineTables::default();
    let mut model_lt = 1.0;   // 図面全体の線種の尺度 (ファイルの設定の要素)。要素ごとの尺度に掛ける
    for n in sorted_pages(&cf.names, &units("/Dgn^Nm/")) {
        t.begin(5.0, 0.0, 0.0); t.bytes(&units_bytes(&n));
        let res = (|| -> R<()> {
            let page = cf.read(&n)?.unwrap_or_default();
            let (buf, objs) = page_objects(&page, t, limit)?;
            let buf = Rc::new(buf);
            for i in 0..objs.len() {
                let o = objs[i]; let b = &buf[o.s..o.e];
                if o.typ == 34 {
                    let raw = name_linkage(b, o.attr);
                    let mut parts = Vec::new();
                    let mut j = i + 1;
                    while j < objs.len() && objs[j].role == 0x40000000 { parts.push(objs[j]); j += 1; }
                    let id = names.id(raw);
                    if id >= 0.0 { defs.insert(id as i64, (buf.clone(), parts)); }
                    continue;
                }
                if o.typ == 9 && b.len() >= 0x138 {   // ファイルの設定 (型 9) の +0x130。0・負・数でないときは 1 のまま
                    let v = f64le(b, 0x130)?;
                    if v.is_finite() && v > 0.0 { model_lt = v; }
                    continue;
                }
                if o.typ == 5 && b.len() == 868 && u32le(b, 0x0c) == 1 { colors = Some(color_table(b)); continue; }
                if o.typ != 95 || b.len() < 0x60 { continue; }
                if u32le(b, 0x0c) != 1 { tables.add(b); continue; }
                let id = u32le(b, 0x20);
                if !levels.contains_key(&id) {
                    levels.insert(id, Level { style: u32le(b, 0x40), weight: u32le(b, 0x44), color: u32le(b, 0x48) });
                    t.n(LEVEL); t.n(id as f64);
                    match name_linkage(b, o.attr) { Some(r) => t.bytes(&r), None => { t.n(0.0); t.n(-1.0); } }
                    t.n(u32le(b, 0x28) as f64);
                }
            }
            Ok(())
        })();
        if let Err(e) = res { t.fail(&e, 0.0); }
        t.n(END);
    }
    if let Some(c) = colors { t.n(COLORS); for v in c { t.n(v); } }
    let ext = extended_colors(&cf, limit);
    if !ext.is_empty() { t.n(EXTCOLORS); t.n(ext.len() as f64); for c in &ext { for v in c { t.n(*v); } } }
    let mut lt = LineStyles { named: std::collections::HashSet::new(), used: HashMap::new() };
    let mut ids: Vec<i32> = tables.names.keys().copied().filter(|&i| i < -1).collect();
    ids.sort_unstable();
    for id in ids {
        let (pat, name) = &tables.names[&id];
        let Some(seg) = tables.patterns.get(pat) else { continue; };
        t.n(LTDEF); t.n(id as f64); t.bytes(name); t.n(seg.len() as f64);
        for s in seg { t.n(s.0); t.n(if s.1 { 1.0 } else { 0.0 }); }
        lt.named.insert(id);
    }
    // モデルの名前
    let mut model_names: HashMap<Vec<u16>, Vec<u16>> = HashMap::new();
    if let Some(ix) = cf.read(&units("/Dgn^Ix/Dgn~Mix"))? {
        t.begin(7.0, 0.0, 0.0);
        match zlib(&ix, 0, limit) {
            Ok(b) => {
                let cnt = u32le(&b, 8);
                let mut p = 16u64;
                let mut i = 0u32;
                while i < cnt && p + 32 <= b.len() as u64 {
                    let id = u32le(&b, p + 4); let len = u16le(&b, p + 0x10) as u64; let nl = u16le(&b, p + 0x12) as u64;
                    if len < 32 || p + len > b.len() as u64 { break; }
                    model_names.insert(units(&format!("/Dgn-Md/#{id:06x}")), utf16le(sub(&b, p + 32, p + 32 + nl)));
                    p += len; i += 1;
                }
            }
            Err(e) => t.fail(&e, 0.0),
        }
        t.n(END);
    }
    let mut storages: Vec<Vec<u16>> = Vec::new();
    let pre = units("/Dgn-Md/#");
    for n in &cf.names {
        if !starts(n, &pre) { continue; }
        // /^(\/Dgn-Md\/#[^/]+)\//
        let mut k = pre.len();
        while k < n.len() && n[k] != b'/' as u16 { k += 1; }
        if k == pre.len() || k >= n.len() { continue; }
        storages.push(n[..k].to_vec());
    }
    storages.sort(); storages.dedup();
    let mut dim = 0.0;   // 0 = まだ、1 = 2D、2 = 3D
    for st in &storages {
        let mut mh_path = st.clone(); mh_path.extend(units("/Dgn~Mh"));
        let Some(mh) = cf.read(&mh_path)? else { continue; };
        t.begin(6.0, 0.0, 0.0); t.bytes(&units_bytes(st));
        let res = (|| -> R<(f64, f64, f64, f64)> {
            let h = zlib(&mh, 0, limit)?;
            let hl = h.len() as u64;
            let mut off: i64 = -1;
            let mut q = 0u64;
            while q + 12 <= hl && off < 0 { if u16le(&h, q) == 66 && q + 2 * u32le(&h, q + 4) as u64 == hl { off = q as i64; } q += 2; }
            if off < 0 { return er(E_MHEAD); }
            let off = off as u64;
            let uor = if off + 0xe8 <= hl { f64le(&h, off + 0xe0)? } else { 1.0 };
            let origin = if off + 0xe0 <= hl { (f64le(&h, off + 0xc8)?, f64le(&h, off + 0xd0)?) } else { (0.0, 0.0) };
            let scale = if uor > 0.0 && uor.is_finite() { 1.0 / uor } else { 1.0 };
            let is2d = u32le(&h, off) & 0x00800000 != 0;
            if dim == 0.0 || !is2d { dim = if is2d { 1.0 } else { 2.0 }; }
            t.n(MODEL);
            match model_names.get(st) { Some(nm) => t.bytes(&units_bytes(nm)), None => { t.n(0.0); t.n(-1.0); } }
            t.n(scale);
            let mut m = Mr { t: &mut *t, levels: &levels, defs: &defs, names: &mut names, scale,
                origin: if origin.0.is_finite() && origin.1.is_finite() { origin } else { (0.0, 0.0) },
                xf: None, cell_sym: None, depth: 0.0, count: 0.0, fill_target: false,
                lt: &mut lt, lt_scale: 1.0, model_lt, ext_len: ext.len() as u32, eaten: HashSet::new(),
                sk_shared: 0.0, sk_dim: 0.0, sk_hidden: 0.0, sk_tags: 0.0, lim_depth: prm[3], lim_ents: prm[4] };
            let mut gp = st.clone(); gp.extend(units("/Dgn^G/"));
            for page in sorted_pages(&cf.names, &gp) {
                let raw = cf.read(&page)?.unwrap_or_default();
                let (buf, objs) = page_objects(&raw, m.t, limit)?;
                for i in 0..objs.len() {
                    m.t.begin(3.0, objs[i].typ as f64, 0.0);
                    if let Err(e) = m.element(&buf, &objs, i) { m.t.fail(&e, 0.0); }
                    m.t.n(END);
                }
            }
            Ok((m.sk_shared, m.sk_dim, m.sk_hidden, m.sk_tags))
        })();
        match res {
            Ok(s) => { t.n(MODEL_OK); t.n(s.0); t.n(s.1); t.n(s.2); t.n(s.3); }
            Err(e) => t.fail(&e, 0.0),
        }
        t.n(END);
    }
    t.n(INFO8); t.n(dim);
    Ok(())
}

/** DGN V8 を読む。返すのは 0 (手順は OUT_F64・バイトは RESULT) か、全体が読めない理由の番号 (手順はそこまで) */
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dgn8_read(data: *const u8, len: usize, params: *const f64, n_params: usize) -> u32 { unsafe {   // DGN V8 を読み、命令の並びを OUT_F64 に出す (入口)
    let u = bytes(data, len);
    let prm = if n_params == 0 { &[][..] } else { std::slice::from_raw_parts(params, n_params) };
    if prm.len() < 5 { return E_CFB; }
    let mut t = Tape { t: Vec::new(), pool: Vec::new() };
    let st = match v8_run(u, prm, &mut t) { Ok(()) => 0, Err(e) => e.code };
    crate::OUT_F64 = std::mem::take(&mut t.t);
    crate::set_result(std::mem::take(&mut t.pool));
    st
}}
