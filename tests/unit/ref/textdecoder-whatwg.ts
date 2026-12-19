// 【追加 0.10041】試験用: ブラウザ (WHATWG Encoding、Chrome・Edge) と同じ字の TextDecoder。
//   部品の文字コードは encoding_rs (WHATWG) になった。比べる相手の凍結した TS が Node の TextDecoder (ICU) で読むと、
//   shift_jis の 0x80・euc-jp・big5・euc-kr・iso-2022-jp・windows-874・ibm866 がブラウザと違う字になる。アプリが動くのはブラウザなので、
//   比べる相手もブラウザと同じ字にする。表は tests/regress/make-whatwg-tables.mjs が Chrome の TextDecoder から作ったもの
//   (Shift_JIS の表は sjis-whatwg.ts)。ほかの文字コード (UTF-8・UTF-16・windows-1252・gb18030 など) は Node とブラウザで同じなので Node のまま。
//   使い方: beforeAll(useBrowserTextDecoder) / afterAll(restoreTextDecoder)。stream: true の読みは Node のまま。
import fs from 'node:fs';
import path from 'node:path';
import { JIS0208, sjisDecode } from './sjis-whatwg';

const bin = (name: string) => { const r = fs.readFileSync(path.join(__dirname, name)); return r.buffer.slice(r.byteOffset, r.byteOffset + r.length); };
const JIS0212 = new Uint16Array(bin('eucjp_jis0212.bin'));
const BIG5 = new Uint32Array(bin('big5.bin'));
const EUCKR = new Uint16Array(bin('euckr.bin'));
const SB: Record<string, Uint16Array> = { 'windows-874': new Uint16Array(bin('sb-windows-874.bin')), ibm866: new Uint16Array(bin('sb-ibm866.bin')) };
const BIG5_2: Record<number, string> = { 1133: '\u00CA\u0304', 1135: '\u00CA\u030C', 1164: '\u00EA\u0304', 1166: '\u00EA\u030C' };

/** 壊れた所: fatal なら投げる、でなければ U+FFFD */
class Fatal extends Error {}
const bad = (fatal: boolean) => { if (fatal) throw new Fatal(); return '\uFFFD'; };

function eucjp(b: Uint8Array, fatal: boolean): string {
  let s = '', lead = 0, x0212 = false;
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (lead === 0x8E && c >= 0xA1 && c <= 0xDF) { lead = 0; s += String.fromCharCode(0xFF61 - 0xA1 + c); continue; }
    if (lead === 0x8F && c >= 0xA1 && c <= 0xFE) { x0212 = true; lead = c; continue; }
    if (lead) {
      const l = lead; lead = 0;
      const cp = l >= 0xA1 && l <= 0xFE && c >= 0xA1 && c <= 0xFE ? (x0212 ? JIS0212 : JIS0208)[(l - 0xA1) * 94 + c - 0xA1] : 0;
      x0212 = false;
      if (cp) { s += String.fromCharCode(cp); continue; }
      if (c < 0x80) i--;
      s += bad(fatal); continue;
    }
    if (c < 0x80) s += String.fromCharCode(c);
    else if (c === 0x8E || c === 0x8F || (c >= 0xA1 && c <= 0xFE)) lead = c;
    else s += bad(fatal);
  }
  if (lead) s += bad(fatal);
  return s;
}

function big5(b: Uint8Array, fatal: boolean): string {
  let s = '', lead = 0;
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (lead) {
      const l = lead; lead = 0;
      const ptr = (c >= 0x40 && c <= 0x7E) || (c >= 0xA1 && c <= 0xFE) ? (l - 0x81) * 157 + c - (c < 0x7F ? 0x40 : 0x62) : -1;
      if (BIG5_2[ptr]) { s += BIG5_2[ptr]; continue; }
      const cp = ptr >= 0 ? BIG5[ptr] : 0;
      if (cp) { s += String.fromCodePoint(cp); continue; }
      if (c < 0x80) i--;
      s += bad(fatal); continue;
    }
    if (c < 0x80) s += String.fromCharCode(c);
    else if (c >= 0x81 && c <= 0xFE) lead = c;
    else s += bad(fatal);
  }
  if (lead) s += bad(fatal);
  return s;
}

function euckr(b: Uint8Array, fatal: boolean): string {
  let s = '', lead = 0;
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (lead) {
      const l = lead; lead = 0;
      const cp = c >= 0x41 && c <= 0xFE ? EUCKR[(l - 0x81) * 190 + c - 0x41] : 0;
      if (cp) { s += String.fromCharCode(cp); continue; }
      if (c < 0x80) i--;
      s += bad(fatal); continue;
    }
    if (c < 0x80) s += String.fromCharCode(c);
    else if (c >= 0x81 && c <= 0xFE) lead = c;
    else s += bad(fatal);
  }
  if (lead) s += bad(fatal);
  return s;
}

