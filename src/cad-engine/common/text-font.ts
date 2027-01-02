// 【追加 0.4062】DXF・DWG の文字スタイルの書体の名前から、画面で使う TrueType の書体名を決める。
//   AutoCAD は TrueType の文字を、大文字の高さが文字の高さになる大きさで描く (Autodesk Viewer で landscape_plan の Arial の題字が
//   文字の高さ 1.008 に対して大文字の高さ約 1.09 で出る)。0.4061 までは書体を見ずにすべて MS ゴシックで、字の枠 (em) の高さを文字の高さに
//   していたので、Arial の文字が細く約 3 割小さく出た。
//   SHX の書体 (romans.shx など) と日本語の書体 (MS ゴシック・MS 明朝・メイリオ・游ゴシックなど) は今までどおり MS ゴシックで描くので null を返す。

/* よく使われる書体のファイル名 (拡張子を除き小文字) → 書体名。太字・斜体のファイルは同じ書体名 */
const FILE_FAMILY: Record<string, string> = {
  arial: 'Arial', arialbd: 'Arial', ariali: 'Arial', arialbi: 'Arial', ariblk: 'Arial Black', arialn: 'Arial Narrow', arialnb: 'Arial Narrow',
  times: 'Times New Roman', timesbd: 'Times New Roman', timesi: 'Times New Roman', timesbi: 'Times New Roman',
  cour: 'Courier New', courbd: 'Courier New', couri: 'Courier New', courbi: 'Courier New',
  verdana: 'Verdana', verdanab: 'Verdana', tahoma: 'Tahoma', tahomabd: 'Tahoma', calibri: 'Calibri', calibrib: 'Calibri', cambria: 'Cambria',
  segoeui: 'Segoe UI', georgia: 'Georgia', trebuc: 'Trebuchet MS', impact: 'Impact', comic: 'Comic Sans MS', consola: 'Consolas',
  century: 'Century', gothic: 'Century Gothic', bookos: 'Bookman Old Style', garamond: 'Garamond', isocpeur: 'ISOCPEUR', isocteur: 'ISOCTEUR',
};
/* 日本語の書体 (今までどおり MS ゴシックで描く)。ファイル名・書体名のどちらでも見る */
const JAPANESE = /^(?:@)?(?:ms|ｍｓ|msp|ms\s*p|ms\s*ui|meiryo|meiryob|yu|yugoth|yumin|hg|hgr|hgp|hgs|ipa|takao|noto\s*sans\s*(?:cjk|jp)|biz|ud)|ゴシック|明朝|メイリオ|游|ＭＳ|ＨＧ/i;

/* 書体のファイル名 (ARIAL.TTF・C:\Windows\Fonts\times.ttf) か書体名 (Arial・Times New Roman) から、画面で使う TrueType の書体名。
 *  SHX・日本語の書体・分からない名前は null (今までどおり描く)。isFamily は名前が書体名 (DXF の拡張データの 1000・MTEXT の \f) のとき。
 *  ファイル名 (STYLE の 3・DWG の書体のファイル) の拡張子の無いもの (txt・romans など) は AutoCAD では SHX なので null */
export function ttfFamily(name: string | null | undefined, isFamily = false): string | null {
  const raw = String(name || '').trim();
  if (!raw || raw.length > 80) return null;
  const base = raw.replace(/^.*[\\/]/, '');
  const m = /^(.*)\.([a-z0-9]{2,4})$/i.exec(base);
  const ext = m ? m[2].toLowerCase() : '';
  const stem = m ? m[1] : base;
  if (ext === 'shx' || ext === 'shp') return null;
  if (JAPANESE.test(stem) || /[^\x20-\x7e]/.test(stem)) return null;
  const key = stem.toLowerCase(), known = Object.hasOwn(FILE_FAMILY, key) ? FILE_FAMILY[key] : undefined;
  if (known) return known;
  // 拡張子の付いた知らないファイル (ttf・ttc・otf) はファイル名からは書体名が分からないので使わない。拡張子の無い名前は書体名とみなす
  if (ext || !isFamily) return null;
  if (!/^[A-Za-z][A-Za-z0-9 \-]*$/.test(stem)) return null;
  return stem;
}
