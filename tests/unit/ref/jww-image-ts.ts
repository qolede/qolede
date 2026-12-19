// 【追加 0.10021】0.9943 の src/cad-engine/jww-image.ts の jwwImageTrim と jww-embed.ts の jwwHasEmbed を凍結したもの (tests/unit/ref/jww-9851-ts.ts が使う)。
//   部品 (rust/kernels の jww_image.rs) に移した。

/** 【追加 0.3404】画像のトリミングの値 (^@BM の 4〜6 番目 = 左・下・幅。画像の幅に対する割合で、Jw_cad はトリミングした部分を元の位置に置き、
 *  文字の始点をその左下に移す)。トリミングしていない (0,0,1・値が無い) なら null。値の意味は cad-viewer-plus (MIT) の jwwImage.ts による */
export function jwwImageTrim(ref: { width: number; height: number; extra: string[] }): { left: number; bottom: number; width: number; aspect: number } | null {
  const [left, bottom, width] = ref.extra.slice(0, 3).map(v => v === '' ? NaN : Number(v));
  if (!(width > 0) || !Number.isFinite(width)) return null;
  const l = Number.isFinite(left) ? left : 0, b = Number.isFinite(bottom) ? bottom : 0;
  if (width === 1 && l === 0 && b === 0) return null;
  return { left: l, bottom: b, width, aspect: Math.abs(ref.height / ref.width) };
}

const DATE = '(?:GEE|GE|G|E|Y|y|ma|m(?![m12])|d|wa|w|h|H|M|S|n|N|J[1-9]?|j)';
const TOKEN = new RegExp('&F[1-9]?|&f(?!s)|%f[1-9a-f]?|\\$[fF]|%SS|%ss|%SP|%sp|%m[m12]|=[Ff]|[&%$_=]' + DATE, 'g');
/** 埋め込み文字の記号を含むか (読み取りのときの印付け) */
export function jwwHasEmbed(text: string): boolean {
  TOKEN.lastIndex = 0;
  const hit = TOKEN.test(text);
  TOKEN.lastIndex = 0;
  return hit;
}
