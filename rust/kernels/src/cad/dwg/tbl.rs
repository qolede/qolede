//! 【追加 0.10892】DWG の表のオブジェクト (画層・線種・文字スタイルなど) の読み。1 回の呼び出しで、表の共通の見出し・種類ごとのデータ・
//! ハンドルの区画の位置決め (BaseDwgParser.handleSectionReader と同じ) とハンドルの並びを読み、JS は名前の解決と物作りだけをする。
//! 並びは 0.10891 までの dwg-base.ts と同じ (凍結した TypeScript と tests/unit/dwg-ent-body.test.ts で比べる)
use crate::cad::dwg::bits::{bit_at, Bits, HRef, R, E_ACIS_BIG, E_END};
use crate::cad::dwg::obj::{data, put_h, rec, tbl_head};
use crate::set_result;

/// 名前 (readNameString): 文字の流れがあれば TU、無ければ本体の流れの T。REC at = 1 (T) か 2 (TU)、at+1 = 位置、at+2 = 長さ
fn name(r: &mut Bits, sr: Option<&mut Bits>, out: &mut Vec<u8>, at: usize) -> R<()> {
    let (k, (o, n)) = match sr { Some(s) => (2.0, s.tu_raw(out)?), None => (1.0, r.text_raw(out)?) };
    let x = rec();
    x[at] = k; x[at + 1] = o as f64; x[at + 2] = n as f64;
    Ok(())
}

/// ハンドルの区画 (handleSectionReader): R2010 からは別の流れ。R13〜R2007 は start + ds から。ただし ds がオブジェクトの終わりまで届いて
/// ハンドルの入る余地が無いとき (R2004 まで、または文字の流れの無い R2007) は今の位置から (R2007 は 1 ビット読み飛ばす)
fn handle_section(r: &mut Bits, v: i32, start: f64, ds: f64, has_sr: bool) -> R<()> {
    if ds > 0.0 && start + ds + 8.0 > r.end as f64 && (v <= 18 || (v == 21 && !has_sr)) {
        if v == 21 { r.bit()?; }
        return Ok(());
    }
    r.pos = (start + ds) as i64;
    Ok(())
}

#[unsafe(no_mangle)]
pub extern "C" fn dwg_tbl(kind: i32, pos: f64, end: f64, ver: i32, flags: i32, spos: f64, send: f64, hpos: f64, hend: f64, start: f64, ds_in: f64) -> i32 {   // DWG の表の種類 (kind) のオブジェクト 1 つを pos〜end から読み、結果を数の並びと文字に出す。呼ぶ側 (TS) の入口
    let d = data();
    let mut r = Bits::new(d, pos as i64, end as i64);
    let mut sr = if spos.is_nan() { None } else { Some(Bits::new(d, spos as i64, send as i64)) };
    let mut hr = if hpos.is_nan() { None } else { Some(Bits::new(d, hpos as i64, hend as i64)) };
    let mut out: Vec<u8> = Vec::new();
    let st = match kind {
        51 => layer(&mut r, sr.as_mut(), hr.as_mut(), ver, flags, start, ds_in, &mut out),
        57 => ltype(&mut r, sr.as_mut(), ver, flags, &mut out),   // 【追加 0.10893】
        53 => style(&mut r, sr.as_mut(), ver, flags, &mut out),   // 【追加 0.10894】
        49 => block_name(&mut r, sr.as_mut(), ver, flags, &mut out),   // 【追加 0.10896】
        0 => block_name(&mut r, sr.as_mut(), ver, flags, &mut out),    // 【追加 0.10897】見出しと名前だけ (画層の名前など)
        2001 => db_color(&mut r, ver, flags),                         // 【追加 0.10897】色見本 (DBCOLOR)
        2003 => owner(&mut r, hr.as_mut(), ver, flags, start, ds_in, sr.is_some()),   // 【追加 0.10899】持ち主
        2004 => wipeout_vars(&mut r, ver, flags),                     // 【追加 0.10899】WIPEOUTVARIABLES
        2012 => raster_vars(&mut r, ver, flags),                     // 【追加 0.13901】RASTERVARIABLES
        2013 => dictionary(&mut r, sr.as_mut(), hr.as_mut(), ver, flags, start, ds_in, &mut out),   // 辞書 (名前とハンドル)
        2014 => dictionary_var(&mut r, sr.as_mut(), ver, flags, &mut out),   // DICTIONARYVAR の値
        2015 => scale(&mut r, sr.as_mut(), ver, flags, &mut out),            // 尺度 (SCALE)
        2005 => sortents(&mut r, hr.as_mut(), ver, flags, start, ds_in, sr.is_some()),   // 【追加 0.10900】描く順の表
        2006 => xclip(&mut r, hr.as_mut(), ver, flags, start, ds_in, sr.is_some()),   // 【追加 0.10901】ブロックの切り抜き
        65 => vport(&mut r, sr.as_mut(), ver, flags, &mut out),       // 【追加 0.10902】ビューポートの表 (保存時の画面)
        2007 => geodata(&mut r, sr.as_mut(), ver, flags, &mut out),    // 【追加 0.10903】地理位置 (GEODATA)
        2008 => control(&mut r, hr.as_mut(), ver, flags, start, ds_in, sr.is_some()),   // 【追加 0.10904】表の管理 (LAYER_CONTROL・BLOCK_CONTROL など)
        82 => layout(&mut r, sr.as_mut(), hr.as_mut(), ver, flags, start, ds_in, &mut out),   // 【追加 0.10905】レイアウト (LAYOUT)
        2009 | 2010 => block_header(&mut r, sr.as_mut(), hr.as_mut(), ver, flags, start, ds_in, kind == 2010, &mut out),   // 【追加 0.10906】ブロックの見出し
        2011 => block_header_r2000(&mut r, hr.as_mut(), ver, flags, start, ds_in, sr.is_some(), &mut out),   // 【追加 0.10921】R2000 までのブロックの見出し
        2002 => image_def(&mut r, sr.as_mut(), ver, flags, &mut out),  // 【追加 0.10898】画像の定義 (IMAGEDEF) のファイル名
        73 => mline_style(&mut r, sr.as_mut(), hr.as_mut(), ver, flags, start, ds_in, &mut out),   // 【追加 0.10896】
        69 => dimstyle(&mut r, sr.as_mut(), hr.as_mut(), ver, flags, start, ds_in, &mut out),   // 【追加 0.10895】
        _ => Err(-1),
    };
    crate::set_result(out);
    rec()[1] = r.pos as f64;
    match st { Ok(()) => 0, Err(e) => e }
}

/// ハンドルを n 個まで読む (REC at + 5i に put_h)。REC cnt = 読めた数、cnt+1 = 止まったときの状態 (0 = 止まらず)
fn handles(h: &mut Bits, n: usize, at: usize, cnt: usize) {
    let mut k = 0;
    let mut st = 0;
    while k < n {
        match h.handle() { Ok(x) => { put_h(at + 5 * k, Some(x)); k += 1; } Err(e) => { st = e; break; } }
    }
    let o = rec();
    o[cnt] = k as f64; o[cnt + 1] = st as f64;
}

/// 画層 (LAYER、型 51。0.10891 までの parseLayerObject)。REC 5〜7 = 名前、8 = 凍結、9 = 表示 (R14 まで。R2000 からは旗から JS が)、
/// 10 = 印 (R2000 からの BS の旗。R14 までは NaN)、11 = 色 (R2004 からは CMC の値 BL、それより前は BS)、
/// 12 = 読めた線種の候補のハンドルの数、13 = ハンドルの所で止まったときの状態、14〜38 = 候補のハンドル 5 つ。
/// ハンドルの区画では 親・反応・外部辞書を読み飛ばし、候補を 5 つまで読む (止まっても見出し・データは返す)
#[allow(clippy::too_many_arguments)]
fn layer(r: &mut Bits, mut sr: Option<&mut Bits>, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    { let o = rec(); o[3] = reac as f64; o[4] = xdm as i32 as f64; o[12] = 0.0; o[13] = 0.0; }
    name(r, sr.as_deref_mut(), out, 5)?;
    r.bit()?;
    if flags & 1 == 0 { r.bs()?; }
    r.bit()?;
    if v <= 14 {
        let frozen = r.bit()?; let off = r.bit()?; r.bit()?; r.bit()?;
        let o = rec(); o[8] = frozen as i32 as f64; o[9] = (!off) as i32 as f64; o[10] = f64::NAN;
    } else {
        let f = r.bs()?;
        let o = rec(); o[8] = f64::NAN; o[9] = f64::NAN; o[10] = f as f64;
    }
    let col = if v >= 18 { r.bs()?; r.bl()? } else { r.bs()? };
    rec()[11] = col as f64;
    // ハンドルの区画 (止まっても上の値は使う: 0.10891 までの内側の try)
    let has_sr = sr.is_some();
    let res = match hr {
        Some(h) => layer_handles(h, reac, xdm),
        None => handle_section(r, v, start, ds, has_sr).and_then(|_| layer_handles(r, reac, xdm)),
    };
    if let Err(e) = res { rec()[13] = e as f64; }
    Ok(())
}

fn layer_handles(h: &mut Bits, reac: i32, xdm: bool) -> R<()> {   // レイヤの末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    handles(h, 5, 14, 12);
    Ok(())
}

