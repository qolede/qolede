// =================================================================================================
// 【追加 0.14481】結果の字を持たない欄 (ECMA-376 Part 1 17.16) に、表示する字を足す。Word が自分で作って出す欄は、
// 文書に結果が書かれないので、そのままでは何も出ない。
//   ・MACROBUTTON・GOTOBUTTON (17.16.5.34・17.16.5.24): 命令の後ろに書いた表示の字
//   ・FORMDROPDOWN (17.16.5.22): 選んである項目 (w:ffData の w:ddList の result。無ければ default、無ければ最初)
//   ・FORMCHECKBOX (17.16.5.21): ☒・☐ (checkbox を指定した時だけ。表示用ライブラリは自分で描く)
//   ・SYMBOL (17.16.5.61): 指定の文字 (\f の書体があれば w:sym)
//   ・EQ (17.16.5.19): \o は字の重ね打ち (丸で囲んだ字など。字の間隔を詰めて重ねる)、\o の中が \s\up と字ならふりがな (w:ruby)、
//     \f は分数 (a/b)、\r は根号。【追加 0.18501】
// 【追加 0.18501】欄の命令の中に入れ子になった欄 ({ IF { PAGE } = 1 … }) は命令の一部で、表示しないので取り除く (17.16.2)
// =================================================================================================
export const RE_EMPTY_FIELDS = /MACROBUTTON|GOTOBUTTON|FORMDROPDOWN|FORMCHECKBOX|SYMBOL|\bEQ\b|fldCharType="begin"(?:(?!fldCharType="(?:separate|end)")[\s\S])*?fldCharType="begin"/i;

interface Field { ff: Element | null; instr: { text: string; run: Element }[]; sep: boolean; sepSeq: number; parts: Element[]; inner: Element[]; }

const kid = (e: Element | null | undefined, name: string) => (e ? Array.from(e.children).find(c => c.localName === name) : undefined);
const attr = (e: Element | undefined, name: string) => e ? Array.from(e.attributes).find(a => a.localName === name)?.value : undefined;
const isOn = (e: Element) => !/^(?:0|false|off)$/.test(attr(e, 'val') ?? '');

