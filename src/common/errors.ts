// 【追加 0.563】エラーの種類。文言と name は Error と同じで、見分けるときだけ instanceof で見る。
//   UserError    利用者向け: 対応していない・大きすぎるなど、ファイルが壊れていなくても読めないとき
//   FormatError  形式の誤り: ファイルが壊れている、その形式ではない
//   内部のエラー (バグ) は今までどおり Error のまま。
// ほかの分野を import しない。Worker をまたぐとクラスは消えるので、またぐ所の見分けには使わない。
export class UserError extends Error {}
export class FormatError extends Error {}
