"""Original geometric sketch smallcaps. Skeleton coordinates are authored here, not traced.
Builds immutable WOFF2 releases; all expanded stroke contours use clockwise winding.
"""
import json, math, hashlib
from datetime import datetime, timezone
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

BASE=Path(__file__).resolve().parent
# Grid x=0..4, y=0..6. Commas separate strokes, spaces connect vertices.
SKELETONS={
'A':'06 20 46,14 34','B':'06 00 30 41 32 02,32 43 45 36 06',
'C':'40 10 01 05 16 46','D':'06 00 20 41 45 26 06','E':'40 00 06 46,03 33',
'F':'06 00 40,03 33','G':'40 10 01 05 16 46 43 23','H':'00 06,40 46,03 43',
'I':'00 40,20 26,06 46','J':'00 40 45 36 16 05','K':'00 06,40 03 46',
'L':'00 06 46','M':'06 00 23 40 46','N':'06 00 46 40','O':'10 30 41 45 36 16 05 01 10',
'P':'06 00 30 41 42 33 03','Q':'10 30 41 45 36 16 05 01 10,24 47',
'R':'06 00 30 41 42 33 03,23 46','S':'40 10 01 02 13 33 44 45 36 06',
'T':'00 40,20 26','U':'00 05 16 36 45 40','V':'00 26 40','W':'00 16 23 36 40',
'X':'00 46,40 06','Y':'00 23 40,23 26','Z':'00 40 06 46',
'0':'10 30 41 45 36 16 05 01 10,05 41','1':'11 20 26,06 46',
'2':'01 10 30 41 42 06 46','3':'00 30 41 32 22,32 43 45 36 06',
'4':'30 03 43,30 36','5':'40 00 03 33 44 45 36 06',
'6':'40 10 01 05 16 36 45 44 33 03','7':'00 40 16',
'8':'10 30 41 42 33 13 02 01 10,13 04 05 16 36 45 44 33',
'9':'43 13 02 01 10 30 41 45 36 06'}
def event(state,**data):
 with (BASE/'progress.jsonl').open('a',encoding='utf8') as f:
  f.write(json.dumps({'at':datetime.now(timezone.utc).isoformat(),'actor':'generator','state':state,**data})+'\n')
def polygon(pen,points):
 # All polygon inputs are normalized to clockwise orientation.
 area=sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(points,points[1:]+points[:1]))
 if area>0: points=list(reversed(points))
 pen.moveTo(points[0])
 for point in points[1:]: pen.lineTo(point)
 pen.closePath()
def glyph(char,width,scale=1):
 pen=TTGlyphPen(None)
 for stroke in SKELETONS[char.upper()].split(','):
  points=[(100+int(v[0])*125*scale,780-int(v[1])*110*scale) for v in stroke.split()]
  for a,b in zip(points,points[1:]):
   dx,dy=b[0]-a[0],b[1]-a[1]; length=math.hypot(dx,dy)
   nx,ny=-dy/length*width/2,dx/length*width/2
   polygon(pen,[(round(a[0]+nx),round(a[1]+ny)),(round(b[0]+nx),round(b[1]+ny)),(round(b[0]-nx),round(b[1]-ny)),(round(a[0]-nx),round(a[1]-ny))])
  for x,y in points:
   polygon(pen,[(round(x+math.cos(k*math.pi/4)*width/2),round(y+math.sin(k*math.pi/4)*width/2)) for k in range(8)])
 return pen.glyph()
def build(version):
 target=BASE/'releases'/f'OpenLabsSketch-{version}.woff2'
 if target.exists():
  event('ready',version=version,immutable=True,sha256=hashlib.sha256(target.read_bytes()).hexdigest()); return
 event('designing',version=version,notes='Original geometric skeleton, expanded round strokes, clockwise contours')
 chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
 names=['.notdef','space']+[f'uni{ord(c):04X}' for c in chars]
 fb=FontBuilder(1000,isTTF=True); fb.setupGlyphOrder(names)
 fb.setupCharacterMap({32:'space',**{ord(c):f'uni{ord(c):04X}' for c in chars}})
 empty=TTGlyphPen(None).glyph(); glyphs={'.notdef':empty,'space':empty}
 for c in chars: glyphs[f'uni{ord(c):04X}']=glyph(c,64 if version=='0.1' else 74,0.78 if c.islower() else 1)
 fb.setupGlyf(glyphs)
 fb.setupHorizontalMetrics({name:(720,40) for name in names})
 fb.setupHorizontalHeader(ascent=900,descent=-200)
 fb.setupNameTable({'familyName':'OpenLabs Sketch','styleName':'Regular','uniqueFontIdentifier':f'OpenLabsSketch-{version}','fullName':f'OpenLabs Sketch {version}','psName':f'OpenLabsSketch-{version.replace(".","")}','version':f'Version {version}'})
 fb.setupOS2(sTypoAscender=900,sTypoDescender=-200,usWinAscent=900,usWinDescent=200)
 fb.setupPost(); fb.setupMaxp(); fb.font.flavor='woff2'
 target.parent.mkdir(exist_ok=True); fb.save(target)
 event('ready',version=version,file=str(target.relative_to(BASE)),sha256=hashlib.sha256(target.read_bytes()).hexdigest())
def acknowledge():
 inbox=BASE/'inbox.md'
 known=BASE/'acknowledged.json'
 seen=set(json.loads(known.read_text())) if known.exists() else set()
 if inbox.exists():
  for line in inbox.read_text().splitlines():
   message=json.loads(line); key=message['publicationId']
   if key not in seen: event('acknowledged',publicationId=key); seen.add(key)
 known.write_text(json.dumps(sorted(seen))+'\n')
if __name__=='__main__':
 acknowledge()
 for version in ('0.1','0.2'): build(version)
