"""Whole-lake TIN from DTK50 Vektor water contours (attribute `hoehe`, m NHN).
Rules: vertices come only from contour lines (densified); a triangle is kept only if its three
vertices lie on at most two adjacent contour levels (<=10 m apart) and its centroid is inside the
lake polygon. The shoreline (exterior and island rings) enters as a 0 m depth ring so the shallows are
filled by linear interpolation shoreline -> shallowest contour; those triangles are inferred, not surveyed."""
import sqlite3,json,numpy as np
from shapely import from_wkb
from shapely.geometry import box,Point,MultiPoint,Polygon
from shapely.ops import unary_union
from shapely.prepared import prep
from scipy.spatial import Delaunay
from pyproj import Transformer
T=Transformer.from_crs(4326,25832,always_xy=True);INV=Transformer.from_crs(25832,4326,always_xy=True)
import sys;C=json.load(open(sys.argv[1]));OUT='output/'+C['slug']+'/';import os;os.makedirs(OUT,exist_ok=True);WATER=C['water_level_nhn'];STEP=float(C['contours']['densify_m'])
c=sqlite3.connect(f"file:{C['contours']['gpkg']}?mode=ro&immutable=1",uri=True);c.row_factory=sqlite3.Row
def geom(g):env=(g[3]>>1)&7;return from_wkb(g[8+{0:0,1:32,2:48,3:48,4:64}[env]:])
a,b=T.transform(*C['bbox_wgs84'][:2]);d,e=T.transform(*C['bbox_wgs84'][2:])
q='SELECT t.* FROM {l} t JOIN rtree_{l}_geom r ON t.id=r.id WHERE r.maxx>=? AND r.minx<=? AND r.maxy>=? AND r.miny<=?'
SH=C['shoreline'];pin=Point(*T.transform(*SH['point_wgs84'])) if 'point_wgs84' in SH else None  # pins the lake when a bigger one shares the bbox
lake=max((g for r in c.execute(q.format(l='dtk50_flaeche')+f" AND klasse LIKE '{SH['klasse_like']}'",(a,d,b,e)) if (g:=geom(r['geom'])) and (pin is None or g.contains(pin))),key=lambda g:g.area)
lake=Polygon(lake.exterior,[r for r in lake.interiors if Polygon(r).area>1])  # zero-area slivers in the DTK50 are not islands and break the water triangulation
print('lake polygon area km2',round(lake.area/1e6,2))
lines=[(r['id'],r['klasse'],r[C['contours']['elevation_field']],geom(r['geom'])) for r in c.execute(q.format(l='dtk50_linie')+f" AND klasse LIKE '{C['contours']['klasse_like']}'",(a,d,b,e))]
lines=[l for l in lines if l[3].intersects(lake.buffer(5))]
# Scraps: short open pieces whose end sits within 2 m of a line of another level. On a steep wall the map squeezes the lines
# together and breaks them where they collide; kept, they turn into near-vertical fins. They are dropped and the faces across
# the gap they leave count as spanning a missing line (inferred).
def scrap(l):
  g=l[3];ends=[Point(g.coords[0]),Point(g.coords[-1])]
  return g.length<200 and not g.is_ring and any(o[2]!=l[2] and o[3].distance(p)<2 for o in lines for p in ends)
scraps=[l for l in lines if scrap(l)];lines=[l for l in lines if not scrap(l)]
print('contour scraps dropped',[(l[2],round(l[3].length)) for l in scraps])
SCRAP=prep(unary_union([l[3].buffer(5) for l in scraps])) if scraps else None
print('water contours',len(lines),sorted(set(l[2] for l in lines)))
pts=[];z=[];src=[]
for fid,kl,h,g in lines:
  for x,y in g.segmentize(STEP).coords:pts.append((x,y));z.append(h);src.append(fid)
for ring in [lake.exterior,*lake.interiors]:
  for x,y in ring.segmentize(STEP).coords:pts.append((x,y));z.append(WATER);src.append(0)
pts=np.array(pts);z=np.array(z);print('vertices',len(pts))
import shapely
P=prep(lake)
# a triangle may span at most one contour interval: the largest gap between neighbouring levels of this lake (10 m, 20 m, ...)
LV=sorted(set(h for _,_,h,_ in lines))+[WATER];SPAN=float(max(np.diff(LV)));print('contour interval used as max triangle span',SPAN)
def triangulate(pts,z):
  tri=Delaunay(pts);simp=tri.simplices;zt=z[simp];rng=zt.max(1)-zt.min(1)
  cent=pts[simp].mean(1);inside=np.array([P.contains(Point(*p)) for p in cent]);ok=inside.copy()
  return tri,simp,zt,rng,ok,inside
