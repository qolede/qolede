// 【追加 0.13431】本文の機種依存文字を拾う、画面に触らない部分 (「本文で探す」の「機種依存文字を探す」が使う。delivery/fulltext-search)。
//   ・機種依存文字の決まりは簡易整合確認と同じ (JIS X 0208 に無い字。common/delivery/spec-check の machineDependentChar)。
//   ・2 つに分ける。'main': 囲み文字・ローマ数字・単位の組文字・機種ごとの漢字 (髙・﨑 など)・外字・そのほか。
//     'latin': 欧文の字と記号 (é・–・• など。本文ではよく出るので、頼まれたときだけ数える)。
//   ・本文の取り出しで混じる見えない字 (改行しない空白・字形の選択・記号の書体の置き換え先 U+F0xx など) は数えない。
//     PDF・DjVu は、漢字の代わりに部首の字 (U+2E80〜2FDF) が取り出されることがあるので、それも数えない。
import { machineDependentChar } from '../delivery/spec-check';

// 機種依存文字の 2 つの分け方 (上の説明)
export type DepClass = 'main' | 'latin';
export interface DepHit { start: number; len: number; ch: string; n: number; }   // n: その本文の中で、同じ字の何番目か (0 始まり)
export interface DepScan { hits: DepHit[]; counts: Map<string, number>; }   // hits は字ごとに DEP_KEEP 件まで。counts は全部の数

const DEP_KEEP = 50;      // 1 つの本文で、1 つの字について場所を覚える数
const DEP_SLICE = 65536;  // この字数ごとに手を離せるようにする
const VENDOR_SYMBOLS = new Set([0x2116, 0x2121, 0x2211, 0x221F, 0x222E, 0x22BF, 0x301D, 0x301F]);   // № ℡ ∑ ∟ ∮ ⊿ 〝 〟
const memo = new Map<number, DepClass | ''>();

// 本文の取り出しで混じる、数えない見えない字か
function invisible(c: number): boolean {
  return (c >= 0x80 && c <= 0xA0) || c === 0xAD || (c >= 0x200B && c <= 0x200F) || (c >= 0x2028 && c <= 0x202E) || (c >= 0x2060 && c <= 0x2064)
    || c === 0xFEFF || c === 0xFFFD || (c >= 0xFE00 && c <= 0xFE0F) || (c >= 0xE0100 && c <= 0xE01EF) || (c >= 0xF000 && c <= 0xF0FF);
}

/* 1 字の分類。機種依存文字でなければ '' */
export function depClass(c: number): DepClass | '' {
  if (c < 0x80 || (c >= 0xFF61 && c <= 0xFF9F) || invisible(c)) return '';
  let v = memo.get(c);
  if (v === undefined) {
    if (!machineDependentChar(String.fromCodePoint(c))) v = '';
    else v = c < 0x2460 && !(c >= 0x2160 && c <= 0x217F) && !VENDOR_SYMBOLS.has(c) ? 'latin' : 'main';
    memo.set(c, v);
  }
  return v;
}

/* text の機種依存文字を拾う。長い本文は途中で何度か yield する (呼ぶ側が手を離せる) */
export function* depScanSteps(text: string, o: { latin: boolean; radicals: boolean }): Generator<void, DepScan> {
  const hits: DepHit[] = [], counts = new Map<string, number>();
  let next = DEP_SLICE;
  for (let i = 0; i < text.length; i++) {
    if (i >= next) { next = i + DEP_SLICE; yield; }
    const c = text.codePointAt(i)!;
    const len = c > 0xFFFF ? 2 : 1;
    if (c >= 0x80) {
      const k = !o.radicals && c >= 0x2E80 && c <= 0x2FDF ? '' : depClass(c);
      if (k === 'main' || (k === 'latin' && o.latin)) {
        const ch = text.slice(i, i + len), n = counts.get(ch) || 0;
        counts.set(ch, n + 1);
        if (n < DEP_KEEP) hits.push({ start: i, len, ch, n });
      }
    }
    i += len - 1;
  }
  return { hits, counts };
}

/* 字の番号 (U+2460 の形) */
export const codeLabel = (ch: string): string => 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');

/* 字ごとの数を、多い順に「① 12、㎡ 5 ほか 3 種類」の形に */
export function depTotals(counts: Map<string, number>, max = 12): string {
  const all = [...counts].sort((a, b) => b[1] - a[1]);
  return all.slice(0, max).map(([ch, n]) => ch + ' ' + n).join('、') + (all.length > max ? ' ほか ' + (all.length - max) + ' 種類' : '');
}
