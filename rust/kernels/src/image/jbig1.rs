// 【追加 0.12361】JBIG (ITU-T T.82 = ISO/IEC 11544、ファクシミリ用の T.85 を含む) の復号。単体の .jbg・.bie と、TIFF の圧縮 34661・9 で使う。
// 作りの手本は JBIG-KIT 2.1 (Markus Kuhn、GPL-2.0-or-later) の jbig.c。段の層 (解像度を 2 倍ずつ上げる差分の層)・複数の面・縞・
// 典型予測 (TPBON・TPDON)・決定的予測 (DPON・DPPRIV)・適応画素の移動 (ATMOVE)・高さの後決め (NEWLEN) を読む。
// 手本と違う所: データが全部手元にあるので、先に符号の区切り (SDE) を並べてから面 → 層 → 縞の順に解く。
// そのため手本が読まない順序 (HITOLO・SEQ) と、上の行を指す適応画素 (ty が 0 でない) も読める
use crate::image::jpeg::ARITAB;

const DP_BASE3: &[u8; 2304] = b"\
Y[[[[U[[[[I[[[[[G[[[[U[[[[IY[U[[G[[[[C[[G[[[[[[[G[[[[[[[[[[[[[[R[[[[[C[[[[[[[[[[[[[[[[[[[[[U[[[[Y[[[[IY[G[[[[[[[I[[[[U[Q[OWG[UY[Y[[[[IS[Y[IU[[[GIY[S[U[Q[OW[[[[RQ[[[X[W[U[[[UYIAG[I[[U[[[[[G[UY[\
[RW[NWZ[[[X[[[[VG[IU[TYQ[OEA[UYRI[[[[[Y[A[[[XZ[R[[RX[Z[[GR[[[CY[[X[[[[RN[OE[XZRXAMEANZYX[[[UXZ[NURF[Q[U[G[ICNZRNGOW[NZYX[XZUXTPNC[IUUGURIOXI[[[[[[[YXZ[[[[[[NZRNAYIA[UY[[[[U[TRNU[IUXHU[G[[[[[Y[\
YXZ[[U[X[[[U[[[UCRF[NZU[IIUZ[XZ[[[[[[[[[UYF[Z[[[YRW[NZX[RCSUX[RNCYI[[YU[C[[[[[YZ[[[YXTYW[[R[[[[ZUPFURIU[G[ZI[[Y[R[[V[Z[[[[X[[[URYXZ[[U[X[[[G[[[[CRF[NHUZG[Z[[[YZU[[Y[IU[APX[[Y[I[RC[ZCU[GILW[[[N\
[[[Y[Z[[UYXC[[U[[[[[[[[[[[[[NZRNYXZ[[U[X[[[S[UY[K[F[NZ[[IIUZ[[YZGME[NZ[[UXWUX[R[U[IUQHU[GR[[[R[R[[[Y[Z[[[YF[Z[[[Y[[[[U[G[CS[O[R[URF[RIU[GRIC[X[IX[R[[UYX[[[[[YRYARW[ZIUR[XHA[[YZXZRXYIU[U[X[[[UR\
YXZ[[[[[[[[Z[YZA[RI[QIU[GRIC[[[Z[[[Y[Z[[UYOUXZR[UY[YNT[R[[[[[UYQIY[YX[[[[[WI[[U[[[[[[[[[Q[[[[[[SUY[W[[[RG[ZG[[[[[[[YXIU[UY[G[CSQ[RFU[IU[G[XG[R[[[[[YXGUR[YXG[CYRUY[I[[[[[Y[[[[[[YX[[[[[[[[IANBJN\
YX[[[RXGQUY[[[[[[[[[[[[[[[[[[[[[I[H[ZIUQAMW[[[[[[YXUR[XINBS[[IUQ[[[[[I[ZAMW[[[[[UPFANZ[[[[[[[XHUI[Z[[IUQUPXAOBJN[YX[[I[ZI[Z[[CLQ[YXZU[[[UR[[[[[[[[[I[Z[[[[[[[[[[[[[[[CJNAMEANBJN[[[[[CJNAMWGXBJN\
CRZ[[RXGOHSQUVHU[YXGXHUQAMW[[IUQ[[[AOZ[[UPX[[[[[I[Z[[UR[[[[UR[[[CPEANHUQSMXXI[[[[YXAOZXIOHS[[[[[[YX[[RXGQUY[[[UR[[[I[Z[[UR[[[[[[[[[[[[[[[[I[Z[[[CPEANH[ZSMXQUY[[I[Z[[I[ZAMWAOBJN[[[TL[XIOHS[[[UR\
[[[UR[[[UR[[[[[[[[[I[TR[[[[ZU[[[XHLOGAOHAMW[[XI[[[[[[IXHYX[[[[[[[YXUR[[[[[[[[R[YI[ZCRZ[[[[[[[[UR[[[[[[[[[[[[[[[[I[Z[[UR[[[[XI[[[UPFANZ[[AMWUR[[[[YXAOZURYX[[[[[[[[[UR[[[UR[YXIUQ[[[I[QXGQUY[[[[[\
XHLOGG[ZPXYR[YZUXI[URCLQJMV[[[[[[YO[YCJNAMW[[R[Y[[[I[Z[[UR[[[[[[IYWI[Z[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[CJNAMW[[[[[I[Z[[UR[[[[XI[[[CPEANZXIXHUZU[[[GVWAOZ[[OHS[[[[[[YXURRXGUR[[[[[[XI[NCY[[UR[[[UJO\
I[Z[[I[ZYX[QUP[Y[YXGXHUQGXZ[[I[Z[[IUQ[[[DDW[[R[Y[[[I[Z[[[[[[[[[[[[[[[[[[[[I[Z[[[[[[[[CJNAMWXI[[[[[[[[IZTYX[[[XI[[YXURIUQGXZ[[I[ZGVWAOZ[[KLY[[I[ZXIRZSUR[[[[[[[[[XHUZUI[ZYXI[Z[[[[YO[YI[Z[[[[[UPX\
AMWUR[[[UR[[[[[[XHUURIUQUR[[[[UR[[[[[[[[[[[[[[[[I[Z[[UR[[[I[Z[[[[ZLQSG[ZYX[[[[[[XI[URIUQGXZ[[R[YGVEUQ[[[AOZ[[I[Z[[[I[Z[[UR[[[[[[I[Z[[COHYX[QUY[[[[ICQBRZPXYQUVHU[[RXG[[[UPXCRZSO[[[CRZ[[YX[[[UJO\
[YXI[Z[[[[[[[[[[[[[[[[[[UR[[[OHS[[RWA[[[YX[GXZUR[[[AOH[ZYX[GXZ[[UPX[[[[[[[[[[[[[[[[[[IUQXGX[[[[[UPOXG[[[[[[[[XHUXHU[[IXHPXY[[[URUPXI[Z[[UPX[[[UR[[[[[I[Z[[[[[[[[XHLWA[[[[YXGXZUR[[[[[[[[[YX[[[[[";   // 決定的予測の表 (T.82 の表 19〜22)。値 0・1 = その色に決まる、2 = 決まらない。3 つずつ 3 進数にして 'A' からの字にした。並びは dp_index の順
const DP_LEN: usize = 256 + 512 + 2048 + 4096;   // 決定的予測の表の項目の数 (位置の 4 通りの合計)
const DP_OFF: [usize; 4] = [0, 256, 768, 2816];   // 位置 (偶奇の行・列) ごとの表の始まり
const PAD: usize = 4;   // 行の作業用の並びの左右の余白 (画像の外は白 = 0)
const MAX_BYTES: u64 = 1 << 29;   // 面を合わせた絵の大きさの上限 (壊れた見出しでメモリーを使い切らないように)

