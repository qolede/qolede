// 【追加 0.10741】図面の 1 コマを描く手順 (命令の束) を作る所 (作者の依頼「描く所まで Rust に移す」、報告 描画のRust・WASM化の検討_10631.md の ①)。
// JS (src/app/formats/cad/cad-draw-wasm.ts) が描く前に 1 度だけ、レイヤごとの図形を数の並び (場面) にして置き、
// 1 コマごとに表示の倍率・ずらし・画面の範囲・レイヤの表示を渡す。ここはレイヤの順に図形をなめ、画面の外の図形を省き、
// 線の太さ・破線の模様と位相・色を決め、線・円・円弧・ふくらみのある折れ線・SOLID・WIPEOUT を画面の座標の命令にする。
// 後の版で楕円・点・文字・ハッチング・寸法なども命令にした。部品で扱えない図形は「JS で描く」の命令にし、JS の renderEntity が描く。
// 手順と数の計算の順は cad-renderer.ts の _renderGen・renderEntity・_paint… (0.10731) と同じで、JS の canvas への命令の並びも同じ
// (tests/unit/cad-draw-10741.test.ts が命令を記録して比べる)。三角関数・hypot は JS の Math を呼び、値を 1 ビットも同じにする。
use std::vec::Vec;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
    fn js_tan(x: f64) -> f64;   // JS の Math.tan を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos
fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot
fn tan(x: f64) -> f64 { unsafe { js_tan(x) } }   // JS の Math.tan
const PI: f64 = std::f64::consts::PI;

/// JS の Math.min・Math.max (どちらかが NaN なら NaN)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b { a } else if b < a { b } else if a == 0.0 && b == 0.0 && (a.is_sign_negative() || b.is_sign_negative()) { -0.0 } else { a } }
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else if b > a { b } else if a == 0.0 && b == 0.0 && (a.is_sign_positive() || b.is_sign_positive()) { 0.0 } else { a } }   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
/// JS の真偽 (0・NaN は偽)
fn truthy(v: f64) -> bool { v != 0.0 && !v.is_nan() }

// 場面の図形の種類 (JS の app/formats/cad/cad-draw-wasm.ts の K_… と同じ番号)
pub(crate) const K_JS: u32 = 0;
pub(crate) const K_LINE: u32 = 1;
pub(crate) const K_CIRCLE: u32 = 2;
pub(crate) const K_ARC: u32 = 3;
pub(crate) const K_POLY: u32 = 4;
pub(crate) const K_SOLID: u32 = 5;
pub(crate) const K_WIPEOUT: u32 = 6;
// 【追加 0.10841】楕円・スプライン (JS が求めた折れ線)・点・XLINE と RAY。GPU の再生器 (common/gl.rs) はまだ JS で描く図形として扱う
pub(crate) const K_ELLIPSE: u32 = 7;
pub(crate) const K_SPLINE: u32 = 8;
pub(crate) const K_POINT: u32 = 9;
pub(crate) const K_XLINE: u32 = 10;
/// 【追加 0.10842】1 行の文字 (TEXT・ATTRIB)。両端揃え・フィット・飾りの線も部品。Jw_cad の特殊文字などは JS のまま (textByKernel)
pub(crate) const K_TEXT: u32 = 11;
/// 【追加 0.10843】複数行の文字 (MTEXT)。組み版 (字の幅を量る) は JS、積み上げと字間のある字を含むものは JS のまま
pub(crate) const K_MTEXT: u32 = 12;
/// 【追加 0.10844】寸法の頭 (線の太さ・線種・色だけ。後に *D ブロックの子が続く)。値は子の数
pub(crate) const K_GROUP: u32 = 13;
/// 【追加 0.10845】ハッチング (塗り・SOLID・模様の線。印刷の薄い塗りを指定した物は JS のまま)
pub(crate) const K_HATCH: u32 = 14;
/// 【追加 0.11022】ブロックの無い寸法 (測った点から延長線・寸法線・開いた矢印・文字を描く)
pub(crate) const K_DIMPT: u32 = 15;
/// 【追加 0.11173】描かない図形 (Jw_cad の補助線種・表示のみレイヤの図形。画面の外の判定と破線の連鎖は描く図形と同じ)
pub(crate) const K_SKIP: u32 = 16;
/// 【追加 0.11191】何もしない図形 (ラスタ画像で描いた枠。JS の _renderGen と同じく画面の外の判定も破線の連鎖の切りもしない)
pub(crate) const K_NOP: u32 = 17;
/// 【追加 0.11191】ラスタ画像 (定義の順に描くとき、JS の _drawRasterEnt が描く。破線の連鎖は切らない)
pub(crate) const K_RASTER: u32 = 18;
/// 【追加 0.11311】Jw_cad のランダム線 (線種 11〜15 の線・円・円弧。波立たせて描く)
pub(crate) const K_RANDOM: u32 = 19;
/// 図形の見出しの長さ: 種類・印・外接矩形 4 (最小 x・y、最大 x・y。外接矩形が無ければ NaN)・線幅 (mm)・線種の模様の番号 (-1 は実線)・
/// 線種の尺度 (ltScale || 1)・線種の名前の番号 (破線の続きを見る。名前が無いのも 1 つの番号)。色の番号は別の並び
pub(crate) const HEAD: usize = 10;
const F_GAP: u32 = 1;   // ビューポートの窓で省いた図形の後 (_gapBefore)

// 命令 (JS の app/formats/cad/cad-draw-wasm.ts の O_… と同じ番号)
const O_LW: f64 = 1.0;
const O_COLOR: f64 = 2.0;
const O_DASH: f64 = 3.0;
const O_DOFF: f64 = 4.0;
const O_BEGIN: f64 = 5.0;
const O_MOVE: f64 = 6.0;
const O_LINE: f64 = 7.0;
const O_ARC: f64 = 8.0;
const O_CLOSE: f64 = 9.0;
const O_STROKE: f64 = 10.0;
const O_FILL: f64 = 11.0;
const O_WIPEFILL: f64 = 12.0;
const O_JS: f64 = 13.0;
const O_CIRCLE: f64 = 14.0;
const O_ELLIPSE: f64 = 15.0;   // 【追加 0.10841】ctx.ellipse (中心 x・y、長径・短径、傾き、始め・終わり、反時計回り)
// 【追加 0.10842】文字の命令 (ctx の save・restore・font・textAlign・textBaseline・setLineDash([])・translate・rotate・scale・transform・fillText)
const O_SAVE: f64 = 16.0;
const O_RESTORE: f64 = 17.0;
const O_FONT: f64 = 18.0;      // 大きさ (px)、書体の番号、太字か
const O_ALIGN: f64 = 19.0;     // 0 left・1 center・2 right
const O_BASE: f64 = 20.0;      // 0 alphabetic・1 bottom・2 middle・3 top
const O_NODASH: f64 = 21.0;    // setLineDash([]) (save の中なので模様の控えは変えない)
const O_TRANSLATE: f64 = 22.0;
const O_ROTATE: f64 = 23.0;
const O_SCALE: f64 = 24.0;
const O_TRANSFORM: f64 = 25.0;
const O_TEXT: f64 = 26.0;   // 文字の番号、UTF-16 の始め・終わり、x・y
// 【追加 0.10843】複数行の文字 (MTEXT)
const O_MTBEGIN: f64 = 27.0;   // 図形の番号、レイヤの番号 (JS が図形の色と不透明度を控える)
const O_MTCOL: f64 = 28.0;     // 字の色の書式の番号
const O_RAWLW: f64 = 29.0;     // 線の太さ (save の中なので控えは変えない)
const O_MTEND: f64 = 30.0;     // 色を図形の色に戻す
// 【追加 0.10845】ハッチングの輪の道 (JS の LoopPath。番号 0 は塗り、1 は輪郭)
const O_PBEGIN: f64 = 31.0;    // 番号 (新しく作り、足し先にする)
const O_PMOVE: f64 = 32.0;
const O_PLINE: f64 = 33.0;
const O_PCLOSE: f64 = 34.0;
const O_PDONE: f64 = 35.0;     // 番号 (書きかけを足して閉じる)
const O_PFILL: f64 = 36.0;     // 番号 (evenodd で塗る)
const O_PSTROKE: f64 = 37.0;   // 番号
const O_PCLIP: f64 = 38.0;     // 番号 (evenodd で切り抜く)
const O_ALPHA: f64 = 39.0;     // globalAlpha
const O_PSEL: f64 = 40.0;      // 番号 (足し先を替える)
const O_FITM: f64 = 42.0;      // 【追加 0.11061】文字の番号、UTF-16 の始め・終わり (今の書体で幅を測って控える)
const O_FITSCALE: f64 = 43.0;  // 点 10 から点 11 までの長さ (画素)、両端揃えか (控えた幅に合わせて scale)
const O_DECO: f64 = 44.0;      // 飾りの表の番号、行の番号、文字の番号、始め・終わり、x・y、字の大きさ (下線・上線・取り消し線)
const O_RASTER: f64 = 47.0;    // 【追加 0.11191】図形の番号、レイヤの番号 (JS が _drawRasterEnt で画像を描く)
const O_TBCLIP: f64 = 45.0;    // 【追加 0.11171】図形の番号 (ハッチングの文字の枠を抜く切り抜き。JS が画面の四角と枠で作る)
const O_GRADFILL: f64 = 46.0;  // 【追加 0.11171】図形の番号、塗りの道の番号 (グラデーションの塗り。白黒の印刷は 1 色)
const O_RAWDASH: f64 = 41.0;   // 【追加 0.11021】数、値… (setLineDash。save の中なので模様の控えは変えない)
      // (O_ELLIPSE・O_TEXT の値の説明は各定数の行末)

const POLY_SKIP_PX: f64 = 0.4;
const JWW_CELL_DESCENT: f64 = 0.14;   // 【追加 0.11312】CadRenderer.JWW_CELL_DESCENT

