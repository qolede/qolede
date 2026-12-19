// 【追加 0.10041】試験用の文字の表を Chrome (Edge) の TextDecoder から作る。部品の文字コードを encoding_rs (WHATWG) に換えたので、
// 比べる相手の凍結した TS もブラウザと同じ字で読む (tests/unit/ref/textdecoder-whatwg.ts)。Node (ICU) とブラウザで字が違う文字コードだけ。
//   node tests/regress/make-whatwg-tables.mjs   (WEB ブラウザは Edge。QD_BROWSER に実行ファイルの場所を書けば、それを使う)
//   作るもの (tests/unit/ref/): eucjp_jis0212.bin (8F xx yy、Uint16 94×94)・big5.bin (Uint32 126×157、2 字になる 4 つは 0)・
//   euckr.bin (Uint16 126×190)・sb-windows-874.bin・sb-ibm866.bin (0x80〜0xFF、Uint16 128)。0 は表に無い
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../unit/ref');
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
try {
  const page = await browser.newPage();
  const t = await page.evaluate(() => {
    const one = (label, bytes) => { const s = new TextDecoder(label).decode(new Uint8Array(bytes)); const cp = s.codePointAt(0) ?? 0; return s !== '\uFFFD' && String.fromCodePoint(cp) === s ? cp : 0; };
    const r = { jis0212: [], big5: [], euckr: [], w874: [], ibm866: [] };
    for (let l = 0xA1; l <= 0xFE; l++) for (let c = 0xA1; c <= 0xFE; c++) r.jis0212.push(one('euc-jp', [0x8F, l, c]));
    for (let l = 0x81; l <= 0xFE; l++) for (let p = 0; p < 157; p++) r.big5.push(one('big5', [l, p < 63 ? 0x40 + p : 0x62 + p]));
    for (let l = 0x81; l <= 0xFE; l++) for (let p = 0; p < 190; p++) r.euckr.push(one('euc-kr', [l, 0x41 + p]));
    for (let b = 0x80; b <= 0xFF; b++) { r.w874.push(one('windows-874', [b])); r.ibm866.push(one('ibm866', [b])); }
    return r;
  });
  const put = (name, a) => { fs.writeFileSync(path.join(out, name), Buffer.from(a.buffer)); console.log(name, a.length, '個、字のあるもの', a.filter(x => x).length); };
  put('eucjp_jis0212.bin', Uint16Array.from(t.jis0212));
  put('big5.bin', Uint32Array.from(t.big5));
  put('euckr.bin', Uint16Array.from(t.euckr));
  put('sb-windows-874.bin', Uint16Array.from(t.w874));
  put('sb-ibm866.bin', Uint16Array.from(t.ibm866));
  console.log('Chrome', browser.version());
} finally { await browser.close(); }
