"""OSM points of interest around the lake (Overpass) -> output/pois.json in local scene metres.
Data (c) OpenStreetMap contributors, ODbL. CATS maps an OSM key and accepted values to a Tabler icon name (MIT), fetched once into output/icons/."""
import json,time,urllib.request,urllib.parse
from pyproj import Transformer
import sys;C=json.load(open(sys.argv[1]));OUT='output/'+C['slug']+'/';M=json.load(open(OUT+'lake_mesh_meta.json'));o=M['origin']
(w,s),(e,n)=M['bbox_wgs84'];pad=0.02
CATS=[('place',['town','village','suburb'],'building-community'),('natural',['peak'],'mountain'),('leisure',['marina'],'sailboat'),('amenity',['ferry_terminal'],'ship'),
      ('natural',['beach'],'beach'),('tourism',['viewpoint'],'eye'),('historic',['castle'],'building-castle'),('sport',['scuba_diving'],'scuba-mask'),('railway',['station'],'train')]
import os;os.makedirs(OUT+'icons',exist_ok=True)
for _,_,ic in CATS:
  f=OUT+f'icons/{ic}.svg'
  if not os.path.exists(f):  # white strokes: canvas drawImage has no currentColor
    open(f,'w').write(urllib.request.urlopen(f'https://cdn.jsdelivr.net/npm/@tabler/icons@3.31.0/icons/outline/{ic}.svg').read().decode().replace('currentColor','#fff'))
q='[out:json][timeout:60];('+''.join(f'nwr({s-pad},{w-pad},{n+pad},{e+pad})[{k}~"^({"|".join(v)})$"][name];' for k,v,_ in CATS)+');out center tags;'
def fetch():
  for i in range(6):
    for url in ('https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter'):
      try:
        r=urllib.request.Request(url,data=urllib.parse.urlencode({'data':q}).encode(),headers={'User-Agent':'lake-viewer-pipeline/1.0'})
        with urllib.request.urlopen(r,timeout=90) as f:return json.load(f)
      except Exception as ex:print('retry',url,ex)
    time.sleep(2**i)
  raise SystemExit('Overpass unavailable')
tr=Transformer.from_crs('EPSG:4326',C['crs'],always_xy=True);pois=[]
for el in fetch()['elements']:
  t=el['tags'];c=el.get('center',el);icon=next(ic for k,v,ic in CATS if t.get(k) in v)
  x,y=tr.transform(c['lon'],c['lat']);pois.append({'x':round(x-o[0],1),'y':round(y-o[1],1),'icon':icon,'name':t['name']})
json.dump(pois,open(OUT+'pois.json','w'),ensure_ascii=False)
print(len(pois),'POIs written; per icon:',{ic:sum(p['icon']==ic for p in pois) for _,_,ic in CATS})