pub(crate) struct Scene {   // 描く図面 1 枚 (図形の数の並び・図形ごとの位置と色・レイヤの区切り・線種)
    pub(crate) data: Vec<f64>,
    pub(crate) starts: Vec<u32>,          // 図形ごとの data の位置
    pub(crate) layer_end: Vec<u32>,       // レイヤごとの図形の番号の終わり (レイヤの順)
    pub(crate) colors: Vec<i32>,          // 図形ごとの色の番号 (JS の表)
    pub(crate) dashes: Vec<Vec<f64>>,     // 線種の模様
    /// 【追加 0.11172】区間ごとのレイヤ名の番号 (描く順の指定のある図面は、同じレイヤが何度も出る。空なら区間ごとに別)
    pub(crate) seg_ln: Vec<u32>,
}
/// 【追加 0.10742】GPU の再生器 (common/gl.rs) が場面を読む
pub(crate) fn scene_ref(id: usize) -> Option<&'static Scene> { scenes().get(id).and_then(|s| s.as_ref()) }

struct DashMemo { scale: f64, lts: f64, arr: Vec<f64>, valid: bool, ver: u64 }   // 線種 1 つの、画面の単位に直した破線の控え (尺度が同じなら作り直さない)

struct Run {   // 描いている 1 コマの状態 (画面の尺度と位置・描き方の設定・どこまで描いたか・破線の続き)
    scene: usize,
    // 1 コマの値
    scale: f64, tx: f64, ty: f64, comp: f64,
    thumb: bool, px_per_mm: f64, px_base: f64, show: bool, cap: f64, lw_scale: f64, thin_ok: bool, min_on: f64,
    /// 【追加 0.10791】印刷の「すべて細線」の線の太さ (mm)。0 は図形ごとの太さ
    lw_force: f64,
    /// 【追加 0.10842】文字の最小の大きさ (px。_minFontPx(4))
    min_font: f64,
    /// 【追加 0.14701】本来の大きさがこれ (px) に満たない字は大きくしない (0 はすべて min_font まで大きくする)。SXF だけ
    true_below: f64,
    /// 【追加 0.10841】仮の画面の中心の図面の座標と、仮の画面の対角線の長さ (XLINE を伸ばす長さ)
    vc_x: f64, vc_y: f64, vdiag: f64,
    cull: Option<[f64; 4]>,
    vis: Vec<u8>,
    // なめている所
    layer: usize, ent: usize, layer_started: bool,
    /// 【追加 0.11172】破線の続きを切らずに引き継ぐための、直前に描いた区間のレイヤ名の番号
    last_ln: i64,
    // 破線の続き (_dashLastPoint・_dashLastLineType・_dashPhaseOffset)
    last_pt: Option<(f64, f64)>, last_lt: f64, phase: f64,
    ctx_doff: f64,   // canvas の lineDashOffset (有限でない値は canvas が受け付けず前の値のまま)
    // 最後に出した線の太さ・模様・色 (JS で描いた図形の後は分からない)
    out_lw: Option<f64>, out_dash: Option<(i64, u64)>, out_color: Option<i32>,
    last_layer: i64,
    done: bool,
}

static mut SCENES: Vec<Option<Scene>> = Vec::new();
static mut MEMO: Vec<Vec<DashMemo>> = Vec::new();   // 場面ごと・模様ごとの換算の覚え (コマをまたいで使う)
static mut MEMO_VER: u64 = 0;
static mut RUNS: Vec<Option<Run>> = Vec::new();
static mut OUT: Vec<f64> = Vec::new();

fn scenes() -> &'static mut Vec<Option<Scene>> { unsafe { &mut *(&raw mut SCENES) } }   // 読み込んだ場面 (Scene) の表 (SCENES) を返す
fn memos() -> &'static mut Vec<Vec<DashMemo>> { unsafe { &mut *(&raw mut MEMO) } }   // 線種の覚え (DashMemo) の表 (MEMO) を返す
fn runs() -> &'static mut Vec<Option<Run>> { unsafe { &mut *(&raw mut RUNS) } }   // 描画の実行状態 (Run) の表 (RUNS) を返す
fn out() -> &'static mut Vec<f64> { unsafe { &mut *(&raw mut OUT) } }   // 描画命令の出力の数の並び (OUT) を返す

/// 【追加 0.11172】区間ごとのレイヤ名の番号を置く (描く順の指定のある図面)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_draw_seg_names(id: usize, p: *const u32, n: usize) -> i32 { unsafe {
    match scenes().get_mut(id).and_then(|s| s.as_mut()) {
        Some(s) => { s.seg_ln = if n == 0 { Vec::new() } else { std::slice::from_raw_parts(p, n).to_vec() }; 0 }
        None => -1,
    }
}}

/// 場面を置く。data は図形の並び (n 個)、layer_end はレイヤごとの終わり (nl 個)、dash は模様の並び ([長さ, 値…] を nd 個)。
/// 返すのは場面の番号
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_draw_scene(data: *const f64, len: usize, n: usize, layer_end: *const u32, nl: usize, dash: *const f64, dlen: usize) -> i32 { unsafe {
    let d = if len == 0 { Vec::new() } else { std::slice::from_raw_parts(data, len).to_vec() };
    let le = if nl == 0 { Vec::new() } else { std::slice::from_raw_parts(layer_end, nl).to_vec() };
    let ds = if dlen == 0 { &[][..] } else { std::slice::from_raw_parts(dash, dlen) };
    let mut dashes = Vec::new();
    let mut i = 0;
    while i < ds.len() { let m = ds[i] as usize; dashes.push(ds[i + 1..(i + 1 + m).min(ds.len())].to_vec()); i += 1 + m; }
    // 図形ごとの位置
    let mut starts = Vec::with_capacity(n);
    let mut p = 0usize;
    for _ in 0..n {
        if p + HEAD > d.len() { return -1; }
        starts.push(p as u32);
        let k = d[p] as u32;
        let g = p + HEAD;
        p = g + match k {
            K_LINE => 4, K_CIRCLE => 3, K_ARC => 6, K_SOLID => 8,
            K_POLY => { if g + 3 > d.len() { return -1; } 3 + 3 * (d[g + 2] as usize) }
            K_WIPEOUT => { if g + 2 > d.len() { return -1; } 2 + 2 * (d[g + 1] as usize) }
            K_ELLIPSE => 7, K_POINT => 4, K_XLINE => 5,
            K_SPLINE => { if g + 2 > d.len() { return -1; } 2 + 2 * (d[g + 1] as usize) }
            K_TEXT => { if g + 17 > d.len() { return -1; } 17 + (d[g + 16] as usize) + 8 }
            K_GROUP => 1,
            K_DIMPT => 18,
            K_RANDOM => 10,
            K_HATCH => { if g + 1 > d.len() { return -1; } let m = d[g] as usize; if m < 11 { return -1; } m }
            K_MTEXT => { if g + 9 > d.len() { return -1; } 9 + MT_ITEM * (d[g + 8] as usize) }
            _ => 0,
        };
    }
    if p > d.len() { return -1; }
    let sc = Scene { data: d, starts, layer_end: le, colors: vec![0; n], dashes, seg_ln: Vec::new() };
    let nd = sc.dashes.len();
    let ss = scenes();
    let id = match ss.iter().position(|s| s.is_none()) { Some(i) => i, None => { ss.push(None); ss.len() - 1 } };
    ss[id] = Some(sc);
    let ms = memos();
    while ms.len() <= id { ms.push(Vec::new()); }
    ms[id] = (0..nd).map(|_| DashMemo { scale: 0.0, lts: 0.0, arr: Vec::new(), valid: false, ver: 0 }).collect();
    id as i32
}}
/// 図形ごとの色の番号 (n 個) を置き直す (表示の色・テーマが変わったとき)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_draw_colors(id: usize, colors: *const i32, n: usize) -> i32 { unsafe {
    match scenes().get_mut(id).and_then(|s| s.as_mut()) {
        Some(s) if s.colors.len() == n => { s.colors.copy_from_slice(std::slice::from_raw_parts(colors, n)); 0 }
        _ => 1,
    }
}}
/// 場面を捨てる
#[unsafe(no_mangle)]
pub extern "C" fn cad_draw_free(id: usize) {
    if let Some(s) = scenes().get_mut(id) { *s = None; }
    if let Some(m) = memos().get_mut(id) { m.clear(); }
}