/// 復号した絵。1 画素 1 ビット、行はバイトに詰める。1 = 黒。面は上のビットから
pub(crate) struct Jbig1 { pub w: usize, pub h: usize, pub planes: Vec<Vec<u8>> }

/// 見出し (BIH、20 バイト)
#[derive(Clone, Copy)]
pub(crate) struct Bih { pub dl: u32, pub d: u32, pub planes: usize, pub xd: u32, pub yd: u32, pub l0: u32, pub mx: u32, pub order: u8, pub options: u8 }

fn be32(d: &[u8], p: usize) -> u32 { u32::from_be_bytes([d[p], d[p + 1], d[p + 2], d[p + 3]]) }   // 位置 p の 32 ビット (ビッグエンディアン)

/// 見出しを読む。JBIG に見えなければ None (中身の見分けにも使うので、決まりに合わない値はすべて断る)
pub(crate) fn bih(d: &[u8]) -> Option<Bih> {
    if d.len() < 20 { return None; }
    let h = Bih { dl: d[0] as u32, d: d[1] as u32, planes: d[2] as usize, xd: be32(d, 4), yd: be32(d, 8), l0: be32(d, 12), mx: d[16] as u32, order: d[18], options: d[19] };
    let orders_ok = !matches!(h.order & 7, 1 | 7) && h.order & 0xF0 == 0;   // SMID だけ・3 つとも、の組み合わせは無い
    if h.d < h.dl || h.d > 31 || h.planes == 0 || d[3] != 0 || h.xd == 0 || h.yd == 0 || h.l0 == 0 || h.mx > 127 || !orders_ok || h.options & 0x80 != 0 { return None; }
    if h.d > 0 && (h.l0 as u64) << h.d > u32::MAX as u64 { return None; }
    Some(h)
}

