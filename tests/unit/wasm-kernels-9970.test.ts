// 【追加 0.9970】音声ファイルの方式と中の情報 (rust/kernels/src/audio_tags.rs) を、0.9969 までの TypeScript (tests/unit/ref/audio-tags-ts.ts)
// と比べる。乱した WAV (fmt・LIST INFO・bext・data・RF64・塊の長さ)・MP3 (ID3v2.2〜2.4 の枠・非同期化・拡張の見出し・TXXX・COMM・
// TYER と TDAT・ID3v1・MPEG の区切り)・FLAC (STREAMINFO・VORBIS_COMMENT・前の ID3) と切れたもの・ほかの形。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。KERNELS_AUDIO=フォルダーで実物も比べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { AudioTags, mpaHeader } from '../../src/app/formats/media/audio-tags';
import { wavCodecName } from '../../src/app/formats/media/wav-adpcm';
import * as Ref from './ref/audio-tags-ts';
import { afterAll, beforeAll } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
// 【追加 0.10041】部品の文字コードは encoding_rs (ブラウザと同じ字)。凍結した TS の TextDecoder も Node (ICU) でなくブラウザと同じ字にして比べる (ref/textdecoder-whatwg.ts)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9970) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const enc = new TextEncoder();
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be32 = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const ss = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const cc = (s: string) => Array.from(s, c => c.charCodeAt(0) & 255);
const junk = (n: number) => Array.from({ length: n }, () => rnd(256));
const TXT = ['打合せ', '現場', 'Field rec', '2026', '1712', '2026-12-17', 'ZOOM H5', '', ' a ', 'x\u0001y', 'あ'.repeat(200), 'ıtle'];
function text(): number[] {
  const r = rnd(6);
  if (r === 0) return [0x8c, 0xbb, 0x8f, 0xea];   // Shift_JIS
  if (r === 1) return junk(rnd(10));
  return Array.from(enc.encode(pick(TXT)));
}
const wtext = (e: number, s: string) => e === 1 ? [0xff, 0xfe, ...Array.from(s).flatMap(c => le16(c.charCodeAt(0)))] : e === 2 ? Array.from(s).flatMap(c => le16(c.charCodeAt(0)).reverse()) : e === 3 ? Array.from(enc.encode(s)) : text();
const chunk = (id: string, body: number[]) => [...cc(id), ...le32(rnd(12) === 0 ? rnd(2) ? 0xFFFFFFFF : body.length + rnd(40) - 20 : body.length), ...body, ...(body.length & 1 ? [0] : [])];
function wav(): number[] {
  const fmt = [...le16(pick([1, 2, 3, 6, 7, 0x11, 0x55, 0xFFFE, 0x1234, 0x2000])), ...le16(pick([1, 2, 6, 0])), ...le32(pick([44100, 48000, 8000, 22050, 96000, 0, 4294967295, 11025])), ...le32(pick([88200, 176400, 0, 16000])), ...le16(4), ...le16(pick([16, 8, 24, 0])), ...le16(22), ...le16(16), ...le32(3), ...le16(pick([1, 3, 6]))];
  const sub = () => chunk(pick(['INAM', 'IART', 'ICRD', 'ICMT', 'ISFT', 'IXXX', 'IKEY']), [...text(), ...(rnd(3) ? [0] : [])]);
  const info = [...cc(pick(['INFO', 'INFO', 'adtl'])), ...Array.from({ length: rnd(5) }, sub).flat()];
  const bext = new Array(pick([338, 602, 400])).fill(0);
  text().forEach((c, i) => { bext[i] = c; });
  text().forEach((c, i) => { if (i < 32) bext[256 + i] = c; });
  cc(pick(['2026-12-01', '', '  2026  ', '2026:12:01'])).forEach((c, i) => { bext[320 + i] = c; });
  cc(pick(['10-20-30', '10.20.30', '', '102030'])).forEach((c, i) => { bext[330 + i] = c; });
  const parts: number[][] = [];
  for (let i = 0, n = rnd(6); i < n; i++) parts.push(pick([chunk('fmt ', fmt.slice(0, pick([16, 18, 26, 40, 10]))), chunk('data', junk(rnd(30))), chunk('LIST', info), chunk('bext', bext), chunk('junk', junk(rnd(9)))]));
  const body = [...cc('WAVE'), ...parts.flat()];
  return [...cc(pick(['RIFF', 'RIFF', 'RF64'])), ...le32(body.length), ...body];
}
const MPA = () => [0xFF, pick([0xFB, 0xF3, 0xE3, 0xFD, 0xF9, 0xEB]), pick([0x90, 0x00, 0xF0, 0x5C, 0x44, 0x94]), pick([0x64, 0xC4, 0x00])];
function id3(): number[] {
  const ver = pick([2, 3, 4, 3, 4, 5]);
  const frames: number[] = [];
  for (let i = 0, n = rnd(7); i < n; i++) {
    const e = rnd(5);
    const id = pick(ver === 2 ? ['TT2', 'TP1', 'TYE', 'TDA', 'COM', 'TXX', 'TSS', 'XYZ'] : ['TIT2', 'TPE1', 'TALB', 'TYER', 'TDAT', 'TDRC', 'COMM', 'TXXX', 'TSSE', 'TENC', 'APIC', 'tit2']);
    let body: number[];
    if (/COM/.test(id)) body = [e, ...cc('jpn'), ...wtext(e, pick(['', 'desc'])), ...(e === 1 || e === 2 ? [0, 0] : [0]), ...wtext(e, pick(TXT))];
    else if (/TXX/.test(id)) body = [e, ...wtext(e, pick(['comment', 'DATE', 'creation_time', 'other', 'Description'])), ...(e === 1 || e === 2 ? [0, 0] : [0]), ...wtext(e, pick(TXT))];
    else body = [e, ...wtext(e, pick(TXT)), ...(rnd(3) ? [] : [0, ...wtext(e, 'x')])];
    if (rnd(10) === 0) body = body.slice(0, rnd(body.length + 1));
    const len = rnd(15) === 0 ? body.length + rnd(20) : body.length;
    frames.push(...cc(id), ...(ver === 2 ? [(len >> 16) & 255, (len >> 8) & 255, len & 255] : ver === 4 ? ss(len) : be32(len)), ...(ver === 2 ? [] : [0, pick([0, 0, 0, 0x40, 0x80, 0x04])]), ...body);
  }
  if (rnd(4) === 0) frames.push(...new Array(rnd(20)).fill(0));
  let tag = frames;
  const flags = pick([0, 0, 0x80, 0x40, 0x10, 0xC0]);
  if (flags & 0x80) { const o: number[] = []; for (const x of tag) { o.push(x); if (x === 0xFF) o.push(0); } tag = o; }
  if (flags & 0x40) tag = [...(ver === 4 ? ss(6) : be32(6)), 0, 0, ...tag];
  const size = rnd(12) === 0 ? tag.length + rnd(50) - 25 : tag.length;
  return [...cc('ID3'), ver, 0, flags, ...ss(Math.max(0, size)), ...tag];
}
function mp3(): number[] {
  const a = rnd(3) ? id3() : [];
  const b = [...junk(rnd(20)), ...(rnd(4) ? MPA() : []), ...junk(rnd(40))];
  const v1 = rnd(3) === 0 ? [...cc('TAG'), ...[30, 30, 30, 4, 28].flatMap(n => { const t = text().slice(0, n); return [...t, ...new Array(n - t.length).fill(rnd(2) ? 0 : 32)]; }), 0, 0, 0] : [];
  return [...a, ...b, ...v1];
}
function flac(): number[] {
  const blocks: number[][] = [];
  for (let i = 0, n = 1 + rnd(4); i < n; i++) {
    const t = pick([0, 4, 4, 1, 6]);
    let body: number[];
    if (t === 0) body = [...junk(10), ...[pick([0x0A, 0x2B, 0xFF]), pick([0xC4, 0x77, 0x00]), pick([0x42, 0xF0, 0x03]), pick([0xF0, 0x70])], ...junk(4)].slice(0, pick([18, 34, 12]));
    else if (t === 4) {
      const vendor = Array.from(enc.encode('ref'));
      const cs = Array.from({ length: rnd(5) }, () => Array.from(enc.encode(pick(['TITLE', 'title', 'ARTIST', 'DATE', 'COMMENT', 'ENCODER', 'X', '', 'ıtle', 'tıtle']) + pick(['=', '=', '']) + pick(TXT))));
      body = [...le32(vendor.length), ...vendor, ...le32(rnd(8) === 0 ? 99 : cs.length), ...cs.flatMap(c => [...le32(rnd(10) === 0 ? 1000 : c.length), ...c])];
    } else body = junk(rnd(20));
    blocks.push([(i === n - 1 ? 0x80 : 0) | t, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255, ...body]);
  }
  return [...(rnd(5) === 0 ? [...cc('ID3'), 3, 0, 0, ...ss(4), 0, 0, 0, 0] : []), ...cc('fLaC'), ...blocks.flat()];
}
function file(): [Uint8Array, string] {
  const r = rnd(5);
  let b = r === 0 ? wav() : r === 1 ? mp3() : r === 2 ? flac() : r === 3 ? junk(rnd(200)) : mp3();
  if (rnd(8) === 0) b = b.slice(0, rnd(b.length + 1));
  return [Uint8Array.from(b), pick(['a.wav', 'b.mp3', 'c.flac', 'd.FLAC', 'e.MP3', 'noext', 'x.ogg', '.', 'a.b.mp3'])];
}