/// 1 コマを描き始める。p は [倍率, ずらし x, ずらし y, 用紙合成の倍率, 縮小画像か, 線幅の画素/mm (0 は使わない), 基準の線幅,
/// 線幅を出すか, 線幅の上限, 線幅の換算, 間引いてよいか, 画面の範囲があるか, 範囲 4, 【追加 0.10791】決めた線の太さ (mm、0 は使わない), 【追加 0.10841】仮の画面の中心の図面の x・y, 仮の画面の対角線, 【追加 0.10842】文字の最小の大きさ, 破線の描く区間の最小の画素 (0 は使わない), 【追加 0.14701】大きくしない字の大きさの上限 (px、0 は使わない)]、vis はレイヤごとの表示 (1 = 描く)。返すのは手順の番号
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_draw_begin(id: usize, p: *const f64, vis: *const u8, nv: usize) -> i32 { unsafe {
    let ok = scenes().get(id).is_some_and(|s| s.is_some());
    if !ok { return -1; }
    let p = std::slice::from_raw_parts(p, 23);
    let r = Run {
        scene: id, scale: p[0], tx: p[1], ty: p[2], comp: p[3], thumb: p[4] != 0.0, px_per_mm: p[5], px_base: p[6], show: p[7] != 0.0,
        cap: p[8], lw_scale: p[9], thin_ok: p[10] != 0.0, min_on: p[21], lw_force: p[16], vc_x: p[17], vc_y: p[18], vdiag: p[19], min_font: p[20], true_below: p[22],
        cull: if p[11] != 0.0 { Some([p[12], p[13], p[14], p[15]]) } else { None },
        vis: if nv == 0 { Vec::new() } else { std::slice::from_raw_parts(vis, nv).to_vec() },
        layer: 0, ent: 0, layer_started: false, last_ln: -1, last_pt: None, last_lt: -1.0, phase: 0.0, ctx_doff: 0.0,
        out_lw: None, out_dash: None, out_color: None, last_layer: -1, done: false,
    };
    let rs = runs();
    let h = match rs.iter().position(|s| s.is_none()) { Some(i) => i, None => { rs.push(None); rs.len() - 1 } };
    rs[h] = Some(r);
    h as i32
}}
/// 手順を捨てる
#[unsafe(no_mangle)]
pub extern "C" fn cad_draw_end(h: usize) { if let Some(r) = runs().get_mut(h) { *r = None; } }
/// 最後に描いた図形のレイヤの番号 (-1 は無し)
#[unsafe(no_mangle)]
pub extern "C" fn cad_draw_last_layer(h: usize) -> i32 { runs().get(h).and_then(|r| r.as_ref()).map_or(-1, |r| r.last_layer as i32) }
#[unsafe(no_mangle)]
pub extern "C" fn cad_draw_out_ptr() -> *const f64 { out().as_ptr() }   // 出力の数の並びの先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn cad_draw_out_len() -> usize { out().len() }   // 出力の数の並びの長さ

/// 続きを最大 budget 個の図形ぶん命令にする。返すのは 0 = 続きあり、1 = 終わり、-1 = 手順が無い
#[unsafe(no_mangle)]
pub extern "C" fn cad_draw_step(h: usize, budget: usize) -> i32 {
    let o = out();
    o.clear();
    let Some(r) = runs().get_mut(h).and_then(|r| r.as_mut()) else { return -1; };
    let Some(s) = scenes().get(r.scene).and_then(|s| s.as_ref()) else { return -1; };
    let memo = &mut memos()[r.scene];
    let mut used = 0usize;
    while !r.done && used < budget {
        if r.layer >= s.layer_end.len() { r.done = true; break; }
        let end = s.layer_end[r.layer] as usize;
        let visible = r.vis.get(r.layer).copied().unwrap_or(0) != 0;
        if !visible || r.ent >= end {
            r.ent = end; r.layer += 1; r.layer_started = false; continue;
        }
        if !r.layer_started {
            // レイヤが変わるたびに破線の続きを切る (描く順の指定のある図面では、同じレイヤの区間が続くときは切らない)
            let ln = s.seg_ln.get(r.layer).map_or(r.layer as i64, |&v| v as i64);
            if ln != r.last_ln { r.last_pt = None; r.last_lt = -1.0; r.phase = 0.0; }
            r.last_ln = ln;
            r.layer_started = true;
        }
        let i = r.ent;
        r.ent += 1;
        used += 1;
        let p = s.starts[i] as usize;
        let e = &s.data[p..];
        let k0 = e[0] as u32;
        if k0 == K_NOP { continue; }
        if k0 == K_RASTER {
            o.push(O_RASTER); o.push(i as f64); o.push(r.layer as f64);
            r.out_lw = None; r.out_dash = None; r.out_color = None; r.ctx_doff = 0.0;
            continue;
        }
        let flags = e[1] as u32;
        if flags & F_GAP != 0 { r.last_pt = None; r.last_lt = -1.0; }
        if let Some(c) = r.cull
            && (e[4] < c[0] || e[2] > c[2] || e[5] < c[1] || e[3] > c[3]) { r.last_pt = None; r.last_lt = -1.0; continue; }
        r.last_layer = r.layer as i64;
        let k = e[0] as u32;
        if k == K_SKIP { continue; }
        if k == K_JS || (k > K_DIMPT && k != K_RANDOM) {
            o.push(O_JS); o.push(i as f64); o.push(r.layer as f64);
            // JS の renderEntity が状態を変えるので、次は線の太さ・模様・色を出し直す。破線の続きも JS の図形 (線・円弧でない) で切れる
            r.out_lw = None; r.out_dash = None; r.out_color = None; r.ctx_doff = 0.0;
            r.last_pt = None; r.last_lt = -1.0;
            continue;
        }
        paint(r, s, memo, i, e, o);
    }
    if r.done { 1 } else { 0 }
}

fn to_screen(r: &Run, x: f64, y: f64) -> (f64, f64) { (x * r.scale + r.tx, -y * r.scale + r.ty) }   // 図面の座標 (x, y) を画面の座標にする (拡大して移動し、y を反転)

pub(crate) const JWW_SCREEN_FIT: f64 = -1e30;   // 線種の尺度の欄の印: 画面の模様を直線の長さに合わせて伸ばす
fn jww_dash_factor(pattern: &[f64], dx: f64, dy: f64, scale: f64, unit: f64) -> f64 {   // Jw_cad の直線の模様の伸び縮みの倍率
    let (mut sum, mut max) = (0.0f64, 0.0f64);
    for &d in pattern { let a = d.abs(); sum += a; if a > max { max = a; } }
    let one = sum * unit;
    let (major, len) = (jmax(dx.abs(), dy.abs()) * scale, (dx * dx + dy * dy).sqrt() * scale);
    if !(max * unit >= 1.0) || !(major > 0.0) || !len.is_finite() { return 1.0; }
    len / (jmax(1.0, (major / one + 1e-9).floor()) * one)
}