/// 【追加 0.10893】線種 (LTYPE、型 57。0.10892 までの parseLineTypes・resolveLineTypeName)。名前まで読めなければ止まる (状態を返す)。
/// REC 5〜7 = 名前。続き (64 ビットの印・外部参照の番号 (R2004 まで)・外部参照の印・説明・全長・揃え・破線の数と破線ごとの
/// 長さ・形の番号・ずらし X・Y・尺度・回転・形の旗) は止まっても名前を返し、REC 8 = 続きで止まった状態 (0 = 読めた)、9 = 破線の数。
/// 破線の長さは OUT_F64。字のある要素があれば、後ろに [字の数, (7 つ) × 字の数, 文字の領域の大きさ, 文字の領域のバイト…]
fn ltype(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    { let o = rec(); o[3] = reac as f64; o[4] = xdm as i32 as f64; o[8] = 0.0; o[9] = 0.0; }
    name(r, sr.as_deref_mut(), out, 5)?;
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let mut dashes = 0;
    let res = (|| -> R<()> {
        r.bit()?;
        if v <= 18 { r.bs()?; }
        r.bit()?;
        let mut skip: Vec<u8> = Vec::new();
        match sr { Some(s) => { s.tu_raw(&mut skip)?; } None => { r.text_raw(&mut skip)?; } }
        r.bd()?;
        r.ub()?;
        let n = r.ub()?;
        let mut texts: Vec<[f64; 7]> = Vec::new();   // 線の中の字: 要素の番号、形の旗、尺度、回転 (弧度)、ずらし X・Y、文字の領域の中の位置
        for k in 0..n {
            f.push(r.bd()?);
            let code = r.bs()?; let x = r.rd()?; let y = r.rd()?; let sc = r.bd()?; let rot = r.bd()?; let fl = r.bs()?;
            if fl & 6 != 0 { texts.push([f64::from(k), f64::from(fl), sc, rot, x, y, f64::from(code)]); }
        }
        dashes = f.len();
        if !texts.is_empty() {
            // 文字の領域 (R2004 までは 256 バイト、R2007 からは 512 バイト)
            let size = if !texts.iter().any(|t| (t[1] as i32) & 2 != 0) { 0 } else if v <= 18 { 256 } else { 512 };
            let mut area = Vec::with_capacity(size);
            for _ in 0..size { area.push(f64::from(r.ub()?)); }
            f.push(texts.len() as f64);
            for t in &texts { f.extend_from_slice(t); }
            f.push(size as f64);
            f.extend_from_slice(&area);
        }
        Ok(())
    })();
    let o = rec();
    o[9] = if dashes > 0 { dashes } else { f.len() } as f64;
    // 字の所で止まっても、破線は使う
    if let Err(e) = res && dashes == 0 { o[8] = e as f64; }
    Ok(())
}

/// 【追加 0.10894】文字スタイル (STYLE、型 53。0.10893 までの resolveTextStyle)。REC 5〜7 = 名前、8 = 縦書き。ここまでで止まれば状態を返す。
/// 続き (高さ・幅係数・斜体の角度・向き・前の高さ・書体のファイル名) は止まっても上を返し、REC 9 = 続きで止まった状態、
/// 10 = 幅係数と斜体の角度まで読めたか (0 / 1)、11 = 幅係数、12 = 斜体の角度 (弧度)、13〜15 = 書体のファイル名
fn style(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    { let o = rec(); o[3] = reac as f64; o[4] = xdm as i32 as f64; o[9] = 0.0; o[10] = 0.0; o[13] = 0.0; o[14] = 0.0; o[15] = 0.0; }
    name(r, sr.as_deref_mut(), out, 5)?;
    if v <= 18 { r.bit()?; r.bs()?; r.bit()?; } else { r.bs()?; }
    r.bit()?;   // 形 (シェイプ) の印
    let vertical = r.bit()?;
    rec()[8] = vertical as i32 as f64;
    let res = (|| -> R<()> {
        r.bd()?;
        let wf = r.bd()?; let obl = r.bd()?;
        { let o = rec(); o[10] = 1.0; o[11] = wf; o[12] = obl; }
        r.ub()?; r.bd()?;
        name(r, sr.as_deref_mut(), out, 13)
    })();
    if let Err(e) = res { rec()[9] = e as f64; }
    Ok(())
}

/// 文字 (T): 文字の流れがあれば TU、無ければ本体の流れの T。読み飛ばすだけ
fn skip_t(r: &mut Bits, sr: Option<&mut Bits>) -> R<()> {
    let mut skip: Vec<u8> = Vec::new();
    match sr { Some(s) => { s.tu_raw(&mut skip)?; } None => { r.text_raw(&mut skip)?; } }
    Ok(())
}

/// 【追加 0.10895】寸法スタイル (DIMSTYLE、型 69。0.10894 までの _dimStyleSizes と dwg-annot.ts の readDwgDimStyleSizes)。
/// 並びは仕様書 20.4.68。REC 5〜7 = 名前、8 = DIMSCALE、9 = DIMTXT、10 = DIMGAP、11 = DIMASZ (データの所で止まれば状態を返す)。
/// R2000 からは、値が使えるとき (DIMTXT > 0 など、JS と同じ条件) だけハンドルの区画で 親・反応・外部辞書・外部参照・DIMTXSTY を読み飛ばし、
/// DIMLDRBLK を読む。REC 12 = 読めたか (0 / 1)、13 = 止まったときの状態、14〜18 = DIMLDRBLK のハンドル
#[allow(clippy::too_many_arguments)]
fn dimstyle(r: &mut Bits, mut sr: Option<&mut Bits>, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    { let o = rec(); o[3] = reac as f64; o[4] = xdm as i32 as f64; o[12] = 0.0; o[13] = 0.0; o[19] = 0.0; }
    name(r, sr.as_deref_mut(), out, 5)?;
    r.bit()?;
    if flags & 1 == 0 { r.bs()?; }
    r.bit()?;
    let (scale, txt, gap, asz);
    if v <= 14 {
        for _ in 0..11 { r.bit()?; }
        r.ub()?; r.ub()?;
        r.bit()?; r.bit()?;
        for _ in 0..3 { r.ub()?; }
        r.bit()?;
        for _ in 0..4 { r.ub()?; }
        for _ in 0..6 { r.bs()?; }
        scale = r.bd()?;
        asz = r.bd()?;
        for _ in 0..7 { r.bd()?; }
        txt = r.bd()?;
        for _ in 0..6 { r.bd()?; }
        gap = r.bd()?;
    } else {
        skip_t(r, sr.as_deref_mut())?; skip_t(r, sr.as_deref_mut())?;   // DIMPOST・DIMAPOST
        scale = r.bd()?;
        asz = r.bd()?;
        for _ in 0..7 { r.bd()?; }
        if v >= 21 {
            r.bd()?; r.bd()?; r.bs()?;   // DIMFXL・DIMJOGANG・DIMTFILL
            r.bs()?; r.bl()?;            // DIMTFILLCLR (CMC: 番号・値・種類、1 色の名前・2 色見本の名前)
            let fl = r.ub()?;
            if fl & 1 != 0 { skip_t(r, sr.as_deref_mut())?; }
            if fl & 2 != 0 { skip_t(r, sr.as_deref_mut())?; }
        }
        for _ in 0..6 { r.bit()?; }
        r.bs()?; r.bs()?; r.bs()?;
        if v >= 21 { r.bs()?; }
        txt = r.bd()?;
        for _ in 0..6 { r.bd()?; }
        gap = r.bd()?;
    }
    { let o = rec(); o[8] = scale; o[9] = txt; o[10] = gap; o[11] = asz; }
    // 【追加 0.13901】R2000 からは DIMGAP の後の DIMALTRND・DIMALT・DIMALTD・DIMTOFL・DIMSAH・DIMTIX・DIMSOXD の次が DIMCLRD (引出線の色)。REC 19 = 色番号
    if v >= 15 {
        let at = r.pos;   // ハンドルの区画が別に無いときは今の位置から読むので、読んだ後に戻す
        let clrd = (|| -> R<f64> { r.bd()?; r.bit()?; r.bs()?; for _ in 0..4 { r.bit()?; } Ok(cmc(r, sr.as_deref_mut(), v)?.0) })();
        if let Ok(c) = clrd { rec()[19] = c; }
        r.pos = at;
    }
    if v >= 15 && txt.is_finite() && txt > 0.0 && scale.is_finite() && gap.is_finite() {
        let has_sr = sr.is_some();
        let res = match hr {
            Some(h) => dim_handles(h, reac, xdm),
            None => handle_section(r, v, start, ds, has_sr).and_then(|_| dim_handles(r, reac, xdm)),
        };
        if let Err(e) = res { rec()[13] = e as f64; }
    }
    Ok(())
}

fn dim_handles(h: &mut Bits, reac: i32, xdm: bool) -> R<()> {   // 寸法スタイルの末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    h.handle()?; h.handle()?;
    let x = h.handle()?;
    put_h(14, Some(x));
    rec()[12] = 1.0;
    Ok(())
}

/// 【追加 0.10896】ブロックの見出し (BLOCK_HEADER、型 49) の名前だけ (0.10895 までの readBlockHeaderName)。REC 5〜7 = 名前。
/// 【追加 0.10897】kind 0 でほかの表の名前だけにも使う (0.10896 までの resolveLayerName)
fn block_name(r: &mut Bits, sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    { let o = rec(); o[3] = reac as f64; o[4] = xdm as i32 as f64; }
    name(r, sr, out, 5)
}

