"""Generate the viewer from viewer_template.html (one page, three views):
index.html fetches lake_mesh.json / terrain.bin / tex/ next to it; lake_embed.html carries a decimated mesh, 60 m terrain and a small JPEG inline."""
import json,base64,numpy as np
from scipy.spatial import Delaunay
from shapely.geometry import LineString,Point,Polygon
from shapely.prepared import prep
from pyproj import Transformer
import sys;C=json.load(open(sys.argv[1]));OUT='output/'+C['slug']+'/';POIS=open(OUT+'pois.json').read();D=json.load(open(OUT+'lake_mesh.json'));o=D['meta']['origin'];W=C['water_level_nhn']
# decimated mesh (same keep rules as build_lake_mesh.py)
pts=[];z=[]
for c in D['contours']:
  g=LineString(c['xy']).simplify(4)
  if g.length==0:continue  # a tiny closed contour collapses when simplified
  for x,y in g.segmentize(18).coords:pts.append((x,y));z.append(c['h'])
for x,y in Polygon(D['shore']).exterior.simplify(4).segmentize(18).coords:pts.append((x,y));z.append(W)
pts=np.array(pts);z=np.array(z);tri=Delaunay(pts).simplices;zt=z[tri];rng=zt.max(1)-zt.min(1)
P=prep(Polygon(D['shore']));ok=np.array([P.contains(Point(*p)) for p in pts[tri].mean(1)])
keep=tri[ok];used=np.unique(keep);remap=-np.ones(len(pts),int);remap[used]=np.arange(len(used))
Vd=np.column_stack([pts[used],z[used]]);Fd=remap[keep]
meta=dict(D['meta']);meta.update(overspan_faces=0,vertices=int(len(Vd)),faces=int(len(Fd)),flat_faces=int((rng[ok]==0).sum()),inferred_faces=int((zt[ok].max(1)==W).sum()),densify_m=18,note='decimated copy for inline viewing; full mesh in lake_mesh.obj / lake_mesh.json')
shore=np.array(LineString(D['shore']).simplify(6).coords)
mesh_blob=json.dumps(dict(meta=meta,v=np.round(Vd,0).astype(int).tolist(),f=Fd.tolist(),shore=np.round(shore,0).astype(int).tolist(),contours=[dict(h=c['h'],xy=np.round(np.array(LineString(c['xy']).simplify(8).coords),0).astype(int).tolist()) for c in D['contours']]),separators=(',',':'))
terrain_blob=open(OUT+'terrain_embed.json').read()
jpg_uri='data:image/jpeg;base64,'+base64.b64encode(open(OUT+'terrain_embed.jpg','rb').read()).decode()
tex_embed="{url:'"+jpg_uri+"'}"
TX=json.load(open(OUT+'terrain_texture_meta.json'));tex_full=json.dumps(dict(url='tex/{c}_{r}.jpg',mask='tex/{c}_{r}m.png',tile_m=TX['tile_m']))
tex_embed=tex_embed[:-1]+",w:%r,h:%r,mask:"%(TX['extent_25832'][2]-TX['extent_25832'][0],TX['extent_25832'][3]-TX['extent_25832'][1])+"'data:image/png;base64,"+base64.b64encode(open(OUT+'terrain_embed_m.png','rb').read()).decode()+"'}"
loc=lambda ext:[ext[0]-o[0],ext[1]-o[1],ext[2]-o[0],ext[3]-o[1]]
wat_full=json.dumps(dict(url='water.jpg',ext=loc(TX['water_extent_25832'])))
wat_embed=json.dumps(dict(url=jpg_uri,ext=loc(TX['extent_25832'])))
load_full="(async()=>{const T=await (await fetch('terrain.json')).json();T.z=new Int16Array(await (await fetch(T.z_file)).arrayBuffer());return T;})()"
js=open('terrain.js').read()
css=open('ui.css').read();tpl=lambda f:open(f).read().replace('__UI_CSS__',css).replace('__NAME__',C['name']).replace('__LEVEL__',str(W)).replace('__SLUG__',C['slug'])
T=Transformer.from_crs(4326,25832,always_xy=True)
start={k:[T.transform(s['lon'],s['lat'])[0]-o[0]+s.get('offset_e_m',0),T.transform(s['lon'],s['lat'])[1]-o[1],s['heading_deg'],s['label']] for k,s in C.get('sites',{}).items()}
buttons=''.join(f'<button class="chip" data-p="{k}">{s[3]}</button>' for k,s in start.items())
# app.json: what the Babylon app in app/ needs besides the mesh, terrain and POI files
# photos are not shipped: the app fetches them from the orthophoto WMS (CORS open), tiles by filling in {bbox} (EPSG:25832)
I=C['imagery'];getmap=lambda bbox,w,h:I['wms']+f"?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS={I['layer']}&STYLES=&SRS={C['crs']}&FORMAT=image/jpeg&WIDTH={w}&HEIGHT={h}&BBOX={bbox}"
wb=TX['water_extent_25832'];wr=I.get('m_per_px_water',4)
json.dump(dict(name=C['name'],slug=C['slug'],water_level_nhn=W,sites=start,tile_m=TX['tile_m'],photo=getmap('{bbox}',TX['px'],TX['px']),
  water=dict(url=getmap(','.join(map(str,wb)),round((wb[2]-wb[0])/wr),round((wb[3]-wb[1])/wr)),ext=loc(wb))),open(OUT+'app.json','w'),ensure_ascii=False)
