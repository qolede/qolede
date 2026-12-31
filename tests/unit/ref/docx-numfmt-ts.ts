// 【凍結 0.10782】0.10781 までの src/office-core/docx.ts の番号の書式と記号の書体の文字 (fmtListNum・kanjiNum・roman・letters・mapSymbol)。
// 試験で rust/kernels/src/office/ooxml/docx.rs の docx_numfmt と比べる。直さない
// Symbol / Wingdings の私用領域の文字 → 見た目の近い Unicode
const SYM_MAP: Record<string, Record<number, string>> = {
  symbol: { 0xB7: '•', 0xA7: '♣', 0xA8: '♦', 0xA9: '♥', 0xAA: '♠', 0xAE: '→', 0xAC: '←', 0xAD: '↑', 0xAF: '↓', 0xB0: '°', 0xB1: '±',
    0xB4: '×', 0xB8: '÷', 0xD7: '⋅', 0xE0: '◊', 0xA3: '≤', 0xB3: '≥', 0xB9: '≠', 0xBA: '≡', 0xBB: '≈', 0xA5: '∞', 0xD6: '√',
    0xE5: '∑', 0xF2: '∫', 0xB6: '∂', 0xC6: '∅', 0xCE: '∈', 0xDE: '⇒', 0xDB: '⇔', 0xB2: '″', 0xA2: '′', 0x2D: '−', 0x2A: '∗',
    // 【追加 0.3524】Symbol の残り (Adobe の Symbol の符号表による。0.3523 までは「•」にしていた)
    0x22: '∀', 0x24: '∃', 0x27: '∋', 0x40: '≅', 0x5C: '∴', 0x5E: '⊥', 0x7E: '∼', 0x6A: 'ϕ', 0x76: 'ϖ', 0x4A: 'ϑ', 0x56: 'ς',
    0xA1: 'ϒ', 0xA4: '⁄', 0xA6: 'ƒ', 0xAB: '↔', 0xB5: '∝', 0xBC: '…', 0xBD: '⏐', 0xBE: '⎯', 0xBF: '↵', 0xC0: 'ℵ', 0xC1: 'ℑ',
    0xC2: 'ℜ', 0xC3: '℘', 0xC4: '⊗', 0xC5: '⊕', 0xC7: '∩', 0xC8: '∪', 0xC9: '⊃', 0xCA: '⊇', 0xCB: '⊄', 0xCC: '⊂', 0xCD: '⊆',
    0xCF: '∉', 0xD0: '∠', 0xD1: '∇', 0xD2: '®', 0xD3: '©', 0xD4: '™', 0xD5: '∏', 0xD8: '¬', 0xD9: '∧', 0xDA: '∨', 0xDC: '⇐',
    0xDD: '⇑', 0xDF: '⇓', 0xE1: '〈', 0xE2: '®', 0xE3: '©', 0xE4: '™', 0xE6: '⎛', 0xE7: '⎜', 0xE8: '⎝', 0xE9: '⎡', 0xEA: '⎢',
    0xEB: '⎣', 0xEC: '⎧', 0xED: '⎨', 0xEE: '⎩', 0xEF: '⎪', 0xF1: '〉', 0xF3: '⌠', 0xF4: '⎮', 0xF5: '⌡', 0xF6: '⎞', 0xF7: '⎟',
    0xF8: '⎠', 0xF9: '⎤', 0xFA: '⎥', 0xFB: '⎦', 0xFC: '⎫', 0xFD: '⎬', 0xFE: '⎭' },
  wingdings: { 0x9F: '•', 0xA7: '▪', 0x6C: '●', 0x6D: '❍', 0x6E: '■', 0x6F: '□', 0x70: '◻', 0x71: '❑', 0x72: '❒', 0x75: '◆', 0x76: '❖',
    0x77: '◆', 0xA1: '○', 0xA4: '◉', 0xA8: '◻', 0xAB: '★', 0xD8: '➢', 0xE0: '➔', 0xE8: '➔', 0xF0: '⇨', 0xFB: '✗', 0xFC: '✓',
    0xFD: '☒', 0xFE: '☑', 0x4A: '☺', 0x4C: '☹', 0x46: '☞', 0x2A: '✉', 0x28: '☎', 0x3F: '✍', 0x41: '✌', 0x43: '👍' }
};
const GREEK = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
// 記号の書体 (Wingdings・Symbol) の文字の番号を、普通の文字に置き換える
export function mapSymbol(font: string | null, code: number) {
  const fn = (font || '').toLowerCase();
  let c = code >= 0xF000 && code <= 0xF0FF ? code - 0xF000 : code;
  if (/wingdings/.test(fn)) return SYM_MAP.wingdings[c] || '•';
  if (/symbol/.test(fn)) {
    if (SYM_MAP.symbol[c]) return SYM_MAP.symbol[c];
    if (c >= 0x41 && c <= 0x5A) return GREEK[c - 0x41];
    if (c >= 0x61 && c <= 0x7A) return GREEK[c - 0x61].toLowerCase();
    return c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : '•';
  }
  return code >= 0xF000 && code <= 0xF0FF ? '•' : String.fromCharCode(code);
}

