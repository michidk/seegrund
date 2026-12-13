"""Stream dtk50.gpkg out of the LDBV zip (HTTP range requests) to source/dtk50.gpkg,
then export every feature of the four DTK50 layers intersecting three WGS84 extents
to GeoJSON in EPSG:25832. Elevations: the line table has a numeric `hoehe` column."""
import os,sqlite3,zipfile,json,hashlib,sys
from inspect_archive import HTTPFile
from shapely import from_wkb
from shapely.geometry import box,mapping
from shapely.ops import transform
from pyproj import Transformer
from pathlib import Path
T=Transformer.from_crs(4326,25832,always_xy=True)
regions={'original':(11.328860,47.928116,11.332161,47.929708),'expanded':(11.32886,47.9278,11.33400,47.9310),'context':(11.315,47.915,11.345,47.945)}
GPKG=Path('source/dtk50.gpkg');EXPECT=3024846848
if not (GPKG.exists() and GPKG.stat().st_size==EXPECT):
 with zipfile.ZipFile(HTTPFile()) as z:
  for name in z.namelist():
   if name.endswith('Liesmich.txt') or 'Datenformat' in name or 'Datenaktual' in name or 'nderungslog' in name:
    Path('source',name.split('/')[-1]).write_bytes(z.read(name))
  h=hashlib.sha256();count=0
  with z.open('DTK50_Vektor_QGIS/Geopackage/dtk50.gpkg') as src,open(GPKG,'wb') as dst:
   while b:=src.read(32*1024*1024):
    dst.write(b);h.update(b);count+=len(b)
    if count%(256*1024*1024)<32*1024*1024:print('Extracted MiB',count//1048576,flush=True)
  print('sha256',h.hexdigest(),flush=True);Path('source/gpkg-sha256.txt').write_text(h.hexdigest())
c=sqlite3.connect(f'file:{GPKG}?mode=ro&immutable=1',uri=True);c.row_factory=sqlite3.Row
meta={}
for table in ['gpkg_contents','gpkg_geometry_columns','gpkg_spatial_ref_sys']:
 meta[table]=[dict(r) for r in c.execute('SELECT * FROM '+table)]
def gpkg_geom(g):
 env=(g[3]>>1)&7;offset=8+{0:0,1:32,2:48,3:48,4:64}[env];return from_wkb(g[offset:])
for layer in ['dtk50_linie','dtk50_text','dtk50_flaeche','dtk50_punkt']:
 meta[layer]=[dict(r) for r in c.execute('PRAGMA table_info('+layer+')')]
 geom=next(r['column_name'] for r in meta['gpkg_geometry_columns'] if r['table_name']==layer)
 for region,bounds in regions.items():
  bbox=transform(T.transform,box(*bounds).segmentize(0.00005));a,b,d,e=bbox.bounds
  sql=f'SELECT t.* FROM {layer} t JOIN rtree_{layer}_{geom} r ON t.id=r.id WHERE r.maxx>=? AND r.minx<=? AND r.maxy>=? AND r.miny<=?'
  features=[]
  for row in c.execute(sql,(a,d,b,e)):
   props=dict(row);shape=gpkg_geom(props.pop(geom))
   if not shape.intersects(bbox):continue
   props['_has_z']=shape.has_z
   features.append(dict(type='Feature',id=props['id'],properties=props,geometry=mapping(shape)))
  Path(f'source/{region}-{layer}.geojson').write_text(json.dumps(dict(type='FeatureCollection',crs={'type':'name','properties':{'name':'EPSG:25832'}},features=features)))
  print(region,layer,len(features),flush=True)
# Lake-wide statistics for the verdict on extending to the whole lake
lake=transform(T.transform,box(11.22,47.78,11.42,48.02));a,b,d,e=lake.bounds
rows=c.execute("SELECT klasse,count(*) n,min(hoehe) lo,max(hoehe) hi,sum(hoehe is null) nulls FROM dtk50_linie t JOIN rtree_dtk50_linie_geom r ON t.id=r.id WHERE r.maxx>=? AND r.minx<=? AND r.maxy>=? AND r.miny<=? AND klasse LIKE 'Hoehenlinie%Gewaesser%' GROUP BY klasse",(a,d,b,e)).fetchall()
meta['lake_bbox_water_contours']=[dict(r) for r in rows];print(meta['lake_bbox_water_contours'])
Path('source/schema.json').write_text(json.dumps(meta,indent=2))