/// CMC (0.10895 までの dwg-annot.ts の readDwgCmc と同じ並び)。(番号, RGB (無ければ NaN), 値 (R2000 までは NaN))。名前は読み飛ばす
fn cmc(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32) -> R<(f64, f64, f64)> {
    let idx = r.bs()?;
    if v < 18 { return Ok((idx as f64, f64::NAN, f64::NAN)); }
    let val = r.bl()?;
    let fl = r.ub()?;
    if fl & 1 != 0 { skip_t(r, sr.as_deref_mut())?; }
    if fl & 2 != 0 { skip_t(r, sr)?; }
    let u = val as u32;
    let kind = (u >> 24) & 0xFF;
    Ok((if kind == 0xC3 { (u & 0xFF) as f64 } else { idx as f64 }, if kind == 0xC2 { (u & 0xFFFFFF) as f64 } else { f64::NAN }, u as f64))
}

/// ハンドルを OUT_F64 に 5 つの数で積む (put_h と同じ形)
fn push_h(f: &mut Vec<f64>, h: HRef) {
    if h.offset < (1u128 << 53) { f.extend_from_slice(&[h.code as f64, h.offset as f64, 0.0, 0.0, 0.0]); } else {
        let m = (1u128 << 40) - 1;
        f.extend_from_slice(&[h.code as f64, -1.0, (h.offset >> 80) as f64, ((h.offset >> 40) & m) as f64, (h.offset & m) as f64]);
    }
}

/// 【追加 0.10896】多重線スタイル (MLINESTYLE、型 73。0.10895 までの _mlineStyle)。並びは 名前 T・説明 T・印 BS・塗りの色 CMC・
/// 始め・終わりの角度 BD・線の数 RC、線ごとに 離れ BD・色 CMC・線種の番号 BS (R2018 より前)。R2018 からは線ごとの線種がハンドルの区画
/// (親・反応・外部辞書の後)。どこで止まっても状態を返す (JS は何も作らない)。
/// REC 5〜7 = 名前、8 = 印、9〜11 = 塗りの色 (番号・RGB・値)、12 = 線の数。OUT_F64 = 線ごとに 離れ・番号・RGB・値・線種の番号 (R2018 からは NaN)、
/// R2018 からはその後に線ごとの線種のハンドル (5 つの数)
#[allow(clippy::too_many_arguments)]
fn mline_style(r: &mut Bits, mut sr: Option<&mut Bits>, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    { let o = rec(); o[3] = reac as f64; o[4] = xdm as i32 as f64; o[12] = 0.0; }
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    name(r, sr.as_deref_mut(), out, 5)?;
    skip_t(r, sr.as_deref_mut())?;   // 説明
    let fl = r.bs()?;
    let fill = cmc(r, sr.as_deref_mut(), v)?;
    // 【変更 0.11113】始め・終わりの印の並びは DWG と DXF で逆なので、ビット 1⇔2・32⇔64・512⇔1024 を入れ替えて DXF の並びで返す (0.11112 までは mline.ts の mlineFlagsFromDwg)
    let sw = |a: i32, b: i32| (if fl & a != 0 { b } else { 0 }) | (if fl & b != 0 { a } else { 0 });
    let fl = sw(1, 2) | sw(32, 64) | sw(512, 1024) | (fl & (16 | 256));
    { let o = rec(); o[8] = fl as f64; o[9] = fill.0; o[10] = fill.1; o[11] = fill.2; }
    r.bd()?; r.bd()?;
    let nl = r.ub()?;
    for _ in 0..nl {
        let off = r.bd()?;
        let c = cmc(r, sr.as_deref_mut(), v)?;
        let lt = if v < 32 { r.bs()? as f64 } else { f64::NAN };
        f.extend_from_slice(&[off, c.0, c.1, c.2, lt]);
    }
    rec()[12] = nl as f64;
    if v >= 32 {
        let has_sr = sr.is_some();
        match hr {
            Some(h) => mline_handles(h, reac, xdm, nl, f)?,
            None => { handle_section(r, v, start, ds, has_sr)?; mline_handles(r, reac, xdm, nl, f)?; }
        }
    }
    Ok(())
}

fn mline_handles(h: &mut Bits, reac: i32, xdm: bool, nl: i32, f: &mut Vec<f64>) -> R<()> {   // 多重線スタイルの末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    for _ in 0..nl { let x = h.handle()?; push_h(f, x); }
    Ok(())
}

/// 【追加 0.10897】色見本 (DBCOLOR、LibreDWG の dwg.spec の DBCOLOR = CMC 1 つ。0.10896 までの _dbColorRgb)。見出しの後の 番号 BS・値 BL。
/// REC 8 = 値 (u32)
fn db_color(r: &mut Bits, v: i32, flags: i32) -> R<()> {
    tbl_head(r, v, flags)?;
    r.bs()?;
    let x = r.bl()?;
    rec()[8] = (x as u32) as f64;
    Ok(())
}

/// 【追加 0.10898】画像の定義 (IMAGEDEF) のファイル名 (0.10897 までの _imageDefName)。見出しの後の クラスの版 BL・画像の大きさ 2RD・ファイル名。
/// REC 5〜7 = ファイル名
fn image_def(r: &mut Bits, sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    tbl_head(r, v, flags)?;
    r.bl()?;
    r.rd()?; r.rd()?;
    name(r, sr, out, 5)
}

/// 【追加 0.10899】オブジェクトの持ち主 (0.10898 までの _ownerOf): 見出しのすぐ後でハンドルの区画を決め、先頭のハンドルを読む。REC 14〜18 = ハンドル
fn owner(r: &mut Bits, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, has_sr: bool) -> R<()> {
    tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    let x = match hr {
        Some(h) => h.handle()?,
        None => { handle_section(r, v, start, ds, has_sr)?; r.handle()? }
    };
    put_h(14, Some(x));
    Ok(())
}

/// 【追加 0.10899】WIPEOUT の枠の表示 (WIPEOUTVARIABLES、仕様書 20.4.81。0.10898 までの applyWipeoutFrame)。見出しの後の BS。REC 8 = その値
fn wipeout_vars(r: &mut Bits, v: i32, flags: i32) -> R<()> {
    tbl_head(r, v, flags)?;
    rec()[8] = r.bs()? as f64;
    Ok(())
}

/// 【追加 0.13901】画像の枠の表示 (RASTERVARIABLES、ODA 20.4.91)。見出しの後の 版 BL・表示 BS。REC 8 = 表示
fn raster_vars(r: &mut Bits, v: i32, flags: i32) -> R<()> {
    tbl_head(r, v, flags)?;
    r.bl()?;
    rec()[8] = r.bs()? as f64;
    Ok(())
}

/// 辞書 (DICTIONARY、ODA 20.4.44)。見出しの後の 数 BL・(R14 は RC、R2000 からは BS と RC)・名前 × 数、ハンドルの区画の 持ち主・反応・
/// 外部辞書・中身のハンドル × 数。REC 8 = 数。OUT_F64 = 名前 (種類・位置・長さ) × 数、ハンドル (put_h と同じ 5 つの数) × 数
#[allow(clippy::too_many_arguments)]
fn dictionary(r: &mut Bits, mut sr: Option<&mut Bits>, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, out: &mut Vec<u8>) -> R<()> {
    let has_sr = sr.is_some();
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let n = r.bl()?;
    rec()[8] = 0.0;
    if !(n > 0 && n <= 4096) { return Ok(()); }
    if v >= 15 { r.bs()?; r.ub()?; } else if v == 14 { r.ub()?; }
    for _ in 0..n {
        let (k, (o, len)) = match sr.as_deref_mut() { Some(s) => (2.0, s.tu_raw(out)?), None => (1.0, r.text_raw(out)?) };
        f.extend_from_slice(&[k, o as f64, len as f64]);
    }
    match hr {
        Some(h) => dict_handles(h, reac, xdm, n, f)?,
        None => { handle_section(r, v, start, ds, has_sr)?; dict_handles(r, reac, xdm, n, f)? }
    }
    rec()[8] = n as f64;
    Ok(())
}
fn dict_handles(h: &mut Bits, reac: i32, xdm: bool, n: i32, f: &mut Vec<f64>) -> R<()> {   // 辞書の末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    for _ in 0..n { let x = h.handle()?; push_h(f, x); }
    Ok(())
}

/// DICTIONARYVAR (ODA 20.4.92)。見出しの後の RC と値の文字。REC 5〜7 = 値
fn dictionary_var(r: &mut Bits, sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    tbl_head(r, v, flags)?;
    r.ub()?;
    name(r, sr, out, 5)
}

/// 尺度 (SCALE、ODA 20.4.93)。見出しの後の BS・名前・用紙の単位 BD・図面の単位 BD。REC 5〜7 = 名前、8 = 用紙、9 = 図面
fn scale(r: &mut Bits, sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    tbl_head(r, v, flags)?;
    r.bs()?;
    name(r, sr, out, 5)?;
    rec()[8] = r.bd()?;
    rec()[9] = r.bd()?;
    Ok(())
}

