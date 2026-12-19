// 【追加 0.10102】DrawingML の形 (prstGeom・custGeom) の XML を乱数で作る (wasm-kernels-10102 と、Chromium での突き合わせ tests/unit/zz の道具が使う)。
// Object.prototype の名前 (constructor など) は入れない (0.10101 の TypeScript は関数として読む。違いを認めた所)
export function geomGen(seed: number, names: string[]): { xml: string; w: number; h: number } {
  let s = (seed * 2654435761 + 4242) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const at = (k: string, v: () => string, q = 0.9) => r() < q ? ' ' + k + '="' + esc(v()) + '"' : '';
  const vars = ['w', 'h', 'l', 't', 'r', 'b', 'hc', 'vc', 'wd2', 'hd2', 'ss', 'ls', 'cd2', 'cd4', '3cd4', 'ssd8', 'wd32', 'x1', 'y1', 'adj', 'adj1', 'adj2', 'g1', 'foo', ''];
  const tok = () => r() < 0.5 ? pick(vars) : pick(['0', '1', '-1', '100000', '50000', '21600000', '5400000', '-5400000', '1.5', '1e3', '0x10', 'Infinity', 'NaN', '1e308', '-0', '3']);
  const ops = ['val', '*/', '+-', '+/', '?:', 'abs', 'at2', 'cat2', 'sat2', 'cos', 'sin', 'tan', 'max', 'min', 'mod', 'pin', 'sqrt', 'foo', ''];
  const fmla = () => { const k = ri(10); if (k === 0) return ''; if (k === 1) return pick(['val 50000', 'val -8333', ' val  25000 ', 'val']); let o = pick(ops); for (let i = ri(5); i > 0; i--) o += pick([' ', '  ', '\t']) + tok(); return r() < 0.1 ? ' ' + o + ' ' : o; };
  const gd = () => '<a:gd' + at('name', () => pick(['adj', 'adj1', 'adj2', 'adj3', 'x1', 'y1', 'g1', 'w', 'foo', '']), 0.95) + at('fmla', fmla, 0.95) + '/>';
  const gds = (n: string) => r() < 0.7 ? '<a:' + n + '>' + Array.from({ length: ri(6) }, gd).join('') + '</a:' + n + '>' : '';
  const w = pick([0, 0.5, 1, 10, 120, 80.25, 333.3333, 1e6, -5, NaN]), h = pick([0, 0.5, 1, 10, 80, 64.75, 1e6, 200]);
  if (r() < 0.6) {
    const name = r() < 0.9 ? pick(names) : pick(['noSuchShape', '', 'Rect', 'ROUNDRECT']);
    return { xml: '<a:prstGeom' + (r() < 0.95 ? ' prst="' + name + '"' : '') + '>' + gds('avLst') + '</a:prstGeom>', w, h };
  }
  const coord = () => pick([tok(), tok(), '0', '100', '-50', '', 'x1', '1;Z', '2 3']);
  const cmd = () => {
    const n = pick(['moveTo', 'lnTo', 'cubicBezTo', 'quadBezTo', 'arcTo', 'close', 'foo', 'moveTo', 'lnTo', 'arcTo']);
    let o = '<a:' + n;
    if (n === 'arcTo' || r() < 0.1) o += at('wR', coord) + at('hR', coord) + at('stAng', () => pick(['0', '5400000', '-5400000', '10800000', '21600000', 'cd2', 'x', '', '1e300'])) + at('swAng', () => pick(['0', '5400000', '16200000', '-10800000', '21600000', 'cd4', 'x', '', '-0']));
    o += '>';
    const k = n === 'cubicBezTo' ? 3 : n === 'quadBezTo' ? 2 : n === 'close' || n === 'arcTo' ? 0 : 1;
    const cnt = r() < 0.8 ? k : ri(4);
    for (let i = 0; i < cnt; i++) o += '<a:pt' + at('x', coord) + at('y', coord) + '/>';
    return o + '</a:' + n + '>';
  };
  let paths = '';
  for (let i = ri(4); i > 0; i--) {
    paths += '<a:path' + at('w', () => pick(['0', '100', '200', '21600', 'x', '', '-1']), 0.6) + at('h', () => pick(['0', '100', '50', 'x', '']), 0.6)
      + at('fill', () => pick(['none', 'norm', 'lighten', 'darken', '']), 0.3) + at('stroke', () => pick(['false', '0', 'true', '1', '']), 0.3) + '>';
    for (let j = ri(6); j > 0; j--) paths += cmd();
    paths += '</a:path>';
  }
  return { xml: '<a:custGeom>' + gds('avLst') + gds('gdLst') + (r() < 0.9 ? '<a:pathLst>' + paths + '</a:pathLst>' : '') + '</a:custGeom>', w, h };
}
