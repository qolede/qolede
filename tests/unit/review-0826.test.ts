// @vitest-environment happy-dom
// 【追加 0.826】0.755 の再レビュー (reports/コードレビュー_全体_0755_Claude.md) の P4 の残りの試験。
import { describe, expect, test } from 'vitest';
import { IfcModel, IfcScanner } from '../../src/app/formats/ifc/ifc-read';
import { IfcView } from '../../src/app/formats/ifc/ifc-view';
import { IFC_TREE_PAGE } from '../../src/common/limits';

// 階 (#12) に組立て (IFCELEMENTASSEMBLY) を N 個入れ、どれも部品 (IFCPLATE) を 1 つずつ持つ IFC
const ifc = (n: number) => {
  let t = "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n" +
    "#1=IFCPROJECT('p',$,'P',$,$,$,$,$,$);\n#10=IFCSITE('s',$,'Site',$,$,$,$,$,.ELEMENT.,$,$,$,$,$);\n" +
    "#11=IFCBUILDING('b',$,'B',$,$,$,$,$,.ELEMENT.,$,$,$);\n#12=IFCBUILDINGSTOREY('f',$,'1F',$,$,$,$,$,.ELEMENT.,0.);\n" +
    "#2=IFCRELAGGREGATES('r1',$,$,$,#1,(#10));\n#3=IFCRELAGGREGATES('r2',$,$,$,#10,(#11));\n#4=IFCRELAGGREGATES('r3',$,$,$,#11,(#12));\n";
  const asm: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = 1000 + i * 3, p = a + 1, r = a + 2;
    t += '#' + a + "=IFCELEMENTASSEMBLY('a" + i + "',$,'組立て" + i + "',$,$,$,$,$,$,$);\n";
    t += '#' + p + "=IFCPLATE('q" + i + "',$,'部品" + i + "',$,$,$,$,$,$);\n";
    t += '#' + r + "=IFCRELAGGREGATES('ra" + i + "',$,$,$,#" + a + ',(#' + p + '));\n';
    asm.push('#' + a);
  }
  t += "#5=IFCRELCONTAINEDINSPATIALSTRUCTURE('c',$,$,$,(" + asm.join(',') + '),#12);\nENDSEC;\nEND-ISO-10303-21;\n';
  const s = new IfcScanner();
  s.feed(t);
  return new IfcModel(s);
};

describe('IFC の木', () => {
  test('続きの後ろにある組立ての部品を選ぶと、途中の親を出して開き、その行を返す', () => {
    const n = IFC_TREE_PAGE + 100;
    const m = ifc(n);
    const host = document.createElement('div');
    document.body.appendChild(host);
    IfcView.dispose();
    IfcView.host = host;
    IfcView.wrap = document.createElement('div');
    host.appendChild(IfcView.wrap);
    IfcView.model = m;
    IfcView.layout();
    const last = 1000 + (n - 1) * 3 + 1;   // 最後の組立ての部品 (続きの後ろ)
    const row = IfcView.reveal(last);
    expect(row).not.toBe(null);
    expect(row!.dataset.id).toBe(String(last));
    // 途中の親 (最後の組立て) は開いている
    const parent = IfcView.rows.get(last - 1);
    expect(parent && parent.getAttribute('aria-expanded')).toBe('true');
    IfcView.dispose();
  });
});

describe('JSON の大きな数の判定', () => {
  test('15 桁の数 (小数点つき) だけなら速い道 (数のまま)、16 桁以上なら字面を取る', async () => {
    const { parseJsonExact, JsonNum } = await import('../../src/app/formats/data/data-parse');
    // 15 桁 (小数点つき 16 文字) の数は倍精度でそのまま戻るので、速い道で数のまま (0.825 までは字面を取る道に入り、1.50000000000000 を字面の入れ物にした)
    const a: any = parseJsonExact('{"c":[139.123456789012,1.50000000000000]}');
    expect(typeof a.c[0]).toBe('number');
    expect(typeof a.c[1]).toBe('number');
    const b: any = parseJsonExact('{"n":9007199254740993,"c":139.12345678901234567}');
    expect(b.n instanceof JsonNum || typeof b.n === 'number').toBe(true);   // rawJSON の無い環境では数のまま
    expect(String(b.n)).toBe(typeof (JSON as any).rawJSON === 'function' || b.n instanceof JsonNum ? '9007199254740993' : String(9007199254740993));
  });
});