/// 【追加 0.10900】描く順の表 (SORTENTSTABLE。0.10899 までの applySortents)。見出しの後の 数 BL・並べ替えのハンドル (本体)、ハンドルの区画の
/// 持ち主 (辞書)・反応・外部辞書・ブロックの見出し・図形のハンドル。REC 8 = 数、9 = 数が範囲の外で読まなかった (1)。
/// OUT_F64 = 並べ替えのハンドル 数 × 5・ブロックの見出し 5・図形のハンドル 数 × 5 (どれも put_h と同じ 5 つの数)
fn sortents(r: &mut Bits, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, has_sr: bool) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let n = r.bl()?;
    { let o = rec(); o[8] = n as f64; o[9] = 0.0; }
    if !(n > 0 && n <= crate::cad::dwg::ent::ITEM_COUNT) { rec()[9] = 1.0; return Ok(()); }
    for _ in 0..n { let x = r.handle()?; push_h(f, x); }
    match hr {
        Some(h) => sort_handles(h, reac, xdm, n, f),
        None => { handle_section(r, v, start, ds, has_sr)?; sort_handles(r, reac, xdm, n, f) }
    }
}

fn sort_handles(h: &mut Bits, reac: i32, xdm: bool, n: i32, f: &mut Vec<f64>) -> R<()> {   // 並べ替えの表の末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    for _ in 0..=n { let x = h.handle()?; push_h(f, x); }
    Ok(())
}

/// 【追加 0.10901】ブロックの切り抜き (SPATIAL_FILTER。0.10900 までの applyXclips の読み、acad-ts の _readSpatialFilter と同じ並び)。
/// 見出しの後の 点の数 BS・点 2RD・向き 3BD・原点 3BD・枠を出すか BS・前の面 (BS が 0 でなければ BD)・後ろの面 (同じ)・逆の行列 12 BD、
/// ハンドルの区画の先頭 (辞書)。REC 8 = 点の数、9 = 数が範囲の外で読まなかった (1)、14〜18 = ハンドル。OUT_F64 = 点 X・Y と行列 12
fn xclip(r: &mut Bits, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, has_sr: bool) -> R<()> {
    tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let n = r.bs()?;
    { let o = rec(); o[8] = n as f64; o[9] = 0.0; o[10] = 0.0; }
    if !(n >= 2) || n > crate::cad::dwg::ent::POLY_POINTS { rec()[9] = 1.0; return Ok(()); }
    for _ in 0..n { let p = r.rd2()?; f.push(p[0]); f.push(p[1]); }
    r.bd3()?; r.bd3()?;
    r.bs()?;
    if r.bs()? != 0 { r.bd()?; }
    if r.bs()? != 0 { r.bd()?; }
    for _ in 0..12 { let x = r.bd()?; f.push(x); }
    let x = match hr {
        Some(h) => h.handle()?,
        None => { handle_section(r, v, start, ds, has_sr)?; r.handle()? }
    };
    put_h(14, Some(x));
    // 【追加 0.11004】ブロックの座標の境界 (0.11003 までは xclip.ts の xclipPolygon)。OUT_F64 の 2n + 12 から、REC 10 = 点の数 (0 = 作れない)
    let nn = n as usize;
    if let Some(p) = crate::cad::common::geom::xclip_polygon(&f[..2 * nn], &f[2 * nn..2 * nn + 12]) { rec()[10] = (p.len() / 2) as f64; f.extend_from_slice(&p); }
    Ok(())
}

/// 【追加 0.10902】ビューポートの表 (VPORT、型 65。0.10901 までの activeView)。名前まで読めなければ状態を返す。続き (64 のビット・外部参照の番号・
/// 依存のビット・高さ BD・幅 BD・中心 2RD・目標点 3BD・視点の向き 3BD) は止まっても名前を返し、REC 8 = 続きで止まった状態、
/// 9 = 高さ、10 = 幅、11・12 = 中心、13〜15 = 視点の向き
fn vport(r: &mut Bits, sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    tbl_head(r, v, flags)?;
    rec()[8] = 0.0;
    name(r, sr, out, 5)?;
    let res = (|| -> R<()> {
        r.bit()?;
        if flags & 1 == 0 { r.bs()?; }
        r.bit()?;
        let h = r.bd()?; let w = r.bd()?; let cx = r.rd()?; let cy = r.rd()?;
        r.bd3()?;
        let d = r.bd3()?;
        let o = rec();
        o[9] = h; o[10] = w; o[11] = cx; o[12] = cy; o[13] = d[0]; o[14] = d[1]; o[15] = d[2];
        Ok(())
    })();
    if let Err(e) = res { rec()[8] = e as f64; }
    Ok(())
}

/// 【追加 0.10903】地理位置 (GEODATA。0.10902 までの geodata.ts の GeoDataReader.fromDwg と同じ並び)。見出しの後の 版 BL・種類 BS、
/// 版 1: 参照点 3BD・水平の単位 BL・設計点 3BD・3BD・上の向き 3BD・北の角度 BD・3BD・座標系 T・参照系 T・水平の尺度 BD。
/// 版 2・3: 設計点 3BD・参照点 3BD・水平の尺度 BD・水平の単位 BL・縦の尺度 BD・縦の単位 BL・上の向き 3BD・北の向き 2RD・BL・BD・B・BD・BD・
/// 座標系 T・参照系 T。REC 8 = 版、9 = 種類、10・11 = 参照点、12 = 水平の単位、13・14 = 設計点、15 = 北の角度 (版 1)、16〜18 = 座標系、
/// 19〜21 = 参照系、22 = 水平の尺度、23・24 = 北の向き (版 2・3)。ほかの版は版と種類だけ
fn geodata(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32, flags: i32, out: &mut Vec<u8>) -> R<()> {
    tbl_head(r, v, flags)?;
    let gv = r.bl()?;
    let ty = r.bs()?;
    { let o = rec(); o[8] = gv as f64; o[9] = ty as f64; o[25] = 0.0; }
    if gv == 1 {
        let rf = r.bd3()?; let hu = r.bl()?; let d = r.bd3()?;
        r.bd3()?; r.bd3()?;
        let a = r.bd()?;
        r.bd3()?;
        { let o = rec(); o[10] = rf[0]; o[11] = rf[1]; o[12] = hu as f64; o[13] = d[0]; o[14] = d[1]; o[15] = a; }
        name(r, sr.as_deref_mut(), out, 16)?;
        name(r, sr.as_deref_mut(), out, 19)?;
        rec()[22] = r.bd()?;
    } else if gv == 2 || gv == 3 {
        let d = r.bd3()?; let rf = r.bd3()?; let hs = r.bd()?; let hu = r.bl()?;
        r.bd()?; r.bl()?;
        r.bd3()?;
        let n = r.rd2()?;
        r.bl()?; r.bd()?; r.bit()?; r.bd()?; r.bd()?;
        { let o = rec(); o[10] = rf[0]; o[11] = rf[1]; o[12] = hu as f64; o[13] = d[0]; o[14] = d[1]; o[22] = hs; o[23] = n[0]; o[24] = n[1]; }
        name(r, sr.as_deref_mut(), out, 16)?;
        name(r, sr, out, 19)?;
    }
    // 【追加 0.11004】値を整える (0.11003 までは dwg-base.ts の attachGeoData が北の向きを作り geodata.ts の GeoDataReader.norm に渡した)。
    // REC 25 = 使えるか、26・27 = 図面の点、28・29 = 座標系の位置、30 = 尺度、31 = 単位、32・33 = 北の向き
    if gv == 1 || gv == 2 || gv == 3 {
        let o = rec();
        let north = if gv == 1 { let a = std::f64::consts::PI / 2.0 - o[15]; [crate::cad::common::acis::cos(a), crate::cad::common::acis::sin(a)] } else { [o[23], o[24]] };
        let mut g = [o[13], o[14], o[10], o[11], o[22], o[12], north[0], north[1]];
        if crate::cad::common::geom::geo_norm(&mut g) { o[25] = 1.0; o[26..34].copy_from_slice(&g); }
    }
    Ok(())
}

/// 【追加 0.10904】表の管理のオブジェクト (LAYER_CONTROL・BLOCK_CONTROL など。0.10903 までの parseLayers と _openBlockControl)。
/// 見出しの後の 件数 BL、ハンドルの区画の 親・反応・外部辞書 (ここまでで止まれば状態を返す)、続く件数 + 2 個 (BLOCK_CONTROL はモデル空間と
/// 用紙空間) までのハンドル。REC 8 = 件数、9 = 読めたハンドルの数、10 = ハンドルの所で止まった状態 (0 = 止まらず)。OUT_F64 = ハンドル 5 つの数ずつ
fn control(r: &mut Bits, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, has_sr: bool) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let n = r.bl()?;
    { let o = rec(); o[8] = n as f64; o[9] = 0.0; o[10] = 0.0; }
    match hr {
        Some(h) => control_handles(h, reac, xdm, n, f),
        None => { handle_section(r, v, start, ds, has_sr)?; control_handles(r, reac, xdm, n, f) }
    }
}

fn control_handles(h: &mut Bits, reac: i32, xdm: bool, n: i32, f: &mut Vec<f64>) -> R<()> {   // 制御オブジェクトの末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    let want = n.max(0) as i64 + 2;
    let mut k: i64 = 0;
    while k < want {
        match h.handle() { Ok(x) => { push_h(f, x); k += 1; } Err(e) => { rec()[10] = e as f64; break; } }
    }
    rec()[9] = k as f64;
    Ok(())
}