fn paint(r: &mut Run, s: &Scene, memo: &mut [DashMemo], i: usize, e: &[f64], o: &mut Vec<f64>) {   // 図形 1 つ e を画面の描画命令 o にする。線の太さ・色・線種を決め、種類 (線・円・折れ線・塗りなど) ごとに命令を出す
    let k = e[0] as u32;
    let g = &e[HEAD..];
    // 線の太さ (renderEntity と同じ式)
    let lw = if r.lw_force > 0.0 { r.lw_force } else { e[6] };   // 【追加 0.10791】印刷の「すべて細線」 (print.ts が resolveStrokeWidth を替えるのと同じ)
    let fixed = if truthy(r.px_per_mm) { jmin(8.0, 1.0 + (lw - r.px_base) * r.px_per_mm) } else { 0.0 };
    let nlw = if r.thumb { 1.0 } else if truthy(fixed) { fixed } else if r.show { jmin(r.cap, jmax(0.6, lw * r.lw_scale)) } else { 1.0 };
    if r.out_lw.map(|v| v.to_bits()) != Some(nlw.to_bits()) { o.push(O_LW); o.push(nlw); r.out_lw = Some(nlw); }
    // 線種の模様
    let eff = r.scale * r.comp;
    let pat = e[7];
    let mut dash: Option<usize> = None;
    if pat >= 0.0 {
        let pi = pat as usize;
        let mut lts0 = e[8];
        // 【追加 0.12991】負の尺度は Jw_cad の点線・鎖線: 直線は整数個の模様が入るように伸び縮みさせる (jwwDashFactor と同じ)
        let jww_screen = lts0 < 0.0 && lts0 != JWW_SCREEN_FIT && r.thin_ok;   // 画面では、いちばん短い区間も 1 画素にする
        // 【追加 0.14061】画面の模様の直線は、整数個の模様が入るように伸ばす (cad-renderer の jwwScreenFit と同じ)。尺度は -倍率にする
        if lts0 == JWW_SCREEN_FIT {
            let mut p = 0.0f64;
            for &d in &s.dashes[pi] { p += d.abs(); }
            let len = hypot(g[2] - g[0], g[3] - g[1]) * r.scale;
            lts0 = if p > 0.0 && len > 0.0 && len.is_finite() { -(len / (jmax(1.0, (len / p + 1e-6).floor()) * p)) } else { 0.0 };
        } else if lts0 < 0.0 {
            lts0 = -lts0;
            if k == K_LINE { lts0 *= jww_dash_factor(&s.dashes[pi], g[2] - g[0], g[3] - g[1], r.scale, eff * lts0); }
        }
        let m = &mut memo[pi];
        if !(m.valid && m.scale == eff && m.lts == lts0) {
            let src = &s.dashes[pi];
            let lts = lts0;
            // 【追加 0.12991】尺度 0 は画面の画素の模様 (Jw_cad の点線・鎖線)。倍率を掛けない
            let scaled: Vec<f64> = src.iter().map(|d| if lts == 0.0 { d.abs() } else if lts < 0.0 { d.abs() * -lts } else { d.abs() * eff * lts }).collect();
            let mut max_seg = 0.0f64;
            for &d in &scaled { if d > max_seg { max_seg = d; } }
            let mut min_seg = max_seg;
            for &d in &scaled { if d > 0.0 && d < min_seg { min_seg = d; } }
            let base = if jww_screen { min_seg } else { max_seg };
            let mut arr: Vec<f64> = if lts <= 0.0 { scaled } else if base > 0.0 && base < 1.0 { scaled.iter().map(|d| d * (1.0 / base)).collect() } else { scaled.iter().map(|&d| jmax(0.3, d)).collect() };
            // DynaCAD の画面: 破線の描く区間は 1 画素より短くしない (短い点がぼけて点線が見えなくなる)
            if r.min_on > 0.0 { for d in arr.iter_mut().step_by(2) { *d = jmax(r.min_on, *d); } }
            unsafe { MEMO_VER += 1; m.ver = MEMO_VER; }
            m.scale = eff; m.lts = lts0; m.arr = arr; m.valid = true;
        }
        dash = Some(pi);
    }
    let key = match dash { Some(d) => (d as i64, memo[d].ver), None => (-1, 0) };
    if r.out_dash != Some(key) {
        match dash {
            Some(pi) => { let a = &memo[pi].arr; o.push(O_DASH); o.push(a.len() as f64); o.extend_from_slice(a); }
            None => { o.push(O_DASH); o.push(0.0); }
        }
        r.out_dash = Some(key);
    }
    let has_dash = dash.is_some();
    // 破線の位相の続き (線・円弧だけ)
    let lt_name = e[9];
    let mut seg_end: Option<(f64, f64)> = None;
    let mut seg_len = 0.0;
    let doff;
    if has_dash && (k == K_LINE || k == K_ARC) {
        let (sx, sy);
        if k == K_LINE {
            sx = g[0]; sy = g[1];
            let (ex, ey) = (g[2], g[3]);
            seg_end = Some((ex, ey));
            seg_len = ((ex - sx) * (ex - sx) + (ey - sy) * (ey - sy)).sqrt() * r.scale;
        } else {
            let (cx, cy, rad) = (g[0], g[1], g[2]);
            let sa = g[3] * PI / 180.0;
            let ea = g[4] * PI / 180.0;
            let cw = g[5] != 0.0;
            sx = cx + rad * cos(sa); sy = cy + rad * sin(sa);
            seg_end = Some((cx + rad * cos(ea), cy + rad * sin(ea)));
            let mut sweep = if cw { sa - ea } else { ea - sa };
            let tau = PI * 2.0;
            if !sweep.is_finite() { sweep = 0.0; }
            else if sweep < 0.0 { sweep %= tau; if sweep < 0.0 { sweep += tau; } }
            else if sweep > tau { sweep %= tau; if sweep == 0.0 { sweep = tau; } }
            seg_len = rad.abs() * sweep * r.scale;
        }
        let connects = !(k == K_LINE && e[8] < 0.0) && match r.last_pt {
            Some((lx, ly)) => r.last_lt == lt_name && hypot(sx - lx, sy - ly) * r.scale < 1.5,
            None => false,
        };
        let arr = &memo[dash.unwrap()].arr;
        let mut total = 0.0;
        for &v in arr { total += v; }
        doff = if connects && total > 0.0 { r.phase % total } else { 0.0 };
    } else {
        doff = 0.0;
        r.last_pt = None; r.last_lt = -1.0;
    }
    o.push(O_DOFF); o.push(doff);
    if doff.is_finite() { r.ctx_doff = doff; }
    let col = s.colors[i];
    if r.out_color != Some(col) { o.push(O_COLOR); o.push(col as f64); r.out_color = Some(col); }
    match k {
        K_LINE => {
            let a = to_screen(r, g[0], g[1]);
            let b = to_screen(r, g[2], g[3]);
            o.extend_from_slice(&[O_BEGIN, O_MOVE, a.0, a.1, O_LINE, b.0, b.1, O_STROKE]);
            if let Some(pe) = seg_end { r.phase = r.ctx_doff + seg_len; r.last_pt = Some(pe); r.last_lt = lt_name; }
        }
        K_CIRCLE => {
            let c = to_screen(r, g[0], g[1]);
            let rad = (g[2] * r.scale).abs();
            o.extend_from_slice(&[O_BEGIN, O_CIRCLE, c.0, c.1, rad, O_STROKE]);
            r.last_pt = None; r.last_lt = -1.0;
        }
        K_ARC => {
            let c = to_screen(r, g[0], g[1]);
            let rad = (g[2] * r.scale).abs();
            let a0 = -g[3] * PI / 180.0;
            let a1 = -g[4] * PI / 180.0;
            let ccw = if g[5] != 0.0 { 0.0 } else { 1.0 };
            o.extend_from_slice(&[O_BEGIN, O_ARC, c.0, c.1, rad, a0, a1, ccw, O_STROKE]);
            if let Some(pe) = seg_end { r.phase = r.ctx_doff + seg_len; r.last_pt = Some(pe); r.last_lt = lt_name; }
        }
        K_POLY => paint_poly(r, g, has_dash, o),
        K_SOLID => {
            let p1 = to_screen(r, g[0], g[1]);
            let p2 = to_screen(r, g[2], g[3]);
            let p4 = to_screen(r, g[4], g[5]);
            let p3 = to_screen(r, g[6], g[7]);
            o.extend_from_slice(&[O_BEGIN, O_MOVE, p1.0, p1.1, O_LINE, p2.0, p2.1, O_LINE, p4.0, p4.1, O_LINE, p3.0, p3.1, O_CLOSE, O_FILL]);
        }
        K_WIPEOUT => {
            let frame = g[0] != 0.0;
            let n = g[1] as usize;
            if n < 3 { return; }
            o.push(O_BEGIN);
            for j in 0..n {
                let q = to_screen(r, g[2 + 2 * j], g[3 + 2 * j]);
                o.push(if j > 0 { O_LINE } else { O_MOVE }); o.push(q.0); o.push(q.1);
            }
            o.push(O_CLOSE); o.push(O_WIPEFILL);
            if frame { o.push(O_STROKE); }
        }
        K_ELLIPSE => {
            // _paintEllipse と同じ (傾き・媒介変数の符号を返し、反時計回りで描く)
            let c = to_screen(r, g[0], g[1]);
            let (mx, my) = (g[2], g[3]);
            let rot = atan2(my, mx);
            let major = (mx * mx + my * my).sqrt() * r.scale;
            let minor = major * g[4];
            o.extend_from_slice(&[O_BEGIN, O_ELLIPSE, c.0, c.1, major, minor, -rot, -g[5], -g[6], 1.0, O_STROKE]);
        }
        K_SPLINE => {
            // _paintSpline と同じ (点は SplineEvaluator.evaluate の折れ線)
            let closed = g[0] != 0.0;
            let n = g[1] as usize;
            if n < 2 { return; }
            o.push(O_BEGIN);
            for j in 0..n {
                let q = to_screen(r, g[2 + 2 * j], g[3 + 2 * j]);
                o.push(if j > 0 { O_LINE } else { O_MOVE }); o.push(q.0); o.push(q.1);
            }
            if closed { o.push(O_CLOSE); }
            o.push(O_STROKE);
        }
        K_POINT => {
            // _paintPoint と同じ: g[2] は線色ごとの半径 (用紙の mm、0 は無し)、g[3] は無いときの半径 (画素)
            let c = to_screen(r, g[0], g[1]);
            let pm = g[2];
            let rad = if truthy(pm) && pm > 0.0 { jmax(0.75, pm * eff) } else { g[3] };
            o.extend_from_slice(&[O_BEGIN, O_CIRCLE, c.0, c.1, rad, O_FILL]);
        }
        K_TEXT => paint_text(r, g, o),
        K_MTEXT => paint_mtext(r, i, g, o),
        K_HATCH => paint_hatch(r, i, g, o),
        K_RANDOM => paint_random(r, g, o),
        K_DIMPT => paint_dimpt(r, g, o),
        K_XLINE => {
            // _paintXline と同じ: 画面の外まで伸ばして引く (g は 基点 x・y、向き x・y、RAY か)
            let d = hypot(g[2], g[3]);
            if !(d > 0.0) || !d.is_finite() { return; }
            let (ux, uy) = (g[2] / d, g[3] / d);
            let sc = if truthy(r.scale) { r.scale } else { 1.0 };
            let far = hypot(r.vc_x - g[0], r.vc_y - g[1]) + 3.0 * r.vdiag / sc.abs();
            if !(far > 0.0) || !far.is_finite() { return; }
            let ray = g[4] != 0.0;
            let a = to_screen(r, if ray { g[0] } else { g[0] - ux * far }, if ray { g[1] } else { g[1] - uy * far });
            let b = to_screen(r, g[0] + ux * far, g[1] + uy * far);
            o.extend_from_slice(&[O_BEGIN, O_MOVE, a.0, a.1, O_LINE, b.0, b.1, O_STROKE]);
        }
        _ => {}
    }
}

/// 【追加 0.12871】Jw_cad の縦字で枠の右上へずらす句読点
fn punct(c: u32) -> bool { matches!(c, 0x3001 | 0x3002 | 0xFF0C | 0xFF0E | 0x2C | 0x2E | 0xFF64 | 0xFF61) }

/// 【追加 0.12871】Jw_cad の縦字で 90 度寝かせる字 (括弧と長音・波線)。半角の括弧は確かめた並び、全角の内訳は目安
fn lies(c: u32) -> bool {
    matches!(c, 0x28 | 0x29 | 0x3C | 0x3E | 0x5B | 0x5D | 0x7B | 0x7D | 0xFF62 | 0xFF63
        | 0x300A..=0x3011 | 0x3014 | 0x3015 | 0x30FC | 0x301C | 0xFF5E | 0xFF08 | 0xFF09 | 0xFF3B | 0xFF3D | 0xFF5B | 0xFF5D)
}

/// 【追加 0.12991】JS の isJwwFullChar と同じ (JWW・JWC の字幅は Shift_JIS のバイト数)
fn jww_full(c: u32) -> bool { (c >= 0x100 && !(0xFF61..=0xFF9F).contains(&c)) || matches!(c, 0xA7 | 0xA8 | 0xB0 | 0xB1 | 0xB4 | 0xB6 | 0xD7 | 0xF7) }

/// 【追加 0.10842】JS の isFullWidthChar と同じ (全角の字か)
fn full_width(c: u32) -> bool {
    if c < 0x1100 { return false; }
    (0x1100..=0x115F).contains(&c) || (0x2E80..=0x303E).contains(&c) || (0x3041..=0x33FF).contains(&c) || (0x3400..=0x4DBF).contains(&c) ||
    (0x4E00..=0x9FFF).contains(&c) || (0xA000..=0xA4CF).contains(&c) || (0xAC00..=0xD7A3).contains(&c) || (0xF900..=0xFAFF).contains(&c) ||
    (0xFE10..=0xFE19).contains(&c) || (0xFE30..=0xFE6F).contains(&c) || (0xFF00..=0xFF60).contains(&c) || (0xFFE0..=0xFFE6).contains(&c) ||
    (0x20000..=0x3FFFD).contains(&c)
}

