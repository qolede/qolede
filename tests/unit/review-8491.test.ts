// @vitest-environment happy-dom
// 【追加 0.8491】メールの見出しの無い部分・転送したメールの中の部分 (誤り・安定のレビュー 16 巡目の 9 回目)
import { describe, expect, it } from 'vitest';
import { ownParts, parseMime, partText, walkParts } from '../../src/common/mime';
import { MailView } from '../../src/app/formats/text/mail-view';
import { buildSvg, readBoring } from '../../src/app/formats/geotech/boring-draw';

const enc = (s: string) => new TextEncoder().encode(s);

describe('見出しの無い部分 (0.8491)', () => {
  for (const nl of ['\r\n', '\n']) it('境界のすぐ後ろが空行なら本文を全部読む (' + JSON.stringify(nl) + ')', () => {
    const src = ['Content-Type: multipart/mixed; boundary="b"', '', '--b', '', '1 段落目', '', '2 段落目', '--b', 'Content-Type: text/plain', '', '次', '--b--', ''].join(nl);
    const root = parseMime(enc(src));
    expect(root.children.length).toBe(2);
    expect(root.children[0]!.type).toBe('text/plain');
    expect(partText(root.children[0]!)).toBe(['1 段落目', '', '2 段落目'].join(nl));
    expect(partText(root.children[1]!)).toBe('次');
  });
  it('見出しのある部分は前と同じ', () => {
    const root = parseMime(enc('Subject: a\r\nContent-Type: text/plain\r\n\r\nhello\r\n'));
    expect(root.headers.get('subject')).toEqual(['a']);
    expect(partText(root)).toBe('hello\r\n');
  });
});

describe('転送したメールの中の部分 (0.8491)', () => {
  const src = [
    'Subject: outer', 'Content-Type: multipart/mixed; boundary="o"', '',
    '--o', 'Content-Type: text/html; charset=utf-8', '', '<p>外の本文</p>',
    '--o', 'Content-Type: message/rfc822', '',
    'Subject: inner', 'Content-Type: multipart/mixed; boundary="i"', '',
    '--i', 'Content-Type: text/plain; charset=utf-8', '', '中の本文',
    '--i', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="in.pdf"', '', '%PDF',
    '--i--', '', '--o--', '',
  ].join('\r\n');
  it('ownParts は包んだメールの中に入らない', () => {
    const root = parseMime(enc(src));
    expect(Array.from(walkParts(root)).length).toBe(6);
    expect(Array.from(ownParts(root)).map(p => p.type)).toEqual(['multipart/mixed', 'text/html', 'message/rfc822']);
  });
  it('外の HTML を本文に、包んだメールだけを添付に出す', () => {
    const notes: string[] = [];
    const el = MailView.render(enc(src), false, notes);
    expect(el.querySelector('.mail-html')?.textContent).toContain('外の本文');
    expect(el.querySelector('pre.mail-text')).toBeNull();
    const items = Array.from(el.querySelectorAll('.mail-att li')).map(li => li.textContent || '');
    expect(items.length).toBe(1);
    expect(items[0]).toContain('inner.eml');
    MailView.dispose();
  });
});

describe('柱状図の範囲の外の水位・観察記事 (0.8491)', () => {
  const L = '工学的地質区分名現場土質名';
  const bed = (core: string) => new DOMParser().parseFromString('<?xml version="1.0"?><ボーリング情報 DTD_version="5.00"><標題情報><ボーリング基本情報><総削孔長>10</総削孔長></ボーリング基本情報></標題情報><コア情報>' +
    '<' + L + '><' + L + '_下端深度>10</' + L + '_下端深度><' + L + '_' + L + '>砂</' + L + '_' + L + '></' + L + '>' + core + '</コア情報></ボーリング情報>', 'application/xml');
  const water = (d: string) => '<孔内水位><孔内水位_孔内水位>' + d + '</孔内水位_孔内水位></孔内水位>';
  const note = (t: string, b: string) => '<観察記事><観察記事_上端深度>' + t + '</観察記事_上端深度><観察記事_下端深度>' + b + '</観察記事_下端深度><観察記事_記事>記事</観察記事_記事></観察記事>';
  it('-99999 の水位は読めない値とし、図の高さを伸ばさない', () => {
    const m = readBoring(bed(water('-99999') + water('-0.5')))!;
    expect(m.water.map(w => w.depth)).toEqual([null, -0.5]);
    expect(+buildSvg(m, 24).getAttribute('height')!).toBeLessThan(1000);
  });
  it('99999 m の観察記事は描かない (範囲の中は前と同じ)', () => {
    const m = readBoring(bed(note('99999', '99999.5') + note('2', '3')))!;
    expect(m.notes.map(n => n.top)).toEqual([2]);
    expect(+buildSvg(m, 24).getAttribute('height')!).toBeLessThan(1000);
  });
});
