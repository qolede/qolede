// =================================================================================================
// 【追加 0.3405】Jw_cad の埋め込み文字 (ファイル名・保存日時・今日の日付・縮尺) を置き換える。
//   Jw_cad は「プリンタ出力時の埋め込み文字」の設定 (図面ではなく Jw_cad 側の設定。既定はオフ) のときだけ、印刷で置き換え、
//   「画面にも変換表示する」なら画面でも置き換える。Qolede も設定 (既定はオフ) でオンにしたときだけ、画面と印刷の両方で置き換える。
//   記号と意味は Jw_cad の解説 (jwcad.s-projects.net の「特殊な文字」・jw_cad の FAQ) による:
//     ファイル名  &F フルパス (Qolede では成果品の中の場所)・&F1〜&F9 図面のフォルダから上に数えて n 個目のフォルダ名・
//                 &f 拡張子なしの名前・%f 拡張子つきの名前・%f1〜%ff 名前を n バイトまで ($f・$F は古い書き方)
//     保存日時    =y 西暦の下 2 桁・=Y 元号の年・=E 元号の年 (元年は「元」)・=G 元号・=GE 元号と年・=GEE 元号と年と「年」・
//                 =m 月・=ma JAN〜DEC・=d 日・=w 曜日・=wa SUN〜SAT・=h 時 (12 時間)・=H 時 (24 時間)・=M 分・=S 秒・
//                 =n AM/PM・=N 前/後・=J 日付 (令和 8 年 12 月 12 日の形)・=F 日付と時刻 (2026/12/12 14:30:10)・=f 日付 (2026/12/12)
//     今日の日時  同じ文字を & % $ _ で書く (&J1〜&J9 の数字は均等割付の字数で、Qolede は使わない)
//     縮尺        %SS 1/100 (倍尺は 10/1)・%ss 分母 (倍尺は分子)・%SP %sp 印刷の倍率を補った縮尺 (Qolede は %SS %ss と同じ)
//   1 桁の数は、先頭が & か _ なら前に半角の空白、= か % なら前に 0、$ なら後ろに半角の空白を付ける。
//     ファイルのメモ  %mm 全部・%m1 1 行目・%m2 2 行目
//   1 つの文字に埋め込み文字が 2 つ以上あれば、Jw_cad と同じに置き換えない。作図時間 (%T) は図面に値が無いので置き換えない (書いたまま)。
// =================================================================================================

/** 置き換えに使う値 */
export interface JwwEmbedInfo {
  /** 図面のファイルの場所 (フォルダを / か \ で区切ったもの。名前だけでもよい) */
  path: string;
  /** ファイルの保存日時 (分からなければ null。保存日時の記号は置き換えない) */
  saved: Date | null;
  /** 今の日時 */
  now: Date;
  /** 文字のあるレイヤグループの縮尺の分母 (1/100 なら 100。倍尺 10/1 なら 0.1) */
  scale: number;
  /** ファイルのメモ (見出しの $MEMO。無ければ空) */
  memo?: string;
}

const DATE = '(?:GEE|GE|G|E|Y|y|ma|m(?![m12])|d|wa|w|h|H|M|S|n|N|J[1-9]?|j)';
const TOKEN = new RegExp('&F[1-9]?|&f(?!s)|%f[1-9a-f]?|\\$[fF]|%SS|%ss|%SP|%sp|%m[m12]|=[Ff]|[&%$_=]' + DATE, 'g');

// 【変更 0.10021】埋め込み文字の記号を含むかの見分け (読み取りのときの印付け、0.3405〜0.9943 の jwwHasEmbed) は部品 (rust/kernels の jww_image.rs の has_embed) に移した。
//   前の TypeScript は tests/unit/ref/jww-image-ts.ts

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const WEEK = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const WEEK_JA = ['日', '月', '火', '水', '木', '金', '土'];
/** 元号 (始まりの日の新しい順) */
const ERAS: Array<[string, number, number, number]> = [['令和', 2019, 5, 1], ['平成', 1989, 1, 8], ['昭和', 1926, 12, 25], ['大正', 1912, 7, 30], ['明治', 1868, 1, 25]];

export function jwwEra(d: Date): { name: string; year: number } | null {   // 日付の元号の名前と年 (表より前の日付は null)
  for (const [name, y, m, day] of ERAS) {
    if (d.getTime() >= new Date(y, m - 1, day).getTime()) return { name, year: d.getFullYear() - y + 1 };
  }
  return null;
}

/** CP932 のバイト数で n バイトまで (全角の字の途中では切らない) */
function cutBytes(s: string, n: number) {
  let out = '', b = 0;
  for (const ch of Array.from(s)) {
    const w = /^[\x00-\x7f｡-ﾟ]$/.test(ch) ? 1 : 2;
    if (b + w > n) break;
    out += ch; b += w;
  }
  return out;
}

