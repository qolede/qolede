# 写真地図・シェープファイルの地図重ねの見本 (0.955): GeoTIFF (EPSG:6677)、JPEG + JGW (.prj なし)、線と面の .shp (.prj・Shift_JIS の .dbf)。
#   python3 tests/regress/geo-overlay-sample.py <フォルダ>   (Pillow を使う)
import struct, sys, os
from PIL import Image, ImageDraw, ImageFont
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
W,H,PX = 800,600,0.5
def picture(label, base):
    im = Image.new('RGB',(W,H),base)
    d = ImageDraw.Draw(im)
    for x in range(0,W,50): d.line([(x,0),(x,H)],fill=(255,255,255),width=1)
    for y in range(0,H,50): d.line([(0,y),(W,y)],fill=(255,255,255),width=1)
    d.rectangle([2,2,W-3,H-3],outline=(255,0,0),width=4)
    d.ellipse([W/2-60,H/2-60,W/2+60,H/2+60],outline=(255,255,0),width=6)
    try: f = ImageFont.truetype('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 48)
    except Exception: f = ImageFont.load_default()
    d.text((30,30),label,fill=(255,255,255),font=f)
    return im
# 1) GeoTIFF (EPSG:6677) uncompressed RGB
im = picture('photo 1 (GeoTIFF)', (70,110,80))
raw = im.tobytes()
ents = []
def e(tag,typ,vals): ents.append((tag,typ,vals))
e(256,3,[W]); e(257,3,[H]); e(258,3,[8,8,8]); e(259,3,[1]); e(262,3,[2]); e(273,4,[0]); e(277,3,[3]); e(278,3,[H]); e(279,4,[len(raw)]); e(284,3,[1])
e(33550,12,[PX,PX,0.0]); e(33922,12,[0,0,0,-6200.0,-35200.0,0])
e(34735,3,[1,1,0,3, 1024,0,1,1, 1025,0,1,1, 3072,0,1,6677])
ents.sort()
sz={3:2,4:4,12:8}; fmt={3:'H',4:'I',12:'d'}
n=len(ents); ifd=8; data=ifd+2+n*12+4
extra=b''; entb=b''
img_at=None
for tag,typ,vals in ents:
    b=b''.join(struct.pack('<'+fmt[typ],v) for v in vals)
    if len(b)<=4: entb+=struct.pack('<HHI',tag,typ,len(vals))+b.ljust(4,b'\0')
    else:
        entb+=struct.pack('<HHII',tag,typ,len(vals),data+len(extra)); extra+=b
img_at=data+len(extra)
entb=entb.replace(struct.pack('<HHI',273,4,1)+struct.pack('<I',0), struct.pack('<HHI',273,4,1)+struct.pack('<I',img_at))
tif=b'II'+struct.pack('<HI',42,ifd)+struct.pack('<H',n)+entb+b'\0\0\0\0'+extra+raw
open(os.path.join(out,'photo1.tif'),'wb').write(tif)
# 2) JPEG + JGW (no prj: zone from photo1)
picture('photo 2 (JPEG + JGW)', (120,90,60)).save(os.path.join(out,'photo2.jpg'),quality=85)
open(os.path.join(out,'photo2.jgw'),'w').write('\n'.join(map(str,[PX,0,0,-PX,-5800+PX/2,-35200-PX/2]))+'\n')
# 3) shapefiles
PRJ='PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",36],PARAMETER["central_meridian",139.833333333333],PARAMETER["scale_factor",0.9999],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1],AUTHORITY["EPSG","6677"]]'
def shp(name, typ, recs, rows, fields):
    body=b''; idx=[]
    xs=[p[0] for r in recs for part in r for p in part]; ys=[p[1] for r in recs for part in r for p in part]
    bbox=(min(xs),min(ys),max(xs),max(ys))
    for i,r in enumerate(recs):
        pts=[p for part in r for p in part]; starts=[]; s=0
        for part in r: starts.append(s); s+=len(part)
        c=struct.pack('<i',typ)+struct.pack('<4d',*bbox)+struct.pack('<ii',len(r),len(pts))+b''.join(struct.pack('<i',x) for x in starts)+b''.join(struct.pack('<2d',*p) for p in pts)
        idx.append((100+len(body),len(c)))
        body+=struct.pack('>ii',i+1,len(c)//2)+c
    hdr=struct.pack('>i',9994)+b'\0'*20+struct.pack('>i',(100+len(body))//2)+struct.pack('<ii',1000,typ)+struct.pack('<4d',*bbox)+b'\0'*32
    open(os.path.join(out,name+'.shp'),'wb').write(hdr+body)
    open(os.path.join(out,name+'.prj'),'w').write(PRJ)
    # dbf (Shift_JIS, LDID 0x13)
    rl=1+sum(f[2] for f in fields)
    h=struct.pack('<BBBBIHH',3,126,12,4,len(rows),32+32*len(fields)+1,rl)+b'\0'*17+bytes([0x13])+b'\0\0'
    for nm,t,l in fields: h+=nm.encode('ascii').ljust(11,b'\0')+t.encode()+b'\0'*4+bytes([l,0])+b'\0'*14
    h+=b'\r'
    for row in rows:
        h+=b' '+b''.join((str(v).encode('shift_jis').ljust(l,b' ') if t=='C' else str(v).encode().rjust(l,b' ')) for v,(nm,t,l) in zip(row,fields))
    h+=b'\x1a'
    open(os.path.join(out,name+'.dbf'),'wb').write(h)
shp('roads',3,[[[(-6300,-35250),(-6000,-35300),(-5600,-35350),(-5300,-35420)]],[[(-6000,-35100),(-6000,-35550)]]],
    [['市道 1 号線','道路',1],['市道 2 号線','道路',2]],[('NAME','C',30),('KIND','C',10),('ID','N',5)])
shp('area',5,[[[(-6150,-35420),(-5900,-35420),(-5900,-35520),(-6150,-35520),(-6150,-35420)],[(-6080,-35450),(-6080,-35490),(-5980,-35490),(-5980,-35450),(-6080,-35450)]]],
    [['調整池','水部',10]],[('NAME','C',30),('KIND','C',10),('ID','N',5)])
print(os.listdir(out))