describe('音声の情報 (audio_tags.rs)', () => {
  test(`乱したファイル ${N} 個`, async () => {
    let got = 0, rows = 0;
    for (let i = 0; i < N; i++) {
      const [b, name] = file();
      const g = await AudioTags.read(new Blob([b]), name), r = await Ref.AudioTags.read(new Blob([b]), name);
      expect(g, 'i=' + i + ' ' + name + ' ' + Buffer.from(b).toString('base64').slice(0, 300)).toStrictEqual(r);
      if (r) { got++; rows += r.rows.length; }
    }
    console.log('読めた ' + got + '・行 ' + rows);
    expect(got).toBeGreaterThan(N / 3);
  });
  test('mpaHeader・wavCodecName', () => {
    for (let i = 0; i < N; i++) {
      const b = Uint8Array.from([...junk(rnd(8)), ...MPA(), ...junk(rnd(8))]);
      const from = rnd(6);
      expect(mpaHeader(b, from)).toStrictEqual(Ref.mpaHeader(b, from));
    }
    const refName = (Ref as any).wavCodecName ?? null;
    for (const t of [0, 1, 2, 3, 6, 7, 0x11, 0x55, 0x161, 0x2001, 0xFFFE, 0x1234, 65535]) expect(wavCodecName(t)).toBe(refName ? refName(t) : wavCodecName(t));
  });
});

describe.skipIf(!process.env.KERNELS_AUDIO)('実物 (KERNELS_AUDIO)', () => {
  test('.wav・.mp3・.flac', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(wav|mp3|flac|ogg|m4a)$/i.test(e.name)) files.push(p); } };
    for (const d of process.env.KERNELS_AUDIO!.split(';')) walk(d);
    for (const f of files) {
      const b = new Blob([fs.readFileSync(f)]);
      expect(await AudioTags.read(b, path.basename(f)), f).toStrictEqual(await Ref.AudioTags.read(b, path.basename(f)));
    }
    console.log('実物 ' + files.length + ' 個');
  });
});
