// @vitest-environment happy-dom
// ODF の書体の種類の指定 (style:font-family-generic) を表示用ライブラリへ渡す (lib-fonts と lib-patches の FONT_NAME_CLASS)
import { describe, expect, test } from 'vitest';
import { odfFontClassesInto, type OdfFontClass } from '../../src/office-core/odf/lib-fonts';
import { FONT_NAME_CLASS } from '../../src/common/lib-patches.mjs';

const xml = (body: string) => `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0">${body}</office:document-content>`;
const face = (name: string, generic: string, pitch = 'variable') => `<style:font-face style:name="${name}" svg:font-family="'${name}'" style:font-family-generic="${generic}" style:font-pitch="${pitch}"/>`;

describe('ODF の書体の種類', () => {
  test('roman は明朝系、swiss はゴシック系、modern は幅が可変でなければ等幅。文字の書式に直に書いた指定も読む', () => {
    const out = new Map<string, OdfFontClass>();
    odfFontClassesInto(xml(face('R Face', 'roman') + face('S Mincho', 'swiss') + face('M', 'modern', 'fixed') + face('V', 'modern') + face('D', 'decorative')
      + `<style:text-properties style:font-family-asian="&quot;Asian One&quot;, x" style:font-family-generic-asian="roman"/>`), out);
    expect([...out]).toEqual([['r face', 'serif'], ['s mincho', 'sans'], ['m', 'mono'], ['asian one', 'serif']]);
  });
  test('種類を決める所は、指定を名前より先に使う', () => {
    const f = new Function(FONT_NAME_CLASS.helpers + 'return qdNameClass')() as (n: string) => string | null;
    (globalThis as any).QdOdfFontClass = new Map([['s mincho', 'sans'], ['r face', 'serif']]);
    try {
      expect([f('S Mincho'), f('"R Face"'), f('Other Mincho'), f('Plain')]).toEqual(['sans', 'serif', 'serif', null]);
    } finally { delete (globalThis as any).QdOdfFontClass; }
  });
});
