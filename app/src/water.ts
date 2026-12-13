import { Color3, Effect, Mesh, MirrorTexture, Plane, Scene, ShaderMaterial, StandardMaterial, Texture, Vector2, Vector3, VertexData, type AbstractMesh } from "@babylonjs/core";
import { QUALITY } from "./quality";
import earcut from "earcut";
import type { Lake } from "./data";

export type WaterMode = "map" | "above" | "below";

export interface Water {
  mesh: Mesh;
  /** map: the orthophoto as a flat sheet (orbit). above and below: the rippled surface seen from either side. */
  setMode(mode: WaterMode): void;
  /** What the surface mirrors: the sky and the land. */
  reflect(...meshes: AbstractMesh[]): void;
  update(time: number, fogColor: Color3, fogDensity: number): void;
}

// One shader for both sides of the surface. Ripples are fourteen wave trains, 9 m down to 0.7 m, at deep-water speed with
// sharpened crests, each dragging the next so the pattern is irregular; short ones fade with distance so they do not alias.
// Each train's strength varies in ~100 m patches (gusts), and fine non-periodic noise ripples ride on top close by.
// Directions step by the golden angle, and a slow warp of 150 to 500 m bends every crest line, so no train repeats in
// straight stripes towards the horizon.
// From above: the mirrored land and sky (Fresnel-weighted, wobbled by the ripples), sun glints, and the bed showing through
// what is not reflected. Close by the bed shows clearly (its own shader dims it by depth); the water body closes over it
// within ~100 m, so the shallows at your feet are not drawn as dark as open water. From below: sky inside Snell's window (about 48 degrees from straight up), mirrored deep water
// outside. Output is linear; the post-process pipeline applies tone mapping and gamma.
const VERTEX = `precision highp float;attribute vec3 position;uniform mat4 world;uniform mat4 viewProjection;varying vec3 vW;
void main(){vec4 p=world*vec4(position,1.);vW=p.xyz;gl_Position=viewProjection*p;}`;
const FRAGMENT = `precision highp float;varying vec3 vW;uniform vec3 cameraPosition;uniform vec3 sunDir;uniform vec3 fogColor;uniform float fogDensity;uniform float time;
uniform vec2 screen;uniform sampler2D mirror;
float hash(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vnoise(p);p=mat2(.8,.6,-.6,.8)*p*2.03;a*=.5;}return s;}
vec2 ripple(vec2 p,float dist){vec2 g=vec2(0.),p0=p;float l=9.,a=.7;
  p+=vec2(sin(p.y*.021+time*.07)+sin(p.x*.013-time*.05),sin(p.x*.017+time*.06)+sin(p.y*.029-time*.04))*4.;
  for(int i=0;i<14;i++){vec2 d=vec2(sin(a),cos(a));float k=6.2832/l,x=dot(d,p)*k+time*sqrt(9.81*k),w=exp(sin(x)-1.)*cos(x)*min(1.,l*30./dist);
    w*=.25+1.5*vnoise(p0*.008+vec2(float(i)*7.3,time*.01));g+=d*w*.07;p+=d*w*l*.06;l*=.82;a+=2.39996;}
  vec2 q=p0*.4+time*vec2(.35,.22);const float e=.2;
  g+=vec2(fbm(q+vec2(e,0.))-fbm(q-vec2(e,0.)),fbm(q+vec2(0.,e))-fbm(q-vec2(0.,e)))/(2.*e)*.05*min(1.,40./dist);return g;}
void main(){vec3 v=cameraPosition-vW;float dist=length(v);v/=dist;vec2 g=ripple(vW.xz,dist);
  vec3 fogLin=pow(fogColor,vec3(2.2));float fog=1.-exp(-dist*dist*fogDensity*fogDensity);
  if(cameraPosition.y>=0.){vec3 n=normalize(vec3(-g.x,1.,-g.y));float fr=.04+.96*pow(1.-max(dot(n,v),0.),5.);
    vec3 refl=texture2D(mirror,clamp(gl_FragCoord.xy/screen+g*vec2(.25,.5),.002,.998)).rgb;
    vec3 r=reflect(-v,n);r.y=abs(r.y);float s=max(dot(r,sunDir),0.);
    float op=1.-exp(-dist/60.),a=max(fr+(1.-fr)*op,fog);
    vec3 col=(refl*fr+vec3(.01,.07,.09)*(1.-fr)*op)/max(a,1e-3)+vec3(1.,.95,.8)*(pow(s,400.)*4.+pow(s,40.)*.15);
    gl_FragColor=vec4(mix(col,fogLin,fog),a);
  }else{float win=smoothstep(.58,.72,-v.y+dot(g,v.xz)*1.5);
    vec3 col=mix(fogColor*1.3,vec3(.65,.88,1.)*(1.+dot(g,sunDir.xz)*3.),win);
    gl_FragColor=vec4(mix(pow(col,vec3(2.2)),fogLin,fog),.92);}}`;

