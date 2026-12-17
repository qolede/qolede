// CSS の同じセレクタの重複した定義を、見た目が変わらない範囲でまとめる (0.301 で作った)。
//   node tools/css-dedupe.mjs src/styles/30-viewers.css [--dry]   (【変更 0.378】app.css は画面の部分ごとに分けた。docs/css.md)
// 同じ文脈 (同じ @media の中) の同じセレクタが何度も出てくるとき、最後のものに寄せる。前のものの宣言は:
//   ・後の同じセレクタが同じプロパティ (または同じ系統のプロパティ) を決めていれば、前のものは効いていないので消す
//   ・そうでなければ、間にあるほかの規則 (どの文脈でも) が同じ系統のプロパティを決めていないときだけ、最後のものの頭へ移す
//   ・!important が絡むプロパティ、@keyframes などの中は触らない
// 同じ系統 = 先頭の語が同じ (margin と margin-left、border と border-top-color など。ベンダー接頭辞は外して比べる)。
// 確かめは tests/regress/styles-compare.mjs (全要素の計算後のスタイルを前の版と比べる)。
import fs from 'node:fs';
import postcss from 'postcss';

const [file, flag] = process.argv.slice(2);
const css = fs.readFileSync(file, 'utf8');
const root = postcss.parse(css);

// プロパティの系統 (先頭の語。ベンダー接頭辞は外し、上下左右・inset はまとめて inset、gap の仲間は gap)
const fam = (p) => {
  if (p.startsWith('--')) return p;
  const q = p.replace(/^-(webkit|moz|ms|o)-/, '');
  const first = q.split('-')[0];
  if (['top', 'right', 'bottom', 'left', 'inset'].includes(first)) return 'inset';
  if (q === 'gap' || q === 'row-gap' || q === 'column-gap') return 'gap';
  return first;
};
// 規則の文脈 (囲む @media などを順に並べた文字)
const ctxOf = (node) => { const c = []; for (let p = node.parent; p && p.type !== 'root'; p = p.parent) c.unshift(p.type === 'atrule' ? '@' + p.name + ' ' + p.params : '?'); return c.join(' | '); };
// @keyframes の中か
const inKeyframes = (node) => { for (let p = node.parent; p && p.type !== 'root'; p = p.parent) if (p.type === 'atrule' && /keyframes$/.test(p.name)) return true; return false; };

const rules = [];
root.walkRules(r => { if (!inKeyframes(r)) rules.push(r); });
rules.forEach((r, i) => { r._i = i; r._key = ctxOf(r) + ' :: ' + r.selector.replace(/\s+/g, ' ').trim(); });
const groups = new Map();
for (const r of rules) { if (!groups.has(r._key)) groups.set(r._key, []); groups.get(r._key).push(r); }

let removed = 0, moved = 0, mergedRules = 0, groupsTouched = 0;
for (const [key, list] of groups) {
  if (list.length < 2) continue;
  const target = list[list.length - 1];
  const importantFams = new Set();
  for (const r of list) r.each(d => { if (d.type === 'decl' && d.important) importantFams.add(fam(d.prop)); });
  let touched = false;
  for (let gi = 0; gi < list.length - 1; gi++) {
    const E = list[gi];
    const later = list.slice(gi + 1);
    const laterFams = new Set(); for (const r of later) r.each(d => { if (d.type === 'decl') laterFams.add(fam(d.prop)); });
    const between = rules.filter(r => r._i > E._i && r._i < target._i && r._key !== key);
    const toMove = [];
    E.each(d => {
      if (d.type !== 'decl') return;
      const f = fam(d.prop);
      if (importantFams.has(f)) return;
      if (laterFams.has(f) && later.some(r => r.some(x => x.type === 'decl' && x.prop === d.prop))) { d._dead = true; return; }
      if (laterFams.has(f)) return;   // 同じ系統の別のプロパティが後にある: 順が変わると困るので触らない
      if (between.some(r => r.some(x => x.type === 'decl' && fam(x.prop) === f))) return;
      toMove.push(d);
    });
    E.each(d => { if (d._dead) { d.remove(); removed++; touched = true; } });
    if (toMove.length) {
      // 最後の規則の頭へ、元の順のまま
      const first = target.first;
      for (const d of toMove) { const c = d.clone(); c.raws.before = (first && first.raws.before) || '\n  '; d.remove(); if (first) target.insertBefore(first, c); else target.append(c); moved++; }
      touched = true;
    }
    // 宣言が無くなった (注釈だけ、または空の) 規則は消す。注釈は残したいので、注釈だけなら規則の前へ出す
    if (!E.some(n => n.type === 'decl')) {
      E.each(n => { if (n.type === 'comment') E.parent.insertBefore(E, n.clone()); });
      E.remove(); mergedRules++;
    }
  }
  if (touched) groupsTouched++;
}
const out = root.toString();
console.log(`重複のあるセレクタ ${[...groups.values()].filter(l => l.length > 1).length}、手を入れた ${groupsTouched}: 効いていない宣言を消した ${removed}、移した ${moved}、無くなった規則 ${mergedRules}`);
console.log(`行 ${css.split('\n').length} → ${out.split('\n').length}`);
if (flag !== '--dry') fs.writeFileSync(file, out);
