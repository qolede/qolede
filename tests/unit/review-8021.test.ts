// @vitest-environment happy-dom
// 【追加 0.8021】速さのレビュー 16 巡目の 3 回目の試験。
//   R1 SVG の下見の文書 (SvgParse.skim): 長い値を空にした文字で解析し、レイヤの欄と信憑性確認は足りるときに本当の解析をしない。
import { describe, expect, test, vi } from 'vitest';
import { SvgParse } from '../../src/app/formats/image/svgz';
import { SvgLayers } from '../../src/app/formats/image/svg-layers';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { SVG_SKIM_VALUE_CHARS } from '../../src/common/limits';

const L = 'M0 0 ' + 'L1 2 '.repeat(SVG_SKIM_VALUE_CHARS);   // 長い値
const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';

describe('skimText', () => {
  test('長い値を空に、短い値・名前空間・外を指す href は残す', () => {
    const long = 'x'.repeat(SVG_SKIM_VALUE_CHARS), longNs = 'http://example.com/' + long;
    const s = `<svg ${NS} xmlns:a="${longNs}"><path d="${L}" id="p1"/><image href="data:image/jpeg;base64,${long}"/>` +
      `<image xlink:href='photos/${long}.jpg'/><text>k="${long}"</text></svg>`;
    expect(SvgParse.skimText(s)).toBe(`<svg ${NS} xmlns:a="${longNs}"><path d="" id="p1"/><image href="data:,"/>` +
      `<image xlink:href='photos/${long}.jpg'/><text>k=""</text></svg>`);
  });
  test('短くするものが無ければ null。< > & 引用符・使えない字のある値は触らない', () => {
    const long = 'y'.repeat(SVG_SKIM_VALUE_CHARS);
    expect(SvgParse.skimText(`<svg ${NS}><path d="M0 0"/></svg>`)).toBeNull();
    for (const bad of ['&amp;', '>', '\u0001', '\ud83d\ude00', '\uffff']) {
      expect(SvgParse.skimText(`<svg ${NS}><path d="${long}${bad}${long}"/></svg>`)).toBeNull();
    }
    // 注釈の中の「='」から先は、終わりの --> をまたがない
    expect(SvgParse.skimText(`<svg ${NS}><!-- a='${long} --> ' <g/></svg>`)).toBeNull();
  });
});

describe('SvgParse.skim', () => {
  test('要素の並び・名前空間・id は本当の文書と同じ。覚えて使い回す', () => {
    const s = `<svg ${NS}><g id="dcp_org_img"><image href="data:image/jpeg;base64,${'A'.repeat(SVG_SKIM_VALUE_CHARS * 2)}"/></g><g id="b"><path d="${L}"/></g></svg>`;
    const f = new Blob([s]);
    SvgParse.clear();
    const sk = SvgParse.skim(f, s), full = new DOMParser().parseFromString(s, 'image/svg+xml');
    const sig = (d: Document) => Array.from(d.getElementsByTagName('*'), e => e.namespaceURI + e.localName + ':' + (e.getAttribute('id') || '')).join(',');
    expect(sig(sk)).toBe(sig(full));
    expect(SvgParse.skim(f, s)).toBe(sk);
    expect(SvgLayers.findLayers(sk.documentElement).length).toBe(SvgLayers.findLayers(full.documentElement).length);
    // 本当の文書を解析した後は、下見もそれを返す
    const d = SvgParse.parse(f, s);
    expect(SvgParse.skim(f, s)).toBe(d);
    SvgParse.clear();
  });
});

describe('信憑性確認', () => {
  test('写真レイヤの無い SVG は本当の解析をしない。ある SVG は解析する', async () => {
    SvgParse.clear();
    const spy = vi.spyOn(SvgParse, 'parse');
    const plain = `<svg ${NS}><g><path d="${L}"/></g></svg>`;
    const r1 = await PhotoAuth.checkSvg(plain, new Blob([plain]));
    expect(r1.status).toBe('none');
    expect(spy).not.toHaveBeenCalled();
    const broken = `<svg ${NS}><g><path d="${L}"/></svg>`;
    expect((await PhotoAuth.checkSvg(broken, new Blob([broken]))).status).toBe('error');
    const layered = `<svg ${NS}><g id="dcp_org_img"><image href="data:image/png;base64,${'A'.repeat(SVG_SKIM_VALUE_CHARS * 2)}"/></g></svg>`;
    const r3 = await PhotoAuth.checkSvg(layered, new Blob([layered]));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(r3.status).toBe('none');   // JPEG でない写真
    spy.mockRestore();
    SvgParse.clear();
  });
});