/// 【追加 0.10842】UTF-16 の並びを JS の Array.from と同じ字 (符号位置) に分ける: (始め, 終わり, 符号位置)
fn code_points(u: &[f64], from: usize, to: usize) -> Vec<(usize, usize, u32)> {
    let mut v = Vec::new();
    let mut i = from;
    while i < to {
        let a = u[i] as u32;
        if (0xD800..0xDC00).contains(&a) && i + 1 < to {
            let b = u[i + 1] as u32;
            if (0xDC00..0xE000).contains(&b) { v.push((i, i + 2, 0x10000 + ((a - 0xD800) << 10) + (b - 0xDC00))); i += 2; continue; }
        }
        v.push((i, i + 1, a));
        i += 1;
    }
    v
}

fn text_op(o: &mut Vec<f64>, idx: f64, a: usize, b: usize, x: f64, y: f64) { o.extend_from_slice(&[O_TEXT, idx, a as f64, b as f64, x, y]); }   // 文字の描画命令を出力に足す
fn base_of(va: f64) -> f64 { if va == 1.0 { 1.0 } else if va == 2.0 { 2.0 } else if va == 3.0 { 3.0 } else { 0.0 } }   // 文字の縦位置の指定を 0〜3 にそろえる (範囲外は 0)

/// 【追加 0.11311】Jw_cad のランダム線
/// (_paintJwwRandom と randomWave と同じ)。
/// g は 形 (0 線・1 円弧・2 円)、形 (32 ビット)、振幅、ピッチ、形ごとの値 6 つ
fn paint_random(r: &mut Run, g: &[f64], o: &mut Vec<f64>) {
    let (shape, pattern) = (g[0] as i32, g[1]);
    let z = if g[3] < 0.0 { -(r.scale * r.comp) } else { 1.0 };   // 【追加 0.12991】負の振幅・ピッチは用紙の mm
    let (amp, base) = (g[2] * z, g[3] * z);
    let h = &g[4..];
    let mut pts: Vec<(f64, f64)> = Vec::new();
    let mut closed = false;
    if shape == 0 {
        pts.push(to_screen(r, h[0], h[1]));
        pts.push(to_screen(r, h[2], h[3]));
    } else {
        let (cx, cy, rad) = (h[0], h[1], h[2]);
        let tau = PI * 2.0;
        let mut a0 = 0.0;
        let mut sw = tau;
        if shape == 1 {
            a0 = h[3] * PI / 180.0;
            let a1 = h[4] * PI / 180.0;
            let cw = h[5] != 0.0;
            sw = if cw { a0 - a1 } else { a1 - a0 };
            sw = ((sw % tau) + tau) % tau;
            if sw == 0.0 || sw.is_nan() { sw = tau; }
            if cw { sw = -sw; }
        } else { closed = true; }
        let nn = jmin(720.0, jmax(8.0, (sw.abs() * rad * r.scale / 2.0).ceil()));
        if !nn.is_nan() {
            let n = nn as usize;
            for i in 0..=n {
                let t = a0 + sw * (i as f64) / nn;
                pts.push(to_screen(r, cx + rad * cos(t), cy + rad * sin(t)));
            }
        }
    }
    // 波立たせる (randomWave)
    let mut w: Vec<(f64, f64)> = pts.clone();
    let mut total = 0.0;
    for i in 1..pts.len() { total += hypot(pts[i].0 - pts[i - 1].0, pts[i].1 - pts[i - 1].1); }
    if amp >= 0.25 && base > 0.0 && !(total / jmax(2.0, base) > 20000.0) {
        let pat: u32 = if pattern.is_finite() { (pattern.trunc() as i64) as u32 } else { 0 };
        let mut out = vec![pts[0]];
        let mut k: u32 = 0;
        let mut need = 1.0;
        for i in 1..pts.len() {
            let (x0, y0) = pts[i - 1];
            let (x1, y1) = pts[i];
            let (dx, dy) = (x1 - x0, y1 - y0);
            let (ax, ay) = (dx.abs(), dy.abs());
            let major = jmax(ax, ay);
            if !(major > 0.0) { continue; }
            let u = major / jmax(2.0, base * (1.41 - 0.4 * (jmin(ax, ay) / major)));
            let mut pos = 0.0;
            while pos + need < u - 1e-9 {
                pos += need;
                need = 1.0;
                let t = pos / u;
                let off = if (pat >> (31 - (k % 32))) & 1 == 1 { -amp } else { amp };
                out.push(if ax >= ay { (x0 + dx * t, y0 + dy * t + off) } else { (x0 + dx * t + off, y0 + dy * t) });
                k = k.wrapping_add(1);
            }
            need -= u - pos;
        }
        if out.len() > 1 { out.push(pts[pts.len() - 1]); w = out; }
    }
    o.extend_from_slice(&[O_SAVE, O_RAWDASH, 0.0, O_BEGIN]);
    for (i, p) in w.iter().enumerate() { o.extend_from_slice(&[if i == 0 { O_MOVE } else { O_LINE }, p.0, p.1]); }
    if closed { o.push(O_CLOSE); }
    o.extend_from_slice(&[O_STROKE, O_RESTORE]);
    r.last_pt = None; r.last_lt = -1.0;
}

