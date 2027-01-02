// HDR の画像 (画面の白より明るい所を持つ = intensity_target が 255 nit より大きい) を SDR の明るさに収める。
// libjxl と前の部品 (jxl-oxide) と同じ手順: 値を線形の光 (1.0 = intensity_target) に直し、ITU-R BT.2408 の曲線で明るさを
// 255 nit までに収め (色は明るさの比で合わせる)、はみ出た色を収めてから、線形のまま sRGB への変換に渡す。
// 色を収める式は libjxl の gamut map (BSD-3-Clause) と同じ。
use jxl::api::{JxlColorEncoding, JxlColorProfile, JxlPrimaries, JxlTransferFunction, RenderingIntent};

const SDR_NITS: f32 = 255.0; // libjxl が SDR の白にする明るさ

pub struct Hdr {
    tf: JxlTransferFunction,
    peak: f32,        // intensity_target (nit)
    black: f32,       // min_nits
    lum: [f32; 3],    // 元の原色の明るさの重み
    perceptual: bool, // 色の収め方
}

// HDR として扱うなら、その式と、線形にした色の情報 (sRGB への変換に渡す) を返す
pub fn prepare(src: &JxlColorProfile, peak: f32, black: f32) -> Option<(Hdr, JxlColorProfile)> {
    if !(peak > SDR_NITS) {
        return None;
    }
    let JxlColorProfile::Simple(enc) = src else { return None };
    let mut linear = enc.clone();
    let (tf, lum, intent) = match &mut linear {
        JxlColorEncoding::RgbColorSpace { primaries, transfer_function, rendering_intent, .. } => {
            let lum = match primaries {
                JxlPrimaries::BT2100 => [0.2627, 0.678, 0.0593],
                JxlPrimaries::P3 => [0.229, 0.6917, 0.0793],
                _ => [0.2126, 0.7152, 0.0722],
            };
            (std::mem::replace(transfer_function, JxlTransferFunction::Linear), lum, *rendering_intent)
        }
        JxlColorEncoding::GrayscaleColorSpace { transfer_function, rendering_intent, .. } => {
            (std::mem::replace(transfer_function, JxlTransferFunction::Linear), [0.2126, 0.7152, 0.0722], *rendering_intent)
        }
        JxlColorEncoding::XYB { .. } => return None,
    };
    let perceptual = matches!(intent, RenderingIntent::Perceptual);
    Some((Hdr { tf, peak, black, lum, perceptual }, JxlColorProfile::Simple(linear)))
}

// 符号の値を線形の光にする (sign はそのまま)
fn linearize(tf: &JxlTransferFunction, v: f32, peak: f32) -> f32 {
    let a = v.abs();
    let y = match tf {
        JxlTransferFunction::Linear => a,
        JxlTransferFunction::SRGB => {
            if a <= 0.04045 { a / 12.92 } else { ((a + 0.055) / 1.055).powf(2.4) }
        }
        JxlTransferFunction::BT709 => {
            if a < 0.081 { a / 4.5 } else { ((a + 0.099) / 1.099).powf(1.0 / 0.45) }
        }
        JxlTransferFunction::PQ => pq_to_nits(a) / peak,
        JxlTransferFunction::DCI => a.powf(2.6),
        JxlTransferFunction::HLG => {
            if a <= 0.5 { a * a / 3.0 } else { (((a - 0.559_910_7) / 0.178_832_77).exp() + 0.284_668_92) / 12.0 }
        }
        JxlTransferFunction::Gamma(g) => a.powf(1.0 / g),
    };
    y.copysign(v)
}

const PQ_M1: f32 = 2610.0 / 16384.0;
const PQ_M2: f32 = 2523.0 / 4096.0 * 128.0;
const PQ_C1: f32 = 3424.0 / 4096.0;
const PQ_C2: f32 = 2413.0 / 4096.0 * 32.0;
const PQ_C3: f32 = 2392.0 / 4096.0 * 32.0;

