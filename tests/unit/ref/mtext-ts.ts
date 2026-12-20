// 【凍結 0.11838】0.11114 (3013481) の src/cad-engine/mtext.ts の写し (そのまま)。本体からは使わず、直さない。
//   本体の parseMtext は rust/kernels の cad_mtext.rs (cad_mtext_parse) を呼ぶだけ。
// 【追加 0.3431】MTEXT の書式の読み取り。文字の並びを、段落 (MtPara) と、その中の字の並び (MtRun・タブ・積み上げ) に分ける。
//   0.2281 までは書式を正規表現で外すだけで、次の誤りがあった (DXF の OSS との突き合わせ dxf-oss-1212 の E3・E4・E5)。
//   ・{ } の中の積み上げ (\S…;) が { から ; までの書式として消えた ({\H0.7x;\S+0.1^-0.2;} の公差が出ない)
//   ・\N (段の区切り、引数なし) を「; まで」の書式として外し、次の ; までの字が消えた
//   ・\X (寸法の文字の寸法線の上と下の区切り) をそのまま出した
//   書式の読み方は AutoCAD の DXF Reference (MTEXT の Inline codes) と ezdxf (MIT) の tools/text.py の MTextParser に合わせた。
//   ・\P・^J (改行) = 段落の区切り、\X = 段落の区切り (寸法線の下へ)、\N = 段の区切り
//   ・\H…; 高さ (x が付けば倍率)、\W…; 幅の倍率、\Q…; 斜体の角度、\T…; 字間、\C…; 色 (ACI)、\c…; 色 (RGB。値は BGR の順)、
//     \f…;・\F…; 書体 (|b1 太字・|i1 斜体)、\A…; 行の中の縦の揃え、\p…; 段落 (i 1 行目の字下げ・l 左・r 右・q 揃え・t タブの位置。
//     どれも文字の高さの倍数)、\L\l 下線、\O\o 上線、\K\k 取り消し線、\~ 改行しない空白、\S…; 積み上げ (^ / #)
//   ・\\ \{ \} は字、{ } は書式の範囲、\U+XXXX・\M+nXXXX・%%d などは decode に任せる
//   書式は { } の中だけに効く (外へ出たら戻す)。段落の書式 (\p) は次の段落にも引き継ぐ。

/** 字の書式。h・wf・trk は MTEXT の文字の高さ (40) に対する倍率で、obl は度 */
export interface MtStyle {
  h: number; wf: number; obl: number; trk: number;
  aci: number | null; rgb: number | null;   // 色 (null なら図形の色)。rgb は 0xRRGGBB
  font: string; bold: boolean; italic: boolean;
  ul: boolean; ol: boolean; st: boolean;    // 下線・上線・取り消し線
}
/** 段落の書式。字下げ・タブの位置は文字の高さの倍数。align は 0 既定 (付け位置に従う)・1 左・2 右・3 中・4 両端・5 均等 */
export interface MtParaProps { indent: number; left: number; right: number; align: number; tabs: Array<{ at: number; kind: 'l' | 'c' | 'r' }>; }
export type MtItem =
  | { k: 'text'; s: string; st: MtStyle }
  | { k: 'tab'; st: MtStyle }
  | { k: 'stack'; a: string; b: string; kind: '' | '^' | '/' | '#'; st: MtStyle };
export interface MtPara { props: MtParaProps; items: MtItem[]; column: boolean; }   // column: 段の区切り (\N) の後の段落

const BS = '\uFDD0', LB = '\uFDD1', RB = '\uFDD2';
const unmark = (t: string) => /[\uFDD0-\uFDD2]/.test(t) ? t.replace(/[\uFDD0-\uFDD2]/g, c => (c === BS ? '\\' : c === LB ? '{' : '}')) : t;
const ALIGN: Record<string, number> = { l: 1, r: 2, c: 3, j: 4, d: 5 };
const RE_FLOAT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

export function defaultMtStyle(): MtStyle {
  return { h: 1, wf: 1, obl: 0, trk: 1, aci: null, rgb: null, font: '', bold: false, italic: false, ul: false, ol: false, st: false };
}
// 段落の書式の初期値 (字下げ・左右の余白 0、左揃え、タブなし)
export function defaultMtParaProps(): MtParaProps { return { indent: 0, left: 0, right: 0, align: 0, tabs: [] }; }

/**
 * MTEXT の文字を段落に分ける。decode は字の並びに掛ける置き換え (%%d・\U+XXXX など。model の decodeCadTextCodes)。
 * base を渡すと、それを書式の始まりにする (文字スタイルの幅係数・斜体)。height は MTEXT の文字の高さ (40)。\H の値 (x の無いもの) を倍率に直す
 */
