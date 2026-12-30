// @vitest-environment happy-dom
// 【追加 0.9834】Word 97-2003・6.0 / 95 の図 (PICF・OfficeArt の BLIP・Deflate の展開・DIB の頭) と浮動する図形 (FSPA・DggInfo) を
// rust/kernels/src/office/word/art.rs にした。0.9833 までの TypeScript (tests/unit/ref/doc-ts.ts・doc-art-ts.ts・dib-ts.ts に凍結) と比べる:
// (1) zlib の展開をブラウザの DecompressionStream と、(2) DIB の頭を乱数で、(3) 見本 (QD_DOC_SAMPLES = Apache POI の test-data/document など。
// リポジトリには入れない。無ければ tests/fixtures/poi-old) を読んで描いた HTML (画像の URL は中身の要約に置き換える) と、図と図形の表を壊したもの。
// 壊す回数は KERNELS_FUZZ (既定 300、QD_DOC_SAMPLES が無ければ 60)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import { readCfb, type Cfb } from '../../src/office-core/common/cfb';
import { readDoc, renderDoc } from '../../src/office-core/word/reader';
import { dibToBmp } from '../../src/office-core/common/dib';
import { takeResult, withKernels } from '../../src/common/wasm/kernels';
import { METAFILE_WMF_WRAP_BYTES } from '../../src/common/limits';
import type { OfficeUrls } from '../../src/office-core/common/prelude';
import * as Ref from './ref/doc-ts';
import { dibToBmp as refDib } from './ref/dib-ts';

let seed = 9834;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const rbytes = (n: number) => Uint8Array.from({ length: n }, () => rnd(256));

/** EMF の BLIP の記録 (OfficeArtBlipEMF) に data を入れたもの */
function emfBlip(data: Uint8Array, size: number, comp: number) {
  const b = new Uint8Array(8 + 16 + 34 + data.length);
  const dv = new DataView(b.buffer);
  dv.setUint16(0, 0x3D4 << 4, true); dv.setUint16(2, 0xF01A, true); dv.setUint32(4, b.length - 8, true);
  const h = 8 + 16;
  dv.setUint32(h, size, true); dv.setInt32(h + 20, 360 * 50 + 180, true); dv.setInt32(h + 24, -360 * 7 - 180, true);
  dv.setUint32(h + 28, data.length, true); b[h + 32] = comp;
  b.set(data, h + 34);
  return b;
}
function kernelBlip(b: Uint8Array) {
  let v: number[] = [], bytes = new Uint8Array(0);
  withKernels((k, put) => {
    const p = put(b);
    k.doc_art_blip(p.ptr, p.len, METAFILE_WMF_WRAP_BYTES);
    bytes = takeResult(k) as Uint8Array<ArrayBuffer>;
    v = [...new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0)];
    k.f64_free();
  });
  return { v: v.slice(0, 3), bytes: (v[3] ? b : bytes).subarray(v[4], v[4] + v[5]) };
}

