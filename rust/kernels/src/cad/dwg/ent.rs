// 【追加 DWG を Rust へ 段 2 (0.9871)】DWG の図形ごとの本体の読み。0.9851 までは TypeScript の BaseDwgParser._entLine などが
// DwgBitReader で読んでいた (凍結した写しは tests/unit/ref/dwg-ts/dwg-base.ts)。読む順・止まり方は同じ。
// JS (src/cad-engine/dwg/wasm.ts の body) は、読んだ数から図形の物 (CadLine など) を作るだけ。
// 受け渡し: dwg_ent_body(種類, 位置, 終わり, 版)。REC[1] は読み終えた位置、REC[2..] は種類ごとの数 (下の各関数の説明)。
// 状態の値は dwg_bits の E_* (0 = できた)。段ごとに 1〜2 種ずつ足す。
use crate::cad::dwg::bits::{Bits, R, E_LWPL_COUNT, E_SPL_COUNT, E_ML_COUNT, E_HATCH_COUNT, E_HATCH_EDGE, E_SPL_CTRL, E_ATT_SCALE, E_ATT_COLS};
use crate::cad::dwg::obj::{data, rec};
use crate::cad::common::geom::{append_edge, arc_points, bulge_points, ellipse_points, spline_points};   // 【追加 0.11002】
use crate::cad::common::acis::{acos, atan2, cos, hypot2, js_max, js_min, sin};   // 【追加 0.11222】模様の線の間隔 (JS の Math)【追加 0.11541】引っかけ線・文字の向き
const PI: f64 = std::f64::consts::PI;

/// 本体を読む種類 (DWG の図形の型の番号と同じ)
const LINE: i32 = 19;
const POINT: i32 = 27;
const CIRCLE: i32 = 18;   // 【追加 0.9872】
const ARC: i32 = 17;   // 【追加 0.9872】
const SOLID: i32 = 31;   // 【追加 0.9873】TRACE (32) も同じ並び
const ELLIPSE: i32 = 35;   // 【追加 0.9873】
const LWPOLYLINE: i32 = 77;   // 【追加 0.9921】
const POLYLINE_2D: i32 = 15;   // 【追加 0.9922】
const POLYLINE_3D: i32 = 16;   // 【追加 0.9922】
const FACE3D: i32 = 28;   // 【追加 0.9923】
const PFACE: i32 = 29;   // 【追加 0.9923】
const MESH: i32 = 30;   // 【追加 0.9923】
const INSERT: i32 = 7;   // 【追加 0.9925】
const MINSERT: i32 = 8;   // 【追加 0.9925】
const ACAD_TABLE: i32 = 1005;   // 【追加 0.9925】先頭は INSERT と同じ並び
const VIEWPORT: i32 = 34;   // 【追加 0.9981】
/// LWPOLYLINE などの点の数の上限 (src/common/limits.ts の DWG_POLY_POINTS と同じ)
pub(crate) const POLY_POINTS: i32 = 2_000_000;

/// 【追加 0.9924】文字の流れ (R2007 から、図形の文字列はここ) の位置と終わり。spos が NaN なら無し。読み終えた位置は REC[63]
#[unsafe(no_mangle)]
pub extern "C" fn dwg_ent_body_s(kind: i32, pos: f64, end: f64, ver: i32, spos: f64, send: f64) -> i32 {
    let d = data();
    let mut r = Bits::new(d, pos as i64, end as i64);
    let mut sr = if spos.is_nan() { None } else { Some(Bits::new(d, spos as i64, send as i64)) };
    let st = match kind {
        1..=3 => text(&mut r, sr.as_mut(), ver, kind),
        44 => mtext(&mut r, sr.as_mut(), ver),   // 【追加 0.10601】
        46 => tolerance(&mut r, sr.as_mut(), ver),   // 【追加 0.10641】
        20..=26 | 1003 | 1013 => dimension(&mut r, sr.as_mut(), ver, kind),   // 【追加 0.10661】
        1004 => mleader(&mut r, sr.as_mut(), ver),   // 【追加 0.10721】MULTILEADER
        78 => hatch(&mut r, sr.as_mut(), ver),   // 【追加 0.10722】HATCH
        1006 => mpolygon(&mut r, sr.as_mut(), ver),   // 【追加 0.10723】MPOLYGON
        1014 => arc_text(&mut r, sr.as_mut(), ver),   // 【追加 0.10801】ARCALIGNEDTEXT
        1015 => position_marker(&mut r, sr.as_mut(), ver),   // 【追加 0.10802】地理位置の印 (POSITIONMARKER)
        _ => Err(-1),
    };
    let o = rec();
    o[1] = r.pos as f64;
    o[63] = match &sr { Some(s) => s.pos as f64, None => f64::NAN };
    match st { Ok(()) => 0, Err(e) => e }
}

#[unsafe(no_mangle)]
pub extern "C" fn dwg_ent_body(kind: i32, pos: f64, end: f64, ver: i32) -> i32 {   // DWG の図形 (kind) の本体を pos〜end から読む入口。種類ごとの読み (line・circle など) に振り分ける
    let mut r = Bits::new(data(), pos as i64, end as i64);
    let st = match kind {
        LINE => line(&mut r, ver),
        POINT => point(&mut r, ver <= 14),
        CIRCLE => circle(&mut r, ver, false),
        ARC => circle(&mut r, ver, true),
        SOLID | 32 => solid(&mut r, ver),
        ELLIPSE => ellipse(&mut r),
        LWPOLYLINE => lwpolyline(&mut r, ver),
        POLYLINE_2D | POLYLINE_3D => polyline(&mut r, ver, kind == POLYLINE_2D),
        10..=14 => vertex(&mut r, kind),
        FACE3D => face3d(&mut r, ver),
        PFACE => pface(&mut r, ver),
        MESH => mesh(&mut r, ver),
        INSERT | MINSERT | ACAD_TABLE => insert(&mut r, ver, kind == MINSERT),
        VIEWPORT => viewport(&mut r, ver),
        40 | 41 => xline(&mut r),   // 【追加 0.10641】RAY・XLINE
        36 | 1012 => spline(&mut r, ver),   // 【追加 0.10642】SPLINE・HELIX
        45 => leader(&mut r, ver),   // 【追加 0.10662】
        47 => mline(&mut r),   // 【追加 0.10662】
        1001 | 1002 => image_frame(&mut r, ver, kind == 1002),   // 【追加 0.10761】IMAGE・WIPEOUT
        1007..=1009 => underlay(&mut r),   // 【追加 0.10761】PDF・DWF・DGN の下敷き
        1011 => mesh_sub(&mut r),   // 【追加 0.10762】MESH (細分割メッシュ)
        33 => shape(&mut r),   // 【追加 0.10762】SHAPE
        74 | 43 => ole(&mut r, ver, kind == 43),   // 【追加 0.10763】OLE2FRAME・OLEFRAME (R13・R14)
        _ => Err(-1),
    };
    rec()[1] = r.pos as f64;
    match st { Ok(()) => 0, Err(e) => e }
}


/// 【追加 0.11113】文字の斜体の角度 (ラジアン) を度で -180〜180 にし、描くもの (0 より大きく 85° 未満) だけ返す。描かないものは NaN
/// (0.11112 までは annot.ts の obliqueDeg と dwg-base.ts の _entText。左へ傾けた文字は 360° から引いた角度で書かれる)
fn oblique_deg(rad: f64) -> f64 {
    let d = rad * 180.0 / std::f64::consts::PI;
    let d = if d.is_finite() { let r = ((d % 360.0) + 360.0) % 360.0; if r > 180.0 { r - 360.0 } else { r } } else { d };
    if d.is_finite() && d.abs() > 1e-6 && d.abs() < 85.0 { d } else { f64::NAN }
}

/// LINE (仕様書 20.4.20): REC 2〜5 = 始点 X・Y、終点 X・Y。R14 までは 3BD を 2 つ、R2000 からは Z の有無と RD・DD
fn line(r: &mut Bits, v: i32) -> R<()> {   // LINE の端点を読む (版 14 以前は 3 次元の 2 点、以降は終点を始点との差で持つ短い形)
    let (sx, sy, ex, ey);
    if v <= 14 {
        let a = r.bd3()?;
        let b = r.bd3()?;
        sx = a[0]; sy = a[1]; ex = b[0]; ey = b[1];
    } else {
        let z = r.bit()?;
        sx = r.rd()?;
        ex = r.dd(sx)?;
        sy = r.rd()?;
        ey = r.dd(sy)?;
        if !z { r.rd()?; r.dd(0.0)?; }
        r.bt(false)?;
        r.be(false)?;
    }
    let o = rec();
    o[2] = sx; o[3] = sy; o[4] = ex; o[5] = ey;
    Ok(())
}

/// POINT (仕様書 20.4.28): REC 2・3 = X・Y (REC 4 = 点の印の X 軸の角度 (ラジアン。Z・厚さ・押し出しの後)。
/// 【変更 0.13911】角度を読む (読めないときは 0)
fn point(r: &mut Bits, pre: bool) -> R<()> {
    let x = r.bd()?;
    let y = r.bd()?;
    let ang = (|| -> R<f64> { r.bd()?; r.bt(pre)?; r.be(pre)?; r.bd() })().unwrap_or(0.0);
    let o = rec();
    o[2] = x; o[3] = y; o[4] = if ang.is_finite() { ang } else { 0.0 };
    Ok(())
}

/// 【追加 0.9872】CIRCLE・ARC (仕様書 20.4.18・20.4.19): REC 2〜4 = 中心 X・Y・Z、5 = 半径、6〜8 = 押し出しの向き、
/// ARC は 9・10 = 始まりと終わりの角度 (ラジアンのまま。度にするのは JS)。厚さは読み飛ばす
fn circle(r: &mut Bits, v: i32, arc: bool) -> R<()> {
    let pre = v <= 14;
    let cx = r.bd()?;
    let cy = r.bd()?;
    let cz = r.bd()?;
    let rad = r.bd()?;
    r.bt(pre)?;
    let ex = r.be(pre)?;
    let o = rec();
    o[2] = cx; o[3] = cy; o[4] = cz; o[5] = rad; o[6] = ex[0]; o[7] = ex[1]; o[8] = ex[2];
    if arc {
        let sa = r.bd()?;
        let ea = r.bd()?;
        let o = rec();
        o[9] = sa; o[10] = ea;
    }
    Ok(())
}

/// 【追加 0.9873】SOLID・TRACE (仕様書 20.4.30・20.4.31): REC 2 = 高さ、3〜10 = 4 つの角の X・Y、11〜13 = 押し出しの向き。厚さは読み飛ばす
fn solid(r: &mut Bits, v: i32) -> R<()> {
    let pre = v <= 14;
    r.bt(pre)?;
    let elev = r.bd()?;
    let c1 = r.rd2()?;
    let c2 = r.rd2()?;
    let c3 = r.rd2()?;
    let c4 = r.rd2()?;
    let ex = r.be(pre)?;
    let o = rec();
    o[2] = elev;
    o[3] = c1[0]; o[4] = c1[1]; o[5] = c2[0]; o[6] = c2[1]; o[7] = c3[0]; o[8] = c3[1]; o[9] = c4[0]; o[10] = c4[1];
    o[11] = ex[0]; o[12] = ex[1]; o[13] = ex[2];
    Ok(())
}

