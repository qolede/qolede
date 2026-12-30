// 【追加 0.1031】JWW の画像 (G3)。「^@BM」の文字を画像の枠に替え、版 700 の同梱画像を結び付ける。ezjww (MIT) の読み方と同じ。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { JwwReader as RefJww } from './ref/jww-9851-ts';   // 【追加 0.10021】画像の文字の読みは部品 (jww_image.rs) に移した。決まりは凍結した前の TypeScript で確かめる
import { CadPolyline, CadText } from '../../src/cad-engine/common/model';
import { SxfRasterView } from '../../src/app/formats/cad/sxf-raster';
import { ascii, base, buf, cs, d, dw, header, line, newClass, text, w } from './jww-make';

const BMP = [0x42, 0x4d, 1, 2, 3, 4, 5, 6, 7, 8];
/** 線 1 本と文字いくつか、部分図なし、そのあとに同梱画像の一覧 (版 700) */
function drawing(texts: number[][], opt: { version?: number; images?: Array<[string, number[]]>; tail?: number[]; blocks?: number[] } = {}) {
  const b = [...header(opt.version ?? 700), ...w(1 + texts.length), ...newClass('CDataSen'), ...line(0, 0, 100, 100)];
  texts.forEach((t, i) => b.push(...(i === 0 ? newClass('CDataMoji') : w(0x8003)), ...t));   // CDataSen 1、線 2、CDataMoji 3
  b.push(...(opt.blocks ?? w(0)));
  if (opt.images) {
    b.push(...dw(opt.images.length));
    for (const [name, data] of opt.images) b.push(...cs(ascii(name)), ...dw(data.length), ...data);
  }
  if (opt.tail) b.push(...opt.tail);
  return buf(b);
}
const all = (doc: any) => [...(doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities)];
const frames = (doc: any) => all(doc).filter((e: any) => e instanceof CadPolyline && e.properties().rasterIdx !== undefined);
const pts = (e: any) => e.vertices().map((v: any) => [Math.round(v.point.x * 1e6) / 1e6, Math.round(v.point.y * 1e6) / 1e6]);

describe('G3 画像 (^@BM) と同梱画像の一覧', () => {
  test('同梱の画像 (%temp%、.gz) を枠に替え、中身を結び付ける', async () => {
    const gz = Array.from(zlib.gzipSync(Uint8Array.from(BMP)));
    const doc: any = await JwwReader.parse(drawing([text(ascii('^@BM%temp%photo.bmp,24,14,0,0,1,0,255,255,255'), { x: 10, y: 20 })], { images: [['photo.bmp.gz', gz]] }));
    expect(all(doc).some((e: any) => e instanceof CadText)).toBe(false);
    const f = frames(doc);
    expect(f.length).toBe(1);
    expect(pts(f[0])).toEqual([[10, 20], [10, 34], [34, 34], [34, 20]]);   // 左下・左上・右上・右下
    expect(f[0].closed()).toBe(true);
    expect(f[0].properties().color.toHex().toLowerCase()).toBe('#0000ff');
    const r = doc._sxfRasters[0];
    expect(r).toMatchObject({ file: 'photo.bmp', embedded: true, packed: true, name: '%temp%photo.bmp' });
    expect(Array.from(r.data)).toEqual(gz);
    expect(r.data.buffer.byteLength).toBe(gz.length);   // 図面の全体を抱えない (Worker から渡すため)
  });
  test('文字の角度で回す (90°: 左下を軸に左へ回る)', async () => {
    const doc: any = await JwwReader.parse(drawing([text(ascii('^@BM%temp%a.bmp,24,14'), { x: 10, y: 20, rot: 90 })], { images: [['a.bmp', BMP]] }));
    expect(pts(frames(doc)[0])).toEqual([[10, 20], [-4, 20], [-4, 44], [10, 44]]);
    expect(doc._sxfRasters[0].packed).toBe(false);
  });
  test('同梱でない画像は、ファイル名だけを覚えて同じフォルダから探す', async () => {
    const doc: any = await JwwReader.parse(drawing([text(ascii('^@BMC:\\img\\Site.JPG,10,5,0,0,1,0,255,255,255'))]));
    expect(doc._sxfRasters).toEqual([{ figId: '', name: 'C:\\img\\Site.JPG', file: 'Site.JPG', fitAspect: true }]);
  });
  test('同梱の一覧に無い %temp% の画像は、中身なし (青い枠のまま)', async () => {
    const doc: any = await JwwReader.parse(drawing([text(ascii('^@BM%TEMP%none.bmp,10,5'))], { images: [] }));
    expect(doc._sxfRasters[0]).toMatchObject({ file: 'none.bmp', embedded: true });
    expect(doc._sxfRasters[0].data).toBeUndefined();
  });
  test('ほかの ^@ の文字と、幅・高さの読めない ^@BM は描かない。普通の文字は残す', async () => {
    const doc: any = await JwwReader.parse(drawing([text(ascii('^@XX1')), text(ascii('^@BMx.bmp,abc,5')), text(ascii('ABC'))]));
    const ts = all(doc).filter((e: any) => e instanceof CadText);
    expect(ts.map((t: any) => t.text())).toEqual(['ABC']);
    expect(doc._sxfRasters).toBeUndefined();
  });
  test('版 700 より前は、後ろに何があっても画像の一覧として読まない', async () => {
    const doc: any = await JwwReader.parse(drawing([text(ascii('^@BM%temp%a.bmp,24,14'))], { version: 600, images: [['a.bmp', BMP]] }));
    expect(doc._sxfRasters[0].data).toBeUndefined();
  });
  test('途中で切れた画像の一覧は、読めた分を使う (図面は開く)', async () => {
    const t = [text(ascii('^@BM%temp%a.bmp,1,1')), text(ascii('^@BM%temp%b.bmp,1,1'))];
    const b = new Uint8Array(drawing(t, { images: [['a.bmp', BMP], ['b.bmp', BMP]] }));
    const doc: any = await JwwReader.parse(b.slice(0, b.length - 4).buffer);
    expect(doc._sxfRasters.map((r: any) => !!r.data)).toEqual([true, false]);
  });
  test('部分図の中の画像も枠に替える', async () => {
    const blocks = [...w(1), ...newClass('CDataList'), ...base(), ...dw(1), ...dw(0), ...dw(0), ...cs(ascii('IMG')), ...w(1), ...w(0x8003), ...text(ascii('^@BM%temp%a.bmp,5,5'))];
    // 一覧の文字 (CDataMoji 3) を使い回す: CDataList 5、部分図 6、文字 7
    const doc: any = await JwwReader.parse(drawing([text(ascii('X'))], { blocks, images: [['a.bmp', BMP]] }));
    const be = doc._blocks.IMG.entities();
    expect(be.length).toBe(1);
    expect(be[0]).toBeInstanceOf(CadPolyline);
    expect(be[0].properties().rasterIdx).toBe(0);
    expect(doc._blocks.BLOCK_1.entities()).toBe(be);
    expect(doc._sxfRasters.length).toBe(1);
    expect(Array.from(doc._sxfRasters[0].data)).toEqual(BMP);
  });
  test('画像を置く文字の読み方', () => {
    expect(RefJww.parseImageText('^@BM%temp%a.bmp,24.5,14,0,0,1,0,255,255,255')).toEqual({ path: '%temp%a.bmp', width: 24.5, height: 14, extra: ['0', '0', '1', '0', '255', '255', '255'] });
    expect(RefJww.parseImageText('^@BMa.bmp,24')).toBeNull();
    expect(RefJww.parseImageText('^@BM,1,1')).toBeNull();
    expect(RefJww.parseImageText('^@BMbroken.bmp,0,10')).toBeNull();
    expect(RefJww.parseImageText('BMa.bmp,1,1')).toBeNull();
    expect(RefJww.imageKey('C:\\tmp\\Photo.BMP.gz')).toBe('photo.bmp');
  });
});

