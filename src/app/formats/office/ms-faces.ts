// 【追加 0.14291】太字の字形の無い MS 系の日本語の書体を、太さ 400 だけの書体として同じ名前で登録する。
// 画面の canvas に名前のまま bold を指定すると、Windows の Chrome は日本語の字を太くしないことがあり、幅も広がって行が折り返した。
// 太さ 400 だけの書体にすると太字が合成され、幅は変わらない (ooxml 0.91.2 は別名で同じ登録をしていた。0.92.0 はしない)。
// 端末に無い書体は登録しない (読めない登録があると、同じ名前の端末の書体が使われなくなるため)

// 1 つの書体の呼び名 (local() で探す名前でもある)
const REGULAR_ONLY: ReadonlyArray<ReadonlyArray<string>> = [
  ['MS Gothic', 'ＭＳ ゴシック', 'MS-Gothic'],
  ['MS PGothic', 'ＭＳ Ｐゴシック', 'MS-PGothic'],
  ['MS UI Gothic', 'MS-UIGothic'],
  ['MS Mincho', 'ＭＳ 明朝', 'MS-Mincho'],
  ['MS PMincho', 'ＭＳ Ｐ明朝', 'MS-PMincho'],
  ['HGGothicE', 'HGｺﾞｼｯｸE'], ['HGPGothicE', 'HGPｺﾞｼｯｸE'], ['HGSGothicE', 'HGSｺﾞｼｯｸE'],
  ['HGMinchoE', 'HG明朝E'], ['HGPMinchoE', 'HGP明朝E'], ['HGSMinchoE', 'HGS明朝E'],
  ['HGSoeiKakugothicUB', 'HG創英角ｺﾞｼｯｸUB'], ['HGPSoeiKakugothicUB', 'HGP創英角ｺﾞｼｯｸUB'], ['HGSSoeiKakugothicUB', 'HGS創英角ｺﾞｼｯｸUB'],
  ['HGMaruGothicMPRO', 'HG丸ｺﾞｼｯｸM-PRO'],
];
const WAIT_MS = 3000;   // 端末の書体が読めないときに表示を待たせ続けない

let done: Promise<void> | null = null;

async function register(): Promise<void> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
  const all = REGULAR_ONLY.flatMap((names) => {
    const src = names.map((n) => 'local("' + n + '")').join(', ');
    return names.map(async (name) => {
      const face = new FontFace(name, src, { weight: '400' });
      try { await face.load(); document.fonts.add(face); } catch { /* 端末に無い書体 */ }
    });
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(all), new Promise<void>((r) => { timer = setTimeout(r, WAIT_MS); })]);
  clearTimeout(timer);
}

// Office の表示・印刷・縮小画像の前に一度だけ登録する
export function registerMsFaces(): Promise<void> {
  return (done ??= register());
}
