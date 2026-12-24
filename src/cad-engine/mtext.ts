// 【追加 0.3431】MTEXT の書式の読み取り。文字の並びを、段落 (MtPara) と、その中の字の並び (MtRun・タブ・積み上げ) に分ける。
//   0.2281 までは書式を正規表現で外すだけで、次の誤りがあった (DXF の OSS との突き合わせ dxf-oss-1212 の E3・E4・E5)。
//   ・{ } の中の積み上げ (\S…;) が { から ; までの書式として消えた ({\H0.7x;\S+0.1^-0.2;} の公差が出ない)
//   ・\N (段の区切り、引数なし) を「; まで」の書式として外し、次の ; までの字が消えた
//   ・\X (寸法の文字の寸法線の上と下の区切り) をそのまま出した
//   書式の読み方は AutoCAD の DXF Reference (MTEXT の Inline codes) と ezdxf (MIT) の tools/text.py の MTextParser に合わせた。
//   ・\P・^J (改行) = 段落の区切り、\X = 段落の区切り (寸法線の下へ)、\N = 段の区切り
//   ・\H…; 高さ (x が付けば倍率)、\W…; 幅の倍率、\Q…; 斜体の角度、\T…; 字間、\C…; 色 (ACI)、\c…; 色 (RGB。値は BGR の順)、
//     \f…;・\F…; 書体 (|b1 太字・|i1 斜体)、\A…; 行の中の縦の揃え、\p…; 段落 (i 1 行目の字下げ・l 左・r 右・q 揃え・t タブの位置。
//     どれも文字の高さの倍数)、\L\l 下線、\O\o 上線、\K\k 取り消し線、\~ 改行しない空白、\S…; 積み上げ (^ / #)
//   ・\\ \{ \} は字、{ } は書式の範囲、\U+XXXX・\M+nXXXX・%%d などは decode に任せる
//   書式は { } の中だけに効く (外へ出たら戻す)。段落の書式 (\p) は次の段落にも引き継ぐ。

import { kernelsF64, openKernels, u16String } from '../common/kernels';   // 【追加 0.11121】
import type { KernelsExports } from '../common/kernels';

/** 字の書式。h・wf・trk は MTEXT の文字の高さ (40) に対する倍率で、obl は度 */
export interface MtStyle {
  h: number; wf: number; obl: number; trk: number;
  aci: number | null; rgb: number | null;   // 色 (null なら図形の色)。rgb は 0xRRGGBB
  font: string; bold: boolean; italic: boolean;
  ul: boolean; ol: boolean; st: boolean;    // 下線・上線・取り消し線
}
/** 段落の書式。字下げ・タブの位置は文字の高さの倍数。align は 0 既定 (付け位置に従う)・1 左・2 右・3 中・4 両端・5 均等 */
export interface MtParaProps { indent: number; left: number; right: number; align: number; tabs: Array<{ at: number; kind: 'l' | 'c' | 'r' }>; }
export type MtItem =
  | { k: 'text'; s: string; st: MtStyle }
  | { k: 'tab'; st: MtStyle }
  | { k: 'stack'; a: string; b: string; kind: '' | '^' | '/' | '#'; st: MtStyle };
export interface MtPara { props: MtParaProps; items: MtItem[]; column: boolean; }   // column: 段の区切り (\N) の後の段落

const unmark = (t: string) => /[\uFDD0-\uFDD2]/.test(t) ? t.replace(/[\uFDD0-\uFDD2]/g, c => (c === '\uFDD0' ? '\\' : c === '\uFDD1' ? '{' : '}')) : t;   // 仮の字を \・{・} に戻す
const SAME = (s: string) => s;   // そのまま返す

export function defaultMtStyle(): MtStyle {   // MTEXT の書式の初めの値
  return { h: 1, wf: 1, obl: 0, trk: 1, aci: null, rgb: null, font: '', bold: false, italic: false, ul: false, ol: false, st: false };
}
// 段落の書式の初期値 (字下げ・左右の余白 0、左揃え、タブなし)
export function defaultMtParaProps(): MtParaProps { return { indent: 0, left: 0, right: 0, align: 0, tabs: [] }; }

/**
 * MTEXT の文字を段落に分ける。decode は字の並びに掛ける置き換え (%%d・\U+XXXX など。model の decodeCadTextCodes)。
 * base を渡すと、それを書式の始まりにする (文字スタイルの幅係数・斜体)。height は MTEXT の文字の高さ (40)。\H の値 (x の無いもの) を倍率に直す
 * 【変更 0.11121】読みは rust/kernels の cad_mtext.rs (cad_mtext_parse)。ここは記録から段落・字・書式の物を作るだけ
 * (0.11114 までの読みは凍結した tests/unit/ref/mtext-ts.ts)。書式は変えるたびに新しい物 (前と同じ)。decodeCadTextCodes は部品の中で掛け、
 * ほかの decode はここで掛ける
 */
