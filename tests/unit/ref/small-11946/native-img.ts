// =================================================================================================
// 【追加 0.802】画像を「ブラウザが表示できる形式はブラウザに任せ、できない形式は自前で出す」ための入口 (NativeImg)
//
// 対象は、ブラウザによって表示できたりできなかったりする形式: JPEG XL・HEIC/HEIF・AVIF・TIFF・JPEG XR・JPEG 2000。
//   ・判定: その形式を初めて表示するときに 1 度だけ、本体に埋め込んだ小さな見本 (formats/image/native-img-samples。32 × 24 など、
//     合わせて 4.4 KB) を Blob URL にして new Image() → decode() させる。大きさが見本どおりで、四隅の近くの色が見本の式
//     (右へ赤、下へ緑が増え、左上だけ青い) と合えば「ブラウザが表示できる」とする。色や向きが違えば「できない」とする (色の管理や向きの扱いが
//     自前と大きく違うブラウザには任せない)。キャンバスから画素を読めないとき (テストの DOM など) は大きさだけで決める。
//     結果は形式ごとに Promise で覚え、起動している間は判定し直さない。ネットワークは使わない。
//   ・振り分け (decideRoute): 設定「画像は常に自前で表示する」がオンなら判定もせずに自前。自前の道が無い形式 (HEIC・AVIF) は
//     いつもブラウザ。TIFF は 1 ページだけで、今の自前の窓描き (shell/preview-strategies の TiffPane) を使わない大きさのものだけをブラウザに任せる
//     (Safari は多ページの 2 ページ目以降を出せない。数億画素をブラウザに展開させない)。どの形式も NATIVE_IMG_PIXELS を超えるものは自前。
//   ・ブラウザで出せなかったファイル (onerror・decode の失敗・大きさ 0) は、そのファイルだけ自前に落とし、覚えておく (failed)。
//     縮小画像や関連の帯も、覚えたファイルは自前で描く。
// 色・向きについて (自前とブラウザで見た目が変わりうる点):
//   ・表示の CSS は image-orientation: from-image のまま。ブラウザに任せた画像の向き (EXIF・HEIF の irot/imir・TIFF の Orientation) は
//     ブラウザが付ける。自前の道は、TIFF は 0.766 から向きを付けた絵を作り、JPEG XL は部品 (0.1018 から jxl-oxide) が向きを付けた RGBA を返す。
//     自前の BMP・PNG には向きの印が入らないので、同じ画像が二重に回ることはない。
//   ・16 ビット・HDR・広色域 (ICC・CICP) は、ブラウザは画面の色域で出すことがあり、自前は 8 ビットの sRGB に丸める。
//     CMYK の TIFF・JPEG XR は、ブラウザ (Safari) は ICC で変換し、自前は 255 − min(255, C + K) の簡単な式なので色が違いうる。
//     【変更 0.1124】PDFium で描く TIFF (包めるもの) は、埋め込みの ICC があれば PDFium の中の Little CMS で変換する (src/tiff/tiff-pdf の iccOf)。
//     アルファは、ブラウザは透明のまま (背景の色が透ける)、自前の JPEG 2000 は白地に重ねる。
// 単体試験 (tests/unit/native-img.test.ts) は Node の上で動かすので、DOM は関数の中でだけ使う。
// =================================================================================================
import { blobUrl } from '../../../../src/common/dispose';
import { NATIVE_IMG_PIXELS, NATIVE_IMG_PROBE_MS, NATIVE_SNIFF_BYTES, TIFF_PANE_COLOR_MIN_PIXELS, TIFF_PANE_STRIPS, TIFF_PIXELS } from '../../../../src/common/limits';
import { ignored } from '../../../../src/common/ignore';
import { NATIVE_IMG_SAMPLES, nativeImgSampleRgb } from '../../../../src/app/formats/image/native-img-samples';
import { base64ToBytes } from '../../../../src/common/wasm/base64';   // 【追加 0.1241】
import { errorDetail } from '../../../../src/common/errors';   // 【追加 0.1971】
import { fileExt } from '../../../../src/common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)