/// 【追加 0.9873】ELLIPSE (仕様書 20.4.36): REC 2・3 = 中心 X・Y、4・5 = 長軸の端 (中心から) X・Y、6〜8 = 押し出しの向き、
/// 9 = 短軸と長軸の比、10・11 = 始まりと終わりのパラメーター (向きで直すのは JS の DwgHelpers.ellipseParams)。中心と長軸の Z は読み飛ばす
fn ellipse(r: &mut Bits) -> R<()> {
    let cx = r.bd()?;
    let cy = r.bd()?;
    r.bd()?;
    let mx = r.bd()?;
    let my = r.bd()?;
    r.bd()?;
    let ex = r.bd3()?;
    let ratio = r.bd()?;
    let sa = r.bd()?;
    let ea = r.bd()?;
    let o = rec();
    o[2] = cx; o[3] = cy; o[4] = mx; o[5] = my; o[6] = ex[0]; o[7] = ex[1]; o[8] = ex[2]; o[9] = ratio; o[10] = sa; o[11] = ea;
    Ok(())
}

/// 【追加 0.9921】LWPOLYLINE (仕様書 20.4.85): REC 2 = 旗、3 = 全体の幅、4 = 高さ、5 = 押し出しの有無 (1/0)、6〜8 = 押し出しの向き、
/// 9 = 点の数、10 = ふくらみの数、11 = 幅の数。OUT_F64 = 点 (X・Y) を点の数だけ、ふくらみ、幅 (始め・終わり) を幅の数だけ。
/// 2 点目からは前の点を既定にした DD (R14 までは RD)。頂点の番号 (R2010 から) は読み飛ばす。数が上限を越えれば E_LWPL_COUNT
fn lwpolyline(r: &mut Bits, v: i32) -> R<()> {
    let pre = v <= 14;
    let f = r.bs()?;
    let has_b = f & 0x10 != 0;
    let has_w = f & 0x20 != 0;
    let has_v = v >= 24 && f & 0x400 != 0;
    let cw = if f & 0x04 != 0 { r.bd()? } else { 0.0 };
    let elev = if f & 0x08 != 0 { r.bd()? } else { 0.0 };
    if f & 0x02 != 0 { r.bd()?; }
    let ex = if f & 0x01 != 0 { Some(r.bd3()?) } else { None };
    let np = r.bl()?;
    let nb = if has_b { r.bl()? } else { 0 };
    let nv = if has_v { r.bl()? } else { 0 };
    let nw = if has_w { r.bl()? } else { 0 };
    if !(np <= POLY_POINTS && nb <= POLY_POINTS && nv <= POLY_POINTS && nw <= POLY_POINTS) { return Err(E_LWPL_COUNT); }
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    let (mut px, mut py) = (0.0, 0.0);
    for i in 0..np.max(0) {
        if i == 0 || pre { px = r.rd()?; py = r.rd()?; } else { px = r.dd(px)?; py = r.dd(py)?; }
        out.push(px); out.push(py);
    }
    for _ in 0..nb.max(0) { let b = r.bd()?; out.push(b); }
    for _ in 0..nv.max(0) { r.bl()?; }
    for _ in 0..nw.max(0) { let a = r.bd()?; let b = r.bd()?; out.push(a); out.push(b); }
    let o = rec();
    o[2] = f as f64; o[3] = cw; o[4] = elev;
    match ex { Some(e) => { o[5] = 1.0; o[6] = e[0]; o[7] = e[1]; o[8] = e[2]; } None => { o[5] = 0.0; } }
    o[9] = np.max(0) as f64; o[10] = nb.max(0) as f64; o[11] = nw.max(0) as f64;
    Ok(())
}

/// 【追加 0.9922】POLYLINE_2D・3D (仕様書 20.4.16・20.4.17) の本体。頂点は別のオブジェクト (下の vertex)。
/// REC 2 = 旗 (2D は BS の旗、3D は 2 つ目の RC)、3・4 = 既定の始めと終わりの幅、5 = 高さ、6〜8 = 押し出しの向き (3D は読まない)、
/// 9 = 持っている頂点の数 (R2004 から。前は 0)
fn polyline(r: &mut Bits, v: i32, two_d: bool) -> R<()> {
    let f;
    let (mut dsw, mut dew, mut ez, mut ex) = (0.0, 0.0, 0.0, [0.0; 3]);
    if two_d {
        f = r.bs()?;
        r.bs()?;
        dsw = r.bd()?;
        dew = r.bd()?;
        r.bt(v <= 14)?;
        ez = r.bd()?;
        ex = r.be(v <= 14)?;
    } else {
        r.ub()?;
        f = r.ub()?;
    }
    let owned = if v >= 18 { r.bl()? } else { 0 };
    let o = rec();
    o[2] = f as f64; o[3] = dsw; o[4] = dew; o[5] = ez; o[6] = ex[0]; o[7] = ex[1]; o[8] = ex[2]; o[9] = owned as f64;
    Ok(())
}

/// 【追加 0.9922】頂点 (VERTEX_2D 10・3D 11・メッシュ 12・面の頂点 13・面 14、仕様書 20.4.10〜20.4.14)。
/// 10〜13: REC 2 = 旗 (RC)、3〜5 = 位置、2D (10) は 6 = 始めの幅 (負なら終わりの幅も同じで、読まない)、7 = 終わりの幅、8 = ふくらみ。
/// 14: REC 2〜5 = 頂点の番号 4 つ (BS)。R2010 からの頂点の番号と接線は使わないので読まない
fn vertex(r: &mut Bits, kind: i32) -> R<()> {
    if kind == 14 {
        let a = [r.bs()?, r.bs()?, r.bs()?, r.bs()?];
        let o = rec();
        for i in 0..4 { o[2 + i] = a[i] as f64; }
        return Ok(());
    }
    let flags = r.ub()?;
    let p = r.bd3()?;
    let (mut sw, mut ew, mut b) = (0.0, 0.0, 0.0);
    if kind == 10 {
        let s = r.bd()?;
        if s >= 0.0 { sw = s; ew = r.bd()?; } else { sw = -s; ew = -s; }
        b = r.bd()?;
    }
    let o = rec();
    o[2] = flags as f64; o[3] = p[0]; o[4] = p[1]; o[5] = p[2]; o[6] = sw; o[7] = ew; o[8] = b;
    Ok(())
}

/// 【追加 0.9923】3DFACE (仕様書 20.4.29): REC 2〜13 = 4 つの角の X・Y・Z、14 = 見えない辺の旗。
/// R14 までは 3BD を 4 つと BS。R2000 からは旗の有無・Z が 0 か (B 2 つ)、1 つ目は RD、2〜4 つ目は前の角を既定にした DD
fn face3d(r: &mut Bits, v: i32) -> R<()> {
    let mut p = [[0.0f64; 3]; 4];
    let mut inv = 0;
    if v <= 14 {
        for q in p.iter_mut() { *q = r.bd3()?; }
        inv = r.bs()?;
    } else {
        let no_flags = r.bit()?;
        let z_zero = r.bit()?;
        let x = r.rd()?;
        let y = r.rd()?;
        let z = if z_zero { 0.0 } else { r.rd()? };
        p[0] = [x, y, z];
        for i in 1..4 {
            let a = r.dd(p[i - 1][0])?;
            let b = r.dd(p[i - 1][1])?;
            let c = r.dd(p[i - 1][2])?;
            p[i] = [a, b, c];
        }
        if !no_flags { inv = r.bs()?; }
    }
    let o = rec();
    for i in 0..4 { for k in 0..3 { o[2 + 3 * i + k] = p[i][k]; } }
    o[14] = inv as f64;
    Ok(())
}

/// 【追加 0.9923】POLYLINE_PFACE (仕様書 20.4.18 の後): REC 2 = 頂点の数、3 = 面の数、4 = 持っている頂点の数 (R2004 から)
fn pface(r: &mut Bits, v: i32) -> R<()> {
    let nv = r.bs()?;
    let nf = r.bs()?;
    let owned = if v >= 18 { r.bl()? } else { 0 };
    let o = rec();
    o[2] = nv as f64; o[3] = nf as f64; o[4] = owned as f64;
    Ok(())
}

/// 【追加 0.9923】POLYLINE_MESH: REC 2 = 旗、3 = M の数、4 = N の数、5 = 持っている頂点の数 (R2004 から)。曲面の種類・密度は読み飛ばす
fn mesh(r: &mut Bits, v: i32) -> R<()> {
    let flags = r.bs()?;
    r.bs()?;
    let m = r.bs()?;
    let n = r.bs()?;
    r.bs()?;
    r.bs()?;
    let owned = if v >= 18 { r.bl()? } else { 0 };
    let o = rec();
    o[2] = flags as f64; o[3] = m as f64; o[4] = n as f64; o[5] = owned as f64;
    Ok(())
}

/// 【追加 0.9924】図形の文字列 (前の TS の BaseDwgParser._entT): R2007 からは文字の流れの TU (流れが無ければ空)、前は本体の TV。
/// バイトを out に足し、REC[at] = 種類 (0 空・1 8 ビットの文字コード・2 UTF-16LE)、at+1 = 始まり、at+2 = 長さ
fn ent_t(r: &mut Bits, sr: Option<&mut Bits>, v: i32, out: &mut Vec<u8>, at: usize) -> R<()> {
    let (k, span) = if v >= 21 {
        match sr { Some(s) => (2.0, s.tu_raw(out)?), None => (0.0, (out.len(), 0)) }
    } else { (1.0, r.text_raw(out)?) };
    let o = rec();
    o[at] = k; o[at + 1] = span.0 as f64; o[at + 2] = span.1 as f64;
    Ok(())
}

