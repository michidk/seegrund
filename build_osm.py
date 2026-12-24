"""OSM buildings and trees on the land around the lake (Overpass) -> output/<slug>/osm.json in local scene metres.
Data (c) OpenStreetMap contributors, ODbL.
  buildings: footprint ring [[x,y],...] and height in metres (height tag, else building:levels * 3 m, else 6 m: the 6 is a guess);
             r: smallest rotated rectangle [cx, cy, w (long side), d, a (heading of the long side, radians from north),
             footprint area / rectangle area], for fitting house models; c: 1 for churches and chapels
             (building=church|chapel, or a building tagged amenity=place_of_worship)
  trees:     natural=tree nodes, mapped one by one
  forest:    points scattered on a jittered 15 m grid inside landuse=forest / natural=wood (ways and multipolygons, cut at
             the terrain edge) on all land of the terrain grid. These are NOT mapped trees; OSM only says there is woodland.
             The viewer keeps them apart from mapped trees.
  scrub, reeds: points scattered the same way inside natural=scrub (12 m grid, on land) and wetland=reedbed (6 m grid,
             in or within 1 km of the lake); OSM says only that the area is scrub or reed
  shore objects:
    piers:      man_made=pier; {l: line or ring, area: true if mapped as an outline, w: width tag or 2 m}
    boathouses: building=boathouse as the smallest rotated rectangle {c, w, d, a (radians)}; not in buildings
    slipways:   leisure=slipway as a line; one mapped as a point runs from it to 6 m past the nearest shoreline point
    buoys, moorings, bathing (bathing_place / swimming_area / beach_resort), wrecks: points (ways reduced to their centre)
    benches:    [x, y, heading in degrees]: the direction tag if it is a number, else facing the nearest shoreline point"""
import json,math,time,urllib.request,urllib.parse
from pyproj import Transformer
import numpy as np,shapely
from shapely.geometry import Polygon,Point,LineString,box
from shapely.ops import polygonize,unary_union
import sys;C=json.load(open(sys.argv[1]));OUT='output/'+C['slug']+'/';o=json.load(open(OUT+'lake_mesh_meta.json'))['origin']
T=json.load(open(OUT+'terrain.json'));L=json.load(open(OUT+'lake_mesh.json'))
x0,y0=T['x0'],T['y0'];x1,y1=x0+(T['nx']-1)*T['dx'],y0+(T['ny']-1)*T['dx']  # local metres; only what lies on the terrain grid
inv=Transformer.from_crs(C['crs'],'EPSG:4326',always_xy=True);fwd=Transformer.from_crs('EPSG:4326',C['crs'],always_xy=True)
w,s=inv.transform(x0+o[0],y0+o[1]);e,n=inv.transform(x1+o[0],y1+o[1])
B=f'({s},{w},{n},{e})'
lake=Polygon(L['shore'],L.get('islands',[]));shoreline=lake.boundary;grid=box(x0,y0,x1,y1)
if 'osm_shore_km' in C:  # big lakes: only the land within this distance of the shore, so the query and the file stay small
  near=lake.buffer(C['osm_shore_km']*1000,quad_segs=2).simplify(100);grid=grid.intersection(near);shapely.prepare(grid)
  B='(poly:"'+' '.join(f'{la:.5f} {lo:.5f}' for lo,la in (inv.transform(x+o[0],y+o[1]) for x,y in near.exterior.coords[:-1]))+'")'
q=(f'[out:json][timeout:600];(way{B}[building];node{B}[natural=tree];way{B}[landuse=forest];way{B}[natural=wood];way{B}[natural=scrub];rel{B}[landuse=forest];rel{B}[natural=wood];rel{B}[natural=scrub];way{B}[wetland=reedbed];'
   f'way{B}[man_made=pier];nwr{B}["seamark:type"~"buoy"];nwr{B}[leisure=slipway];nwr{B}[mooring];'
   f'nwr{B}[leisure~"^(bathing_place|swimming_area|beach_resort)$"];node{B}[amenity=bench];nwr{B}[historic=wreck];);out geom;')
def fetch():
  for i in range(6):
    for url in ('https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter'):
      try:
        r=urllib.request.Request(url,data=urllib.parse.urlencode({'data':q}).encode(),headers={'User-Agent':'lake-viewer-pipeline/1.0'})
        with urllib.request.urlopen(r,timeout=620) as f:return json.load(f)
      except Exception as ex:print('retry',url,ex)
    time.sleep(2**i)
  raise SystemExit('Overpass unavailable')
loc=lambda lon,lat:(lambda x,y:(round(x-o[0],1),round(y-o[1],1)))(*fwd.transform(lon,lat))
inside=(lambda p:shapely.contains_xy(grid,*p)) if 'osm_shore_km' in C else (lambda p:x0<=p[0]<=x1 and y0<=p[1]<=y1)
def num(v):
  try:return float(str(v).split()[0].replace(',','.'))
  except Exception:return None
AREAS=('wood','scrub','reed')
def multipolygon(el):  # outer rings minus inner rings, from the member ways' geometry
  rings=lambda role:list(polygonize([LineString([loc(g['lon'],g['lat']) for g in m['geometry']]) for m in el.get('members',[]) if m.get('role')==role and len(m.get('geometry') or [])>1]))
  return unary_union(rings('outer')).difference(unary_union(rings('inner')))