/// 【追加 0.10905】レイアウト (LAYOUT、型 82。0.10904 までの parseLayoutInfos)。印刷の設定 (ページ設定名・プリンタ・旗・余白 4・用紙の幅と高さ・
/// 用紙の名前・原点・単位・回転・種類・窓・(R2004 より前は出力するビューの名前)・実寸・図面単位・スタイルシート・尺度の種類・尺度・用紙の原点・
/// (R2004 から) シェード 3) とレイアウトの名前・タブの順。文字は R2007 から文字の流れにあり、名前はその 5 つ目。ハンドルの区画では 親・反応・
/// 外部辞書の後のハンドルを 6 つまで読む (止まったら静かにやめる)。REC 5〜7 = 名前、8〜11 = 余白 (左・下・右・上)、12・13 = 用紙の幅・高さ、
/// 14 = 用紙の単位、15 = 回転、16 = タブの順、17 = 読めたハンドルの数。OUT_F64 = ハンドル 5 つの数ずつ
#[allow(clippy::too_many_arguments)]
fn layout(r: &mut Bits, sr: Option<&mut Bits>, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    rec()[17] = 0.0;
    let has_sr = sr.is_some();
    let mut skip: Vec<u8> = Vec::new();
    let mut t = |r: &mut Bits| -> R<()> { if !has_sr { r.text_raw(&mut skip)?; } Ok(()) };
    t(r)?; t(r)?;
    r.bs()?;
    let ml = r.bd()?; let mb = r.bd()?; let mr = r.bd()?; let mt = r.bd()?;
    let pw = r.bd()?; let ph = r.bd()?;
    t(r)?;
    r.bd()?; r.bd()?;
    let pu = r.bs()?; let pr = r.bs()?;
    r.bs()?;
    r.bd()?; r.bd()?; r.bd()?; r.bd()?;
    if v < 18 { t(r)?; }
    r.bd()?; r.bd()?;
    t(r)?;
    r.bs()?; r.bd()?; r.bd()?; r.bd()?;
    if v >= 18 { r.bs()?; r.bs()?; r.bs()?; }
    { let o = rec(); o[8] = ml; o[9] = mb; o[10] = mr; o[11] = mt; o[12] = pw; o[13] = ph; o[14] = pu as f64; o[15] = pr as f64; }
    match sr {
        Some(s) => {
            for _ in 0..4 { let mut k: Vec<u8> = Vec::new(); s.tu_raw(&mut k)?; }
            name(r, Some(s), out, 5)?;
        }
        None => name(r, None, out, 5)?,
    }
    rec()[16] = r.bl()? as f64;
    match hr {
        Some(h) => layout_handles(h, reac, xdm, f),
        None => { handle_section(r, v, start, ds, has_sr)?; layout_handles(r, reac, xdm, f) }
    }
}

fn layout_handles(h: &mut Bits, reac: i32, xdm: bool, f: &mut Vec<f64>) -> R<()> {   // レイアウトの末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    let mut k = 0;
    while k < 6 { match h.handle() { Ok(x) => { push_h(f, x); k += 1; } Err(_) => break } }
    rec()[17] = k as f64;
    Ok(())
}

/// 【追加 0.10906】R2004 からのブロックの見出し (BLOCK_HEADER、型 49。0.10905 までの _readBlockHeader)。kind 2010 はモデル空間 (名前を読まない
/// R2007 から・外部参照でも図形の数を読む)。名前まで読めなければ状態を返す。続き (64 の旗・外部参照の番号 (R2004 まで)・旗 6 つ・図形の数・
/// 基点・外部参照のパス (R2004 までは本体の T とプレビューの終わりまで、R2007 からは外部参照のときだけ文字の流れ)、ハンドルの区画 (start + ds)
/// の 親・反応・外部辞書・2 つ・図形のハンドル) は止まっても名前を返し、REC 16 = 続きで止まった状態。
/// REC 5〜7 = 名前、8 = 図形の数、9 = 外部参照か、10〜12 = 外部参照のパス (読めたら)、13〜15 = 基点。OUT_F64 = 図形のハンドル 5 つの数ずつ
#[allow(clippy::too_many_arguments)]
fn block_header(r: &mut Bits, mut sr: Option<&mut Bits>, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, model: bool, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    { let o = rec(); o[5] = 0.0; o[6] = 0.0; o[7] = 0.0; o[8] = 0.0; o[9] = 0.0; o[10] = 0.0; o[11] = 0.0; o[12] = 0.0; o[16] = 0.0; }
    let r2004 = v <= 18;
    if r2004 { name(r, None, out, 5)?; } else if !model && let Some(s) = sr.as_deref_mut() { name(r, Some(s), out, 5)?; }
    let res = (|| -> R<()> {
        r.bit()?;
        if r2004 { r.bs()?; }
        let mut fl = [false; 6];
        for x in fl.iter_mut() { *x = r.bit()?; }
        let xref = !model && (fl[3] || fl[4]);
        let ocnt = if xref { 0 } else { r.bl()? };
        let bp = r.bd3()?;
        { let o = rec(); o[8] = ocnt as f64; o[9] = xref as i32 as f64; o[13] = bp[0]; o[14] = bp[1]; o[15] = bp[2]; }
        if r2004 {
            name(r, None, out, 10)?;
            let mut c = 0;
            loop { let b = r.ub()?; c += 1; if !(c < 100 && b != 0) { break; } }
        } else if xref
            && let Some(s) = sr {
                let mark = out.len();
                if name(r, Some(s), out, 10).is_err() { out.truncate(mark); let o = rec(); o[10] = 0.0; o[11] = 0.0; o[12] = 0.0; }
            }
        match hr { Some(h) => bh_handles(h, reac, xdm, ocnt, f), None => { r.pos = (start + ds) as i64; bh_handles(r, reac, xdm, ocnt, f) } }
    })();
    if let Err(e) = res { rec()[16] = e as f64; }
    Ok(())
}

fn bh_handles(h: &mut Bits, reac: i32, xdm: bool, ocnt: i32, f: &mut Vec<f64>) -> R<()> {   // ブロック定義の末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    h.handle()?; h.handle()?;
    for _ in 0..ocnt.max(0) { let x = h.handle()?; push_h(f, x); }
    Ok(())
}

/// 【追加 0.10921】R2000 までのブロックの見出し (BLOCK_HEADER、型 49。0.10906 までの dwg-2000.ts の readBlockHeader)。見出しの後の 名前 T・64 の旗・
/// 外部参照の番号 BS・依存・無名・属性・外部参照・上書き・(R2000 から) 読み込み済みの旗・基点 3BD、ハンドルの区画 (handleSectionReader と同じ) の
/// 親・反応・外部辞書・NULL・BLOCK・(外部参照でなければ) 最初と最後の図形。どこで止まっても状態を返す。
/// REC 5〜7 = 名前、8 = 最初と最後を読んだか、13〜15 = 基点、18〜22 = 最初、23〜27 = 最後
#[allow(clippy::too_many_arguments)]
fn block_header_r2000(r: &mut Bits, hr: Option<&mut Bits>, v: i32, flags: i32, start: f64, ds_in: f64, has_sr: bool, out: &mut Vec<u8>) -> R<()> {
    let (reac, xdm) = tbl_head(r, v, flags)?;
    let ds = if rec()[2].is_nan() { ds_in } else { rec()[2] };
    name(r, None, out, 5)?;
    r.bit()?; r.bs()?; r.bit()?; r.bit()?; r.bit()?;
    let xref = r.bit()?; let over = r.bit()?;
    if v >= 15 { r.bit()?; }
    let bp = r.bd3()?;
    { let o = rec(); o[8] = 0.0; o[13] = bp[0]; o[14] = bp[1]; o[15] = bp[2]; }
    let both = !xref && !over;
    match hr {
        Some(h) => bh2000_handles(h, reac, xdm, both),
        None => { handle_section(r, v, start, ds, has_sr)?; bh2000_handles(r, reac, xdm, both) }
    }
}

fn bh2000_handles(h: &mut Bits, reac: i32, xdm: bool, both: bool) -> R<()> {   // R2000 のブロック定義の末尾のハンドル群を読む
    h.handle()?;
    for _ in 0..reac.max(0) { h.handle()?; }
    if !xdm { h.handle()?; }
    h.handle()?; h.handle()?;
    if both {
        let a = h.handle()?; let b = h.handle()?;
        put_h(18, Some(a)); put_h(23, Some(b));
        rec()[8] = 1.0;
    }
    Ok(())
}

/// 【追加 0.10951】図形のハンドルの区画の続き (共通のハンドルの後) から n 個のハンドルを読む (0.10921 までの _entityTail・_readAttribs・
/// _readVertices の hr.readHandle)。止まったらそこまで。room が 0 でなければ、n が 0 以上で残りのバイト数以下のときだけ読む
/// (_ownedHandles の、壊れた数で回り続けない確かめ。外れたら何も読まず REC 11 = 1)。
/// REC 1 = 読み終えた位置 (止まったときは止まった所)、9 = 読めた数、10 = 止まった状態、11 = 数が外れた。OUT_F64 = ハンドル 5 つの数ずつ
#[unsafe(no_mangle)]
pub extern "C" fn dwg_hseq(pos: f64, end: f64, n: f64, room: i32) -> i32 {
    let mut r = Bits::new(data(), pos as i64, end as i64);
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let o = rec();
    o[1] = pos; o[9] = 0.0; o[10] = 0.0; o[11] = 0.0;
    if room != 0 && !(n >= 0.0 && n <= (end - pos) / 8.0) { o[11] = 1.0; return 0; }
    let want = if n > 0.0 { n as i64 } else { 0 };
    let mut k: i64 = 0;
    while k < want {
        match r.handle() { Ok(h) => { push_h(f, h); k += 1; } Err(e) => { o[10] = e as f64; break; } }
    }
    o[1] = r.pos as f64; o[9] = k as f64;
    0
}