const LRLTWO: u8 = 0x40; const VLENGTH: u8 = 0x20; const TPDON: u8 = 0x10; const TPBON: u8 = 0x08; const DPON: u8 = 0x04; const DPPRIV: u8 = 0x02; const DPLAST: u8 = 0x01;   // 見出しの options の印

/// 算術符号の復号 (T.82 の 6.8。JPEG の算術符号と同じ確率の表)
struct Arith<'a> { d: &'a [u8], p: usize, c: u32, a: u32, ct: i32, over: u32 }   // over = データの終わりを越えて足した 0 のバイトの数
impl<'a> Arith<'a> {
    fn new(d: &'a [u8]) -> Self {   // 算術復号の読み手を作り、区間を満たす
        let mut s = Arith { d, p: 0, c: 0, a: 1, ct: 0, over: 0 };
        while s.a < 0x10000 { s.shift(); }
        s
    }
    #[inline]
    fn shift(&mut self) {   // 区間を 2 倍にし、足りなければ符号のバイトを取り込む (終わりを越えた分は 0 として数える)
        while self.ct <= 8 {
            let b = if self.p < self.d.len() {
                let b = self.d[self.p];
                self.p += if b == 0xFF { 2 } else { 1 };   // 0xFF の後ろの詰め物 0 を飛ばす
                b as u32
            } else { self.over = self.over.saturating_add(1); 0 };
            self.c |= b << (8 - self.ct);
            self.ct += 8;
        }
        self.c <<= 1;
        self.a <<= 1;
        self.ct -= 1;
    }
    #[inline]
    fn bit(&mut self, st: &mut u8) -> u8 {   // 文脈の状態 st で 1 ビットを復号し、状態を次に進める
        while self.a < 0x8000 { self.shift(); }
        let mps = *st >> 7;
        let q = ARITAB[(*st & 0x7F) as usize] as u32;
        let (qe, nm, nl) = (q >> 16, (q >> 8) as u8 & 0x7F, q as u8);
        self.a -= qe;
        let lps = if (self.c >> 16) < self.a {
            if self.a & 0x8000 != 0 { return mps; }
            self.a < qe
        } else {
            let l = self.a >= qe;
            self.c -= self.a << 16;
            self.a = qe;
            l
        };
        if lps { *st = (*st & 0x80) ^ nl; 1 - mps } else { *st = (*st & 0x80) | nm; mps }
    }
}

