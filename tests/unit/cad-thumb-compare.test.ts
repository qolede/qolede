// 【追加 0.4402】DWG・DXF の縮小画像 (保存したアプリが描いた絵) と Qolede が読んだ図形を見比べる、開発用の確かめ。
//   QD_THUMB_COMPARE に見本のフォルダー (カンマ区切り、下のフォルダーも) を渡したときだけ走る。npm run thumb-compare
//   結果は QD_THUMB_OUT (既定は tmp の qolede-thumb-compare) に:
//     比較.tsv … ファイル・版・画像の形・大きさ・選んだ範囲・F 値・recall (縮小画像の線のうち Qolede の線の近くにある割合)・precision
//     png/*.png … recall の低い順に QD_THUMB_PNG 個 (既定 60)。左が縮小画像、右が重ね (黒 = 両方、赤 = 縮小画像だけ、青 = Qolede だけ)
//   recall が低いものは、Qolede が描いていない図形があるか、縮小画像が保存時の一部の画面か。右の絵を見て確かめる
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import { DwgReader, DxfReader, ParseWarn } from '../../src/cad-engine/index';
import { dibToRgba, readDwgThumb, readDxfThumb, type ThumbRgba } from '../../src/cad-engine/common/thumb';
import { compareWithThumb, dxfActiveView } from '../../src/cad-engine/common/thumb-compare';

const dirs = (process.env.QD_THUMB_COMPARE || '').split(',').filter(Boolean);
const OUT = process.env.QD_THUMB_OUT || path.join(os.tmpdir(), 'qolede-thumb-compare');
const NPNG = Number(process.env.QD_THUMB_PNG || 60);
const MAX_BYTES = 50 << 20;

function list(d: string, out: string[]) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) list(p, out);
    else if (/\.(dwg|dxf)$/i.test(e.name)) out.push(p);
  }
  return out;
}

function pngToRgba(b: Uint8Array): ThumbRgba {
  const p = PNG.sync.read(Buffer.from(b));
  return { width: p.width, height: p.height, rgba: new Uint8ClampedArray(p.data) };
}

/** 左に縮小画像、右に重ねの絵 */
function sideBySide(t: ThumbRgba, mask: Uint8Array, raster: Uint8Array): Buffer {
  const W = t.width, H = t.height, png = new PNG({ width: W * 2 + 8, height: H });
  png.data.fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, s = i * 4, l = (y * png.width + x) * 4, r = (y * png.width + W + 8 + x) * 4;
    png.data[l] = t.rgba[s]; png.data[l + 1] = t.rgba[s + 1]; png.data[l + 2] = t.rgba[s + 2]; png.data[l + 3] = 255;
    const c = mask[i] && raster[i] ? [0, 0, 0] : mask[i] ? [230, 0, 0] : raster[i] ? [0, 90, 255] : [255, 255, 255];
    png.data[r] = c[0]; png.data[r + 1] = c[1]; png.data[r + 2] = c[2]; png.data[r + 3] = 255;
  }
  return PNG.sync.write(png);
}

test.skipIf(!dirs.length)('縮小画像と Qolede の図形を見比べる (QD_THUMB_COMPARE)', async () => {
  const files = dirs.flatMap(d => list(d, []));
  fs.rmSync(path.join(OUT, 'png'), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'png'), { recursive: true });
  const rows: string[] = ['ファイル\t版\t画像\t大きさ\t範囲\tF\trecall\tprecision\t図形\t候補'];
  const shots: { recall: number; name: string; buf: () => Buffer }[] = [];
  let done = 0;
  for (const f of files) {
    const u8 = new Uint8Array(fs.readFileSync(f));
    if (u8.length > MAX_BYTES) { rows.push(`${f}\t\t\t\t大きいので飛ばす`); continue; }
    const read = async (s: number, e: number) => u8.slice(s, e);
    const isDwg = /\.dwg$/i.test(f);
    const ver = isDwg ? String.fromCharCode(...u8.subarray(0, 6)) : (u8[0] === 0x41 ? 'binary' : 'text');
    const raw = isDwg ? await readDwgThumb(read, u8.length) : await readDxfThumb(read, u8.length);
    if (!raw) { rows.push(`${f}\t${ver}\tなし`); continue; }
    let t: ThumbRgba | null;
    try { t = raw.kind === 'png' ? pngToRgba(raw.bytes) : dibToRgba(raw.bytes); } catch { t = null; }
    if (!t) { rows.push(`${f}\t${ver}\t${raw.kind}\t\t読めない画像`); continue; }
    let doc: any;
    try {
      ParseWarn.reset();
      doc = await (isDwg ? DwgReader : DxfReader).parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), path.basename(f));
    } catch (e: any) { rows.push(`${f}\t${ver}\t${raw.kind}\t${t.width}x${t.height}\t読めない図面: ${String(e?.message).slice(0, 60)}`); continue; }
    const c = compareWithThumb(t, doc, isDwg ? null : dxfActiveView(u8));
    const mn = c.mask.reduce((a, b) => a + b, 0);
    rows.push([f, ver, raw.kind, `${t.width}x${t.height}`, mn ? c.view + (c.view3d ? " (3D の視点)" : "") : "(縮小画像に線なし)", c.f.toFixed(3), c.recall.toFixed(3), c.precision.toFixed(3), doc.entities().length, JSON.stringify(c.tried)].join('\t'));
    if (mn) { const tt = t, cc = c; shots.push({ recall: c.recall + (c.view3d ? 2 : 0), name: f, buf: () => sideBySide(tt, cc.mask, cc.raster) }); }
    done++;
  }
  shots.sort((a, b) => a.recall - b.recall);   // 3D の視点のものは後ろに
  shots.slice(0, NPNG).forEach((s, i) => {
    const base = String(i + 1).padStart(3, '0') + '_' + path.basename(s.name).replace(/[^\w.\-　-鿿]/g, '_') + '.png';
    fs.writeFileSync(path.join(OUT, 'png', base), s.buf());
  });
  fs.writeFileSync(path.join(OUT, '比較.tsv'), rows.join('\n') + '\n');
  console.log(`見比べた図面 ${done} / ${files.length}。結果 ${path.join(OUT, '比較.tsv')}`);
  expect(done).toBeGreaterThan(0);
}, 3600_000);
