// 【追加 0.10671】DrawingML の図 1 つ (図形・コネクタ・Word の図形と文字枠・画像・グループの入れ子・グラフィックの枠・AlternateContent) を乱数で作る
// (wasm-kernels-10671 と Chromium での突き合わせ tests/unit/zz の道具が使う)。中身は dml-sp-gen・dml-text-gen・dml-blip-gen・dml-geom-gen の部品
import { spGen, DML_A } from './dml-sp-gen';
import { textGen } from './dml-text-gen';
import { blipGen, DML_R } from './dml-blip-gen';
import { geomGen } from './dml-geom-gen';

export const DRAW_NS = ' xmlns:a="' + DML_A + '" xmlns:r="' + DML_R + '" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'
  + ' xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
export function drawGen(seed: number, names: string[]): string {
  let s = (seed * 2654435761 + 10641) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const num = () => pick(['0', '9525', '95250', '952500', '-95250', '1905000', '', 'x', '12700']);
  const inner = (x: string, open: RegExp, close: string) => x.replace(open, '').slice(0, -close.length);
  const xfrm = (grp: boolean) => '<a:xfrm' + (r() < 0.2 ? ' rot="' + pick(['5400000', '-2700000', '0']) + '"' : '') + (r() < 0.2 ? ' flipH="1"' : '') + '>'
    + (r() < 0.95 ? '<a:off x="' + num() + '" y="' + num() + '"/>' : '') + (r() < 0.95 ? '<a:ext cx="' + num() + '" cy="' + num() + '"/>' : '')
    + (grp && r() < 0.8 ? '<a:chOff x="' + num() + '" y="' + num() + '"/><a:chExt cx="' + num() + '" cy="' + num() + '"/>' : '') + '</a:xfrm>';
  const sp = (depth: number, kind: string) => {
    const g = spGen(ri(1e6));
    let body = inner(g.xml, /^<a:wrap[^>]*>/, '</a:wrap>');
    // spPr の位置は図形らしいものに入れ替え、形を足す
    body = body.replace(/<a:xfrm[^]*?<\/a:xfrm>/, '').replace(/<a:prstGeom[^]*?<\/a:prstGeom>/, '');
    body = body.replace(/^<a:spPr([^>]*)>/, '<a:spPr$1>' + (r() < 0.85 ? xfrm(false) : '') + (r() < 0.8 ? geomGen(ri(1e6), names).xml : ''));
    let tx = '';
    if (r() < 0.6) { const t = textGen(ri(1e6)).xml; tx = inner(t, /^<a:sp[^>]*><a:spPr\/>/, '</a:sp>').replace(/<a:style>[^]*?<\/a:style>/, ''); }
    if (kind === 'wsp') {
      body = body.replaceAll('<a:spPr', '<wps:spPr').replaceAll('</a:spPr>', '</wps:spPr>').replaceAll('<a:style>', '<wps:style>').replaceAll('</a:style>', '</wps:style>');
      if (r() < 0.6) tx = '<wps:txbx><w:txbxContent><w:p/></w:txbxContent></wps:txbx>' + (r() < 0.7 ? '<wps:bodyPr' + (r() < 0.5 ? ' anchor="ctr" lIns="0"' : '') + '/>' : '');
      return '<wps:wsp>' + body + tx + '</wps:wsp>';
    }
    void depth;
    return '<a:' + kind + '>' + body + tx + '</a:' + kind + '>';
  };
  const pic = () => '<a:pic><a:nvPicPr/>' + inner(blipGen(ri(1e6)), /^<a:blipFill[^>]*>/, '</a:blipFill>').replace(/^/, '<a:blipFill>') + '</a:blipFill>'
    + '<a:spPr>' + (r() < 0.9 ? xfrm(false) : '') + (r() < 0.3 ? '<a:ln w="12700"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln>' : '') + '</a:spPr></a:pic>';
  const frame = () => {
    const uri = pick(['http://schemas.openxmlformats.org/drawingml/2006/chart', 'http://schemas.openxmlformats.org/drawingml/2006/diagram', 'http://schemas.openxmlformats.org/drawingml/2006/picture', 'urn:other', '']);
    const gd = uri.endsWith('chart') ? '<c:chart xmlns:c="' + uri + '" r:id="' + pick(['rId1', 'rId9', '']) + '"/>' : uri.endsWith('diagram') ? '<dgm:relIds xmlns:dgm="' + uri + '" r:dm="rId1"/>' : uri.endsWith('picture') && r() < 0.7 ? pic() : '';
    return '<a:graphicFrame>' + (r() < 0.8 ? '<a:xfrm><a:off x="' + num() + '" y="' + num() + '"/><a:ext cx="' + num() + '" cy="' + num() + '"/></a:xfrm>' : '') + '<a:graphic><a:graphicData uri="' + uri + '">' + gd + '</a:graphicData></a:graphic></a:graphicFrame>';
  };
  const node = (depth: number): string => {
    const k = ri(depth > 2 ? 6 : 8);
    let x: string;
    switch (k) {
      case 0: case 1: x = sp(depth, 'sp'); break;
      case 2: x = sp(depth, 'cxnSp'); break;
      case 3: x = sp(depth, 'wsp'); break;
      case 4: x = pic(); break;
      case 5: x = frame(); break;
      default: {
        const gk = pick(['grpSp', 'grpSp', 'wgp']);
        const gp = '<a:grpSpPr>' + (r() < 0.9 ? xfrm(true) : '') + (r() < 0.4 ? pick(['<a:solidFill><a:srgbClr val="0000FF"/></a:solidFill>', '<a:grpFill/>', '<a:noFill/>', '<a:blipFill><a:blip r:embed="rId1"/></a:blipFill>']) : '') + '</a:grpSpPr>';
        x = '<a:' + gk + '><a:nvGrpSpPr/>' + gp + Array.from({ length: ri(4) }, () => node(depth + 1)).join('') + '</a:' + gk + '>';
      }
    }
    if (r() < 0.12) {
      const alt = r() < 0.5 ? node(depth + 1) : '<a:sp><a:spPr/></a:sp>';
      x = '<mc:AlternateContent><mc:Choice Requires="x">' + (r() < 0.8 ? x : '') + '</mc:Choice>' + (r() < 0.7 ? '<mc:Fallback>' + alt + '</mc:Fallback>' : '') + '</mc:AlternateContent>';
    }
    return x;
  };
  return '<root' + DRAW_NS + '>' + node(0) + '</root>';
}
