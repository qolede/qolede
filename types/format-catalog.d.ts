// 【追加 0.842】起動画面のスクリプト (src/scripts/format-catalog.js) の const の型。本体の FormatId が読む。
// app-version.d.ts と同じく、起動画面のスクリプトの検査には入れない (const と重なるため)。
declare const QD_FORMATS: { id: string; name: string; note: string; rows: { ext: string[]; name: string; desc: string; spec: string; url: string }[] }[];
declare const QD_FORMAT_STD: { key: string; level: string; why: string; listed: string; source: string }[];
