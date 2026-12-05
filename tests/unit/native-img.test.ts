// 【追加 0.802】画像をブラウザに任せるか自前で出すか (src/app/formats/image/native-img.ts・formats/image/image-entry.ts) の試験。
//   ・見本: 埋め込んだ見本が tests/fixtures の元のファイルと同じで、合わせて 10 KB 以内。中身で形式を見分けられる。
//     JPEG XL・JPEG XR の見本は自前の部品で復号しても判定に通る (見本の式どおり)。TIFF の見本は 1 ページ 32 × 24。
//   ・判定: decode を差し替えて、成功・失敗 (例外)・時間切れ・大きさ違い・色違い (回した絵) を確かめる。結果は形式ごとに 1 度だけ。
//   ・振り分け: 設定オン・オフ、多ページの TIFF、窓描きの大きさを超える TIFF、白黒の CCITT、画素数の上限、
//     ブラウザで失敗したファイルの自前への切り替え、HEIC・AVIF (自前の道が無い) はいつもブラウザ。
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { decodeJxlJxr } from '../../src/app/formats/image/jxl-jxr';
import { measureImage } from '../../src/app/formats/image/image-entry';
import { NATIVE_FMTS, NativeImg, decideRoute, judgeProbe, nativeFmtOfName, probeWith, sampleBlob, sniffNativeFmt,
  type NativeFmt, type ProbeLoad, type RouteInput } from '../../src/app/formats/image/native-img';
import { NATIVE_IMG_SAMPLES, nativeImgSampleRgb } from '../../src/app/formats/image/native-img-samples';
import { NATIVE_IMG_PIXELS, TIFF_PANE_COLOR_MIN_PIXELS, TIFF_PANE_STRIPS } from '../../src/common/limits';

