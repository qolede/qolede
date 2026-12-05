// 【追加 0.1111】フォーム (AcroForm) の欄を描く試験の見本。1 ページ (300×200 pt) に黒い枠と、テキストの欄が 2 つ。
//   上の欄 name: 値 HELLO FORM 123 (青、18 pt、赤い縁)、外観 (/AP) なし。Rect 20,120〜280,160
//   下の欄 num : 値 4567 (黒、24 pt)。ap: true なら外観あり (灰色の四角に青で APTEXT)。Rect 20,40〜280,90
//   need: true なら /NeedAppearances true (見る側が外観を作り直す。Acrobat は値の 4567 で描き直す)
export function formPdf({ need = false, ap = false } = {}) {
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 6 0 R >> >>' + (need ? ' /NeedAppearances true' : '') + ' >> >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Annots [4 0 R 5 0 R] /Contents 7 0 R >>';
  objs[4] = '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (HELLO FORM 123) /DA (/Helv 18 Tf 0 0 1 rg) /Rect [20 120 280 160] /F 4 /P 3 0 R /MK << /BC [1 0 0] >> >>';
  objs[5] = '<< /Type /Annot /Subtype /Widget /FT /Tx /T (num) /V (4567) /DA (/Helv 24 Tf 0 g) /Rect [20 40 280 90] /F 4 /P 3 0 R' + (ap ? ' /AP << /N 8 0 R >>' : '') + ' >>';
  objs[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const content = '0 0 0 RG 1 w 10 10 280 180 re S';
  objs[7] = '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream';
  if (ap) { const a = '0.5 g 0 0 130 50 re f BT /Helv 20 Tf 0 0 1 rg 5 15 Td (APTEXT) Tj ET'; objs[8] = '<< /Type /XObject /Subtype /Form /BBox [0 0 260 50] /Resources << /Font << /Helv 6 0 R >> >> /Length ' + a.length + ' >>\nstream\n' + a + '\nendstream'; }
  let out = '%PDF-1.7\n';
  const offs = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += i + ' 0 obj\n' + objs[i] + '\nendobj\n'; }
  const x = out.length;
  out += 'xref\n0 ' + objs.length + '\n0000000000 65535 f \n';
  for (let i = 1; i < objs.length; i++) out += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  out += 'trailer\n<< /Size ' + objs.length + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF\n';
  return new TextEncoder().encode(out);
}
