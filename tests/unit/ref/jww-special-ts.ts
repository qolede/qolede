// 【追加 0.9941】0.9902 の src/cad-engine/jww-special.ts を凍結したもの (特殊文字の並べ方は rust/kernels の jww_text.rs に移した)。比べるのは wasm-kernels-9901.test.ts
// =================================================================================================
// 【追加 0.3401】Jw_cad の特殊文字 (文字の中の「^」と 1 字の組) を、描く字の並びに直す。
//   ^u 上付き・^d 下付き・^c 中付き (次の 1 字を半分の大きさで、元の字の幅をとって上・下・真ん中に置く)、
//   ^o 次の 1 字を 0.6 倍で前の字の真ん中に重ねる、^w 次の半角 2 字を 0.6 倍で前の字の真ん中に重ねる、
//   ^n ^b ^B 次の 1 字を同じ大きさで前の字に重ねる、^* ここから特殊文字を効かせない (書いたまま描く)、^^ ふたたび効かせる、
//   ^1〜^9 (文字の均等縮小) は文字の終わりにあるときだけ描かない (Jw_cad は終点をもう縮めた位置にしているので、
//   描く字を始点から終点までに組めば縮んだ形になる)。式の途中の「^2」(面積表の 3.432^2*…) は書いたまま描く。
//   0.3400 までは、どれも書いたままの文字で描いていた (面積(mm^u2) など。Jw_cad の天空率の表が自分で書く)。
//   大きさと位置は cad-viewer-plus (MIT、Copyright (c) 2026 mlightcad) の jwwSpecialText.ts が Jw_cad の画面と見比べて決めた値に合わせた。
//   縦字では Jw_cad も効かせないので使わない。
//   【追加 0.3404】書体を途中で変える印 ^! 太字・^/ 斜体・^_ 下線・^- 消字線・^$1〜^$9 文字色 (線色の 1〜9)・^# 標準の書体 (色は残す)・
//   ^\ (¥) MS ゴシック・^& 書体を戻す・^% 印で変えたものを全部戻す も、印から後の字に効かせる (0.3403 までは書いたまま描いていた)。
//   印の意味は Jw_cad の解説 (Jw_cad 8 以降の「文字列途中の書体変更」) による。
// =================================================================================================

/** 描く字 (または重ねる字の組) 1 つ */
export interface JwwGlyph {
  /** 字 (^w は 2 字) */
  t: string;
  /** 字の升目の幅 (全角 = 1、半角 = 0.5)。重ねる字は前の字の升目を使うので、ここは字そのものの幅 */
  w: number;
  /** 送る (升目をとる) なら true。前の字に重ねる字は false */
  adv: boolean;
  /** 大きさ (字の高さに対する比) */
  s: number;
  /** 字の下の端を升目の下の端からどれだけ上げるか (字の高さに対する比) */
  y: number;
  /** 【追加 0.3404】書体の途中変更 (無ければ文字の書体のまま) */
  st?: JwwGlyphStyle;
}

/** 【追加 0.3404】^! ^/ ^_ ^- ^$n ^\ で変えた書体。c・cs は読み取りのときに線色 pen から決めた印刷向けの色・Jw_cad の画面の色 */
export interface JwwGlyphStyle {
  b?: boolean; i?: boolean; u?: boolean; x?: boolean; g?: boolean;
  pen?: number; c?: string; cs?: string;
}

const SMALL = 0.5;     // 上付き・下付き・中付き
const OVERLAY = 0.6;   // ^o ^w

/** CP932 で 1 バイトの字 (ASCII と半角カナ) は半角 */
export function jwwCharCells(ch: string): number {
  return /^[\x20-\x7e｡-ﾟ]$/.test(ch) ? 0.5 : 1;
}

/**
 * 特殊文字を含む文字なら、描く文字列 (特殊文字の印を除いたもの) と字の並びを返す。含まなければ null。
 * 字の並びは始点から順に送る字と、前の字に重ねる字 (adv = false) からなる。
 */
export function jwwSpecialLayout(text: string): { plain: string; glyphs: JwwGlyph[] } | null {
  if (!/\^[udcownbB*^1-9!/_\-#\\¥&%]|\^\$[1-9]/.test(text)) return null;
  const chars = Array.from(text);
  const glyphs: JwwGlyph[] = [];
  let plain = '', on = true, changed = false;
  let lastAdv = false;
  let cur: JwwGlyphStyle = {};
  const push = (g: JwwGlyph) => {
    if (Object.keys(cur).length) g.st = { ...cur };
    glyphs.push(g); plain += g.t; if (g.adv) lastAdv = true;
  };
  const overlay = (t: string, s: number) => {
    const w = Array.from(t).reduce((a, c) => a + jwwCharCells(c), 0);
    // 前の字が無ければ、自分の升目 (縮めた幅) をとって置く
    push(lastAdv ? { t, w, adv: false, s, y: (1 - s) / 2 } : { t, w: w * s, adv: true, s, y: (1 - s) / 2 });
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i], code = ch === '^' ? chars[i + 1] : undefined;
    if (code === '*' || code === '^') {   // 効かせない・ふたたび効かせる (印そのものは描かない)
      on = code === '^'; i++; changed = true; continue;
    }
    if (on && code !== undefined && /[1-9]/.test(code) && i + 2 === chars.length) { i++; changed = true; continue; }
    // 【追加 0.3404】書体の途中変更 (印そのものは描かない)
    if (on && code === '$' && /^[1-9]$/.test(chars[i + 2] || '')) { cur = { ...cur, pen: +chars[i + 2] }; i += 2; changed = true; continue; }
    if (on && code !== undefined && '!/_-#\\¥&%'.includes(code)) {
      if (code === '!') cur = { ...cur, b: true };
      else if (code === '/') cur = { ...cur, i: true };
      else if (code === '_') cur = { ...cur, u: true };
      else if (code === '-') cur = { ...cur, x: true };
      else if (code === '\\' || code === '¥') cur = { ...cur, g: true };
      else if (code === '#') { const { b, i: it, u, x, ...rest } = cur; void b; void it; void u; void x; cur = rest; }
      else if (code === '&') { const { g, ...rest } = cur; void g; cur = rest; }
      else cur = {};
      i++; changed = true; continue;
    }
    const next = chars[i + 2];
    if (!on || code === undefined || next === undefined || !'udcownbB'.includes(code)) {
      push({ t: ch, w: jwwCharCells(ch), adv: true, s: 1, y: 0 });
      continue;
    }
    changed = true;
    if (code === 'u' || code === 'd' || code === 'c') {
      push({ t: next, w: jwwCharCells(next), adv: true, s: SMALL, y: code === 'u' ? 1 - SMALL : code === 'd' ? 0 : (1 - SMALL) / 2 });
      i += 2;
    } else if (code === 'w') {
      const pair = chars.slice(i + 2, i + 4).join('');
      overlay(pair, OVERLAY);
      i += 1 + Array.from(pair).length;
    } else {
      overlay(next, code === 'o' ? OVERLAY : 1);
      i += 2;
    }
  }
  return changed ? { plain, glyphs } : null;
}
