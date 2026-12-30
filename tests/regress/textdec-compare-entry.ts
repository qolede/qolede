// 【追加 0.10041】textdec-compare.mjs が Chrome の中で動かす所 (rolldown でまとめる)。部品の文字コード (encoding_rs) と Chrome の TextDecoder を比べる。
import { provideKernels } from '../../src/common/wasm/kernels';
import { base64ToBytes } from '../../src/common/wasm/base64';
import { decodeCharset } from '../../src/common/mime';

const w = window as any;
w.provide = (b64: string) => provideKernels(base64ToBytes(b64) as Uint8Array<ArrayBuffer>);
/**
 * Chrome 158 が WHATWG Encoding の仕様と違う所 (部品の encoding_rs は仕様どおり):
 *   big5 の 2 字になる 4 つ (88 62・88 64・88 A3・88 A5 → Ê̄ Ê̌ ê̄ ê̌) を Chrome は対になっていない代用対にする。
 *   iso-2022-jp で ESC の後が切り替えでないとき、Chrome は U+FFFD を 1 つ少なく出す。
 */
function chromeBug(label: string, a: number[], want: string, got: string): boolean {
  if (label === 'big5') return /\x88[\x62\x64\xA3\xA5]/.test(String.fromCharCode(...a));
  if (label !== 'iso-2022-jp' || got.length !== want.length + 1 || !a.includes(0x1B)) return false;
  for (let i = 0; i < got.length; i++) if (got[i] === '\uFFFD' && got.slice(0, i) + got.slice(i + 1) === want) return true;
  return false;
}
/** [文字コード, バイト列] の並び → 違った所 (最初の 20 個) と数 */
w.cmp = (cases: [string, number[]][]) => {
  const bad: string[] = []; let n = 0, known = 0;
  const hex = (a: number[]) => a.map(x => x.toString(16).padStart(2, '0')).join(' ');
  for (const [label, a] of cases) {
    const u = new Uint8Array(a);
    const want = new TextDecoder(label).decode(u), got = decodeCharset(u, label);
    if (want !== got && chromeBug(label, a, want, got)) { known++; continue; }
    if (want !== got) { n++; if (bad.length < 20) bad.push(`${label} ${hex(a)} Chrome=${JSON.stringify(want)} 部品=${JSON.stringify(got)}`); }
  }
  return { n, bad, known };
};