function single(t: Uint16Array, b: Uint8Array, fatal: boolean): string {
  let s = '';
  for (const c of b) s += c < 0x80 ? String.fromCharCode(c) : t[c - 0x80] ? String.fromCharCode(t[c - 0x80]) : bad(fatal);
  return s;
}

/** WHATWG の iso-2022-jp decoder (状態と「出したか」の印も仕様のとおり。-1 は終わり) */
function iso2022jp(b: Uint8Array, fatal: boolean): string {
  const ASCII = 0, ROMAN = 1, KATA = 2, LEAD = 3, TRAIL = 4, ESC0 = 5, ESC = 6;
  let s = '', st = ASCII, outSt = ASCII, lead = 0, flag = false;
  const q: number[] = [];   // 読み直すバイト
  let i = 0;
  for (;;) {
    const c = q.length ? q.shift()! : i < b.length ? b[i++] : -1;
    switch (st) {
      case ASCII: case ROMAN:
        if (c === 0x1B) { st = ESC0; break; }
        if (c === -1) return s;
        flag = false;
        if (st === ROMAN && c === 0x5C) s += '\u00A5';
        else if (st === ROMAN && c === 0x7E) s += '\u203E';
        else if (c <= 0x7F && c !== 0x0E && c !== 0x0F) s += String.fromCharCode(c);
        else s += bad(fatal);
        break;
      case KATA:
        if (c === 0x1B) { st = ESC0; break; }
        if (c === -1) return s;
        flag = false;
        s += c >= 0x21 && c <= 0x5F ? String.fromCharCode(0xFF61 - 0x21 + c) : bad(fatal);
        break;
      case LEAD:
        if (c === 0x1B) { st = ESC0; break; }
        if (c === -1) return s;
        flag = false;
        if (c >= 0x21 && c <= 0x7E) { lead = c; st = TRAIL; } else s += bad(fatal);
        break;
      case TRAIL:
        if (c === 0x1B) { st = ESC0; s += bad(fatal); break; }
        st = LEAD;
        if (c >= 0x21 && c <= 0x7E) { const cp = JIS0208[(lead - 0x21) * 94 + c - 0x21]; s += cp ? String.fromCharCode(cp) : bad(fatal); break; }
        if (c === -1) q.unshift(c);
        s += bad(fatal);
        break;
      case ESC0:
        if (c === 0x24 || c === 0x28) { lead = c; st = ESC; break; }
        q.unshift(c); flag = false; st = outSt; s += bad(fatal);
        break;
      case ESC: {
        const l = lead; lead = 0;
        const ns = l === 0x28 && c === 0x42 ? ASCII : l === 0x28 && c === 0x4A ? ROMAN : l === 0x28 && c === 0x49 ? KATA : l === 0x24 && (c === 0x40 || c === 0x42) ? LEAD : -1;
        if (ns >= 0) { st = outSt = ns; const was = flag; flag = true; if (was) s += bad(fatal); break; }
        q.unshift(l, c); flag = false; st = outSt; s += bad(fatal);
        break;
      }
    }
  }
}

const NodeTD = globalThis.TextDecoder;
const OWN: Record<string, (b: Uint8Array, fatal: boolean) => string> = {
  shift_jis: (b, f) => { const s = sjisDecode(b, f); if (s == null) throw new Fatal(); return s; },
  'euc-jp': eucjp, big5, 'euc-kr': euckr, 'iso-2022-jp': iso2022jp,
  'windows-874': (b, f) => single(SB['windows-874'], b, f), ibm866: (b, f) => single(SB.ibm866, b, f),
};
const bytesOf = (x?: AllowSharedBufferSource) => x == null ? new Uint8Array(0) : x instanceof Uint8Array ? x
  : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x as ArrayBuffer);

/** ブラウザと同じ字で読む (label の確かめと encoding・fatal・ignoreBOM は Node の TextDecoder に任せる) */
export function whatwgDecode(label: string, b: Uint8Array, fatal = false): string {
  const enc = new NodeTD(label).encoding, f = OWN[enc];
  if (!f) return new NodeTD(label, { fatal }).decode(b);
  try { return f(b, fatal); } catch (e) { if (e instanceof Fatal) throw new TypeError('The encoded data was not valid for encoding ' + enc); throw e; }
}
class BrowserTextDecoder {
  private readonly node: TextDecoder;
  constructor(label = 'utf-8', opt?: TextDecoderOptions) { this.node = new NodeTD(label, opt); }
  get encoding() { return this.node.encoding; }
  get fatal() { return this.node.fatal; }
  get ignoreBOM() { return this.node.ignoreBOM; }
  decode(input?: AllowSharedBufferSource, opt?: TextDecodeOptions): string {
    if (!OWN[this.node.encoding] || opt?.stream) return this.node.decode(input, opt);
    return whatwgDecode(this.node.encoding, bytesOf(input), this.node.fatal);
  }
}
export function useBrowserTextDecoder() { globalThis.TextDecoder = BrowserTextDecoder as unknown as typeof TextDecoder; }
export function restoreTextDecoder() { globalThis.TextDecoder = NodeTD; }