export function parseMtext(raw: string, decode: (s: string) => string = s => s, base?: Partial<MtStyle>, height = 0): MtPara[] {
  const s = raw || '';
  const paras: MtPara[] = [];
  let st: MtStyle = { ...defaultMtStyle(), ...(base || {}) };
  const stack: MtStyle[] = [];
  let props = defaultMtParaProps();
  let cur: MtPara = { props, items: [], column: false };
  paras.push(cur);
  let word = '';
  const flush = () => {
    if (!word) return;
    cur.items.push({ k: 'text', s: unmark(decode(word)), st });
    word = '';
  };
  const newPara = (column: boolean) => {
    flush();
    cur = { props, items: [], column };
    paras.push(cur);
  };
  const setStyle = (f: (x: MtStyle) => void) => { flush(); st = { ...st }; f(st); };
  // ; まで (無ければ終わりまで) を取る。\; は ; の字 (積み上げの中)
  let i = 0;
  const expr = () => {
    const j = s.indexOf(';', i);
    const e = j < 0 ? s.slice(i) : s.slice(i, j);
    i = j < 0 ? s.length : j + 1;
    return e;
  };
  // 数 (と x の倍率) を読み、後ろの ; があれば読み飛ばす
  const num = (rel: boolean): { v: number; x: boolean } | null => {
    const m = RE_FLOAT.exec(s.slice(i));
    let r: { v: number; x: boolean } | null = null;
    if (m) {
      i += m[0].length;
      const x = rel && s[i] === 'x';
      if (x) i++;
      r = { v: parseFloat(m[0]), x };
    }
    if (s[i] === ';') i++;
    return r;
  };
  // 大きさ・幅などの指定: 末尾に x があれば今の値の倍、無ければ abs で決まる値
  const relOrAbs = (old: number, r: { v: number; x: boolean } | null, abs: (v: number) => number) =>
    !r || !Number.isFinite(r.v) ? old : r.x ? old * Math.abs(r.v) : abs(Math.abs(r.v));
  while (i < s.length) {
    const c = s[i];
    // %%% は % の字 (decode が戻す)。%%u・%%o・%%k は下線・上線・取り消し線の切り替え (0.2843 の飾りと同じ。MTEXT の中でも効く)
    if (c === '%' && s[i + 1] === '%') {
      if (s[i + 2] === '%') { word += '%%%'; i += 3; continue; }
      const t = (s[i + 2] || '').toLowerCase();
      if (t === 'u' || t === 'o' || t === 'k') {
        i += 3;
        setStyle(x => { if (t === 'u') x.ul = !x.ul; else if (t === 'o') x.ol = !x.ol; else x.st = !x.st; });
        continue;
      }
    }
    if (c === '\\') {
      const d = s[i + 1];
      if (d === undefined) { word += c; i++; continue; }
      // \\ \{ \} は字。decode (\U+ などを戻す) が字の \ の後ろを読み違えないよう、それまで印 (Unicode の非文字) にしておく
      if (d === '\\' || d === '{' || d === '}') { word += d === '\\' ? BS : d === '{' ? LB : RB; i += 2; continue; }
      // \U+XXXX・\M+nXXXX は字 (decode が戻す)
      if ((d === 'U' && s[i + 2] === '+') || (d === 'M' && s[i + 2] === '+')) {
        const m = (d === 'U' ? /^\\U\+[0-9A-Fa-f]{4}/ : /^\\M\+[1-5][0-9A-Fa-f]{4}/).exec(s.slice(i));
        if (m) { word += m[0]; i += m[0].length; continue; }
      }
      i += 2;
      switch (d) {
        case 'P': newPara(false); break;
        case 'X': newPara(false); break;
        case 'N': newPara(true); break;
        case '~': word += ' '; break;
        case 'L': setStyle(x => { x.ul = true; }); break;
        case 'l': setStyle(x => { x.ul = false; }); break;
        case 'O': setStyle(x => { x.ol = true; }); break;
        case 'o': setStyle(x => { x.ol = false; }); break;
        case 'K': setStyle(x => { x.st = true; }); break;
        case 'k': setStyle(x => { x.st = false; }); break;
        case 'H': { const r = num(true); setStyle(x => { x.h = relOrAbs(x.h, r, v => (height > 0 ? v / height : 1)); }); break; }
        case 'W': { const r = num(true); setStyle(x => { x.wf = relOrAbs(x.wf, r, v => v); }); break; }
        case 'T': { const r = num(true); setStyle(x => { x.trk = relOrAbs(x.trk, r, v => v); }); break; }
        case 'Q': { const r = num(false); if (r && Number.isFinite(r.v)) setStyle(x => { x.obl = r.v; }); break; }
        case 'C': {
          const r = num(false);
          if (r && Number.isFinite(r.v) && r.v >= 0 && r.v < 257) setStyle(x => { x.aci = Math.trunc(r.v); x.rgb = null; });
          break;
        }
        case 'c': {
          const r = num(false);
          if (r && Number.isFinite(r.v)) {
            const v = Math.trunc(r.v) & 0xffffff;   // 値は B・G・R の順
            setStyle(x => { x.rgb = ((v & 0xff) << 16) | (v & 0xff00) | ((v >> 16) & 0xff); x.aci = null; });
          }
          break;
        }
        case 'A': { const r = num(false); void r; break; }   // 行の中の縦の揃え (0 下・1 中・2 上)。描き分けない
        case 'f': case 'F': {
          const parts = expr().split('|');
          if (parts[0]) {
            setStyle(x => {
              x.font = d === 'F' && !/\.[a-z0-9]{2,4}$/i.test(parts[0]) ? parts[0] + '.shx' : parts[0];   // 【変更 0.4062】\F は SHX のファイル (書体名と見分ける)
              x.bold = parts.slice(1).some(p => p.startsWith('b1'));
              x.italic = parts.slice(1).some(p => p.startsWith('i1'));
            });
          }
          break;
        }
        case 'p': {
          const np = parsePara(expr(), props);
          flush();
          props = np;
          // 段落の途中 (字の前) で書いた \p はその段落から効かせる
          if (!cur.items.length) cur.props = props;
          break;
        }
        case 'S': {
          const e = expr();
          let a = '', b = '', kind: '' | '^' | '/' | '#' = '';
          for (let k = 0; k < e.length; k++) {
            let ch = e[k], esc = false;
            if (ch === '\\' && k + 1 < e.length) { ch = e[++k]; esc = true; if (ch === '\\') ch = BS; }
            if (!esc && !kind && (ch === '^' || ch === '/' || ch === '#')) { kind = ch; continue; }
            if (kind) b += ch; else a += ch;
          }
          flush();
          cur.items.push({ k: 'stack', a: unmark(decode(a)), b: unmark(decode(b)), kind, st });
          break;
        }
        default:
          // 知らない書式はそのまま字として出す (ezdxf と同じ。0.2281 までと同じく「C:\data」のような字を消さない)
          word += '\\' + d;
      }
      continue;
    }
    if (c === '{') { flush(); stack.push(st); i++; continue; }
    if (c === '}') { flush(); if (stack.length) st = stack.pop()!; i++; continue; }
    if (c === '\n') { newPara(false); i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\t') { flush(); cur.items.push({ k: 'tab', st }); i++; continue; }
    word += c;
    i++;
  }
  flush();
  return paras;
}
// 段落の書式 \p…; (字下げ・左右の余白・揃え・タブの位置) を読み、前の段落の書式に重ねる
function parsePara(e: string, old: MtParaProps): MtParaProps {
  const p: MtParaProps = { ...old, tabs: old.tabs.slice() };
  let k = 0;
  const float = () => {
    const m = RE_FLOAT.exec(e.slice(k));
    if (!m) return null;
    k += m[0].length;
    return parseFloat(m[0]);
  };
  const commas = () => { while (e[k] === ',') k++; };
  while (k < e.length) {
    const c = e[k++];
    if (c === 'i') { if (e[k] === '*') { k++; p.indent = 0; } else p.indent = float() ?? 0; commas(); }
    else if (c === 'l') { if (e[k] === '*') { k++; p.left = 0; } else p.left = float() ?? 0; commas(); }
    else if (c === 'r') { if (e[k] === '*') { k++; p.right = 0; } else p.right = float() ?? 0; commas(); }
    else if (c === 'q') { const a = e[k++]; p.align = a === '*' ? 0 : ALIGN[a] || 0; commas(); }
    else if (c === 't') {
      p.tabs = [];
      while (k < e.length) {
        let kind: 'l' | 'c' | 'r' = 'l';
        if (e[k] === 'c' || e[k] === 'r') kind = e[k++] as 'c' | 'r';
        else if (e[k] === '*') { k++; commas(); continue; }
        const v = float();
        if (v !== null) { if (v > 0) p.tabs.push({ at: v, kind }); }
        else k++;
        commas();
      }
    } else if (c === 'b' || c === 'a' || c === 's') {   // 段落の前後の空き・行送り。描き分けない
      if (e[k] === '*') k++; else float();
      commas();
    }
  }
  return p;
}
/** 段落の並びを書式の無い字に戻す (積み上げは a/b、タブは \t、段落・段の区切りは改行) */
export function mtextParasToPlain(paras: MtPara[]): string {
  return paras.map(p => p.items.map(it => it.k === 'text' ? it.s : it.k === 'tab' ? '\t' : stackPlain(it.a, it.b)).join('')).join('\n');
}
function stackPlain(a: string, b: string) {
  const num = a.trim(), den = b.trim();
  if (num && den) return num + '/' + den;
  return num || den;
}