const fx = path.join(__dirname, '..', 'fixtures');
const b64bytes = (fmt: NativeFmt) => new Uint8Array(Buffer.from(NATIVE_IMG_SAMPLES[fmt].b64, 'base64'));
const ORIGIN: Record<NativeFmt, string> = {
  jxl: 'jxl-jxr/lossless.jxl', heic: 'native-img/sample.heic', avif: 'native-img/sample.avif',
  tiff: 'native-img/sample.tif', jxr: 'native-img/sample.jxr', jp2: 'native-img/lossless.jp2',
};
/** 見本の式どおりの画素 (rot180 なら 180 度回した絵) */
function goodLoad(fmt: NativeFmt, opt: { rot180?: boolean; w?: number; h?: number } = {}): ProbeLoad {
  const W = opt.w || NATIVE_IMG_SAMPLES[fmt].width, H = opt.h || NATIVE_IMG_SAMPLES[fmt].height;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = opt.rot180 ? nativeImgSampleRgb(W - 1 - x, H - 1 - y) : nativeImgSampleRgb(x, y);
    px.set([r, g, b, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, pixels: px };
}
const fmtOfBlob = async (b: Blob): Promise<NativeFmt> => sniffNativeFmt(new Uint8Array(await b.arrayBuffer())) as NativeFmt;

let procType: unknown;
beforeAll(() => { procType = (process as any).type; (process as any).type = 'renderer'; });   // jxrlib の接続部 (formats/image/jxl-jxr の試験と同じ)
afterAll(() => { (process as any).type = procType; });
beforeEach(() => { NativeImg.reset(); NativeImg.forceSelf = () => false; });

describe('見本', () => {
  // 【変更 0.910】見本はリポジトリに入れない。手元で作ってあるときだけ試す
  test.skipIf(!fs.existsSync(path.join(fx, 'native-img', 'sample.heic')) || !fs.existsSync(path.join(fx, 'jxl-jxr')))('埋め込んだ見本は tests/fixtures の元のファイルと同じで、合わせて 10 KB 以内', () => {
    let total = 0;
    for (const fmt of NATIVE_FMTS) {
      const u8 = b64bytes(fmt);
      expect(Buffer.from(u8).equals(fs.readFileSync(path.join(fx, ORIGIN[fmt]))), fmt).toBe(true);
      total += u8.length;
    }
    expect(total).toBeLessThan(10 * 1024);
  });
  test('見本は中身で形式を見分けられる', async () => {
    for (const fmt of NATIVE_FMTS) expect(await fmtOfBlob(sampleBlob(fmt))).toBe(fmt);
  });
  test('JPEG XL・JPEG XR の見本を自前の部品で復号すると、判定に通る (見本の式どおり)', async () => {
    for (const fmt of ['jxl', 'jxr'] as NativeFmt[]) {
      const img = await decodeJxlJxr(sampleBlob(fmt));
      const r = judgeProbe({ width: img.width, height: img.height, pixels: img.rgba }, NATIVE_IMG_SAMPLES[fmt]);
      expect(r.ok, fmt + ': ' + r.why).toBe(true);
    }
  });
  test('TIFF の見本は 1 ページ 32 × 24 (measureImage)', async () => {
    const m = await measureImage('tiff', sampleBlob('tiff'));
    expect(m.tiff).toMatchObject({ pages: 1, width: 32, height: 24, ccitt: false });
    expect(m.pixels).toBe(32 * 24);
  });
});

describe('中身での見分け', () => {
  const ftyp = (major: string, ...compat: string[]) => {
    const s = major + '\0\0\0\0' + compat.join('');
    const u8 = new Uint8Array(8 + s.length);
    new DataView(u8.buffer).setUint32(0, u8.length);
    u8.set(Buffer.from('ftyp' + s, 'latin1'), 4);
    return u8;
  };
  test('HEIC・AVIF は ftyp の銘柄で分ける (mif1 でも avif が並べば AVIF)', () => {
    expect(sniffNativeFmt(ftyp('heic', 'mif1', 'heic'))).toBe('heic');
    expect(sniffNativeFmt(ftyp('mif1', 'mif1', 'heic'))).toBe('heic');
    expect(sniffNativeFmt(ftyp('avif', 'mif1', 'avif'))).toBe('avif');
    expect(sniffNativeFmt(ftyp('mif1', 'mif1', 'avif', 'miaf'))).toBe('avif');
    expect(sniffNativeFmt(ftyp('isom', 'mp41'))).toBeNull();   // 動画 (MP4)
  });
  test('JPEG・PNG・短いものは対象外。JPEG XR を TIFF と取り違えない', () => {
    expect(sniffNativeFmt(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]))).toBeNull();
    expect(sniffNativeFmt(new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))).toBeNull();
    expect(sniffNativeFmt(new Uint8Array([0x49, 0x49]))).toBeNull();
    expect(sniffNativeFmt(new Uint8Array([0x49, 0x49, 0xBC, 0x01, 8, 0, 0, 0]))).toBe('jxr');
    expect(sniffNativeFmt(new Uint8Array([0x4D, 0x4D, 0x00, 0x2A, 0, 0, 0, 8]))).toBe('tiff');
    expect(sniffNativeFmt(new Uint8Array([0x49, 0x49, 0x2B, 0x00, 8, 0, 0, 0]))).toBe('tiff');   // BigTIFF
    expect(sniffNativeFmt(new Uint8Array([0xFF, 0x4F, 0xFF, 0x51]))).toBe('jp2');   // J2K のコードストリーム
  });
  test('拡張子からの見当', () => {
    expect(nativeFmtOfName('a.TIF')).toBe('tiff');
    expect(nativeFmtOfName('a.hif')).toBe('heic');
    expect(nativeFmtOfName('a.wdp')).toBe('jxr');
    expect(nativeFmtOfName('a.j2c')).toBe('jp2');
    expect(nativeFmtOfName('a.jpg')).toBeNull();
  });
});

