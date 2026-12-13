function addTerrain(T,parent,W,tex){const nd=T.nodata===undefined?null:T.nodata,sc=T.z_scale||1,z=T.z,nul=v=>v===null||v===nd;
  const tm=tex&&tex.tile_m?tex.tile_m:T.nx*T.dx*2,cells=Math.max(1,Math.round(tm/T.dx)),group=new THREE.Group();group.name='terrain';
  for(let ty=0,j0=0;j0<T.ny-1;ty++,j0+=cells)for(let tx=0,i0=0;i0<T.nx-1;tx++,i0+=cells){
    const i1=Math.min(T.nx-1,i0+cells),j1=Math.min(T.ny-1,j0+cells);
    // level of detail: tiles touching the lake keep every cell, tiles entirely on land use every lod-th cell
    let touch=false;for(let j=j0;j<=j1&&!touch;j++)for(let i=i0;i<=i1;i++)if(nul(z[j*T.nx+i])){touch=true;break;}
    const s=touch?1:(T.lod||4),w=Math.floor((i1-i0)/s)+1,h=Math.floor((j1-j0)/s)+1,n=w*h,pos=new Float32Array(n*3),uv=new Float32Array(n*2),idx=[];
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){const k=j*w+i,gi=i0+i*s,gj=j0+j*s,v=z[gj*T.nx+gi];pos[3*k]=T.x0+gi*T.dx;pos[3*k+1]=(nul(v)?W:v*sc)-W;pos[3*k+2]=-(T.y0+gj*T.dx);
      if(tex&&!tex.tile_m){uv[2*k]=gi*T.dx/tex.w;uv[2*k+1]=gj*T.dx/tex.h;}else{uv[2*k]=(gi-tx*cells)/cells;uv[2*k+1]=(gj-ty*cells)/cells;}}  // one image over the whole grid, or one per tile
    for(let j=0;j<h-1;j++)for(let i=0;i<w-1;i++){const a=j*w+i,b=a+1,c=a+w,d=c+1,gi=i0+i*s,gj=j0+j*s,q=[gj*T.nx+gi,gj*T.nx+gi+s,(gj+s)*T.nx+gi,(gj+s)*T.nx+gi+s];
      idx.push(a,c,b,b,c,d);}  // lake cells stay in the mesh at water level; the land mask cuts them at the vector shoreline
    if(!idx.length)continue;
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('uv',new THREE.BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();
    const tile=u=>tex.tile_m?u.replace('{c}',tx).replace('{r}',ty):u,ld=new THREE.TextureLoader();
    // the mask must not be mipmapped: at flat viewing angles a blurred mip moves the alpha-test edge metres away from the shoreline
    // a failed download is retried twice; a mask that still fails is dropped so the tile shows uncut instead of vanishing
    const get=(u,fail,n=0)=>{const t=ld.load(u,undefined,undefined,()=>{if(n<2)setTimeout(()=>{const im=new Image();im.crossOrigin='anonymous';im.onload=()=>{t.image=im;t.needsUpdate=true;};im.onerror=()=>fail&&fail();im.src=u+(u.startsWith('data:')?'':'?r='+(n+1));},800*(n+1));else fail&&fail();});return t;};
    let mat;const img=tex&&get(tile(tex.url)),msk=tex&&tex.mask?get(tile(tex.mask),()=>{mat.alphaMap=null;mat.alphaTest=0;mat.needsUpdate=true;}):null;if(img)img.anisotropy=8;if(msk){msk.generateMipmaps=false;msk.minFilter=THREE.LinearFilter;}
    // polygonOffset: the land overlaps the lake by a mask pixel at water level; push it back so the water surface wins there
    mat=tex?new THREE.MeshLambertMaterial({map:img,alphaMap:msk,alphaTest:msk?0.5:0,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:2}):new THREE.MeshLambertMaterial({color:0x5a7a4a,side:THREE.DoubleSide});
    const m=new THREE.Mesh(g,mat);m.name='terrain';group.add(m);}
  parent.add(group);return group;}

// OSM points of interest as small billboard sprites (Tabler icon + name) dropped onto whatever `ground` the raycast hits.
function addPois(P,parent,ground){
  const g=new THREE.Group();g.name='pois';const ray=new THREE.Raycaster(),down=new THREE.Vector3(0,-1,0),imgs={};
  for(const p of P){const c=document.createElement('canvas');c.width=512;c.height=64;const x=c.getContext('2d');
    x.font='26px system-ui,sans-serif';x.textBaseline='middle';x.fillStyle='rgba(6,20,39,.6)';x.fillRect(56,10,x.measureText(p.name).width+16,44);x.fillStyle='#fff';x.fillText(p.name,64,32);
    const tex=new THREE.CanvasTexture(c);const im=imgs[p.icon]||(imgs[p.icon]=Object.assign(new Image(),{src:'icons/'+p.icon+'.svg'}));
    const draw=()=>{x.drawImage(im,4,8,48,48);tex.needsUpdate=true;};if(im.complete&&im.naturalWidth)draw();else im.addEventListener('load',draw);
    ray.set(new THREE.Vector3(p.x,2000,-p.y),down);let h=[];for(const o of ground){h=ray.intersectObject(o,true);if(h.length)break;}const y=h.length?h[0].point.y:0;  // ground in priority order: bed before land
    const s=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,opacity:0.9,depthTest:false,sizeAttenuation:false}));
    s.scale.set(0.16,0.02,1);s.center.set(0.03,0.5);s.position.set(p.x,y+2,-p.y);s.userData={...p,groundY:y};g.add(s);}
  parent.add(g);return g;}