export function createWater(scene: Scene, lake: Lake, sunDir: Vector3): Water {
  const D = lake.mesh, rings = [D.shore, ...(D.islands || [])];
  const flat: number[] = [], holes: number[] = [];
  for (const [n, ring] of rings.entries()) {
    if (n) holes.push(flat.length / 2);
    for (const q of ring) flat.push(q[0], q[1]);
  }
  const ext = lake.info.water.ext, count = flat.length / 2;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = flat[2 * i], n = flat[2 * i + 1];
    positions.set([x, 0, n], 3 * i);
    normals[3 * i + 1] = 1;
    uvs.set([(x - ext[0]) / (ext[2] - ext[0]), (n - ext[1]) / (ext[3] - ext[1])], 2 * i); // orthophoto
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.indices = earcut(flat, holes, 2);
  const mesh = new Mesh("water", scene);
  vd.applyToMesh(mesh);
  mesh.isPickable = false;

  const map = new StandardMaterial("water-map", scene);
  const photo = new Texture(lake.info.water.url, scene);
  map.emissiveTexture = photo;
  map.disableLighting = true;
  map.alpha = 0.5;
  map.backFaceCulling = false;
  map.disableDepthWrite = true;

  // what the surface mirrors: rendered once more from below the water plane, only while the eye is above it
  const mirror = new MirrorTexture("water-mirror", QUALITY.mirror, scene, true);
  mirror.mirrorPlane = new Plane(0, -1, 0, 0);
  mirror.renderList = [];
  Effect.ShadersStore.lakeWaterVertexShader = VERTEX;
  Effect.ShadersStore.lakeWaterFragmentShader = FRAGMENT;
  const surface = new ShaderMaterial("water-surface", scene, "lakeWater", {
    attributes: ["position"],
    uniforms: ["world", "viewProjection", "cameraPosition", "sunDir", "fogColor", "fogDensity", "time", "screen"],
    samplers: ["mirror"],
    needAlphaBlending: true,
  });
  surface.backFaceCulling = false;
  surface.setVector3("sunDir", sunDir);
  surface.setTexture("mirror", mirror);
  const mirrorOn = (on: boolean) => {
    const targets = scene.customRenderTargets, i = targets.indexOf(mirror);
    if (on && i < 0) targets.push(mirror);
    else if (!on && i >= 0) targets.splice(i, 1);
  };

  return {
    mesh,
    setMode(mode) {
      const m = mode === "map" ? map : surface;
      if (mesh.material !== m) mesh.material = m;
      mesh.position.y = mode === "map" ? 0.5 : 0;
      mirrorOn(mode === "above" && mesh.isEnabled());
    },
    reflect: (...meshes) => void mirror.renderList!.push(...meshes),
    update(time, fogColor, fogDensity) {
      const engine = scene.getEngine();
      surface.setFloat("time", time);
      surface.setColor3("fogColor", fogColor);
      surface.setFloat("fogDensity", fogDensity);
      surface.setVector2("screen", new Vector2(engine.getRenderWidth(), engine.getRenderHeight()));
    },
  };
}
