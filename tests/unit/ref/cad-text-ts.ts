// 【凍結 0.11114】0.11113 (08587b2) の src/cad-engine/model.ts の decodeCadTextCodes とその下ごしらえの写し (そのまま)。
//   本体からは使わず、直さない。本体は rust/kernels の cad_mtext.rs (model.ts の decodeCadTextCodes はそれを呼ぶだけ)。
const CAD_MBCS_NAMES: Record<string, string> = { '1': 'shift_jis', '2': 'big5', '3': 'euc-kr', '4': 'johab', '5': 'gbk' };
const cadMbcsDecoders = new Map<string, TextDecoder | null>();
function cadMbcsDecoder(n: string) {
  if (!cadMbcsDecoders.has(n)) {
    let d: TextDecoder | null = null;
    try { d = new TextDecoder(CAD_MBCS_NAMES[n]); } catch { d = null; }   // johab はブラウザが知らない (生のまま残す)
    cadMbcsDecoders.set(n, d);
  }
  return cadMbcsDecoders.get(n) || null;
}
// 図面の文字の書き方の印 (積み上げ \S、\U+ ・\M+ の文字の番号、%%c・%%d などの特別な字) を表示する字に直す
export function decodeCadTextCodes(s: string) {
  if (!s) return s;
  let t = s;
  // 積み上げ文字 (MTEXT)。区切りの前後の空白は表示上の詰め物なので落とす。
  t = t.replace(/\\S([^;^\/#]*)[\^\/#]([^;]*);/g, (_m: string, a: string, b: string) => {
    const num = a.trim(),
      den = b.trim();
    if (num && den) return num + '/' + den;
    return num || den;
  });
  // 【追加 0.209】\U+XXXX は Unicode の文字 (コードページに無い文字。R2004 までの DXF や ezdxf などが書く)
  t = t.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_m: string, h: string) => String.fromCharCode(parseInt(h, 16)));
  // 【追加 0.948】\M+nXXXX は図面のコードページの外の 2 バイト文字 (n は 1 = Shift_JIS・2 = Big5・3 = 韓国語・4 = Johab・5 = GBK。
  // XXXX はその文字コードの 2 バイト)。日本語でないコードページで保存した DXF・R2004 までの DWG の日本語がこの形になる。0.946 までは生のまま出ていた
  t = t.replace(/\\M\+([1-5])([0-9A-Fa-f]{4})/g, (m: string, n: string, h: string) => {
    const d = cadMbcsDecoder(n);
    if (!d) return m;
    const c = parseInt(h, 16);
    const r = d.decode(new Uint8Array([c >> 8, c & 0xff]));
    return r && !r.includes('\uFFFD') ? r : m;
  });
  // %%nnn は数値の文字コード
  // 【変更 0.3431】%% の書式は左から 1 つずつ読む (AutoCAD と同じ)。0.2281 までは種類ごとに順に置き換えたので、「50%%%d」が
  //   %%d を先に読んで「50%°」になった (正しくは %%% が % で「50%d」。dxf-oss-1212 の E9)
  t = t.replace(/%%(\d{3}|[dDcCpPoOuUkK%])/g, (_m: string, k: string) => {
    if (k.length === 3) {
      const c = parseInt(k, 10);
      return (c >= 32 && c <= 255) ? String.fromCharCode(c) : '';
    }
    switch (k.toLowerCase()) {
      case 'd': return '\u00b0';
      case 'c': return '\u2300';
      case 'p': return '\u00b1';
      case '%': return '%';
      default: return '';
    }
  });
  return t;
}
