// 【追加 0.1192】地質・土質調査成果電子納品要領 R8.2 第 6 編 表 4-2〜4-6 の試験コード (土質試験及び地盤調査管理ファイル GRNDTST.XML の <試験コード>)。
// 【変更 0.11011】表と規格・基準の番号の見比べは rust/kernels の spec_tables.rs (0.11342 までの TypeScript は tests/unit/ref/spec-check-ts/soil-test-codes.ts)。
// ここは spec-probe で引く薄い入口。ほかの分野を import しない (spec-check と本体の表示の両方から使う)。
import { SpecOp, specProbe } from './spec-probe';

/** 試験コードの試験名称。表に無ければ '' */
export function soilTestName(code: string): string { return specProbe<string>(SpecOp.SoilName, code); }
/** 規格・基準の番号から年を除いたもの (例 'JGS 0561-2020' → 'JGS0561')。比べるときに使う */
export function soilStdKey(v: string): string { return specProbe<string>(SpecOp.SoilKey, v); }

// 【変更 0.10946】地質・土質の測地系のコードの名前 (geodeticName) は rust/kernels の geotech.rs の geodetic_name に移した (土質試験の表・柱状図が使う)