struct Sde { start: usize, end: usize, reset: bool, ended: bool, at: Vec<(u32, i32, i32)> }   // 符号の区切り 1 つ: データの範囲・SDRST で終わったか・終わりの印があったか・適応画素の移動 (行, tx, ty)
struct Bie { h: Bih, dp: Vec<u8>, sdes: Vec<Sde> }

fn dp_standard() -> Vec<u8> { DP_BASE3.iter().flat_map(|&c| { let v = c - b'A'; [v % 3, v / 3 % 3, v / 9] }).collect() }   // 標準の DP の表を 3 値の並びに展開する
fn dp_private(t: &[u8]) -> Vec<u8> {   // ファイルに入っている決定的予測の表 (DPTABLE、1728 バイト) を、中で使う並びに直す
    const T: [&[u32]; 4] = [&[1, 0, 3, 2, 7, 6, 5, 4], &[1, 0, 3, 2, 8, 7, 6, 5, 4], &[1, 0, 3, 2, 10, 9, 8, 7, 6, 5, 4], &[1, 0, 3, 2, 11, 10, 9, 8, 7, 6, 5, 4]];
    let mut out = vec![2u8; DP_LEN];
    for (phase, trans) in T.iter().enumerate() {
        for i in 0..1usize << trans.len() {
            let k = trans.iter().enumerate().fold(0, |k, (j, &t)| k | ((i >> j) & 1) << t);
            let at = i + DP_OFF[phase];
            out[k + DP_OFF[phase]] = (t[at >> 2] >> ((3 - (at & 3)) << 1)) & 3;
        }
    }
    out
}

/// 印の区切り 1 つを読み進めた先 (データの続きなら次の印の位置)。途中で切れていれば None
fn next_mark(d: &[u8], p: usize) -> Option<usize> {
    if p + 1 >= d.len() { return None; }
    if d[p] != 0xFF || d[p + 1] == 0 {
        let mut q = p;
        while q + 1 < d.len() { if d[q] == 0xFF { if d[q + 1] != 0 { return Some(q); } q += 2; } else { q += 1; } }
        return None;
    }
    // 長さが大きすぎると 32 ビットで回り込み、同じ所を読み続けるので足す前に確かめる
    let n = match d[p + 1] { 2..=4 => 2, 5 => 6, 6 => 8, 7 if p + 6 <= d.len() => (be32(d, p + 2) as usize).checked_add(6)?, _ => return None };
    let e = p.checked_add(n)?;
    if e <= d.len() { Some(e) } else { None }
}

