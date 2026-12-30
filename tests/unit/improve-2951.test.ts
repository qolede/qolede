// @vitest-environment happy-dom
// 【追加 0.2951】農林水産省の INDEX_MC・INDEX_EC の簡易整合確認、官庁営繕の図面名、表示できない形式の案内、MIME (メール・Web ページ) の読み取り
import { describe, expect, it } from 'vitest';
import { specCheck, specRoots, isManagementXml } from '../../src/common/delivery/spec-check';
import { foreignFormatMessage } from '../../src/common/foreign-formats';
import { decodeHeader, headerText, parseMime, parseParams, partText, walkParts } from '../../src/common/mime';

const xml = (dtd: string, root: string, body: string) => `<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE ${root} SYSTEM "${dtd}">\n<${root} DTD_version="04">${body}</${root}>`;

describe('簡易整合確認 (0.2951)', () => {
  it('農林水産省の INDEX_MC.XML・INDEX_EC.XML も成果品の根・管理ファイルとして見る', () => {
    expect(specRoots(['A/INDEX_MC.XML', 'B/INDEX_EC.XML', 'C/INDEX_C.XML']).sort()).toEqual(['A/', 'B/', 'C/']);
    expect(isManagementXml('A/INDEX_MC.XML')).toBe(true);
    expect(isManagementXml('A/INDEX_ABC.XML')).toBe(false);
    const idx = xml('INDE_C05.DTD', 'constdata', '<基礎情報><メディア番号>1</メディア番号><メディア総枚数>1</メディア総枚数></基礎情報>');
    const r = specCheck({ files: ['R/INDEX_MC.XML', 'R/INDE_C05.DTD', 'R/BAD FOLDER/X.PDF'], xmls: [{ path: 'R/INDEX_MC.XML', text: idx, encoding: 'Shift_JIS' }],
      dtds: new Map([['R/INDE_C05.DTD', '<!ELEMENT constdata ANY>']]), knownFolders: new Set() });
    expect(r.roots.length).toBe(1);
    expect(r.findings.some(f => /BAD FOLDER/.test(f.msg))).toBe(true);
    // 国交省の版の決まり (フォルダ構成・決まったファイル) は当てない
    expect(r.findings.some(f => /の要領で決まった|フォルダ構成でも見ています/.test(f.msg))).toBe(false);
  });
  const eizen = (draw: string) => {
    const idx = xml('IDXC_B04.DTD', 'constdata', '<基礎情報><メディア番号>1</メディア番号><メディア総枚数>1</メディア総枚数><完成図フォルダ名>DRAWINGF</完成図フォルダ名></基礎情報>');
    const dr = xml('DRAW_B04.DTD', 'drawingdata', `<図面情報><図面ファイル名>${draw}</図面ファイル名></図面情報>`);
    return specCheck({
      files: ['R/INDEX_C.XML', 'R/IDXC_B04.DTD', 'R/DRAWINGF/DRAWINGF.XML', 'R/DRAWINGF/DRAW_B04.DTD', 'R/DRAWINGF/' + draw],
      xmls: [{ path: 'R/INDEX_C.XML', text: idx, encoding: 'Shift_JIS' }, { path: 'R/DRAWINGF/DRAWINGF.XML', text: dr, encoding: 'Shift_JIS' }],
      dtds: new Map([['R/IDXC_B04.DTD', '<!ELEMENT constdata ANY>'], ['R/DRAWINGF/DRAW_B04.DTD', '<!ELEMENT drawingdata ANY>']]), knownFolders: new Set(['DRAWINGF']),
    }).findings;
  };
  it('官庁営繕 (IDXC_B04.DTD) の図面名は CAD 製図基準で見ず、8 文字の決まりで見る', () => {
    expect(eizen('DRAW008.P21').some(f => /CAD 製図基準/.test(f.msg))).toBe(false);
    expect(eizen('DRAWING0001.P21').some(f => /8 文字を超えています/.test(f.msg))).toBe(true);
  });
  it('土木 (INDE_C05.DTD) の図面名は今までどおり CAD 製図基準で見る', () => {
    const idx = xml('INDE_C05.DTD', 'constdata', '<基礎情報><メディア番号>1</メディア番号><メディア総枚数>1</メディア総枚数></基礎情報>');
    const f = specCheck({ files: ['R/INDEX_C.XML', 'R/INDE_C05.DTD', 'R/DRAWINGF/DRAW008.P21'], xmls: [{ path: 'R/INDEX_C.XML', text: idx, encoding: 'Shift_JIS' }],
      dtds: new Map([['R/INDE_C05.DTD', '<!ELEMENT constdata ANY>']]), knownFolders: new Set(['DRAWINGF']) }).findings;
    expect(f.some(x => /CAD 製図基準/.test(x.msg))).toBe(true);
  });
});