let K: KernelsExports | null = null;
const KEYS = ['h', 'wf', 'trk', 'obl', 'aci', 'rgb', 'font', 'bold', 'italic', 'ul', 'ol', 'st'] as const;
const STACK_KIND = ['', '^', '/', '#'] as const;
const TAB_KIND = ['l', 'c', 'r'] as const;
// MTEXT の文字列 raw (書式の符号つき) を段落 (MtPara) の並びにする。decode は文字の変換 (部品内か JS か)、base は既定の書式、height は文字の高さ
export function parseMtext(raw: string, decode: (s: string) => string = SAME, base?: Partial<MtStyle>, height = 0): MtPara[] {
  const s = raw || '';
  const st0: MtStyle = { ...defaultMtStyle(), ...(base || {}) };
  const mode = decode === SAME ? 0 : (decode as { inKernel?: boolean }).inKernel ? 1 : 2;
  const num = (v: unknown) => typeof v === 'number' ? v : NaN;   // 数でなければ NaN にする
  const kk = (K ??= openKernels()), n = s.length, nb = Math.max(8, n * 2), p = kk.alloc8(nb) >>> 0;
  let F: Float64Array, S = '';
  try {
    const T = new Uint16Array(kk.memory.buffer, p, n);
    for (let i = 0; i < n; i++) T[i] = s.charCodeAt(i);
    kk.cad_mtext_parse(p, n, num(st0.h), num(st0.wf), num(st0.trk), (st0.ul ? 1 : 0) | (st0.ol ? 2 : 0) | (st0.st ? 4 : 0), height, mode);
    const rp = kk.result_ptr() >>> 0, rn = kk.result_len() >>> 0;
    S = u16String(new Uint16Array(kk.memory.buffer.slice(rp, rp + (rn & ~1))));
    kk.result_clear();
    F = kernelsF64(kk).slice();
    kk.f64_free();
  } finally { kk.free8(p, nb); }
  if (kk.memory.buffer.byteLength > 32 << 20) K = null;
  const txt = (at: number, len: number) => { const t = S.slice(at, at + len); return mode === 2 ? unmark(decode(t)) : t; };   // 範囲の文字を取り出す (mode 2 は書き方の印も戻す)
  const styles: MtStyle[] = [st0], pps: MtParaProps[] = [defaultMtParaProps()], paras: MtPara[] = [];
  let cur: MtPara = null as unknown as MtPara;
  for (let i = 0; i < F.length;) {
    switch (F[i]) {
      case 10: {
        const x: MtStyle = { ...styles[F[i + 1]] }, m = F[i + 2];
        let j = i + 3;
        for (let q = 0; q < m; q++) {
          const f = F[j];
          if (f === 6) { x.font = S.slice(F[j + 1], F[j + 1] + F[j + 2]); j += 3; continue; }
          const v = F[j + 1], key = KEYS[f];
          if (f <= 3) (x as unknown as Record<string, number>)[key] = v;
          else if (f <= 5) (x as unknown as Record<string, number | null>)[key] = Number.isNaN(v) ? null : v;
          else (x as unknown as Record<string, boolean>)[key] = v !== 0;
          j += 2;
        }
        styles.push(x);
        i = j;
        break;
      }
      case 11: {
        const nt = F[i + 5], tabs: MtParaProps['tabs'] = [];
        for (let q = 0; q < nt; q++) tabs.push({ at: F[i + 6 + 2 * q], kind: TAB_KIND[F[i + 7 + 2 * q]] });
        pps.push({ indent: F[i + 1], left: F[i + 2], right: F[i + 3], align: F[i + 4], tabs });
        i += 6 + 2 * nt;
        break;
      }
      case 12: cur = { props: pps[F[i + 1]], items: [], column: !!F[i + 2] }; paras.push(cur); i += 3; break;
      case 13: cur.props = pps[F[i + 1]]; i += 2; break;
      case 1: cur.items.push({ k: 'text', s: txt(F[i + 2], F[i + 3]), st: styles[F[i + 1]] }); i += 4; break;
      case 2: cur.items.push({ k: 'tab', st: styles[F[i + 1]] }); i += 2; break;
      case 3: cur.items.push({ k: 'stack', a: txt(F[i + 2], F[i + 3]), b: txt(F[i + 4], F[i + 5]), kind: STACK_KIND[F[i + 6]], st: styles[F[i + 1]] }); i += 7; break;
      default: i = F.length;
    }
  }
  return paras;
}
/** 段落の並びを書式の無い字に戻す (積み上げは a/b、タブは \t、段落・段の区切りは改行) */
export function mtextParasToPlain(paras: MtPara[]): string {
  return paras.map(p => p.items.map(it => it.k === 'text' ? it.s : it.k === 'tab' ? '\t' : stackPlain(it.a, it.b)).join('')).join('\n');
}
function stackPlain(a: string, b: string) {   // 積み上げ文字を「分子/分母」の 1 行にする (片方だけならそれだけ)
  const num = a.trim(), den = b.trim();
  if (num && den) return num + '/' + den;
  return num || den;
}