describe('判定 (decode の差し替え)', () => {
  test('成功: 大きさ・色・向きが見本どおり', async () => {
    for (const fmt of NATIVE_FMTS) expect((await probeWith(fmt, async b => goodLoad(await fmtOfBlob(b)))).ok).toBe(true);
  });
  test('失敗: decode が投げる・時間切れ', async () => {
    const r1 = await probeWith('jxl', async () => { throw new Error('EncodingError'); });
    expect(r1).toMatchObject({ ok: false });
    expect(r1.why).toContain('EncodingError');
    const r2 = await probeWith('jxl', () => new Promise<ProbeLoad>(() => {}), 20);
    expect(r2).toMatchObject({ ok: false });
    expect(r2.why).toContain('時間切れ');
  });
  test('大きさ違い・大きさ 0 は非対応', async () => {
    expect((await probeWith('tiff', async () => goodLoad('tiff', { w: 16, h: 16 }))).ok).toBe(false);
    expect((await probeWith('tiff', async () => ({ width: 0, height: 0, pixels: null }))).ok).toBe(false);
  });
  test('色違い (180 度回った絵・色が抜けた絵) は非対応', async () => {
    const r = await probeWith('heic', async () => goodLoad('heic', { rot180: true }));
    expect(r.ok).toBe(false);
    expect(r.why).toContain('左上');
    const gray = goodLoad('avif');
    for (let i = 0; i < gray.pixels!.length; i += 4) gray.pixels![i] = gray.pixels![i + 1] = gray.pixels![i + 2] = 128;
    expect((await probeWith('avif', async () => gray)).ok).toBe(false);
  });
  test('画素を読めなければ大きさだけで決める', async () => {
    const r = await probeWith('jp2', async () => ({ width: 32, height: 24, pixels: null }));
    expect(r.ok).toBe(true);
    expect(r.why).toContain('大きさだけ');
  });
  test('形式ごとに 1 度だけ判定する (Promise を覚える)', async () => {
    let calls = 0;
    NativeImg.loader = async b => { calls++; return goodLoad(await fmtOfBlob(b)); };
    await Promise.all([NativeImg.probe('jxl'), NativeImg.probe('jxl'), NativeImg.browserCan('jxl')]);
    await NativeImg.probe('jxl');
    expect(calls).toBe(1);
    await NativeImg.probe('tiff');
    expect(calls).toBe(2);
    expect(NativeImg.summary().find(s => s.fmt === 'jxl')!.state).toBe('対応');
    expect(NativeImg.summary().find(s => s.fmt === 'jxr')!.state).toBe('未判定');
  });
});

describe('振り分け (decideRoute)', () => {
  const base: RouteInput = { fmt: 'jxl', forceSelf: false, browserOk: true };
  const tiff1 = { pages: 1, width: 2000, height: 1500, ccitt: false, blocks: 10 };
  test('設定オン・判定で非対応・ブラウザで失敗したファイルは自前', () => {
    expect(decideRoute(base)).toBe('browser');
    expect(decideRoute({ ...base, forceSelf: true })).toBe('self');
    expect(decideRoute({ ...base, browserOk: false })).toBe('self');
    expect(decideRoute({ ...base, failed: true })).toBe('self');
  });
  test('HEIC・AVIF (自前の道が無い)・対象外の形式はいつもブラウザ', () => {
    expect(decideRoute({ fmt: 'heic', forceSelf: true, browserOk: false })).toBe('browser');
    expect(decideRoute({ fmt: 'avif', forceSelf: false, browserOk: false })).toBe('browser');
    expect(decideRoute({ fmt: null, forceSelf: true, browserOk: false })).toBe('browser');
  });
  test('画素数が上限を超えるものは自前', () => {
    expect(decideRoute({ ...base, pixels: NATIVE_IMG_PIXELS })).toBe('browser');
    expect(decideRoute({ ...base, pixels: NATIVE_IMG_PIXELS + 1 })).toBe('self');
  });
  test('TIFF: 1 ページで窓描きを使わない大きさだけブラウザ', () => {
    const t = { ...base, fmt: 'tiff' as NativeFmt };
    expect(decideRoute({ ...t, tiff: tiff1 })).toBe('browser');
    expect(decideRoute({ ...t, tiff: { ...tiff1, pages: 3 } })).toBe('self');              // 多ページ
    expect(decideRoute({ ...t, tiff: null })).toBe('self');                                // 諸元を読めない
    expect(decideRoute({ ...t, tiff: { ...tiff1, width: 8000, height: Math.ceil(TIFF_PANE_COLOR_MIN_PIXELS / 8000) + 1 } })).toBe('self');   // 窓描きの大きさ
    expect(decideRoute({ ...t, tiff: { ...tiff1, ccitt: true, blocks: TIFF_PANE_STRIPS } })).toBe('self');        // 白黒で窓描き
    expect(decideRoute({ ...t, tiff: { ...tiff1, ccitt: true, blocks: TIFF_PANE_STRIPS + 1 } })).toBe('browser');  // 細かいストリップの小さな白黒
  });
});

