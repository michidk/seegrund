import {
  Color3, Material, MaterialPluginBase, Mesh, MeshBuilder, Scene, StandardMaterial, Texture, TransformNode, Vector3, VertexData,
  type AbstractEngine, type MaterialDefines, type SubMesh, type UniformBuffer,
} from "@babylonjs/core";
import type { Lake } from "./data";
import type { Ground } from "./ground";

/** Values the bed shader reads every frame; set by the scene loop. */
export const bedFx = { time: 0, caustics: 0, exaggeration: 1, torch: 0 };

// depth colours, shallow to deep
const RAMP = [[0.97, 0.98, 1], [0.42, 0.68, 0.84], [0.13, 0.44, 0.71], [0.03, 0.19, 0.42], [0.01, 0.06, 0.16]];

/**
 * Adds to the standard material: the orthophoto blended over the depth colours (planar, from world position),
 * an optional tint that marks a data-quality class, and moving caustics that fade with true depth.
 */
class BedPlugin extends MaterialPluginBase {
  mul = new Color3(1, 1, 1);
  add = new Color3(0, 0, 0);

  constructor(
    material: Material,
    private photo: Texture,
    private rect: number[],
  ) {
    super(material, "Bed", 200, { BED: false });
    this._enable(true);
  }
  getClassName() { return "BedPlugin"; }
  prepareDefines(defines: MaterialDefines) { defines.BED = true; }
  isReadyForSubMesh() { return this.photo.isReady(); }
  getSamplers(samplers: string[]) { samplers.push("bedPhoto"); }
  getUniforms() {
    return {
      ubo: [
        { name: "bedRect", size: 4, type: "vec4" },
        { name: "bedFx", size: 4, type: "vec4" },
        { name: "bedMul", size: 3, type: "vec3" },
        { name: "bedAdd", size: 3, type: "vec3" },
      ],
      fragment: "uniform vec4 bedRect;uniform vec4 bedFx;uniform vec3 bedMul;uniform vec3 bedAdd;",
    };
  }
  bindForSubMesh(ubo: UniformBuffer, _scene: Scene, _engine: AbstractEngine, _subMesh: SubMesh) {
    const r = this.rect;
    ubo.updateFloat4("bedRect", r[0], r[1], 1 / (r[2] - r[0]), 1 / (r[3] - r[1]));
    ubo.updateFloat4("bedFx", bedFx.time, bedFx.caustics, bedFx.exaggeration, bedFx.torch);
    ubo.updateColor3("bedMul", this.mul);
    ubo.updateColor3("bedAdd", this.add);
    ubo.setTexture("bedPhoto", this.photo);
  }
  getCustomCode(shaderType: string) {
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `uniform sampler2D bedPhoto;
float bedCaustic(vec2 p,float t){p=mod(p*6.2832,6.2832)-250.;vec2 i=p;float c=1.;
  for(int n=0;n<4;n++){float s=t*.5*(1.-3.5/float(n+1));i=p+vec2(cos(s-i.x)+sin(s+i.y),sin(s-i.y)+cos(s+i.x));c+=1./length(vec2(p.x/(sin(i.x+s)/.005),p.y/(cos(i.y+s)/.005)));}
  return pow(abs(1.17-pow(c/4.,1.4)),8.);}`,
      // the default would multiply the photo in; mix instead so the depth shading stays readable. Outside the map view
      // (caustics on) the blue depth colours give way to a neutral silt, so the water alone tints the bed.
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `baseColor.rgb=min(mix(mix(baseColor.rgb,vec3(.45,.42,.34),bedFx.y),texture2D(bedPhoto,(vPositionW.xz-bedRect.xy)*bedRect.zw).rgb,.45)*bedMul+bedAdd,1.);`,
      CUSTOM_FRAGMENT_BEFORE_FOG: `if(bedFx.y>0.&&vPositionW.y<0.){float d=-vPositionW.y/bedFx.z;
  color.rgb+=vec3(.55,.75,.7)*bedCaustic(vPositionW.xz/5.,bedFx.x)*exp(-d/9.)*min(1.,d*2.)*min(1.,40./distance(vEyePosition.xyz,vPositionW))*.6*bedFx.y;}
// Water filters colour: red is gone within a few metres, blue fades a little faster than green, as in the greenish
// pre-Alpine lakes (overall dimming is the lights' job).
// The light travels down to the bed (unless the torch lights it from close by) and then to the eye, if the eye is in water.
if(bedFx.y>0.&&vPositionW.y<0.){float d=-vPositionW.y/bedFx.z,dist=distance(vEyePosition.xyz,vPositionW);
  float path=d*(1.-bedFx.w*exp(-dist/10.))+dist*min(1.,-vPositionW.y/max(vEyePosition.y-vPositionW.y,1e-3));
  color.rgb*=exp(-vec3(.27,.035,.05)*path);}`,
    };
  }
}

