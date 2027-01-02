//! 段階つき SOG (lod-meta.json) を、見ている場所の近くは細かく遠くは粗く組み立てる。
//! 組 (SOG 1 つ) を読むたびに points/gs/read.rs の出力を控え (gs_lod_put)、目の位置から節ごとの段階を選び (gs_lod_pick)、
//! 選んだ範囲をつないで points/gs/read.rs の出力にする (gs_lod_compose)。
//! 節の並び: 1 節につき f32 6 個 (箱の min x y z・max x y z) と、段階ごとに u32 3 個 (組の番号・先頭・個数。無い段階は個数 0)。

/// 読み終えた 1 組 (点は 16 個の f32、高次の係数は点ごとに 3×kk バイト)
struct Unit { out: Vec<f32>, sh: Vec<u8>, kk: usize }
struct Lod { units: Vec<Option<Unit>>, boxes: Vec<f32>, refs: Vec<u32>, levels: usize, pick: Vec<u8>, need: Vec<u32> }
static mut L: Lod = Lod { units: Vec::new(), boxes: Vec::new(), refs: Vec::new(), levels: 0, pick: Vec::new(), need: Vec::new() };
fn st() -> &'static mut Lod { unsafe { &mut *(&raw mut L) } }   // 唯一の状態を借りる
const NONE: u8 = u8::MAX;

/// 節の表を置く (前の控えは捨てる)。files は組の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_lod_tree(boxes: *const f32, refs: *const u32, nodes: usize, levels: usize, files: usize) { unsafe {
    let l = st();
    l.boxes = std::slice::from_raw_parts(boxes, nodes * 6).to_vec();
    l.refs = std::slice::from_raw_parts(refs, nodes * levels * 3).to_vec();
    l.levels = levels;
    l.units = (0..files).map(|_| None).collect();
    l.pick = Vec::new();
    l.need = Vec::new();
}}

/// 組 id の点 n 個と高次の係数を控える (ほかの部品の実体で読んだ物を写して渡す)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_lod_put(id: usize, out: *const f32, n: usize, sh: *const u8, kk: usize) { unsafe {
    let l = st();
    if id >= l.units.len() { return; }
    let sh = if kk > 0 { std::slice::from_raw_parts(sh, n * 3 * kk).to_vec() } else { Vec::new() };
    l.units[id] = Some(Unit { out: std::slice::from_raw_parts(out, n * 16).to_vec(), sh, kk });
}}

/// 目から箱までの距離の 2 乗 (箱の中は 0)
fn dist2(b: &[f32], e: [f32; 3]) -> f32 {
    (0..3).map(|a| { let d = (b[a] - e[a]).max(e[a] - b[a + 3]).max(0.0); d * d }).sum()
}

/// 節ごとの段階を選ぶ (0 が一番細かい)。まず全部を一番粗い段階にし、段階を 1 つずつ細かくしながら近い節から上げて、
/// 合計が budget 個を超えない所で止める。返り: 読む必要がある組の数 (番号は gs_lod_need_ptr)
#[unsafe(no_mangle)]
pub extern "C" fn gs_lod_pick(ex: f32, ey: f32, ez: f32, budget: usize) -> usize {
    let l = st();
    let (nodes, lv) = (l.boxes.len() / 6, l.levels);
    let count = |r: &[u32], i: usize, v: usize| r[(i * lv + v) * 3 + 2] as usize;
    let mut pick = vec![NONE; nodes];
    let mut total = 0usize;
    for (i, p) in pick.iter_mut().enumerate() {
        if let Some(v) = (0..lv).rev().find(|&v| count(&l.refs, i, v) > 0) { *p = v as u8; total += count(&l.refs, i, v); }
    }
    let d: Vec<f32> = (0..nodes).map(|i| dist2(&l.boxes[i * 6..i * 6 + 6], [ex, ey, ez])).collect();
    let mut order: Vec<u32> = (0..nodes as u32).collect();
    order.sort_unstable_by(|&a, &b| d[a as usize].total_cmp(&d[b as usize]).then(a.cmp(&b)));
    for v in (0..lv.saturating_sub(1)).rev() {
        for &i in &order {
            let i = i as usize;
            let cur = pick[i];
            if cur == NONE || (cur as usize) <= v { continue; }
            let (new, old) = (count(&l.refs, i, v), count(&l.refs, i, cur as usize));
            if new == 0 { continue; }
            let next = total - old + new;
            if next > budget { break; }   // ここより遠い節は上げない (近い所ほど細かい、を保つ)
            total = next;
            pick[i] = v as u8;
        }
    }
    let mut used = vec![false; l.units.len()];
    for (i, &v) in pick.iter().enumerate() {
        if v != NONE && let Some(u) = used.get_mut(l.refs[(i * lv + v as usize) * 3] as usize) { *u = true; }
    }
    l.need = (0..used.len() as u32).filter(|&u| used[u as usize]).collect();
    l.pick = pick;
    l.need.len()
}

