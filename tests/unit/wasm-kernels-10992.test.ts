// 【追加 0.10992】電子小黒板の記入内容 (写真の XMP・蔵衛門の独自の記録・JPEG の区画) の読みを部品 (rust/kernels の chalkboard.rs) に移した道が、
// 0.10991 の道 (tests/unit/ref/chalk-10992/chalkboard.ts、正規表現) と同じ項目・施工管理値・欄になるかを比べる。
// 乱数の XMP (接頭辞・名前空間の版・rdf:li の書き方・空の要素・文字参照・入れ子・壊れたタグ) と独自の記録、JPEG の区画の並びで両方を呼ぶ。
// 要素名が constructor など Object の持ち物の名前のときは前の TS が名前の表の関数を返していた (直した) ので、乱数に入れない。
// 回数は KERNELS_FUZZ (既定 3000)
import { describe, expect, test } from 'vitest';
import { boardFromJpeg, boardFromJpegApps, boardFromXmp, boardVendorRows } from '../../src/common/delivery/chalkboard';
import * as ref from './ref/chalk-10992/chalkboard';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10992);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const int = (n: number) => Math.floor(rnd() * n);
const many = (n: number, f: () => string) => Array.from({ length: int(n + 1) }, f).join('');
const run = (f: () => unknown) => { try { return JSON.stringify(f()); } catch (e) { return 'ERR ' + (e as Error).message; } };

const txt = () => pick(['試験 &amp; 工事', ' A ', '', '1500', 'TRUE', 'false', 'x&lt;y', '&#x41;&#66;&#0;&#x110000;', '&AMP;&Quot;', '型枠\n  の  高さ', '<b>太</b>字', 'a<b', '&#12a;', '\u3000全角\u3000', 'No.12+5.0', '&#xD800;']);
const NAMES = ['ConstructionName', 'LargeClassification', 'PhotoClassification', 'ConstructionType', 'MiddleClassification', 'SmallClassification', 'Title',
  'ClassificationRemarks', 'ShootingSpot', 'IsRepresentative', 'IsFrequencyOfSubmission', 'ContractorRemarks', 'Constructor', 'FutureItem', 'a.b', 'x-', 'n1', 'Title.'];
