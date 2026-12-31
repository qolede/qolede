// =================================================================================================
// Visio 2003〜2010 の XML の図形集 (.vsx。根は VisioDocument)。マスターの名前とアイコン (base64 の .ico) を読む。
// 図形の中身は読まない (一覧はアイコンと名前で出す)。図面の .vdx・テンプレートの .vtx はここでは扱わない。
// =================================================================================================
import { VISIO_MASTERS } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { OfficeError, parseXml } from '../common/prelude';
import type { VDoc } from './model';

/* 根の要素が VisioDocument の XML か (先頭の数 KB の文字で見る) */
export const isVisioXml = (head: string) => /<(?:[\w.-]+:)?VisioDocument[\s>/]/.test(head);

const kids = (e: Element, name: string) => [...e.children].filter(c => c.localName === name);

/* base64 の .ico。読めなければ null */
function iconBytes(e: Element | undefined): Uint8Array | null {
  const s = (e?.textContent ?? '').replace(/\s+/g, '');
  if (!s) return null;
  try {
    const b = Uint8Array.from(atob(s), c => c.charCodeAt(0));
    return b.length > 6 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0 ? b : null;
  } catch (x) { ignored('アイコンが読めなければ名前だけを出す', x); return null; }
}

export function readVsx(text: string): { doc: VDoc; notes: string[] } {
  const notes: string[] = [];
  const root = parseXml(text, 'vsx', notes).documentElement;
  if (root.localName !== 'VisioDocument') throw new OfficeError('Visio の図形集 (XML) の形をしていません。');
  const doc: VDoc = { pages: [], masters: new Map(), styles: new Map(), colors: [], fonts: new Map(), theme: null };
  let n = 0;
  for (const m of kids(root, 'Masters').flatMap(x => kids(x, 'Master'))) {
    if (++n > VISIO_MASTERS) { notes.push('マスターが多いため、' + VISIO_MASTERS + ' 個までを読みました。'); break; }
    const name = m.getAttribute('Name') || m.getAttribute('NameU') || '';
    const icon = iconBytes(kids(m, 'Icon')[0]);
    doc.masters.set(n, { id: n, name, shapes: [], byId: new Map(), ...(m.getAttribute('Hidden') === '1' ? { hidden: true } : {}), ...(icon ? { icon } : {}) });
  }
  return { doc, notes };
}