fn paint_text(r: &mut Run, g: &[f64], o: &mut Vec<f64>) {   // 文字の図形 g を画面の座標にして描画命令にする 【追加 0.10842】1 行の文字 (_paintText と同じ手順。字の幅を測る所は JS が測る)。g は [位置 x・y, 高さ, 書体の倍率, 書体の番号, 太字, 横の揃え, 縦の揃え, 縦書き, 回転 (度), 幅の比, 鏡像, 斜体 (度), 字の並びの長さ, 字間, 文字の番号, UTF-16 の数, UTF-16…]
    let (sx, sy) = to_screen(r, g[0], g[1]);
    let true_px = (g[2] * r.scale).abs() * g[3];
    let fs = jmax(if true_px < r.true_below { 0.05 } else { r.min_font }, true_px);
    // 【追加 0.11061】両端揃え (72=3)・フィット (72=5): 点 10 から点 11 までに収める (_paintText の頭と同じ。幅は JS が測る)。飾りの線 (下線など) も
    let n0 = g[16] as usize;
    let tail = &g[17 + n0..17 + n0 + 8];
    let deco = tail[5];
    if tail[0] != 0.0 {
        let u = &g[17..17 + n0];
        let l_end = u.iter().position(|&c| c == 10.0).unwrap_or(n0);
        let a = to_screen(r, tail[1], tail[2]);
        let b = to_screen(r, tail[3], tail[4]);
        let dist = hypot(b.0 - a.0, b.1 - a.1);
        if l_end > 0 && dist > 0.01 {
            let just = if g[6] == 3.0 { 1.0 } else { 0.0 };
            o.extend_from_slice(&[O_FONT, fs, g[4], g[5], O_FITM, g[15], 0.0, l_end as f64, O_SAVE, O_ALIGN, 0.0, O_BASE, 0.0, O_NODASH, O_TRANSLATE, a.0, a.1,
                O_ROTATE, atan2(b.1 - a.1, b.0 - a.0), O_FITSCALE, dist, just]);
            text_op(o, g[15], 0, l_end, 0.0, 0.0);
            if deco >= 0.0 { o.extend_from_slice(&[O_DECO, deco, 0.0, g[15], 0.0, l_end as f64, 0.0, 0.0, fs]); }
            o.push(O_RESTORE);
            return;
        }
    }
    o.extend_from_slice(&[O_FONT, fs, g[4], g[5]]);
    let ha = g[6];
    let is_vert = g[8] != 0.0;
    let va = if ha == 4.0 { 2.0 } else { g[7] };
    o.push(O_SAVE);
    o.push(O_ALIGN); o.push(if ha == 1.0 || ha == 4.0 { 1.0 } else if ha == 2.0 { if is_vert { 1.0 } else { 2.0 } } else { 0.0 });
    o.push(O_NODASH);
    o.extend_from_slice(&[O_TRANSLATE, sx, sy]);
    let rot = g[9];
    if rot.abs() > 0.01 { o.extend_from_slice(&[O_ROTATE, -rot * PI / 180.0]); }
    let wf = g[10];
    if (wf - 1.0).abs() > 0.01 { o.extend_from_slice(&[O_SCALE, wf, 1.0]); }
    let mirror = g[11] as i64;
    if mirror != 0 { o.extend_from_slice(&[O_SCALE, if mirror & 2 != 0 { -1.0 } else { 1.0 }, if mirror & 4 != 0 { -1.0 } else { 1.0 }]); }
    // 【追加 0.11312】Jw_cad・JWC の文字の始点は字の枠の下の端 (ベースラインを高さの 0.14 だけ上げる。縦字は除く)
    if tail[6] != 0.0 && !is_vert && va == 0.0 { o.extend_from_slice(&[O_TRANSLATE, 0.0, -JWW_CELL_DESCENT * fs]); }
    let obl = g[12];
    if truthy(obl) { o.extend_from_slice(&[O_TRANSFORM, 1.0, 0.0, -tan(obl * PI / 180.0), 1.0, 0.0, 0.0]); }
    let fit_w = g[13];
    let fit_sp = g[14];
    let idx = g[15];
    let n = g[16] as usize;
    let u = &g[17..17 + n];
    // 行 (\n で分ける)
    let mut lines: Vec<(usize, usize)> = Vec::new();
    let mut st = 0;
    for i in 0..n { if u[i] == 10.0 { lines.push((st, i)); st = i + 1; } }
    lines.push((st, n));
    let one = lines.len() <= 1;
    let (l0a, l0b) = lines[0];
    let sp = (if fit_sp.is_finite() { fit_sp } else { 0.0 }) * r.scale;
    if is_vert && one && l0b > l0a {
        let s = code_points(u, l0a, l0b);
        let m = s.len();
        // 【追加 0.11313】Jw_cad の縦字 (halfSp) は、半角の字を半分の送り・半分の字間にして寝かせて描く
        let hs = tail[7] != 0.0;
        let stand = tail[7] == 2.0;   // 【追加 0.12871】半角も立てる (Jw_cad の属性の旗の縦字)
        let half: Vec<bool> = s.iter().map(|&(_, _, c)| hs && !jww_full(c)).collect();
        let units: Vec<f64> = half.iter().map(|&h| if h { 0.5 } else { 1.0 }).collect();
        let gaps: Vec<f64> = (0..m).map(|i| if i == m - 1 { 0.0 } else if half[i] { sp / 2.0 } else { sp }).collect();
        let mut unit_sum = 0.0; for &x in &units { unit_sum += x; }
        let mut gap_sum = 0.0; for &x in &gaps { gap_sum += x; }
        let mut cell = fs;
        if fit_w.is_finite() && fit_w > 0.0 && unit_sum > 0.0 {
            let c = ((fit_w * r.scale).abs() - gap_sum) / unit_sum;
            if c > fs * 0.5 && c < fs * 2.0 { cell = c; }
        }
        let total = cell * unit_sum + gap_sum;
        let mut cy = if va == 3.0 { 0.0 } else if va == 2.0 { -total / 2.0 } else { -total };
        let cx_off = if ha == 0.0 { fs / 2.0 } else if ha == 2.0 { -fs / 2.0 } else { 0.0 };
        o.extend_from_slice(&[O_ALIGN, 1.0, O_BASE, 2.0]);
        // 【変更 0.13271】Jw_cad の属性の旗の縦字は、全角 1 字分の 1 行に半角を左右 2 字まで並べる (画面で確かめた形)。
        //   相手のいない半角 (次が全角・寝かせる字・無い) は半分だけ送る (記録の長さが半角を半分に数えるため。推測)
        // 【追加 0.13271】字間が負で 1 字の送りが字の高さより小さいときは、重ねずに字の高さを送りに縮める (画面で確かめた)
        let k = if stand && cell < fs * 0.999 { cell / fs } else { 1.0 };
        let stood = |o: &mut Vec<f64>, a: usize, b: usize, x: f64, y: f64| {
            if k == 1.0 { text_op(o, idx, a, b, x, y); return; }
            o.extend_from_slice(&[O_SAVE, O_TRANSLATE, x, y, O_SCALE, 1.0, k]);
            text_op(o, idx, a, b, 0.0, 0.0);
            o.push(O_RESTORE);
        };
        let mut left = false;   // 行の左半分だけ埋まっている
        for (i, &(a, b, c)) in s.iter().enumerate() {
            let adv = cell * units[i];
            if stand && half[i] && !lies(c) {
                let pairs = !left && c != 0x2C && i + 1 < m && half[i + 1] && !lies(s[i + 1].2);
                let right = left || c == 0x2C;   // 「,」は行の頭でも右半分
                let y = cy + if left || pairs { cell / 2.0 } else { adv / 2.0 };
                if c != 0x20 { stood(o, a, b, cx_off + if right { fs / 4.0 } else { -fs / 4.0 }, y); }
                if left { cy += cell + sp; } else if !pairs { cy += adv + gaps[i]; }
                left = pairs;
                continue;
            }
            if c != 0x20 && c != 0x3000 {
                if (half[i] && !stand) || (stand && lies(c)) {
                    o.extend_from_slice(&[O_SAVE, O_TRANSLATE, cx_off, cy + adv / 2.0, O_ROTATE, PI / 2.0]);
                    if k != 1.0 { o.extend_from_slice(&[O_SCALE, k, 1.0]); }
                    text_op(o, idx, a, b, 0.0, 0.0);
                    o.push(O_RESTORE);
                } else {
                    // 【追加 0.12871】Jw_cad の縦字 (画面で確かめた形): 全角の句読点は右へ 0.6 × 字の幅、上へ 0.6 × 高さ
                    let (mut dx, mut dy) = (0.0, 0.0);
                    if stand && punct(c) { dx += 0.6 * fs; dy -= 0.6 * cell; }
                    stood(o, a, b, cx_off + dx, cy + adv / 2.0 + dy);
                }
            }
            cy += adv + gaps[i];
        }
        o.push(O_RESTORE);
        return;
    }
    if fit_w.is_finite() && fit_w > 0.0 && !is_vert && one && l0b > l0a {
        let s = code_points(u, l0a, l0b);
        let m = s.len();
        let cells: Vec<f64> = s.iter().map(|&(_, _, c)| (if tail[7] != 0.0 && jww_full(c) || tail[7] == 0.0 && full_width(c) { 1.0 } else { 0.5 }) * fs).collect();
        // 【追加 0.11313】Jw_cad (halfSp) は半角の文字のあとの字間が半分
        let gaps: Vec<f64> = (0..m).map(|i| if i == m - 1 { 0.0 } else if tail[7] != 0.0 && !jww_full(s[i].2) { sp / 2.0 } else { sp }).collect();
        let mut sum = 0.0;
        for i in 0..m { sum += cells[i] + gaps[i]; }
        let total = (fit_w * r.scale).abs();
        let mut k = if sum > 0.01 && total > 0.01 { total / sum } else { 1.0 };
        if !(k > 0.5 && k < 2.0) { k = 1.0; }
        let drawn = sum * k;
        let mut cursor = if ha == 1.0 || ha == 4.0 { -drawn / 2.0 } else if ha == 2.0 { -drawn } else { 0.0 };
        o.extend_from_slice(&[O_ALIGN, 1.0, O_BASE, base_of(va)]);
        for (i, &(a, b, c)) in s.iter().enumerate() {
            let cell = cells[i] * k;
            if c != 0x20 && c != 0x3000 { text_op(o, idx, a, b, cursor + cell / 2.0, 0.0); }
            cursor += cell + gaps[i] * k;
        }
        o.push(O_RESTORE);
        return;
    }
    if one {
        o.extend_from_slice(&[O_BASE, base_of(va)]);
        text_op(o, idx, l0a, l0b, 0.0, 0.0);
        if deco >= 0.0 { o.extend_from_slice(&[O_DECO, deco, 0.0, idx, l0a as f64, l0b as f64, 0.0, 0.0, fs]); }
    } else {
        o.extend_from_slice(&[O_BASE, 0.0]);
        let line_h = fs * 1.2;
        let total_h = line_h * ((lines.len() - 1) as f64);
        let start_y = if va == 1.0 { -total_h } else if va == 2.0 { -total_h / 2.0 } else { 0.0 };
        for (i, &(a, b)) in lines.iter().enumerate() {
            text_op(o, idx, a, b, 0.0, start_y + (i as f64) * line_h);
            if deco >= 0.0 { o.extend_from_slice(&[O_DECO, deco, i as f64, idx, a as f64, b as f64, 0.0, start_y + (i as f64) * line_h, fs]); }
        }
    }
    o.push(O_RESTORE);
}

/// 【追加 0.10845】矩形の 4 隅を点 (px,py) からの向き (vx,vy) へ写した値の [最小, 最大] (JS の projRange)
fn proj_range(rc: &[f64; 4], px: f64, py: f64, vx: f64, vy: f64) -> (f64, f64) {
    let a = (rc[0] - px) * vx; let c = (rc[2] - px) * vx; let d = (rc[1] - py) * vy; let e = (rc[3] - py) * vy;
    (jmin(a, c) + jmin(d, e), jmax(a, c) + jmax(d, e))
}