// ---- 番号の書式 ----------------------------------------------------------------------------------
const AIUEO = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
const AIUEO_H = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ';
const IROHA = 'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス';
const IROHA_H = 'ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽ';
// 数を漢数字にする (legal なら 壱・弐・参・拾 の大字)
function kanjiNum(n: number, legal: boolean): string {
  const D = legal ? ['〇', '壱', '弐', '参', '四', '伍', '六', '七', '八', '九'] : ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n <= 0) return D[0];
  const units: [number, string][] = [[10000, '万'], [1000, '千'], [100, '百'], [10, legal ? '拾' : '十']];
  let s = '';
  for (const [u, ch] of units) {
    const q = Math.floor(n / u);
    if (q) { s += (q === 1 && u !== 10000 ? '' : (u === 10000 ? kanjiNum(q, legal) : D[q])) + ch; n %= u; }
  }
  if (n) s += D[n];
  return s;
}
// 数をローマ数字にする (1〜3999。外ならそのままの数)
export function roman(n: number) {
  if (n <= 0 || n >= 4000) return String(n);
  const t: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = '';
  for (const [v, c] of t) while (n >= v) { s += c; n -= v; }
  return s;
}
function letters(n: number) {
  if (n <= 0) return '';
  n = Math.min(n, 780);   // 【修正 0.185】Word と同じく ZZ…(30 文字) まで。大きな開始番号で巨大な文字列を作っていた
  const ch = String.fromCharCode(65 + (n - 1) % 26);
  return ch.repeat(Math.floor((n - 1) / 26) + 1);
}
export function fmtListNum(n: number, fmt: string) {   // 【変更 0.3528】.doc の箇条書きでも使う
  switch (fmt) {
    case 'decimalZero': return n < 10 ? '0' + n : String(n);
    case 'upperRoman': return roman(n);
    case 'lowerRoman': return roman(n).toLowerCase();
    case 'upperLetter': return letters(n);
    case 'lowerLetter': return letters(n).toLowerCase();
    case 'ordinal': return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
    case 'decimalFullWidth': case 'decimalFullWidth2': return String(n).replace(/\d/g, d => String.fromCharCode(0xFF10 + Number(d)));
    case 'decimalEnclosedCircle': case 'decimalEnclosedCircleChinese':
      if (n >= 1 && n <= 20) return String.fromCharCode(0x2460 + n - 1);
      if (n >= 21 && n <= 35) return String.fromCharCode(0x3251 + n - 21);
      if (n >= 36 && n <= 50) return String.fromCharCode(0x32B1 + n - 36);
      return String(n);
    case 'decimalEnclosedFullstop': return n >= 1 && n <= 20 ? String.fromCharCode(0x2488 + n - 1) : n + '.';
    case 'decimalEnclosedParen': return n >= 1 && n <= 20 ? String.fromCharCode(0x2474 + n - 1) : '(' + n + ')';
    case 'aiueo': return AIUEO_H[(n - 1) % 46] || '';
    case 'aiueoFullWidth': return AIUEO[(n - 1) % 46] || '';
    case 'iroha': return IROHA_H[(n - 1) % 47] || '';
    case 'irohaFullWidth': return IROHA[(n - 1) % 47] || '';
    case 'ideographTraditional': return '甲乙丙丁戊己庚辛壬癸'[(n - 1) % 10] || '';
    case 'ideographZodiac': case 'ideographZodiacTraditional': return '子丑寅卯辰巳午未申酉戌亥'[(n - 1) % 12] || '';
    case 'japaneseCounting': case 'chineseCounting': case 'chineseCountingThousand': case 'taiwaneseCounting':
    case 'taiwaneseCountingThousand': case 'japaneseDigitalTenThousand': return kanjiNum(n, false);
    // 【追加 0.14381】
    case 'numberInDash': return '- ' + n + ' -';
    case 'hex': return n >= 0 && Number.isInteger(n) && n <= 4294967295 ? n.toString(16).toUpperCase() : String(n);
    case 'chicago': return n >= 1 && Number.isInteger(n) ? '*†‡§'[(n - 1) % 4].repeat(Math.min(30, Math.floor((n - 1) / 4) + 1)) : String(n);
    case 'ideographEnclosedCircle': return n >= 1 && n <= 10 && Number.isInteger(n) ? String.fromCharCode(12928 + n - 1) : String(n);
    case 'ganada': return '가나다라마바사아자차카타파하'[(n - 1) % 14] || '';
    case 'chosung': return 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'[(n - 1) % 14] || '';
    case 'japaneseLegal': case 'chineseLegalSimplified': return kanjiNum(n, true);
    case 'ideographDigital': case 'taiwaneseDigital': return String(n).replace(/\d/g, d => '〇一二三四五六七八九'[Number(d)]);
    case 'none': return '';
    default: return String(n);
  }
}

