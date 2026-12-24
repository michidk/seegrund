"""Whole-lake bed from a measured elevation grid (swissBATHY3D: 1 m ESRI ASCII tiles, CH1903+/LV95, heights LN02), for lakes
where a sonar survey is published instead of contour lines. Writes the same lake_mesh.json/.obj/_meta.json as build_lake_mesh.py.
The grid is block-averaged to cell_m and simplified with Delatin to at most max_error_m vertical error; vertices are then moved
from LV95 to EPSG:25832 (heights unchanged). Cells inside the lake outline without survey values (shallow zone, holes) are filled
linearly between the shoreline at water level and the nearest surveyed cells; faces touching them are inferred and come last."""
import json,os,sys,zipfile,subprocess,io,numpy as np,shapely
from shapely.geometry import shape,Polygon,MultiPolygon
from scipy.interpolate import griddata
from scipy.ndimage import binary_dilation
from pydelatin import Delatin
from pyproj import Transformer
from PIL import Image,ImageDraw
C=json.load(open(sys.argv[1]));OUT='output/'+C['slug']+'/';os.makedirs(OUT,exist_ok=True);B=C['bathy'];WATER=C['water_level_nhn'];R=float(B['cell_m'])
TO=Transformer.from_crs(B['crs'],'EPSG:25832',always_xy=True);INV=Transformer.from_crs('EPSG:25832','EPSG:4326',always_xy=True)
def cached(url,f):
  if not os.path.exists(f):
    os.makedirs(os.path.dirname(f),exist_ok=True);subprocess.run(['curl','-sfL','-m','600','-o',f+'.part',url],check=True);os.replace(f+'.part',f)
  return f
# lake outline (LV95), the largest polygon of the feature; islands are its holes
g=shape(json.load(open(cached(C['shoreline']['url'],C['shoreline']['file'])))['feature']['geometry'])
lake=max(g.geoms,key=lambda p:p.area) if isinstance(g,MultiPolygon) else g
print('lake polygon area km2',round(lake.area/1e6,2),'islands',len(lake.interiors))
# mosaic of the survey tiles, block-averaged to R metres (NaN where a block has no survey value)
zf=zipfile.ZipFile(cached(B['url'],B['file']));tiles=[]
for n in zf.namelist():
  if not n.endswith('.asc'):continue
  raw=zf.read(n);hd={};lines=raw.split(b'\n',6)
  for l in lines[:6]:k,v=l.split();hd[k.decode().lower()]=float(v)
  a=np.loadtxt(io.BytesIO(lines[6]),dtype=np.float32);a[a==hd['nodata_value']]=np.nan;assert hd['cellsize']==1 and a.shape==(hd['nrows'],hd['ncols'])
  tiles.append((hd['xllcorner'],hd['yllcorner'],a))