describe('同梱画像の展開と形式の見分け (app の formats/cad/sxf-raster)', () => {
  const bytes = async (b: Blob) => Array.from(new Uint8Array(await b.arrayBuffer()));
  test('gzip・zlib は展開し、どちらでもなければそのまま', async () => {
    expect(await bytes(await SxfRasterView.unpack(new Uint8Array(zlib.gzipSync(Uint8Array.from(BMP))), true))).toEqual(BMP);
    expect(await bytes(await SxfRasterView.unpack(new Uint8Array(zlib.deflateSync(Uint8Array.from(BMP))), true))).toEqual(BMP);
    expect(await bytes(await SxfRasterView.unpack(Uint8Array.from(BMP), false))).toEqual(BMP);
    await expect(SxfRasterView.unpack(Uint8Array.from([1, 2, 3, 4]), true)).rejects.toThrow();
  });
  test('BMP・PNG・GIF も見分ける', () => {
    expect(SxfRasterView.kindOf(Uint8Array.from([0x42, 0x4d, 0, 0]))).toBe('bmp');
    expect(SxfRasterView.kindOf(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBe('png');
    expect(SxfRasterView.kindOf(Uint8Array.from([0x47, 0x49, 0x46, 0x38]))).toBe('gif');
    expect(SxfRasterView.kindOf(Uint8Array.from([0, 0, 0, 0]))).toBe('');
  });
});

const CG = path.resolve(__dirname, '../fixtures/cgts');
describe.skipIf(!fs.existsSync(path.join(CG, 'jww/golden_entities_full.jww')))('cad-geometry-test-suite の JWW (画像)', () => {
  test('golden_entities_full.jww: ^@BM の文字は画像の枠になり、文字としては描かない', async () => {
    const b = fs.readFileSync(path.join(CG, 'jww/golden_entities_full.jww'));
    const doc: any = await JwwReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    expect(all(doc).some((e: any) => e instanceof CadText && e.text().startsWith('^@'))).toBe(false);
    expect(doc._sxfRasters.map((r: any) => r.file)).toEqual(['layout_photo.bmp']);
    const f = frames(doc);
    expect(f.length).toBe(1);
    const xs = pts(f[0]).map((p: number[]) => p[0]), ys = pts(f[0]).map((p: number[]) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(24, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(14, 6);
  });
});
