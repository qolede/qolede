// 【追加 0.543】IFC と土質試験 XML の小さな見本 (手で組み立てたもの。実物ではない)。単体試験と煙試験が使う。
export const IFC_TEXT = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('sample.ifc','2026-10-31T12:00:00',('\\X2\\3007\\X0\\'),('QOLEDE'),'IfcOpenShell','Handmade','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
/* 注釈の中の ; は文の区切りにしない */
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'\\X2\\6A4B6881\\X0\\ Project',$,$,$,$,(#2),#3);
#2=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.0E-5,#30,$);
#3=IFCUNITASSIGNMENT((#4,#5,#6));
#4=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#5=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#6=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);
#10=IFCSITE('1YvctVUKr0kugbFTf53O9L',$,'Site A',$,$,$,$,$,.ELEMENT.,(37,57,26,500000),(139,20,56),12.5,'LT-1;2',$);
#11=IFCBUILDING('2YvctVUKr0kugbFTf53O9L',$,'Building',$,$,$,$,'Long name',.ELEMENT.,$,$,$);
#12=IFCBUILDINGSTOREY('3YvctVUKr0kugbFTf53O9L',$,'1F',$,$,$,$,$,.ELEMENT.,3500.);
#20=IFCWALL('4YvctVUKr0kugbFTf53O9L',$,'Wall ''A''','desc',$,#31,#32,'TAG-1',.SOLIDWALL.);
#21=IFCCOLUMN('5YvctVUKr0kugbFTf53O9L',$,'\\X2\\67F1\\X0\\1',$,$,#31,#32,$,.COLUMN.);
#22=IFCOPENINGELEMENT('6YvctVUKr0kugbFTf53O9L',$,'Opening',$,$,#31,#32,$,.OPENING.);
#23=IFCBUILDINGELEMENTPROXY('7YvctVUKr0kugbFTf53O9L',$,'Loose one',$,$,#31,#32,$,$);
#30=IFCAXIS2PLACEMENT3D(#33,$,$);
#31=IFCLOCALPLACEMENT($,#30);
#32=IFCPRODUCTDEFINITIONSHAPE($,$,());
#33=IFCCARTESIANPOINT((0.,0.,0.));
#40=IFCRELAGGREGATES('8YvctVUKr0kugbFTf53O9L',$,$,$,#1,(#10));
#41=IFCRELAGGREGATES('9YvctVUKr0kugbFTf53O9L',$,$,$,#10,(#11));
#42=IFCRELAGGREGATES('AYvctVUKr0kugbFTf53O9L',$,$,$,#11,(#12));
#43=IFCRELCONTAINEDINSPATIALSTRUCTURE('BYvctVUKr0kugbFTf53O9L',$,$,$,(#20,#21),#12);
#44=IFCRELVOIDSELEMENT('CYvctVUKr0kugbFTf53O9L',$,$,$,#20,#22);
#50=IFCPROPERTYSET('DYvctVUKr0kugbFTf53O9L',$,'Pset_WallCommon',$,(#51,#52,#53,#54,#55));
#51=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#52=IFCPROPERTYSINGLEVALUE('Width',$,IFCLENGTHMEASURE(200.),$);
#53=IFCPROPERTYSINGLEVALUE('Note','memo',IFCLABEL('a;b'),$);
#54=IFCPROPERTYENUMERATEDVALUE('Status',$,(IFCLABEL('New'),IFCLABEL('Existing')),$);
#55=IFCPROPERTYBOUNDEDVALUE('Range',$,IFCLENGTHMEASURE(10.),IFCLENGTHMEASURE(1.),$,$);
#56=IFCRELDEFINESBYPROPERTIES('EYvctVUKr0kugbFTf53O9L',$,$,$,(#20),#50);
#60=IFCELEMENTQUANTITY('FYvctVUKr0kugbFTf53O9L',$,'BaseQuantities',$,$,(#61,#62));
#61=IFCQUANTITYLENGTH('Height',$,$,3000.,$);
#62=IFCQUANTITYVOLUME('Volume',$,$,1.8,$);
#63=IFCRELDEFINESBYPROPERTIES('GYvctVUKr0kugbFTf53O9L',$,$,$,(#20),#60);
#70=IFCWALLTYPE('HYvctVUKr0kugbFTf53O9L',$,'Type W1',$,$,(#71),$,$,$,.SOLIDWALL.);
#71=IFCPROPERTYSET('IYvctVUKr0kugbFTf53O9L',$,'Pset_TypeOnly',$,(#72));
#72=IFCPROPERTYSINGLEVALUE('FromType',$,IFCTEXT('yes'),$);
#73=IFCRELDEFINESBYTYPE('JYvctVUKr0kugbFTf53O9L',$,$,$,(#20),#70);
#80=IFCMATERIAL('Concrete',$,$);
#81=IFCMATERIALLAYER(#80,200.,$,$,$,$,$);
#82=IFCMATERIALLAYERSET((#81),'LS',$);
#83=IFCMATERIALLAYERSETUSAGE(#82,.AXIS2.,.POSITIVE.,0.,$);
#84=IFCRELASSOCIATESMATERIAL('KYvctVUKr0kugbFTf53O9L',$,$,$,(#20),#83);
#90=IFCCLASSIFICATIONREFERENCE($,'A-1','Walls',$,$,$);
#91=IFCRELASSOCIATESCLASSIFICATION('LYvctVUKr0kugbFTf53O9L',$,$,$,(#20),#90);
ENDSEC;
END-ISO-10303-21;
`;

export const SOIL_LIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE SOILTESTLIST SYSTEM "ST0500.DTD">
<SOILTESTLIST DTD_version="5.00">
  <基礎情報><公開フラグ><公開フラグ_コード>1</公開フラグ_コード></公開フラグ></基礎情報>
  <標題情報>
    <調査名>○○地区土質調査</調査名><整理年月日>2026-05-28</整理年月日><土質試験責任者>地質一郎</土質試験責任者><整理担当者>日本太郎</整理担当者>
    <調査業者名>株式会社○○</調査業者名><発注機関名称>○○事務所</発注機関名称>
    <位置情報><地点名>B-1</地点名><フォルダ名>BRG0001</フォルダ名><経度><経度_度>135</経度_度><経度_分>35</経度_分><経度_秒>58.2</経度_秒></経度>
    <緯度><緯度_度>34</緯度_度><緯度_分>59</緯度_分><緯度_秒>53.2</緯度_秒></緯度><標高>0.23</標高>
    <ローカル座標><座標定義>X</座標定義><座標>3000.000</座標></ローカル座標></位置情報>
  </標題情報>
  <試験情報>
    <試料情報><試料番号>L001</試料番号><試料連番>1</試料連番><上端深度>3.00</上端深度><下端深度>3.70</下端深度></試料情報>
    <一般><湿潤密度>1.953</湿潤密度><自然含水比>18.2</自然含水比><間隙比></間隙比></一般>
    <せん断><せん断試験条件コード>B0524</せん断試験条件コード><せん断強さ_全応力>36.9</せん断強さ_全応力></せん断>
    <せん断><せん断試験条件コード>B0521</せん断試験条件コード><せん断強さ_全応力>51.3</せん断強さ_全応力></せん断>
    <透水><透水試験方法コード>A1218</透水試験方法コード><透水係数>1.50E-05</透水係数></透水>
    <その他><項目名>鋭敏比 St</項目名><試験値>8.5</試験値></その他>
  </試験情報>
  <試験情報>
    <試料情報><試料番号>L002</試料番号><試料連番>2</試料連番><上端深度>9.00</上端深度><下端深度>9.80</下端深度></試料情報>
    <分類><地盤材料の分類名>細粒分質礫質砂</地盤材料の分類名></分類>
    <一般><湿潤密度>1.771</湿潤密度></一般>
  </試験情報>
  <コメント>見本です</コメント>
</SOILTESTLIST>
`;

export const SHEET_A1216 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE 土の一軸圧縮試験データシート情報 SYSTEM "A1216_04.DTD">
<土の一軸圧縮試験データシート情報 DTD_version="04">
  <標題情報><試験コード>A1216</試験コード><試験名称>土の一軸圧縮試験</試験名称><調査件名>○○調査</調査件名><試験者>試験太郎</試験者>
    <位置情報><地点名>B-1</地点名><試料番号>L001</試料番号><上端深度>3.00</上端深度></位置情報></標題情報>
  <試験情報>
    <試料情報><土質名称>粘土</土質名称><液性限界>50.0</液性限界></試料情報>
    <供試体><供試体No>1</供試体No>
      <初期状態><直径>35.0</直径><直径>35.1</直径><平均直径>35.05</平均直径></初期状態>
      <軸圧縮過程><圧縮量>0.10</圧縮量><軸力>1.2</軸力></軸圧縮過程>
      <軸圧縮過程><圧縮量>0.20</圧縮量><軸力>2.4</軸力></軸圧縮過程>
      <試験結果><一軸圧縮強さ>120</一軸圧縮強さ></試験結果>
    </供試体>
    <供試体><供試体No>2</供試体No>
      <軸圧縮過程><圧縮量>0.10</圧縮量><軸力>1.1</軸力></軸圧縮過程>
      <試験結果><一軸圧縮強さ>110</一軸圧縮強さ></試験結果>
    </供試体>
    <グラフ><グラフ基本情報><グラフ番号>1</グラフ番号></グラフ基本情報></グラフ>
  </試験情報>
</土の一軸圧縮試験データシート情報>
`;
