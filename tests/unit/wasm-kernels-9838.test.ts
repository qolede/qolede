// 【追加 0.9838】RTF の読み (字句・組・行き先・書体と色の表・書式・表の行の定義・セクション・図・図形・脚注・文書の情報) を
// rust/kernels/src/office/word/rtf.rs にした。readRtf の結果が 0.9837 の TypeScript (tests/unit/ref/rtf-ts.ts に凍結) と同じ (または同じ種類の例外) に
// なるかを、作った RTF・見本 (QD_RTF_SAMPLES = LibreOffice の sw/qa/extras/rtfimport/data など。リポジトリには入れない。無ければ
// tests/fixtures/min.rtf) と、それを壊したもの・制御語を差し込んだもので比べる。画像の URL は中身の SHA-256 で比べる。回数は KERNELS_FUZZ
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveObjectURL } from 'node:buffer';
import { describe, expect, test } from 'vitest';
import { readRtf } from '../../src/office-core/word/rtf';
import * as Ref from './ref/rtf-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9838;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const urls = () => Object.assign([] as string[], { closed: false }) as never;
/** 画像の URL (blob:) を中身の SHA-256 に置き換える */
async function norm(x: unknown, seen = new Map<object, unknown>()): Promise<unknown> {
  if (typeof x === 'string' && x.startsWith('blob:')) {
    const b = resolveObjectURL(x);
    return b ? 'blob#' + crypto.createHash('sha256').update(new Uint8Array(await b.arrayBuffer())).digest('hex') + '#' + b.type : 'blob?';
  }
  if (typeof x !== 'object' || x === null || x instanceof Date || x instanceof Uint8Array) return x;
  if (seen.has(x)) return seen.get(x);
  if (Array.isArray(x)) { const out: unknown[] = []; seen.set(x, out); for (const e of x) out.push(await norm(e, seen)); return out; }
  const out: Record<string, unknown> = {};
  seen.set(x, out);
  for (const [k, v] of Object.entries(x)) out[k] = await norm(v, seen);
  return out;
}
/** 2 つの値が同じか (物の中の名前の順は問わない。undefined の名前は無いのと同じ)。違えば違う所の道筋、同じなら null */
function diff(x: unknown, y: unknown, at = ''): string | null {
  if (x === y || (Number.isNaN(x) && Number.isNaN(y))) return Object.is(x, -0) !== Object.is(y, -0) ? at + ': -0' : null;
  if (x instanceof Date || y instanceof Date) return x instanceof Date && y instanceof Date && (x.getTime() === y.getTime() || (Number.isNaN(x.getTime()) && Number.isNaN(y.getTime()))) ? null : at + ': 日時';
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return at + ': ' + JSON.stringify(x)?.slice(0, 80) + ' ≠ ' + JSON.stringify(y)?.slice(0, 80);
  if (Array.isArray(x) !== Array.isArray(y)) return at + ': 並びと物';
  if (Array.isArray(x)) {
    const ya = y as unknown[];
    if (x.length !== ya.length) return at + ': 長さ ' + x.length + ' ≠ ' + ya.length;
    for (let i = 0; i < x.length; i++) { const d = diff(x[i], ya[i], at + '[' + i + ']'); if (d) return d; }
    return null;
  }
  const xo = x as Record<string, unknown>, yo = y as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter(k => o[k] !== undefined);
  const kx = keys(xo).sort(), ky = keys(yo).sort();
  if (kx.join() !== ky.join()) return at + ': 名前 ' + kx.join() + ' ≠ ' + ky.join();
  for (const k of kx) { const d = diff(xo[k], yo[k], at + '.' + k); if (d) return d; }
  return null;
}
const run = async (f: () => unknown): Promise<{ v?: unknown; e?: string }> => {
  try { return { v: await norm(f()) }; } catch (e) { return { e: (e as Error).constructor.name + ': ' + (e as Error).message }; }
};
const same = async (b: Uint8Array, what: string) => {
  const a = await run(() => readRtf(b, urls())), r = await run(() => Ref.readRtf(b, urls()));
  expect(a.e ?? '', what).toBe(r.e ?? '');
  if (!a.e) expect(diff(a.v, r.v), what).toBeNull();
};
const enc = (s: string) => new TextEncoder().encode(s);
const WORDS = ['par', 'pard', 'plain', 'b', 'b0', 'i', 'ul', 'uldb', 'ulnone', 'fs40', 'fs0', 'cf1', 'cf9', 'highlight2', 'super', 'sub', 'up3', 'dn2',
  'f0', 'f1', 'f2', 'f99', 'af1', 'loch', 'hich', 'dbch', 'rtlch', 'ltrch', 'deff1', 'u12354', 'u-3', 'uc0', 'uc2', 'tab', 'line', 'column', 'page',
  'chftn', 'v', 'v0', 'deleted', 'deleted0', 'intbl', 'cell', 'row', 'nestcell', 'nestrow', 'trowd', 'trleft-100', 'trrh300', 'cellx1000', 'cellx3000',
  'clbrdrt', 'clbrdrl', 'clbrdrb', 'clbrdrr', 'trbrdrh', 'trbrdrv', 'brdrs', 'brdrdb', 'brdrw15', 'brdrcf2', 'brdrnone', 'clcbpat1', 'clcfpat2', 'clshdng5000',
  'clvertalc', 'clvmgf', 'clvmrg', 'clmgf', 'clmrg', 'cltxtbrl', 'sect', 'sectd', 'sbknone', 'sbkpage', 'cols2', 'pgwsxn11906', 'marglsxn1000',
  'sectlinegrid360', 'sectspecifyl', 'paperw11906', 'margl1200', 'ql', 'qc', 'qr', 'qj', 'li720', 'ri-20', 'fi-360', 'sb120', 'sa240', 'sl360', 'slmult1',
  'pagebb', 's2', 'ansicpg932', 'ansicpg1251', 'ansicpg65001', 'ansicpg850', 'mac', 'emdash', 'bullet', 'ldblquote', 'zwnbo', 'bin3', 'li-0', 'box', 'brdrt'];
