// =================================================================================================
// 【追加 0.14481】結果の字を持たない欄 (ECMA-376 Part 1 17.16) に、表示する字を足す。Word が自分で作って出す欄は、
// 文書に結果が書かれないので、そのままでは何も出ない。
//   ・MACROBUTTON・GOTOBUTTON (17.16.5.34・17.16.5.24): 命令の後ろに書いた表示の字
//   ・FORMDROPDOWN (17.16.5.22): 選んである項目 (w:ffData の w:ddList の result。無ければ default、無ければ最初)
//   ・FORMCHECKBOX (17.16.5.21): ☒・☐ (checkbox を指定した時だけ。表示用ライブラリは自分で描く)
//   ・SYMBOL (17.16.5.61): 指定の文字 (\f の書体があれば w:sym)
// =================================================================================================
export const RE_EMPTY_FIELDS = /MACROBUTTON|GOTOBUTTON|FORMDROPDOWN|FORMCHECKBOX|SYMBOL/i;

interface Field { ff: Element | null; instr: { text: string; run: Element }[]; sep: boolean; sepSeq: number; }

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
/* 部品 1 つ (本文・ヘッダーなど) の欄を埋め、足した数を返す。checkbox はチェック欄も字にする */
export function fillEmptyFields(doc: Document, checkbox: boolean): number {
  let n = 0;
  const stack: Field[] = [];
  // 入れ子の欄を 1 つずつ見直さない (閉じない欄が大量に並ぶ壊れた入力で 2 乗の時間にしない): 中身の番号と、区切りの無い欄の数で持つ
  let seq = 0, unsep = 0;
  for (const e of Array.from(doc.getElementsByTagName('*'))) {
    const name = e.localName;
    if (name === 'fldChar') {
      const type = attr(e, 'fldCharType'), run = e.parentElement;
      if (type === 'begin') { stack.push({ ff: kid(e, 'ffData') ?? null, instr: [], sep: false, sepSeq: 0 }); unsep++; }
      else if (type === 'separate') { const top = stack[stack.length - 1]; if (top && !top.sep) { top.sep = true; top.sepSeq = seq; unsep--; } }
      else if (type === 'end') {
        const f = stack.pop();
        // 外の欄の命令の中にある欄は、そのまま
        if (f && !f.sep) unsep--;
        if (!f || (f.sep && seq > f.sepSeq) || !run?.parentElement || unsep) continue;
        const instr = f.instr.map(i => i.text).join('');
        const c = shown(instr, f.ff, checkbox);
        if (!c) continue;
        let at = c.at, like: Element = run;
        for (const i of f.instr) { like = i.run; if (at < i.text.length) break; at -= i.text.length; }
        if (!f.sep) {
          const s = makeRun(like, { text: '' });
          const fc = doc.createElementNS(run.namespaceURI, run.prefix ? run.prefix + ':fldChar' : 'fldChar');
          fc.setAttributeNS(run.namespaceURI, run.prefix ? run.prefix + ':fldCharType' : 'fldCharType', 'separate');
          s.lastElementChild!.replaceWith(fc);
          run.parentElement.insertBefore(s, run);
        }
        run.parentElement.insertBefore(makeRun(like, c), run);
        seq++;
        n++;
      }
    } else if (name === 'instrText') {
      const top = stack[stack.length - 1];
      if (top && !top.sep && e.parentElement) top.instr.push({ text: e.textContent || '', run: e.parentElement });
    } else if (name === 't' || name === 'sym' || name === 'drawing' || name === 'pict') {
      seq++;
    } else if (name === 'fldSimple' && !e.getElementsByTagName('*').length) {
      const c = shown(attr(e, 'instr') ?? '', null, checkbox);
      if (c) { e.appendChild(makeRun(e, c)); n++; }
    }
  }
  return n;
}
