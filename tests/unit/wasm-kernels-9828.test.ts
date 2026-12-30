// 【追加 0.9828】Word 97-2003・6.0 / 95 の書式の指定 (sprm) の読みを rust/kernels/src/doc_sprm.rs にした。
// 1) 指図 (種類, a, b, c) が、0.9827 までの TypeScript (tests/unit/ref/doc-ts.ts に凍結した docSprms・docSprms6 と、
//    applyChp・applyPap・セクションの switch の値の読みを写したもの) と同じになるか、乱数の並びで比べる。
// 2) readDoc の結果が凍結した 0.9827 の readDoc と同じか、見本 (QD_DOC_SAMPLES = Apache POI の test-data/document など。
//    リポジトリには入れない) とそれを壊したもので比べる。回数は KERNELS_FUZZ (既定 1500)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import { docSprmReader } from './doc-sprm-ops';   // 【変更 0.9835】
import * as Ref from './ref/doc-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9828;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };

/** 0.9827 までの読み (番号と長さは凍結した生成器、値の読みは applyChp・applyPap・セクションの switch と同じ) */
function refOps(buf: Uint8Array, s: number, e: number, mode: 0 | 1 | 3): number[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const gen = mode === 0 ? Ref.docSprms(buf, s, e) : mode === 1 ? Ref.docSprms6(buf, s, e) : Ref.docSprms6Cjk(buf, s, e);
  const out: number[] = [];
  const u16 = (o: number) => dv.getUint16(o, true), i16 = (o: number) => dv.getInt16(o, true);
  for (const x of gen) {
    const o = x.p, b = buf;
    let op: number[] | null = null;
    switch (x.sprm) {
      case 0x0835: op = [1, b[o]]; break;
      case 0x0836: op = [2, b[o]]; break;
      case 0x0837: op = [3, b[o]]; break;
      case 0x0854: case 0x0858: op = [31, b[o]]; break;   // 【追加 0.13011】
      case 0x0839: op = [32, b[o]]; break;
      case 0x0838: op = [33, b[o]]; break;
      case 0x083A: op = [34, b[o]]; break;
      case 0x083B: op = [35, b[o]]; break;
      case 0x083C: op = [4, b[o]]; break;
      case 0x0800: op = [5, b[o]]; break;
      case 0x2A53: op = [6, b[o]]; break;
      case 0x2A3E: op = [10, b[o]]; break;
      case 0x4A43: op = [11, u16(o)]; break;
      case 0x2A42: op = [12, b[o]]; break;
      case 0x6870: op = b[o + 3] === 0xFF ? [13, -1] : [13, b[o], b[o + 1], b[o + 2]]; break;
      case 0x2A48: op = [14, b[o]]; break;
      case 0x2A0C: op = [15, b[o]]; break;
      case 0x0855: op = [16, b[o]]; break;
      case 0x6A03: op = [17, dv.getUint32(o, true)]; break;
      case 0x4A4F: op = [18, u16(o)]; break;
      case 0x4A50: op = [19, u16(o)]; break;
      case 0x4A51: op = [20, u16(o)]; break;
      case 0x4A30: op = [21, u16(o)]; break;
      case 0x2A34: op = [22, b[o]]; break;
      case 0x4852: op = [23, u16(o)]; break;
      case 0x8840: op = [24, i16(o)]; break;
      case 0xCA72: if (x.len >= 8) op = [25, b[o + 4], b[o + 5], b[o + 3] === 0xFF ? -1 : b[o] | b[o + 1] << 8 | b[o + 2] << 16]; break;
      case 0x6865: op = [26, b[o], b[o + 1], b[o + 2]]; break;
      case 0xCA71: if (x.len >= 10) op = [27, dv.getUint32(o, true), dv.getUint32(o + 4, true), u16(o + 8)]; break;
      case 0x4866: op = [28, u16(o)]; break;
      case 0xC64D: if (x.len >= 10) op = [94, dv.getUint32(o, true), dv.getUint32(o + 4, true), u16(o + 8)]; break;   // 【追加 0.13191】
      case 0x442D: op = [95, u16(o)]; break;
      case 0xCA78: if (x.len >= 2) op = [29, u16(o)]; break;
      case 0x6A09: if (x.len >= 3) op = [30, u16(o), x.len >= 4 ? u16(o + 2) : b[o + 2]]; break;
      case 0x2403: case 0x2461: op = [40, b[o]]; break;
      case 0x840F: case 0x845E: op = [41, i16(o)]; break;
      case 0x840E: case 0x845D: op = [42, i16(o)]; break;
      case 0x8411: case 0x8460: op = [43, i16(o)]; break;
      case 0xA413: op = [44, u16(o)]; break;
      case 0xA414: op = [45, u16(o)]; break;
      case 0x6412: op = [46, i16(o), u16(o + 2) === 1 ? 1 : 0]; break;
      case 0x2416: op = [47, b[o]]; break;
      case 0x2417: op = [48, b[o]]; break;
      case 0x6649: op = [49, dv.getInt32(o, true)]; break;
      case 0x244B: op = [50, b[o]]; break;
      case 0x244C: op = [51, b[o]]; break;
      case 0x2407: op = [52, b[o]]; break;
      case 0xD608: op = [53, o, o + x.len]; break;
      case 0x9407: op = [54, i16(o)]; break;
      case 0xD609: op = [55, o, o + x.len]; break;
      case 0xD612: op = [56, o, o + x.len]; break;
      case 0xD613: op = [57, o, o + x.len]; break;
      case 0xD605: op = [58, o, o + x.len]; break;
      case 0xD62F: op = [59, o, o + x.len, 8]; break;
      case 0xD620: op = [59, o, o + x.len, 4]; break;
      case 0x5400: case 0x548A: op = [61, u16(o)]; break;
      case 0x460B: op = [62, i16(o)]; break;
      case 0x260A: op = [63, b[o]]; break;
      // 【追加】Word 6.0 / 95 の番号・表の罫線の有無、タブ位置、セクションの始め方
      case 0xC63E: if (mode) op = [64, o, o + x.len]; break;
      case 0x25FF: if (mode) op = [65, b[o]]; break;
      case 0x25FE: if (mode) op = [68, 1]; break;
      case 0xC60D: case 0xC615: op = [66, o, o + x.len, x.sprm === 0xC615 ? 1 : 0]; break;
      case 0x3009: op = [67, b[o]]; break;
      case 0xB01F: op = [80, u16(o)]; break;
      case 0xB020: op = [81, u16(o)]; break;
      case 0xB021: op = [82, u16(o)]; break;
      case 0xB022: op = [83, u16(o)]; break;
      case 0x9023: op = [84, Math.abs(i16(o))]; break;
      case 0x9024: op = [85, Math.abs(i16(o))]; break;
      case 0x500B: op = [86, u16(o) + 1]; break;
      case 0x9031: op = [87, i16(o)]; break;
      case 0x5032: op = [88, u16(o)]; break;
      case 0x5033: { const f = u16(o); op = [89, f === 1 || f === 3 || f === 5 ? 1 : 0]; break; }
      case 0x300A: op = [90, b[o] !== 0 ? 1 : 0]; break;
      case 0xB017: op = [91, u16(o)]; break;
      case 0xB018: op = [92, u16(o)]; break;
      case 0x3014: if (mode) op = [93, b[o]]; break;
    }
    if (op) out.push(op[0], op[1], op[2] ?? 0, op[3] ?? 0);
  }
  return out;
}