/// BIE を 1 つ、符号の区切りに分ける。返す 2 つ目は次の BIE の位置
fn split(d: &[u8], base: usize) -> Result<(Bie, usize), &'static str> {
    let mut h = bih(&d[base..]).ok_or("JBIG の見出しではありません")?;
    let mut p = base + 20;
    let dp = if h.options & (DPON | DPPRIV | DPLAST) == DPON | DPPRIV {
        if d.len() < p + 1728 { return Err("JBIG のデータが途中で切れています"); }
        p += 1728;
        dp_private(&d[p - 1728..p])
    } else { dp_standard() };
    if h.yd == u32::MAX || h.options & VLENGTH != 0 {   // 高さの後決め: 先に NEWLEN を探して高さを直す (最後の縞の後ろに置くソフトもある)
        let mut q = p;
        while let Some(n) = next_mark(d, q) { if d[q] == 0xFF && d[q + 1] == 5 { h.yd = h.yd.min(be32(d, q + 2)); break; } q = n; }
    }
    let layers = (h.d - h.dl + 1) as usize;
    let count = |yd: u32| ((yd as u64).div_ceil((h.l0 as u64) << h.d) as usize).saturating_mul(h.planes).saturating_mul(layers);
    let total = if h.yd == u32::MAX { usize::MAX } else { count(h.yd) };
    let mut sdes: Vec<Sde> = Vec::new();
    let mut at = Vec::new();
    let mut start = p;
    while sdes.len() < total && p < d.len() {
        let data = d[p] != 0xFF || d.get(p + 1).is_none_or(|&b| b == 0);
        let Some(n) = next_mark(d, p) else {   // 切れたデータ: 残りを最後の区切りとする
            if data { sdes.push(Sde { start: p, end: d.len(), reset: false, ended: false, at: std::mem::take(&mut at) }); }
            p = d.len();
            break;
        };
        if data { start = p; p = n; if !matches!(d[p + 1], 2 | 3) { if d[p + 1] == 4 { break; } continue; } }
        match d[p + 1] {
            2 | 3 => {
                let s = if start < p && data { start } else { p };
                sdes.push(Sde { start: s, end: p, reset: d[p + 1] == 3, ended: true, at: std::mem::take(&mut at) });
                p += 2;
            }
            4 => break,   // ABORT
            6 => { at.push((be32(d, p + 2), d[p + 6] as i8 as i32, d[p + 7] as i32)); p = n; }
            _ => p = n,   // NEWLEN (上で読んだ)・COMMENT
        }
    }
    if h.yd == u32::MAX { h.yd = ((sdes.len() / (h.planes * layers)) as u64 * ((h.l0 as u64) << h.d)).min(u32::MAX as u64 - 1) as u32; }
    if h.yd == 0 || sdes.is_empty() { return Err("JBIG のデータがありません"); }
    while p + 6 <= d.len() && d[p] == 0xFF && d[p + 1] == 5 { p += 6; }
    Ok((Bie { h, dp, sdes }, p))
}

/// 縞 s・層 l・面 p の区切りが何番目か (T.82 の表 11 の順。HITOLO は層を細かい方から並べる)
fn sde_index(h: &Bih, stripes: usize, s: usize, l: usize, p: usize) -> usize {
    let layers = (h.d - h.dl + 1) as usize;
    let l = if h.order & 8 != 0 { layers - 1 - l } else { l };
    let np = h.planes;
    match h.order & 7 {   // 外側の繰り返しから
        0 => (p * layers + l) * stripes + s,
        2 => (l * np + p) * stripes + s,
        3 => (l * stripes + s) * np + p,
        4 => (s * np + p) * layers + l,
        5 => (p * stripes + s) * layers + l,
        _ => (s * layers + l) * np + p,
    }
}

fn ceil_shift(x: u32, n: u32) -> usize { (x as u64).div_ceil(1u64 << n) as usize }   // x を 2 の n 乗で割って切り上げ
fn unpack(src: &[u8], w: usize, out: &mut [u8]) {   // 詰めた行を 1 画素 1 バイトに (左右の余白は 0)
    out.fill(0);
    for (i, o) in out[PAD..PAD + w].iter_mut().enumerate() { *o = src[i >> 3] >> (7 - (i & 7)) & 1; }
}
fn pack(src: &[u8], w: usize, out: &mut [u8]) {   // 1 画素 1 バイトの行 (左右に余白) を 1 画素 1 ビット (上のビットが左) に詰める
    for (b, px) in out.iter_mut().zip(src[PAD..PAD + w].chunks(8)) { *b = px.iter().fold(0, |v, &x| v << 1 | x) << (8 - px.len()); }
}

/// 適応画素を読む位置。(0, 0) = 動かさない
#[derive(Clone, Copy, Default)]
struct At { tx: i32, ty: i32 }