tri,simp,zt,rng,ok,inside=triangulate(pts,z)
# Steiner points: a grid inside wide sloped triangles, depth from the distance ratio to the two bounding levels
# (contour-band interpolation). Removes the Delaunay fans between far-apart contours; plateaus (flat) stay flat.
G=float(C['contours'].get('grid_m',25));e=pts[simp];edge=np.max([np.hypot(*(e[:,i]-e[:,(i+1)%3]).T) for i in range(3)],axis=0)
gx,gy=np.meshgrid(np.arange(lake.bounds[0],lake.bounds[2],G),np.arange(lake.bounds[1],lake.bounds[3],G));gp=np.column_stack([gx.ravel(),gy.ravel()])
t=tri.find_simplex(gp);sel=(t>=0);sel[sel]&=ok[t[sel]]&(rng[t[sel]]>0)&(edge[t[sel]]>2*G);gp=gp[sel];t=t[sel]
lev={h:unary_union([g for _,_,hh,g in lines if hh==h]) for h in set(z.tolist())};lev[WATER]=unary_union([lake.exterior,*lake.interiors])
lo,hi=zt[t].min(1),zt[t].max(1);zg=np.empty(len(gp))
for a,b in set(zip(lo.tolist(),hi.tolist())):
  m=(lo==a)&(hi==b);P2=shapely.points(gp[m]);da=shapely.distance(P2,lev[a]);db=shapely.distance(P2,lev[b]);zg[m]=a+(b-a)*da/np.maximum(da+db,1e-6)
print('grid points added',len(gp),'inside',len(set(t)),'wide triangles')
pts=np.vstack([pts,gp]);z=np.concatenate([z,zg])
tri,simp,zt,rng,ok,inside=triangulate(pts,z)
flat=ok&(rng==0)
# Triangles with all three vertices on the shoreline (narrow bays, the channel behind an island) carry no depth at all. They stay
# at water level instead of leaving a hole, and count as inferred, not as flat bed.
flat&=zt.min(1)<WATER
# Triangles spanning more than one contour interval sit where the map omits a line (steep banks, around islands). Dropping them left
# holes in the bed, so they are kept as a straight slope between the lines that do exist and counted as inferred.
over=ok&(rng>SPAN+1e-9)
if SCRAP:
  from shapely.geometry import Polygon
  over|=ok&np.array([SCRAP.intersects(Polygon(pts[t])) for t in simp])
ZC=max(h for _,_,h,_ in lines);inferred=ok&((zt.max(1)>ZC)|over)  # above the shallowest contour: shoreline-based
print('triangles',len(simp),'kept',ok.sum(),'inferred (touch shoreline)',inferred.sum(),'of which flat (same contour on all 3 vertices)',flat.sum(),'kept although over one interval (inferred)',over.sum(),'outside lake',(~inside).sum())
keep=np.vstack([simp[ok&~over],simp[over]])  # over-interval faces last, so the viewer can mark them from meta.overspan_faces
used=np.unique(keep);remap=-np.ones(len(pts),int);remap[used]=np.arange(len(used))
V=np.column_stack([pts[used],z[used]]);F=remap[keep]
# local origin for float32 precision in the viewer: centre of the lake polygon bounds, rounded to 100 m, so it does
# not move when the vertex set changes (terrain, textures and POIs are built in the same local frame)
origin=np.round((np.array(lake.bounds[:2])+np.array(lake.bounds[2:]))/2,-2)
shore=np.array(lake.exterior.coords)
meta=dict(crs='EPSG:25832',origin=[float(origin[0]),float(origin[1])],water_level_nhn=WATER,contour_levels=sorted(set(h for _,_,h,_ in lines)),grid_m=G,span_m=SPAN,name=C['name'],
          vertices=int(len(V)),faces=int(len(F)),flat_faces=int(flat.sum()),inferred_faces=int(inferred.sum()),overspan_faces=int(over.sum()),densify_m=STEP,source='LDBV DTK50 Vektor V2.2 (Oct 2026), dtk50_linie.hoehe, CC BY 4.0 Bayerische Vermessungsverwaltung – www.geodaten.bayern.de',
          shoreline_source='DTK50 Vektor dtk50_flaeche Binnensee polygon, used as 0 m depth ring; faces touching it are inferred',
          bbox_wgs84=[list(INV.transform(*lake.bounds[:2])),list(INV.transform(*lake.bounds[2:]))])
json.dump(meta,open(OUT+'lake_mesh_meta.json','w'),indent=1)
with open(OUT+'lake_mesh.obj','w') as f:
  f.write(f"# {C['name']} TIN from DTK50 Vektor contours, EPSG:25832 metres, z = m NHN (water level {WATER})\n")
  for v in V:f.write(f'v {v[0]:.2f} {v[1]:.2f} {v[2]:.1f}\n')
  for t in F:f.write(f'f {t[0]+1} {t[1]+1} {t[2]+1}\n')
# compact JSON for the viewer (local coords, metres)
vis=dict(meta=meta,v=np.round(np.column_stack([V[:,0]-origin[0],V[:,1]-origin[1],V[:,2]]),1).tolist(),f=F.tolist(),
         shore=np.round(shore-origin,1).tolist(),islands=[np.round(np.array(i.coords)-origin,1).tolist() for i in lake.interiors],
         contours=[dict(h=h,xy=np.round(np.array(g.simplify(2).coords)-origin,1).tolist()) for _,_,h,g in lines if len(g.simplify(2).coords)>1])
json.dump(vis,open(OUT+'lake_mesh.json','w'),separators=(',',':'))
import os;print('json MB',round(os.path.getsize(OUT+'lake_mesh.json')/1e6,1),'obj MB',round(os.path.getsize(OUT+'lake_mesh.obj')/1e6,1))
# sanity: depth at the deepest contour and lake extent
print('min z',V[:,2].min(),'-> max sampled depth',WATER-V[:,2].min(),'m; lake bbox m',np.ptp(shore,axis=0))
