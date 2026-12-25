// 【追加 0.16702】署名の中に本文を入れたメール (S/MIME の application/pkcs7-mime) と、署名つきの .msg (smime.p7m に本文が丸ごと入る)。
// DER は openssl cms で作ったもの (証明書は入れていない)。A は長さの決まった形、B は長さを書かない形 (-stream)、E は暗号化
import { describe, expect, test } from 'vitest';
import { headerText, parseMime, partText, walkParts } from '../../src/common/mime';
import { msgToEml } from '../../src/common/msg';
import { PROPS, attach, bin, buildCfb, props, uni } from '../fixtures/msg-make.mjs';

const A = 'MIIDUwYJKoZIhvcNAQcCoIIDRDCCA0ACAQExDTALBglghkgBZQMEAgEwgfAGCSqGSIb3DQEHAaCB4gSB30NvbnRlbnQtVHlwZTogbXVsdGlwYXJ0L21peGVkOyBib3VuZGFyeT0iYjEiDQoNCi0tYjENCkNvbnRlbnQtVHlwZTogdGV4dC9wbGFpbjsgY2hhcnNldD11dGYtOA0KDQpIZWxsbyBzaWduZWQNCi0tYjENCkNvbnRlbnQtVHlwZTogdGV4dC9jc3Y7IG5hbWU9ImEuY3N2Ig0KQ29udGVudC1EaXNwb3NpdGlvbjogYXR0YWNobWVudDsgZmlsZW5hbWU9ImEuY3N2Ig0KDQoxLDIsMw0KLS1iMS0tDQoxggI3MIICMwIBATAnMA8xDTALBgNVBAMMBHRlc3QCFFw9h1CbQ5XCE59/FSjljcTMT6URMAsGCWCGSAFlAwQCAaCB5DAYBgkqhkiG9w0BCQMxCwYJKoZIhvcNAQcBMBwGCSqGSIb3DQEJBTEPFw0yNjEyMjUyMzMzMjlaMC8GCSqGSIb3DQEJBDEiBCA/dA+0ZlRxxlDQ49ew5S64rkKvi0V9f1Xr6nh2VgykQzB5BgkqhkiG9w0BCQ8xbDBqMAsGCWCGSAFlAwQBKjALBglghkgBZQMEARYwCwYJYIZIAWUDBAECMAoGCCqGSIb3DQMHMA4GCCqGSIb3DQMCAgIAgDANBggqhkiG9w0DAgIBQDAHBgUrDgMCBzANBggqhkiG9w0DAgIBKDANBgkqhkiG9w0BAQEFAASCAQAI9jU234RVUbp2+CcCVTiae1mo2ORVbPsoi5aMQ1is/hZIKoHGpey/+HwtbGmD1GP9FliLqnL4sLx5ConjGgO9lI9A8DC9hdqUGNswBZMkDEU/p5z8esXcagGl1IvkAAUdl5cb4m1KQhKRKPT4u7yMZVnsCeO+y2SJ9Jr1bpTRym71AkBRtjgIUvyIb1/aiJYQy0BDrJssqIYJXlCmCcyXBi6sxKiLpw8DlR56kbsvqJrUF55P18PpWa5/Grzpz3VK2iGeYBtA3u1gvayrFXRpPhelf13KuRszC5WD9rFO7nKM5dyA8njgOw6WUEOaGb2pQ0x6HqhhCq3P6CO2iP8r';
const B = 'MIAGCSqGSIb3DQEHAqCAMIACAQExDTALBglghkgBZQMEAgEwgAYJKoZIhvcNAQcBoIAkgASB30NvbnRlbnQtVHlwZTogbXVsdGlwYXJ0L21peGVkOyBib3VuZGFyeT0iYjEiDQoNCi0tYjENCkNvbnRlbnQtVHlwZTogdGV4dC9wbGFpbjsgY2hhcnNldD11dGYtOA0KDQpIZWxsbyBzaWduZWQNCi0tYjENCkNvbnRlbnQtVHlwZTogdGV4dC9jc3Y7IG5hbWU9ImEuY3N2Ig0KQ29udGVudC1EaXNwb3NpdGlvbjogYXR0YWNobWVudDsgZmlsZW5hbWU9ImEuY3N2Ig0KDQoxLDIsMw0KLS1iMS0tDQoAAAAAAAAxggI3MIICMwIBATAnMA8xDTALBgNVBAMMBHRlc3QCFFw9h1CbQ5XCE59/FSjljcTMT6URMAsGCWCGSAFlAwQCAaCB5DAYBgkqhkiG9w0BCQMxCwYJKoZIhvcNAQcBMBwGCSqGSIb3DQEJBTEPFw0yNjEyMjUyMzMzMjlaMC8GCSqGSIb3DQEJBDEiBCA/dA+0ZlRxxlDQ49ew5S64rkKvi0V9f1Xr6nh2VgykQzB5BgkqhkiG9w0BCQ8xbDBqMAsGCWCGSAFlAwQBKjALBglghkgBZQMEARYwCwYJYIZIAWUDBAECMAoGCCqGSIb3DQMHMA4GCCqGSIb3DQMCAgIAgDANBggqhkiG9w0DAgIBQDAHBgUrDgMCBzANBggqhkiG9w0DAgIBKDANBgkqhkiG9w0BAQEFAASCAQAI9jU234RVUbp2+CcCVTiae1mo2ORVbPsoi5aMQ1is/hZIKoHGpey/+HwtbGmD1GP9FliLqnL4sLx5ConjGgO9lI9A8DC9hdqUGNswBZMkDEU/p5z8esXcagGl1IvkAAUdl5cb4m1KQhKRKPT4u7yMZVnsCeO+y2SJ9Jr1bpTRym71AkBRtjgIUvyIb1/aiJYQy0BDrJssqIYJXlCmCcyXBi6sxKiLpw8DlR56kbsvqJrUF55P18PpWa5/Grzpz3VK2iGeYBtA3u1gvayrFXRpPhelf13KuRszC5WD9rFO7nKM5dyA8njgOw6WUEOaGb2pQ0x6HqhhCq3P6CO2iP8rAAAAAAAA';
const E = 'MIICZQYJKoZIhvcNAQcDoIICVjCCAlICAQAxggFDMIIBPwIBADAnMA8xDTALBgNVBAMMBHRlc3QCFFw9h1CbQ5XCE59/FSjljcTMT6URMA0GCSqGSIb3DQEBAQUABIIBAFY6k+XWvTWxq6QEkLRvdD23A+zY9vrVV81OU1lKSX4RYvILfDcNOp9royf1mjo8TqlS1fv0g0jrTFQTILNPDy99z+OI+WW6u7Dzx1vn8rDb+NmQqMhqm1Lld2zgxNxIza+SWPR2TNRDmhCUw1w/m4KyHN9qeQ9dQXCZlIVEFuN2BbaYrFv+VpJ9a0f9k9wgsTh3SobY+3eF5frGivTyhBYtBTDq3p0lia+4cynrZidakm9JSkaVv2be7HOUB20MGOQowEqwTjU0jm+xBjG/U4HzvOCFmS2UujsulfBSaQMw9M19o0Mxcv7ZcrKr5iRMrDCRkVyIoKHstTqCHipieTgwggEEBgkqhkiG9w0BBwEwFAYIKoZIhvcNAwcECNE9j5PJmSXEgIHg+DeXSWGLw6tTTPDAcVE/Tcmxs7AjVjsw/ZLiZIX1mTKmRJUqe+iO4nXnYcGyZMKMSublU3NOY6MpDqYTI75Ouh1453AnTQY6n9N0g0H+2oX1OHggb4+bIY73kugw61L5NopS/AabkPfXFp7HHckdBEJ5BY+TQy29WWgusne1CMaTDSGjHCcCS1XQ/d7GMO7ZOlK6D3RnwXqD6d857qVM6WVTIli8ZHyQbUnZhXEO6ffk19I8fvWFgRdrHp8pUkddj5nfMJIPU7IM7VrHt6NKWfkuwOE3E20Tur8j3dh/kRU=';
const eml = (b64: string, type: string) => new TextEncoder().encode('Subject: signed\r\nMIME-Version: 1.0\r\nContent-Type: ' + type + '; name="smime.p7m"\r\n' +
  'Content-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="smime.p7m"\r\n\r\n' + b64.replace(/.{64}/g, '$&\r\n') + '\r\n');

