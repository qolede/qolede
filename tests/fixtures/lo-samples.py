# 【追加 0.854】LibreOffice で OpenDocument の見本 (グラフ・数式・マスター文書) を作り、同じ内容を xlsx・docx にも書き出す。
# LibreOffice に同梱の Python で走らせる (uno を使う):
#   "C:\Program Files\LibreOffice\program\python.exe" tests\fixtures\lo-samples.py <出力フォルダ>
# soffice を見えない形で起こし、UNO でつないで作る。作るもの:
#   chart.ods / chart.xlsx : 1 枚のシートに表と 4 つのグラフ (棒・折れ線・円・散布図)。日本語の題名と項目
#   chart.odt / chart.docx : 本文に棒と円のグラフ
#   math.odt / math.docx   : 本文に数式 (解の公式・曲げ応力・総和)
#   formula.odf            : 数式 1 つ (解の公式)
#   master.odm             : マスター文書。本文と、sub1.odt (控えあり) へのリンクの節
import os
import subprocess
import sys
import time

import uno
from com.sun.star.awt import Rectangle, Size
from com.sun.star.beans import PropertyValue
from com.sun.star.table import CellRangeAddress

OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else 'lo-samples')
os.makedirs(OUT, exist_ok=True)
SOFFICE = os.path.join(os.path.dirname(sys.executable), 'soffice.exe')
PIPE = 'qd_lo_samples'


def prop(name, value):
    p = PropertyValue()
    p.Name, p.Value = name, value
    return p


def url(name):
    return uno.systemPathToFileUrl(os.path.join(OUT, name))


def connect():
    proc = subprocess.Popen([SOFFICE, '--headless', '--invisible', '--norestore', '--nologo',
                             '--accept=pipe,name=' + PIPE + ';urp;'])
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    for _ in range(60):
        try:
            ctx = resolver.resolve('uno:pipe,name=' + PIPE + ';urp;StarOffice.ComponentContext')
            return proc, ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
        except Exception:
            time.sleep(1)
    raise RuntimeError('LibreOffice につながりませんでした')


def save(doc, name, filt):
    doc.storeToURL(url(name), (prop('FilterName', filt), prop('Overwrite', True)))
    print('書いた:', name)


def new_doc(desktop, kind):
    return desktop.loadComponentFromURL('private:factory/' + kind, '_blank', 0, (prop('Hidden', True),))