describe('図の読みを Rust にした版が凍結した TypeScript と同じ', () => {
  test('Deflate (zlib の形) の展開がブラウザの DecompressionStream と同じ (壊れ・切れ・余り・上限)', async () => {
    for (let t = 0; t < 300; t++) {
      const n = rnd(4) === 0 ? rnd(40) : rnd(5000);
      const plain = rnd(2) ? rbytes(n) : Uint8Array.from({ length: n }, (_, i) => (i * 7) % (1 + rnd(5)));
      let z = new Uint8Array(zlib.deflateSync(plain, { level: rnd(10) }));
      const how = rnd(6);
      if (how === 1) { z = z.slice(); z[rnd(z.length)] ^= 1 << rnd(8); }
      else if (how === 2) z = z.slice(0, rnd(z.length));
      else if (how === 3) z = Uint8Array.from([...z, ...rbytes(1 + rnd(3))]);
      const size = rnd(3) === 0 ? 0 : rnd(3) === 0 ? rnd(n + 1) : n;
      const blip = emfBlip(z, size, 0);
      const k = kernelBlip(blip);
      // 後ろの余りは DecompressionStream が壊れとする (Node では片付けない拒否が残るので、凍結した版を呼ばずに札になることを見る)
      if (how === 3) { expect(k.v, '試し ' + t).toEqual([4, 0, 0]); continue; }
      const want = await Ref.inflateZlibBytes(z, Math.min(size || METAFILE_WMF_WRAP_BYTES, METAFILE_WMF_WRAP_BYTES));
      if (want) {
        expect(k.v, '試し ' + t).toEqual([2, 51, -7]);   // 幅・高さは JS の Math.round と同じ (50.5 → 51、-7.5 → -7)
        expect(Buffer.from(k.bytes).equals(Buffer.from(want)), '試し ' + t).toBe(true);
      } else expect(k.v, '試し ' + t).toEqual([4, 0, 0]);
    }
  });
  test('DIB に BMP の頭を付ける', () => {
    for (let t = 0; t < 2000; t++) {
      const d = rbytes(rnd(3) ? 40 + rnd(80) : rnd(45));
      if (rnd(2)) { d[14] = [1, 4, 8, 16, 24, 32][rnd(6)]; d[15] = 0; }
      if (rnd(2)) d.fill(0, 32, Math.min(36, d.length));
      if (rnd(3) === 0 && d.length >= 40) { d.set([40, 0, 0, 0], 0); d.set([3, 0, 0, 0], 16); }
      expect([...dibToBmp(d)]).toEqual([...refDib(d)]);
    }
  });

  const POI = path.resolve(__dirname, '../fixtures/poi-old');
  const dir = process.env.QD_DOC_SAMPLES || (fs.existsSync(POI) ? POI : '');
  const tries = Number(process.env.KERNELS_FUZZ || (process.env.QD_DOC_SAMPLES ? 300 : 60));
  /** 読んで描いた HTML (画像の URL は中身の要約に)。読めなければ例外の種類 */
  const draw = async (read: () => unknown, render: typeof renderDoc) => {
    let m: unknown;
    try { m = read(); } catch (e) { return '例外: ' + (e as Error).constructor.name; }
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((x: Blob | MediaSource) => { blobs.push(x as Blob); return 'blob:' + blobs.length + '#'; });
    const host = document.createElement('div');
    try { await render(m as Parameters<typeof renderDoc>[0], host, [] as OfficeUrls); } catch (e) { vi.restoreAllMocks(); return '描けない: ' + (e as Error).constructor.name; }
    vi.restoreAllMocks();
    // 【追加 0.13011】図の切り取り・明るさなど (凍結した TypeScript には無い) は外して比べる
    for (const img of host.querySelectorAll<HTMLImageElement>('img')) {
      const box = img.parentElement!;
      if (box.tagName === 'SPAN' && box.style.overflow === 'hidden' && box.style.display === 'inline-block') {
        for (const k of ['max-width', 'margin', 'vertical-align']) img.style.removeProperty(k);
        box.replaceWith(img);
      }
      img.style.removeProperty('filter');
      if (img.hasAttribute('style') && !img.getAttribute('style')) img.removeAttribute('style');
    }
    // 【追加】タブ位置に合わせる箱 (凍結した TypeScript には無い) は、もとのタブの字に戻して比べる
    for (const t of host.querySelectorAll('.ofd-tab')) t.replaceWith('\t');
    for (const x of host.querySelectorAll('.ofd-docshape')) x.remove();   // 【追加】画像の無い塗った図形 (水平線)
    const sums = await Promise.all(blobs.map(async b => b.type + ':' + createHash('sha1').update(new Uint8Array(await b.arrayBuffer())).digest('hex').slice(0, 12)));
    return host.innerHTML.replace(/blob:(\d+)#/g, (_, i) => sums[Number(i) - 1]);
  };
  const withStreams = (cfb: Cfb, map: Record<string, Uint8Array>): Cfb => {
    const o = Object.create(cfb) as Cfb;
    o.stream = (n: string) => map[n] ?? cfb.stream(n);
    return o;
  };
  const same = async (cfb: Cfb, what: string) => {
    const a = await draw(() => readDoc(cfb), renderDoc);
    const b = await draw(() => Ref.readDoc(cfb), Ref.renderDoc as typeof renderDoc);
    expect(a, what).toBe(b);
    return a;
  };

  test.skipIf(!dir)('見本の文書を描いたものと、図・図形の表を壊したもの', async () => {
    const docs: { name: string; cfb: Cfb; pics: number[] }[] = [];
    let imgs = 0;
    for (const f of fs.readdirSync(dir!).filter(x => /\.doc$/i.test(x)).sort()) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir!, f)));
      let cfb: Cfb; try { cfb = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); } catch { continue; }
      const wd = cfb.stream('WordDocument');
      if (!wd || wd.length < 0x200 || new DataView(wd.buffer, wd.byteOffset).getUint16(2, true) < 100) continue;
      const html = await same(cfb, f);
      imgs += (html.match(/<img/g) || []).length;
      const pics: number[] = [];
      try { for (const bl of Ref.readDoc(cfb).blocks) for (const p of bl.para ? [bl.para] : (bl.cells || []).flat()) for (const it of p.items) if (it.pic !== undefined) pics.push(it.pic); } catch { /* 読めない文書 */ }
      docs.push({ name: f, cfb, pics });
    }
    expect(docs.length).toBeGreaterThan(0);
    expect(imgs).toBeGreaterThan(0);
    const withPics = docs.filter(d => d.pics.length && (d.cfb.stream('Data') || new DataView(d.cfb.stream('WordDocument')!.buffer).getUint16(2, true) < 0xC1));
    const withArt = docs.filter(d => d.cfb.stream('1Table') || d.cfb.stream('0Table'));
    for (let t = 0; t < tries; t++) {
      if (rnd(2) && withPics.length) {   // 本文の図の辺りを壊す
        const d = withPics[rnd(withPics.length)];
        const name = d.cfb.stream('Data') ? 'Data' : 'WordDocument';
        const s = d.cfb.stream(name)!.slice();
        const at = d.pics[rnd(d.pics.length)];
        for (let q = 1 + rnd(4); q > 0; q--) { const o = at + rnd(rnd(2) ? 80 : 400); if (o < s.length) s[o] = rnd(3) ? rnd(256) : [0, 0xFF, 0x0F][rnd(3)]; }
        await same(withStreams(d.cfb, { [name]: s }), d.name + ' の図を壊した ' + t);
      } else if (withArt.length) {   // 浮動する図形の表 (FSPA・DggInfo) を壊す
        const d = withArt[rnd(withArt.length)];
        const wd = d.cfb.stream('WordDocument')!;
        const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
        const csw = dv.getUint16(32, true), lw = 34 + csw * 2 + 2, fl = lw + dv.getUint16(lw - 2, true) * 4 + 2;
        const tname = dv.getUint16(10, true) & 0x0200 ? '1Table' : '0Table';
        const tbl = d.cfb.stream(tname)!.slice();
        const i = rnd(2) ? 40 : 50;
        const fc = dv.getUint32(fl + i * 8, true), lcb = dv.getUint32(fl + i * 8 + 4, true);
        if (!lcb || fc + lcb > tbl.length) { await same(d.cfb, d.name); continue; }
        for (let q = 1 + rnd(6); q > 0; q--) tbl[fc + rnd(lcb)] = rnd(3) ? rnd(256) : [0, 0xFF, 0xF0][rnd(3)];
        await same(withStreams(d.cfb, { [tname]: tbl }), d.name + ' の図形の表を壊した ' + t);
      }
    }
  }, 600_000);
});
