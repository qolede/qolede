// 【追加 0.11401】R2013 以降の DWG の区画 AcDb:AcDsPrototype_1b (データの保管庫) から、立体の形 (ACIS の SAB) を図形のハンドルごとに取り出す読み。
//   0.11851 までの src/cad-engine/dwg-acds.ts の readAcDsSolids を写した (写しは tests/unit/ref/dwg-acds-ts.ts)。並びの説明は dwg-acds.ts。
//   並びは acad-ts 3.10 (MIT) の DwgPrototype1bReader と、LibreDWG 0.15 (GPL-3.0) の acds の説明で確かめた。コードは写していない。

const HEAD: f64 = 48.0;
/// 誤り (JS は RangeError にする)。1 範囲の外・2 値が大きすぎる・3 段が無い (段の番号は OUT_F64 の 0 番)
enum E { Out, Big, NoSeg(f64) }
struct Rd<'a> { u: &'a [u8] }   // 位置を指して読む読み手 (範囲の外は E::Out)
impl<'a> Rd<'a> {
    fn chk(&self, p: f64, n: f64) -> Result<usize, E> { if p >= 0.0 && n >= 0.0 && p + n <= self.u.len() as f64 { Ok(p as usize) } else { Err(E::Out) } }   // 位置 p から n バイトが範囲の中か確かめる (外なら Out)
    fn u32(&self, p: f64) -> Result<f64, E> { let q = self.chk(p, 4.0)?; Ok(u32::from_le_bytes(self.u[q..q + 4].try_into().unwrap()) as f64) }   // 位置 p の 32 ビット整数
    fn raw64(&self, p: f64) -> Result<u64, E> { let q = self.chk(p, 8.0)?; Ok(u64::from_le_bytes(self.u[q..q + 8].try_into().unwrap())) }   // 位置 p の 64 ビット整数
    fn u64(&self, p: f64) -> Result<f64, E> { let v = self.raw64(p)?; if v > 9007199254740991 { Err(E::Big) } else { Ok(v as f64) } }   // 位置 p の 64 ビット整数を数で (JS で正確に表せない大きさなら Big)
}
fn is_sab(d: &[u8]) -> bool { d.starts_with(b"ACIS BinaryFile") || d.starts_with(b"ASM BinaryFile") }   // ACIS の 2 進の形 (SAB) の始まりか

