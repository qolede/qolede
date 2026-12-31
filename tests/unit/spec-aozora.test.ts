// @vitest-environment happy-dom
// 青空文庫の注記一覧: 「X」の左に傍点・傍線、注記付き・左にルビ付き、割り注の改行
import { describe, expect, test } from 'vitest';
import { openAozora } from '../../src/app/formats/ebook/aozora-read';

const body = async (line: string) => {
  const b = await openAozora(new Blob(['題\n著者\n\n' + line + '\n']));
  return new TextDecoder().decode(await b.bytes(b.pkg.spine[0].path));
};

describe('青空文庫の注記', () => {
  test('「X」の左に傍点・傍線', async () => {
    expect(await body('責任［＃「責」の左に白ゴマ傍点］')).toContain('<em class="az-em az-osesame az-left">責</em>任');
    expect(await body('責任［＃「任」の左に波線］')).toContain('責<span class="az-line az-wavy az-left">任</span>');
  });
  test('注記付きと左のルビ', async () => {
    expect(await body('［＃注記付き］大空［＃「ママ」の注記付き終わり］だ')).toContain('<ruby>大空<rt>ママ</rt></ruby>だ');
    expect(await body('［＃左にルビ付き］連子窓［＃左に「れんじまど」のルビ付き終わり］だ')).toContain('連子窓<sub class="az-side">れんじまど</sub>だ');
  });
  test('割り注の改行', async () => {
    expect(await body('あ［＃割り注］い［＃改行］う［＃割り注終わり］')).toContain('<span class="az-warichu">い<br>う</span>');
  });
});