const li = () => pick(['<rdf:li>' + txt() + '</rdf:li>', '<rdf:li/>', '<rdf:li />', '<rdf:li rdf:parseType="Resource" />', '<rdf:li a="1">' + txt() + '</rdf:li>', '<rdf:li//>', '<rdf:li>' + txt(), '<rdf:lix>q</rdf:lix>']);
function item(p: string, ip: string): string {
  return `<rdf:li><rdf:Description>${many(4, () => { const n = pick(['Name', 'DesignedValue', 'MeasuredValue', 'UnitName', 'Other']); return `<${ip}:${n}>${txt()}</${ip}:${n}>`; })}</rdf:Description></rdf:li>` + (rnd() < 0.1 ? `<${p}:Inner>x</${p}:Inner>` : '');
}
function makeXmp(): string {
  const p = pick(['ph', 'photo', 'p.x', 'a-b']), mp = pick(['me', 'mm']), ip = pick(['it', 'item']);
  const ver = () => pick(['3.0', '2.1', '1', '3.0/', 'x']);
  const ns = (k: string, pre: string) => rnd() < 0.92 ? ` xmlns:${pre}${pick(['=', ' = ', '='])}${pick(['"', "'"])}${pick(['http', 'https', 'HTTP'])}://dcpadv.org/schema/${ver()}/${k}${pick(['"', "'", '"'])}` : '';
  const head = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""${rnd() < 0.2 ? ' xmlns:zz="http://example.com/x"' : ''}${ns('photoinfo', p)}${ns('measurement', mp)}${ns('measurementitem', ip)}>`;
  const els = many(10, () => {
    const n = pick(NAMES), r = rnd();
    if (r < 0.1) return `<${p}:${n}/>`;
    if (r < 0.15) return `<${p}:${n} a="1" />`;
    if (r < 0.3) return `<${p}:${n}><rdf:Seq>${many(3, li)}</rdf:Seq></${p}:${n}>`;
    if (r < 0.33) return `<${p}:${n}>${txt()}`;   // 閉じない
    if (r < 0.36) return `<${p}:${n}>${txt()}</${p}:${pick(NAMES)}>`;
    return `<${p}:${n}${pick(['', ' x="y"'])}>${txt()}</${p}:${n}>`;
  });
  const meas = many(2, () => `<${p}:Measurements${pick(['', ' a="b"'])}>${many(2, () => `<rdf:Description>${rnd() < 0.8 ? `<${mp}:Classification>${pick(['0', '1', ' 2 ', '&amp;', ''])}</${mp}:Classification>` : ''}<${mp}:MeasurementItems><rdf:Seq>${many(3, () => item(p, ip))}${rnd() < 0.2 ? li() : ''}</rdf:Seq></${mp}:MeasurementItems></rdf:Description>`)}</${p}:Measurements>`);
  const parts = [els, meas, els];
  return head + parts.join(pick(['', '\n'])) + '</rdf:Description></rdf:RDF></x:xmpmeta>';
}
function makeVendor(): string {
  const field = () => {
    const at = (n: string, v: string) => rnd() < 0.8 ? ` ${n}="${v}"` : '';
    return `<_${pick([' ', '\n', '\t'])}${at('fieldname', pick(['KoujiName', 'text2', '']))}${at('fieldtitle', pick(['', '部位', ' 符号 ']))}${at('type', pick(['koujiName', 'albumName', 'date', 'company', 'comment', 'text']))}${at('value', txt().replaceAll('"', ''))}${pick([' />', '/>', '>', '//>'])}`;
  };
  let s = `<?xml version="1.0"?><KuraemonConnectPhotoInfo version="1.0"><kokuban><fields>${many(5, field)}</fields></kokuban></KuraemonConnectPhotoInfo>`;
  if (rnd() < 0.1) s = s.replace('KuraemonConnectPhotoInfo version', 'KuraemonConnectPhotoInfoX version');
  if (rnd() < 0.05) s = s.replace('</fields>', '');
  return s;
}
const enc = (s: string) => new TextEncoder().encode(s);
const XMP_HEAD = 'http://ns.adobe.com/xap/1.0/\0';
function makeApps() {
  return Array.from({ length: int(5) }, () => {
    const r = rnd();
    if (r < 0.4) return { m: 0xE1, seg: enc((rnd() < 0.9 ? XMP_HEAD : 'Exif\0\0') + (rnd() < 0.1 ? '\uFEFF' : '') + makeXmp()) };
    if (r < 0.7) return { m: pick([0xE7, 0xE5, 0xE1]), seg: enc(makeVendor()) };
    return { m: pick([0xE0, 0xE2, 0xEF]), seg: new Uint8Array(Array.from({ length: int(40) }, () => int(256))) };
  });
}
function jpegOf(apps: { m: number; seg: Uint8Array }[]): Uint8Array {
  const out: number[] = [0xFF, 0xD8];
  for (const a of apps) {
    if (rnd() < 0.05) out.push(0xFF);
    const len = a.seg.length + 2;
    out.push(0xFF, a.m, (len >> 8) & 255, len & 255, ...a.seg);
  }
  out.push(0xFF, 0xDA, 0, 2);
  const u = new Uint8Array(out);
  return rnd() < 0.1 ? u.subarray(0, int(u.length)) : u;
}

describe('電子小黒板の記入内容を部品で読む (0.10992)', () => {
  test('乱数の XMP・独自の記録・JPEG で前の TS と同じ', () => {
    let diff = 0, some = 0;
    for (let i = 0; i < N; i++) {
      const x = makeXmp(), v = makeVendor(), apps = makeApps(), jp = jpegOf(apps);
      const pairs: [string, () => unknown, () => unknown][] = [
        ['xmp', () => boardFromXmp(x), () => ref.boardFromXmp(x)],
        ['vendor', () => boardVendorRows(v), () => ref.boardVendorRows(v)],
        ['apps', () => boardFromJpegApps(apps), () => ref.boardFromJpegApps(apps)],
        ['jpeg', () => boardFromJpeg(jp), () => ref.boardFromJpeg(jp)],
      ];
      for (const [k, a, b] of pairs) {
        const ra = run(a), rb = run(b);
        if (rb !== 'null') some++;
        if (ra !== rb && diff++ < 3) console.log(k, i, '\nIN', k === 'xmp' ? x : k === 'vendor' ? v : '', '\nNEW', ra, '\nREF', rb);
      }
    }
    expect(diff).toBe(0);
    expect(some).toBeGreaterThan(N);
  });
});