/// 【追加 0.9924】TEXT・ATTRIB・ATTDEF (仕様書 20.4.3〜20.4.5) の本体。
/// REC 2 = 高さ (elevation)、3・4 = 挿入点、5 = 揃えの点の有無、6・7 = 揃えの点、8〜10 = 押し出し、11 = 斜体の角度、12 = 回転、13 = 文字の高さ、
/// 14 = 幅の係数、15 = 向きの印、16・17 = 横と縦の揃え、18〜20 = 文字 (ent_t)。ATTRIB・ATTDEF は 21 = 種類 (R2018 から。前は 1)、
/// 種類が 1 以下なら 22〜24 = タグ (ent_t)、25 = 属性の旗。種類が 2 以上 (複数行の属性) はそこで止め、続きは JS が読む。
/// 文字のバイトは RESULT
fn text(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32, kind: i32) -> R<()> {
    let mut out: Vec<u8> = Vec::new();
    let (mut elev, ins, mut align, ex, mut oblique, mut rot, height, mut width, mut generation, mut ha, mut va);
    align = None; elev = 0.0; oblique = 0.0; rot = 0.0; width = 1.0; generation = 0; ha = 0; va = 0;
    if v <= 14 {
        elev = r.bd()?;
        ins = r.rd2()?;
        align = Some(r.rd2()?);
        ex = r.bd3()?;
        r.bd()?;
        oblique = r.bd()?;
        rot = r.bd()?;
        height = r.bd()?;
        width = r.bd()?;
        ent_t(r, sr.as_deref_mut(), v, &mut out, 18)?;
        generation = r.bs()?;
        ha = r.bs()?;
        va = r.bs()?;
    } else {
        let f = r.ub()?;
        if f & 0x01 == 0 { elev = r.rd()?; }
        ins = r.rd2()?;
        if f & 0x02 == 0 { let x = r.dd(ins[0])?; let y = r.dd(ins[1])?; align = Some([x, y]); }
        ex = r.be(false)?;
        r.bt(false)?;
        if f & 0x04 == 0 { oblique = r.rd()?; }
        if f & 0x08 == 0 { rot = r.rd()?; }
        height = r.rd()?;
        if f & 0x10 == 0 { width = r.rd()?; }
        ent_t(r, sr.as_deref_mut(), v, &mut out, 18)?;
        if f & 0x20 == 0 { generation = r.bs()?; }
        if f & 0x40 == 0 { ha = r.bs()?; }
        if f & 0x80 == 0 { va = r.bs()?; }
    }
    {
        let o = rec();
        o[2] = elev; o[3] = ins[0]; o[4] = ins[1];
        match align { Some(a) => { o[5] = 1.0; o[6] = a[0]; o[7] = a[1]; } None => { o[5] = 0.0; } }
        o[8] = ex[0]; o[9] = ex[1]; o[10] = ex[2]; o[11] = oblique_deg(oblique); o[12] = rot; o[13] = height; o[14] = width;
        o[15] = generation as f64; o[16] = ha as f64; o[17] = va as f64;
        o[50] = rot * 180.0 / PI;   // 【追加 0.11541】向き (度)
    }
    if kind == 2 || kind == 3 {
        if v >= 24 { r.ub()?; }
        let mt = if v >= 32 { r.ub()? } else { 1 };
        rec()[21] = mt as f64;
        if mt <= 1 {
            let res = (|| -> R<()> {
                ent_t(r, sr.as_deref_mut(), v, &mut out, 22)?;
                r.bs()?;
                let af = r.ub()?;
                rec()[25] = af as f64;
                Ok(())
            })();
            crate::set_result(out);
            return res;
        }
        // 【追加 0.10821】R2018 の複数行の属性 (種類 2 = ATTRIB・4 = ATTDEF)。埋め込みの MTEXT (embedded_mtext) → 後ろの欄 (att_tail) →
        // タグ・BS・属性の旗。REC 26 = 埋め込み (1 読めた・2 止まった)、27 = その状態、28〜36 = 埋め込みの数 (embedded_mtext、xdir は 34〜36)、
        // 37〜39 = 埋め込みの文字、40 = 後ろ (0 読まない・1 読めた・2 止まった)、41 = その状態、43〜45 = タグ (ent_t)、46 = 属性の旗。
        // dwg-base.ts の _entText と dwg-annot.ts の readDwgEmbeddedMtext・skipDwgEmbeddedMtextTail (0.10802 まで) と同じ
        let o = rec();
        o[26] = 0.0; o[27] = 0.0; o[37] = 0.0; o[38] = 0.0; o[39] = 0.0; o[40] = 0.0; o[41] = 0.0; o[43] = 0.0; o[44] = 0.0; o[45] = 0.0; o[46] = 0.0;
        match embedded_mtext(r, sr.as_deref_mut(), v, &mut out, 28, 37) {
            Ok(()) => {
                rec()[26] = 1.0;
                let res = (|| -> R<i32> {
                    att_tail(r, sr.as_deref_mut(), v)?;
                    ent_t(r, sr.as_deref_mut(), v, &mut out, 43)?;
                    r.bs()?;
                    r.ub()
                })();
                match res { Ok(af) => { rec()[40] = 1.0; rec()[46] = af as f64; } Err(e) => { rec()[40] = 2.0; rec()[41] = e as f64; } }
            }
            Err(e) => { rec()[26] = 2.0; rec()[27] = e as f64; }
        }
        // 【追加 0.11541】R2018 の複数行の属性の向き (度): 埋め込みの X の向きが 0 でなければその角度、ほかは文字の向き
        let o = rec();
        o[51] = if o[26] == 1.0 && (o[34] != 0.0 || o[35] != 0.0) { atan2(o[35], o[34]) * 180.0 / PI } else { o[50] };
    }
    crate::set_result(out);
    Ok(())
}

/// 【追加 0.10821】埋め込まれた複数行の文字の後ろ (文字の後から属性のタグの前まで) を読み飛ばす (0.10802 までの dwg-annot.ts の
/// skipDwgEmbeddedMtextTail と同じ並び)。行間・背景 (17 のビットで 倍率・色・透過)・注釈の尺度 (版が 10 を越えれば E_ATT_SCALE、
/// 段の数が 0〜5000 の外なら E_ATT_COLS)・注釈のデータ
fn att_tail(r: &mut Bits, sr: Option<&mut Bits>, v: i32) -> R<()> {
    r.bs()?; r.bd()?; r.bit()?;
    let bg = r.bl()?;
    if bg & 17 != 0 { r.bd()?; cmc_rec(r, sr, v, 47)?; r.bl()?; }
    if r.bit()? {
        if r.bs()? > 10 { return Err(E_ATT_SCALE); }
        r.bit()?; r.bl()?; r.bd3()?; r.bd3()?;
        r.bd()?; r.bd()?; r.bd()?; r.bd()?;
        let mut ct = r.bs()?;
        if ct > 2 { ct = 0; }
        if ct != 0 {
            let n = r.bl()?;
            if !(0..=ML_MAX).contains(&n) { rec()[42] = n as f64; return Err(E_ATT_COLS); }
            r.bd()?; r.bd()?;
            let auto = r.bit()?;
            r.bit()?;
            if !auto && ct == 2 { for _ in 0..n { r.bd()?; } }
        }
    }
    let sz = r.bs()?;
    if sz > 0 { r.skip((sz * 8) as f64); r.bs()?; }
    Ok(())
}

/// 【追加 0.9925】INSERT・MINSERT・ACAD_TABLE の先頭 (仕様書 20.4.7・20.4.8・20.4.96)。
/// REC 2〜4 = 挿入点、5・6 = X・Y の尺度 (Z は読み飛ばす)、7 = 回転、8〜10 = 押し出し (3BD)、11 = 属性あり (1/0)、
/// 12 = 属性の数 (R2004 から、属性があるときだけ)、MINSERT は 13・14 = 列・行の数、15・16 = 列・行の間隔。
/// 尺度は R14 までは BD 3 つ、R2000 からは BB の種類 (0: RD と DD 2 つ、1: X は 1 で DD 2 つ、2: RD 1 つで X = Y、3: 1)
fn insert(r: &mut Bits, v: i32, minsert: bool) -> R<()> {
    let ip = r.bd3()?;
    let (mut sx, mut sy) = (1.0, 1.0);
    if v <= 14 {
        sx = r.bd()?; sy = r.bd()?; r.bd()?;
    } else {
        match r.bb()? {
            0 => { sx = r.rd()?; sy = r.dd(sx)?; r.dd(sx)?; }
            1 => { sy = r.dd(1.0)?; r.dd(1.0)?; }
            2 => { sx = r.rd()?; sy = sx; }
            _ => {}
        }
    }
    let rot = r.bd()?;
    let ex = r.bd3()?;
    let has = r.bit()?;
    let owned = if v >= 18 && has { r.bl()? } else { 0 };
    {
        let o = rec();
        o[2] = ip[0]; o[3] = ip[1]; o[4] = ip[2]; o[5] = sx; o[6] = sy; o[7] = rot; o[8] = ex[0]; o[9] = ex[1]; o[10] = ex[2];
        o[11] = if has { 1.0 } else { 0.0 }; o[12] = owned as f64;
    }
    if minsert {
        let cols = r.bs()?;
        let rows = r.bs()?;
        let dx = r.bd()?;
        let dy = r.bd()?;
        let o = rec();
        o[13] = cols as f64; o[14] = rows as f64; o[15] = dx; o[16] = dy;
    }
    Ok(())
}

/// 【追加 0.9981】VIEWPORT (仕様書 20.4.40): REC 2・3 = 中心、4・5 = 幅と高さ (中心の Z は読み飛ばす)。R14 までは 6 = 0 でここまで
/// (見る範囲は拡張データにあり、読まない)。R2000 からは 6 = 1、7〜9 = 見る目標、10 = ねじれ、11 = 見る高さ、12・13 = 見る中心。
/// その後ろ (スナップ・グリッド・円のズーム・グリッドの主線 (R2007 から)・凍結した画層の数・状態の旗) は読めなくても止めず、
/// 14 = 後ろの読みの状態 (0 = 読めた、ほかは E_*)、15 = 凍結した画層の数、16 = 状態の旗
fn viewport(r: &mut Bits, v: i32) -> R<()> {
    let cx = r.bd()?;
    let cy = r.bd()?;
    r.bd()?;
    let w = r.bd()?;
    let h = r.bd()?;
    {
        let o = rec();
        o[2] = cx; o[3] = cy; o[4] = w; o[5] = h; o[6] = 0.0;
    }
    if v <= 14 { return Ok(()); }
    let t = r.bd3()?;
    let dir = r.bd3()?;   // 見る向き (目標点からカメラへ)
    let twist = r.bd()?;
    let vh = r.bd()?;
    for _ in 0..4 { r.bd()?; }
    let c = r.rd2()?;
    {
        let o = rec();
        o[6] = 1.0; o[7] = t[0]; o[8] = t[1]; o[9] = t[2]; o[10] = twist; o[11] = vh; o[12] = c[0]; o[13] = c[1]; o[17] = dir[0]; o[18] = dir[1]; o[19] = dir[2];
    }
    let tail = (|| -> R<(i32, i32)> {
        r.rd2()?; r.rd2()?; r.rd2()?;
        r.bs()?;
        if v >= 21 { r.bs()?; }
        let fc = r.bl()?;
        let st = r.bl()?;
        Ok((fc, st))
    })();
    let o = rec();
    match tail { Ok((fc, st)) => { o[14] = 0.0; o[15] = fc as f64; o[16] = st as f64; } Err(e) => { o[14] = e as f64; } }
    Ok(())
}