describe('署名の中に本文を入れたメール (0.16702)', () => {
  test.each([['長さの決まった形', A, 'application/pkcs7-mime; smime-type=signed-data'], ['長さを書かない形・x- の付いた種類', B, 'application/x-pkcs7-mime']])('%s', (_n, d, type) => {
    const m = parseMime(eml(d, type)), all = [...walkParts(m)];
    expect(headerText(m, 'subject')).toBe('signed');
    expect(all.some(p => p.type === 'text/plain' && partText(p).includes('Hello signed'))).toBe(true);
    expect(new TextDecoder().decode(all.find(p => p.filename === 'a.csv')!.body)).toContain('1,2,3');
  });
  test('暗号化したもの・壊れたものは、そのまま添付として残る', () => {
    const der = Uint8Array.from(atob(A), c => c.charCodeAt(0));
    for (const d of [E, btoa(String.fromCharCode(...der.slice(0, 60))), btoa('\x30\x80\x30\x80'), btoa('\x30\x84\xff\xff\xff\xff')]) {
      const all = [...walkParts(parseMime(eml(d, 'application/pkcs7-mime')))];
      expect(all.map(p => p.type)).toEqual(['application/pkcs7-mime']);
      expect(all[0].filename).toBe('smime.p7m');
    }
  });
});

describe('署名つきの .msg (0.16702)', () => {
  const inner = 'Content-Type: multipart/signed; boundary="s1"; protocol="application/pkcs7-signature"\r\n\r\n--s1\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n' +
    '--b1\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n署名した本文\r\n--b1\r\nContent-Type: application/pdf; name="zumen.pdf"\r\nContent-Disposition: attachment; filename="zumen.pdf"\r\n\r\n%PDF-1.4\r\n--b1--\r\n' +
    '--s1\r\nContent-Type: application/pkcs7-signature; name="smime.p7s"\r\n\r\nxx\r\n--s1--\r\n';
  test('smime.p7m の中の本文と添付を出す', () => {
    const m = parseMime(msgToEml(new Uint8Array(buildCfb({
      [PROPS]: props(32), ...uni('0037', '署名つき'), ...uni('001A', 'IPM.Note.SMIME.MultipartSigned'),
      [attach(0)]: { [PROPS]: props(8, [[0x3705, 3, 1]]), ...uni('3707', 'smime.p7m'), ...uni('370E', 'multipart/signed'), ...bin('3701', Buffer.from(inner)) },
    }))));
    const all = [...walkParts(m)];
    expect(headerText(m, 'subject')).toBe('署名つき');
    expect(all.some(p => p.type === 'text/plain' && partText(p).includes('署名した本文'))).toBe(true);
    expect(all.some(p => p.filename === 'zumen.pdf')).toBe(true);
  });
});
