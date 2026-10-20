// document.getElementById('…') を any にしている所に、HTML の要素の種類から決まる型を付ける (0.304 で使った)。
//   node tools/ts-dom-types.mjs src/app src/pdfium
// HTML の断片 (src/html/*.html) から id → タグ名を集め、
//   (document.getElementById('x') as any)        → (document.getElementById('x') as HTMLInputElement)
//   const v: any = document.getElementById('x')  → const v = document.getElementById('x') as HTMLInputElement
// に書き換える。div・span など特別な値を持たない要素は HTMLElement にする。id が HTML に無いもの (式で作る id など) は触らない。
// 書き換えたあとに型の指摘が出たら、その所は手で直す。
import fs from 'node:fs';
import path from 'node:path';
import { srcDir } from './assemble.mjs';

const TYPES = { input: 'HTMLInputElement', select: 'HTMLSelectElement', textarea: 'HTMLTextAreaElement', button: 'HTMLButtonElement',
  canvas: 'HTMLCanvasElement', img: 'HTMLImageElement', a: 'HTMLAnchorElement', iframe: 'HTMLIFrameElement', video: 'HTMLVideoElement',
  dialog: 'HTMLDialogElement', details: 'HTMLDetailsElement', form: 'HTMLFormElement', label: 'HTMLLabelElement', template: 'HTMLTemplateElement' };
const idType = new Map();
for (const f of fs.readdirSync(path.join(srcDir, 'html'))) {
  const html = fs.readFileSync(path.join(srcDir, 'html', f), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*\bid="([^"]+)"/g)) {
    const tag = m[1].toLowerCase();
    idType.set(m[2], tag === 'svg' ? 'SVGSVGElement' : TYPES[tag] || 'HTMLElement');
  }
}
let n = 0;
for (const d of process.argv.slice(2)) {
  for (const f of fs.readdirSync(d).filter(f => f.endsWith('.ts'))) {
    const p = path.join(d, f);
    let t = fs.readFileSync(p, 'utf8');
    const before = t;
    t = t.replace(/\(document\.getElementById\('([^']+)'\) as any\)/g, (s, id) => idType.has(id) ? (n++, `(document.getElementById('${id}') as ${idType.get(id)})`) : s);
    t = t.replace(/((?:const|let) [A-Za-z_$][\w$]*): any = document\.getElementById\('([^']+)'\)/g, (s, head, id) => idType.has(id) ? (n++, `${head} = document.getElementById('${id}') as ${idType.get(id)}`) : s);
    if (t !== before) fs.writeFileSync(p, t);
  }
}
console.log('書き換え ' + n + ' か所 (HTML の id ' + idType.size + ')');