function showPois(g,places,dive){for(const s of g.children)s.visible=s.userData.icon==='scuba-mask'?dive:places;}

// Water surface: the DTK50 lake polygon (islands as holes) at water level, orthophoto draped with planar UVs from wt.ext (local metres).
function addWater(D,parent,wt,opacity){
  const V2=q=>new THREE.Vector2(q[0],q[1]);const shape=new THREE.Shape(D.shore.map(V2));for(const i of D.islands||[])shape.holes.push(new THREE.Path(i.map(V2)));
  const t=new THREE.TextureLoader().load(wt.url),w=wt.ext[2]-wt.ext[0],h=wt.ext[3]-wt.ext[1];t.repeat.set(1/w,1/h);t.offset.set(-wt.ext[0]/w,-wt.ext[1]/h);
  const m=new THREE.Mesh(new THREE.ShapeGeometry(shape),new THREE.MeshBasicMaterial({map:t,transparent:true,opacity,side:THREE.DoubleSide,depthWrite:false}));
  m.rotation.x=-Math.PI/2;m.name='water';parent.add(m);return m;}

// Depth labels along the contour lines, one every `every` metres of line length; y re-seated by the caller on exaggeration.
function addDepthLabels(D,W,parent,every){
  const g=new THREE.Group();g.name='depths';const tex={};
  for(const c of D.contours){const d=(W-c.h).toFixed(0)+' m';
    if(!tex[d]){const cv=document.createElement('canvas');cv.width=160;cv.height=48;const x=cv.getContext('2d');x.font='bold 30px system-ui,sans-serif';x.textAlign='center';x.textBaseline='middle';
      x.fillStyle='rgba(6,20,39,.55)';x.fillRect(0,0,160,48);x.fillStyle='#dff3ff';x.fillText(d,80,24);tex[d]=new THREE.CanvasTexture(cv);}
    let acc=every/2,prev=null;
    for(const q of c.xy){if(prev){acc+=Math.hypot(q[0]-prev[0],q[1]-prev[1]);if(acc>=every){acc=0;
      const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex[d],transparent:true,opacity:0.85,depthTest:false,sizeAttenuation:false}));
      sp.scale.set(0.05,0.015,1);sp.position.set(q[0],c.h-W+1,-q[1]);sp.userData={groundY:c.h-W};g.add(sp);}}prev=q;}}
  parent.add(g);return g;}

// Lake selector: lists the lakes built by the pipeline (../lakes.json) and switches to the same view of another lake.
// Pages opened without that file (the inline pages) hide the selector.
function lakeSelect(sel,slug){fetch('../lakes.json').then(r=>r.json()).then(L=>{for(const l of L)sel.add(new Option(l.name,l.slug,false,l.slug===slug));
  sel.onchange=()=>{location.href='../'+sel.value+'/'+(location.pathname.split('/').pop()||'index.html')+location.search;};}).catch(()=>{sel.closest('.lakesel').hidden=true;});}
// point-in-polygon (ray casting) in local metres, for skipping the invisible land mesh over the lake
function inLake(D,x,y){let c=false;const P=D.shore;for(let i=0,j=P.length-1;i<P.length;j=i++){const a=P[i],b=P[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])c=!c;}return c;}

// Tint the bed with the orthophoto seen from above: blends k of the image colour into the depth colours (planar UVs from wt.ext).
const _tex={};
function drapeBed(geom,mat,wt,k){
  const p=geom.attributes.position,uv=new Float32Array(p.count*2),w=wt.ext[2]-wt.ext[0],h=wt.ext[3]-wt.ext[1];
  for(let i=0;i<p.count;i++){uv[2*i]=(p.getX(i)-wt.ext[0])/w;uv[2*i+1]=(-p.getZ(i)-wt.ext[1])/h;}
  geom.setAttribute('uv',new THREE.BufferAttribute(uv,2));mat.map=_tex[wt.url]||(_tex[wt.url]=new THREE.TextureLoader().load(wt.url));
  // default map handling multiplies; mix instead so depth shading stays readable
  mat.onBeforeCompile=sh=>{sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>','').replace('#include <color_fragment>','#include <color_fragment>\n vec4 tx=mapTexelToLinear(texture2D(map,vUv));diffuseColor.rgb=mix(diffuseColor.rgb,tx.rgb,'+k.toFixed(2)+');');};}