/// readByteRun: 今の位置から n バイト (ビットの位置がずれていても 8 ビットずつ)。残りが足りなければ、読める所まで進めて止まる
fn byte_run(r: &mut Bits, n: i64, out: &mut Vec<u8>) -> R<()> {
    let p = r.pos;
    if p < 0 { return Err(E_END); }
    let room = (r.end - p).div_euclid(8);
    if n > room { r.pos = p + room.max(0) * 8; return Err(E_END); }
    let (i, sh) = ((p >> 3) as usize, (p & 7) as u32);
    let d = r.d;
    out.reserve(n as usize);
    for k in 0..n as usize {
        let a = d[i + k] as u32;
        let b = if sh > 0 { d.get(i + k + 1).copied().unwrap_or(0) as u32 } else { 0 };
        out.push((((a << sh) | (b >> (8 - sh).min(31))) & 0xFF) as u8);
    }
    r.pos = p + n * 8;
    Ok(())
}

/// 【追加 0.10952】REGION・3DSOLID・BODY・サーフェスの図形の中の形 (ACIS) の読み (0.10951 までの _inlineAcis)。並びは 空の印 B・印 B・版 BS。
/// 版 1 は「長さ BL + 隠した SAT の文字」を長さ 0 まで繰り返し (合計が max を越えたら止まる)、隠しを戻した文字を返す。版 2 は SAB が
/// そのまま続き、データの終わり (start + ds、ds が 0 以下なら読み手の終わり) まで max バイトまでを返す。
/// REC 1 = 読み終えた位置、8 = 0 空・1 SAT の文字・2 SAB・3 知らない版。RESULT = 文字か SAB のバイト
#[unsafe(no_mangle)]
pub extern "C" fn dwg_acis(pos: f64, end: f64, start: f64, ds: f64, max: f64) -> i32 {
    let mut r = Bits::new(data(), pos as i64, end as i64);
    let mut out: Vec<u8> = Vec::new();
    let res = acis(&mut r, start, ds, max, &mut out);
    let o = rec();
    o[1] = r.pos as f64;
    set_result(out);
    match res { Ok(k) => { o[8] = k as f64; 0 } Err(e) => e }
}
fn acis(r: &mut Bits, start: f64, ds: f64, max: f64, out: &mut Vec<u8>) -> R<i32> {   // ACIS の 3D ソリッドの SAT の文字を読み出して out に足す。版 1 は長さつきの塊、それ以外は別の符号化
    rec()[8] = 0.0;
    if r.bit()? { return Ok(0); }
    r.bit()?;
    let ver = r.bs()?;
    if ver == 1 {
        let mut total: f64 = 0.0;
        loop {
            let len = r.bl()?;
            if len <= 0 { break; }
            total += len as f64;
            if total > max { return Err(E_ACIS_BIG); }
            let at = out.len();
            byte_run(r, len as i64, out)?;
            for c in &mut out[at..] { let x = *c; *c = if x > 0x20 && x < 0x7f { 0x9f - x } else if x == 9 { 32 } else { x }; }
        }
        return Ok(1);
    }
    if ver == 2 {
        let p = r.pos;
        if p < 0 { return Ok(2); }
        let lim = if ds > 0.0 { (start + ds).min(r.end as f64) } else { r.end as f64 };
        let n = (((lim - p as f64) / 8.0).floor()).min(max).max(0.0);
        byte_run(r, n as i64, out)?;
        return Ok(2);
    }
    Ok(3)
}

/// 【追加 0.10953】クラスの表の項目の列 (0.10952 までの _readClassItems の読み)。R2004 からは頭に 最大の番号 BS・RC・RC・B。項目は
/// 番号 BS・版 BS・アプリ名・C++ の名前・DXF の名前 (文字の流れがあれば TU、無ければ本体の T)・ゾンビの印 B・項目の番号 BS、
/// R2004 からは 数 BL・版 BL・保守版 BL・2 つの予備 BL。本体の位置が終わりの 16 ビット手前に来るまで読む。
/// REC 8 = 読めた項目の数。OUT_F64 = 項目ごとに 番号・DXF の名前の種類 (1 T・2 TU)・位置・長さ。RESULT = 名前のバイト。止まったら状態を返す
#[unsafe(no_mangle)]
pub extern "C" fn dwg_classes(start: f64, end: f64, spos: f64, send: f64, ver: i32) -> i32 {
    let d = data();
    let mut r = Bits::new(d, start as i64, end as i64);
    let mut sr = if spos.is_nan() { None } else { Some(Bits::new(d, spos as i64, send as i64)) };
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let mut out: Vec<u8> = Vec::new();
    let res = classes(&mut r, sr.as_mut(), ver, f, &mut out);
    rec()[8] = (f.len() / 4) as f64;
    set_result(out);
    match res { Ok(()) => 0, Err(e) => e }
}
fn classes(r: &mut Bits, mut sr: Option<&mut Bits>, v: i32, f: &mut Vec<f64>, out: &mut Vec<u8>) -> R<()> {   // DWG のクラスの一覧 (番号・名前など) を読み、版 18 以降の見出しも飛ばして f と out に出す
    if v >= 18 { r.bs()?; r.ub()?; r.ub()?; r.bit()?; }
    let mut skip: Vec<u8> = Vec::new();
    while r.pos < r.end - 16 {
        let num = r.bs()?;
        r.bs()?;
        skip.clear();
        let (k, (o, n)) = match sr.as_deref_mut() {
            Some(s) => { s.tu_raw(&mut skip)?; s.tu_raw(&mut skip)?; (2.0, s.tu_raw(out)?) }
            None => { r.text_raw(&mut skip)?; r.text_raw(&mut skip)?; (1.0, r.text_raw(out)?) }
        };
        r.bit()?;
        r.bs()?;
        if v >= 18 { for _ in 0..5 { r.bl()?; } }
        f.extend_from_slice(&[num as f64, k, o as f64, n as f64]);
    }
    Ok(())
}

/// 【追加 0.11331】文字列の流れの範囲 (0.11281 までの DwgHelpers.stringStreamRange)。終わり end の 1 つ手前のビットが 1 なら、その前の 16 ビット
/// (上位が立っていればさらに 16 ビット) が流れの大きさ。範囲が start より前に出るものは無し
fn str_range(d: &[u8], start: i64, end: i64) -> Option<(i64, i64)> {
    let fb = end - 1;
    if fb < start || bit_at(d, fb) != 1 { return None; }
    let rd = |p: i64| { let mut v: i64 = 0; for i in 0..16 { v = v * 2 + bit_at(d, p + i) as i64; } ((v >> 8) & 0xFF) | ((v & 0xFF) << 8) };
    let (mut size, mut info) = (rd(fb - 16), 17i64);
    if size & 0x8000 != 0 { size = (size & 0x7FFF) | (rd(fb - 32) << 15); info += 16; }
    let e = end - info;
    let st = e - size;
    if st >= start && st < e { Some((st, e)) } else { None }
}
/// クラスの項目の列を読んで確かめる (0.11281 までの BaseDwgParser._readClassItems)。番号が 500 から 1 つずつ増え、名前が英数字・_・$・空白だけの
/// 項目を前から採り、名前 (大文字) を ops に (0 = 名前の表に入れる・1 = クラスの表に入れる, 番号, 字数) と names に出す。
/// 返すのは (採れたか, 止まった状態)。to_map が偽なら クラスの表に入れる分は pend に貯め、採れたときに呼ぶ側が足す
fn class_items(d: &[u8], start: i64, end: i64, sr: Option<(i64, i64)>, ver: i32, label: &[u16], ops: &mut Vec<f64>, names: &mut Vec<u16>, pend: &mut Vec<f64>) -> (bool, i32) {
    let mut r = Bits::new(d, start, end);
    let mut s = sr.map(|(a, b)| Bits::new(d, a, b));
    let mut f: Vec<f64> = Vec::new();
    let mut out: Vec<u8> = Vec::new();
    let st = match classes(&mut r, s.as_mut(), ver, &mut f, &mut out) { Ok(()) => 0, Err(e) => e };
    let (mut expect, mut n) = (500.0f64, 0usize);
    for it in f.as_chunks::<4>().0 {
        let (num, k, o, len) = (it[0], it[1], it[2] as usize, it[3] as usize);
        let name: Vec<u16> = if len == 0 { Vec::new() } else {
            let b = &out[o..o + len];
            if k == 2.0 {
                crate::base::textdec::decode16(encoding_rs::UTF_16LE, b, false).unwrap_or_default().into_iter().filter(|&c| c != 0).collect()
            } else {
                let mut v = crate::base::textdec::td(b, label, false).or_else(|| crate::base::textdec::decode16(encoding_rs::WINDOWS_1252, b, false)).unwrap_or_default();
                while v.last() == Some(&0) { v.pop(); }
                v
            }
        };
        let ok = name.iter().all(|&c| c < 128 && ((c as u8).is_ascii_alphanumeric() || c == b'_' as u16 || c == b'$' as u16 || c == b' ' as u16));
        if num != expect || !ok { return (false, 0); }
        expect += 1.0; n += 1;
        let up: Vec<u16> = name.iter().map(|&c| if (b'a' as u16..=b'z' as u16).contains(&c) { c - 32 } else { c }).collect();
        let rec = [num, up.len() as f64];
        pend.extend_from_slice(&[1.0, rec[0], rec[1]]);
        ops.extend_from_slice(&[0.0, rec[0], rec[1]]);
        names.extend_from_slice(&up);
        names.extend_from_slice(&up);   // 名前の表とクラスの表の分 (pend の順に取り出す)
    }
    if st != 0 { return (false, st); }
    (sr.is_none() || n > 0, 0)
}