/// 【追加 0.10845】ハッチング (_paintHatch と同じ手順。文字の枠の切り抜き・グラデーション・模様の線の組も)。g は
/// [長さ, 方式 (0 濃く塗る・1 SOLID・2 線・3 模様の線の組), 塗りと輪郭が同じ輪か, 外接矩形 4, 角度 (度), 間隔, 輪郭の輪の数, 塗りの輪の数] と、
/// 輪ごとに [点の数, x・y…] (塗りの輪が別なら先に塗りの輪、後に輪郭の輪)
fn paint_hatch(r: &mut Run, i: usize, g: &[f64], o: &mut Vec<f64>) {
    let tb = (g[2] as u32) & 2 != 0;
    paint_hatch_inner(r, i, g, o, tb);
    // 【追加 0.11171】文字の枠で切り抜いたときは、描き終わりに戻す (_paintHatch の最後の ctx.restore())
    if tb && (g[9] as usize) > 0 { o.push(O_RESTORE); }
}
fn paint_hatch_inner(r: &mut Run, i: usize, g: &[f64], o: &mut Vec<f64>, tb: bool) {   // ハッチングの塗りの輪 (nl 個) と塗りの種類・グラデーションを読んで、画面の座標の移動・線の命令にする
    let mode = g[1];
    let flags = g[2] as u32;
    let same = flags & 1 != 0;
    let grad = flags & 4 != 0;
    let nl = g[9] as usize;
    let nf = g[10] as usize;
    if nl == 0 { return; }
    let mut p = 11usize;
    let put = |o: &mut Vec<f64>, n: usize, p: &mut usize| {
        for _ in 0..n {
            let m = g[*p] as usize;
            *p += 1;
            for j in 0..m {
                let (x, y) = to_screen(r, g[*p + 2 * j], g[*p + 2 * j + 1]);
                o.extend_from_slice(&[if j == 0 { O_PMOVE } else { O_PLINE }, x, y]);
            }
            o.push(O_PCLOSE);
            *p += 2 * m;
        }
    };
    o.extend_from_slice(&[O_PBEGIN, 1.0]);
    if !same { o.extend_from_slice(&[O_PBEGIN, 0.0]); put(o, nf, &mut p); o.extend_from_slice(&[O_PSEL, 1.0]); }
    put(o, nl, &mut p);
    let fl = if same { 1.0 } else { 0.0 };
    o.extend_from_slice(&[O_PDONE, 1.0, O_PDONE, fl]);
    if tb { o.extend_from_slice(&[O_TBCLIP, i as f64]); }   // JS が切り抜きの道を作ってから save・clip する (_paintHatch と同じ順)
    if mode == 0.0 && grad { o.extend_from_slice(&[O_GRADFILL, i as f64, fl]); return; }
    if mode == 0.0 { o.extend_from_slice(&[O_PFILL, fl]); return; }
    if mode == 1.0 { o.extend_from_slice(&[O_SAVE, O_ALPHA, 0.3, O_PFILL, fl, O_RESTORE, O_PSTROKE, 1.0]); return; }
    o.extend_from_slice(&[O_PSTROKE, 1.0, O_SAVE, O_PCLIP, fl]);
    if mode == 3.0 { pat_lines(r, g, p, o); o.push(O_RESTORE); return; }
    // 1 組の実線: 真ん中から間隔ごとに、引く範囲 (囲みと画面の近くの重なり) に掛かる本だけを引く
    let b = [g[3], g[4], g[5], g[6]];
    let ar = g[7] * PI / 180.0;
    let (cs, sn) = (cos(ar), sin(ar));
    let cx = (b[0] + b[2]) / 2.0;
    let cy = (b[1] + b[3]) / 2.0;
    let dx = b[2] - b[0];
    let dy = b[3] - b[1];
    let diag = (dx * dx + dy * dy).sqrt();
    let spacing = jmax(if g[8] > 0.0 { g[8] } else { 5.0 }, diag / 2000.0);
    let count = (diag / spacing).floor() + 1.0;
    let rc: Option<[f64; 4]> = match r.cull {
        Some(c) => { let q = [jmax(b[0], c[0]), jmax(b[1], c[1]), jmin(b[2], c[2]), jmin(b[3], c[3])]; if q[0] <= q[2] && q[1] <= q[3] { Some(q) } else { None } }
        None => if b[0] <= b[2] && b[1] <= b[3] { Some(b) } else { None },
    };
    let k = r.scale.abs();
    let pad = if k > 0.0 { 2.0 / k } else { 0.0 };
    let (n0, n1) = match rc { Some(q) => proj_range(&q, cx, cy, -sn, cs), None => (0.0, 0.0) };
    let ia = jmax(-count, (n0 / spacing).floor());
    let ib = match rc { Some(_) => jmin(count, (n1 / spacing).ceil()), None => ia - 1.0 };
    if let Some(q) = rc {
        let mut i = ia;
        while i <= ib {
            let off = i * spacing;
            let px = cx + off * (-sn);
            let py = cy + off * cs;
            let (ta, tb) = proj_range(&q, px, py, cs, sn);
            let w1 = to_screen(r, px + (ta - pad) * cs, py + (ta - pad) * sn);
            let w2 = to_screen(r, px + (tb + pad) * cs, py + (tb + pad) * sn);
            o.extend_from_slice(&[O_BEGIN, O_MOVE, w1.0, w1.1, O_LINE, w2.0, w2.1, O_STROKE]);
            i += 1.0;
        }
    }
    o.push(O_RESTORE);
}

/// 【追加 0.11022】寸法の線 (drawDimLine)
fn dim_line(r: &Run, x1: f64, y1: f64, x2: f64, y2: f64, o: &mut Vec<f64>) {
    let a = to_screen(r, x1, y1);
    let b = to_screen(r, x2, y2);
    o.extend_from_slice(&[O_BEGIN, O_MOVE, a.0, a.1, O_LINE, b.0, b.1, O_STROKE]);
}
/// 【追加 0.11022】(tip) に (from) から離れる向きの開いた山形の矢印 (drawArrowhead)
fn dim_arrow(r: &Run, tip_x: f64, tip_y: f64, from_x: f64, from_y: f64, sw: f64, o: &mut Vec<f64>) {
    let mut dx = tip_x - from_x;
    let mut dy = tip_y - from_y;
    let len = (dx * dx + dy * dy).sqrt();
    if len < 1e-10 { return; }
    dx /= len; dy /= len;
    let alen = sw * 4.0;
    let half = 15.0 * PI / 180.0;
    let (ca, sa) = (cos(half), sin(half));
    let (tx, ty) = to_screen(r, tip_x, tip_y);
    let d = to_screen(r, tip_x + dx, tip_y + dy);
    let mut sdx = d.0 - tx;
    let mut sdy = d.1 - ty;
    let slen = (sdx * sdx + sdy * sdy).sqrt();
    if slen < 1e-10 { return; }
    sdx /= slen; sdy /= slen;
    let lwx = -(ca * sdx - sa * sdy);
    let lwy = -(ca * sdy + sa * sdx);
    let rwx = -(ca * sdx + sa * sdy);
    let rwy = -(ca * sdy - sa * sdx);
    o.extend_from_slice(&[O_BEGIN, O_MOVE, tx + lwx * alen, ty + lwy * alen, O_LINE, tx, ty, O_LINE, tx + rwx * alen, ty + rwy * alen, O_STROKE]);
}
/// 【追加 0.11022】ブロックの無い寸法 (_paintDimension の、ブロックの無い所と同じ手順)。g は
/// [点 1 x・y, 点 2 x・y, 両方あるか, 定義点 x・y, あるか, 文字の位置 x・y, あるか, 種類 (下 4 ビット), 向き (ラジアン), 文字の高さ, 文字の角度 (度), 書体の番号, 文字の番号, UTF-16 の数]
fn paint_dimpt(r: &mut Run, g: &[f64], o: &mut Vec<f64>) {
    if g[4] == 0.0 { return; }
    let (f1x, f1y, f2x, f2y) = (g[0], g[1], g[2], g[3]);
    let (dx, dy) = if g[7] != 0.0 { (g[5], g[6]) } else { (f2x, f2y) };
    let (mx, my) = if g[10] != 0.0 { (g[8], g[9]) } else { (dx, dy) };
    let base = g[11];
    let off = jmax((my - dy).abs(), (mx - dx).abs());
    let sw = if off > 0.001 { jmax(0.5, off * 0.03 * r.scale) } else { jmax(0.5, 0.5 * r.scale) };
    if base == 0.0 || base == 1.0 {
        let rot = g[12];
        let (l1x, l1y, l2x, l2y);
        if !rot.is_nan() && rot.abs() > 0.001 {
            let (c, s) = (cos(rot), sin(rot));
            let p1 = (f1x - dx) * c + (f1y - dy) * s;
            l1x = dx + p1 * c; l1y = dy + p1 * s;
            let p2 = (f2x - dx) * c + (f2y - dy) * s;
            l2x = dx + p2 * c; l2y = dy + p2 * s;
        } else { l1x = f1x; l1y = dy; l2x = f2x; l2y = dy; }
        dim_line(r, f1x, f1y, l1x, l1y, o);
        dim_line(r, f2x, f2y, l2x, l2y, o);
        dim_line(r, l1x, l1y, l2x, l2y, o);
        dim_arrow(r, l1x, l1y, l2x, l2y, sw, o);
        dim_arrow(r, l2x, l2y, l1x, l1y, sw, o);
    } else if base == 4.0 || base == 3.0 {
        dim_line(r, f1x, f1y, f2x, f2y, o);
        dim_arrow(r, f2x, f2y, f1x, f1y, sw, o);
    } else {
        dim_line(r, f1x, f1y, f2x, f2y, o);
    }
    // 文字 (文字があり、文字の位置があるときだけ)
    let n = g[17] as usize;
    if n == 0 || g[10] == 0.0 { return; }
    let (tx, ty) = (g[8], g[9]);
    let b = to_screen(r, tx, ty);
    let tiny = r.thumb || !r.thin_ok;   // _minFontPx: 縮小画像・印刷は 0.05
    let th = g[13];
    let fs = if th.is_finite() && th > 0.0 {
        jmax(if tiny { 0.05 } else { 1.0 }, th * r.scale)
    } else {
        let off2 = if g[7] != 0.0 { jmax((ty - g[6]).abs(), (tx - g[5]).abs()) } else { 0.0 };
        jmax(if tiny { 0.05 } else { 8.0 }, (if off2 > 0.001 { off2 * 0.7 } else { 2.5 }) * r.scale)
    };
    o.extend_from_slice(&[O_SAVE, O_FONT, fs, g[15], 0.0, O_ALIGN, 1.0, O_BASE, 2.0, O_NODASH]);
    let tr = g[14];
    let rd = if tr.is_finite() { ((tr % 360.0) + 360.0) % 360.0 } else { 0.0 };
    let nrm = if rd > 180.0 { rd - 360.0 } else { rd };
    if nrm.abs() > 0.5 {
        o.extend_from_slice(&[O_TRANSLATE, b.0, b.1, O_ROTATE, -nrm * PI / 180.0]);
        text_op(o, g[16], 0, n, 0.0, 0.0);
    } else {
        text_op(o, g[16], 0, n, b.0, b.1);
    }
    o.push(O_RESTORE);
}

