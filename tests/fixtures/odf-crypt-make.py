# 【追加 0.7551】合言葉つきの OpenDocument の見本を LibreOffice で作る (tests/unit/odf-crypt-7551.test.ts が、あれば読む。無ければその試験は飛ばす)。
#   python3 tests/fixtures/odf-crypt-make.py        (LibreOffice と python3 の uno が要る。LibreOffice 24.2.7 で作った)
# できるもの: tests/fixtures/odf-crypt/{aes-cbc,blowfish,gcm-argon2}.{odt,ods}。合言葉はどれも abc123、中身は試験のために書いた文字。
#   aes-cbc     既定の保存 (ODF 1.3 拡張): 部品ごとの AES-256-CBC + PBKDF2 (はじめの鍵 SHA-256)
#   blowfish    ODF 1.1 の形 (設定 DefaultVersion = 2): 部品ごとの Blowfish CFB + PBKDF2 (はじめの鍵 SHA-1)
#   gcm-argon2  試みの機能を入れたとき (ExperimentalMode): 丸ごとの AES-256-GCM + Argon2id (encrypted-package)
import os, subprocess, sys, time
import uno
from com.sun.star.beans import PropertyValue

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'odf-crypt')
os.makedirs(HERE, exist_ok=True)

def P(n, v):
    p = PropertyValue(); p.Name = n; p.Value = v; return p

def make(name, version, experimental, port):
    prof = 'file:///tmp/qd-odf-crypt-' + name
    proc = subprocess.Popen(['soffice', '-env:UserInstallation=' + prof, '--headless', '--invisible', '--norestore', '--accept=socket,host=localhost,port=%d;urp;' % port])
    ctx = None
    for _ in range(60):
        try:
            local = uno.getComponentContext()
            res = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
            ctx = res.resolve('uno:socket,host=localhost,port=%d;urp;StarOffice.ComponentContext' % port); break
        except Exception:
            time.sleep(1)
    desk = None
    try:
        smgr = ctx.ServiceManager
        cp = smgr.createInstanceWithContext('com.sun.star.configuration.ConfigurationProvider', ctx)
        def setcfg(path, key, val):
            u = cp.createInstanceWithArguments('com.sun.star.configuration.ConfigurationUpdateAccess', (P('nodepath', path),))
            u.setPropertyValue(key, val); u.commitChanges()
        setcfg('/org.openoffice.Office.Common/Save/ODF', 'DefaultVersion', version)
        setcfg('/org.openoffice.Office.Common/Misc', 'ExperimentalMode', experimental)
        desk = smgr.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
        from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
        d = desk.loadComponentFromURL('private:factory/swriter', '_blank', 0, (P('Hidden', True),))
        t = d.Text; c = t.createTextCursor()
        t.insertString(c, '合言葉つきの文書です。', False); t.insertControlCharacter(c, PARAGRAPH_BREAK, False)
        t.insertString(c, 'Second paragraph ABC 123', False)
        d.storeToURL('file://' + HERE + '/' + name + '.odt', (P('FilterName', 'writer8'), P('Password', 'abc123')))
        d.close(True)
        d = desk.loadComponentFromURL('private:factory/scalc', '_blank', 0, (P('Hidden', True),))
        sh = d.Sheets.getByIndex(0)
        sh.getCellByPosition(0, 0).setString('数量'); sh.getCellByPosition(1, 0).setValue(1234.5)
        d.storeToURL('file://' + HERE + '/' + name + '.ods', (P('FilterName', 'calc8'), P('Password', 'abc123')))
        d.close(True)
    finally:
        try: desk.terminate()
        except Exception: pass
        proc.wait(timeout=30)

make('aes-cbc', 11, False, 2011)        # 11 = ODF 1.3 拡張 (LibreOffice 24.2 の既定)
make('blowfish', 2, False, 2012)        # 2 = ODF 1.0/1.1
make('gcm-argon2', 11, True, 2013)
print('\n'.join(sorted(os.listdir(HERE))))
