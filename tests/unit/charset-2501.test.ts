// @vitest-environment happy-dom
// 【追加 0.2501】文字コードの推し量りを 1 つにした (文字コード判別の OSS との突き合わせ 2026-12-12 の P1〜P7・誤り E1〜E8)。
// 見本は、ブラウザーの TextDecoder を逆に引いて作る (Shift_JIS・EUC-JP・JIS の書き出しは TextEncoder に無い)
import { describe, expect, test } from 'vitest';
import { decodeShortText, detectTextEncoding, sjisLooksJapanese, sniffTextEncoding, xmlHeadEncoding } from '../../src/common/text/encoding';
import { TextView } from '../../src/app/formats/text/text-view';
import { FileInfo } from '../../src/app/shell/file-info';
import { detectEncodingAndReadText } from '../../src/app/delivery/file-kinds';
import { DxfReader } from '../../src/cad-engine/dxf';
import { decodeText } from '../../src/mesh/common';
import { ZipReader } from '../../src/common/archive/zip';
import { listArchive, lzhEntries } from '../../src/common/archive/archive';
import { ShpEncoding } from '../../src/app/formats/geo/shapefile-view';
import { decodeDgn8Text } from '../../src/cad-engine/dgn/v8';

// ---- 書き出し (試験の見本を作るだけ) ----
function reverse(enc: string, pairs: Iterable<[number, number]>) {
  const td = new TextDecoder(enc), map = new Map<string, number[]>();
  for (const [a, b] of pairs) {
    const ch = td.decode(Uint8Array.of(a, b));
    if (ch.length === 1 && ch !== '�' && !map.has(ch)) map.set(ch, [a, b]);
  }
  return map;
}
function* range2(la: number, lb: number, ta: number, tb: number): Iterable<[number, number]> {
  for (let a = la; a <= lb; a++) for (let b = ta; b <= tb; b++) yield [a, b];
}
const SJ = reverse('shift_jis', [...range2(0x81, 0x9F, 0x40, 0xFC), ...range2(0xE0, 0xEF, 0x40, 0xFC)]);
for (let b = 0xA1; b <= 0xDF; b++) SJ.set(new TextDecoder('shift_jis').decode(Uint8Array.of(b)), [b]);
const EU = reverse('euc-jp', range2(0xA1, 0xFE, 0xA1, 0xFE));
const enc = (map: Map<string, number[]>) => (s: string) => Uint8Array.from([...s].flatMap(c => c.charCodeAt(0) < 0x80 ? [c.charCodeAt(0)] : (map.get(c) ?? (() => { throw new Error('書けない字 ' + c); })())));
const sjis = enc(SJ), euc = enc(EU);
const jis = (s: string) => {   // 全角だけを ESC $ B で切り替える
  const out: number[] = [];
  let kanji = false;
  for (const c of s) {
    const k = c.charCodeAt(0) >= 0x80;
    if (k !== kanji) { out.push(...(k ? [0x1B, 0x24, 0x42] : [0x1B, 0x28, 0x42])); kanji = k; }
    if (k) out.push(...(EU.get(c) as number[]).map(b => b - 0x80)); else out.push(c.charCodeAt(0));
  }
  if (kanji) out.push(0x1B, 0x28, 0x42);
  return Uint8Array.from(out);
};
const utf16le = (s: string) => { const u = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { u[i * 2] = s.charCodeAt(i) & 255; u[i * 2 + 1] = s.charCodeAt(i) >> 8; } return u; };
const cat = (...a: Uint8Array[]) => { const n = a.reduce((x, y) => x + y.length, 0), o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const J = '工事名　道路改良工事　ひらがな カタカナ 漢字の文章です。\r\n';
const many = (s: string, n: number) => s.repeat(n);

describe('P1 判別を 1 つに: 本文で探す・成果品の比べなど (sniffTextEncoding・detectEncodingAndReadText) も EUC-JP・JIS を読む (E1)', () => {
  test('EUC-JP', async () => {
    const u = euc(many(J, 20));
    expect(sniffTextEncoding(u)).toBe('euc-jp');
    expect(await detectEncodingAndReadText(new Blob([u]))).toBe(many(J, 20));
  });
  test('JIS (ISO-2022-JP)', async () => {
    const u = jis(many(J, 20));
    expect(sniffTextEncoding(u)).toBe('iso-2022-jp');
    expect(await detectEncodingAndReadText(new Blob([u]))).toBe(many(J, 20));
  });
  test('Shift_JIS の名前は今までどおり Shift_JIS、UTF-8 は utf-8', () => {
    expect(sniffTextEncoding(sjis(J))).toBe('Shift_JIS');
    expect(sniffTextEncoding(new TextEncoder().encode(J))).toBe('utf-8');
    expect(sniffTextEncoding(sjis('①②③㈱ ～ ∥ 髙﨑'))).toBe('Shift_JIS');
  });
  test('TextView.detect と同じ答え', () => {
    for (const u of [euc(J), jis(J), sjis(J), new TextEncoder().encode(J)]) expect(TextView.detect(u).toLowerCase()).toBe(sniffTextEncoding(u).toLowerCase());
  });
});

describe('E4 先頭 4 MB が ASCII で、後ろに日本語のある文書', () => {
  test('後ろの Shift_JIS を見て Shift_JIS', () => {
    const u = cat(new TextEncoder().encode(many('1,2,3,4,5,6,7,8\r\n', 300000)), sjis('X,Y,備考\r\n1,2,測点\r\n'));
    expect(u.length).toBeGreaterThan(4 * 1024 * 1024);
    expect(TextView.detect(u)).toBe('shift_jis');
    expect(sniffTextEncoding(u)).toBe('Shift_JIS');
  });
  test('後ろも ASCII だけなら UTF-8', () => {
    expect(detectTextEncoding(new TextEncoder().encode(many('1,2,3\r\n', 800000)))).toMatchObject({ enc: 'utf-8', ascii: true });
  });
});

describe('E2 情報の欄の文字コードは、読むときと同じ見方で', () => {
  test('.NET の書いた「utf-16」宣言の Shift_JIS は Shift_JIS (宣言は使わないと断る)', () => {
    const t = FileInfo.detectCharset(sjis('<?xml version="1.0" encoding="utf-16"?>\r\n<a>工事</a>\r\n'));
    expect(t).toMatch(/^Shift_JIS/);
    expect(t).toContain('utf-16 は中身と合わないので使わない');
  });
  test('EUC-JP・JIS・宣言・BOM', () => {
    expect(FileInfo.detectCharset(euc(J))).toMatch(/^EUC-JP/);
    expect(FileInfo.detectCharset(jis(J))).toMatch(/^JIS \(ISO-2022-JP\)/);
    expect(FileInfo.detectCharset(sjis('<?xml version="1.0" encoding="Shift_JIS"?><a>工事</a>'))).toBe('Shift_JIS (宣言)');
    expect(FileInfo.detectCharset(Uint8Array.of(0xEF, 0xBB, 0xBF, 0x41))).toBe('UTF-8 (BOM付き)');
  });
  test('先頭だけを見て ASCII なら、そう断る', () => {
    expect(FileInfo.detectCharset(new TextEncoder().encode('abc\n'), 10 * 1024 * 1024)).toMatch(/^ASCII \(先頭/);
    expect(FileInfo.detectCharset(new TextEncoder().encode('abc\n'))).toBe('ASCII');
  });
  test('先頭で切った Shift_JIS の字の欠けを「読めない所」と数えない', () => {
    const u = sjis(many(J, 100));
    expect(FileInfo.detectCharset(u.subarray(0, 4095), u.length)).toBe('Shift_JIS(推定)');
  });
});

describe('E3 OBJ・STL の Shift_JIS の名前', () => {
  test('Latin-1 でなく Shift_JIS で読む', () => {
    expect(decodeText(sjis('g 擁壁\r\nv 0 0 0\r\n'))).toBe('g 擁壁\r\nv 0 0 0\r\n');
    expect(decodeText(new TextEncoder().encode('g 擁壁\r\n'))).toBe('g 擁壁\r\n');
  });
});

describe('P2 壊れた字の数で決める (E6)', () => {
  const bad = cat(new TextEncoder().encode(many(J, 50)).subarray(0, -5), Uint8Array.of(0xFF), new TextEncoder().encode(many(J, 50)));
  test('UTF-8 に壊れたバイトが 1 つでも UTF-8 (0.2500 までは全体を Shift_JIS)', () => {
    const g = detectTextEncoding(bad);
    expect(g.enc).toBe('utf-8');
    expect(g.why).toContain('読めない所が 1 か所');
  });
  test('拡張子の分からないファイルも文字として開く', () => {
    expect(TextView.looksText(bad)).toBe(true);
  });
  test('Shift_JIS を UTF-8 と見ない', () => {
    expect(detectTextEncoding(sjis(many(J, 50))).enc).toBe('shift_jis');
  });
  test('EUC-JP に壊れたバイト、Shift_JIS に壊れたバイト', () => {
    expect(detectTextEncoding(cat(euc(many(J, 50)), Uint8Array.of(0xFF), euc(many(J, 50)))).enc).toBe('euc-jp');
    expect(detectTextEncoding(cat(sjis(many(J, 50)), Uint8Array.of(0xA0), sjis(many(J, 50)))).enc).toBe('shift_jis');
  });
  test('EUC-JP と Shift_JIS の両方で読めるときは、半角カナの少ない方', () => {
    // 「ｶﾀｶﾅ」の多い Shift_JIS は EUC-JP としても読めるが、EUC-JP の答えは漢字が少ない
    expect(detectTextEncoding(sjis(many('ﾃｽﾄ ﾃﾞｰﾀ 工事\r\n', 10))).enc).toBe('shift_jis');
    expect(detectTextEncoding(euc(many('かなと漢字の文です。\r\n', 10))).enc).toBe('euc-jp');
  });
});

describe('P3 XML の BOM 無し UTF-16 (XML 1.0 の付録 F)', () => {
  const x = utf16le('<?xml version="1.0"?>\r\n<a>工事</a>\r\n');
  test('xmlHeadEncoding', () => {
    expect(xmlHeadEncoding(x)).toBe('utf-16le');
    const be = new Uint8Array(x.length); for (let i = 0; i < x.length; i += 2) { be[i] = x[i + 1]; be[i + 1] = x[i]; }
    expect(xmlHeadEncoding(be)).toBe('utf-16be');
  });
  test('管理ファイルなどの読み', async () => {
    expect(await detectEncodingAndReadText(new Blob([x]))).toBe('<?xml version="1.0"?>\r\n<a>工事</a>\r\n');
  });
});

describe('P4 日本語だけの BOM 無し UTF-16', () => {
  const u = utf16le(many('工事の名前です。ひらがなとカタカナ、「かぎ」も。', 30));
  test('UTF-16LE と見る', () => {
    expect(detectTextEncoding(u).enc).toBe('utf-16le');
    expect(TextView.looksText(u)).toBe(true);
  });
  test('ASCII・Shift_JIS・EUC-JP を UTF-16 と見ない', () => {
    expect(detectTextEncoding(new TextEncoder().encode(many('abcdefgh0123,', 50))).enc).toBe('utf-8');
    expect(detectTextEncoding(sjis(many(J, 30))).enc).toBe('shift_jis');
    expect(detectTextEncoding(euc(many(J, 30))).enc).toBe('euc-jp');
  });
  test('0 のバイトの多い UTF-16 は今までどおり', () => {
    expect(detectTextEncoding(utf16le(many('abc,123\r\n', 50))).enc).toBe('utf-16le');
  });
});

describe('P5 JIS のエスケープ', () => {
  test('ESC ( I の半角カナだけの JIS', () => {
    const u = Uint8Array.of(0x1B, 0x28, 0x49, 0x43, 0x3D, 0x44, 0x1B, 0x28, 0x42, 0x0D, 0x0A);
    expect(detectTextEncoding(u).enc).toBe('iso-2022-jp');
    expect(new TextDecoder('iso-2022-jp').decode(u)).toBe('ﾃｽﾄ\r\n');
  });
  test('JIS X 0212 の切り替えがあれば、読めない字があると断る', () => {
    const u = cat(jis(J), Uint8Array.of(0x1B, 0x24, 0x28, 0x44, 0x22, 0x2F, 0x1B, 0x28, 0x42));
    const g = detectTextEncoding(u);
    expect(g.enc).toBe('iso-2022-jp');
    expect(g.why).toContain('JIS X 0212');
  });
  test('ESC ( B だけ (ASCII に戻す) では JIS としない', () => {
    expect(detectTextEncoding(Uint8Array.of(0x1B, 0x28, 0x42, 0x41)).enc).toBe('utf-8');
  });
});

describe('P6 DXF の $DWGCODEPAGE が ANSI_1252 で中身が Shift_JIS (E5)', () => {
  const dxf = (cp: string, text: string, coder = sjis) => coder('0\r\nSECTION\r\n2\r\nHEADER\r\n9\r\n$ACADVER\r\n1\r\nAC1009\r\n9\r\n$DWGCODEPAGE\r\n3\r\n' + cp + '\r\n0\r\nENDSEC\r\n0\r\nSECTION\r\n2\r\nENTITIES\r\n0\r\nTEXT\r\n8\r\n0\r\n10\r\n0\r\n20\r\n0\r\n40\r\n1\r\n1\r\n' + text + '\r\n0\r\nENDSEC\r\n0\r\nEOF\r\n');
  const txt = async (u: Uint8Array) => ((await DxfReader.parse(u.slice().buffer)) as any)._entities[0].txt;
  test('Shift_JIS で読む', async () => {
    expect(await txt(dxf('ANSI_1252', '道路平面図'))).toBe('道路平面図');
  });
  test('欧文の Windows-1252 (Ø・°・±) はそのまま', async () => {
    const w = (s: string) => Uint8Array.from([...s].map(c => ({ 'Ø': 0xD8, '°': 0xB0, '±': 0xB1, 'é': 0xE9 } as Record<string, number>)[c] ?? c.charCodeAt(0)));
    expect(await txt(dxf('ANSI_1252', 'Ø20 ±0.5 90° Café', w))).toBe('Ø20 ±0.5 90° Café');
  });
  test('sjisLooksJapanese', () => {
    expect(sjisLooksJapanese(sjis('道路平面図'))).toBe(true);
    expect(sjisLooksJapanese(sjis('ﾃｽﾄ'))).toBe(false);
    expect(sjisLooksJapanese(Uint8Array.of(0x47, 0x72, 0xF6, 0xDF, 0x65))).toBe(false);   // Größe (ö ß は Shift_JIS の外字)
  });
});

describe('P7 短い文字列と書庫の中の名前', () => {
  test('decodeShortText: 「ﾃｽ」(C3 BD) は Shift_JIS、「café」は UTF-8', () => {
    expect(decodeShortText(sjis('ﾃｽ'))).toBe('ﾃｽ');
    expect(decodeShortText(sjis('ﾃｽ.txt'))).toBe('ﾃｽ.txt');
    expect(decodeShortText(new TextEncoder().encode('café.txt'))).toBe('café.txt');
    expect(decodeShortText(new TextEncoder().encode('写真.jpg'))).toBe('写真.jpg');
    expect(decodeShortText(sjis('写真.jpg'))).toBe('写真.jpg');
    // 【変更 0.10041】0x80 は WHATWG (Chrome・Edge の TextDecoder と encoding_rs) では Shift_JIS の U+0080。読めないのは Node (ICU) だけだった
    expect(decodeShortText(Uint8Array.of(0x41, 0x80))).toBe('A\u0080');
    expect(decodeShortText(Uint8Array.of(0x41, 0xFF))).toBeNull();
  });
  test('DGN の字', () => {
    expect(decodeDgn8Text(sjis('ﾃｽ'))).toBe('ﾃｽ');
  });
  const zip = (names: Uint8Array[]) => {
    const parts: Uint8Array[] = [], cd: Uint8Array[] = [];
    let off = 0;
    for (const n of names) {
      const lh = new Uint8Array(30 + n.length), dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 10, true); dv.setUint16(26, n.length, true); lh.set(n, 30);
      const c = new Uint8Array(46 + n.length), cv = new DataView(c.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 10, true); cv.setUint16(28, n.length, true); cv.setUint32(42, off, true); c.set(n, 46);
      parts.push(lh); cd.push(c); off += lh.length;
    }
    const cdAll = cat(...cd), e = new Uint8Array(22), ev = new DataView(e.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, names.length, true); ev.setUint16(10, names.length, true); ev.setUint32(12, cdAll.length, true); ev.setUint32(16, off, true);
    return cat(...parts, cdAll, e).buffer;
  };
  test('ZIP: 半角カナだけの Shift_JIS の名前を UTF-8 と読まない', () => {
    expect(ZipReader.listEntries(zip([sjis('ﾃｽ')])).map(e => e.name)).toEqual(['ﾃｽ']);
    expect(ZipReader.listEntries(zip([new TextEncoder().encode('写真.jpg'), new TextEncoder().encode('ý')])).map(e => e.name)).toEqual(['写真.jpg', 'ý']);
    expect(ZipReader.listEntries(zip([sjis('写真.jpg'), sjis('ﾃｽ')])).map(e => e.name)).toEqual(['写真.jpg', 'ﾃｽ']);
  });
  const tar = (names: Uint8Array[]) => {
    const blocks: Uint8Array[] = [];
    for (const n of names) {
      const h = new Uint8Array(512);
      h.set(n, 0);
      const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) h[at + i] = s.charCodeAt(i); };
      put(100, '0000644\0'); put(108, '0000000\0'); put(116, '0000000\0'); put(124, '00000000000\0'); put(136, '00000000000\0');
      h[156] = 0x30; put(257, 'ustar\0'); put(263, '00');
      for (let i = 148; i < 156; i++) h[i] = 32;
      const sum = h.reduce((a, b) => a + b, 0);
      put(148, sum.toString(8).padStart(6, '0') + '\0 ');
      blocks.push(h);
    }
    return cat(...blocks, new Uint8Array(1024));
  };
  test('tar: 名前の文字コードを書庫ごとに決める', async () => {
    const names = async (u: Uint8Array) => (await listArchive(new Blob([u]), 'tar')).map(e => e.name);
    expect(await names(tar([sjis('写真/ﾃｽ'), sjis('写真/工事.txt')]))).toEqual(['写真/ﾃｽ', '写真/工事.txt']);
    expect(await names(tar([new TextEncoder().encode('写真/ﾃｽ'), new TextEncoder().encode('a.txt')]))).toEqual(['写真/ﾃｽ', 'a.txt']);
    expect(await names(tar([sjis('ﾃｽ')]))).toEqual(['ﾃｽ']);
  });
  test('LZH (レベル 0): 書庫ごとに決める', () => {
    const lzh = (names: Uint8Array[]) => {
      const hs = names.map(n => {
        const h = new Uint8Array(24 + n.length), dv = new DataView(h.buffer);
        h[0] = 22 + n.length; [...'-lh0-'].forEach((c, i) => { h[2 + i] = c.charCodeAt(0); });
        dv.setUint32(7, 0, true); dv.setUint32(11, 0, true); dv.setUint32(15, 0x21000000, true); h[19] = 0x20; h[20] = 0; h[21] = n.length; h.set(n, 22);
        let s = 0; for (let i = 2; i < h.length; i++) s = (s + h[i]) & 255; h[1] = s;
        return h;
      });
      return cat(...hs, new Uint8Array(1));
    };
    expect(lzhEntries(lzh([sjis('ﾃｽ'), sjis('工事.txt')])).map(e => e.name)).toEqual(['ﾃｽ', '工事.txt']);
    expect(lzhEntries(lzh([new TextEncoder().encode('工事.txt')])).map(e => e.name)).toEqual(['工事.txt']);
  });
});

describe('.dbf の中身からの推し量り (E1)', () => {
  test('EUC-JP は EUC-JP (言語ドライバ ID が無い・1252 のとき)', () => {
    expect(ShpEncoding.resolve(null, 0, euc(J)).enc).toBe('euc-jp');
    expect(ShpEncoding.resolve(null, 0x03, euc(J)).enc).toBe('euc-jp');
    expect(ShpEncoding.resolve(null, 0, sjis(J)).enc).toBe('shift_jis');
  });
  test('中国語の ID は今までどおり ID に従う', () => {
    expect(ShpEncoding.resolve(null, 0x4D, euc(J)).enc).toBe('gbk');
  });
});