page=tpl('viewer_template.html').replace('__TERRAIN_JS__',js).replace('__START__',json.dumps(start)).replace('__SITE_BUTTONS__',buttons)
# index.html: one page with all three views (?view=orbit|fp|dive), data fetched next to it
full=page.replace('__WATER__',wat_full).replace('__POIS__',"await (await fetch('pois.json')).json()").replace('__DATA__','await (await fetch("lake_mesh.json")).json()').replace('__TERRAIN__','await '+load_full).replace('__TEXTURE__',tex_full).replace('__H__','100vh')
assert '<script>\nfunction addTerrain' in full
full=full.replace('<script>\nfunction addTerrain','<script type="module">\nfunction addTerrain').replace('<style>','<style>html,body{margin:0;background:#061427}')
open(OUT+'index.html','w').write(full)
# lake_embed.html: self-contained copy with decimated data
open(OUT+'lake_embed.html','w').write(page.replace('__WATER__',wat_embed).replace('__POIS__',POIS).replace('__DATA__',mesh_blob).replace('__TERRAIN__',terrain_blob).replace('__TEXTURE__',tex_embed).replace('__H__','100vh'))
# old page names forward to the matching view
stub='<!doctype html><meta charset="utf-8"><title>Lake viewer</title><script>const q=new URLSearchParams(location.search);if(!q.get("view"))q.set("view",%s);location.replace("%s?"+q)</script>'
for old,view,to in (('lake_viewer.html','"orbit"','index.html'),('lake_dive.html','q.get("mode")==="fly"?"fp":"dive"','index.html'),('lake_viewer_embed.html','"orbit"','lake_embed.html'),('lake_dive_embed.html','"dive"','lake_embed.html')):
  open(OUT+old,'w').write(stub%(view,to))
print('pages written; embed mesh',len(Vd),'verts',len(Fd),'faces')

# site root: the list of built lakes for the selector, and redirects so old root links keep working
import glob,os
def outline(slug):
  """Loading-screen drawing: the shoreline (islands included) and four depth contours, simplified, as SVG paths in a
  -46..46 box, north up. Only a few kB, so the loader can show the lake before its data arrives."""
  from shapely.geometry import LineString
  M=json.load(open('output/'+slug+'/lake_mesh.json'));sh=M['shore'];xs=[q[0] for q in sh];ys=[q[1] for q in sh]
  cx,cy=(min(xs)+max(xs))/2,(min(ys)+max(ys))/2;k=92/max(max(xs)-min(xs),max(ys)-min(ys));tol=.5/k  # ~1 px at 220 px
  def path(pts,close):
    g=LineString(pts).simplify(tol);c=[f'{(x-cx)*k:.1f} {(cy-y)*k:.1f}' for x,y in g.coords]
    return 'M'+'L'.join(c)+('Z' if close else '') if len(c)>1 else ''
  hs=sorted({c['h'] for c in M['contours']},reverse=True);pick=[hs[round(i*(len(hs)-1)/4)] for i in (1,2,3,4)] if len(hs)>3 else hs
  return dict(shore=''.join(path(r,True) for r in [sh,*M.get('islands',[])]),
              depth=[''.join(path(c['xy'],False) for c in M['contours'] if c['h']==h) for h in pick]),M
def facts(M):
  """Picker card facts: the deepest contour below the water level (not the true deepest point) and the water area."""
  w=M['meta']['water_level_nhn'];a=Polygon(M['shore']).area-sum(Polygon(i).area for i in M.get('islands',[]))
  if M['meta'].get('measured'):return dict(deepest=round(w-min(v[2] for v in M['v'])),area_km2=round(a/1e6,1))  # survey grid: the true deepest point
  return dict(deepest=round(w-min(c['h'] for c in M['contours'])) if M['contours'] else None,area_km2=round(a/1e6,1))
lakes=[]
for f in sorted(glob.glob('lakes/*.json')):
  L=json.load(open(f))
  if os.path.exists('output/'+L['slug']+'/index.html'):o,M=outline(L['slug']);lakes.append(dict(slug=L['slug'],name=L['name'],outline=o,**facts(M)))
json.dump(lakes,open('output/lakes.json','w'),ensure_ascii=False)
# the root opens the Babylon app (app/, built by `bun run build`); the old root viewer link forwards to its orbit view
for page in ('index.html','lake_viewer.html'):
  open('output/'+page,'w').write('<!doctype html><meta charset="utf-8"><title>Seegrund</title><script>location.replace("app/"+location.search)</script>')
print('lakes',[l['slug'] for l in lakes])