buildings,trees,woods=[],[],[];areas={'scrub':[],'reed':[]};piers,boathouses,slipways,benches=[],[],[],[];pts={k:[] for k in ('buoys','moorings','bathing','wrecks')}
def kind(t):
  if t.get('man_made')=='pier':return 'pier'
  if t.get('building')=='boathouse':return 'boathouse'
  if 'buoy' in t.get('seamark:type',''):return 'buoys'
  if t.get('leisure')=='slipway':return 'slipway'
  if 'mooring' in t:return 'moorings'
  if t.get('leisure') in ('bathing_place','swimming_area','beach_resort'):return 'bathing'
  if t.get('amenity')=='bench':return 'bench'
  if t.get('historic')=='wreck':return 'wrecks'
  if t.get('natural')=='tree':return 'tree'
  if t.get('wetland')=='reedbed':return 'reed'
  if t.get('natural')=='scrub':return 'scrub'
  return 'building' if 'building' in t else 'wood'
def toward_shore(p):
  q=shoreline.interpolate(shoreline.project(Point(p)));return q.x-p[0],q.y-p[1]
for el in fetch()['elements']:
  t=el.get('tags',{});k=kind(t)
  if el['type']=='relation' and k in AREAS:
    (woods if k=='wood' else areas[k]).append(multipolygon(el).buffer(0).intersection(grid));continue
  if el['type']=='node':line=[loc(el['lon'],el['lat'])]
  elif el['type']=='way':line=[loc(g['lon'],g['lat']) for g in el.get('geometry',[])]
  else:  # relation: its centre from the member bounds
    b=el.get('bounds');line=[loc((b['minlon']+b['maxlon'])/2,(b['minlat']+b['maxlat'])/2)] if b else []
  if not line or (k not in AREAS and not all(map(inside,line))):continue
  if k=='tree':trees.append(line[0]);continue
  if k in pts:pts[k].append([round(sum(q[0] for q in line)/len(line),1),round(sum(q[1] for q in line)/len(line),1)]);continue
  if k=='bench':
    d=num(t.get('direction'));dx,dy=toward_shore(line[0])
    benches.append([*line[0],round(d if d is not None else math.degrees(math.atan2(dx,dy))%360)]);continue
  if k=='pier':
    if len(line)<2:continue
    closed=len(line)>3 and line[0]==line[-1]
    piers.append({'l':line[:-1] if closed else line,'area':closed,'w':num(t.get('width')) or 2});continue
  if k=='slipway':
    if len(line)==1:
      dx,dy=toward_shore(line[0]);d=math.hypot(dx,dy) or 1;line=[line[0],(round(line[0][0]+dx*(d+6)/d,1),round(line[0][1]+dy*(d+6)/d,1))]
    slipways.append(line);continue
  # shortcut: buildings are closed single ways only; multipolygon buildings (courtyards) are skipped, add them if gaps show
  ring=[loc(g['lon'],g['lat']) for g in el.get('geometry',[])]
  if len(ring)<4 or ring[0]!=ring[-1]:continue
  if k in AREAS:(woods if k=='wood' else areas[k]).append(Polygon(ring).buffer(0).intersection(grid));continue
  if not all(map(inside,ring)):continue
  if k in ('boathouse','building'):
    P=Polygon(ring);r=P.minimum_rotated_rectangle;c=list(r.exterior.coords)
    e1=(c[1][0]-c[0][0],c[1][1]-c[0][1]);e2=(c[2][0]-c[1][0],c[2][1]-c[1][1])
    if math.hypot(*e2)>math.hypot(*e1):e1,e2=e2,e1  # w along the long side
    rect=[round(r.centroid.x,1),round(r.centroid.y,1),round(math.hypot(*e1),1),round(math.hypot(*e2),1),round(math.atan2(e1[0],e1[1]),3)]
  if k=='boathouse':
    boathouses.append({'c':rect[:2],'w':rect[2],'d':rect[3],'a':rect[4]})
  elif k=='building':
    h=num(t.get('height')) or (num(t.get('building:levels')) or 0)*3 or 6
    church=t.get('building') in ('church','chapel') or t.get('amenity')=='place_of_worship'
    buildings.append({'p':ring[:-1],'h':round(h,1),'r':rect+[round(P.area/max(r.area,1e-6),2)],**({'c':1} if church else {})})
rng=np.random.default_rng(1)
def scatter(polys,step,near):
  # one jittered point per grid cell; overlapping areas are merged first so they do not double the density
  A=unary_union(polys).intersection(near)
  if A.is_empty:return []
  bx=A.bounds;gx,gy=np.meshgrid(np.arange(bx[0]//step,bx[2]//step+1)*step,np.arange(bx[1]//step,bx[3]//step+1)*step)
  x=(gx.ravel()+rng.uniform(0,step,gx.size)).round(1);y=(gy.ravel()+rng.uniform(0,step,gy.size)).round(1)
  shapely.prepare(A);m=shapely.contains_xy(A,x,y)
  return [[float(a),float(b)] for a,b in zip(x[m],y[m])]
land=grid.difference(lake)
forest=scatter(woods,15,land);scrub=scatter(areas['scrub'],12,land);reeds=scatter(areas['reed'],6,lake.buffer(1000).intersection(grid))
json.dump(dict(source='OpenStreetMap contributors, ODbL',buildings=buildings,trees=trees,forest=forest,scrub=scrub,reeds=reeds,piers=piers,boathouses=boathouses,slipways=slipways,benches=benches,**pts),open(OUT+'osm.json','w'),separators=(',',':'))
print(len(scrub),'scrub points',len(reeds),'reed points')
print(len(buildings),'buildings',len(trees),'mapped trees',len(forest),'forest fill points from',len(woods),'wood areas,',round(unary_union(woods).area/1e6,1),'km2')
print('piers',len(piers),'boathouses',len(boathouses),'slipways',len(slipways),'benches',len(benches),{k:len(v) for k,v in pts.items()})
