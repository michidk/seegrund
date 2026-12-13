"""Land terrain around the lake from LDBV DGM5 (5 m grid, DHHN2016 m NHN, CC BY 4.0). Cells inside the
DTK50 lake polygon are set to NoData so the contour TIN shows through; the DGM holds the flat water surface there."""
import json,zipfile,glob,os,subprocess,numpy as np,shapely
from shapely.geometry import Polygon
from pyproj import Transformer
import sys;C=json.load(open(sys.argv[1]));OUT='output/'+C['slug']+'/';TC=C['terrain'];STEP=TC['step_m'];KM=TC['tile_km']*1000
M=json.load(open(OUT+'lake_mesh_meta.json'));T=Transformer.from_crs(4326,25832,always_xy=True)
a,b=T.transform(*M['bbox_wgs84'][0]);d,e=T.transform(*M['bbox_wgs84'][1])  # lake outline bounds, not the search bbox
mg=TC['margin_km']*1000;E0=int((a-mg)//KM*KM);N0=int((b-mg)//KM*KM);E1=int(-(-(d+mg)//KM)*KM);N1=int(-(-(e+mg)//KM)*KM)
NX=(E1-E0)//STEP;NY=(N1-N0)//STEP;os.makedirs('source/dgm5',exist_ok=True)
for ee in range(E0//1000,E1//1000,TC['tile_km']):
  for nn in range(N0//1000,N1//1000,TC['tile_km']):
    f=f'source/dgm5/{ee}_{nn}.zip'
    if not os.path.exists(f) and not os.path.exists(f+'.404'):
      r=subprocess.run(['curl','-s','-m','120','-w','%{http_code}','-o',f+'.part',TC['tile_url'].format(e=ee,n=nn)],capture_output=True,text=True)
      if r.stdout=='200':os.replace(f+'.part',f)
      elif r.stdout=='404':open(f+'.404','w').close();os.remove(f+'.part')  # outside Bavaria: no DGM, the land stays NoData
      else:sys.exit(f'tile {f}: HTTP {r.stdout or r.returncode}')
Z=np.full((NY,NX),np.nan,np.float32)
tiles=[f'source/dgm5/{ee}_{nn}.zip' for ee in range(E0//1000,E1//1000,TC['tile_km']) for nn in range(N0//1000,N1//1000,TC['tile_km'])]
missing=[f for f in tiles if not os.path.exists(f)];print('tiles without DGM (outside Bavaria)',len(missing));tiles=[f for f in tiles if f not in missing]
for f in tiles:
  with zipfile.ZipFile(f) as z:
    a=np.loadtxt(z.open(z.namelist()[0]),dtype=np.float64)
  c=((a[:,0]-E0)//STEP).astype(int);r=((a[:,1]-N0)//STEP).astype(int);Z[r,c]=a[:,2]
Z[Z<-9000]=np.nan;NODGM=np.isnan(Z)  # -9999: no laser scan here (the Austrian part of a border tile)
print('grid',Z.shape,'nan',np.isnan(Z).sum(),'z range',np.nanmin(Z),np.nanmax(Z))
M=json.load(open(OUT+'lake_mesh_meta.json'));o=M['origin']
L=json.load(open(OUT+'lake_mesh.json'));lake=Polygon(L['shore'],L['islands'])  # local coords; islands are holes, i.e. land
xs=E0+STEP*(np.arange(NX)+0.5)-o[0];ys=N0+STEP*(np.arange(NY)+0.5)-o[1]
X,Y=np.meshgrid(xs,ys);inside=shapely.contains_xy(lake,X.ravel(),Y.ravel()).reshape(Z.shape)
print('lake cells blanked',inside.sum(),'mean DGM value over lake',round(float(np.nanmean(Z[inside])),2))
Z[inside]=np.nan
W=M['water_level_nhn'];ND=-32768
# Shore ramp: the land mesh must meet the water exactly at the vector shoreline, where the texture mask cuts it. Land within one
# output cell of the lake is set to water level and blends back to the measured DGM height over shore_ramp_m (default 15 m).
from scipy.ndimage import distance_transform_edt
DIST=distance_transform_edt(~inside)*STEP;RAMP=float(TC.get('shore_ramp_m',15))
def grid(k):
  f=np.clip((DIST-STEP*k)/RAMP,0,1);return (W+(Z-W)*f)[::k,::k]  # lake cells stay NaN
def meta(zs,k):return dict(x0=float(xs[0]),y0=float(ys[0]),dx=STEP*k,nx=int(zs.shape[1]),ny=int(zs.shape[0]),water_level_nhn=W,
    source='LDBV DGM5 (DHHN2016, m NHN), CC BY 4.0 Bayerische Vermessungsverwaltung – www.geodaten.bayern.de; lake polygon blanked; land ramps to water level within one cell + %g m of the shoreline'%RAMP)
k=TC['decimate_full'];zs=grid(k);m=meta(zs,k);m.update(z_file='terrain.bin',z_dtype='int16',z_scale=0.1,nodata=ND,nodata_land=ND+1)
q=np.where(NODGM[::k,::k],ND+1,np.where(np.isnan(zs),ND,np.round(zs*10))).astype('<i2');q.tofile(OUT+'terrain.bin');json.dump(m,open(OUT+'terrain.json','w'));print('terrain',zs.shape,'bin MB',round(q.nbytes/1e6,1))
k=TC['decimate_embed'];zs=grid(k);m=meta(zs,k);m['z']=[None if np.isnan(v) else round(float(v),1) for v in zs.ravel()]
json.dump(m,open(OUT+'terrain_embed.json','w'),separators=(',',':'));print('terrain_embed',zs.shape)
