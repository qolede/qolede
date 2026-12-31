// 【追加 0.10944】LandXML の縦断・横断・測点の付け替え (src/app/formats/landxml/landxml-draw.ts の Read.profile・Read.sections・
// Read.model の計画高 (zAt)・readStaEquations と、Thumb.collect の横断の幅。0.10943 までは TypeScript。tests/unit/ref/landxml-draw-ts.ts に凍結)。
// 文書の木を辿るのは JS に残し、要素の文字と属性を NUL で区切って並べて渡す。数は JS の Number・nums と同じに読む (geo/landxml/align.rs の number・nums)。
//
// 入力 (NUL 区切りの字):
//   staStart 属性,
//   [mode 0 だけ] StaEquation の数, (属性のある印 3 字 ("1"/"0" を staInternal・staBack・staAhead の順に), staInternal, staBack, staAhead) × 数,
//                 Profile の数, Profile ごとに (ProfAlign の数, ProfAlign ごとに (子の数, 子ごとに (種類 V/P/C/U, 字, length, lengthIn, lengthOut)),
//                                               ProfSurf の数, ProfSurf ごとに (PntList2D の数, その字…)),
//   CrossSect の数, CrossSect ごとに (sta 属性, 面の数, 面ごとに (計画か "1"/"0", heightType の value, CrossSectPnt の数, その字…, PntList2D の数, その字…))
//   (属性の無いものは空の字。Number(null) と Number('') はどちらも 0)
// 出力 (OUT_F64):
//   mode 0: staStart, 付け替えの数, (internal, back, ahead)…, 縦断の線の数, (元の番号, 地盤線か, 点の数, (測点, 標高)…)…,
//           横断の数, (元の番号, 測点, 面の数, (元の番号, 点の数, (離れ, 標高)…)…)…
//           (縦断の元の番号は ProfAlign と ProfSurf を渡した順に数えたもの、横断・面の元の番号も渡した順。名前を付けるのは JS)
//   mode 1: staStart, 横断の数, (始まりからの距離, 左の端, 右の端)…
use crate::geo::landxml::align::{nums, number};
use crate::OUT_F64;

type P2 = [f64; 2];   // 平面の点
fn fin(v: f64) -> bool { v.is_finite() }   // 有限の数か
/// JS の Math.min・Math.max (NaN を通す)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b || (a == b && a.is_sign_negative()) { a } else { b } }
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b || (a == b && b.is_sign_negative()) { a } else { b } }   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
/// Number(x) || 0
fn num0(s: &[u8]) -> f64 { let v = number(s); if v == 0.0 || v.is_nan() { 0.0 } else { v } }
/// (x) || 1 (0・-0・NaN は 1)
fn or1(v: f64) -> f64 { if v == 0.0 || v.is_nan() { 1.0 } else { v } }

struct Rd<'a> { f: Vec<&'a [u8]>, i: usize, abs: f64, a: Vec<f64> }   // 区切った欄を順に読む読み手 (abs は座標の大きさの上限、a は作業用の置き場)
impl<'a> Rd<'a> {
    fn next(&mut self) -> &'a [u8] { let v = self.f.get(self.i).copied().unwrap_or(&[]); self.i += 1; v }   // 次の欄 (無ければ空) を取り出す
    fn count(&mut self) -> usize { let v = number(self.next()); if v > 0.0 && v.is_finite() { v as usize } else { 0 } }   // 次の欄を個数として読む (正の有限の数でなければ 0)
    fn crd(&self, v: f64) -> bool { fin(v) && v.abs() <= self.abs }   // 座標 v が有限で、許す大きさ以内か
    fn nums(&mut self, s: &[u8]) -> Vec<f64> { let mut a = std::mem::take(&mut self.a); nums(s, &mut a); let r = a.clone(); self.a = a; r }   // 文字の中の数を並びにする (作業用の置き場を使い回す)
}

struct Prof { src: f64, ground: bool, pts: Vec<P2> }   // 縦断 1 本 (元の番号・地盤か・点)