/// 【追加 0.11021】模様の線の組 (drawHatchPatLines と同じ手順)。g[p..] は [組の数] と、組ごとに [角度, 基準点 x・y, ずれ x・y, 破線の数, 破線…]
fn pat_lines(r: &mut Run, g: &[f64], mut p: usize, o: &mut Vec<f64>) {
    let b = [g[3], g[4], g[5], g[6]];
    let cx = (b[0] + b[2]) / 2.0;
    let cy = (b[1] + b[3]) / 2.0;
    let diag = hypot(b[2] - b[0], b[3] - b[1]);
    let k = r.scale.abs();
    let rc: [f64; 4] = match r.cull {
        Some(c) => [jmax(b[0], c[0]), jmax(b[1], c[1]), jmin(b[2], c[2]), jmin(b[3], c[3])],
        None => b,
    };
    if !(rc[0] <= rc[2] && rc[1] <= rc[3]) { return; }
    let pad = if k > 0.0 { 2.0 / k } else { 0.0 };
    let n = g[p] as usize;
    p += 1;
    let lim = 4503599627370496.0;   // 2^52
    for _ in 0..n {
        let (a, lx, ly, ldx, ldy, nd) = (g[p], g[p + 1], g[p + 2], g[p + 3], g[p + 4], g[p + 5] as usize);
        let src = &g[p + 6..p + 6 + nd];
        p += 6 + nd;
        let ra = a * PI / 180.0;
        let (ux, uy) = (cos(ra), sin(ra));
        let (nx, ny) = (-uy, ux);
        let sp = ldx * nx + ldy * ny;
        if !(sp.abs() > diag / 2000.0) { continue; }
        let dash: Vec<f64> = src.iter().map(|&d| jmax(d.abs() * k, if d == 0.0 { 0.5 } else { 0.01 })).collect();
        let mut period = 0.0; for &d in src { period += d.abs(); }
        o.push(O_RAWDASH);
        if dash.len() >= 2 { o.push(dash.len() as f64); o.extend_from_slice(&dash); } else { o.push(0.0); }
        let scr_p = if dash.len() >= 2 && k > 0.0 { let mut t = 0.0; for &d in &dash { t += d; } t / k } else { 0.0 };
        let (n0, n1) = proj_range(&rc, lx, ly, nx, ny);
        let i0 = jmin(n0 / sp, n1 / sp).floor();
        let i1 = jmax(n0 / sp, n1 / sp).ceil();
        if !(i0.abs() <= lim) || !(i1.abs() <= lim) { continue; }
        let mut i = i0;
        while i <= i1 {
            let ox = lx + ldx * i;
            let oy = ly + ldy * i;
            let (ta, tb) = proj_range(&rc, ox, oy, ux, uy);
            let t0 = (cx - ox) * ux + (cy - oy) * uy;
            let so = if period > 0.0 { t0 - diag - ((t0 - diag) % period + period) % period } else { t0 - diag };
            let s0 = if scr_p > 0.0 { so + jmax(0.0, ((ta - pad - so) / scr_p).floor()) * scr_p } else { jmax(so, ta - pad) };
            let w1 = to_screen(r, ox + ux * s0, oy + uy * s0);
            let w2 = to_screen(r, ox + ux * (tb + pad), oy + uy * (tb + pad));
            o.extend_from_slice(&[O_BEGIN, O_MOVE, w1.0, w1.1, O_LINE, w2.0, w2.1, O_STROKE]);
            i += 1.0;
        }
    }
    o.extend_from_slice(&[O_RAWDASH, 0.0]);
}

/// 【追加 0.10843】MTEXT の置いた字 1 つの値の数
const MT_ITEM: usize = 16;

/// 【追加 0.10843】複数行の文字 (_paintMtext の、積み上げと字間を除く所と同じ手順)。g は
/// [位置 x・y, 付け位置, 回転 (度), 裏から, 組み版の幅・高さ, 字の高さ, 置いた字の数] と、置いた字ごとに
/// [x, y, 幅, 高さの倍率, 書体の倍率, 書体の番号, 幅の比, 斜体 (度), 1 太字 + 2 斜体, 下線, 上線, 取り消し線, 色の書式の番号, 字か (タブは 0), 文字の番号, UTF-16 の数]
fn paint_mtext(r: &mut Run, i: usize, g: &[f64], o: &mut Vec<f64>) {
    let n = g[8] as usize;
    if n == 0 { return; }
    let (sx, sy) = to_screen(r, g[0], g[1]);
    let k = r.scale;
    let ap = if g[2] >= 1.0 && g[2] <= 9.0 { g[2] } else { 1.0 };
    let h_ap = (ap - 1.0) % 3.0;
    let v_ap = ((ap - 1.0) / 3.0).floor();
    let ox = -g[5] * h_ap / 2.0;
    let oy = -g[6] * v_ap / 2.0;
    let h = g[7];
    o.extend_from_slice(&[O_MTBEGIN, i as f64, r.layer as f64, O_SAVE, O_NODASH, O_TRANSLATE, sx, sy, O_ROTATE, -g[3] * PI / 180.0]);
    if g[4] != 0.0 { o.extend_from_slice(&[O_SCALE, 1.0, -1.0]); }
    o.extend_from_slice(&[O_ALIGN, 0.0, O_BASE, 3.0]);
    for j in 0..n {
        let p = &g[9 + j * MT_ITEM..9 + (j + 1) * MT_ITEM];
        let h_abs = h * p[3];
        let fk = p[4];
        let fs = jmax(r.min_font, (h_abs * k).abs() * fk);
        let x = (ox + p[0]) * k;
        let y_top = (oy + p[1] - h_abs) * k;
        let is_text = p[13] != 0.0;
        o.extend_from_slice(&[O_MTCOL, p[12], O_SAVE, O_TRANSLATE, x, y_top]);
        let ttf = fk != 1.0 && is_text;
        let h_px = (h_abs * k).abs();
        if ttf { o.extend_from_slice(&[O_BASE, 0.0, O_TRANSLATE, 0.0, h_px]); }
        let squeeze = if fs > 0.0 { jmin(1.0, h_px * fk / fs) } else { 1.0 };
        let sxw = (if p[6] > 0.0 { p[6] } else { 1.0 }) * squeeze;
        if (sxw - 1.0).abs() > 0.001 { o.extend_from_slice(&[O_SCALE, sxw, 1.0]); }
        let oy0 = if ttf { 0.0 } else { fs };
        if truthy(p[7]) { o.extend_from_slice(&[O_TRANSLATE, 0.0, oy0, O_TRANSFORM, 1.0, 0.0, -tan(p[7] * PI / 180.0), 1.0, 0.0, 0.0, O_TRANSLATE, 0.0, -oy0]); }
        if is_text {
            o.extend_from_slice(&[O_FONT, fs, p[5], p[8]]);
            text_op(o, p[14], 0, p[15] as usize, 0.0, 0.0);
            let lw = jmax(1.0, fs * 0.06);
            let wpx = p[2] * k / sxw;
            let mut hline = |yy: f64| o.extend_from_slice(&[O_BEGIN, O_RAWLW, lw, O_MOVE, 0.0, yy, O_LINE, wpx, yy, O_STROKE]);
            if ttf {
                if p[9] != 0.0 { hline(h_px * 0.15); }
                if p[10] != 0.0 { hline(-h_px * 1.15); }
                if p[11] != 0.0 { hline(-h_px * 0.5); }
            } else {
                if p[9] != 0.0 { hline(fs * 1.08); }
                if p[10] != 0.0 { hline(-fs * 0.08); }
                if p[11] != 0.0 { hline(fs * 0.5); }
            }
        }
        o.push(O_RESTORE);
    }
    o.extend_from_slice(&[O_RESTORE, O_MTEND]);
}

/// ふくらみのある折れ線 (_paintPolyline と同じ手順)
fn paint_poly(r: &mut Run, g: &[f64], has_dash: bool, o: &mut Vec<f64>) {
    let closed = g[0] != 0.0;
    let seg_dash = g[1] != 0.0;
    let n = g[2] as usize;
    if n == 0 { return; }
    let v = &g[3..3 + 3 * n];
    let px = |j: usize| v[3 * j];
    let py = |j: usize| v[3 * j + 1];
    let pb = |j: usize| v[3 * j + 2];
    o.push(O_BEGIN);
    let p0 = to_screen(r, px(0), py(0));
    o.push(O_MOVE); o.push(p0.0); o.push(p0.1);
    let restart = seg_dash && has_dash;
    let thin = !restart && !has_dash && r.thin_ok;
    let (mut lx, mut ly) = p0;
    let mut held = false;
    let (mut hx, mut hy) = (0.0, 0.0);
    for i in 0..n {
        let next = if i + 1 < n { Some(i + 1) } else if closed { Some(0) } else { None };
        let Some(j) = next else { break; };
        if restart && i > 0 { let q = to_screen(r, px(i), py(i)); o.push(O_MOVE); o.push(q.0); o.push(q.1); }
        let b = pb(i);
        if b.abs() > 1e-10 {
            if held { o.push(O_LINE); o.push(hx); o.push(hy); held = false; }
            let dx = px(j) - px(i);
            let dy = py(j) - py(i);
            let dist = (dx * dx + dy * dy).sqrt();
            if dist > 1e-10 {
                let r_model = (dist * (1.0 + b * b) / (4.0 * b)).abs();
                let h = dist * (1.0 - b * b) / (4.0 * b);
                let ca = atan2(dy, dx);
                let cx = (px(i) + px(j)) / 2.0 - h * sin(ca);
                let cy = (py(i) + py(j)) / 2.0 + h * cos(ca);
                let sa = atan2(py(i) - cy, px(i) - cx);
                let ea = atan2(py(j) - cy, px(j) - cx);
                let is_cw = b < 0.0;
                let sc = to_screen(r, cx, cy);
                o.extend_from_slice(&[O_ARC, sc.0, sc.1, r_model * r.scale, -sa, -ea, if is_cw { 0.0 } else { 1.0 }]);
                if thin { let q = to_screen(r, px(j), py(j)); lx = q.0; ly = q.1; }
                continue;
            }
        }
        let p = to_screen(r, px(j), py(j));
        if thin && (p.0 - lx).abs() < POLY_SKIP_PX && (p.1 - ly).abs() < POLY_SKIP_PX { held = true; hx = p.0; hy = p.1; continue; }
        o.push(O_LINE); o.push(p.0); o.push(p.1);
        lx = p.0; ly = p.1; held = false;
    }
    if held { o.push(O_LINE); o.push(hx); o.push(hy); }
    if closed && !restart { o.push(O_CLOSE); }
    o.push(O_STROKE);
}