# ---- 表計算とグラフ -----------------------------------------------------------------------------
def make_calc(desktop):
    doc = new_doc(desktop, 'scalc')
    sh = doc.Sheets.getByIndex(0)
    sh.Name = 'グラフ'
    rows = [['工種', '計画', '実績'], ['掘削', 120, 110], ['盛土', 80, 85], ['法面', 45, 40], ['舗装', 60, 30]]
    rows2 = [['月', '予定', '実績'], ['4月', 10, 8], ['5月', 25, 20], ['6月', 45, 41], ['7月', 70, 66], ['8月', 100, 90]]
    rows3 = [['費目', '金額'], ['材料費', 450], ['労務費', 300], ['機械費', 150], ['経費', 100]]
    rows4 = [['日数', '強度'], [3, 12.1], [7, 18.5], [14, 24.0], [21, 27.2], [28, 30.1]]

    def put(r0, c0, data):
        for i, row in enumerate(data):
            for j, v in enumerate(row):
                cell = sh.getCellByPosition(c0 + j, r0 + i)
                if isinstance(v, str):
                    cell.String = v
                else:
                    cell.Value = v
    put(0, 0, rows); put(0, 4, rows2); put(0, 8, rows3); put(0, 11, rows4)

    def rng(c1, r1, c2, r2):
        a = CellRangeAddress()
        a.Sheet, a.StartColumn, a.StartRow, a.EndColumn, a.EndRow = 0, c1, r1, c2, r2
        return a

    charts = sh.Charts
    specs = [('棒', rng(0, 0, 2, 4), 'com.sun.star.chart.BarDiagram', '工種別の数量', 0),
             ('折れ線', rng(4, 0, 6, 5), 'com.sun.star.chart.LineDiagram', '月別の出来高', 1),
             ('円', rng(8, 0, 9, 4), 'com.sun.star.chart.PieDiagram', '費用の内訳', 2),
             ('散布図', rng(11, 0, 12, 5), 'com.sun.star.chart.XYDiagram', '強度と養生日数', 3)]
    for name, r, diagram, title, i in specs:
        rect = Rectangle()
        rect.X, rect.Y, rect.Width, rect.Height = 500 + (i % 2) * 13000, 3500 + (i // 2) * 8500, 12000, 7500
        charts.addNewByName(name, rect, (r,), True, True)
        ch = charts.getByName(name).EmbeddedObject
        ch.setDiagram(ch.createInstance(diagram))
        ch.HasMainTitle = True
        ch.Title.String = title
        if diagram.endswith('XYDiagram'):
            ch.Diagram.SymbolType = -2      # 点の印 (自動。-3 は印なし)
            ch.Diagram.Lines = False
    save(doc, 'chart.ods', 'calc8')
    save(doc, 'chart.xlsx', 'Calc MS Excel 2007 XML')
    doc.close(True)


# ---- 文書にグラフと数式 -------------------------------------------------------------------------
CHART_CLSID = '12dcae26-281f-416f-a234-c3086127382e'
MATH_CLSID = '078B7ABA-54FC-457F-8551-6147e776a997'


def insert_object(doc, clsid, w, h):
    text = doc.Text
    obj = doc.createInstance('com.sun.star.text.TextEmbeddedObject')
    obj.CLSID = clsid
    s = Size()
    s.Width, s.Height = w, h
    obj.Size = s
    text.insertTextContent(text.getEnd(), obj, False)
    return obj.getEmbeddedObject()


def para(doc, s):
    text = doc.Text
    text.insertString(text.getEnd(), s, False)
    text.insertControlCharacter(text.getEnd(), 0, False)   # 段落の区切り


def make_writer_charts(desktop):
    doc = new_doc(desktop, 'swriter')
    para(doc, 'グラフの入った文書 (LibreOffice で作成)')
    for title, diagram, rows, cols, data in [
            ('工種別の数量', 'com.sun.star.chart.BarDiagram', ['掘削', '盛土', '法面', '舗装'], ['計画', '実績'], [[120, 110], [80, 85], [45, 40], [60, 30]]),
            ('費用の内訳', 'com.sun.star.chart.PieDiagram', ['材料費', '労務費', '機械費', '経費'], ['金額'], [[450], [300], [150], [100]])]:
        ch = insert_object(doc, CHART_CLSID, 14000, 8000)
        ch.setDiagram(ch.createInstance(diagram))
        d = ch.Data
        d.setData(tuple(tuple(float(v) for v in row) for row in data))
        d.setRowDescriptions(tuple(rows))
        d.setColumnDescriptions(tuple(cols))
        ch.HasMainTitle = True
        ch.Title.String = title
        para(doc, '')
    save(doc, 'chart.odt', 'writer8')
    save(doc, 'chart.docx', 'MS Word 2007 XML')
    doc.close(True)


FORMULAS = [('解の公式', 'x = {-b +- sqrt{b^2 - 4ac}} over {2a}'), ('曲げ応力', '%sigma = M over Z'), ('総和', 'sum from{i=1} to{n} x_i')]


def make_writer_math(desktop):
    doc = new_doc(desktop, 'swriter')
    para(doc, '数式の入った文書 (LibreOffice で作成)')
    for name, f in FORMULAS:
        doc.Text.insertString(doc.Text.getEnd(), name + ': ', False)
        m = insert_object(doc, MATH_CLSID, 4000, 1200)
        m.Formula = f
        para(doc, '')
    save(doc, 'math.odt', 'writer8')
    save(doc, 'math.docx', 'MS Word 2007 XML')
    doc.close(True)


def make_formula(desktop):
    doc = new_doc(desktop, 'smath')
    doc.Formula = FORMULAS[0][1]
    save(doc, 'formula.odf', 'math8')
    doc.close(True)


# ---- マスター文書 -------------------------------------------------------------------------------
def make_master(desktop):
    sub = new_doc(desktop, 'swriter')
    para(sub, '第 1 章 工事概要')
    para(sub, 'この章はサブ文書 (sub1.odt) の本文です。')
    save(sub, 'sub1.odt', 'writer8')
    sub.close(True)
    doc = new_doc(desktop, 'swriter/GlobalDocument')
    para(doc, '工事報告書 (マスター文書)')
    sec = doc.createInstance('com.sun.star.text.TextSection')
    link = uno.createUnoStruct('com.sun.star.text.SectionFileLink')
    link.FileURL = url('sub1.odt')
    link.FilterName = 'writer8'
    sec.FileLink = link
    doc.Text.insertTextContent(doc.Text.getEnd(), sec, False)
    try:
        doc.updateLinks()
    except Exception:
        pass
    save(doc, 'master.odm', 'writerglobal8')
    doc.close(True)


if __name__ == '__main__':
    proc, desktop = connect()
    try:
        for f in (make_calc, make_writer_charts, make_writer_math, make_formula, make_master):
            try:
                f(desktop)
            except Exception as e:
                print('失敗:', f.__name__, e)
    finally:
        try:
            desktop.terminate()
        except Exception:
            pass
        time.sleep(2)
        proc.kill()
