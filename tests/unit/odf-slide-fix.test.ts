// @vitest-environment happy-dom
// ODP の段落の書式の縦書きと、番号の形 (①・ア など) を、表示用ライブラリへ渡す前に直す (office-core/odf/lib-slide)
import { describe, expect, test } from 'vitest';
import { odpSlideXml } from '../../src/office-core/odf/lib-slide';

const NS = ['style', 'text'].map(n => ` xmlns:${n}="urn:oasis:names:tc:opendocument:xmlns:${n}:1.0"`).join('');
const doc = (body: string) => `<a${NS}>${body}</a>`;

describe('ODP の縦書きと番号の形', () => {
  test('段落の書式の縦書きを図形の書式へ写す。図形の書式に指定があれば変えない', () => {
    const x = odpSlideXml(doc('<style:style style:name="g" style:family="graphic"><style:paragraph-properties style:writing-mode="tb-rl"/></style:style>'), 'content.xml')!;
    expect(x).toMatch(/graphic-properties[^>]*writing-mode="tb-rl"/);
    expect(odpSlideXml(doc('<style:style style:name="g" style:family="graphic"><style:graphic-properties style:writing-mode="lr-tb"/><style:paragraph-properties style:writing-mode="tb-rl"/></style:style>'), 'content.xml')).toBeNull();
  });
  test('番号の形は番号の前に印を付ける。1・a・i などは変えない', () => {
    const level = (f: string) => doc(`<text:list-style><text:list-level-style-number style:num-format="${f}" style:num-prefix="("/></text:list-style>`);
    expect(odpSlideXml(level('①, ②, ③, ...'), 'styles.xml')).toContain('num-prefix="\uE000c("');
    expect(odpSlideXml(level('ア, イ, ウ, ...'), 'styles.xml')).toContain('num-prefix="\uE000a("');
    expect(odpSlideXml(level('1'), 'styles.xml')).toBeNull();
  });
});