/// 【追加 0.10601】MTEXT (仕様書 20.4.46)。REC 2〜4 = 挿入点、5〜7 = 押し出し、8〜10 = X の向き、11 = 枠の幅、12 = 決めた高さ (R2007 から、前は 0)、
/// 13 = 文字の高さ、14 = 揃え、15〜17 = 文字 (ent_t)。書く向き・枠の大きさは読み飛ばす。
/// 後ろの欄は読めなくても止めずに続ける (0.10600 までの TypeScript の try と同じ。読めなかった所の位置から次を読む):
///   R2000 から 行送り: 18 = 状態 (-1 読まない・0 読めた・ほかは E_*)、19 = 倍率
///   R2004 から 背景: 20 = 状態、21 = 背景の旗、22 = 枠の倍率 (既定 1.5)、23 = 色 (CMC) を読んだか、24 = 色の番号、25 = 実 RGB (NaN = 無し)
///   R2018 から 段組み (背景が読めたときだけ): 26 = 状態 (-1 読まない・0 読めた・ほかは E_*)、27 = 注釈尺度でない印、28 = 決めた高さ、
///   29 = 段の種類、30 = 段の数、31 = 段の幅、32 = 間、33 = 高さ自動、34 = 逆向き、35 = 段ごとの高さの数 (OUT_F64)。
///   印が 0 ならそこまで (27 = 0)、段の数が 0〜1000 の外ならそこまで (35 = -1)
/// 36 = 向き (度、X の向きの角度。X の向きが 0 なら 0。【追加 0.11541】)
fn mtext(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32) -> R<()> {
    let mut out: Vec<u8> = Vec::new();
    let ins = r.bd3()?;
    let ex = r.bd3()?;
    let xd = r.bd3()?;
    let w = r.bd()?;
    let rh = if v >= 21 { r.bd()? } else { 0.0 };
    let th = r.bd()?;
    let att = r.bs()?;
    r.bs()?;
    r.bd()?;
    r.bd()?;
    ent_t(r, sr.as_deref_mut(), v, &mut out, 15)?;
    {
        let o = rec();
        o[2] = ins[0]; o[3] = ins[1]; o[4] = ins[2]; o[5] = ex[0]; o[6] = ex[1]; o[7] = ex[2]; o[8] = xd[0]; o[9] = xd[1]; o[10] = xd[2];
        o[11] = w; o[12] = rh; o[13] = th; o[14] = att as f64;
        o[18] = -1.0; o[20] = -1.0; o[26] = -1.0;
        o[36] = if xd[0] != 0.0 || xd[1] != 0.0 { atan2(xd[1], xd[0]) * 180.0 / PI } else { 0.0 };   // 【追加 0.11541】向き (度)
    }
    crate::set_result(out);
    if v < 15 { return Ok(()); }
    let sp = (|| -> R<(f64, f64)> { let style = r.bs()? as f64; Ok((style, r.bd()?)) })();
    match sp { Ok((style, ls)) => { let o = rec(); o[18] = 0.0; o[19] = ls; o[37] = style; } Err(e) => rec()[18] = e as f64 }   // 37 = 行間の型 (【追加 0.13901】)
    if v < 18 { return Ok(()); }
    let bg = (|| -> R<()> {
        r.bit()?;
        let bf = r.bl()?;
        let mut sc = 1.5;
        let o = rec();
        o[23] = 0.0;
        if bf & 1 != 0 || (v >= 32 && bf & 16 != 0) {
            sc = r.bd()?;
            // CMC (dwg-annot.ts の readDwgCmc): 番号 BS、R2004 からは値 BL・旗 RC と名前 (文字は読み飛ばす)
            let idx = r.bs()?;
            let val = r.bl()?;
            let fl = r.ub()?;
            let mut skip: Vec<u8> = Vec::new();
            if fl & 1 != 0 { ent_t(r, sr.as_deref_mut(), v, &mut skip, 60)?; }
            if fl & 2 != 0 { ent_t(r, sr.as_deref_mut(), v, &mut skip, 60)?; }
            let kind = ((val as u32) >> 24) & 0xFF;
            r.bl()?;
            let o = rec();
            o[23] = 1.0;
            o[24] = if kind == 0xC3 { (val & 0xFF) as f64 } else { idx as f64 };
            o[25] = if kind == 0xC2 { (val & 0xFFFFFF) as f64 } else { f64::NAN };
        }
        let o = rec();
        o[21] = bf as f64; o[22] = sc;
        Ok(())
    })();
    match bg { Ok(()) => rec()[20] = 0.0, Err(e) => { rec()[20] = e as f64; return Ok(()); } }
    if v < 32 { return Ok(()); }
    let cols = (|| -> R<()> {
        let o = rec();
        o[27] = 0.0; o[35] = 0.0;
        if !r.bit()? { return Ok(()); }
        rec()[27] = 1.0;
        r.bs()?; r.bit()?; r.bl()?; r.bd3()?; r.bd3()?; r.bd()?;
        let def_h = r.bd()?;
        r.bd()?; r.bd()?;
        let ty = r.bs()?;
        let o = rec();
        o[28] = def_h; o[29] = ty as f64;
        if ty > 0 && ty <= 2 {
            let count = r.bl()?;
            let width = r.bd()?;
            let gutter = r.bd()?;
            let auto = r.bit()?;
            let rev = r.bit()?;
            let o = rec();
            o[30] = count as f64; o[31] = width; o[32] = gutter; o[33] = if auto { 1.0 } else { 0.0 }; o[34] = if rev { 1.0 } else { 0.0 };
            if !(0..=1000).contains(&count) { o[35] = -1.0; return Ok(()); }
            let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
            f.clear();
            if !auto && ty == 2 { for _ in 0..count { let h = r.bd()?; f.push(h); } }
            rec()[35] = f.len() as f64;
        }
        Ok(())
    })();
    match cols { Ok(()) => rec()[26] = 0.0, Err(e) => rec()[26] = e as f64 }
    Ok(())
}

/// 【追加 0.10661】DIMENSION の各種 (仕様書 20.4.21〜20.4.28、弧の長さ 1003・折り曲げ半径 1013) の本体。
/// REC 2・3 = 文字の中点、4 = 実測値 (R2000 から。前は NaN)、5 = 種類ごとの尾部の状態 (0 読めた。読めなければ JS が知らせに数える)、
/// 6・7 = 定義点 (尾部が読めなければ文字の中点)、8 = 延長線の点があるか、9・10 = 延長線 1、11・12 = 延長線 2、13 = 回転 (LINEAR だけ。ほかは NaN)、
/// 14〜16 = 利用者の文字 (ent_t)。文字のバイトは RESULT
fn dimension(r: &mut Bits, sr: Option<&mut Bits>, v: i32, kind: i32) -> R<()> {
    let mut out: Vec<u8> = Vec::new();
    if v >= 24 { r.ub()?; }
    r.bd3()?;
    let tm = r.rd2()?;
    r.bd()?;
    r.ub()?;
    ent_t(r, sr, v, &mut out, 14)?;
    crate::set_result(out);
    r.bd()?; r.bd()?;
    r.bd()?; r.bd()?; r.bd()?;
    r.bd()?;
    let mut actual = f64::NAN;
    if v >= 15 { r.bs()?; r.bs()?; r.bd()?; actual = r.bd()?; }
    if v >= 21 { r.bit()?; r.bit()?; r.bit()?; }
    r.rd2()?;
    let o = rec();
    o[2] = tm[0]; o[3] = tm[1]; o[4] = actual;
    o[6] = tm[0]; o[7] = tm[1]; o[8] = 0.0; o[13] = f64::NAN;
    for i in 9..=12 { o[i] = 0.0; }
    o[5] = match dim_tail(r, kind) { Ok(()) => 0.0, Err(e) => e as f64 };
    Ok(())
}

fn dim_tail(r: &mut Bits, kind: i32) -> R<()> {   // 寸法の種類 kind ごとの後ろの部分 (定義点・補助点・回転角) を読む
    let (def, fp, rot): ([f64; 3], Option<([f64; 3], [f64; 3])>, f64);
    match kind {
        1013 => { let a = r.bd3()?; r.bd3()?; r.bd()?; r.bd3()?; r.bd3()?; def = a; fp = None; rot = f64::NAN; }
        1003 => {
            let c = r.bd3()?; let a = r.bd3()?; let b = r.bd3()?;
            r.bd3()?;
            r.bit()?; r.bd()?; r.bd()?; r.bit()?; r.bd3()?; r.bd3()?;
            def = c; fp = Some((a, b)); rot = f64::NAN;
        }
        21 | 22 => {
            let a = r.bd3()?; let b = r.bd3()?; let c = r.bd3()?;
            r.bd()?;
            rot = if kind == 21 { r.bd()? } else { f64::NAN };
            def = c; fp = Some((a, b));
        }
        20 => { let c = r.bd3()?; let a = r.bd3()?; let b = r.bd3()?; r.ub()?; def = c; fp = Some((a, b)); rot = f64::NAN; }
        23 => { let c = r.bd3()?; let a = r.bd3()?; let b = r.bd3()?; r.bd3()?; def = c; fp = Some((a, b)); rot = f64::NAN; }
        24 => { r.rd2()?; let a = r.bd3()?; let b = r.bd3()?; r.bd3()?; let c = r.bd3()?; def = c; fp = Some((a, b)); rot = f64::NAN; }
        _ => { let a = r.bd3()?; let b = r.bd3()?; r.bd()?; def = if kind == 25 { a } else { b }; fp = None; rot = f64::NAN; }
    }
    let o = rec();
    o[6] = def[0]; o[7] = def[1]; o[13] = rot;
    if let Some((a, b)) = fp { o[8] = 1.0; o[9] = a[0]; o[10] = a[1]; o[11] = b[0]; o[12] = b[1]; }
    Ok(())
}

/// 【追加 0.10721】CMC (dwg-annot.ts の readDwgCmc と同じ並び): REC[at] = 番号、at+1 = RGB (無ければ NaN)、at+2 = 値 (u32。R2000 までは NaN)。名前は読み飛ばす
fn cmc_rec(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32, at: usize) -> R<()> {
    let idx = r.bs()?;
    if v < 18 { let o = rec(); o[at] = idx as f64; o[at + 1] = f64::NAN; o[at + 2] = f64::NAN; return Ok(()); }
    let val = r.bl()?;
    let fl = r.ub()?;
    let mut skip: Vec<u8> = Vec::new();
    if fl & 1 != 0 { ent_t(r, sr.as_deref_mut(), v, &mut skip, 60)?; }
    if fl & 2 != 0 { ent_t(r, sr, v, &mut skip, 60)?; }
    let u = val as u32;
    let kind = (u >> 24) & 0xFF;
    let o = rec();
    o[at] = if kind == 0xC3 { (u & 0xFF) as f64 } else { idx as f64 };
    o[at + 1] = if kind == 0xC2 { (u & 0xFFFFFF) as f64 } else { f64::NAN };
    o[at + 2] = u as f64;
    Ok(())
}

/// MULTILEADER の数の上限 (dwg-annot.ts の MAX と同じ)。越えれば E_ML_COUNT (REC 40 = その数)
const ML_MAX: i32 = 5000;
fn ml_count(n: i32) -> R<i32> {   // MULTILEADER の数 n が上限の中か確かめる (外なら数を REC 40 に置いて止める)
    if !(0..=ML_MAX).contains(&n) { rec()[40] = n as f64; return Err(E_ML_COUNT); }
    Ok(n)
}