describe('表示できない形式の案内 (0.2951)', () => {
  it('Outlook・OneNote・XPS などは形式の名前と開けるソフトを出す', () => {
    expect(foreignFormatMessage('打合せ.MSG')).toBeNull();   // 【変更 0.12101】.msg は表示できる
    expect(foreignFormatMessage('a.one')).toMatch(/OneNote/);
    expect(foreignFormatMessage('a.oxps')).toMatch(/XPS/);
    expect(foreignFormatMessage('工程表.mpp')).toBeNull();   // Project・Visio・Access の表示するものは別に扱う
    // 【追加 0.3505】表示しない関わりのファイルは、形式の名前と開き方を出す
    expect(foreignFormatMessage('系統図.VDX')).toMatch(/Visio 2003〜2010 の XML 図面.*\.vsdx/);
    expect(foreignFormatMessage('台帳.laccdb')).toMatch(/ロック ファイル.*\.accdb/);
    expect(foreignFormatMessage('工程.mpd')).toMatch(/Project のデータベース/);
    expect(foreignFormatMessage('図面.vsd')).toBeNull();
    expect(foreignFormatMessage('a.vsdx')).toBeNull();
    expect(foreignFormatMessage('a.pdf')).toBeNull();
    expect(foreignFormatMessage('msg')).toBeNull();
    expect(foreignFormatMessage('a.xdw')).toBeNull();   // DocuWorks は別に扱う
  });
});

const enc = (s: string) => new TextEncoder().encode(s);
describe('MIME の読み取り (0.2951)', () => {
  it('RFC 2047 の見出し (ISO-2022-JP の B、UTF-8 の Q、並んだ語の間の空白)', () => {
    expect(decodeHeader('=?ISO-2022-JP?B?GyRCJDMkcyRLJEEkTxsoQg==?=')).toBe('こんにちは');
    expect(decodeHeader('=?UTF-8?Q?=E6=89=93=E5=90=88?= =?UTF-8?Q?=E3=81=9B_1?=')).toBe('打合せ 1');
    expect(decodeHeader('Re: =?UTF-8?B?5bel5LqL?=')).toBe('Re: 工事');
  });
  it('RFC 2231 の引数 (name*=、name*0*= の続き)', () => {
    expect(parseParams("attachment; filename*=UTF-8''%E5%9B%B3%E9%9D%A2.pdf").params.get('filename')).toBe('図面.pdf');
    expect(parseParams("attachment; filename*0*=UTF-8''%E5%9B%B3; filename*1*=%E9%9D%A2.pdf").params.get('filename')).toBe('図面.pdf');
    expect(parseParams('attachment; filename="=?UTF-8?B?5Zuz6Z2iLnBkZg==?="').params.get('filename')).toBe('図面.pdf');
  });
  it('multipart のメール (文字の本文・HTML・添付)', () => {
    const mail = [
      'From: =?UTF-8?B?5bel5LqL?= <a@example.invalid>', 'Subject: =?UTF-8?B?5omT5ZCI44Gb57C/?=', 'Date: Mon, 1 Dec 2025 10:00:00 +0900',
      'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="X"', '', 'preamble',
      '--X', 'Content-Type: multipart/alternative; boundary=Y', '',
      '--Y', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', '=E6=9C=AC=E6=96=87=', 'です', '',
      '--Y', 'Content-Type: text/html; charset=UTF-8', '', '<p>本文です</p>', '--Y--',
      '--X', 'Content-Type: application/pdf; name="a.pdf"', 'Content-Disposition: attachment; filename="a.pdf"', 'Content-Transfer-Encoding: base64', '', 'JVBERi0xLjQK', '--X--', ''].join('\r\n');
    const root = parseMime(enc(mail));
    expect(headerText(root, 'subject')).toBe('打合せ簿');
    const parts = Array.from(walkParts(root));
    const plain = parts.find(p => p.type === 'text/plain')!;
    expect(partText(plain)).toBe('本文です\r\n');   // 境界の前の空行は本文の終わりの改行
    const pdf = parts.find(p => p.filename === 'a.pdf')!;
    expect(new TextDecoder().decode(pdf.body)).toBe('%PDF-1.4\n');
    expect(pdf.disposition).toBe('attachment');
  });
  it('MHTML の Content-Location と、閉じの境界の無い切れたファイル', () => {
    const mht = ['Content-Type: multipart/related; boundary="B"; type="text/html"', '',
      '--B', 'Content-Type: text/html; charset="shift_jis"', 'Content-Location: http://x.invalid/a/index.html', '', '<img src="img/p.png">',
      '--B', 'Content-Type: image/png', 'Content-Location: http://x.invalid/a/img/p.png', 'Content-Transfer-Encoding: base64', '', 'iVBORw0KGgo='].join('\n');
    const parts = Array.from(walkParts(parseMime(enc(mht))));
    expect(parts.map(p => p.type)).toEqual(['multipart/related', 'text/html', 'image/png']);
    expect(parts[2]!.location).toBe('http://x.invalid/a/img/p.png');
    expect(parts[2]!.body[1]).toBe(0x50);
  });
  it('壊れた入力・深い入れ子でも例外を投げない', () => {
    let s = '';
    for (let i = 0; i < 5000; i++) s += 'Content-Type: message/rfc822\n\n';
    expect(() => parseMime(enc(s))).not.toThrow();
    expect(() => parseMime(enc('Content-Type: multipart/mixed; boundary=\n\n--\n--'))).not.toThrow();
    for (let i = 0; i < 300; i++) {
      const u = new Uint8Array(200);
      for (let k = 0; k < u.length; k++) u[k] = (k * 7919 + i * 31) & 0xff;
      expect(() => parseMime(u)).not.toThrow();
    }
  });
});