/// 【追加 0.11331】AcDb:Classes の全部 (0.11281 までの BaseDwgParser.readClasses)。部品に置いたデータ (区画のバイト列) の見出しを読み
/// (大きさ RL は 16 バイト目、R2010 の保守版 4 以上と R2018 からは RL が 1 つ多い、R2007 からはビット数 RL)、R2004 までは項目を大きさの所まで、
/// R2007 からはビット数の終わりを 0, 1, -1, 2, -2, … 64, -64 ずらして文字の流れの範囲が見つかり、項目が採れる読み方を採る。
/// OUT_F64 = (0 = 名前の表・1 = クラスの表, 番号, 名前の字数) を JS が入れる順に。名前 (大文字) は RESULT に UTF-16 LE で同じ順に。
/// 返すのは 0 = 知らせ無し、-1 = 見出しが区画の外 (DataView の RangeError)、正 = 項目の読みが止まった状態 (R2004 まで)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_classes_all(ver: i32, maint: i32, lp: *const u16, ln: usize) -> i32 { unsafe {
    let d = data();
    let label = if ln == 0 { &[][..] } else { std::slice::from_raw_parts(lp, ln) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    let mut names: Vec<u16> = Vec::new();
    let res = (|| -> i32 {
        if d.len() < 24 { return 0; }
        let u32_at = |p: usize| -> Option<f64> { if p + 4 > d.len() { None } else { Some(u32::from_le_bytes(d[p..p + 4].try_into().unwrap()) as f64) } };
        let size = u32_at(16).unwrap();
        let mut pos = 20usize;
        if (ver >= 24 && maint > 3) || ver >= 32 { pos += 4; }
        let mut bit_size = 0.0;
        if ver >= 21 { match u32_at(pos) { Some(v) => bit_size = v, None => return -1 } pos += 4; }
        let start = pos as i64 * 8;
        let mut pend: Vec<f64> = Vec::new();
        if ver < 21 {
            let end = (20.0 + size).min(d.len() as f64) as i64 * 8;
            let mut nm: Vec<u16> = Vec::new();
            let mut ops: Vec<f64> = Vec::new();
            let (_, st) = class_items(d, start, end, None, ver, label, &mut ops, &mut nm, &mut pend);
            // クラスの表にはその場で入れる (項目ごとに クラスの表 → 名前の表 の順)
            let mut at = 0usize;
            for (a, b) in pend.as_chunks::<3>().0.iter().zip(ops.as_chunks::<3>().0) {
                let n = a[2] as usize;
                o.extend_from_slice(a); o.extend_from_slice(b);
                names.extend_from_slice(&nm[at..at + n]); names.extend_from_slice(&nm[at + n..at + 2 * n]);
                at += 2 * n;
            }
            return st;
        }
        let mut order: Vec<i64> = vec![0];
        for k in 1..=64 { order.push(k); order.push(-k); }
        for dd in order {
            let end = start + bit_size as i64 + dd;
            let Some(sb) = str_range(d, start, end) else { continue };
            pend.clear();
            let mut nm: Vec<u16> = Vec::new();
            let mut ops: Vec<f64> = Vec::new();
            let (ok, _) = class_items(d, start, sb.0, Some(sb), ver, label, &mut ops, &mut nm, &mut pend);
            // 名前の表には試すたびに入る。クラスの表には採れたときだけ
            let mut at = 0usize;
            let mut cm: Vec<u16> = Vec::new();
            for b in ops.as_chunks::<3>().0 {
                let n = b[2] as usize;
                o.extend_from_slice(b);
                names.extend_from_slice(&nm[at..at + n]);
                cm.extend_from_slice(&nm[at + n..at + 2 * n]);
                at += 2 * n;
            }
            if ok { o.extend_from_slice(&pend); names.extend_from_slice(&cm); return 0; }
        }
        0
    })();
    set_result(names.iter().flat_map(|c| c.to_le_bytes()).collect());
    res
}}