export type NativeFmt = 'jxl' | 'heic' | 'avif' | 'tiff' | 'jxr' | 'jp2';
export type ImgRoute = 'browser' | 'self';
export const NATIVE_FMTS: NativeFmt[] = ['jxl', 'heic', 'avif', 'tiff', 'jxr', 'jp2'];
export const NATIVE_FMT_LABEL: Record<NativeFmt, string> = {
  jxl: 'JPEG XL', heic: 'HEIC / HEIF', avif: 'AVIF', tiff: 'TIFF', jxr: 'JPEG XR', jp2: 'JPEG 2000',
};
const MIME: Record<NativeFmt, string> = {
  jxl: 'image/jxl', heic: 'image/heic', avif: 'image/avif', tiff: 'image/tiff', jxr: 'image/vnd.ms-photo', jp2: 'image/jp2',
};
/** 自前で表示する道がある形式 (HEIC・AVIF は判定だけ) */
export const HAS_SELF: Record<NativeFmt, boolean> = { jxl: true, heic: false, avif: false, tiff: true, jxr: true, jp2: true };
const COLOR_TOLERANCE = 48;   // 見本の色との差 (各成分)。非可逆の見本と色の管理の違いを見込む

// ---- 中身の先頭から形式を見分ける ----
const ascii = (h: Uint8Array, at: number, n: number) => String.fromCharCode(...Array.from(h.subarray(at, at + n)));
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'mif2', 'avci', 'avcs']);
/** 先頭 (64 バイトほど) から形式を見分ける。対象外 (JPEG・PNG など) は null */
export function sniffNativeFmt(h: Uint8Array): NativeFmt | null {
  if (h.length < 4) return null;
  if (h[0] === 0xFF && h[1] === 0x0A) return 'jxl';
  if (h.length >= 12 && h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0x0C) {
    const t = ascii(h, 4, 4);
    if (t === 'JXL ') return 'jxl';
    if (t === 'jP  ') return 'jp2';
  }
  if (h[0] === 0xFF && h[1] === 0x4F && h[2] === 0xFF && h[3] === 0x51) return 'jp2';
  if (h[0] === 0x49 && h[1] === 0x49 && h[2] === 0xBC && (h[3] === 0x01 || h[3] === 0x00)) return 'jxr';
  if ((h[0] === 0x49 && h[1] === 0x49 && (h[2] === 0x2A || h[2] === 0x2B) && h[3] === 0) ||
      (h[0] === 0x4D && h[1] === 0x4D && h[2] === 0 && (h[3] === 0x2A || h[3] === 0x2B))) return 'tiff';
  if (h.length >= 12 && ascii(h, 4, 4) === 'ftyp') {
    // 主の銘柄と、続く互換の銘柄を見る (mif1 は AVIF のこともあるので、avif・avis があれば AVIF)
    const size = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0;
    const end = Math.min(h.length, size >= 16 ? size : 16);
    const brands = [ascii(h, 8, 4)];
    for (let p = 16; p + 4 <= end; p += 4) brands.push(ascii(h, p, 4));
    if (brands.some(b => b === 'avif' || b === 'avis')) return 'avif';
    if (brands.some(b => HEIC_BRANDS.has(b))) return 'heic';
  }
  return null;
}
/** 拡張子から見当をつける (中身で分からないとき) */
export function nativeFmtOfName(name: string | null | undefined): NativeFmt | null {
  const ext = fileExt(name);
  if (ext === 'jxl') return 'jxl';
  if (['heic', 'heif', 'heifs', 'heics', 'avci', 'avcs', 'hif'].includes(ext)) return 'heic';
  if (ext === 'avif') return 'avif';
  if (ext === 'tif' || ext === 'tiff') return 'tiff';
  if (['jxr', 'hdp', 'wdp'].includes(ext)) return 'jxr';
  if (['jp2', 'j2k', 'j2c', 'jpx', 'jpf', 'jpc'].includes(ext)) return 'jp2';
  return null;
}

// ---- 判定 ----
/** 見本を読ませた結果。pixels は width × height の RGBA (読めなければ null) */
export interface ProbeLoad { width: number; height: number; pixels: Uint8ClampedArray | null }
export type ProbeLoader = (blob: Blob) => Promise<ProbeLoad>;
export interface ProbeResult { ok: boolean; why: string }

