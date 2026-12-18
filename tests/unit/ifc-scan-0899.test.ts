// 【追加 0.899】IFC の流し読み (IfcScanner) で、番号の読み方と種類名の扱いを軽くした。読み取る中身は 0.898 までと同じことを確かめる。
// 期待値は 0.886 の IfcScanner で読ませた結果 (番号の前の 0・番号の後の空白・桁の多い番号・小文字の種類名・種類名の後の空白、
// 文字列と注釈の中の ;、複合の文、番号の無い文)。断片の区切り方を変えても同じになることも見る。
import { describe, expect, test } from 'vitest';
import { scanIfcText } from '../../src/app/formats/ifc/ifc-read';

const TXT = "ISO-10303-21;HEADER;FILE_SCHEMA(('IFC2X3'));ENDSEC;DATA;\n#1=IFCWALL('a;b',$);\n#02=ifcwall ('x');\n#3 =IFCDOOR($);\n" +
  "/* c ; */ #4=IFCSLAB('it''s;');\n#1234567890123456789=IFCBEAM($);\n#5=(IFCA()IFCB());\n#x=IFCWALL($);\n#6= IfcWall\t($);\nENDSEC;END-ISO-10303-21;\n";
const WANT = {
  ents: [[1, { type: 'IFCWALL', raw: "'a;b',$" }], [2, { type: 'IFCWALL', raw: "'x'" }], [3, { type: 'IFCDOOR', raw: '$' }], [4, { type: 'IFCSLAB', raw: "'it''s;'" }],
    [1234567890123456800, { type: 'IFCBEAM', raw: '$' }], [6, { type: 'IFCWALL', raw: '$' }]],
  counts: [['IFCWALL', 3], ['IFCDOOR', 1], ['IFCSLAB', 1], ['IFCBEAM', 1], ['COMPLEX', 1]],
  total: 7,
  schema: 'IFC2X3',
};

describe('IFC の流し読み', () => {
  test.each([1, 3, 7, 1000])('0.886 と同じ中身を読む (区切り %i 文字)', step => {
    const parts: string[] = [];
    for (let i = 0; i < TXT.length; i += step) parts.push(TXT.slice(i, i + step));
    const s = scanIfcText(parts);
    expect([...s.ents]).toEqual(WANT.ents);
    expect([...s.counts]).toEqual(WANT.counts);
    expect(s.total).toBe(WANT.total);
    expect(s.head.schema).toBe(WANT.schema);
  });
});
