// @vitest-environment happy-dom
// 0.3486 プロパティとグラフ (OOXML を OSS と比べた結果_20261212 の E9・E10・I10・I11)
import { describe, expect, it } from 'vitest';
import { readOoxmlProps } from '../../src/office-core/common/cfb';
import { readDmlChart } from '../../src/office-core/dml/chart';
import { chartSvg } from '../../src/office-core/odf/chart';

// happy-dom は getElementsByTagNameNS('*', 名前) を返さないので、localName で探す代わりを入れる (属性は接頭辞なしで書く)
const sample = new DOMParser().parseFromString('<a><b/></a>', 'application/xml');
for (const proto of [Object.getPrototypeOf(sample), Object.getPrototypeOf(sample.documentElement)] as any[]) {
  const orig = proto.getElementsByTagNameNS;
  proto.getElementsByTagNameNS = function (ns: string, name: string) {
    if (ns !== '*') return orig.call(this, ns, name);
    const out: Element[] = [];
    const walk = (n: any) => { for (let c = n.firstElementChild; c; c = c.nextElementSibling) { if (c.localName === name) out.push(c); walk(c); } };
    walk(this.documentElement ? this.documentElement.parentNode : this);
    return out;
  };
}
const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

describe('E9・I11 プロパティ', () => {
  it('_rels/.rels から部品を探し、増えた項目を読む', async () => {
    const files: Record<string, string> = {
      '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="a" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="meta/core1.xml"/>'
        + '<Relationship Id="b" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="/meta/app1.xml"/><Relationship Id="c" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="meta/c.xml"/></Relationships>',
      'meta/core1.xml': '<coreProperties xmlns="x"><title>表題</title><subject>件名</subject><keywords>道路 改良</keywords><description>説明</description><category>分類</category><revision>7</revision><lastPrinted>2026-01-02T03:04:05Z</lastPrinted></coreProperties>',
      'meta/app1.xml': '<Properties xmlns="y"><Application>Microsoft Office Word</Application><Company>会社</Company><Manager>管理者</Manager><TotalTime>125</TotalTime></Properties>',
      'meta/c.xml': '<Properties xmlns="z"><property name="工事番号"><lpwstr>R7-001</lpwstr></property><property name="確認"><bool>true</bool></property></Properties>',
    };
    const p = await readOoxmlProps({ xml: async (n: string) => (n in files ? xml(files[n]) : null) });
    expect([p.title, p.subject, p.keywords, p.description, p.category, p.revision, p.company, p.manager, p.totalTime]).toEqual(['表題', '件名', '道路 改良', '説明', '分類', '7', '会社', '管理者', 125]);
    expect(p.lastPrinted?.toISOString()).toBe('2026-01-02T03:04:05.000Z');
    expect(p.custom).toEqual([['工事番号', 'R7-001'], ['確認', 'はい']]);
  });
  it('_rels が無ければ docProps の決まった名前', async () => {
    const p = await readOoxmlProps({ xml: async (n: string) => (n === 'docProps/core.xml' ? xml('<c xmlns="x"><title>T</title></c>') : null) });
    expect(p.title).toBe('T');
  });
});

const chart = (plot: string, extra = '') => ('<chartSpace xmlns="' + C + '"><chart>' + extra + '<plotArea>' + plot + '</plotArea></chart></chartSpace>');   // 【変更 0.9991】部品の文字のまま
const ser = (name: string, vals: (number | null)[], more = '') => '<ser><idx val="0"/><tx><strRef><strCache><ptCount val="1"/><pt idx="0"><v>' + name + '</v></pt></strCache></strRef></tx>' + more + '<val><numRef><numCache><ptCount val="' + vals.length + '"/>'
  + vals.map((v, i) => v === null ? '' : '<pt idx="' + i + '"><v>' + v + '</v></pt>').join('') + '</numCache></numRef></val></ser>';

describe('E10 真偽の要素', () => {
  it('<legend><delete/></legend> は凡例を消す・varyColors val="false"', () => {
    const c = readDmlChart(chart('<pieChart><varyColors val="false"/>' + ser('S', [1, 2]) + '</pieChart>', '<legend><delete/></legend>'), null)!;
    expect(c.legend).toBeNull();
    expect(new Set(c.series[0].pointColors).size).toBe(1);
  });
  it('自動の題名: autoTitleDeleted が偽で系列が 1 つ', () => {
    expect(readDmlChart(chart('<barChart>' + ser('出来高', [1]) + '</barChart>', '<autoTitleDeleted val="0"/>'), null)!.title).toBe('出来高');
    expect(readDmlChart(chart('<barChart>' + ser('出来高', [1]) + '</barChart>', '<autoTitleDeleted/>'), null)!.title).toBe('');
    expect(readDmlChart(chart('<barChart>' + ser('出来高', [1]) + '</barChart>'), null)!.title).toBe('');
  });
});

describe('I10 グラフ', () => {
  it('データラベル (グループの指定・系列で消す)', () => {
    const c = readDmlChart(chart('<barChart><dLbls><showVal val="1"/></dLbls>' + ser('A', [10, 20]) + ser('B', [1, 2], '<dLbls><delete val="1"/></dLbls>') + '</barChart>'), null)!;
    expect(c.series[0].labels).toEqual({ val: true, pct: false, cat: false, ser: false });
    expect(c.series[1].labels).toBeUndefined();
    const svg = chartSvg(c, 400, 300);
    expect(svg).toContain('>20</text>');
  });
  it('第 2 軸', () => {
    const c = readDmlChart(chart('<barChart><axId val="1"/><axId val="2"/>' + ser('量', [100, 200]) + '</barChart><lineChart><axId val="3"/><axId val="4"/>' + ser('率', [0.5, 0.7]) + '</lineChart>'
      + '<catAx><axId val="1"/></catAx><valAx><axId val="2"/></valAx><catAx><axId val="3"/><delete val="1"/></catAx><valAx><axId val="4"/><axPos val="r"/><title><tx><rich><p><r><t>率</t></r></p></rich></tx></title></valAx>'), null)!;
    expect(c.series.map(s => !!s.axis2)).toEqual([false, true]);
    expect(c.y2Title).toBe('率');
    const svg = chartSvg(c, 500, 300);
    expect(svg).toContain('text-anchor="start" >0.7</text>');   // 右の目盛り
  });
  it('空のセル: gap は線を切る、zero は 0 とする', () => {
    const plot = '<lineChart>' + ser('S', [1, null, 3, 4]) + '</lineChart>';
    const gap = readDmlChart(chart(plot), null)!;
    expect(gap.blanks).toBe('gap');
    expect(chartSvg(gap, 400, 300).match(/<polyline/g)!.length).toBe(1);   // 1 点だけの切れ端は線にしない
    const zero = readDmlChart(chart(plot, '<dispBlanksAs val="zero"/>'), null)!;
    const span = readDmlChart(chart(plot, '<dispBlanksAs val="span"/>'), null)!;
    const pts = (svg: string) => /<polyline points="([^"]+)"/.exec(svg)![1].split(' ').length;
    expect(pts(chartSvg(zero, 400, 300))).toBe(4);
    expect(pts(chartSvg(span, 400, 300))).toBe(3);
  });
});