/// 【追加 0.10721】MULTILEADER (仕様書 20.4.48・20.4.86。並びは 0.10662 までの dwg-annot.ts の readDwgMLeader と同じ)。
/// OUT_F64: 根の数、根ごとに 点の有無・点 3・向きの有無・向き 3 (無ければ 0)・折れの長さ・線の数、線ごとに 点の数・点 X・Y・Z…。
/// REC 2 = 尺度、3 = 文字の高さ、4 = 矢印の大きさ、5 = 隙間、6 = 文字のそろえ方、7 = 内容 (0 無し・1 文字・2 ブロック)、
/// 8〜10 = 位置、11〜13 = 文字の向きかブロックの尺度、14 = 回転、15 = 幅、16 = 高さ、17 = 行送り、18〜20 = 色 (cmc_rec)、21〜23 = 文字 (ent_t)、
/// 24 = 引出線の種類、25〜27 = 引出線の色、28 = 着地、29 = 折れ、30 = 着地の距離、31 = スタイルの矢印の大きさ、32 = 線の数の合計。文字のバイトは RESULT
fn mleader(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    let mut txt: Vec<u8> = Vec::new();
    for i in 2..=32 { rec()[i] = 0.0; }
    if v >= 24 { r.bs()?; }
    let nr = ml_count(r.bl()?)?;
    out.push(nr as f64);
    let mut lines_all = 0;
    for _ in 0..nr {
        let hp = r.bit()?;
        let hd = r.bit()?;
        let c = if hp { r.bd3()? } else { [0.0; 3] };
        let d = if hd { r.bd3()? } else { [0.0; 3] };
        out.push(if hp { 1.0 } else { 0.0 }); out.extend_from_slice(&c);
        out.push(if hd { 1.0 } else { 0.0 }); out.extend_from_slice(&d);
        let nb = ml_count(r.bl()?)?;
        for _ in 0..nb { r.bd3()?; r.bd3()?; }
        r.bl()?;
        let dl = r.bd()?;
        out.push(dl);
        let nl = ml_count(r.bl()?)?;
        out.push(nl as f64);
        for _ in 0..nl {
            let np = ml_count(r.bl()?)?;
            out.push(np as f64);
            for _ in 0..np { let q = r.bd3()?; out.extend_from_slice(&q); }
            let nlb = ml_count(r.bl()?)?;
            for _ in 0..nlb { r.bd3()?; r.bd3()?; }
            r.bl()?;
            if v >= 24 {
                r.bs()?;
                cmc_rec(r, sr.as_deref_mut(), v, 41)?;
                r.bl()?; r.bd()?; r.bl()?;
            }
            lines_all += 1;
        }
        if v >= 24 { r.bs()?; }
    }
    let scale = r.bd()?;
    r.bd3()?;
    let th = r.bd()?;
    let asz = r.bd()?;
    let gap = r.bd()?;
    r.bs()?; r.bs()?;
    let align = r.bs()?;
    r.bs()?;
    {
        let o = rec();
        o[2] = scale; o[3] = th; o[4] = asz; o[5] = gap; o[6] = align as f64; o[32] = lines_all as f64;
    }
    if r.bit()? {
        ent_t(r, sr.as_deref_mut(), v, &mut txt, 21)?;
        r.bd3()?;
        let loc = r.bd3()?;
        let dir = r.bd3()?;
        let rot = r.bd()?; let w = r.bd()?; let h = r.bd()?; let sp = r.bd()?;
        r.bs()?;
        cmc_rec(r, sr.as_deref_mut(), v, 18)?;
        r.bs()?; r.bs()?;
        cmc_rec(r, sr.as_deref_mut(), v, 41)?;
        r.bd()?; r.bl()?; r.bit()?; r.bit()?;
        r.bs()?;
        r.bit()?;
        r.bd()?; r.bd()?;
        r.bit()?;
        let nc = ml_count(r.bl()?)?;
        for _ in 0..nc { r.bd()?; }
        r.bit()?; r.bit()?;
        let o = rec();
        o[7] = 1.0; o[8] = loc[0]; o[9] = loc[1]; o[10] = loc[2]; o[11] = dir[0]; o[12] = dir[1]; o[13] = dir[2];
        o[14] = rot; o[15] = w; o[16] = h; o[17] = sp;
    } else if r.bit()? {
        r.bd3()?;
        let loc = r.bd3()?;
        let sc = r.bd3()?;
        let rot = r.bd()?;
        cmc_rec(r, sr.as_deref_mut(), v, 18)?;
        for _ in 0..16 { r.bd()?; }
        let o = rec();
        o[7] = 2.0; o[8] = loc[0]; o[9] = loc[1]; o[10] = loc[2]; o[11] = sc[0]; o[12] = sc[1]; o[13] = sc[2]; o[14] = rot;
    }
    r.bd3()?; r.bd3()?; r.bd3()?; r.bit()?;
    if v >= 24 { r.bs()?; r.bs()?; }
    r.bl()?;
    let lt = r.bs()?;
    cmc_rec(r, sr, v, 25)?;
    r.bl()?;
    let landing = r.bit()?;
    let dogleg = r.bit()?;
    let ld = r.bd()?;
    let sa = r.bd()?;
    crate::set_result(txt);
    let o = rec();
    o[24] = lt as f64; o[28] = if landing { 1.0 } else { 0.0 }; o[29] = if dogleg { 1.0 } else { 0.0 }; o[30] = ld; o[31] = sa;
    Ok(())
}

/// 1 つの図形の中の件数の上限 (src/common/limits.ts の DWG_ITEM_COUNT と同じ)
pub(crate) const ITEM_COUNT: i32 = 200_000;

/// 【追加 0.10722】HATCH の数の確かめ (0.10721 までの dwg-hatch.ts の checkCount)。what は JS の文の表の番号
/// (0 境界・1 頂点・2 辺・3 結び目・4 制御点・5 フィットポイント・6 グラデーションの色・7 模様の線・8 破線)
fn hatch_count(n: i32, what: i32) -> R<i32> {
    if !(0..=ITEM_COUNT).contains(&n) { let o = rec(); o[40] = n as f64; o[41] = what as f64; return Err(E_HATCH_COUNT); }
    Ok(n)
}
/// HATCH・MPOLYGON の色 (dwg-hatch.ts の readCmc と同じ並び)。out に 種類 (0 無し・1 番号・2 RGB) と値を積む
fn hatch_cmc(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32, out: &mut Vec<f64>) -> R<()> {
    if v < 18 {
        let n = r.bs()?;
        if n > 0 && n < 256 { out.push(1.0); out.push(n as f64); } else { out.push(0.0); out.push(0.0); }
        return Ok(());
    }
    r.bs()?;
    let val = r.bl()? as u32;
    let f = r.ub()?;
    let mut skip: Vec<u8> = Vec::new();
    if f & 1 != 0 { ent_t(r, sr.as_deref_mut(), v, &mut skip, 60)?; }
    if f & 2 != 0 { ent_t(r, sr, v, &mut skip, 60)?; }
    let kind = val >> 24;
    if kind == 0xC2 { out.push(2.0); out.push((val & 0xFFFFFF) as f64); }
    else if kind == 0xC3 && (val & 255) > 0 { out.push(1.0); out.push((val & 255) as f64); }
    else { out.push(0.0); out.push(0.0); }
    Ok(())
}
/// 模様の定義 (0.10721 までの dwg-hatch.ts の readPattern の並び)。【変更 0.11222】間隔・角度の計算 (0.11221 までの dwg-hatch.ts の
/// patternFrom・hatchLineSpacing) もここで。out[hdr] = 読み終えたときの既定の角度 (度)、hdr+1 = 既定の間隔 (3.175 × 尺度、尺度 0 は 1)、
/// hdr+2 = 読み終えた線の組の数、hdr+3・hdr+4 = 1 本目の線の組の間隔と角度 (度。間隔が正でなければ NaN)。
/// 続けて線の組ごとに 使えるか (数がすべて有限なら 1)・角度 (度)・基準点 X・Y・ずれ X・Y・破線の数・破線
fn hatch_pattern(r: &mut Bits, out: &mut Vec<f64>, hdr: usize) -> R<()> {
    out[hdr + 3] = f64::NAN; out[hdr + 4] = f64::NAN;
    let pa = r.bd()?; let sc = r.bd()?;
    out[hdr] = pa * 180.0 / std::f64::consts::PI;
    out[hdr + 1] = 3.175 * (if sc == 0.0 || sc.is_nan() { 1.0 } else { sc });
    r.bit()?;
    let nl = hatch_count(r.bs()?, 7)?;
    for i in 0..nl {
        let la = r.bd()?; let bx = r.bd()?; let by = r.bd()?; let ox = r.bd()?; let oy = r.bd()?;
        let nd = hatch_count(r.bs()?, 8)?;
        let mut d: Vec<f64> = Vec::with_capacity(nd as usize);
        for _ in 0..nd { d.push(r.bd()?); }
        let ok = [la, bx, by, ox, oy].iter().all(|v| v.is_finite()) && d.iter().all(|v| v.is_finite());
        let deg = la * 180.0 / std::f64::consts::PI;
        out.push(if ok { 1.0 } else { 0.0 }); out.push(deg); out.push(bx); out.push(by); out.push(ox); out.push(oy); out.push(nd as f64); out.extend_from_slice(&d);
        out[hdr + 2] += 1.0;
        if i == 0 {
            let sp = (-sin(la) * ox + cos(la) * oy).abs();   // 模様の線の間隔 (線の向きに直角なずれ)
            if sp > 0.0 { out[hdr + 3] = sp; out[hdr + 4] = deg; }
        }
    }
    Ok(())
}

