// 【試験のため 0.11945】0.11944 の src/cad-engine/p21-text.ts の値の文字の読み方を凍結したもの。計算は rust/kernels の p21_text.rs に移した
// 【追加 0.446】P21 (STEP) の値の文字の読み方: 引用符を外す・\X2\ などの符号を戻す・参照の並び (#1,#2) を数にする。
// P21 の読み取り (03-p21) と SXF のハッチ (04-sxf-hatch) が使う。0.445 までは P21Reader・P21Ap202Parser の中にあり、
// ハッチはこのために P21 の読み取りを丸ごと読んでいた。中身は変えずに移した (P21Reader などには渡す口を残した)。
export function p21StripQuotes(s: string) {
  s = s.trim();
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1);
  return s;
}
// 【変更 0.1152】P21 (ISO 10303-21 の 7.3.3) の文字だけの符号も戻す (iso)。\\ は \ 1 字、\S\c は c の文字の番号 + 128、\PA\〜\PI\ は
//   文字の表の切り替え (次の \S\ に効く。ここでは ISO 8859-1 として読み、印は消す)。0.1151 までは \\ を 2 字のまま出し、
//   国交省の見本 D3GV002Z.P21 の寸法の文字 '2@1000\\X=2000' が「2@1000¥¥X=2000」と出た。SFC (フィーチャコメント) の文字は
//   \'…\' で囲む SXF の書き方で、\ の重ね方が決まっていないので、今までどおり \X2\ などだけを戻す (iso なし)
// 【変更 0.2321】SFC は仕様書 SFC 編 1-1(3)「文字列中に"\"を使用する場合は"\\"と記述」なので \\ だけは \ に戻す (bs)。
//   重ねずに書く変換ソフト (見本 D3GV002Z.SFC の '\X=') も、単独の \ はそのまま残すので変わらない
export function p21Unquote(s: string, iso = false, bs = false) {
  return p21DecodeStepString(p21StripQuotes(s), iso, bs);
}
// \P?\ で選ばれた文字の表 (ISO 8859-page) の code の文字
function iso8859(page: number, code: number): string {
  return page === 1 ? String.fromCharCode(code) : new TextDecoder(page === 9 ? 'windows-1254' : 'iso-8859-' + page).decode(Uint8Array.of(code));
}
// STEP (P21) の文字の符号 (\X\・\X2\・\X4\・\S\・'' など) を元の文字に戻す。iso・bs は SXF の古い書き方 (ISO 8859・\ の字) を受けるか
export function p21DecodeStepString(s: string, iso = false, bs = false) {
  if (!s || (!s.includes('\\') && !s.includes("''"))) return s;
  let sb = '';
  let i = 0;
  let page = 1;
  while (i < s.length) {
    if (i === 0 && s.startsWith("\\'") && s.endsWith("\\'") && s.length >= 4) {
      s = s.slice(2, -2);
      continue;
    }
    if ((iso || bs) && s.startsWith('\\\\', i)) { sb += '\\'; i += 2; continue; }
    if (iso && s.startsWith('\\S\\', i) && i + 3 < s.length) { sb += iso8859(page, (s.charCodeAt(i + 3) & 0x7F) + 0x80); i += 4; continue; }
    if (iso && /^\\P[A-I]\\/.test(s.substring(i, i + 4))) { page = s.charCodeAt(i + 2) - 64; i += 4; continue; }
    if (s.startsWith("\\X2\\", i)) {
      let end = s.indexOf("\\X0\\", i + 4);
      if (end < 0) {
        sb += s.substring(i);
        break;
      }
      let hex = s.substring(i + 4, end);
      for (let j = 0; j + 3 < hex.length; j += 4) {
        // 【修正 0.185】16 進でない値は文字として残す (例外でファイル全体の読み込みが止まっていた)
        const hx = hex.substring(j, j + 4);
        sb += /^[0-9A-Fa-f]{4}$/.test(hx) ? String.fromCodePoint(parseInt(hx, 16)) : hx;
      }
      i = end + 4;
    } else if (s.startsWith("\\X4\\", i)) {
      // 【追加 0.696】\X4\ は 8 桁の 16 進で 1 文字 (ISO 10303-21)。0.680 までは文字のまま残していた (0.653 のレビューの X12)
      const end = s.indexOf("\\X0\\", i + 4);
      if (end < 0) { sb += s.substring(i); break; }
      const hex = s.substring(i + 4, end);
      for (let j = 0; j + 7 < hex.length; j += 8) {
        const hx = hex.substring(j, j + 8), cp = parseInt(hx, 16);
        sb += /^[0-9A-Fa-f]{8}$/.test(hx) && cp <= 0x10FFFF ? String.fromCodePoint(cp) : hx;
      }
      i = end + 4;
    } else if (s.startsWith("\\X\\", i) && i + 5 <= s.length && /^[0-9A-Fa-f]{2}$/.test(s.substring(i + 3, i + 5))) {
      sb += String.fromCharCode(parseInt(s.substring(i + 3, i + 5), 16));
      i += 5;
    } else if (s[i] === "'" && i + 1 < s.length && s[i + 1] === "'") {
      sb += "'";
      i += 2;
    } else {
      sb += s[i];
      i++;
    }
  }
  return sb;
}
// 【追加 0.1671】P21・SFC のフィーチャの引数の並びを、括弧の深さ 0 の「,」で分ける (/* */ の注釈は飛ばす)。
// sxfQuoting は SXF の \'…\' で囲む文字 (SFC のフィーチャコメントと P21 の SXF 構造化の注釈)。
// 0.1670 までは P21Reader.parseParamList と SfcReader.parseParams に同じ処理が 1 つずつあった (中身は変えずに 1 つにした)
export function p21ParamList(s: string, sxfQuoting = false): string[] {
  // 【変更 0.5441】1 文字ずつ current += c で足さず、そのまま写す区間 [seg, i) を覚えて、書き換えの要る所 (注釈・閉じの \'・文字の中の '') と
  //   区切りの「,」でだけ切り出す (速さ 3 回目。20 万図形の SFC で、引数の並びを分ける所が読みの 2 割だった)。分け方・返す値は同じ
  const result: string[] = [];
  const n = s.length;
  let depth = 0,
    current = '',
    seg = 0,
    inString = false,
    sxfStr = false,
    i = 0;
  for (; i < n; i++) {
    const c = s.charCodeAt(i);
    if (c === 47 /* / */ && !inString && i + 1 < n && s.charCodeAt(i + 1) === 42 /* * */) {
      const end = s.indexOf('*/', i + 2);
      if (end >= 0) {
        current += s.slice(seg, i);
        i = end + 1;
        seg = i + 1;
        continue;
      }
    }
    if (c === 92 /* \ */ && sxfQuoting && i + 1 < n && s.charCodeAt(i + 1) === 39) {
      // 【変更 0.2321】\' で始めた文字は、\' の後に空白と「,」か「)」(または終わり) が続くときだけ閉じる (zumen と同じ)。
      //   0.2281 までは中の \' をすべて閉じとみなし、さらに素の ' でも閉じていたので、角度の寸法 \'33°41'24"\' などで
      //   残りの引数がずれた (国交省の見本 D2VP001Z・D0PF002Z)
      if (inString && sxfStr) {
        let j = i + 2;
        while (j < n) { const d = s.charCodeAt(j); if (d !== 32 && d !== 9 && d !== 13 && d !== 10) break; j++; }
        if (j < n && s.charCodeAt(j) !== 44 && s.charCodeAt(j) !== 41) {
          i++;   // \' のまま写す
          continue;
        }
      }
      inString = !inString;
      sxfStr = inString;
      current += s.slice(seg, i) + "'";   // \' を ' に
      i++;
      seg = i + 1;
      continue;
    }
    if (c === 39 /* ' */) {
      if (sxfStr) continue;   // 【追加 0.2321】\'…\' の中の素の ' は文字 (分・フィートの印など)
      if (i + 1 < n && s.charCodeAt(i + 1) === 39) {
        if (inString) { current += s.slice(seg, i) + "'"; seg = i + 2; }   // 文字の中の '' は ' に (外の '' はそのまま)
        i++;
        continue;
      }
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (c === 40 /* ( */) depth++;
    else if (c === 41 /* ) */) { depth--; if (depth < 0) break; }
    else if (c === 44 /* , */ && depth === 0) {
      result.push((current + s.slice(seg, i)).trim());
      current = '';
      seg = i + 1;
    }
  }
  current += s.slice(seg, Math.min(i, n));
  if (current.trim() !== '') result.push(current.trim());
  return result;
}
export function p21RefList(s: string): number[] {
  s = s.trim();
  if (s.startsWith("(")) s = s.slice(1, -1);
  return s.split(",").map(p => parseInt(p.trim().replace(/^#/, ''))).filter(p => !Number.isNaN(p));
}

// 【追加 0.948】SXF のフィーチャコメント (#10 = line_feature(…)) を拾う。0.946 までは 02-sxf と 03-p21 が
// /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)/s をそのまま exec しており、「)」の無い長いコメントでは「#」の 1 つずつから
// 末尾まで読み直して、100 KB で 0.6 秒、1 MB で約 60 秒かかった。同じ形を、先頭から 16 個までの「#」の位置だけで試す
// (1 回の試しは末尾から最後の「)」まで戻るだけなので、長さに比例する)。返す値は前の exec と同じ形
const SXF_FEATURE_AT = /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)/sy;
export function sxfFeatureMatch(s: string): RegExpExecArray | null {
  for (let at = s.indexOf('#'), n = 0; at >= 0 && n < 16; at = s.indexOf('#', at + 1), n++) {
    SXF_FEATURE_AT.lastIndex = at;
    const m = SXF_FEATURE_AT.exec(s);
    if (m) return m;
  }
  return null;
}

/**
 * 【追加 0.5441】from から見て、引用符 ('…') の外にある最初の ; の位置 (無ければ s.length)。
 * 0.5431 までは 1 字ずつ ' で内外を切り替えて探していた。次の ' と ; を indexOf で探して飛ぶ (見つけた位置は追い越すまで使い、同じ所を 2 度探さない)
 */
export function p21StatementEnd(s: string, from: number): number {
  const n = s.length;
  let at = from, sc = -2, q = -2;
  for (;;) {
    if (sc !== -1 && sc < at) sc = s.indexOf(';', at);
    if (q !== -1 && q < at) q = s.indexOf("'", at);
    if (q < 0 || (sc >= 0 && sc < q)) return sc < 0 ? n : sc;
    const q2 = s.indexOf("'", q + 1);   // 引用符の中は閉じる ' まで飛ばす
    if (q2 < 0) return n;
    at = q2 + 1;
  }
}

