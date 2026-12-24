"""Orthophoto drape from the LDBV DOP WMS (CC BY 4.0): output/tex/{col}_{row}.jpg tiles of tile_m metres at m_per_px_full
(served page, tile 0_0 is the south-west corner) and one output/terrain_embed.jpg at m_per_px_embed (inline page).
Also a land mask per tile ({col}_{row}m.png: signed distance to the shoreline, see mask(); islands are land) so the land mesh is cut at the vector
shoreline, and output/water.jpg: the orthophoto over the lake bbox, draped half-transparent on the water surface."""
import json,os,requests,math
from PIL import Image,ImageDraw;from io import BytesIO
import numpy as np;from scipy.ndimage import distance_transform_edt
import sys;C=json.load(open(sys.argv[1]));OUT='output/'+C['slug']+'/'
L=json.load(open(OUT+'lake_mesh.json'));I=C['imagery'];T=json.load(open(OUT+'terrain.json'));o=json.load(open(OUT+'lake_mesh_meta.json'))['origin']
# image origin = first terrain vertex (cell centre), so texture, mask and mesh align exactly
x0=T['x0']+o[0];y0=T['y0']+o[1];W=T['nx']*T['dx'];H=T['ny']*T['dx']
def getmap(bbox,w,h):
  for i in range(3):  # big single images time out now and then (504)
    r=requests.get(I['wms'],params=dict(SERVICE='WMS',VERSION='1.1.1',REQUEST='GetMap',LAYERS=I['layer'],STYLES='',SRS=C['crs'],BBOX=','.join(map(str,bbox)),WIDTH=w,HEIGHT=h,FORMAT='image/jpeg'),timeout=180)
    if r.status_code<500:break
  r.raise_for_status();return Image.open(BytesIO(r.content)).convert('RGB')
tm=I['tile_m'];cols=math.ceil(W/tm);rows=math.ceil(H/tm);px=round(tm/I['m_per_px_full']);os.makedirs(OUT+'tex',exist_ok=True)
for c in range(cols if I.get('local_tiles',True) else 0):  # local copies only serve the older pages; the app loads tiles from the WMS
  for r in range(rows):
    f=OUT+f'tex/{c}_{r}.jpg'
    if os.path.exists(f):continue
    getmap((x0+c*tm,y0+r*tm,x0+(c+1)*tm,y0+(r+1)*tm),px,px).save(f,quality=85)
SD=8  # metres of signed distance the mask stores either way of the shoreline
def mask(bbox,w,h,ss=4):
  """Signed distance to the DTK50 shoreline, 128 + d*127/SD (land positive, lake incl. islands' surroundings negative), row
  0 = north. Rasterised at ss x the size, so the edge the viewer cuts at (its bilinear sample of this) is smooth and within
  a fraction of a pixel of the vector line, instead of a staircase of whole pixels."""
  W2,H2=w*ss,h*ss;im=Image.new('L',(W2,H2),255);d=ImageDraw.Draw(im);sx=W2/(bbox[2]-bbox[0]);sy=H2/(bbox[3]-bbox[1])
  pix=lambda ring:[((x+o[0]-bbox[0])*sx,(bbox[3]-(y+o[1]))*sy) for x,y in ring]
  d.polygon(pix(L['shore']),fill=0)
  for isl in L['islands']:d.polygon(pix(isl),fill=255)
  land=np.asarray(im)>0;m=(bbox[2]-bbox[0])/W2
  if land.all() or not land.any():return Image.new('L',(w,h),255 if land.all() else 0)  # no shoreline in this tile
  sd=(distance_transform_edt(land)-distance_transform_edt(~land))*m  # metres, +-half a fine pixel at the edge
  sd=sd.reshape(h,ss,w,ss).mean(axis=(1,3))  # value at each output pixel's centre area
  return Image.fromarray(np.clip(np.rint(128+sd*127/SD),0,255).astype(np.uint8))
for c in range(cols):
  for r in range(rows):mask((x0+c*tm,y0+r*tm,x0+(c+1)*tm,y0+(r+1)*tm),px,px).save(OUT+f'tex/{c}_{r}m.png')
res=I['m_per_px_embed']
if not os.path.exists(OUT+'terrain_embed.jpg'):getmap((x0,y0,x0+W,y0+H),round(W/res),round(H/res)).save(OUT+'terrain_embed.jpg',quality=85)
mask((x0,y0,x0+W,y0+H),round(W/res),round(H/res),1).save(OUT+'terrain_embed_m.png')
import numpy as np;sh=np.array(L['shore']);wb=[float(sh[:,0].min()+o[0]),float(sh[:,1].min()+o[1]),float(sh[:,0].max()+o[0]),float(sh[:,1].max()+o[1])]
wr=I.get('m_per_px_water',4)
if not os.path.exists(OUT+'water.jpg'):getmap(wb,round((wb[2]-wb[0])/wr),round((wb[3]-wb[1])/wr)).save(OUT+'water.jpg',quality=80)
json.dump(dict(extent_25832=[x0,y0,x0+W,y0+H],water_extent_25832=wb,tile_m=tm,cols=cols,rows=rows,px=px,source=I['wms']+' layer '+I['layer']),open(OUT+'terrain_texture_meta.json','w'))
print('tiles',cols,'x',rows,'at',px,'px')