/// 【追加 0.10723】MPOLYGON (並びは 0.10722 までの dwg-hatch.ts の readDwgMPolygon と同じ)。グラデーションは読み進めるだけ。
/// REC 2〜4 = 押し出し、5〜7 = 模様の名前 (ent_t)、8 = 塗りの印、9 = 後ろの欄の進み (0 なし・1 模様の種類・2 模様・3 塗りの色・4 ずらしまで)、
/// 10・11 = 塗りの色 (種類 0 無し・1 番号・2 RGB と値)、12・13 = ずらし。文字のバイトは RESULT。
/// OUT_F64: 境界の数、境界ごとに 閉じ・点の数・点 X・Y (【変更 0.11002】ふくらみは common/geom.rs で点に)、続けて 模様の角度・尺度・読み終えた線の組の数と線の組 (hatch_pattern)
fn mpolygon(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    let mut txt: Vec<u8> = Vec::new();
    r.bs()?;
    if v >= 18 {
        let mut g: Vec<f64> = Vec::new();
        r.bl()?; r.bl()?; r.bd()?; r.bd()?; r.bl()?; r.bd()?;
        let nc = hatch_count(r.bl()?, 6)?;
        for _ in 0..nc { r.bd()?; hatch_cmc(r, sr.as_deref_mut(), v, &mut g)?; }
        let mut skip: Vec<u8> = Vec::new();
        ent_t(r, sr.as_deref_mut(), v, &mut skip, 60)?;
    }
    r.bd()?;
    let ex = r.bd3()?;
    ent_t(r, sr.as_deref_mut(), v, &mut txt, 5)?;
    crate::set_result(txt);
    let solid = r.bit()?;
    { let o = rec(); o[2] = ex[0]; o[3] = ex[1]; o[4] = ex[2]; o[8] = if solid { 1.0 } else { 0.0 }; o[9] = 0.0; o[10] = 0.0; o[11] = 0.0; o[12] = 0.0; o[13] = 0.0; }
    let np = hatch_count(r.bl()?, 0)?;
    out.push(np as f64);
    let mut lp: Vec<f64> = Vec::new();
    let mut e: Vec<f64> = Vec::new();
    for _ in 0..np {
        let cl = r.bit()?; let hb = r.bit()?; let n = hatch_count(r.bl()?, 1)?;
        let mut pts: Vec<f64> = Vec::with_capacity(2 * n as usize);
        let mut bs: Vec<f64> = Vec::new();
        for _ in 0..n { let a = r.rd2()?; pts.extend_from_slice(&a); if hb { let b = r.bd()?; bs.push(b); } }
        // 【変更 0.11002】ふくらみを点の列にするのも部品 (common/geom.rs)。閉じていない境界も塗りは終わりから始めへまっすぐ閉じる
        lp.clear();
        if hb { e.clear(); bulge_points(&pts, &bs, cl, &mut e); append_edge(&mut lp, &e); } else { append_edge(&mut lp, &pts); }
        out.push(if cl { 1.0 } else { 0.0 }); out.push((lp.len() / 2) as f64); out.extend_from_slice(&lp);
    }
    let at = out.len();
    out.extend_from_slice(&[0.0; 5]);   // 【変更 0.11222】模様の頭は 5 つ (hatch_pattern)
    let _ = (|| -> R<()> {
        r.bs()?;
        rec()[9] = 1.0;
        if !solid { hatch_pattern(r, out, at)?; }
        rec()[9] = 2.0;
        let mut c: Vec<f64> = Vec::new();
        hatch_cmc(r, sr.as_deref_mut(), v, &mut c)?;
        { let o = rec(); o[9] = 3.0; o[10] = c[0]; o[11] = c[1]; }
        let off = r.rd2()?;
        let o = rec();
        o[9] = 4.0; o[12] = off[0]; o[13] = off[1];
        Ok(())
    })();
    Ok(())
}

/// 接線らしい実数か (dwg-hatch.ts の tangentLike)
fn tangent_like(v: f64) -> bool { v.is_finite() && (v == 0.0 || (v.abs() >= 1e-9 && v.abs() <= 1e8)) }

/// 【追加 0.10722】HATCH (仕様書 20.4.75。並びは 0.10721 までの dwg-hatch.ts の readDwgHatch と同じ)。
/// REC 2 = 高さ、3〜5 = 押し出し、6〜8 = 模様の名前 (ent_t)、9 = 塗りの印、10〜12 = グラデーションの名前 (ent_t)。文字のバイトは RESULT。
/// OUT_F64 (順に): R2004 からは グラデーション (印・向き・ずれ・1 色・色合い・色の数、色ごとに 種類と値)、境界の数、境界ごとに 印・点の数・
/// 点 X・Y (【変更 0.11002】辺は cad_geom.rs で点の列にしてつなぐ。0.11001 までは辺の種類と値を返した)、
/// 続けて 方式 (読めなければ 0)・模様の状態 (0 読めた)・角度・尺度・読み終えた線の組の数、線の組ごとに 角度・基準点・ずれ・破線の数・破線
fn hatch(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    let mut txt: Vec<u8> = Vec::new();
    { let o = rec(); o[10] = 0.0; o[11] = 0.0; o[12] = 0.0; }
    if v >= 18 {
        let on = r.bl()?; r.bl()?;
        let ang = r.bd()?; let shift = r.bd()?; let one = r.bl()? != 0; let tint = r.bd()?;
        let nc = hatch_count(r.bl()?, 6)?;
        out.push(on as f64); out.push(ang); out.push(shift); out.push(if one { 1.0 } else { 0.0 }); out.push(tint); out.push(nc as f64);
        for _ in 0..nc { r.bd()?; hatch_cmc(r, sr.as_deref_mut(), v, out)?; }
        ent_t(r, sr.as_deref_mut(), v, &mut txt, 10)?;
    }
    let elev = r.bd()?;
    let ex = r.bd3()?;
    ent_t(r, sr, v, &mut txt, 6)?;
    crate::set_result(txt);
    let solid = r.bit()?;
    r.bit()?;
    { let o = rec(); o[2] = elev; o[3] = ex[0]; o[4] = ex[1]; o[5] = ex[2]; o[9] = if solid { 1.0 } else { 0.0 }; }
    let np = hatch_count(r.bl()?, 0)?;
    out.push(np as f64);
    // 【変更 0.11002】辺を点の列にするのも部品 (cad_geom.rs)。0.11001 までは辺の値を返し、JS (dwg-hatch.ts) が点にした
    let mut lp: Vec<f64> = Vec::new();
    let mut e: Vec<f64> = Vec::new();
    for _ in 0..np {
        let flag = r.bl()?;
        lp.clear();
        if flag & 2 != 0 {
            let hb = r.bit()?; let cl = r.bit()?; let n = hatch_count(r.bl()?, 1)?;
            let mut pts: Vec<f64> = Vec::with_capacity(2 * n as usize);
            let mut bs: Vec<f64> = Vec::new();
            for _ in 0..n { let a = r.rd2()?; pts.extend_from_slice(&a); if hb { let b = r.bd()?; bs.push(b); } }
            if hb { e.clear(); bulge_points(&pts, &bs, cl, &mut e); append_edge(&mut lp, &e); } else { append_edge(&mut lp, &pts); }
        } else {
            let ne = hatch_count(r.bl()?, 2)?;
            for _ in 0..ne {
                let ty = r.ub()?;
                e.clear();
                match ty {
                    1 => { let a = r.rd2()?; let b = r.rd2()?; e.extend_from_slice(&a); e.extend_from_slice(&b); }
                    2 => {
                        let c = r.rd2()?; let rad = r.bd()?; let sa = r.bd()?; let ea = r.bd()?; let ccw = r.bit()?;
                        arc_points(c[0], c[1], rad, sa, ea, ccw, &mut e);
                    }
                    3 => {
                        let c = r.rd2()?; let m = r.rd2()?; let ra = r.bd()?; let sa = r.bd()?; let ea = r.bd()?; let ccw = r.bit()?;
                        ellipse_points(c[0], c[1], m[0], m[1], ra, sa, ea, ccw, &mut e);
                    }
                    4 => {
                        let deg = r.bl()?; let rat = r.bit()?;
                        r.bit()?;
                        let nk = hatch_count(r.bl()?, 3)?; let nc = hatch_count(r.bl()?, 4)?;
                        let mut knots: Vec<f64> = Vec::with_capacity(nk as usize);
                        for _ in 0..nk { let k = r.bd()?; knots.push(k); }
                        let mut ctrl: Vec<f64> = Vec::with_capacity(2 * nc as usize);
                        let mut ws: Vec<f64> = Vec::new();
                        for _ in 0..nc { let a = r.rd2()?; ctrl.extend_from_slice(&a); if rat { let w = r.bd()?; ws.push(w); } }
                        let mut fit: Vec<f64> = Vec::new();
                        if v >= 24 {
                            let nf = hatch_count(r.bl()?, 5)?;
                            for _ in 0..nf { let a = r.rd2()?; fit.extend_from_slice(&a); }
                            let mut tan = nf > 0;
                            if !tan {
                                let save = r.pos;
                                tan = (|| -> R<bool> { Ok([r.rd()?, r.rd()?, r.rd()?, r.rd()?].iter().all(|&x| tangent_like(x))) })().unwrap_or(false);
                                r.pos = save;
                            }
                            if tan { r.rd2()?; r.rd2()?; }
                        }
                        if !spline_points(deg as i64, &knots, &ctrl, if rat { Some(&ws) } else { None }, &mut e).map_err(|_| E_SPL_CTRL)? {
                            e.extend_from_slice(if fit.len() >= 4 { &fit } else { &ctrl });
                        }
                    }
                    _ => { rec()[40] = ty as f64; return Err(E_HATCH_EDGE); }
                }
                append_edge(&mut lp, &e);
            }
        }
        out.push(flag as f64); out.push((lp.len() / 2) as f64); out.extend_from_slice(&lp);
        r.bl()?;
    }
    // 模様の定義。ここから先が読めなくても境界は描ける (JS が状態を見て既定の間隔にする)
    let at = out.len();
    out.extend_from_slice(&[0.0; 7]);   // 方式・状態と模様の頭 5 つ (【変更 0.11222】hatch_pattern)
    let st = (|| -> R<()> {
        let hs = r.bs()?;
        out[at] = hs as f64;
        r.bs()?;
        if solid { return Ok(()); }
        hatch_pattern(r, out, at + 2)
    })();
    out[at + 1] = match st { Ok(()) => 0.0, Err(e) => e as f64 };
    Ok(())
}

/// 【追加 0.10662】LEADER (仕様書 20.4.46、LibreDWG の dwg.spec と照らした並び)。
/// REC 2 = 注記の種類、3 = 線の種類 (1 スプライン)、4 = 図形にしない (1: 点の数が範囲の外か 2 つ未満)、5 = 後ろの欄の状態 (0 読めた)、
/// 6・7 = X の向き、8 = 引っかけ線の向きの印、9 = 矢印あり、10 = 矢印の種類、11 = 矢印の大きさ (R14 まで。後は 0)、12 = 点の数。
/// 13 = 引っかけ線を足すか、14・15 = その向き (【変更 0.11541】前は JS で計算)。OUT_F64: 点 X・Y
fn leader(r: &mut Bits, v: i32) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    r.bit()?;
    let ann = r.bs()?;
    let path = r.bs()?;
    let n = r.bl()?;
    let o = rec();
    for i in 2..=12 { o[i] = 0.0; }
    o[2] = ann as f64; o[3] = path as f64; o[4] = 1.0;
    if !(0..=ITEM_COUNT).contains(&n) { return Ok(()); }
    for _ in 0..n {
        let q = r.bd3()?;
        out.push(q[0]); out.push(q[1]);
    }
    let o = rec();
    o[12] = n as f64;
    if n < 2 { return Ok(()); }
    o[4] = 0.0;
    o[5] = match leader_tail(r, v) { Ok(()) => 0.0, Err(e) => e as f64 };
    if o[5] == 0.0 { leader_hook(&out[..], ann, path, v); }
    Ok(())
}