/* 欄の命令と ffData から、出す中身 (字か記号) を作る。出すものが無ければ null */
function shown(instr: string, ff: Element | null, checkbox: boolean): { text: string; sym?: string; at: number } | null {
  const button = /^(\s*(?:MACROBUTTON|GOTOBUTTON)\s+(?:"[^"]*"|\S+)\s)([\s\S]*)$/i.exec(instr);
  if (button) { const text = button[2].trimEnd(); return text ? { text, at: instr.trimEnd().length - 1 } : null; }
  const kind = /^\s*([A-Za-z]+)/.exec(instr)?.[1].toUpperCase();
  if (kind === 'FORMDROPDOWN') {
    const dd = kid(ff, 'ddList');
    if (!dd) return null;
    const list = Array.from(dd.children).filter(c => c.localName === 'listEntry').map(c => attr(c, 'val') ?? '');
    const text = list[Number(attr(kid(dd, 'result') ?? kid(dd, 'default'), 'val') ?? 0)];
    return text ? { text, at: 0 } : null;
  }
  if (kind === 'FORMCHECKBOX') {
    const box = kid(ff, 'checkBox');
    if (!box || !checkbox) return null;
    const state = kid(box, 'checked') ?? kid(box, 'default');
    return { text: state && isOn(state) ? '☒' : '☐', at: 0 };
  }
  if (kind === 'SYMBOL') {
    const m = /^\s*SYMBOL\s+(0x[0-9a-f]+|\d+)/i.exec(instr);
    const code = m ? Number(m[1]) : NaN;
    if (!(code >= 32 && code <= 0x10FFFF)) return null;
    const font = /\\f\s+(?:"([^"]*)"|(\S+))/i.exec(instr);
    const name = font?.[1] ?? font?.[2];
    if (name && !/\\u/i.test(instr) && code <= 0xFF) return { text: (0xF000 + code).toString(16).toUpperCase(), sym: name, at: 0 };
    return { text: String.fromCodePoint(code), at: 0 };
  }
  return null;
}
/* 字 (か記号) を 1 つ持つ w:r を、like の名前空間と文字の書式で作る */
function makeRun(like: Element, c: { text: string; sym?: string }): Element {
  const d = like.ownerDocument, ns = like.namespaceURI, p = like.prefix ? like.prefix + ':' : '';
  const r = d.createElementNS(ns, p + 'r');
  const rPr = kid(like, 'rPr');
  if (rPr) r.appendChild(rPr.cloneNode(true));
  const e = d.createElementNS(ns, p + (c.sym ? 'sym' : 't'));
  if (c.sym) { e.setAttributeNS(ns, p + 'font', c.sym); e.setAttributeNS(ns, p + 'char', c.text); }
  else { e.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); e.textContent = c.text; }
  r.appendChild(e);
  return r;
}
/* like の書式の w:r に、字と字の間隔 (twips) を入れる */
function spacedRun(like: Element, text: string, spacing: number): Element {
  const r = makeRun(like, { text }), d = like.ownerDocument, ns = like.namespaceURI, p = like.prefix ? like.prefix + ':' : '';
  let rPr = kid(r, 'rPr');
  if (!rPr) { rPr = d.createElementNS(ns, p + 'rPr'); r.insertBefore(rPr, r.firstChild); }
  // ○□ などは全角の書体で出す (欧文の書体では幅が狭く、重ねる位置がずれる)
  let fonts = kid(rPr, 'rFonts');
  if (!fonts) { fonts = d.createElementNS(ns, p + 'rFonts'); rPr.insertBefore(fonts, rPr.firstChild); }
  fonts.setAttributeNS(ns, p + 'hint', 'eastAsia');
  if (!spacing) return r;
  kid(rPr, 'spacing')?.remove();
  const s = d.createElementNS(ns, p + 'spacing');
  s.setAttributeNS(ns, p + 'val', String(spacing));
  rPr.appendChild(s);
  return r;
}
/* 字の大きさ (半ポイント)。指定が無ければ 10.5 ポイント */
const halfPoints = (run: Element) => Number(attr(kid(kid(run, 'rPr'), 'sz'), 'val')) || 21;
/* 重ね打ちの幅の見込み (twips)。全角は 1 字分、ほかは半分 */
const widthOf = (text: string, run: Element) => [...text].reduce((w, c) => w + (c.codePointAt(0)! >= 0x2190 ? 1 : 0.5), 0) * halfPoints(run) * 10;
/* EQ の命令 (17.16.5.19) を表示の部品にする。扱わない形は null */
function eqNodes(instr: string, runAt: (i: number) => Element): Element[] | null {
  const head = /\\([ofr])(?:\\a[lcrd])*\s*\(/i.exec(instr);
  if (!head) return null;
  const args: { text: string; at: number }[] = [];
  let depth = 0, from = head.index + head[0].length, i = from;
  for (; i < instr.length && i < from + 500; i++) {
    const c = instr[i];
    if (c === '\\') { i++; continue; }
    if (c === '(') depth++;
    else if (c === ')' && depth) depth--;
    else if ((c === ',' || c === ';' || c === ')') && !depth) {
      const prev = args.length ? args[args.length - 1] : null;
      const at = prev ? instr.indexOf(',', prev.at + prev.text.length) + 1 || from : from;
      args.push({ text: instr.slice(at, i), at });
      if (c === ')') break;
    }
  }
  if (instr[i] !== ')' || !args.length) return null;
  const plain = (s: string) => s.replace(/\\(.)/g, '$1');
  const kind = head[1]!.toLowerCase();
  const first = runAt(args[0]!.at);
  if (kind === 'f') return args.length === 2 ? [makeRun(first, { text: plain(args[0]!.text) + '/' + plain(args[1]!.text) })] : null;
  if (kind === 'r') { const a = args[args.length - 1]!; return [makeRun(runAt(a.at), { text: (args.length > 1 ? plain(args[0]!.text) : '') + '√' + plain(a.text) })]; }
  // ふりがな: \o\ad(\s\up 9(かんじ),漢字)
  const up = args.length === 2 ? /^\s*\\s\\up\s*\d*\s*\(([\s\S]*)\)\s*$/i.exec(args[0]!.text) : null;
  if (up) {
    const d = first.ownerDocument, ns = first.namespaceURI, p = first.prefix ? first.prefix + ':' : '';
    const el = (n: string) => d.createElementNS(ns, p + n);
    const ruby = el('ruby'), pr = el('rubyPr'), rt = el('rt'), base = el('rubyBase'), out = el('r');
    const baseRun = runAt(args[1]!.at), rtRun = runAt(args[0]!.at + args[0]!.text.indexOf(up[1]!));
    for (const [n, v] of [['hps', halfPoints(rtRun)], ['hpsBaseText', halfPoints(baseRun)]] as const) {
      const x = el(n); x.setAttributeNS(ns, p + 'val', String(v)); pr.appendChild(x);
    }
    rt.appendChild(makeRun(rtRun, { text: plain(up[1]!) }));
    base.appendChild(makeRun(baseRun, { text: plain(args[1]!.text) }));
    ruby.append(pr, rt, base);
    out.appendChild(ruby);
    return [out];
  }
  if (args.some(a => /\\[a-z]/i.test(a.text))) return null;
  // 重ね打ち: 幅の広いものを先に置き、後のものは中央に重ねる。最後に一番広い幅まで送る
  const items = args.map(a => { const text = plain(a.text), run = runAt(a.at); return { text, run, w: widthOf(text, run) }; })
    .filter(a => a.text).sort((a, b) => b.w - a.w);
  if (!items.length) return null;
  const W = items[0]!.w, x = items.map(a => Math.round((W - a.w) / 2));
  return items.flatMap((a, k) => {
    const chars = [...a.text], gap = (k + 1 < items.length ? x[k + 1]! : W) - (x[k]! + a.w);
    return [...(chars.length > 1 ? [spacedRun(a.run, chars.slice(0, -1).join(''), 0)] : []), spacedRun(a.run, chars.at(-1)!, gap)];
  });
}
/* 部品 1 つ (本文・ヘッダーなど) の欄を埋め、足した数を返す。checkbox はチェック欄も字にする */
export function fillEmptyFields(doc: Document, checkbox: boolean): number {
  let n = 0;
  const stack: Field[] = [];
  // 入れ子の欄を 1 つずつ見直さない (閉じない欄が大量に並ぶ壊れた入力で 2 乗の時間にしない): 中身の番号と、区切りの無い欄の数で持つ
  let seq = 0, unsep = 0;
  // 命令の中にあった欄の要素を取り除く (閉じない欄では取り除かない)
  const drop = (f: Field) => { const k = f.inner.length; for (const x of f.inner) x.remove(); f.inner = []; return k; };
  for (const e of Array.from(doc.getElementsByTagName('*'))) {
    const name = e.localName;
    if (name === 'fldChar') {
      const type = attr(e, 'fldCharType'), run = e.parentElement;
      if (type === 'begin') { stack.push({ ff: kid(e, 'ffData') ?? null, instr: [], sep: false, sepSeq: 0, parts: [e], inner: [] }); unsep++; }
      else if (type === 'separate') {
        const top = stack[stack.length - 1];
        if (top) top.parts.push(e);
        if (top && !top.sep) { top.sep = true; top.sepSeq = seq; unsep--; n += drop(top); }
      }
      else if (type === 'end') {
        const f = stack.pop();
        if (f && !f.sep) { unsep--; n += drop(f); }
        // 外の欄の命令の中にある欄は、外の欄の命令が終わった所で丸ごと取り除く
        if (f && unsep) {
          let outer: Field | undefined;
          for (let k = stack.length - 1; k >= 0 && !outer; k--) if (!stack[k]!.sep) outer = stack[k];
          if (outer) for (const x of [...f.parts, e]) outer.inner.push(x);
          continue;
        }
        if (!f || (f.sep && seq > f.sepSeq) || !run?.parentElement) continue;
        const instr = f.instr.map(i => i.text).join('');
        const runAt = (at: number) => {
          let like: Element = run;
          for (const i of f.instr) { like = i.run; if (at < i.text.length) break; at -= i.text.length; }
          return like;
        };
        let nodes: Element[] | null;
        if (/^\s*EQ\b/i.test(instr)) nodes = eqNodes(instr, runAt);
        else { const c = shown(instr, f.ff, checkbox); nodes = c && [makeRun(runAt(c.at), c)]; }
        if (!nodes) continue;
        if (!f.sep) {
          const s = makeRun(run, { text: '' });
          const fc = doc.createElementNS(run.namespaceURI, run.prefix ? run.prefix + ':fldChar' : 'fldChar');
          fc.setAttributeNS(run.namespaceURI, run.prefix ? run.prefix + ':fldCharType' : 'fldCharType', 'separate');
          s.lastElementChild!.replaceWith(fc);
          run.parentElement.insertBefore(s, run);
        }
        for (const x of nodes) run.parentElement.insertBefore(x, run);
        seq++;
        n++;
      }
    } else if (name === 'instrText') {
      const top = stack[stack.length - 1];
      if (top) top.parts.push(e);
      if (top && !top.sep && e.parentElement) top.instr.push({ text: e.textContent || '', run: e.parentElement });
    } else if (name === 't' || name === 'sym' || name === 'drawing' || name === 'pict') {
      seq++;
      // 欄の中の欄の結果の字は、外の欄の命令の一部
      if (unsep && stack.length > 1) { const top = stack[stack.length - 1]!; if (top.sep) top.parts.push(e); }
    } else if (name === 'fldSimple' && !e.getElementsByTagName('*').length) {
      const c = shown(attr(e, 'instr') ?? '', null, checkbox);
      if (c) { e.appendChild(makeRun(e, c)); n++; }
    }
  }
  return n;
}
