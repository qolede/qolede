// 【追加 0.8341】速さのレビュー 16 巡目の 4 回目の試験。
//   R1 IFC の流し読み (IfcScanner.feed) を、1 字ずつでなく次の ; ' / まで跳んで読む。文を断片の位置のまま読む。区切り方は前と同じ
import { describe, expect, test } from 'vitest';
import { type IfcScan, scanIfcText } from '../../src/app/formats/ifc/ifc-read';

const dump = (sc: IfcScan) => JSON.stringify([[...sc.ents], [...sc.counts], [...sc.shapes], sc.head, sc.total, sc.over]);
const feedAll = (text: string, cuts: number[]) => { const parts: string[] = []; let p = 0; for (const c of cuts) { parts.push(text.slice(p, c)); p = c; } parts.push(text.slice(p)); return dump(scanIfcText(parts)); };

describe('R1 IfcScanner の区切り', () => {
  const text = [
    "ISO-10303-21;HEADER;FILE_NAME('a;b','2026');FILE_SCHEMA(('IFC4'));ENDSEC;DATA;",
    "#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'名前;です','it''s; ok',$,$,$,$,$);",
    '/* 注釈 ; の中 */ #2= IFCWALL ( \'x\' , $ , ( #3 , #4 ) ) ;',
    '#3=IFCCARTESIANPOINT((0.,1.,2.));/*/ 注釈 */#4=IFCPRODUCTDEFINITIONSHAPE($,$,(#5));',
    "#5=(IFCA()IFCB());#6=IFCPROPERTYSINGLEVALUE('a/b',$,IFCLABEL('/*;*/'),$);#7=IFCX(1;#8=ifcY();",
    'ENDSEC;END-ISO-10303-21;',
  ].join('\n');
  test('1 度に渡しても、1 字ずつ・2 字ずつに割って渡しても同じ', () => {
    const one = feedAll(text, []);
    for (const step of [1, 2, 3, 7]) {
      const cuts: number[] = [];
      for (let p = step; p < text.length; p += step) cuts.push(p);
      expect(feedAll(text, cuts)).toBe(one);
    }
  });
  test('読んだ中身', () => {
    const sc = scanIfcText(text);
    expect(sc.head.schema).toBe('IFC4');
    expect(sc.ents.get(1)!.raw).toBe("'0YvctVUKr0kugbFTf53O9L',$,'名前;です','it''s; ok',$,$,$,$,$");
    expect(sc.ents.get(2)).toEqual({ type: 'IFCWALL', raw: " 'x' , $ , ( #3 , #4 ) " });
    expect(sc.ents.has(3)).toBe(false);          // 形状の行は数えるだけ
    expect(sc.counts.get('IFCCARTESIANPOINT')).toBe(1);
    expect([...sc.shapes]).toEqual([4]);
    expect(sc.counts.get('COMPLEX')).toBe(1);
    expect(sc.ents.get(6)!.raw).toBe("'a/b',$,IFCLABEL('/*;*/'),$");
    expect(sc.ents.get(7)).toEqual({ type: 'IFCX', raw: '' });   // 閉じ括弧の無い文 (前と同じく最後の 1 字の前まで)
    expect(sc.ents.get(8)).toEqual({ type: 'IFCY', raw: '' });
  });
  test('注釈の印が断片の境目で割れる', () => {
    const t = '#1=IFCA(1);/' + '* ; */#2=IFCB(2);*/#3=IFCC(3);';
    const one = feedAll(t, []);
    for (let c = 1; c < t.length; c++) expect(feedAll(t, [c])).toBe(one);
    const sc = scanIfcText(t);
    expect([...sc.ents.keys()]).toEqual([1, 2]);   // */#3=… は注釈の外の * と / なので注釈にならない
  });
});
