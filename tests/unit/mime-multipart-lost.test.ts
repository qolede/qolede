import { describe, expect, test } from 'vitest';
import { parseMime, partText, walkParts } from '../../src/common/mime';

const eml = (type: string, body: string) => new TextEncoder().encode('Subject: t\r\nContent-Type: ' + type + '\r\n\r\n' + body);

describe('区切りの行が無い multipart', () => {
  test.each([
    ['区切りが本文に無い', 'multipart/mixed; boundary="xyz"'],
    ['区切りの指定が無い', 'multipart/mixed'],
  ])('%s とき、本文を文字として読む', (_n, type) => {
    const all = [...walkParts(parseMime(eml(type, '本文です\r\n2 行目\r\n')))];
    expect(all.length).toBe(1);
    expect(all[0]!.type).toBe('text/plain');
    expect(partText(all[0]!)).toContain('本文です');
  });
  test('区切りがあるメールは今までどおり', () => {
    const m = parseMime(eml('multipart/mixed; boundary=b', 'pre\r\n--b\r\nContent-Type: text/plain\r\n\r\nA\r\n--b--\r\n'));
    expect(m.type).toBe('multipart/mixed');
    expect(m.children.length).toBe(1);
  });
});
