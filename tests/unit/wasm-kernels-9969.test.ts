// 【追加 0.9969】MIME の読み取り (rust/kernels/src/mime.rs) を、0.9968 までの TypeScript (tests/unit/ref/mime-ts.ts) と比べる。
// 乱したメール (見出しの折り返し・符号語・RFC 2231 の引数・入れ子の multipart・base64・quoted-printable・包んだメール・切れたもの) と
// 乱した文字で、木・見出し・引数・中身・本文の文字・誤りが同じかを見る。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
// KERNELS_MIME=フォルダーで実物の .eml・.mht・.mhtml も比べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import * as New from '../../src/common/mime';
import * as Ref from './ref/mime-ts';
import { afterAll, beforeAll } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
// 【追加 0.10041】部品の文字コードは encoding_rs (ブラウザと同じ字)。凍結した TS の TextDecoder も Node (ICU) でなくブラウザと同じ字にして比べる (ref/textdecoder-whatwg.ts)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9969) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const sjis = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'));   // そのままのバイト
const latin1 = (u: Uint8Array) => Buffer.from(u).toString('latin1');

const JA = ['日本語の件名', 'こんにちは', '図面.pdf', '打合せ記録', 'ｶﾅ', 'A', '工事 1'];
const CS = ['UTF-8', 'utf-8', 'ISO-2022-JP', 'iso-2022-jp', 'Shift_JIS', 'x-sjis', 'cp932', 'windows-31j', 'EUC-JP', 'euc_jp', 'cp50220', 'us-ascii', 'unknown-8bit', '"utf-8"', "'utf-8'", 'x-ms-cp932', 'csShiftJIS', 'iso-8859-1', 'big5', 'cp936', 'bogus', '', 'UTF-8*ja', 'utf-16le', 'utf-16be', 'windows-0932', 'constructor'];
// ISO-2022-JP・Shift_JIS・EUC-JP のバイト (Node の TextDecoder は読めるが TextEncoder は UTF-8 だけなので、表から作る)
const JIS: Record<string, number[]> = {
  utf8: Array.from(enc.encode('日本')),
  iso2022: [0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x1b, 0x28, 0x42],
  sjis: [0x93, 0xfa, 0x96, 0x7b],
  euc: [0xc6, 0xfc, 0xcb, 0xdc],
};
function textBytes(): number[] {
  const r = rnd(8);
  if (r === 0) return pick(Object.values(JIS));
  if (r === 1) return Array.from({ length: rnd(12) }, () => rnd(256));
  if (r === 2) return [...JIS.iso2022!, ...JIS.iso2022!];
  return Array.from(enc.encode(pick([...JA, 'hello', 'Re: test', 'a b\tc', '', '  x  ', 'é'])));
}
function qpEnc(b: number[], header: boolean): string {
  let s = '';
  for (const x of b) {
    if (header && x === 32) s += '_';
    else if (x > 32 && x < 127 && x !== 61 && x !== 63 && x !== 95 && rnd(4)) s += String.fromCharCode(x);
    else s += '=' + (rnd(5) ? x.toString(16).toUpperCase().padStart(2, '0') : x.toString(16));
  }
  if (rnd(10) === 0) s += pick(['=', '=G', '=\r\n', '=\n', '=4']);
  return s;
}
function word(): string {
  const b = textBytes();
  const cs = pick(CS) || 'utf-8';
  const kind = pick(['B', 'b', 'Q', 'q']);
  const data = /b/i.test(kind) ? b64(Uint8Array.from(b)).replace(/=+$/, rnd(2) ? '' : '==') : qpEnc(b, true);
  return '=?' + cs.replace(/["'\s?]/g, '') + '?' + kind + '?' + data.replace(/[?\s]/g, '') + '?=';
}
function headerValue(): string {
  const n = 1 + rnd(4);
  const a: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd(6);
    if (r < 3) a.push(word());
    else if (r === 3) a.push(latin1(Uint8Array.from(textBytes())));
    else a.push(pick(['Re:', 'Fwd:', 'x', '', '=?broken', '=?utf-8?X?abc?=', '?=']));
  }
  return a.join(pick([' ', '\r\n ', '\r\n\t', '', '  ', 'x']));
}
function param(): string {
  const name = pick(['name', 'filename', 'charset', 'boundary', 'format', 'delsp', 'NAME', 'Size', 'x']);
  const r = rnd(7);
  if (r === 0) return `${name}*=${pick(CS)}'${pick(['ja', ''])}'${Array.from(textBytes(), x => rnd(3) ? '%' + x.toString(16).padStart(2, '0') : String.fromCharCode(x)).join('')}`;
  if (r === 1) { const k = rnd(3); let s = ''; for (let i = 0; i < 3; i++) s += `; ${name}*${pick([i, k, 0, 10, '00'])}${rnd(2) ? '*' : ''}=${i === 0 && rnd(2) ? "utf-8''" : ''}%E5%9B%B3x${i}`; return s.slice(2); }
  if (r === 2) return `${name}="${headerValue().replaceAll('"', '\\"')}${pick(['', '\\\\', '\\'])}"`;
  if (r === 3) return `${name}=${pick(['utf-8', 'ISO-2022-JP', 'flowed', 'yes', 'b1', '"b1"', 'shift_jis'])}`;
  if (r === 4) return `${name}`;
  if (r === 5) return ` ${name} = "a;b" `;
  return `${name}*=${headerValue()}`;
}
const ctype = () => pick(['text/plain', 'TEXT/HTML', 'text/plain', 'message/rfc822', 'application/pdf', 'image/png', 'bogus', '', 'text/plain; format=flowed', 'a/b/c']) + Array.from({ length: rnd(4) }, () => '; ' + param()).join('');
let bseq = 0;
function part(depth: number): string {
  const h: string[] = [];
  const multi = depth < 4 && rnd(3) === 0;
  const boundary = pick(['b' + (bseq++), 'b1', 'b1_alt', '=_x' + bseq, 'zz ']);
  if (multi) h.push(`Content-Type: ${pick(['multipart/mixed', 'multipart/alternative', 'multipart/digest', 'MULTIPART/related'])}; boundary=${rnd(2) ? '"' + boundary + '"' : boundary}`);
  else if (rnd(5)) h.push('Content-Type: ' + ctype());
  const te = pick(['base64', 'quoted-printable', '7bit', '', 'BASE64', ' Quoted-Printable ']);
  if (te && !multi) h.push('Content-Transfer-Encoding: ' + te);
  if (rnd(3) === 0) h.push('Content-Disposition: ' + pick(['attachment', 'inline', 'ATTACHMENT']) + '; ' + param());
  if (rnd(4) === 0) h.push('Subject: ' + headerValue());
  if (rnd(5) === 0) h.push('Content-ID: ' + pick(['<a@b>', '<x', 'y>', '<>', ' <z> ']));
  if (rnd(5) === 0) h.push('Content-Location: ' + headerValue());
  if (rnd(6) === 0) h.push(pick(['X-Long: a\r\n\tb\r\n c', 'Bad Header: x', ':nothing', 'NoColon', ' continued']));
  const nl = pick(['\r\n', '\n', '\r\n']);
  let body: string;
  if (multi) {
    const n = rnd(4);
    body = (rnd(3) ? 'preamble' + nl : '') + Array.from({ length: n }, () => `--${boundary}${pick(['', ' ', '\t', 'x'])}${nl}` + part(depth + 1)).join(nl) + (rnd(4) ? `${nl}--${boundary}--${nl}epilogue` : '');
  } else {
    const raw = Uint8Array.from(textBytes().concat(rnd(2) ? Array.from(enc.encode(nl + pick(['line > q', '> quoted ', '-- ', 'soft ', 'end']))) : []));
    body = te.trim().toLowerCase() === 'base64' ? b64(raw).replace(/(.{8})/g, rnd(2) ? '$1' + nl : '$1') : te.trim().toLowerCase() === 'quoted-printable' ? qpEnc(Array.from(raw), false) : latin1(raw);
    if (rnd(6) === 0) body = 'Subject: inner' + nl + nl + body;
  }
  return h.join(nl) + (rnd(12) ? nl + nl : nl) + body;
}
function mail(): Uint8Array {
  let s = part(0);
  if (rnd(8) === 0) s = s.slice(0, rnd(s.length + 1));
  return new Uint8Array(Buffer.from(s, 'latin1'));
}
const norm = (p: any, M: any): any => ({
  type: p.type, disposition: p.disposition, filename: p.filename, contentId: p.contentId, location: p.location,
  headers: [...p.headers], params: [...p.params], body: b64(p.body), text: M.partText(p), subject: M.headerText(p, 'subject'),
  children: p.children.map((c: any) => norm(c, M)),
});
const run = <T>(f: () => T) => { try { return { ok: f() }; } catch (e) { return { err: String(e) }; } };

describe('MIME の読み取り (mime.rs)', () => {
  test(`乱したメール ${N} 通`, () => {
    let parts = 0;
    for (let i = 0; i < N; i++) {
      const m = mail();
      const g = run(() => norm(New.parseMime(m), New)), r = run(() => norm(Ref.parseMime(m), Ref));
      expect(g, 'i=' + i + ' ' + latin1(m).slice(0, 400)).toStrictEqual(r);
      if ('ok' in r) parts += [...Ref.walkParts(Ref.parseMime(m))].length;
    }
    console.log('部分 ' + parts);
    expect(parts).toBeGreaterThan(N);
  });
  test(`乱した文字 ${N} 個`, () => {
    for (let i = 0; i < N; i++) {
      const h = rnd(10) === 0 ? String.fromCharCode(...Array.from({ length: rnd(20) }, () => pick([rnd(65536), 0xd800, 0x3000, 0x130, 0x3a3, 61, 63, 0x2028]))) : headerValue();
      const p = rnd(2) ? ctype() : Array.from({ length: 1 + rnd(4) }, param).join(pick([';', '; ', ' ;']));
      const u = Uint8Array.from(textBytes());
      const cs = pick(CS) + pick(['', ' ', '\ufeff', 'İ']);
      const fl = Array.from({ length: rnd(6) }, () => pick(['> a ', '>> b', 'c ', ' d ', '-- ', '', '>', 'e'])).join(pick(['\n', '\r\n']));
      const qp = qpEnc(textBytes(), !!rnd(2)) + pick(['', '_', 'あ', 'ÿ']);
      for (const [name, f] of [
        ['decodeHeader', (M: any) => M.decodeHeader(h)],
        ['parseParams', (M: any) => { const x = M.parseParams(p); return [x.value, [...x.params]]; }],
        ['parseParams2', (M: any) => { const x = M.parseParams(h); return [x.value, [...x.params]]; }],
        ['decodeCharset', (M: any) => M.decodeCharset(u, cs)],
        ['guessDecode', (M: any) => M.guessDecode(u)],
        ['charsetLabel', (M: any) => M.charsetLabel(cs.trim().toLowerCase())],
        ['decodeFlowed', (M: any) => [M.decodeFlowed(fl, false), M.decodeFlowed(fl, true)]],
        ['decodeQP', (M: any) => [b64(M.decodeQP(qp)), b64(M.decodeQP(qp, true))]],
        ['decodeBase64', (M: any) => [b64(M.decodeBase64(qp + h)), b64(M.decodeBase64Bytes(sjis(qp)))]],
      ] as const) {
        if (name === 'charsetLabel' && /constructor/.test(cs)) continue;   // 前は Object の関数を返した (mime.rs は空の名前)
        expect(run(() => f(New)), name + ' i=' + i + ' ' + JSON.stringify([h, p, cs, fl, qp])).toStrictEqual(run(() => f(Ref)));
      }
    }
  });
});

describe.skipIf(!process.env.KERNELS_MIME)('実物 (KERNELS_MIME)', () => {
  test('.eml・.mht', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(eml|mht|mhtml)$/i.test(e.name)) files.push(p); } };
    for (const d of process.env.KERNELS_MIME!.split(';')) walk(d);
    for (const f of files) {
      const m = new Uint8Array(fs.readFileSync(f));
      expect(norm(New.parseMime(m), New), f).toStrictEqual(norm(Ref.parseMime(m), Ref));
    }
    console.log('実物 ' + files.length + ' 個');
  });
});