/// 区画の中身 (ptr, n) から (ハンドル → SAB) を出す。max = CAD_ACIS_BYTES。返すのは 0 読めた (読めない段・記録は飛ばした)、1〜3 は頭の読みの誤り (E の順)。
/// OUT_F64 = (ハンドルの下 32 ビット, 上 32 ビット, 種類, a, b) を JS の Map に入れる順に。種類 0 = 区画の a から b バイト、1 = RESULT の a から b バイト
/// (ページをつないだ塊)、2 = a 番目の記録と同じ中身
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_acds(ptr: *const u8, n: usize, max: f64) -> i32 { unsafe {
    let u = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let mut res: Vec<u8> = Vec::new();
    let st = match acds(Rd { u }, max, o, &mut res) { Ok(()) => 0, Err(E::Out) => 1, Err(E::Big) => 2, Err(E::NoSeg(i)) => { o.clear(); o.push(i); 3 } };
    crate::set_result(res);
    st
}}
fn acds(r: Rd, max: f64, o: &mut Vec<f64>, res: &mut Vec<u8>) -> Result<(), E> {   // dwg_acds の中身 (答えを o と res に置く)
    if r.u.len() < 56 { return Ok(()); }
    let (seg_idx, seg_count, data_seg) = (r.u32(24.0)?, r.u32(32.0)?, r.u32(40.0)?);
    r.chk(seg_idx + HEAD, seg_count * 12.0)?;
    let mut seg_off: Vec<f64> = Vec::new();
    let mut i = 0.0;
    while i < seg_count { seg_off.push(r.u64(seg_idx + HEAD + i * 12.0)?); i += 1.0; }
    let at = |i: f64| -> Result<f64, E> { seg_off.get(i as usize).copied().ok_or(E::NoSeg(i)) };
    let di = at(data_seg)? + HEAD;
    let cnt = r.u32(di)?;
    r.chk(di + 8.0, cnt * 12.0)?;
    let mut by_seg: Vec<(f64, Vec<f64>)> = Vec::new();
    let mut seg_ix: std::collections::HashMap<u64, usize> = std::collections::HashMap::new();
    let mut i = 0.0;
    while i < cnt {
        let (s, local) = (r.u32(di + 8.0 + i * 12.0)?, r.u32(di + 12.0 + i * 12.0)?);
        i += 1.0;
        if s == 0.0 { continue; }
        match seg_ix.get(&s.to_bits()) { Some(&k) => by_seg[k].1.push(local), None => { seg_ix.insert(s.to_bits(), by_seg.len()); by_seg.push((s, vec![local])); } }
    }
    // 読んだ位置 → 記録の番号 (読めなかったものは None)
    let mut by_pos: std::collections::HashMap<u64, Option<usize>> = std::collections::HashMap::new();
    let (mut total, mut page_work, mut recs) = (0.0f64, 0.0f64, 0usize);
    for (s, locals) in &by_seg {
        // 段ごとに: 読めなければその段を飛ばす
        let seg = (|| -> Result<Option<(f64, f64, Vec<(u64, f64)>)>, E> {
            let start = at(*s)?;
            let (size, align) = (r.u32(start + 16.0)?, r.u32(start + 36.0)?);
            if size == 0.0 { return Ok(None); }
            let mut heads = Vec::new();
            for &l in locals { let h = { r.chk(start + HEAD + l + 8.0, 8.0)?; r.raw64(start + HEAD + l + 8.0)? }; heads.push((h, r.u32(start + HEAD + l + 16.0)?)); }
            Ok(Some((start, align, heads)))
        })();
        let Ok(Some((start, align, heads))) = seg else { continue };
        let data_start = start + align * 16.0;
        for (handle, off) in heads {
            let p = data_start + off;
            let hw = [(handle & 0xFFFF_FFFF) as f64, (handle >> 32) as f64];
            if let Some(&d) = by_pos.get(&p.to_bits()) {
                if let Some(k) = d { o.extend_from_slice(&[hw[0], hw[1], 2.0, k as f64, 0.0]); }
                continue;
            }
            by_pos.insert(p.to_bits(), None);
            // 記録ごとに: 読めなければ飛ばす。Err(None) = 飛ばす、Err(Some(())) = 全部やめる
            let rec = (|| -> Result<Option<(u8, f64, f64)>, Option<()>> {
                let size = r.u32(p).map_err(|_| None)?;
                let (kind, a, b);
                if size == 3138415537.0 {   // 0xBB106BB1
                    let whole = r.u64(p + 4.0).map_err(|_| None)?;
                    let pages = r.u32(p + 12.0).map_err(|_| None)?;
                    if whole > max { return Ok(None); }
                    r.chk(p + 36.0, pages * 8.0).map_err(|_| None)?;
                    let mut parts: Vec<(f64, f64)> = Vec::new();
                    let mut len = 0.0;
                    let mut k = 0.0;
                    while k < pages {
                        page_work += 1.0;
                        if page_work > seg_count { return Err(Some(())); }
                        let ps = at(r.u32(p + 36.0 + k * 8.0).map_err(|_| None)?).map_err(|_| None)?;
                        let psz = r.u64(ps + HEAD + 24.0).map_err(|_| None)?;
                        if !(psz > 0.0 && psz <= whole - len) { return Err(None); }
                        r.chk(ps + HEAD + 32.0, psz).map_err(|_| None)?;
                        parts.push((ps + HEAD + 32.0, psz));
                        len += psz;
                        k += 1.0;
                    }
                    if len != whole || total + whole > max * 4.0 { return Ok(None); }
                    let begin = res.len();
                    for (q, n) in parts { res.extend_from_slice(&r.u[q as usize..(q + n) as usize]); }
                    if !is_sab(&res[begin..]) { res.truncate(begin); return Ok(None); }
                    kind = 1; a = begin as f64; b = whole;
                } else {
                    if size > max { return Ok(None); }
                    r.chk(p + 4.0, size).map_err(|_| None)?;
                    if !is_sab(&r.u[(p + 4.0) as usize..(p + 4.0 + size) as usize]) { return Ok(None); }
                    kind = 0; a = p + 4.0; b = size;
                }
                Ok(Some((kind, a, b)))
            })();
            match rec {
                Err(Some(())) => return Ok(()),
                Ok(Some((kind, a, b))) => {
                    total += b;
                    if total > max * 4.0 { return Ok(()); }
                    by_pos.insert(p.to_bits(), Some(recs));
                    o.extend_from_slice(&[hw[0], hw[1], kind as f64, a, b]);
                    recs += 1;
                }
                _ => {}
            }
        }
    }
    Ok(())
}