/// 【追加 0.11541】引っかけ線 (文字へ水平に折れる短い線)。DWG は頂点に持たず、AutoCAD は描くときに足す (DXF には足した頂点を書く)。
/// R2000 からは印が無く、文字・公差の直線の引出線で最後の区間と X の向きの角度が 15° を超えるときに付く (acadrust の
/// derived_hookline_enabled、MPL-2.0 の情報)。R13・R14 は矢印の種類の 8。向きは X の逆向き (引っかけ線の向きの印が 1 なら X の向き)。
/// REC 13 = 足すか、14・15 = 向き。0.11531 までは dwg-base.ts の _entLeader (凍結した写しは tests/unit/ref/dwg-ts/dwg-base.ts、dwg-ent-body.test.ts で比べる)
fn leader_hook(pts: &[f64], ann: i32, path: i32, v: i32) {
    let o = rec();
    o[13] = 0.0; o[14] = 0.0; o[15] = 0.0;
    let n = pts.len() / 2;
    if path == 1 || n < 2 || !(ann == 0 || ann == 1) { return; }
    let (sx, sy) = (pts[2 * n - 2] - pts[2 * n - 4], pts[2 * n - 1] - pts[2 * n - 3]);
    let (xl, sl) = (hypot2(o[6], o[7]), hypot2(sx, sy));
    if !(xl > 1e-12 && sl > 1e-12) { return; }
    let (ux, uy) = (o[6] / xl, o[7] / xl);
    let mut ang = acos(js_max(-1.0, js_min(1.0, (sx * ux + sy * uy) / sl))) * 180.0 / PI;
    if ang > 90.0 { ang = 180.0 - ang; }
    let on = if v <= 14 { (o[10] as i64) & 8 != 0 } else { ang > 15.0 + 1e-8 };
    if on { o[13] = 1.0; if o[8] != 0.0 { o[14] = -ux; o[15] = -uy; } else { o[14] = ux; o[15] = uy; } }
}

fn leader_tail(r: &mut Bits, v: i32) -> R<()> {   // LEADER の後ろの部分 (方向・矢印の有無・注記の種類・矢印の大きさ) を読んで結果の欄に残す
    r.bd3()?; r.bd3()?;
    let xd = r.bd3()?;
    r.bd3()?;
    if v >= 14 { r.bd3()?; }
    if v <= 14 { r.bd()?; }
    if v <= 21 { r.bd()?; r.bd()?; }
    let same = r.bit()?;
    let arrow = r.bit()?;
    let at = r.bs()?;
    let asz = if v <= 14 { r.bd()? } else { 0.0 };
    let o = rec();
    o[6] = xd[0]; o[7] = xd[1]; o[8] = if same { 1.0 } else { 0.0 }; o[9] = if arrow { 1.0 } else { 0.0 }; o[10] = at as f64; o[11] = asz;
    Ok(())
}

/// 【追加 0.10662】MLINE (仕様書 20.4.47)。REC 2 = 旗 (開閉)、3 = 線の数、4 = 頂点の数、5 = 図形にしない (1: 数が上限を越えた。そこで止める)。
/// OUT_F64: 頂点ごとに 位置 X・Y、向き X・Y、留めの向き X・Y、続けて線ごとに 媒介変数の数と値 (面の媒介変数は読み飛ばす)
fn mline(r: &mut Bits) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    r.bd()?;
    r.ub()?;
    r.bd3()?; r.bd3()?;
    let oc = r.bs()?;
    let ls = r.ub()?;
    let nv = r.bs()?;
    let o = rec();
    o[2] = oc as f64; o[3] = ls as f64; o[4] = nv as f64; o[5] = 1.0;
    if !(ls <= 64 && nv <= ITEM_COUNT) { return Ok(()); }
    for _ in 0..nv {
        let q = r.bd3()?; let d = r.bd3()?; let m = r.bd3()?;
        out.push(q[0]); out.push(q[1]); out.push(d[0]); out.push(d[1]); out.push(m[0]); out.push(m[1]);
        for _ in 0..ls {
            let ns = r.bs()?;
            if ns > 1024 { return Ok(()); }
            out.push(ns as f64);
            for _ in 0..ns { let x = r.bd()?; out.push(x); }
            let na = r.bs()?;
            if na > 1024 { return Ok(()); }
            for _ in 0..na { r.bd()?; }
        }
    }
    rec()[5] = 0.0;
    Ok(())
}

/// 【追加 0.10761】IMAGE・WIPEOUT (仕様書 20.4.80・20.4.81) の枠と切り抜き。画像の本体は DWG の中に無い。
/// REC 2〜4 = 挿入点、5〜7 = 画素の u、8〜10 = 画素の v、11・12 = 大きさ、13 = 表示の印、14 = 切り抜くか、15 = 図形にしない (WIPEOUT の点の数が範囲の外)、
/// 16 = 後ろの欄の状態 (IMAGE だけ。0 読めた。WIPEOUT は読めなければ止める)、17 = 表示の印を読めたか、18 = 切り抜きの点の数、19 = 切り抜きが反転か。
/// OUT_F64: 切り抜きの点 X・Y (種類 1 の四角は 4 隅にして返す。点の数が範囲の外の IMAGE は 0 個)
fn image_frame(r: &mut Bits, v: i32, wipe: bool) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    r.bl()?;
    let ins = r.bd3()?; let u = r.bd3()?; let vv = r.bd3()?;
    let size = r.rd2()?;
    {
        let o = rec();
        o[2] = ins[0]; o[3] = ins[1]; o[4] = ins[2]; o[5] = u[0]; o[6] = u[1]; o[7] = u[2]; o[8] = vv[0]; o[9] = vv[1]; o[10] = vv[2];
        o[11] = size[0]; o[12] = size[1];
        for i in 13..=19 { o[i] = 0.0; }
    }
    let tail = |r: &mut Bits, out: &mut Vec<f64>| -> R<()> {
        let dp = r.bs()?;
        { let o = rec(); o[13] = dp as f64; o[17] = 1.0; }
        let clipping = r.bit()?;
        rec()[14] = if clipping { 1.0 } else { 0.0 };
        r.ub()?; r.ub()?; r.ub()?;
        if v >= 24 { let inv = r.bit()?; rec()[19] = if inv { 1.0 } else { 0.0 }; }   // 切り抜きの向き (R2010 から。1 = 反転)
        let ct = r.bs()?;
        if ct == 1 {
            let a = r.rd2()?; let b = r.rd2()?;
            out.extend_from_slice(&[a[0], a[1], b[0], a[1], b[0], b[1], a[0], b[1]]);
        } else {
            let n = r.bl()?;
            if !(3..=POLY_POINTS).contains(&n) { if wipe { rec()[15] = 1.0; } return Ok(()); }
            for _ in 0..n { let q = r.rd2()?; out.extend_from_slice(&q); }
        }
        Ok(())
    };
    if wipe { tail(r, out)?; }
    else { let st = tail(r, out); rec()[16] = match st { Ok(()) => 0.0, Err(e) => e as f64 }; }
    rec()[18] = (out.len() / 2) as f64;
    Ok(())
}

/// 【追加 0.10761】PDF・DWF・DGN の下敷き (libdxfrw の DRW_Underlay::parseDwg の並び)。REC 2〜4 = 挿入点、5 = 回転、6・7 = 尺度 X・Y、
/// 8 = 図形にしない (切り抜きの点の数が範囲の外)、9 = 切り抜きの点の数。OUT_F64: 切り抜きの点 X・Y
fn underlay(r: &mut Bits) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    r.bd3()?;
    let ins = r.bd3()?; let rot = r.bd()?; let sx = r.bd()?; let sy = r.bd()?;
    r.bd()?;
    let flags = r.ub()?; r.ub()?; r.ub()?;   // 印 (2 = 表示する)・濃さ・薄さ
    let n = r.bl()?;
    let o = rec();
    o[10] = flags as f64;
    o[2] = ins[0]; o[3] = ins[1]; o[4] = ins[2]; o[5] = rot; o[6] = sx; o[7] = sy; o[8] = 0.0; o[9] = 0.0;
    if !(0..=POLY_POINTS).contains(&n) { o[8] = 1.0; return Ok(()); }
    for _ in 0..n { let q = r.rd2()?; out.extend_from_slice(&q); }
    rec()[9] = n as f64;
    Ok(())
}

/// 【追加 0.10762】MESH (細分割メッシュ。LibreDWG の dwg2.spec の並び: 版 BS・水密 B・細分割の頂点数 BL、頂点数 BL と頂点 3BD、
/// 面の並びの長さ BL と並び BL、辺の数 BL と両端 BL×2)。REC 2 = 図形にしない (数が範囲の外)、3 = 頂点の数、4 = 面の並びの長さ、5 = 辺の数。
/// OUT_F64: 頂点 X・Y、面の並び、辺の両端
fn mesh_sub(r: &mut Bits) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    { let o = rec(); o[2] = 1.0; o[3] = 0.0; o[4] = 0.0; o[5] = 0.0; }
    r.bs()?; r.bit()?; r.bl()?;
    let nv = r.bl()?;
    if !(1..=POLY_POINTS).contains(&nv) { return Ok(()); }
    for _ in 0..nv { let q = r.bd3()?; out.push(q[0]); out.push(q[1]); }
    let nf = r.bl()?;
    if !(0..=POLY_POINTS).contains(&nf) { return Ok(()); }
    for _ in 0..nf { let x = r.bl()?; out.push(x as f64); }
    let ne = r.bl()?;
    if !(0..=POLY_POINTS).contains(&ne) { return Ok(()); }
    for _ in 0..ne { let a = r.bl()?; let b = r.bl()?; out.push(a as f64); out.push(b as f64); }
    let o = rec();
    o[2] = 0.0; o[3] = nv as f64; o[4] = nf as f64; o[5] = ne as f64;
    Ok(())
}

/// 【追加 0.10762】SHAPE (仕様書 20.4.32 の前半): REC 2〜4 = 挿入点、5 = 大きさ、6 = 回転 (弧度)
fn shape(r: &mut Bits) -> R<()> {
    let p = r.bd3()?; let size = r.bd()?; let rot = r.bd()?;
    let o = rec();
    o[2] = p[0]; o[3] = p[1]; o[4] = p[2]; o[5] = size; o[6] = rot;
    Ok(())
}