struct Layer<'a> { d: &'a [u8], bie: &'a Bie, stripes: usize, plane: usize, layer: usize }   // layer = この BIE の中の層の番号

/// 1 つの面の 1 つの層を全部の縞について解く。low = 1 つ下の層の絵 (いちばん下の層なら無し)。返す bool は最後まで読めたか
fn decode_layer(q: &Layer, w: usize, hy: usize, low: Option<(&[u8], usize, usize)>) -> (Vec<u8>, bool) {
    let h = &q.bie.h;
    let bpl = w.div_ceil(8);
    let mut img = vec![0u8; bpl * hy];
    let hl = (h.l0 as usize) << (h.dl as usize + q.layer);
    let mut st = vec![0u8; 4096];
    let (mut at, mut lntp) = (At::default(), true);
    let blank = || vec![0u8; w + 2 * PAD];
    let (mut cur, mut up1, mut up2) = (blank(), blank(), blank());
    let (mut l1, mut l2, mut l3) = (vec![0u8; w / 2 + 2 + 2 * PAD], vec![0u8; w / 2 + 2 + 2 * PAD], vec![0u8; w / 2 + 2 + 2 * PAD]);   // 下の層の行: 1 つ下・今・1 つ上
    let mut reset = false;
    for s in 0..q.stripes {
        let Some(sde) = q.bie.sdes.get(sde_index(h, q.stripes, s, q.layer, q.plane)) else { return (img, false) };
        if s == 0 || reset { st.fill(0); at = At::default(); lntp = true; up1.fill(0); up2.fill(0); }
        let y0 = s * hl;
        let seen = if reset { y0 } else { 0 };   // これより上の行は白とみなす (SDRST の後)
        reset = sde.reset;
        let mut ar = Arith::new(&q.d[sde.start..sde.end]);
        let mut typical = false;
        for y in y0..hy.min(y0 + hl) {
            for m in &sde.at { if m.0 as usize == y - y0 { at = At { tx: m.1, ty: m.2 }; } }
            if !sde.ended && ar.over > 4 { return (img, false); }   // 切れたデータはここまで
            let moved = at.tx != 0 || at.ty != 0;
            let at_px = |img: &[u8], cur: &[u8], x: usize| -> usize {   // 動かした適応画素の値
                let i = x as i64 - at.tx as i64;
                if i < 0 || i >= w as i64 { return 0; }
                if at.ty == 0 { return cur[PAD + i as usize] as usize; }
                if (at.ty as usize) > y - seen { return 0; }
                (img[(y - at.ty as usize) * bpl + (i as usize >> 3)] >> (7 - (i & 7)) & 1) as usize
            };
            match low {
                None => {
                    if h.options & TPBON != 0 {
                        lntp ^= ar.bit(&mut st[if h.options & LRLTWO != 0 { 0x195 } else { 0x0E5 }]) == 0;
                        if !lntp { cur.copy_from_slice(&up1); }   // 上の行と同じ
                    }
                    if lntp || h.options & TPBON == 0 {
                        cur.fill(0);
                        if h.options & LRLTWO != 0 {   // 2 行の型
                            let (mut a, mut b) = ((up1[PAD] as usize) << 1 | up1[PAD + 1] as usize, 0usize);
                            for x in 0..w {
                                a = (a << 1 | up1[PAD + x + 2] as usize) & 0x3F;
                                let mut cx = a << 4 | b;
                                if moved { cx = cx & !0x10 | at_px(&img, &cur, x) << 4; }
                                let v = ar.bit(&mut st[cx]);
                                cur[PAD + x] = v;
                                b = (b << 1 | v as usize) & 15;
                            }
                        } else {   // 3 行の型
                            let (mut a, mut b, mut c) = (up2[PAD] as usize, (up1[PAD] as usize) << 1 | up1[PAD + 1] as usize, 0usize);
                            for x in 0..w {
                                a = (a << 1 | up2[PAD + x + 1] as usize) & 7;
                                b = (b << 1 | up1[PAD + x + 2] as usize) & 31;
                                let mut cx = a << 7 | b << 2 | c;
                                if moved { cx = cx & !4 | at_px(&img, &cur, x) << 2; }
                                let v = ar.bit(&mut st[cx]);
                                cur[PAD + x] = v;
                                c = (c << 1 | v as usize) & 3;
                            }
                        }
                    }
                }
                Some((lo, lw, lh)) => {
                    let lb = lw.div_ceil(8);
                    let yl = y >> 1;
                    if (y - y0) & 1 == 0 {
                        let row = |yy: usize| &lo[yy * lb..(yy + 1) * lb];
                        unpack(row(yl), lw, &mut l2);
                        let last = ((y - y0) >> 1) + 1 >= hl >> 1 || yl + 1 >= lh;   // 縞の終わりの行の下は、同じ行をもう 1 度使う
                        unpack(row(if last { yl } else { yl + 1 }), lw, &mut l1);
                        if yl > seen >> 1 { unpack(row(yl - 1), lw, &mut l3); } else { l3.fill(0); }
                        if h.options & TPDON != 0 { typical = ar.bit(&mut st[0xC3F]) == 0; }
                    }
                    cur.fill(0);
                    let g = |r: &[u8], i: usize| r[PAD + i - 2] as usize;   // 位置 i - 2 の画素 (左の外も読めるように 2 つずらす)
                    let mut x = 0;
                    while x < w {
                        let xl = (x >> 1) + 2;
                        if typical {
                            let sum = g(&l1, xl - 1) + g(&l1, xl) + g(&l1, xl + 1) + g(&l2, xl - 1) + g(&l2, xl) + g(&l2, xl + 1) + g(&l3, xl - 1) + g(&l3, xl) + g(&l3, xl + 1);
                            if sum == 0 || sum == 9 { let v = (sum / 9) as u8; cur[PAD + x] = v; if x + 1 < w { cur[PAD + x + 1] = v; } x += 2; continue; }
                        }
                        for x in x..w.min(x + 2) {
                            let i = x + 2;
                            let phase = (y & 1) << 1 | (x & 1);
                            let mut pix = 2;
                            if h.options & DPON != 0 {
                                let mut k = g(&l3, xl) | g(&l3, xl - 1) << 1 | g(&l2, xl) << 2 | g(&l2, xl - 1) << 3 | g(&cur, i - 1) << 4;
                                k |= if x & 1 == 0 { g(&up1, i + 1) << 5 | g(&up1, i) << 6 | g(&up1, i - 1) << 7 } else { g(&cur, i - 2) << 5 | g(&up1, i) << 6 | g(&up1, i - 1) << 7 | g(&up1, i - 2) << 8 };
                                if phase == 2 { k |= g(&up2, i + 1) << 8 | g(&up2, i) << 9 | g(&up2, i - 1) << 10; }
                                if phase == 3 { k |= g(&up2, i) << 9 | g(&up2, i - 1) << 10 | g(&up2, i - 2) << 11; }
                                pix = q.bie.dp[DP_OFF[phase] + k];
                            }
                            if pix > 1 {
                                let mut cx = g(&cur, i - 1) | g(&cur, i - 2) << 1 | g(&up1, i + 1) << 2 | g(&up1, i) << 3 | g(&up2, i) << 5 | (y & 1) << 11;
                                cx |= (if moved { at_px(&img, &cur, x) } else { g(&up1, i - 1) }) << 4;
                                cx |= if x & 1 != 0 { g(&l2, xl) << 7 | g(&l2, xl + 1) << 6 | g(&l1, xl) << 9 | g(&l1, xl + 1) << 8 | 1 << 10 } else { g(&l2, xl) << 6 | g(&l2, xl - 1) << 7 | g(&l1, xl) << 8 | g(&l1, xl - 1) << 9 };
                                pix = ar.bit(&mut st[cx]);
                            }
                            cur[PAD + x] = pix;
                        }
                        x += 2;
                    }
                }
            }
            pack(&cur, w, &mut img[y * bpl..(y + 1) * bpl]);
            std::mem::swap(&mut up2, &mut up1);
            std::mem::swap(&mut up1, &mut cur);
        }
    }
    (img, true)
}