#[unsafe(no_mangle)]
pub extern "C" fn gs_lod_need_ptr() -> *const u32 { st().need.as_ptr() }   // 部品が要る塊の並びの位置

/// 直前に選んだ節ごとの段階 (u8、節の数だけ。255 = 点が無い節)
#[unsafe(no_mangle)]
pub extern "C" fn gs_lod_pick_ptr() -> *const u8 { st().pick.as_ptr() }

/// 選んだ範囲をつないで points/gs/read.rs の出力にする。組が控えに無い・範囲が組からはみ出る節があれば 0 (出力は変えない)
#[unsafe(no_mangle)]
pub extern "C" fn gs_lod_compose() -> usize {
    let l = st();
    let lv = l.levels;
    let mut parts: Vec<(&Unit, usize, usize)> = Vec::new();
    for (i, &v) in l.pick.iter().enumerate() {
        if v == NONE { continue; }
        let r = &l.refs[(i * lv + v as usize) * 3..][..3];
        let Some(u) = l.units.get(r[0] as usize).and_then(Option::as_ref) else { return 0; };
        let (first, n) = (r[1] as usize, r[2] as usize);
        if first.checked_add(n).is_none_or(|end| end > u.out.len() / 16) { return 0; }
        parts.push((u, first, n));
    }
    let total: usize = parts.iter().map(|p| p.2).fold(0, usize::saturating_add);
    if total == 0 { return 0; }
    // 【修正 0.14011】同じ範囲を何度も指す目録は組まない (正しい目録の範囲は重ならない。点の数がいくらでも膨らみ、記憶が足りずに落ちる)
    let held: usize = l.units.iter().flatten().map(|u| u.out.len() / 16).sum();
    if total > held { return 0; }
    // 高次の次数が違う組 (背景など) は、少ない方の高次を 0 にして多い方にそろえる
    let kk = parts.iter().map(|p| p.0.kk).max().unwrap_or(0);
    let mut out = Vec::with_capacity(total * 16);
    let mut sh = Vec::with_capacity(total * 3 * kk);
    for (u, first, n) in parts {
        out.extend_from_slice(&u.out[first * 16..(first + n) * 16]);
        if kk == 0 { continue; }
        if u.kk == kk { sh.extend_from_slice(&u.sh[first * 3 * kk..(first + n) * 3 * kk]); }
        else {
            let part = if u.kk > 0 { &u.sh[first * 3 * u.kk..(first + n) * 3 * u.kk] } else { &[][..] };
            sh.extend_from_slice(&crate::points::gs::read::widen_sh(part, n, u.kk, kk));
        }
    }
    crate::points::gs::read::set_out(out);
    if kk > 0 { crate::points::gs::read::set_sh(kk, sh); }
    total
}

/// 控えた組 1 つを捨てる (使っていない組の記憶を空ける)
#[unsafe(no_mangle)]
pub extern "C" fn gs_lod_drop(id: usize) { if let Some(u) = st().units.get_mut(id) { *u = None; } }

#[unsafe(no_mangle)]
pub extern "C" fn gs_lod_free() { let l = st(); l.units = Vec::new(); l.boxes = Vec::new(); l.refs = Vec::new(); l.pick = Vec::new(); l.need = Vec::new(); l.levels = 0; }   // 配列をすべて解放する
