// 【追加 0.10631】DrawingML の画像の塗り (blipFill) を乱数で作る (wasm-kernels-10631 と Chromium での突き合わせ tests/unit/zz の道具が使う)
import { DML_A } from './dml-sp-gen';
export const DML_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export function blipGen(seed: number): string {
  let s = (seed * 2654435761 + 10631) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const at = (k: string, v: () => string, q = 0.5) => r() < q ? ' ' + k + '="' + v() + '"' : '';
  const num = () => pick(['0', '10000', '25000', '-5000', '50000', '60000', '100000', '', 'x', '1e4', '33333', 'NaN']);
  const id = () => pick(['rId1', 'rId2', 'rId3', '', 'rId9']);
  const embed = () => pick([' r:embed="' + id() + '"', ' r:embed="' + id() + '"', ' embed="' + id() + '"', ' x:embed="' + id() + '"', '']);
  const eff = () => pick(['<a:grayscl/>', '<a:alphaModFix' + at('amt', num, 0.8) + '/>', '<a:lum bright="10000"/>', '']);
  const ext = r() < 0.4 ? '<a:extLst><a:ext uri="{96DAC541}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main"' + embed() + '/></a:ext>'
    + (r() < 0.3 ? '<a:ext uri="x"><asvg:svgBlip xmlns:asvg="u"' + embed() + '/></a:ext>' : '') + '</a:extLst>' : '';
  const blip = r() < 0.9 ? '<a:blip' + embed() + '>' + eff() + eff() + ext + (r() < 0.1 ? '<a:x><a:grayscl/></a:x>' : '') + '</a:blip>' : '';
  const src = r() < 0.5 ? '<a:srcRect' + at('l', num) + at('t', num) + at('r', num) + at('b', num) + '/>' : '';
  return '<a:blipFill xmlns:a="' + DML_A + '" xmlns:r="' + DML_R + '" xmlns:x="urn:x">' + blip + src + (r() < 0.5 ? '<a:stretch><a:fillRect/></a:stretch>' : '') + '</a:blipFill>';
}