fn pq_to_nits(v: f32) -> f32 {
    let p = v.max(0.0).powf(1.0 / PQ_M2);
    10000.0 * ((p - PQ_C1).max(0.0) / (PQ_C2 - PQ_C3 * p)).powf(1.0 / PQ_M1)
}

fn nits_to_pq(n: f32) -> f32 {
    let p = (n.max(0.0) / 10000.0).powf(PQ_M1);
    ((PQ_C1 + PQ_C2 * p) / (1.0 + PQ_C3 * p)).powf(PQ_M2)
}

impl Hdr {
    // BT.2408 の EETF: 明るさ (nit) を black〜peak から 0〜SDR_NITS に収める
    fn map_nits(&self, nits: f32) -> f32 {
        let (lb, lw) = (nits_to_pq(self.black), nits_to_pq(self.peak));
        let range = lw - lb;
        let min = (0.0 - lb) / range;
        let max = (nits_to_pq(SDR_NITS) - lb) / range;
        let e = (nits_to_pq(nits) - lb) / range;
        let ks = 1.5 * max - 0.5;
        let e = if e < ks {
            e
        } else {
            let t = (e - ks) / (1.0 - ks);
            let (t2, t3) = (t * t, t * t * t);
            (2.0 * t3 - 3.0 * t2 + 1.0) * ks + (t3 - 2.0 * t2 + t) * (1.0 - ks) + (-2.0 * t3 + 3.0 * t2) * max
        };
        let q = (1.0 - e) * (1.0 - e);
        pq_to_nits((e + min * q * q) * range + lb)
    }

    // 1 画素の色の面 (1 つ = 灰、3 つ = RGB) を、SDR の白を 1.0 にした線形の値にする
    pub fn apply(&self, px: &mut [f32]) {
        for v in px.iter_mut() {
            *v = linearize(&self.tf, *v, self.peak);
        }
        let scale = self.peak / SDR_NITS;
        if let [g] = px {
            *g = self.map_nits(*g * self.peak) / self.peak * scale;
            *g = g.clamp(0.0, 1.0);
            return;
        }
        let [lr, lg, lb] = self.lum;
        let luma = |p: &[f32]| p[0] * lr + p[1] * lg + p[2] * lb;
        // HLG は場面の光なので、画面の光に直す (OOTF)
        if matches!(self.tf, JxlTransferFunction::HLG) {
            let gamma = 1.2f32 * 1.111f32.powf((self.peak / 1000.0).log2());
            let k = luma(px).max(1e-9).powf(gamma - 1.0);
            px.iter_mut().for_each(|v| *v *= k);
        }
        let y = luma(px);
        let mapped = self.map_nits(y * self.peak) / self.peak;
        let ratio = if y.abs() <= 1e-7 { mapped * scale } else { mapped / y * scale };
        px.iter_mut().for_each(|v| *v = if y.abs() <= 1e-7 { ratio } else { *v * ratio });
        if self.perceptual {
            gamut_map(px, luma(px));
        }
        px.iter_mut().for_each(|v| *v = v.clamp(0.0, 1.0));
    }
}

// 範囲の外の色を、明るさを保ったまま灰に寄せて収める
fn gamut_map(px: &mut [f32], y: f32) {
    const SATURATION: f32 = 0.3;
    let (mut gray_saturation, mut gray_luminance) = (0f32, 0f32);
    for &v in px.iter() {
        let d = v - y;
        let inv = (if d == 0.0 { 1.0 } else { d }).recip();
        let r = v * inv;
        if d < 0.0 {
            gray_saturation = gray_saturation.max(r);
        }
        gray_luminance = gray_luminance.max(if d <= 0.0 { gray_saturation } else { r - inv });
    }
    let mix = (SATURATION * (gray_saturation - gray_luminance) + gray_luminance).clamp(0.0, 1.0);
    let max = px.iter().fold(1f32, |m, &v| v.max(m));
    px.iter_mut().for_each(|v| *v = (mix * (y - *v) + *v) / max);
}