export interface Bed {
  /** Everything that vertical exaggeration scales: bed, contour lines and the land. */
  root: TransformNode;
  meshes: Mesh[];
  lines: Mesh;
  showFlat(on: boolean): void;
  showInferred(on: boolean): void;
}

export function createBed(scene: Scene, lake: Lake, ground: Ground): Bed {
  const D = lake.mesh, W = D.meta.water_level_nhn, V = D.v, F = D.f;
  const root = new TransformNode("exaggerated", scene);
  const dMax = W - Math.min(...D.meta.contour_levels);
  const colors = new Float32Array(V.length * 4);
  for (let i = 0; i < V.length; i++) {
    const t = Math.max(0, Math.min(1, (W - V[i][2]) / dMax)), k = Math.min(3, Math.floor(t * 4)), f = t * 4 - k;
    for (let c = 0; c < 3; c++) colors[4 * i + c] = RAMP[k][c] + (RAMP[k + 1][c] - RAMP[k][c]) * f;
    colors[4 * i + 3] = 1;
  }

  // one mesh per data-quality class, so each can be tinted on its own
  const groups: number[][] = [[], [], []];
  for (let n = 0; n < F.length; n++) groups[ground.faceClass[n]].push(F[n][0], F[n][1], F[n][2]);

  const photo = new Texture(lake.info.water.url, scene);
  const plugins: BedPlugin[] = [];
  const meshes = groups.map((indices, g) => {
    const mesh = new Mesh(["bed", "bed-flat", "bed-inferred"][g], scene);
    const normals: number[] = [];
    VertexData.ComputeNormals(ground.pos, indices, normals);
    const vd = new VertexData();
    vd.positions = ground.pos;
    vd.indices = indices;
    vd.normals = normals;
    vd.colors = colors;
    vd.applyToMesh(mesh);
    const mat = new StandardMaterial(mesh.name, scene);
    mat.specularColor = Color3.Black();
    mat.backFaceCulling = false;
    mat.twoSidedLighting = true;
    plugins.push(new BedPlugin(mat, photo, lake.info.water.ext));
    mesh.material = mat;
    mesh.parent = root;
    mesh.isPickable = false;
    return mesh;
  });

  const lines = MeshBuilder.CreateLineSystem("contours", { lines: D.contours.map((c) => c.xy.map((q) => new Vector3(q[0], c.h - W + 0.15, q[1]))) }, scene);
  lines.color = new Color3(0.75, 0.9, 1);
  lines.alpha = 0.45;
  lines.parent = root;
  lines.isPickable = false;

  const rings = [D.shore, ...(D.islands || [])].map((r) => [...r, r[0]].map((q) => new Vector3(q[0], 0.05, q[1])));
  const shore = MeshBuilder.CreateLineSystem("shore", { lines: rings }, scene);
  shore.color = Color3.White();
  shore.isPickable = false;

  const tint = (p: BedPlugin, on: boolean, mul: number[], add: number[]) => {
    p.mul.fromArray(on ? mul : [1, 1, 1]);
    p.add.fromArray(on ? add : [0, 0, 0]);
  };
  return {
    root, meshes, lines,
    showFlat: (on) => tint(plugins[1], on, [1, 0.75, 0.75], [0.35, 0, 0]),
    showInferred: (on) => tint(plugins[2], on, [1, 1, 0.7], [0.08, 0.08, 0]),
  };
}