function pad(prefix: string, v: number) {   // 1 桁の数の空きを、印 prefix に合わせて埋める (&・_ は前に空白、=・% は前に 0、ほかは後ろに空白)
  if (v >= 10 || v < 0) return String(v);
  if (prefix === '&' || prefix === '_') return ' ' + v;
  if (prefix === '=' || prefix === '%') return '0' + v;
  return v + ' ';
}

// ファイル名の埋め込み文字 (&F・&f・%f・&F1 など) を、図面のファイルの道筋・名前・拡張子なしの名前・上のフォルダーの名前に置き換える
function fileToken(tok: string, path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const name = parts.length ? parts[parts.length - 1] : path;
  const stem = name.replace(/\.[^.]*$/, '');
  if (tok === '&F' || tok === '$F') return parts.join('\\');
  if (tok === '&f' || tok === '$f') return stem;
  if (tok === '%f') return name;
  if (tok.startsWith('&F')) return parts[parts.length - 1 - Number(tok[2])] ?? '';
  return cutBytes(name, parseInt(tok[2], 16));   // %f1〜%ff
}

// 日付・時刻の埋め込み文字 (年・月・日・和暦など) を、日時 d の字にする
function dateToken(prefix: string, code: string, d: Date): string {
  const era = jwwEra(d);
  const y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate(), H = d.getHours(), M = d.getMinutes(), S = d.getSeconds();
  // 2 桁にそろえる
  const two = (v: number) => String(v).padStart(2, '0');
  const ymd = `${y}/${two(m)}/${two(day)}`;
  const eraYear = era ? (era.year === 1 ? '元' : String(era.year)) : String(y);
  switch (code[0] === 'J' ? 'J' : code) {
    case 'y': return pad(prefix, y % 100);
    case 'Y': return pad(prefix, era ? era.year : y);
    case 'E': return era && era.year === 1 ? '元' : pad(prefix, era ? era.year : y);
    case 'G': return era ? era.name : '';
    case 'GE': return (era ? era.name : '') + (era ? era.year : y);
    case 'GEE': return (era ? era.name : '') + eraYear + '年';
    case 'm': return pad(prefix, m);
    case 'ma': return MONTHS[m - 1];
    case 'd': return pad(prefix, day);
    case 'w': return WEEK_JA[d.getDay()];
    case 'wa': return WEEK[d.getDay()];
    case 'h': return pad(prefix, H % 12 === 0 ? 12 : H % 12);
    case 'H': return pad(prefix, H);
    case 'M': return pad(prefix, M);
    case 'S': return pad(prefix, S);
    case 'n': return H < 12 ? 'AM' : 'PM';
    case 'N': return H < 12 ? '前' : '後';
    case 'J': return (era ? era.name : '') + eraYear + '年' + m + '月' + day + '日';
    case 'j': return ymd;
    case 'F': return `${ymd} ${two(H)}:${two(M)}:${two(S)}`;
    case 'f': return ymd;
  }
  return prefix + code;
}

// 縮尺の埋め込み文字 (%SS など) を、レイヤグループの縮尺の字 (1/100、倍尺は 10/1) にする
function scaleToken(tok: string, scale: number): string {
  if (!(scale > 0) || !Number.isFinite(scale)) return tok;
  const num = (v: number) => String(Math.round(v * 1000) / 1000);   // 小数 3 桁までの文字に
  const big = scale < 1;   // 倍尺 (10/1 など)
  if (tok === '%SS' || tok === '%SP') return big ? num(1 / scale) + '/1' : '1/' + num(scale);
  return big ? num(1 / scale) : num(scale);
}

/** 埋め込み文字を置き換えた文字。置き換えるものが無い (記号が無い・2 つ以上ある・値が無い) なら null */
export function jwwEmbedText(text: string, info: JwwEmbedInfo): string | null {
  TOKEN.lastIndex = 0;
  const toks = Array.from(text.matchAll(TOKEN));
  if (toks.length !== 1) return null;
  const t = toks[0][0], at = toks[0].index ?? 0;
  let rep: string;
  if (/^(&F[1-9]?|&f|%f[1-9a-f]?|\$[fF])$/.test(t)) rep = fileToken(t, info.path);
  else if (/^%(SS|ss|SP|sp)$/.test(t)) rep = scaleToken(t, info.scale);
  else if (/^%m[m12]$/.test(t)) {
    const lines = (info.memo || '').split(/\r\n|\r|\n/);
    rep = t === '%mm' ? lines.join(' ') : (lines[t === '%m1' ? 0 : 1] || '');
  }
  else {
    const prefix = t[0], code = t.slice(1);
    const d = prefix === '=' ? info.saved : info.now;
    if (!d) return null;
    rep = dateToken(prefix, code, d);
  }
  return text.slice(0, at) + rep + text.slice(at + t.length);
}