f=int(R);x0=min(t[0] for t in tiles);y1=max(t[1]+t[2].shape[0] for t in tiles);x1=max(t[0]+t[2].shape[1] for t in tiles);y0=min(t[1] for t in tiles)
x0,y0=np.floor(x0/f)*f,np.floor(y0/f)*f;nx=int(np.ceil((x1-x0)/f));ny=int(np.ceil((y1-y0)/f))
S=np.zeros((ny,nx),np.float64);N=np.zeros((ny,nx),np.int32)  # row 0 = north
for tx,ty,a in tiles:
  h,w=a.shape;ok=~np.isnan(a)
  ri,ci=np.broadcast_arrays((int(y1-(ty+h))+np.arange(h)[:,None])//f,(int(tx-x0)+np.arange(w)[None,:])//f)
  np.add.at(S,(ri[ok],ci[ok]),a[ok]);np.add.at(N,(ri[ok],ci[ok]),1)
Z=np.where(N>0,S/np.maximum(N,1),np.nan);del S,N
y1=y0+ny*f;M=~np.isnan(Z);print('grid',Z.shape,'cell m',f,'surveyed cells',int(M.sum()),'z',np.nanmin(Z),np.nanmax(Z))
# lake mask at cell centres (island holes are land)
im=Image.new('L',(nx,ny),0);d=ImageDraw.Draw(im);px=lambda ring:[((x-x0)/f-.5,(y1-y)/f-.5) for x,y in ring.coords]
d.polygon(px(lake.exterior),fill=1)
for i in lake.interiors:d.polygon(px(i),fill=0)
L=np.asarray(im).astype(bool)
# fill: cells in the lake without a survey value, linear between the shoreline (water level) and the surveyed cells next to them
gap=L&~M;edge=M&binary_dilation(~M)
ring=np.vstack([np.array(r.segmentize(f).coords) for r in [lake.exterior,*lake.interiors]])
P=np.vstack([np.column_stack([(ring[:,0]-x0)/f-.5,(y1-ring[:,1])/f-.5]),np.argwhere(edge)[:,::-1]]);V=np.concatenate([np.full(len(ring),WATER),Z[edge]])
gr,gc=np.nonzero(gap);Z[gr,gc]=griddata(P,V,np.column_stack([gc,gr]),method='linear')
Z=np.minimum(Z,WATER);Z[~L]=WATER+5  # no bed above the water surface; outside the lake a 5 m step, so Delatin puts small faces along the shoreline
# (written back at water level, under the land mesh) instead of large ones reaching far onto the land
print('gap cells filled',len(gr),'=',round(len(gr)*f*f/1e6,2),'km2')
# simplification: Delatin on the whole grid, then only faces that reach into the lake
D=Delatin(Z.astype(np.float32),max_error=float(B['max_error_m']));gv=D.vertices;tri=D.triangles.astype(np.int64)
gv[:,1]=ny-1-gv[:,1]  # Delatin counts rows from the bottom
ci=np.clip(np.rint(gv[:,0]).astype(int),0,nx-1);ri=np.clip(np.rint(gv[:,1]).astype(int),0,ny-1)
inL=L[ri,ci];meas=M[ri,ci]
cen=gv[tri].mean(1);cc=np.clip(cen[:,0].astype(int),0,nx-1);cr=np.clip(cen[:,1].astype(int),0,ny-1)
keep=inL[tri].any(1)|L[cr,cc];tri=tri[keep];cr,cc=cr[keep],cc[keep]
inferred=~(meas[tri].all(1)&inL[tri].all(1)&M[cr,cc]&L[cr,cc])
tri=np.vstack([tri[~inferred],tri[inferred]])  # inferred last: the viewer marks the last overspan_faces as inferred
used=np.unique(tri);remap=-np.ones(len(gv),int);remap[used]=np.arange(len(used));F=remap[tri]
E,Nn=TO.transform(x0+(gv[used,0]+.5)*f,y1-(gv[used,1]+.5)*f);Vt=np.column_stack([E,Nn,np.round(np.minimum(Z[ri[used],ci[used]],WATER),2)])
print('delatin max error',B['max_error_m'],'m: faces',len(F),'inferred',int(inferred.sum()),'vertices',len(Vt))
# outline and isobaths (every contour_step_m, from the averaged grid; the bed itself comes from the grid, not from these lines)
def tr(c):c=np.asarray(c);return np.column_stack(TO.transform(c[:,0],c[:,1]))
lake25=Polygon(tr(lake.exterior.coords),[tr(i.coords) for i in lake.interiors])
origin=np.round((np.array(lake25.bounds[:2])+np.array(lake25.bounds[2:]))/2,-2)
import matplotlib;matplotlib.use('Agg');import matplotlib.pyplot as plt
st=float(B['contour_step_m']);levels=np.arange(np.ceil(np.nanmin(Z)/st)*st,WATER-st/2,st)
Zm=np.where(L,Z,np.nan);cs=plt.contour((np.arange(nx)+.5)*f+x0,y1-(np.arange(ny)+.5)*f,Zm,levels=levels)
contours=[]
for h,segs in zip(cs.levels,cs.allsegs):
  for s in segs:
    if len(s)<2 or np.hypot(*np.diff(s,axis=0).T).sum()<4*st*f:continue  # drop specks
    g=shapely.LineString(tr(s)-origin).simplify(f);contours.append(dict(h=float(h),xy=np.round(np.array(g.coords),1).tolist()))
print('isobaths',len(contours),'levels',levels.min(),'..',levels.max())
meta=dict(crs='EPSG:25832',origin=[float(origin[0]),float(origin[1])],water_level_nhn=WATER,height_ref=B['height_ref'],measured=True,contour_levels=[float(h) for h in levels],
          grid_m=f,max_error_m=float(B['max_error_m']),name=C['name'],vertices=int(len(Vt)),faces=int(len(F)),flat_faces=0,inferred_faces=int(inferred.sum()),overspan_faces=int(inferred.sum()),
          source=B['source'],shoreline_source=C['shoreline']['source'],
          bbox_wgs84=[list(INV.transform(*lake25.bounds[:2])),list(INV.transform(*lake25.bounds[2:]))])
json.dump(meta,open(OUT+'lake_mesh_meta.json','w'),indent=1)
with open(OUT+'lake_mesh.obj','w') as fo:
  fo.write(f"# {C['name']} bed from {B['source']}, EPSG:25832 metres, z = m {B['height_ref']} (water level {WATER})\n")
  for v in Vt:fo.write(f'v {v[0]:.2f} {v[1]:.2f} {v[2]:.2f}\n')
  for t in F:fo.write(f'f {t[0]+1} {t[1]+1} {t[2]+1}\n')
vis=dict(meta=meta,v=np.round(np.column_stack([Vt[:,0]-origin[0],Vt[:,1]-origin[1],Vt[:,2]]),1).tolist(),f=F.tolist(),
         shore=np.round(np.array(lake25.exterior.coords)-origin,1).tolist(),islands=[np.round(np.array(i.coords)-origin,1).tolist() for i in lake25.interiors],contours=contours)
json.dump(vis,open(OUT+'lake_mesh.json','w'),separators=(',',':'))
print('json MB',round(os.path.getsize(OUT+'lake_mesh.json')/1e6,1),'deepest',round(WATER-Vt[:,2].min(),1),'m')