const GROUPS = ['{\\fonttbl{\\f0\\fcharset128 ＭＳ 明朝;}{\\f1\\fcharset0 Arial;}{\\f2\\fcharset2 Symbol;}{\\f3 ;}}', '{\\colortbl;\\red255\\green0\\blue0;\\red0\\green0\\blue300;;}',
  '{\\*\\generator x;}', '{\\info{\\title T\\u12354?}{\\author \\\'82\\\'a0}{\\creatim\\yr2020\\mo2\\dy3\\hr4\\min5}{\\nofpages3}{\\*\\company C}}',
  '{\\footnote \\pard F\\par N}', '{\\pict\\pngblip\\picw10\\pich10\\picwgoal150\\pichgoal150 89504e47}', '{\\pict\\wmetafile8\\picw100\\pich100 0100}',
  '{\\shp{\\*\\shpinst\\shpleft10\\shptop20\\shpright200\\shpbottom300\\shpbxpage\\shpbypara{\\sp{\\sn shapeType}{\\sv 1}}{\\sp{\\sn fillColor}{\\sv 255}}{\\shptxt B\\par X}}{\\shprslt R}}',
  '{\\shpgrp{\\*\\shpinst{\\shp{\\*\\shpinst\\shpleft0{\\sp{\\sn shapeType}{\\sv 75}}{\\sp{\\sn pib}{\\sv {\\pict\\pngblip 00}}}}}}}', '{\\*\\shppict{\\pict\\jpegblip ffd8}}',
  '{\\upr{A}{\\*\\ud{B}}}', '{\\stylesheet{\\s1 H;}}', '{\\*\\fldinst X}{\\fldrslt Y}', '\\\'82\\\'a0', '\\\'e9', '\\\'8', 'abc', 'あ', '\\{', '\\~', '\\_', '\\-', '\\\n', '\\\t', '\t', '\x01'];
function gen() {
  let s = rnd(4) ? '{\\rtf1' + (rnd(2) ? '\\ansi\\ansicpg932\\deff0' : '') : '{\\rt';
  for (let k = 5 + rnd(60); k > 0; k--) {
    const r = rnd(10);
    s += r < 5 ? '\\' + WORDS[rnd(WORDS.length)] + (rnd(3) ? ' ' : '') : r < 8 ? GROUPS[rnd(GROUPS.length)] : r < 9 ? ['{', '}', '{\\*\\x ', 'text ', ';'][rnd(5)] : 'Hello ';
  }
  return s + (rnd(5) ? '}' : '') + (rnd(10) ? '' : '\0');
}

describe('RTF の読みを Rust にした版が凍結した TypeScript と同じ', () => {
  test('作った RTF', async () => {
    for (let t = 0; t < N; t++) { const s = gen(); await same(enc(s), s); }
  }, 600000);
  test('上限 (入れ子の深さ・表のセルの数)・壊れた頭', async () => {
    for (const s of ['{\\rtf1' + '{'.repeat(9998) + 'x', '{\\rtf1' + '{'.repeat(10001) + 'x', '', '{\\rt', '{\\rtf', '{\\rtf1}}}x',
      '{\\rtf1\\trowd' + '\\cellx100'.repeat(300) + ('\\intbl a\\cell\\row').repeat(790) + '}',
      '{\\rtf1\\trowd' + '\\cellx100'.repeat(300) + ('\\intbl a\\cell\\row').repeat(781) + '\\intbl b\\cell',
      '{\\rtf1\\trowd' + '\\cellx100'.repeat(300) + ('\\intbl a\\cell\\row').repeat(780) + '\\intbl b\\cell'])
      await same(enc(s), s.slice(0, 40) + ' … ' + s.length);
  });
  const dir = process.env.QD_RTF_SAMPLES || '';
  const files = dir ? fs.readdirSync(dir).filter(x => /\.rtf$/i.test(x)).sort().map(f => path.join(dir, f)) : [path.resolve(__dirname, '../fixtures/min.rtf')];
  test('見本とそれを壊したもの', async () => {
    const docs: { name: string; b: Uint8Array }[] = [];
    for (const f of files) { const b = new Uint8Array(fs.readFileSync(f)); await same(b, path.basename(f)); docs.push({ name: path.basename(f), b }); }
    for (let t = 0; t < (dir ? N : Math.min(N, 200)); t++) {
      const d = docs[rnd(docs.length)];
      const b = Array.from(d.b.length > 300_000 ? d.b.subarray(0, 300_000) : d.b);
      for (let k = 1 + rnd(8); k > 0; k--) {
        const o = rnd(b.length + 1), w = rnd(3);
        if (w === 0) b[o] = rnd(256);
        else if (w === 1) b.splice(o, 0, ...enc(rnd(2) ? '\\' + WORDS[rnd(WORDS.length)] + ' ' : GROUPS[rnd(GROUPS.length)]));
        else b.splice(o, 1 + rnd(20));
      }
      await same(Uint8Array.from(b), `壊したもの ${t} ${d.name}`);
    }
  }, 1800000);
});