/** 読ませた結果が見本 (width × height) どおりか。四隅の 2 画素内側の色を見本の式と比べる */
export function judgeProbe(r: ProbeLoad, want: { width: number; height: number }): ProbeResult {
  const W = want.width, H = want.height;
  if (!(r.width > 0 && r.height > 0)) return { ok: false, why: '大きさが 0' };
  if (r.width !== W || r.height !== H) return { ok: false, why: '大きさが ' + r.width + ' × ' + r.height + ' (見本は ' + W + ' × ' + H + ')' };
  if (!r.pixels || r.pixels.length < W * H * 4) return { ok: true, why: '大きさだけ確認 (画素を読めない)' };
  const points: Array<[string, number, number]> = [['左上', 2, 2], ['右上', W - 3, 2], ['左下', 2, H - 3], ['右下', W - 3, H - 3]];
  for (const [name, x, y] of points) {
    const o = (y * W + x) * 4, rgb = nativeImgSampleRgb(x, y);
    const got = [r.pixels[o], r.pixels[o + 1], r.pixels[o + 2]];
    if (got.some((v, i) => Math.abs(v - rgb[i]) > COLOR_TOLERANCE)) {
      return { ok: false, why: name + 'の色が (' + got.join(', ') + ')。見本は (' + rgb.join(', ') + ')' };
    }
  }
  return { ok: true, why: '大きさ・色・向きが見本どおり' };
}
export function sampleBlob(fmt: NativeFmt): Blob {
  const u8 = base64ToBytes(NATIVE_IMG_SAMPLES[fmt].b64);
  return new Blob([u8], { type: MIME[fmt] });
}
/** 見本を loader で読ませて判定する (例外・時間切れは「できない」) */
export async function probeWith(fmt: NativeFmt, loader: ProbeLoader, ms = NATIVE_IMG_PROBE_MS): Promise<ProbeResult> {
  if (!NATIVE_IMG_SAMPLES[fmt]) return { ok: false, why: '見本が無い' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([
      loader(sampleBlob(fmt)),
      new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('時間切れ')), ms); }),
    ]);
    return judgeProbe(r, NATIVE_IMG_SAMPLES[fmt]);
  } catch (e: any) {
    return { ok: false, why: '読めない (' + errorDetail(e, 80, 'decode の失敗') + ')' };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
/** ブラウザの <img> で読ませる (本番の loader) */
async function domProbeLoader(blob: Blob): Promise<ProbeLoad> {
  using tmp = blobUrl(blob);   // 【変更 0.1249】抜けるときに手放す (0.1248 までは finally で revokeObjectURL)
  const img = new Image();
  try {
    img.src = tmp.url;
    await img.decode();
    const width = img.naturalWidth, height = img.naturalHeight;
    let pixels: Uint8ClampedArray | null = null;
    try {
      const cv = document.createElement('canvas');
      cv.width = width; cv.height = height;
      const g = cv.getContext('2d', { willReadFrequently: true });
      if (g && width > 0 && height > 0) {
        g.drawImage(img, 0, 0);
        pixels = g.getImageData(0, 0, width, height).data;
      }
      cv.width = cv.height = 0;
    } catch (e) { pixels = null; ignored('画素を読めなければ大きさだけで決める', e); }
    return { width, height, pixels };
  } finally {
    img.removeAttribute('src');
  }
}

// ---- 振り分け ----
/** TIFF の 1 ページ目の諸元 (振り分けに使う分だけ) */
export interface TiffBrief { pages: number; width: number; height: number; ccitt: boolean; blocks: number }
export interface RouteInput {
  fmt: NativeFmt | null;
  forceSelf: boolean;        // 設定「画像は常に自前で表示する」
  browserOk: boolean;        // 判定の結果
  failed?: boolean;          // このファイルはブラウザで出せなかった
  pixels?: number;           // 分かれば画素数
  tiff?: TiffBrief | null;   // TIFF のとき (読めなければ null → 自前)
}
/** どちらの道で出すか (DOM を使わない。試験で振り分けを確かめる) */
export function decideRoute(i: RouteInput): ImgRoute {
  if (!i.fmt) return 'browser';                  // JPEG・PNG など、もともとブラウザに任せている形式
  if (!HAS_SELF[i.fmt]) return 'browser';       // HEIC・AVIF は自前の道が無い
  if (i.forceSelf || i.failed || !i.browserOk) return 'self';
  if (i.pixels !== undefined && i.pixels > NATIVE_IMG_PIXELS) return 'self';
  if (i.fmt === 'tiff') {
    const t = i.tiff;
    if (!t || t.pages !== 1) return 'self';     // 多ページは自前 (Safari は 2 ページ目以降を出せない)
    const px = t.width * t.height;
    if (!(px > 0) || px > TIFF_PANE_COLOR_MIN_PIXELS || px > TIFF_PIXELS) return 'self';   // 窓描きを使う大きさ
    if (t.ccitt && t.blocks <= TIFF_PANE_STRIPS) return 'self';   // 白黒の CCITT で窓描きを使うもの (shell/preview-strategies の TiffPane.wanted)
  }
  return 'browser';
}

// ---- 状態 (判定の Promise・ブラウザで失敗したファイル・どちらで出したか) ----
export interface ImgPlan { fmt: NativeFmt | null; route: ImgRoute }
export const NativeImg = {
  loader: domProbeLoader as ProbeLoader,       // 試験で差し替える
  probes: new Map<NativeFmt, Promise<ProbeResult>>(),
  results: new Map<NativeFmt, ProbeResult>(),
  failed: new WeakSet<Blob>(),
  shown: new WeakMap<Blob, ImgRoute>(),         // 主表示で使った道 (属性の欄に出す)
  /** 設定 (base/view-prefs の ImgSelf が差し替える)。true なら判定もせず全部自前 */
  forceSelf: (): boolean => false,

  /** その形式をブラウザが表示できるか (初めてのときだけ見本で確かめる) */
  probe(fmt: NativeFmt): Promise<ProbeResult> {
    let p = NativeImg.probes.get(fmt);
    if (!p) {
      p = probeWith(fmt, NativeImg.loader).then(r => { NativeImg.results.set(fmt, r); return r; });
      NativeImg.probes.set(fmt, p);
    }
    return p;
  },
  async browserCan(fmt: NativeFmt): Promise<boolean> { return (await NativeImg.probe(fmt)).ok; },
  /** 判定を忘れる (試験用) */
  reset() { NativeImg.probes.clear(); NativeImg.results.clear(); NativeImg.failed = new WeakSet(); NativeImg.shown = new WeakMap(); },

  /**
   * ファイルの形式と、どちらの道で出すかを決める。measure (画素数・TIFF の諸元を読む) は、ブラウザに任せられそうなときだけ呼ぶ。
   * 主表示・縮小画像・関連の帯は、みな formats/image/image-entry からここを通る。
   */
  async plan(file: Blob, name: string, measure?: (fmt: NativeFmt, file: Blob) => Promise<{ pixels?: number; tiff?: TiffBrief | null }>): Promise<ImgPlan> {
    // 【変更 0.886】先頭は NATIVE_SNIFF_BYTES (4 KB) まで見る。0.885 までは 64 バイトで切り、ftyp の互換の銘柄の avif が 64 バイト目より
    // 後ろにある AVIF を HEIC と見て、対応の判定と説明を誤った (0.802 の追加レビューの 0802-01)
    const fmt = sniffNativeFmt(new Uint8Array(await file.slice(0, NATIVE_SNIFF_BYTES).arrayBuffer()));
    if (!fmt) {
      // 中身で分からず、拡張子が自前の道のある形式なら、自前の道に任せる (そこで「中身が違う」理由を出す)
      const byName = nativeFmtOfName(name);
      return { fmt: byName, route: byName && HAS_SELF[byName] ? 'self' : 'browser' };
    }
    const forceSelf = NativeImg.forceSelf();
    if (!HAS_SELF[fmt]) {
      if (!forceSelf) void NativeImg.probe(fmt);   // HEIC・AVIF は判定だけ (一覧と、出せなかったときの説明に使う)
      return { fmt, route: 'browser' };
    }
    if (forceSelf || NativeImg.failed.has(file)) return { fmt, route: 'self' };
    const browserOk = await NativeImg.browserCan(fmt);
    let m: { pixels?: number; tiff?: TiffBrief | null } = {};
    if (browserOk && measure) {
      // 読めなければ自前の道に任せる (理由は自前の道が出す)
      try { m = await measure(fmt, file); } catch (e) { ignored('諸元を読めなければ自前に任せる', e); return { fmt, route: 'self' }; }
    }
    return { fmt, route: decideRoute({ fmt, forceSelf, browserOk, pixels: m.pixels, tiff: m.tiff }) };
  },
  /** ブラウザで出せなかった (onerror・decode の失敗・大きさ 0)。このファイルはこの先自前で出す */
  markFailed(file: Blob) { NativeImg.failed.add(file); },
  /** url をブラウザで展開できるか (<img> に入れる前に確かめる) */
  async decodes(url: string): Promise<boolean> {
    const pre = new Image();
    pre.src = url;
    try { await pre.decode(); return pre.naturalWidth > 0 && pre.naturalHeight > 0; }
    catch (e) { ignored('読めなければ自前に落とす', e); return false; }
    finally { pre.removeAttribute('src'); }
  },
  /** 設定の欄に出す判定の一覧 (まだ判定していない形式は「未判定」) */
  summary(): Array<{ fmt: NativeFmt; label: string; state: '対応' | '非対応' | '未判定'; why: string; self: boolean }> {
    return NATIVE_FMTS.map(fmt => {
      const r = NativeImg.results.get(fmt);
      return { fmt, label: NATIVE_FMT_LABEL[fmt], state: r ? (r.ok ? '対応' : '非対応') : '未判定', why: r ? r.why : '', self: HAS_SELF[fmt] };
    });
  },
  /** すべての形式を判定する (設定の「今すぐ確かめる」) */
  async probeAll() { await Promise.all(NATIVE_FMTS.map(f => NativeImg.probe(f))); },
};
