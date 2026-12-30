// 【追加 0.9801】FBX の形 (Geometry) の芯: PolygonVertexIndex の多角形を材質ごとに分け、位置・法線 (層 0)・テクスチャーの座標 (層 0) と
// 扇の三角形の添字に並べる。src/mesh/fbx.ts の addGeometry の多角形の回り (0.1168〜0.9800) をそのまま写した。
// 移す前の TypeScript は tests/unit/ref/fbx-ts.ts に凍結し、試験 wasm-kernels-9801 が比べる。【変更 0.10980】節の木・配列の展開・材質・行列は fbx_read.rs (ここの run を呼ぶ)。
// 配列は JS の Float64Array か Int32Array (ここでは f64)。番号が小数・外なら JS の undefined と同じく NaN になる。

struct Acc { mi: f64, tint: Option<[u8; 3]>, pos: Vec<f64>, nrm: Vec<f64>, idx: Vec<u32>, uv: Vec<f64> }   // 材質 1 つ分の面の溜め場 (材質の番号・位置・法線・番号・貼り付けの座標)
struct Fbx { acc: Vec<Acc>, polys: f64, ngon: f64, bad: f64, normals_ok: bool }   // 形 1 つを三角形にした結果 (材質ごとの溜め場と、面・多角形・壊れた番号の数・法線が使えるか)
static mut F: Option<Fbx> = None;
#[allow(static_mut_refs)]
fn st() -> &'static mut Fbx { unsafe { F.as_mut().expect("fbx_geom が先") } }   // 読み込んだ FBX の置き場 (fbx_geom が先に呼ばれていること)

/// a[j] (JS の型付き配列の読み。小数・負・外は undefined → NaN)
#[inline]
fn get(a: &[f64], j: f64) -> f64 { if j >= 0.0 && j < a.len() as f64 && j.fract() == 0.0 { a[j as usize] } else { f64::NAN } }
unsafe fn arr<'a>(p: *const f64, n: usize) -> &'a [f64] { unsafe { if p.is_null() || n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // ポインタ p から n 個の f64 の並び (null か 0 なら空)

/// 写しの決まり: 0 多角形の頂点ごと (pv)・1 頂点ごと (vi)・2 多角形ごと・3 全部同じ
#[inline]
fn pick(map: u32, pv: f64, vi: f64, pi: f64) -> f64 { match map { 1 => vi, 2 => pi, 3 => 0.0, _ => pv } }

/// has の 1 = 法線あり・2 = 法線の番号あり・4 = uv あり・8 = uv の番号あり・16 = 材質の番号あり・32 = 材質は全部同じ (AllSame)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fbx_geom(v: *const f64, nv_len: usize, pvi: *const f64, npvi: usize, n: *const f64, nn: usize, ni: *const f64, nni: usize, n_map: u32,
                                  uv: *const f64, nuv: usize, ui: *const f64, nui: usize, u_map: u32, mi: *const f64, nmi: usize, has: u32) { unsafe {
    run(arr(v, nv_len), arr(pvi, npvi), arr(n, nn), arr(ni, nni), n_map, arr(uv, nuv), arr(ui, nui), u_map, arr(mi, nmi), has, &Colors::NONE);
}}
/// 頂点の色 (LayerElementColor): 値は 4 つで 1 色 (赤・緑・青・不透明度)。index は番号を通して引くときの番号、map は写しの決まり
pub(crate) struct Colors<'a> { pub(crate) values: &'a [f64], pub(crate) index: Option<&'a [f64]>, pub(crate) map: u32 }
impl Colors<'_> {
    const NONE: Colors<'static> = Colors { values: &[], index: None, map: 0 };
    fn at(&self, pv: f64, vi: f64, pi: f64) -> Option<[f64; 3]> {   // 角の色 (引けなければ None)
        let mut k = pick(self.map, pv, vi, pi);
        if let Some(ix) = self.index { k = get(ix, k); }
        let c = [get(self.values, k * 4.0), get(self.values, k * 4.0 + 1.0), get(self.values, k * 4.0 + 2.0)];
        (k >= 0.0 && k.fract() == 0.0 && c.iter().all(|v| v.is_finite())).then_some(c)
    }
}
const TINTS: usize = 1024;   // 色で分ける組がこれを超えたら、後の面の色は粗くまとめる (各色 6 段)

