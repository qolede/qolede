// 【追加 0.442】長さの換算。Word の長さは twip (1/20 pt) で書く。
// docx (07-docx)・ページ割り (08-page-flow)・DOC (09-doc)・RTF の図形 (16-rtf-shape) が使う。0.441 までは 07-docx.ts にあった。
import { ptToPx } from './prelude';

export const TWIPS_PER_PT = 20;                              // 1pt = 20 twip
export const twPx = (t: number) => ptToPx(t / TWIPS_PER_PT);   // twip を CSS の画素にする