/// Read.profile (Profile 1 つ分)。src は縦断の元の番号 (渡した順)
fn profile(rd: &mut Rd, src: &mut f64, out: &mut Vec<Prof>) {
    struct V { kind: u8, sta: f64, z: f64, len_in: f64, len_out: f64 }   // 縦断の変化点 1 つ (種類・測点・高さ・前後の縦断曲線の長さ)
    for _ in 0..rd.count() {
        let mut vs: Vec<V> = Vec::new();
        for _ in 0..rd.count() {
            let kind = rd.next().first().copied().unwrap_or(b'V');
            let (t, len, li, lo) = (rd.next(), rd.next(), rd.next(), rd.next());
            let a = rd.nums(t);
            if a.len() < 2 || !rd.crd(a[0]) || !rd.crd(a[1]) { continue; }
            let len = num0(len);
            vs.push(V { kind, sta: a[0], z: a[1],
                len_in: if kind == b'U' { num0(li) } else { len / 2.0 },
                len_out: if kind == b'U' { num0(lo) } else { len / 2.0 } });
        }
        let mut pts: Vec<P2> = Vec::new();
        for i in 0..vs.len() {
            let v = &vs[i];
            let (prev, next) = (if i > 0 { vs.get(i - 1) } else { None }, vs.get(i + 1));
            let (Some(prev), Some(next)) = (prev, next) else { pts.push([v.sta, v.z]); continue };
            if v.kind == b'V' || !(v.len_in + v.len_out > 0.0) { pts.push([v.sta, v.z]); continue; }
            let (x0, x2) = (jmax(prev.sta, v.sta - v.len_in), jmin(next.sta, v.sta + v.len_out));
            let z0 = prev.z + (v.z - prev.z) * (x0 - prev.sta) / or1(v.sta - prev.sta);
            let z2 = v.z + (next.z - v.z) * (x2 - v.sta) / or1(next.sta - v.sta);
            // UnsymParaCurve (非対称の放物線) は、変化点で接する 2 つの放物線。2 次曲線 1 本で描くと、前後の長さが違うとき高さがずれる。
            // 変化点でのずれ e = 勾配の差 × L1 × L2 / (2 (L1 + L2)) を、両端からの距離の 2 乗で配る
            let (l1, l2) = (v.sta - x0, x2 - v.sta);
            if v.kind == b'U' && l1 > 0.0 && l2 > 0.0 {
                let (g1, g2) = ((v.z - z0) / l1, (z2 - v.z) / l2);
                let e = (g2 - g1) * l1 * l2 / (2.0 * (l1 + l2));
                for j in 0..=8 { let t = j as f64 / 8.0; pts.push([x0 + l1 * t, z0 + g1 * l1 * t + e * t * t]); }
                for j in 1..=8 { let t = j as f64 / 8.0; let u = 1.0 - t; pts.push([v.sta + l2 * t, v.z + g2 * l2 * t + e * u * u]); }
                continue;
            }
            for j in 0..=16 {
                let t = j as f64 / 16.0;
                let u = 1.0 - t;
                pts.push([u * u * x0 + 2.0 * u * t * v.sta + t * t * x2, u * u * z0 + 2.0 * u * t * v.z + t * t * z2]);
            }
        }
        if !pts.is_empty() { out.push(Prof { src: *src, ground: false, pts }); }
        *src += 1.0;
    }
    for _ in 0..rd.count() {
        for _ in 0..rd.count() {
            let t = rd.next();
            let a = rd.nums(t);
            let mut pts: Vec<P2> = Vec::new();
            let mut i = 0;
            while i + 1 < a.len() { if rd.crd(a[i]) && rd.crd(a[i + 1]) { pts.push([a[i], a[i + 1]]); } i += 2; }
            if !pts.is_empty() { out.push(Prof { src: *src, ground: true, pts }); }
        }
        *src += 1.0;
    }
}

/// 計画縦断の高さ (Read.model の zAt)。測点の間は直線で補う。範囲の外は None
fn z_at(q: &[P2], sta: f64) -> Option<f64> {
    if sta < q[0][0] || sta > q[q.len() - 1][0] { return None; }
    for i in 1..q.len() {
        if sta <= q[i][0] { let t = (sta - q[i - 1][0]) / or1(q[i][0] - q[i - 1][0]); return Some(q[i - 1][1] + (q[i][1] - q[i - 1][1]) * t); }
    }
    Some(q[q.len() - 1][1])
}