/// 【追加 0.10980】fbx_geom の芯 (fbx_read.rs も呼ぶ)。結果は fbx_state・fbx_acc_* で読む
#[allow(clippy::too_many_arguments)]
pub(crate) fn run(v: &[f64], pvi: &[f64], nr: &[f64], nix: &[f64], n_map: u32, uvs: &[f64], uix: &[f64], u_map: u32, mis: &[f64], has: u32, colors: &Colors) {
    let npvi = pvi.len();
    let (has_n, has_ni, has_uv, has_ui, has_mi, all_same) = (has & 1 != 0, has & 2 != 0, has & 4 != 0, has & 8 != 0, has & 16 != 0, has & 32 != 0);
    crate::reserve_heap(npvi * 80);
    let mut s = Fbx { acc: Vec::new(), polys: 0.0, ngon: 0.0, bad: 0.0, normals_ok: has_n };
    let nvf = (v.len() / 3) as f64;
    let get_n = |pv: f64, vi: f64, pi: f64| -> Option<[f64; 3]> {
        let mut k = pick(n_map, pv, vi, pi);
        if has_ni { if k >= nix.len() as f64 { return None; } k = get(nix, k); }
        if k < 0.0 || k * 3.0 + 2.0 >= nr.len() as f64 { return None; }
        Some([get(nr, k * 3.0), get(nr, k * 3.0 + 1.0), get(nr, k * 3.0 + 2.0)])
    };
    let get_uv = |pv: f64, vi: f64, pi: f64| -> Option<[f64; 2]> {
        let mut k = pick(u_map, pv, vi, pi);
        if has_ui { if k >= uix.len() as f64 { return None; } k = get(uix, k); }
        if k < 0.0 || k * 2.0 + 1.0 >= uvs.len() as f64 { return None; }
        Some([get(uvs, k * 2.0), get(uvs, k * 2.0 + 1.0)])
    };
    let norm_vi = |x: f64| if x < 0.0 { -x - 1.0 } else { x };
    let mut poly_start = 0usize;
    let mut poly = 0f64;
    // 【変更 0.14101】組は表で引く (頂点の色で組が千を超えると、面ごとに順に探すのは遅い)
    let mut groups: std::collections::HashMap<(u64, Option<[u8; 3]>), usize> = std::collections::HashMap::new();
    let last = pvi.len().wrapping_sub(1);
    for k in 0..pvi.len() {
        let raw = pvi[k];
        if raw >= 0.0 && k != last { continue; }
        let cnt = k - poly_start + 1;
        let m = if !has_mi || mis.is_empty() { 0.0 } else if all_same { mis[0] } else if (poly as usize) < mis.len() { mis[poly as usize] } else { 0.0 };
        let m = if m == 0.0 { 0.0 } else { m };   // Map の鍵は -0 を 0 にする
        if cnt >= 3 {
            // 面の色は角の色の平均 (色を引けた角だけ)。0〜255 に丸め、同じ材質と色の面を 1 つの組にする
            let tint = if colors.values.is_empty() { None } else {
                let (mut sum, mut got) = ([0.0f64; 3], 0.0);
                for j in 0..cnt {
                    if let Some(c) = colors.at((poly_start + j) as f64, norm_vi(pvi[poly_start + j]), poly) { for a in 0..3 { sum[a] += c[a].clamp(0.0, 1.0); } got += 1.0; }
                }
                let step = if s.acc.len() >= TINTS { 51.0 } else { 1.0 };
                (got > 0.0).then(|| sum.map(|v| ((v / got * 255.0 / step).round() * step) as u8))
            };
            let key = (if m.is_nan() { f64::NAN.to_bits() } else { m.to_bits() }, tint);
            let ai = *groups.entry(key).or_insert_with(|| { s.acc.push(Acc { mi: m, tint, pos: Vec::new(), nrm: Vec::new(), idx: Vec::new(), uv: Vec::new() }); s.acc.len() - 1 });
            let ok = (0..cnt).all(|j| !(norm_vi(pvi[poly_start + j]) >= nvf));
            if ok {
                let a = &mut s.acc[ai];
                let base = (a.pos.len() / 3) as f64;
                for j in 0..cnt {
                    let pv = (poly_start + j) as f64;
                    let vi = norm_vi(pvi[poly_start + j]);
                    a.pos.push(get(v, vi * 3.0)); a.pos.push(get(v, vi * 3.0 + 1.0)); a.pos.push(get(v, vi * 3.0 + 2.0));
                    if has_n { match get_n(pv, vi, poly) { Some(q) => a.nrm.extend_from_slice(&q), None => { s.normals_ok = false; a.nrm.extend_from_slice(&[0.0, 0.0, 1.0]); } } }
                    if has_uv { match get_uv(pv, vi, poly) { Some(q) => a.uv.extend_from_slice(&q), None => a.uv.extend_from_slice(&[0.0, 0.0]) } }
                }
                for j in 1..cnt - 1 { a.idx.push(base as u32); a.idx.push((base + j as f64) as u32); a.idx.push((base + j as f64 + 1.0) as u32); }
                if cnt > 4 { s.ngon += 1.0; }
            } else { s.bad += 1.0; }
        } else { s.bad += 1.0; }
        poly += 1.0;
        poly_start = k + 1;
    }
    s.polys = poly;
    unsafe { F = Some(s); }
}
/// 【追加 0.10980】組 g の uv を書き換える (fbx_read.rs が画像の拡大・移動を掛ける)
pub(crate) fn acc_uv_mut(g: usize) -> &'static mut Vec<f64> { &mut st().acc[g].uv }
/// 【追加 0.10980】組 g の材質の番号と、組の数
pub(crate) fn acc_mi(g: usize) -> f64 { st().acc[g].mi }
pub(crate) fn acc_tint(g: usize) -> Option<[u8; 3]> { st().acc[g].tint }   // 組 g の頂点の色 (色の並びが無ければ None)
pub(crate) fn state(k: u32) -> f64 { fbx_state(k) }   // fbx_state の値 (Rust の中から引く)
/// 0 多角形の数・1 5 角以上・2 正しくない面・3 法線がそろったか・4 材質の組の数
#[unsafe(no_mangle)]
pub extern "C" fn fbx_state(k: u32) -> f64 {
    let s = st();
    match k { 0 => s.polys, 1 => s.ngon, 2 => s.bad, 3 => s.normals_ok as u32 as f64, _ => s.acc.len() as f64 }
}
/// 組 g の材質の番号
#[unsafe(no_mangle)]
pub extern "C" fn fbx_acc_mi(g: usize) -> f64 { st().acc[g].mi }
/// 組 g の並び (0 位置・1 法線・2 添字 (u32)・3 uv)
#[unsafe(no_mangle)]
pub extern "C" fn fbx_acc_ptr(g: usize, kind: u32) -> usize {
    let a = &st().acc[g];
    match kind { 0 => a.pos.as_ptr() as usize, 1 => a.nrm.as_ptr() as usize, 2 => a.idx.as_ptr() as usize, _ => a.uv.as_ptr() as usize }
}
#[unsafe(no_mangle)]
pub extern "C" fn fbx_acc_len(g: usize, kind: u32) -> usize {   // 形 g の並びの長さ (種類 0 位置・1 法線・2 番号・ほか UV)
    let a = &st().acc[g];
    match kind { 0 => a.pos.len(), 1 => a.nrm.len(), 2 => a.idx.len(), _ => a.uv.len() }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fbx_free() { unsafe { F = None; }}   // 読み込んだ FBX を捨てる
