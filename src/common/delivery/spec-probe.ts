// 【追加 0.11011】簡易整合確認と本体の表示が使う表 (住所コード・地質の試験コード・CAD 製図基準の図面のファイル名・JIS X 0208・DTD) を
// rust/kernels の spec_tables.rs で引く薄い入口 (0.11342 までは lg-codes.ts・soil-test-codes.ts・cad-name.ts・spec-check.ts の TypeScript)。
// ほかの分野を import しない。
import { takeResult, utf16Bytes, withKernels } from '../wasm/kernels';

export const SpecOp = { Dtd: 1, ValidDate: 2, FiscalYear: 3, MachineDep: 4, LgName: 5, CadName: 6, CadIssues: 7, CadKind: 8, CadLabel: 9, SoilName: 10, SoilKey: 11, IsMgmt: 12, FixFor: 13, SpecCode: 14 } as const;   // 【変更 0.11012】12〜14

/* 表を引く (結果は JSON を読んだもの) */
export function specProbe<T>(op: (typeof SpecOp)[keyof typeof SpecOp], s: string): T {
  return withKernels((k, put) => {
    const w = put(utf16Bytes(s));
    if (k.spec_probe(op, w.ptr, s.length) !== 0) throw new Error('spec_probe ' + op);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as T;
  });
}