/// 縦断・横断・測点の付け替え。mode 0 = 図 (Read.model)、1 = 縮小画像 (Thumb.collect の横断の幅)。abs = LANDXML_COORD_ABS
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_prof(p: *const u8, n: usize, mode: u32, abs: f64) -> u32 { unsafe {
    let src = std::slice::from_raw_parts(p, n);
    let mut rd = Rd { f: src.split(|&c| c == 0).collect(), i: 0, abs, a: Vec::new() };
    let sta_start = num0(rd.next());
    let mut out = vec![sta_start];
    if mode == 1 {
        let mut secs: Vec<f64> = Vec::new();
        let mut cnt = 0.0;
        for _ in 0..rd.count() {
            let sta = number(rd.next());
            let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
            let mut add = |x: f64| { if fin(x) { if x < lo { lo = x; } if x > hi { hi = x; } } };
            for _ in 0..rd.count() {
                rd.next(); rd.next();
                for _ in 0..rd.count() { let t = rd.next(); add(rd.nums(t).first().copied().unwrap_or(f64::NAN)); }
                for _ in 0..rd.count() { let t = rd.next(); let a = rd.nums(t); let mut i = 0; while i + 1 < a.len() { add(a[i]); i += 2; } }
            }
            if !fin(sta) { continue; }
            if hi > lo { secs.extend_from_slice(&[sta - sta_start, lo, hi]); cnt += 1.0; }
        }
        out.push(cnt);
        out.extend_from_slice(&secs);
        OUT_F64 = out;
        return 0;
    }
    // readStaEquations: 内部の測点の順 (並べ替えは JS の sort と同じく安定)
    let mut eqs: Vec<[f64; 3]> = Vec::new();
    for _ in 0..rd.count() {
        let has = rd.next().to_vec();
        let (ti, tb, ta) = (rd.next(), rd.next(), rd.next());
        let h = |k: usize| has.get(k) == Some(&b'1');
        let (internal, ahead) = (number(ti), number(ta));
        let back = if h(1) { number(tb) } else { internal };
        if fin(internal) && fin(ahead) && h(0) && h(2) { eqs.push([internal, if fin(back) { back } else { internal }, ahead]); }
    }
    // JS の sort((a, b) => a.internal - b.internal) (値は有限なので比べ方は同じ)
    eqs.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));
    out.push(eqs.len() as f64);
    for e in &eqs { out.extend_from_slice(e); }
    let mut profs: Vec<Prof> = Vec::new();
    let mut psrc = 0.0;
    for _ in 0..rd.count() { profile(&mut rd, &mut psrc, &mut profs); }
    out.push(profs.len() as f64);
    for p in &profs {
        out.extend_from_slice(&[p.src, p.ground as u32 as f64, p.pts.len() as f64]);
        for q in &p.pts { out.extend_from_slice(q); }
    }
    let dp = profs.iter().find(|q| !q.ground && !q.pts.is_empty()).map(|q| q.pts.clone());
    let at = out.len();
    out.push(0.0);
    let mut n_sect = 0.0;
    let mut fsrc = 0.0;
    let mut sbuf: Vec<f64> = Vec::new();
    for si in 0..rd.count() {
        let sta = number(rd.next());
        let nf = rd.count();
        let ok = fin(sta);
        sbuf.clear();
        let mut n_surf = 0.0;
        for _ in 0..nf {
            let _design = rd.next();
            let ht = rd.next();
            let mut off = 0.0;
            let mut skip = false;
            if ok && ht == b"fhOffset" {
                match dp.as_deref().and_then(|q| z_at(q, sta)) { Some(z0) if fin(z0) => off = z0, _ => skip = true }
            }
            let mut pts: Vec<P2> = Vec::new();
            for _ in 0..rd.count() {
                let t = rd.next();
                if !ok || skip { continue; }
                let a = rd.nums(t);
                if a.len() >= 2 && rd.crd(a[0]) && rd.crd(a[1]) { pts.push([a[0], a[1] + off]); }
            }
            let nl = rd.count();
            let mut lists: Vec<Vec<P2>> = Vec::new();
            for _ in 0..nl {
                let t = rd.next();
                if !ok || skip || !pts.is_empty() { continue; }
                let a = rd.nums(t);
                let mut lp: Vec<P2> = Vec::new();
                let mut i = 0;
                while i + 1 < a.len() { if rd.crd(a[i]) && rd.crd(a[i + 1]) { lp.push([a[i], a[i + 1] + off]); } i += 2; }
                if !lp.is_empty() { lists.push(lp); }
            }
            if ok && !skip {
                if !pts.is_empty() { lists = vec![pts]; }
                for l in &lists {
                    sbuf.extend_from_slice(&[fsrc, l.len() as f64]);
                    for q in l { sbuf.extend_from_slice(q); }
                    n_surf += 1.0;
                }
            }
            fsrc += 1.0;
        }
        if !ok { continue; }
        out.extend_from_slice(&[si as f64, sta, n_surf]);
        out.extend_from_slice(&sbuf);
        n_sect += 1.0;
    }
    out[at] = n_sect;
    OUT_F64 = out;
    0
}}