describe('入口 (NativeImg.plan)', () => {
  const okLoader = async (b: Blob) => goodLoad(await fmtOfBlob(b));
  test('設定オンなら判定もせずに自前 (HEIC はブラウザ)', async () => {
    let calls = 0;
    NativeImg.loader = async b => { calls++; return okLoader(b); };
    NativeImg.forceSelf = () => true;
    expect(await NativeImg.plan(sampleBlob('jxl'), 'a.jxl')).toEqual({ fmt: 'jxl', route: 'self' });
    expect(await NativeImg.plan(sampleBlob('heic'), 'a.heic')).toEqual({ fmt: 'heic', route: 'browser' });
    expect(calls).toBe(0);
  });
  test('設定オフ: 対応ならブラウザ、非対応なら自前', async () => {
    NativeImg.loader = async b => ((await fmtOfBlob(b)) === 'jxl' ? okLoader(b) : Promise.reject(new Error('no')));
    expect((await NativeImg.plan(sampleBlob('jxl'), 'a.jxl', measureImage)).route).toBe('browser');
    expect((await NativeImg.plan(sampleBlob('jxr'), 'a.jxr', measureImage)).route).toBe('self');
  });
  test.skipIf(!fs.existsSync(path.join(fx, 'tiff-pdf')))('TIFF: 見本 (1 ページ) はブラウザ、多ページの見本は自前', async () => {   // 【変更 0.910】見本が無ければ飛ばす
    NativeImg.loader = okLoader;
    expect((await NativeImg.plan(sampleBlob('tiff'), 'a.tif', measureImage)).route).toBe('browser');
    const multi = new Blob([fs.readFileSync(path.join(fx, 'tiff-pdf', 'g4-pages3.tif'))]);
    expect(await NativeImg.plan(multi, 'p.tif', measureImage)).toEqual({ fmt: 'tiff', route: 'self' });
    expect((await NativeImg.plan(sampleBlob('tiff'), 'a.tif')).route).toBe('self');   // 諸元を読まないなら自前
  });
  test('ブラウザで出せなかったファイルは、その後も自前 (ほかのファイルはブラウザのまま)', async () => {
    NativeImg.loader = okLoader;
    const a = sampleBlob('jp2'), b = sampleBlob('jp2');
    expect((await NativeImg.plan(a, 'a.jp2', measureImage)).route).toBe('browser');
    NativeImg.markFailed(a);
    expect((await NativeImg.plan(a, 'a.jp2', measureImage)).route).toBe('self');
    expect((await NativeImg.plan(b, 'b.jp2', measureImage)).route).toBe('browser');
  });
  test('諸元を読めない (壊れた) ファイルは自前の道に任せる', async () => {
    NativeImg.loader = okLoader;
    const broken = new Blob([new Uint8Array([0x49, 0x49, 0x2A, 0x00, 0xFF, 0xFF, 0xFF, 0x7F])]);
    expect((await NativeImg.plan(broken, 'x.tif', measureImage)).route).toBe('self');
  });
  test('拡張子は JPEG XL でも中身が違えば、自前の道 (理由を出す) へ。JPEG は対象外', async () => {
    const png = new Blob([new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])]);
    expect(await NativeImg.plan(png, 'fake.jxl')).toEqual({ fmt: 'jxl', route: 'self' });
    expect(await NativeImg.plan(png, 'photo.jpg')).toEqual({ fmt: null, route: 'browser' });
  });
});