/// 【追加 0.10954】ヘッダーの変数 (0.10953 までの DwgHelpers.readHeaderVars と _readHeaderRest)。区画のバイト列 (部品に置いたデータ) で
/// 印の 16 バイトを探し、その後ろを 版で決まる読み方 (R2007 からはビット数の有無、R2013 からは頭の数の形) で順に試す。並びは LibreDWG の
/// header_variables.spec と照らしたもの。R2007 からはハンドルと文字が別の流れなので本体からは読まない (HANDSEED だけは本体)。
/// LTSCALE までが読めて値がもっともらしいものを採り、その後ろは読めた所までを返す。REC: 8 = 1 採れた (0 なら無し)、9 LTSCALE・10 TEXTSIZE・
/// 11 LUNITS・12 ATTMODE・13 PDMODE・14 PDSIZE・15 作った日時・16 更新した日時・17 日時の所まで来た・18 編集時間・19〜22 図形の範囲・
/// 23〜26 DIMSCALE・DIMASZ・DIMTXT・DIMGAP・27〜29 HYPERLINKBASE の文字 (種類・位置・長さ)・30 INSUNITS・31 線の太さを出す・
/// 32 後ろの読みが止まった状態 (0 なら最後まで、または R14 までの終わり)、33〜35 FILLMODE・PSLTSCALE・SPLFRAME、36 XCLIPFRAME (R2004 以降)。値の無い所は NaN。RESULT = 文字のバイト
#[unsafe(no_mangle)]
pub extern "C" fn dwg_header(ver: i32, maint: i32) -> i32 {
    let d = data();
    let o = rec();
    for i in 8..=36 { o[i] = f64::NAN; }
    o[8] = 0.0; o[17] = 0.0; o[27] = 0.0; o[32] = 0.0;
    const SENT: [u8; 16] = [0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F];
    let Some(s_pos) = d.windows(16).position(|w| w == SENT) else { set_result(Vec::new()); return 0; };
    let base = s_pos + 16 + 4 + if ((ver == 24 || ver == 27) && maint > 3) || ver >= 32 { 4 } else { 0 };
    let mut tries: Vec<(bool, i32)> = Vec::new();
    for bs in if ver >= 21 { vec![true, false] } else { vec![false] } { for bll in if ver >= 27 { vec![1, 0] } else { vec![0] } { tries.push((bs, bll)); } }
    for (bit_size, bll) in tries {
        let start = base + if bit_size { 4 } else { 0 };
        if start >= d.len() { continue; }
        let mut r = Bits::new(d, start as i64 * 8, d.len() as i64 * 8);
        let mut out: Vec<u8> = Vec::new();
        match header_head(&mut r, ver, bll) {
            Ok(Some(())) => {
                o[8] = 1.0;
                if let Err(e) = header_rest(&mut r, ver, &mut out) { o[32] = e as f64; }
                set_result(out);
                return 0;
            }
            _ => { for i in 9..=13 { o[i] = f64::NAN; } continue; }
        }
    }
    set_result(Vec::new());
    0
}
fn header_head(r: &mut Bits, v: i32, bll: i32) -> R<Option<()>> {   // ヘッダー変数の先頭を読む。目印の数 (412148564080 と 1・1・1) が合わなければ None、版に応じて文字などを読み捨てる
    if v >= 27 {
        let n = if bll == 0 { if !r.bit()? { 0 } else if !r.bit()? { 2 } else if r.bit()? { 7 } else { 6 } } else { r.bits(3)? };
        for _ in 0..n { r.ub()?; }
    }
    let (d0, d1, d2, d3) = (r.bd()?, r.bd()?, r.bd()?, r.bd()?);
    if (d0 - 412148564080.0).abs() > 1.0 || d1 != 1.0 || d2 != 1.0 || d3 != 1.0 { return Ok(None); }
    if v < 21 { for _ in 0..4 { r.skip_text()?; } }
    r.bl()?; r.bl()?;
    if v <= 14 { r.bs()?; }
    if v < 18 { r.handle()?; }
    let mut nb = 2 + 7 + 4 + 2 + 3 + 2;
    if v <= 14 { nb += 1 + 1 + 2 + 1 + 1; }
    if v >= 18 { nb += 1; }
    // 【変更 0.13901】旗の並びから FILLMODE・PSLTSCALE・SPLFRAME を控える (仕様書 9 章の並び)
    let fill = if v <= 14 { 6 } else { 5 };
    let spl = fill + 4 + (v <= 14) as i32 + (v >= 18) as i32 + 3;
    let mut flags = [false; 3];
    for i in 0..nb { let b = r.bit()?; if i == fill { flags[0] = b; } else if i == fill + 2 { flags[1] = b; } else if i == spl { flags[2] = b; } }
    r.bs()?;
    if v <= 14 { r.bs()?; }
    r.bs()?;
    let lunits = r.bs()?;
    r.bs()?; r.bs()?; r.bs()?;
    if v <= 14 { r.bs()?; }
    let att = r.bs()?;
    if v <= 14 { r.bs()?; }
    let pd = r.bs()?;
    if v <= 14 { r.bs()?; }
    if v >= 18 { r.bl()?; r.bl()?; r.bl()?; }
    for _ in 0..19 { r.bs()?; }
    let lt = r.bd()?; let ts = r.bd()?;
    if !(1..=6).contains(&lunits) || !(lt.is_finite() && lt > 0.0) || !(ts.is_finite() && ts >= 0.0) { return Ok(None); }
    let o = rec();
    o[9] = lt; o[10] = ts; o[11] = lunits as f64; o[12] = att as f64; o[13] = pd as f64;
    for (k, &f) in flags.iter().enumerate() { o[33 + k] = f as i32 as f64; }
    Ok(Some(()))
}
fn header_rest(r: &mut Bits, v: i32, out: &mut Vec<u8>) -> R<()> {   // ヘッダー変数の残り (単位・系・既定値など) を版ごとの並びで読み、必要なものを出す
    let o = rec();
    let fin = |x: f64| x.is_finite();
    macro_rules! h { () => { if v < 21 { r.handle()?; } } }
    macro_rules! tv { () => { if v < 21 { r.skip_text()?; } } }
    macro_rules! cmc { () => { r.bs()?; if v >= 18 { r.bl()?; let f = r.ub()?; if v < 21 { if f & 1 != 0 { r.skip_text()?; } if f & 2 != 0 { r.skip_text()?; } } } } }
    for _ in 0..5 { r.bd()?; }
    let pd = r.bd()?;
    if fin(pd) { o[14] = pd; }
    for _ in 0..13 { r.bd()?; }
    tv!();
    let time = |r: &mut Bits| -> R<f64> { let d = r.bl()?; let ms = r.bl()?; Ok(if d > 0 && d < 10_000_000 && (0..86_400_000).contains(&ms) { d as f64 + ms as f64 / 864e5 } else { f64::NAN }) };
    let cre = time(r)?; let upd = time(r)?;
    o[15] = cre; o[16] = upd; o[17] = 1.0;
    if v >= 18 { r.bl()?; r.bl()?; r.bl()?; }
    let (dd, ms) = (r.bl()?, r.bl()?);
    if (0..10_000_000).contains(&dd) && (0..86_400_000).contains(&ms) { let x = dd as f64 + ms as f64 / 864e5; if x > 0.0 { o[18] = x; } }
    time(r)?;
    cmc!();
    r.handle()?;
    h!(); h!(); h!();
    if v >= 21 { h!(); }
    h!(); h!();
    if v >= 15 { r.bd()?; }
    r.bd3()?; r.bd3()?; r.bd3()?; r.rd2()?; r.rd2()?; r.bd()?; r.bd3()?; r.bd3()?; r.bd3()?; h!();
    if v >= 15 { h!(); r.bs()?; h!(); for _ in 0..6 { r.bd3()?; } }
    r.bd3()?;
    let e0 = r.bd3()?; let e1 = r.bd3()?;
    if e0.iter().all(|x| x.is_finite()) && e1.iter().all(|x| x.is_finite()) && e1[0] >= e0[0] && e1[1] >= e0[1] { o[19] = e0[0]; o[20] = e0[1]; o[21] = e1[0]; o[22] = e1[1]; }
    r.rd2()?; r.rd2()?; r.bd()?; r.bd3()?; r.bd3()?; r.bd3()?; h!();
    if v >= 15 { h!(); r.bs()?; h!(); for _ in 0..6 { r.bd3()?; } if v < 21 { tv!(); tv!(); } }
    if v <= 14 {
        for _ in 0..11 { r.bit()?; }
        r.ub()?; r.ub()?; r.bit()?; r.bit()?;
        for _ in 0..3 { r.ub()?; }
        r.bit()?;
        for _ in 0..4 { r.ub()?; }
        for _ in 0..6 { r.bs()?; }
        h!();
    }
    let ds = r.bd()?; let da = r.bd()?;
    for _ in 0..7 { r.bd()?; }
    if v >= 21 { r.bd()?; r.bd()?; r.bs()?; cmc!(); }
    if v >= 15 { for _ in 0..6 { r.bit()?; } r.bs()?; r.bs()?; r.bs()?; }
    if v >= 21 { r.bs()?; }
    let dt = r.bd()?;
    for _ in 0..6 { r.bd()?; }
    let dg = r.bd()?;
    if fin(ds) && ds >= 0.0 && fin(da) && da >= 0.0 && fin(dt) && dt > 0.0 && fin(dg) { o[23] = ds; o[24] = da; o[25] = dt; o[26] = dg; }
    if v <= 14 { for _ in 0..5 { tv!(); } }
    if v >= 15 { r.bd()?; r.bit()?; r.bs()?; for _ in 0..4 { r.bit()?; } }
    cmc!(); cmc!(); cmc!();
    if v < 15 { return Ok(()); }
    for _ in 0..11 { r.bs()?; }
    r.bit()?; r.bit()?;
    for _ in 0..4 { r.bs()?; }
    r.bit()?; r.bs()?;
    if v >= 21 { r.bit()?; }
    if v >= 24 { r.bit()?; r.bd()?; r.bd()?; }
    for _ in 0..5 { h!(); }
    if v >= 21 { h!(); h!(); h!(); }
    r.bs()?; r.bs()?;
    for _ in 0..9 { h!(); }
    if v <= 15 { h!(); }
    h!(); h!(); h!();
    r.bs()?; r.bs()?;
    if v < 21 { let (p, n) = r.text_raw(out)?; o[27] = 1.0; o[28] = p as f64; o[29] = n as f64; tv!(); }
    h!(); h!(); h!();
    if v >= 18 { h!(); h!(); }
    if v >= 21 { h!(); }
    if v >= 27 { h!(); }
    let flags = r.bl()?;
    let iu = r.bs()?;
    if (0..=24).contains(&iu) { o[30] = iu as f64; o[31] = if flags & 0x200 == 0 { 1.0 } else { 0.0 }; }
    // 【追加 0.13901】ODA 9 章: CEPSNTYPE (3 なら CPSNID)・FINGERPRINTGUID・VERSIONGUID の後、R2004 以降は SORTENTS・INDEXCTL・HIDETEXT・XCLIPFRAME (RC)
    if v >= 18 {
        if r.bs()? == 3 { h!(); }
        tv!(); tv!();
        for _ in 0..3 { r.ub()?; }
        let xc = r.ub()?;
        if (0..=2).contains(&xc) { o[36] = xc as f64; }
    }
    Ok(())
}

/// 【追加 0.10961】XRECORD の群コードと値の並び (0.10954 までの _readDwgProps の読み。図面のプロパティ DWGPROPS COOKIE を探す)。
/// 本体の位置 pos (共通の見出しの後) から 数 BL (0 以下なら無し、REC 8 = 0)、その数のバイトの中で 群コード RS と値を、残りが 16 ビット以上ある間
/// max 個まで読む。文字 (0〜9・300〜309・999・1000〜1009) は 長さ RS と、R2007 からは UTF-16 のバイト、それより前は 文字コードの印 RC と
/// バイト。点 (10〜18) は 3 つの RD を読み捨て、実数 (40〜59) は RD、整数は RS・RL・RC を読み捨てる。知らない群コードで止まる。
/// REC 8 = 1 読んだ、9 = 項目の数。OUT_F64 = 項目ごとに 群コード・種類 (1 文字・2 数)・値 (文字は位置)・長さ。RESULT = 文字のバイト
#[unsafe(no_mangle)]
pub extern "C" fn dwg_xrec(pos: f64, end: f64, uni: i32, max: f64) -> i32 {
    let mut r = Bits::new(data(), pos as i64, end as i64);
    let f = unsafe { &mut *(&raw mut crate::OUT_F64) };
    f.clear();
    let mut out: Vec<u8> = Vec::new();
    let o = rec();
    o[8] = 0.0; o[9] = 0.0;
    let res = xrec(&mut r, uni != 0, max, f, &mut out);
    o[9] = (f.len() / 4) as f64;
    set_result(out);
    match res { Ok(()) => 0, Err(e) => e }
}
fn xrec(r: &mut Bits, uni: bool, max: f64, f: &mut Vec<f64>, out: &mut Vec<u8>) -> R<()> {   // XRECORD の拡張データを読み、グループ番号と値の並びにして f・out に出す (uni は文字が UTF-16 かどうか)
    let n = r.bl()?;
    if n <= 0 { return Ok(()); }
    rec()[8] = 1.0;
    let end = r.pos + n as i64 * 8;
    let mut k = 0.0;
    while r.pos + 16 <= end && k < max {
        let code = r.rs()?;
        if (0..=9).contains(&code) || (300..=309).contains(&code) || code == 999 || (1000..=1009).contains(&code) {
            let len = r.urs()? as i64;
            if !uni { r.ub()?; }
            let at = out.len();
            byte_run(r, if uni { len * 2 } else { len }, out)?;
            f.extend_from_slice(&[code as f64, 1.0, at as f64, (out.len() - at) as f64]);
        } else if (10..=18).contains(&code) { r.rd()?; r.rd()?; r.rd()?; }
        else if (40..=59).contains(&code) { let x = r.rd()?; f.extend_from_slice(&[code as f64, 2.0, x, 0.0]); }
        else if (60..=79).contains(&code) || (170..=179).contains(&code) { r.rs()?; }
        else if (90..=99).contains(&code) { r.rl()?; }
        else if (280..=299).contains(&code) { r.ub()?; }
        else { break; }
        k += 1.0;
    }
    Ok(())
}
