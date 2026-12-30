// 【変更 0.3351】office-core/rtf.ts から移した (DynaCAD の貼り付けた表 (cad-engine/dcz) も使う)。
// WMF (頭 18 バイト + 命令) から、EMF を包んだ注釈 (META_ESCAPE の MFCOMMENT、識別子 "WMFC"。MS-WMF 2.3.3.1) を取り出す。
// 返り値: emf は注釈をつないだ EMF (無ければ null)、wmf は注釈を外した WMF (頭の大きさの欄も直す。注釈が無ければ b そのもの)
// 【変更 0.9771】読み方は rust/kernels (metafile.rs の wmfc_split) に移した (EMF・WMF の図を SVG にする所と同じ所)。
//   0.9371 までの TypeScript は tests/unit/ref/wmfc-ts.ts に凍結してある。結果は同じ
import { splitWmfcK } from './wasm/metafile-kernels';
export function splitWmfc(b: Uint8Array): { emf: Uint8Array | null; wmf: Uint8Array } { return splitWmfcK(b); }   // WMF の中に入れた EMF を取り出す (無ければ emf は null)