fn bies(d: &[u8]) -> Result<Vec<Bie>, &'static str> {   // 解像度の層を分けて続きの BIE に入れたものは、層がつながる間は続けて読む
    let mut out: Vec<Bie> = Vec::new();
    let mut p = 0;
    while let Some(h) = d.get(p..).and_then(bih) {
        let next = out.last().map_or(0, |b| b.h.d + 1);
        if h.dl != next { if out.is_empty() { return Err("JBIG の低い解像度の層が別のファイルにあります"); } break; }
        let (b, e) = split(d, p)?;
        if out.first().is_some_and(|f| f.h.planes != b.h.planes) { break; }
        out.push(b);
        p = e;
    }
    let last = out.last().ok_or("JBIG の見出しではありません")?;
    if (last.h.xd as u64).div_ceil(8) * last.h.yd as u64 * last.h.planes as u64 > MAX_BYTES { return Err("JBIG の画像が大きすぎます"); }
    Ok(out)
}
/// 絵の (幅, 高さ, 面の数)。高さの後決めも済ませたもの
pub(crate) fn size(d: &[u8]) -> Result<(u32, u32, usize), &'static str> { let v = bies(d)?; let h = &v[v.len() - 1].h; Ok((h.xd, h.yd, h.planes)) }

/// JBIG のデータを解く。途中で切れたデータは読めた所までの絵を返す
pub(crate) fn decode(d: &[u8]) -> Result<Jbig1, &'static str> {
    let bies = bies(d)?;
    let last = &bies[bies.len() - 1];
    let (xd, yd, dmax) = (last.h.xd, last.h.yd, last.h.d);
    let mut planes = Vec::with_capacity(last.h.planes);
    let (w, h) = (xd as usize, yd as usize);
    for plane in 0..last.h.planes {
        let mut low: Option<(Vec<u8>, usize, usize)> = None;
        'plane: for b in &bies {
            let stripes = (b.h.yd as u64).div_ceil((b.h.l0 as u64) << b.h.d) as usize;
            for layer in 0..(b.h.d - b.h.dl + 1) as usize {
                let k = dmax - b.h.dl - layer as u32;
                let (lw, lh) = (ceil_shift(xd, k), ceil_shift(yd, k));
                let (img, whole) = decode_layer(&Layer { d, bie: b, stripes, plane, layer }, lw, lh, low.as_ref().map(|l| (&l.0[..], l.1, l.2)));
                if !whole && low.is_some() && img.iter().all(|&v| v == 0) { break 'plane; }   // 細かい層が 1 つも無ければ、粗い層を広げて出す
                low = Some((img, lw, lh));
            }
        }
        let (img, lw, lh) = low.ok_or("JBIG のデータがありません")?;
        planes.push(if (lw, lh) == (w, h) { img } else { enlarge(&img, lw, lh, w, h) });
    }
    Ok(Jbig1 { w, h, planes })
}

fn enlarge(src: &[u8], lw: usize, lh: usize, w: usize, h: usize) -> Vec<u8> {   // 粗い層の絵を元の大きさに広げる
    let (lb, bpl) = (lw.div_ceil(8), w.div_ceil(8));
    let mut out = vec![0u8; bpl * h];
    for y in 0..h {
        let row = &src[(y * lh / h) * lb..];
        for x in 0..w { let i = x * lw / w; out[y * bpl + (x >> 3)] |= (row[i >> 3] >> (7 - (i & 7)) & 1) << (7 - (x & 7)); }
    }
    out
}