const W97 = [0x0835, 0x0836, 0x0837, 0x083C, 0x0800, 0x2A53, 0x2A3E, 0x4A43, 0x2A42, 0x6870, 0x2A48, 0x2A0C, 0x0855, 0x6A03, 0x4A4F, 0x4A50,
  0x4A51, 0x4A30, 0x2A34, 0x4852, 0x8840, 0xCA72, 0x6865, 0xCA71, 0x4866, 0xCA78, 0x6A09, 0x2403, 0x2461, 0x840F, 0x845E, 0x840E, 0x845D,
  0x8411, 0x8460, 0xA413, 0xA414, 0x6412, 0x2416, 0x2417, 0x6649, 0x244B, 0x244C, 0x2407, 0xD608, 0xD606, 0x9407, 0xD609, 0xD612, 0xD613,
  0xD605, 0xD62F, 0xD620, 0x5400, 0x548A, 0x460B, 0x260A, 0xB01F, 0xB020, 0xB021, 0xB022, 0x9023, 0x9024, 0x500B, 0x9031, 0x5032, 0x5033,
  0x300A, 0xB017, 0xB018, 0x3014, 0xC601, 0x2A00, 0xEA08];

describe('Word の書式の指定を Rust で読む版が凍結した TypeScript と同じ', () => {
  test('乱数の並び (Word 97・Word 6.0 / 95・日本語などの Word 95)', () => {
    let ops = 0;
    for (let t = 0; t < N * 4; t++) {
      const mode = ([0, 1, 3] as const)[rnd(3)];
      const body: number[] = [];
      const cnt = 1 + rnd(30);
      for (let k = 0; k < cnt; k++) {
        if (mode === 0) {
          const sp = rnd(6) ? W97[rnd(W97.length)] : rnd(0x10000);
          body.push(sp & 0xFF, sp >> 8);
          const spra = sp >> 13;
          const fixed = [1, 1, 2, 4, 2, 2, -1, 3][spra];
          if (fixed > 0) for (let q = 0; q < fixed; q++) body.push(rnd(256));
          else if (sp === 0xD608 || sp === 0xD606) { const l = rnd(8) ? rnd(40) : rnd(300); body.push((l + 1) & 0xFF, (l + 1) >> 8); for (let q = 0; q < l; q++) body.push(rnd(256)); }
          else { const l = rnd(8) ? rnd(14) : rnd(256); body.push(l); for (let q = 0; q < l; q++) body.push(rnd(256)); }
        } else {
          const n = rnd(10) ? rnd(201) : rnd(256);
          body.push(n);
          for (let q = rnd(4) ? rnd(6) : rnd(20); q > 0; q--) body.push(rnd(256));
        }
        if (!rnd(20)) body.push(rnd(256));   // ずれ
      }
      const pre = rnd(8);
      const buf = new Uint8Array(pre + body.length + 16);
      for (let i = 0; i < buf.length; i++) buf[i] = rnd(256);
      buf.set(body, pre);
      const s = rnd(5) ? pre : rnd(buf.length);
      const e = Math.min(buf.length - 8, rnd(5) ? pre + body.length - (rnd(4) ? 0 : rnd(6)) : rnd(buf.length));
      const a = [...docSprmReader(mode)(buf, s, e)], b = refOps(buf, s, e, mode);
      expect(a, `乱数 ${t} (mode ${mode})`).toEqual(b);
      ops += b.length / 4;
    }
    expect(ops).toBeGreaterThan(N);
  });

  const dir = process.env.QD_DOC_SAMPLES;
  const run = (f: () => unknown) => { try { return JSON.stringify(f()); } catch (e) { return '例外: ' + (e as Error).constructor.name + ' ' + (e as Error).message; } };
  test.skipIf(!dir)('見本の文書と壊したもの (readDoc の結果)', () => {
    const files: { name: string; bytes: Uint8Array }[] = [];
    let same = 0;
    for (const f of fs.readdirSync(dir!).filter(n => /\.doc$/i.test(n)).sort()) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir!, f)));
      const open = (u8: Uint8Array) => readCfb(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
      try { open(b); } catch { continue; }
      expect(run(() => readDoc(open(b))), f).toBe(run(() => Ref.readDoc(open(b))));
      files.push({ name: f, bytes: b });
      same++;
    }
    expect(same).toBeGreaterThan(0);
    // 壊したもの: WordDocument・表の流れの中を数か所変える (CFB の目次は壊さないよう、ファイルの後ろ寄りを変える)
    let both = 0;
    for (let t = 0; t < N; t++) {
      const s = files[rnd(files.length)];
      const u8 = s.bytes.slice();
      for (let k = 1 + rnd(12); k > 0; k--) u8[512 + rnd(Math.max(1, u8.length - 512))] = rnd(256);
      const open = () => readCfb(u8.buffer.slice(0) as ArrayBuffer);
      let ok = true; try { open(); } catch { ok = false; }
      if (!ok) continue;
      const a = run(() => readDoc(open())), b = run(() => Ref.readDoc(open()));
      expect(a, '壊したもの ' + t + ' ' + s.name).toBe(b);
      both++;
    }
    console.log(`見本 ${same} 個・壊したもの ${both} 個`);
  }, 1200000);
});