/// 【追加 0.10763】OLE2FRAME (74) と R13・R14 の OLEFRAME (43)。並びは 種類 BS・(R2000 から) 空間 BS・データの長さ BL、データの頭 = RS・
/// 左上・右上・右下・左下の 3RD (LibreDWG の dwg.spec)。REC 2 = 枠を描くか (0 / 1)、3・4 = 左上 X・Y、5・6 = 右下 X・Y。
/// データが 128 バイトより短ければ角を読まない。OLEFRAME は中身が仕様書に無いので、4 つの角が軸に沿った長方形をなすときだけ描く
fn ole(r: &mut Bits, v: i32, r13: bool) -> R<()> {
    let o = rec();
    o[2] = 0.0;
    r.bs()?;
    if v >= 15 { r.bs()?; }
    let size = r.bl()?;
    if !(size >= 128) { return Ok(()); }
    r.rs()?;
    let mut c = [[0f64; 3]; 4];
    for (i, q) in c.iter_mut().enumerate() {
        if !r13 && i == 3 { break; }   // OLE2FRAME は右下まで
        for x in q.iter_mut() { *x = r.rd()?; }
    }
    let (ul, lr) = (c[0], c[2]);
    if r13 {
        let ok = c.iter().all(|q| q.iter().all(|x| x.is_finite() && x.abs() < 1e12));
        if !ok { return Ok(()); }
        let mx = c.iter().flatten().fold(1f64, |m, x| m.max(x.abs()));
        let tol = 1e-9 * mx;
        let eq = |a: f64, b: f64| (a - b).abs() <= tol;
        let [ul, ur, lr, ll] = c;
        if !eq(ul[1], ur[1]) || !eq(ll[1], lr[1]) || !eq(ul[0], ll[0]) || !eq(ur[0], lr[0]) { return Ok(()); }
    }
    o[2] = 1.0; o[3] = ul[0]; o[4] = ul[1]; o[5] = lr[0]; o[6] = lr[1];
    Ok(())
}

/// 【追加 0.10801】円弧に沿う文字 (ARCALIGNEDTEXT)。並びは LibreDWG の dwg2.spec: 高さ・幅の倍率・字間 (数を文字で)・スタイル・書体・
/// 大きな書体・文字・円弧からの離れ・右と左の空き (数を文字で)・中心 3BD・半径 BD・始めと終わりの角度 BD・押し出し 3BD・円弧の色 BL・
/// BS が 6 つ・揃え・逆・ウィザード・位置・向き (BS)。文字 10 個は REC 10 + 3i (ent_t、i = 0〜9、数を文字にしたものも JS が読む)、
/// 2〜4 = 中心、5 = 半径、6・7 = 始めと終わりの角度 (弧度)、8 = 揃え、9 = 逆、40 = 位置、41 = 向き。文字のバイトは RESULT
fn arc_text(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32) -> R<()> {
    let mut out: Vec<u8> = Vec::new();
    for i in 0..10 { ent_t(r, sr.as_deref_mut(), v, &mut out, 10 + 3 * i)?; }
    let c = r.bd3()?; let radius = r.bd()?; let sa = r.bd()?; let ea = r.bd()?;
    r.bd3()?; r.bl()?;
    for _ in 0..6 { r.bs()?; }
    let align = r.bs()?; let reverse = r.bs()?;
    r.bs()?;
    let position = r.bs()?; let direction = r.bs()?;
    crate::set_result(out);
    let o = rec();
    o[2] = c[0]; o[3] = c[1]; o[4] = c[2]; o[5] = radius; o[6] = sa; o[7] = ea;
    o[8] = align as f64; o[9] = reverse as f64; o[40] = position as f64; o[41] = direction as f64;
    Ok(())
}

/// 【追加 0.10802】埋め込まれた複数行の文字 (地理位置の印・R2018 の複数行の属性)。図形の共通の部分 (データの流れの分だけ) と MTEXT の欄
/// (20.4.46 と同じ並び、R2007 からの四角の高さを含む)。REC at〜at+2 = 挿入点、at+3 = 幅、at+4 = 文字の高さ、at+5 = 付け位置、at+6〜at+8 = X の向き、
/// 文字は REC tat (ent_t)。dwg-annot.ts の readDwgEmbeddedMtext (0.10801 まで) と同じ並び
fn embedded_mtext(r: &mut Bits, sr: Option<&mut Bits>, v: i32, out: &mut Vec<u8>, at: usize, tat: usize) -> R<()> {
    r.bb()?; r.bl()?; r.bit()?; r.bit()?; r.bs()?; r.bd()?;
    r.bb()?; r.bb()?; r.ub()?; r.bb()?;
    r.bit()?; r.bit()?; r.bit()?;
    r.bs()?; r.ub()?;
    let ins = r.bd3()?;
    r.bd3()?;
    let xdir = r.bd3()?;
    let width = r.bd()?;
    r.bd()?;
    let height = r.bd()?;
    let attachment = r.bs()?;
    r.bs()?;
    r.bd()?; r.bd()?;
    ent_t(r, sr, v, out, tat)?;
    let o = rec();
    o[at] = ins[0]; o[at + 1] = ins[1]; o[at + 2] = ins[2]; o[at + 3] = width; o[at + 4] = height; o[at + 5] = attachment as f64;
    o[at + 6] = xdir[0]; o[at + 7] = xdir[1]; o[at + 8] = xdir[2];
    Ok(())
}

/// 【追加 0.10802】地理位置の印 (GEOPOSITIONMARKER、R2014 から)。並びは LibreDWG の dwg2.spec: 版 BL・位置 3BD・半径 BD・メモ T・
/// 引出しの隙間 BD・文字を見せる B・揃え RC・枠の文字 B (立てば埋め込みの MTEXT)。REC 2〜4 = 位置、5 = 半径、6 = 文字を見せる、
/// 7 = 枠の文字、8 = 埋め込みの MTEXT (0 無し・1 読めた・2 途中で止まった)、9 = 止まったときの状態、10〜12 = メモ (ent_t)、
/// 13〜15 = 埋め込みの文字 (ent_t)、16〜24 = 埋め込みの数 (embedded_mtext)。文字のバイトは RESULT
fn position_marker(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32) -> R<()> {
    let mut out: Vec<u8> = Vec::new();
    let o = rec();
    o[13] = 0.0; o[14] = 0.0; o[15] = 0.0;
    r.bl()?;
    let p = r.bd3()?; let rad = r.bd()?;
    ent_t(r, sr.as_deref_mut(), v, &mut out, 10)?;
    r.bd()?;
    let visible = r.bit()?;
    r.ub()?;
    let framed = r.bit()?;
    let (mut em, mut est) = (0.0, 0);
    if framed {
        match embedded_mtext(r, sr, v, &mut out, 16, 13) {
            Ok(()) => em = 1.0,
            Err(e) => { em = 2.0; est = e; }
        }
    }
    crate::set_result(out);
    let o = rec();
    o[2] = p[0]; o[3] = p[1]; o[4] = p[2]; o[5] = rad;
    o[6] = visible as i32 as f64; o[7] = framed as i32 as f64; o[8] = em; o[9] = est as f64;
    Ok(())
}

/// 【追加 0.10642】SPLINE (仕様書 20.4.37)。HELIX も前半は同じ並び (後半は読まない)。
/// REC 2 = 場合 (1 制御点・2 通過点)、3 = 閉じた通過点 (R2013 からの旗の 4)、4 = 媒介変数の取り方、5 = 次数、
/// 6 = 旗 (1 閉じた・2 周期・4 有理)、7〜9 = 始めの接線、10〜12 = 終わりの接線、13 = 通過点の数、14 = ノットの数、15 = 制御点の数、16 = 重みの有無。
/// OUT_F64: 場合 2 は通過点 X・Y・Z、場合 1 はノット、続けて制御点 X・Y (重みがあれば X・Y・重み)。数が上限を越えれば E_SPL_COUNT
fn spline(r: &mut Bits, v: i32) -> R<()> {
    let out = unsafe { &mut *(&raw mut crate::OUT_F64) };
    out.clear();
    let mut sc = r.bl()?;
    let mut fit_closed = false;
    let mut kp = 0;
    if v >= 27 {
        let fl = r.bl()?;
        kp = r.bl()?;
        if fl & 1 != 0 { sc = 2; }
        if kp == 15 { sc = 1; }
        fit_closed = fl & 4 != 0;
    }
    let degree = r.bl()?;
    let o = rec();
    for i in 2..=16 { o[i] = 0.0; }
    if sc == 2 {
        r.bd()?;
        let bt = r.bd3()?;
        let et = r.bd3()?;
        let n = r.bl()?;
        if !(n <= POLY_POINTS) { return Err(E_SPL_COUNT); }
        for _ in 0..n.max(0) {
            let x = r.bd()?; let y = r.bd()?; let z = r.bd()?;
            out.push(x); out.push(y); out.push(z);
        }
        let o = rec();
        o[7] = bt[0]; o[8] = bt[1]; o[9] = bt[2]; o[10] = et[0]; o[11] = et[1]; o[12] = et[2];
        o[13] = n.max(0) as f64;
    } else {
        let rational = r.bit()?;
        let closed = r.bit()?;
        let periodic = r.bit()?;
        r.bd()?;
        r.bd()?;
        let nk = r.bl()?;
        let nc = r.bl()?;
        let wp = r.bit()?;
        if !(nk <= POLY_POINTS && nc <= POLY_POINTS) { return Err(E_SPL_COUNT); }
        let mut f = 0;
        if closed { f |= 1; }
        if periodic { f |= 2; }
        if rational { f |= 4; }
        let o = rec();
        o[6] = f as f64; o[14] = nk.max(0) as f64; o[15] = nc.max(0) as f64; o[16] = if wp { 1.0 } else { 0.0 };
        for _ in 0..nk.max(0) { let k = r.bd()?; out.push(k); }
        for _ in 0..nc.max(0) {
            let x = r.bd()?; let y = r.bd()?; r.bd()?;
            out.push(x); out.push(y);
            if wp { let w = r.bd()?; out.push(w); }
        }
    }
    let o = rec();
    o[2] = sc as f64; o[3] = if fit_closed { 1.0 } else { 0.0 }; o[4] = kp as f64; o[5] = degree as f64;
    Ok(())
}

/// 【追加 0.10641】RAY・XLINE (仕様書 20.4.42・20.4.43): REC 2〜4 = 点、5〜7 = 向き
fn xline(r: &mut Bits) -> R<()> {
    let p = r.bd3()?;
    let d = r.bd3()?;
    let o = rec();
    o[2] = p[0]; o[3] = p[1]; o[4] = p[2]; o[5] = d[0]; o[6] = d[1]; o[7] = d[2];
    Ok(())
}

/// 【追加 0.10641】TOLERANCE (仕様書 20.4.49): R14 までは 2 = 高さ・3 = 隙間 (前に BS を 1 つ読み飛ばす)。R2000 からは 2 = 0・3 = -1。
/// 4〜6 = 挿入点、7〜9 = X の向き、10〜12 = 文字 (ent_t)。押し出しは読み飛ばす。文字のバイトは RESULT
fn tolerance(r: &mut Bits, sr: Option<&mut Bits>, v: i32) -> R<()> {
    let (mut h, mut gap) = (0.0, -1.0);
    if v <= 14 { r.bs()?; h = r.bd()?; gap = r.bd()?; }
    let ins = r.bd3()?;
    let xd = r.bd3()?;
    r.bd3()?;
    let mut out: Vec<u8> = Vec::new();
    ent_t(r, sr, v, &mut out, 10)?;
    crate::set_result(out);
    let o = rec();
    o[2] = h; o[3] = gap; o[4] = ins[0]; o[5] = ins[1]; o[6] = ins[2]; o[7] = xd[0]; o[8] = xd[1]; o[9] = xd[2];
    Ok(())
}
