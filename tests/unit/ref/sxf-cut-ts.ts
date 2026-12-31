// 【追加 0.6951】0.6950 までの SXF の文字の切り分け (TypeScript) を凍結したもの。rust/kernels/src/sxf_text.rs (p21-text.ts の sxfCut) と
// 同じ結果になるかを tests/unit/wasm-kernels-6951.test.ts で比べる。中身は 0.6950 のまま (import の道だけ直した)
import { FormatError } from '../../../src/common/errors';
import { ParseWarn } from '../../../src/cad-engine/common/model';
// 【追加 0.446】P21 (STEP) の値の文字の読み方: 引用符を外す・\X2\ などの符号を戻す・参照の並び (#1,#2) を数にする。
// P21 の読み取り (03-p21) と SXF のハッチ (04-sxf-hatch) が使う。0.445 までは P21Reader・P21Ap202Parser の中にあり、
// ハッチはこのために P21 の読み取りを丸ごと読んでいた。中身は変えずに移した (P21Reader などには渡す口を残した)。
function p21StripQuotes(s: string) {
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
function p21Unquote(s: string, iso = false, bs = false) {
  return p21DecodeStepString(p21StripQuotes(s), iso, bs);
}
// STEP (P21) の文字の符号 (\X\・\X2\・\X4\・\S\・'' など) を元の文字に戻す。iso・bs は SXF の古い書き方 (ISO 8859・\ の字) を受けるか
function p21DecodeStepString(s: string, iso = false, bs = false) {
  if (!s || (!s.includes('\\') && !s.includes("''"))) return s;
  let sb = '';
  let i = 0;
  while (i < s.length) {
    if (i === 0 && s.startsWith("\\'") && s.endsWith("\\'") && s.length >= 4) {
      s = s.slice(2, -2);
      continue;
    }
    if ((iso || bs) && s.startsWith('\\\\', i)) { sb += '\\'; i += 2; continue; }
    if (iso && s.startsWith('\\S\\', i) && i + 3 < s.length) { sb += String.fromCharCode((s.charCodeAt(i + 3) & 0x7F) + 0x80); i += 4; continue; }
    if (iso && /^\\P[A-I]\\/.test(s.substring(i, i + 4))) { i += 4; continue; }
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
function p21ParamList(s: string, sxfQuoting = false): string[] {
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
function p21RefList(s: string): number[] {
  s = s.trim();
  if (s.startsWith("(")) s = s.slice(1, -1);
  return s.split(",").map(p => parseInt(p.trim().replace(/^#/, ''))).filter(p => !Number.isNaN(p));
}

// 【追加 0.948】SXF のフィーチャコメント (#10 = line_feature(…)) を拾う。0.946 までは 02-sxf と 03-p21 が
// /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)/s をそのまま exec しており、「)」の無い長いコメントでは「#」の 1 つずつから
// 末尾まで読み直して、100 KB で 0.6 秒、1 MB で約 60 秒かかった。同じ形を、先頭から 16 個までの「#」の位置だけで試す
// (1 回の試しは末尾から最後の「)」まで戻るだけなので、長さに比例する)。返す値は前の exec と同じ形
const SXF_FEATURE_AT = /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)/sy;
function sxfFeatureMatch(s: string): RegExpExecArray | null {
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
function p21StatementEnd(s: string, from: number): number {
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

const isSpaceCode = (c: number) => c > 32 && c < 0xa0 ? false : c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
const isNameHead = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isNameChar = (c: number) => isNameHead(c) || (c >= 48 && c <= 57);
export const P21Reader = {
  findMatchingParen(text: string, openPos: number) {
    let depth = 0,
      inString = false;
    for (let i = openPos; i < text.length; i++) {
      const c = text[i];
      if (!inString && c === '/' && i + 1 < text.length && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        if (end >= 0) {
          i = end + 1;
          continue;
        }
      }
      if (c === "'" && i + 1 < text.length && text[i + 1] === "'") {
        i++;
        continue;
      }
      if (c === "'" && !inString) inString = true;
      else if (c === "'" && inString) inString = false;
      else if (!inString) {
        if (c === '(') depth++;
        else if (c === ')') {
          depth--;
          if (depth === 0) return i;
        }
      }
    }
    return -1;
  },
  parseParamList(s: string, sxfQuoting = false): string[] { return p21ParamList(s, sxfQuoting); },
  parseInstances(text: string): { id: number; name: string; params: string[] }[] {
    const instances = new Map();
    const dataStart = text.indexOf("DATA;");
    if (dataStart < 0) throw new FormatError("P21 ファイルに DATA の部 (DATA;) がありません");   // 【変更 0.1301】0.1282 までは英語
    const dataSection = text.substring(dataStart + 5);
    const len = dataSection.length;
    // 【重大な性能バグ修正 0.106】P21 が全く表示されない原因。
    //
    // 以前はこの関数が 2 周していた。
    //   1周目: フィーチャコメントごとに 'SXF*/' 'SXF3*/' 'SXF3.1*/' の
    //          3 つをデータ部全体から indexOf していた。ファイル中に
    //          出てこない綴りは毎回末尾まで走査になる。
    //   2周目: '#' 1 個ごとに lastIndexOf('/*') と lastIndexOf('*/') で
    //          先頭方向へ逆走査し、コメント内かどうかを判定していた。
    //          '#' の位置が後ろになるほど走査距離が伸びる。
    // どちらもインスタンス数×ファイル長で効くので実質 O(n²) であり、
    // 2.4MB の P21 で解析に 19.5 秒 (プロファイル上 96.8% がこの関数)、
    // 6MB では 30 秒のワーカータイムアウトに達して解析結果が返らず、
    // サムネイルも主表示も何も出ない状態になっていた。
    // (同じ内容の SFC は 0.3 秒で読めていた)
    //
    // コメントと素の STEP インスタンスを 1 回の前進走査で拾うように改めた。
    // 次の '/*' と '#' の位置は控えておき、通り過ぎたときだけ探し直すので
    // 全体で線形になる。
    //
    // 併せて 2 点直した。
    //  ・終端の ';' を indexOf(';') で探していたため、文字列パラメータに
    //    ';' を含むインスタンスが途中で切られて丸ごと捨てられていた。
    //    引用符の内外を見ながら終端を探すようにした。
    //  ・元の実装の優先順位 (コメント側のフィーチャが素のインスタンスに
    //    優先する) はそのまま保つ。
    const fromComment = new Map();
    const plain = new Map();
    let pos = 0;
    let nextC = dataSection.indexOf('/*', 0);
    let nextH = dataSection.indexOf('#', 0);
    while (pos < len) {
      if (nextC >= 0 && nextC < pos) nextC = dataSection.indexOf('/*', pos);
      if (nextH >= 0 && nextH < pos) nextH = dataSection.indexOf('#', pos);
      if (nextC < 0 && nextH < 0) break;
      const isComment = (nextC >= 0 && (nextH < 0 || nextC < nextH));
      if (isComment) {
        const close = dataSection.indexOf('*/', nextC + 2);
        const end = (close < 0) ? len : close;
        // コメントの中身。SXF フィーチャコメントなら
        //   SXF\n#10 = line_feature(...)\n SXF
        // のような形なので、位置を決め打ちせず正規表現で拾う。
        const inner = dataSection.substring(nextC + 2, end);
        const m = sxfFeatureMatch(inner);
        if (m) {
          const id = parseInt(m[1], 10);
          fromComment.set(id, {
            id: id,
            name: m[2],
            params: this.parseParamList(m[3].trim(), true)
          });
        }
        pos = (close < 0) ? len : close + 2;
        continue;
      }
      // 素の STEP インスタンス。引用符の中の ';' では切らない ('' は内外を 2 度切り替えるのと同じ)。
      // 【変更 0.5441】1 字ずつ見ず p21StatementEnd で ' と ; を indexOf で探して飛ぶ
      const i = p21StatementEnd(dataSection, nextH);
      if (i >= len) break;
      const line = dataSection.substring(nextH, i + 1).replace(/\s+/g, " ");
      const m2 = line.match(/#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)\s*;/s);
      if (m2) {
        const id = parseInt(m2[1], 10);
        if (!plain.has(id)) {
          plain.set(id, {
            id: id,
            name: m2[2],
            params: this.parseParamList(m2[3].trim())
          });
        }
      }
      pos = i + 1;
    }
    for (const [id, v] of plain) instances.set(id, v);
    for (const [id, v] of fromComment) instances.set(id, v);
    return Array.from(instances.values());
  },
};
export const P21Ap202Parser = {
  parseRef(s: string) {
    s = s.trim();
    if (s === "$" || s === "*") return -1;
    if (s.startsWith("#")) return parseInt(s.substring(1));
    if (s.startsWith("(")) {
      const r = this.parseRefList(s);
      return r.length > 0 ? r[0] : -1;
    }
    return parseInt(s) || -1;
  },
  parseRefList(s: string): number[] { return p21RefList(s); },
  parseAp202Instances(dataSection: string, instances: Map<number, any>, complexMeta: Map<number, any>) {
    let pos = 0;
    while (pos < dataSection.length) {
      while (pos < dataSection.length && isSpaceCode(dataSection.charCodeAt(pos))) pos++;   // 【変更 0.3771】正規表現の \s を 1 字ずつ試さない (同じ文字)
      if (pos >= dataSection.length || dataSection.startsWith("ENDSEC", pos)) break;
      if (dataSection.startsWith("/*", pos)) {
        // 【バグ修正 0.131】閉じていないコメントで無限ループしていた。
        // 以前は indexOf("*/") の戻り値に 2 を足していたため、'*/' が
        // 見つからないと -1 + 2 = 1、つまり pos がデータ部の先頭付近まで
        // 巻き戻っていた。そこから 1 文字ずつ前進走査して同じ '/*' に
        // 戻り、また 1 へ落ちる、を延々繰り返す。
        // ワーカーのタイムアウト(主表示 30 秒・サムネイル 8 秒)で最後は
        // 打ち切られるが、その間 CPU を 1 コア占有したうえ、利用者には
        // 「複雑すぎるか破損しています」という実態とずれた説明が出る。
        // 閉じていない以上そこから先は全てコメントの中なので、読むものは
        // 残っていない。ここで打ち切る (フィーチャモード側の
        // P21Reader.parseInstances は元から同じ扱いになっている)。
        const commentEnd = dataSection.indexOf("*/", pos + 2);
        if (commentEnd < 0) break;
        pos = commentEnd + 2;
        continue;
      }
      if (dataSection[pos] !== '#') {
        pos++;
        continue;
      }
      const eqIdx = dataSection.indexOf('=', pos);
      if (eqIdx < 0) break;
      const id = parseInt(dataSection.substring(pos + 1, eqIdx).trim());
      let afterEq = eqIdx + 1;
      while (afterEq < dataSection.length && isSpaceCode(dataSection.charCodeAt(afterEq))) afterEq++;
      if (dataSection[afterEq] === '(') {
        const closeParen = P21Reader.findMatchingParen(dataSection, afterEq);
        if (closeParen < 0) break;
        const body = dataSection.substring(afterEq + 1, closeParen).trim();
        const types = new Set(),
          calloutRefs = [];
        let scanPos = 0;
        while (scanPos < body.length) {
          let nameStart = scanPos;
          // 【変更 0.5441】1 字ごとに正規表現を試さず符号で見る (同じ文字の組)
          while (nameStart < body.length && !isNameHead(body.charCodeAt(nameStart))) nameStart++;
          if (nameStart >= body.length) break;
          let nameEnd = nameStart;
          while (nameEnd < body.length && isNameChar(body.charCodeAt(nameEnd))) nameEnd++;
          const typeName = body.substring(nameStart, nameEnd);
          let parenStart = nameEnd;
          while (parenStart < body.length && /\s/.test(body[parenStart])) parenStart++;
          if (parenStart < body.length && body[parenStart] === '(') {
            types.add(typeName);
            if (typeName === "DRAUGHTING_CALLOUT") {
              const pe = P21Reader.findMatchingParen(body, parenStart);
              if (pe >= 0) for (const cr of this.parseRefList(body.substring(parenStart + 1, pe))) calloutRefs.push(cr);   // 【修正 0.760】push(...) は約 10 万個で RangeError
            }
            const pe = P21Reader.findMatchingParen(body, parenStart);
            scanPos = pe >= 0 ? pe + 1 : body.length;
          } else {
            scanPos = nameEnd;
          }
        }
        // 【追加 0.112】MAPPED_ITEM(写像, 配置先) の引数を拾っておく。
        // SXF の AP202 モードでは、図面全体がこの複合インスタンスで
        // 包まれており、ここに縮尺と配置位置が入っている。
        // 0.111 まで、複合インスタンスは STYLED_ITEM を含むものしか
        // instances に登録しておらず、MAPPED_ITEM だけのものは
        // types に名前が残るだけで引数が捨てられていた。
        let mappedItem = null;
        const mapIdx = body.indexOf("MAPPED_ITEM");
        if (mapIdx >= 0) {
          const mpS = body.indexOf('(', mapIdx),
            mpE = P21Reader.findMatchingParen(body, mpS);
          if (mpS >= 0 && mpE >= 0) {
            const mp = P21Reader.parseParamList(body.substring(mpS + 1, mpE));
            if (mp.length >= 2) mappedItem = [this.parseRef(mp[0]), this.parseRef(mp[1])];
          }
        }
        // 【追加 0.872】文字の様式 TEXT_STYLE(' ',#文字の体裁) の 2 つ目 (色をたどるのに使う)
        let textStyle = -1;
        const tsm = /(?:^|[^A-Za-z0-9_])TEXT_STYLE\s*\(/.exec(body);
        if (tsm) {
          const tsS = body.indexOf('(', tsm.index), tsE = P21Reader.findMatchingParen(body, tsS);
          if (tsS >= 0 && tsE >= 0) {
            const tp = P21Reader.parseParamList(body.substring(tsS + 1, tsE));
            if (tp.length >= 2) textStyle = this.parseRef(tp[1]);
          }
        }
        // 【追加 0.1099】文字の字間 TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(字間)) と斜体 BOX_SLANT_ANGLE(弧度)
        const spm = /TEXT_STYLE_WITH_SPACING\s*\(\s*LENGTH_MEASURE\s*\(\s*([-+0-9.eE]+)/.exec(body);
        const slm = /BOX_SLANT_ANGLE\s*\(\s*([-+0-9.eE]+)/.exec(body);
        // 【追加 0.2542】端末記号が付く曲線 TERMINATOR_SYMBOL(#寸法線・引出線)。端末記号の線の太さに使う
        const tsy = /(?:^|[^A-Za-z0-9_])TERMINATOR_SYMBOL\s*\(\s*#(\d+)/.exec(body);
        if (types.size > 0) complexMeta.set(id, {
          termOf: tsy ? parseInt(tsy[1], 10) : -1,
          types,
          calloutRefs,
          mappedItem,
          textStyle,
          textSpacing: spm ? parseFloat(spm[1]) : NaN,
          textSlant: slm ? parseFloat(slm[1]) : NaN
        });
        // 【追加 0.4171】繰り返しのベクトル (ONE_DIRECTION_REPEAT_FACTOR(#1つ目) TWO_DIRECTION_REPEAT_FACTOR(#2つ目) の複合) を 1 つの形で持つ
        const r1 = /ONE_DIRECTION_REPEAT_FACTOR\s*\(\s*(#\d+)/.exec(body), r2 = /TWO_DIRECTION_REPEAT_FACTOR\s*\(\s*(#\d+)/.exec(body);
        if (r1 && r2) instances.set(id, { id, name: "TWO_DIRECTION_REPEAT_FACTOR", params: ["' '", r1[1], r2[1]] });
        const styledIdx = body.indexOf("STYLED_ITEM");
        if (styledIdx >= 0) {
          const pStart = body.indexOf('(', styledIdx),
            pEnd = P21Reader.findMatchingParen(body, pStart);
          if (pStart >= 0 && pEnd >= 0) instances.set(id, {
            id,
            name: "STYLED_ITEM",
            params: P21Reader.parseParamList(body.substring(pStart + 1, pEnd))
          });
        }
        const nextSemi = dataSection.indexOf(';', closeParen);
        if (nextSemi < 0) break;
        pos = nextSemi + 1;
      } else {
        // 【修正 0.209】引用符の中の ; では切らない ('A;B' のような文字で、その後ろの #nn を別の実体と読み違えていた)
        // 【変更 0.3771】字を取り出さず符号で比べる (39 = '、59 = ;)
        const semi = p21StatementEnd(dataSection, afterEq);   // 【変更 0.5441】次の ' と ; を indexOf で探して飛ぶ (p21-text)
        const line = dataSection.substring(afterEq, semi).trim();
        pos = semi + 1;
        const pStart = line.indexOf('('),
          pEnd = line.lastIndexOf(')');
        if (pStart >= 0 && pEnd > pStart) {
          instances.set(id, {
            id,
            name: line.substring(0, pStart).trim(),
            params: P21Reader.parseParamList(line.substring(pStart + 1, pEnd))
          });
        }
      }
    }
  },
};
export const SfcReader = {
  SXF_COMMENT_SUFFIXES: ['SXF3.1*/', 'SXF3*/', 'SXF*/'],
  FEATURE_ALIASES: {
    composite_curve_feature: 'composite_curve_org_feature',
    symbol_externally_defined_feature: 'externally_defined_symbol_feature',
    fill_area_style_tiles_hatching_feature: 'fill_area_style_tiles_feature'
  } as Record<string, string>,
  parseParams(s: string): string[] { return p21ParamList(s, true); },
  extractFeatures(text: string): { id: number; name: string; params: string[] }[] {
    const features: { id: number; name: string; params: string[] }[] = [];
    const dataStart = text.indexOf('DATA;');
    if (dataStart < 0) return features;
    const dataSection = text.substring(dataStart);
    let pos = 0;
    while (true) {
      const commentStart = dataSection.indexOf('/*SXF', pos);
      if (commentStart < 0) break;
      // 【変更 0.14471】本体と同じ: 本文は囲みの始めのすぐ後から (1 行に書いたフィーチャも読む)
      const lineEnd = commentStart + 5 + (dataSection.startsWith('3.1', commentStart + 5) ? 3 : dataSection.startsWith('3', commentStart + 5) ? 1 : 0);
      // 【重大な性能バグ修正 0.103】以前はコメント1件ごとに 'SXF*/' 'SXF3*/'
      // 'SXF3.1*/' の3つを dataSection 全体に対して indexOf していた。
      // ファイル中に 'SXF3*/' や 'SXF3.1*/' が1つも出てこない場合、その2回は
      // 毎回7MBの文字列を末尾まで走査することになり、フィーチャ5万件で
      // 実質 O(n²)。7MBのSFCで解析に3分以上かかり、30秒のワーカー
      // タイムアウトに達して「表示されない」ファイルが生じていた
      // (実データ: C0LC0010.SFC / C0PL0270.SFC)。
      // 終端子はいずれも '*/' で終わるので、直近の '*/' を1回だけ探し、
      // その直前が3つのいずれかであるかを後ろ向きに照合する。走査は線形。
      let commentEnd = -1;
      let scanFrom = lineEnd;
      while (true) {
        const ci = dataSection.indexOf('*/', scanFrom);
        if (ci < 0) break;
        let matched = -1;
        for (const suffix of SfcReader.SXF_COMMENT_SUFFIXES) {
          const st = ci + 2 - suffix.length;
          if (st >= lineEnd && dataSection.startsWith(suffix, st)) {
            matched = st;
            break;
          }
        }
        if (matched >= 0) {
          commentEnd = matched;
          break;
        }
        scanFrom = ci + 2;
      }
      if (commentEnd < 0) break;
      const commentBody = dataSection.substring(lineEnd, commentEnd).trim();
      // 【重要修正】mathacadはPattern.DOTALLでこの正規表現をコンパイルしている。
      // sフラグが無いと「.」が改行に一致せず、パラメータが複数行に渡る図形
      // (点数の多いポリライン・ハッチ境界・スプライン等)が無言で欠落していた。
      const m = sxfFeatureMatch(commentBody);
      if (m) {
        const id = parseInt(m[1]);
        // 【追加 0.4171】SFC 編の一覧の表 (1-1) にある別の名前は、本文の名前に直して読む (ezsxf はこの名前で書く。zumen・ezsxf は両方を読む)。
        //   0.4170 までは「読まなかった記述」として描かなかった
        const name = SfcReader.FEATURE_ALIASES[m[2]] || m[2];
        const paramsStr = m[3].trim();
        const params = SfcReader.parseParams(paramsStr);
        features.push({
          id,
          name,
          params
        });
      } else {
        // 【追加 0.109】ここは「一致しなかったフィーチャを黙って捨てる」
        // 経路で、例外が出ないため 0.108 までは何の痕跡も残らなかった。
        // 実際、図形フィーチャを壊した SFC ではレイヤが 1 つ消えるのに
        // 件数は 0 のままだった。
        // 手持ちの実データ 12 件・のべ 236,649 コメントでは不一致 0 件
        // なので、ここが増えること自体が「読めていない」の信号になる。
        ParseWarn.skip('SfcReader.extractFeatures', '未対応のフィーチャ記述');
      }
      const closingSlash = dataSection.indexOf('*/', commentEnd);
      pos = closingSlash >= 0 ? closingSlash + 2 : commentEnd + 5;
    }
    return features;
  },
};
