// =================================================================================================
// 【追加 0.1120】Word の数式 (OMML、m:oMath・m:oMathPara) を MathML にして描く (内蔵の docx の簡易表示)
//
// 【変更 0.11211】OMML の各要素を MathML の木にする所 (分数・上付き下付き・根号・大型演算子・かっこ・行列など) は
//   rust/kernels/src/office/common/omml.rs の omml_math。ここは要素を elTree にして渡し、返った木 (odf-math の MNode) を受けるだけ。
//   0.11208 までの TypeScript は tests/unit/ref/omml-ts.ts。作るのは自前の木で、元の XML の要素・属性は写さない (文字だけを写す) ので、スクリプトなどは入らない。
// 対応: 文字の並び (m:r。数字・文字・演算子に分ける、m:sty・m:nor)・分数 (m:f)・上付き下付き (m:sSub・m:sSup・m:sSubSup・m:sPre)・
//   根号 (m:rad)・大型演算子 (m:nary)・かっこ (m:d)・関数 (m:func)・アクセント (m:acc)・上線下線 (m:bar)・まとめ記号 (m:groupChr)・
//   上下の極限 (m:limLow・m:limUpp)・行列 (m:m)・式の並び (m:eqArr)・囲み (m:box・m:borderBox)・見えない (m:phant)。
// 知らない要素は中身をそのまま並べる (文字は消さない)。
// =================================================================================================
import { takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';
import { elTree } from '../common/prelude';
import type { MNode } from '../odf/math';

/* 【追加 0.3485】大型演算子の上下の位置の既定 (int: 積分、nary: ほか)。文書の m:mathPr から */
export interface OmmlLimits { int: string; nary: string; }
function math(el: Element, para: boolean, display: boolean, lim?: OmmlLimits | null): MNode[] {   // Word の数式 (OMML) を部品で読み、数式の木にする
  const text = elTree(el).join('');
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.omml_math(t.ptr, text.length, para ? 1 : 0, display ? 1 : 0, (lim?.int ?? 'subSup') === 'undOvr' ? 1 : 0, (lim?.nary ?? 'undOvr') === 'undOvr' ? 1 : 0);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as MNode[];
  });
}
/* m:oMath を 1 つの math 要素の木にする。display は m:oMathPara の中なら block */
export function ommlToMath(oMath: Element, display: boolean, lim?: OmmlLimits | null): MNode { return math(oMath, false, display, lim)[0]; }
/* m:oMathPara の中の式 (m:oMath) を並べたもの */
export function ommlParaMaths(para: Element, lim?: OmmlLimits | null): MNode[] { return math(para, true, true, lim); }
