import "@babylonjs/loaders/glTF";
import { Color3, InstancedMesh, LoadAssetContainerAsync, Matrix, Mesh, PBRMaterial, StandardMaterial, type AssetContainer, type Material, type Node, type Scene } from "@babylonjs/core";
import { DATA_ROOT } from "./data";

/**
 * Sticks & Clay models (output/models/*.glb, copied from assets/models by pipeline.sh). Each entry is one merged template
 * mesh in true metres, centred on x = z = 0 with y kept as authored (ground, waterline or deck top at 0), and disabled:
 * callers clone it and draw the clone with thin instances.
 */
export interface Models {
  /** Trees, the hazel shrub and the reed clump: everything placed as vegetation. */
  trees: Record<"beech" | "spruce" | "pine" | "birch" | "willow" | "alder" | "hazel" | "reed", Mesh>;
  /** the same trees with about 30 % of the triangles (gltfpack, see pipeline.sh), drawn farther away */
  treesLod: Models["trees"];
  bench: Mesh;
  /** Waterline at y = 0. */
  buoy: Mesh;
  flag: Mesh;
  /** Rowing boat lying on the bed, long side along z. */
  wreck: Mesh;
  bollard: Mesh;
  /** The house kit's assembled examples: house 10 m (x) by 12 m (z) with 6 m walls, villa 16 m (x) by 14 m (z) with 9 m walls. */
  house: Mesh;
  villa: Mesh;
  /** The chapel kit's assembled example: nave along z with apse and tower. */
  chapel: Mesh;
  /** The kit's assembled 6 m x 10 m example; long side along z. */
  boathouse: Mesh;
  /** 1 m x 1 m deck slice, top at y = 0. */
  deck: Mesh;
  /** 1 m post, top at y = 0, reaching down. */
  post: Mesh;
  /** Lake-bed decoration, origin at silt level: a boulder about 1.4 m long, a 1.5 m stone cluster, pondweed about
   * 1.8 m tall, a 1.5 m stonewort mat. */
  bed: Record<"boulder" | "stones" | "pondweed" | "stonewort", Mesh>;
  /** 5 m sailing dinghy, bow along z, waterline at y = 0. */
  dinghy: Mesh;
}

/** Merges node (or the whole file) into one mesh with all transforms, including the glTF handedness flip, baked in. */
function part(c: AssetContainer, name: string, node?: string): Mesh {
  const copies: Mesh[] = [];
  const top = c.meshes[0]; // the loader's __root__
  top.computeWorldMatrix(true);
  for (const n of top.getDescendants(false) as Node[]) (n as Mesh).computeWorldMatrix?.(true);
  const from = node ? (top.getDescendants(false).find((n) => n.name === node) as Node | undefined) : top;
  if (!from) throw new Error(`model node ${node} missing`);
  // the loader turns repeated glTF meshes into instances; those become real copies with the instance's transform baked in
  const list = [from, ...from.getDescendants(false)].flatMap((n): Mesh[] => {
    if (n instanceof Mesh) return n.getTotalVertices() > 0 ? [n] : [];
    if (!(n instanceof InstancedMesh)) return [];
    const c = n.sourceMesh.clone(`${n.name}-copy`, null, true, false);
    c.makeGeometryUnique();
    c.parent = null;
    c.position.setAll(0);
    c.rotationQuaternion = null;
    c.rotation.setAll(0);
    c.scaling.setAll(1);
    c.bakeTransformIntoVertices(n.computeWorldMatrix(true));
    c.computeWorldMatrix(true);
    copies.push(c);
    return [c];
  });
  // merging needs the same vertex attributes everywhere (the alder has vertex colours on some parts only)
  const kinds = list.map((x) => x.getVerticesDataKinds()).reduce((a, b) => a.filter((k) => b.includes(k)));
  for (const x of list) for (const k of x.getVerticesDataKinds()) if (!kinds.includes(k)) x.removeVerticesData(k);
  const m = Mesh.MergeMeshes(list, false, true, undefined, false, false)!;
  for (const c of copies) c.dispose(false, false);
  m.name = name;
  // baking the loader's mirroring root (and any mirrored node) leaves the winding of some files reversed, which culls the
  // outside and shows the unlit inside; the normals stay right, so the winding is made to agree with them
  if (!windingMatchesNormals(m)) m.flipFaces(false);
  m.refreshBoundingInfo();
  const { minimum: lo, maximum: hi } = m.getBoundingInfo().boundingBox;
  m.bakeTransformIntoVertices(Matrix.Translation(-(lo.x + hi.x) / 2, 0, -(lo.z + hi.z) / 2));
  m.refreshBoundingInfo();
  m.material = standard(m.material);
  m.isPickable = false;
  m.setEnabled(false); // templates are only cloned, never drawn
  return m;
}

/** True when most triangles wind the way Babylon draws as front faces for their own normals. */
function windingMatchesNormals(m: Mesh): boolean {
  const p = m.getVerticesData("position")!, n = m.getVerticesData("normal")!, ix = m.getIndices()!;
  let vote = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = 3 * ix[t], b = 3 * ix[t + 1], c = 3 * ix[t + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    vote += Math.sign((uy * vz - uz * vy) * n[a] + (uz * vx - ux * vz) * n[a + 1] + (ux * vy - uy * vx) * n[a + 2]);
  }
  return vote >= 0;
}

/**
 * The scene has no environment map, under which glTF PBR materials render almost black; the rest of the scene uses
 * StandardMaterial with the sun and sky lights, so the models do too: same textures, no specular shine.
 */
const converted = new Map<Material, Material>();
function standard(src: Material | null): Material | null {
  if (!(src instanceof PBRMaterial)) return src;
  let m = converted.get(src);
  if (!m) {
    const s = new StandardMaterial(src.name, src.getScene());
    s.diffuseTexture = src.albedoTexture;
    s.diffuseColor = src.albedoColor ?? Color3.White();
    s.bumpTexture = src.bumpTexture;
    s.invertNormalMapX = src.invertNormalMapX;
    s.invertNormalMapY = src.invertNormalMapY;
    s.specularColor = Color3.Black();
    s.backFaceCulling = src.backFaceCulling;
    if (src.albedoTexture?.hasAlpha || src.transparencyMode === PBRMaterial.MATERIAL_ALPHATEST) {
      s.useAlphaFromDiffuseTexture = true;
      s.transparencyMode = StandardMaterial.MATERIAL_ALPHATEST;
      s.alphaCutOff = 0.5;
    }
    converted.set(src, (m = s));
  }
  return m;
}

async function file(scene: Scene, name: string): Promise<AssetContainer> {
  // plain (non-sRGB) texture buffers: StandardMaterial expects colours as stored, while sRGB buffers would hand it linear values
  // and render everything far too dark
  const c = await LoadAssetContainerAsync(`${DATA_ROOT}models/${name}.glb`, scene, { pluginOptions: { gltf: { useSRGBBuffers: false } } });
  c.addAllToScene();
  return c;
}

/** Drops the loaded nodes; the merged templates keep their own geometry and the shared materials and textures. */
function drop(c: AssetContainer) {
  // copies: disposing removes a node from the container's own list, which would skip every second entry
  for (const m of [...c.meshes]) m.dispose(true, false);
  for (const t of [...c.transformNodes]) t.dispose(true, false);
}

const TREE_FILES = ["european-beech", "norway-spruce", "scots-pine", "silver-birch", "white-willow", "black-alder", "hazel-shrub", "reed-clump"] as const;

export async function loadModels(scene: Scene): Promise<Models> {
  const names = ["european-beech", "norway-spruce", "scots-pine", "silver-birch", "white-willow", "black-alder",
    "hazel-shrub", "reed-clump", ...TREE_FILES.map((t) => `${t}-lod` as const), "lakeside-bench", "mooring-bollard", "lake-buoy", "flag-pole", "rowing-boat-wreck",
    "boathouse-kit", "pier-kit", "bavarian-house-kit",
    "onion-dome-chapel-kit", "lakebed-boulder", "lakebed-stones", "pondweed-clump", "stonewort-mat", "sailing-dinghy"] as const;
  const c = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await file(scene, n)] as const))) as Record<typeof names[number], AssetContainer>;
  const models: Models = {
    trees: {
      beech: part(c["european-beech"], "beech"),
      spruce: part(c["norway-spruce"], "spruce"),
      pine: part(c["scots-pine"], "pine"),
      birch: part(c["silver-birch"], "birch"),
      willow: part(c["white-willow"], "willow"),
      alder: part(c["black-alder"], "alder"),
      hazel: part(c["hazel-shrub"], "hazel"),
      reed: part(c["reed-clump"], "reed"),
    },
    treesLod: {
      beech: part(c["european-beech-lod"], "beech-lod"),
      spruce: part(c["norway-spruce-lod"], "spruce-lod"),
      pine: part(c["scots-pine-lod"], "pine-lod"),
      birch: part(c["silver-birch-lod"], "birch-lod"),
      willow: part(c["white-willow-lod"], "willow-lod"),
      alder: part(c["black-alder-lod"], "alder-lod"),
      hazel: part(c["hazel-shrub-lod"], "hazel-lod"),
      reed: part(c["reed-clump-lod"], "reed-lod"),
    },
    bench: part(c["lakeside-bench"], "bench"),
    buoy: part(c["lake-buoy"], "buoy"),
    flag: part(c["flag-pole"], "flag"),
    wreck: part(c["rowing-boat-wreck"], "wreck"),
    bollard: part(c["mooring-bollard"], "bollard"),
    house: part(c["bavarian-house-kit"], "house", "example_house_10x12_2st"),
    villa: part(c["bavarian-house-kit"], "villa", "example_villa_16x14_3st"),
    chapel: part(c["onion-dome-chapel-kit"], "chapel", "example_chapel"),
    boathouse: part(c["boathouse-kit"], "boathouse", "example_6x10"),
    deck: part(c["pier-kit"], "deck", "deck_segment"),
    post: part(c["pier-kit"], "post", "post"),
    dinghy: part(c["sailing-dinghy"], "dinghy"),
    bed: {
      boulder: part(c["lakebed-boulder"], "boulder"),
      stones: part(c["lakebed-stones"], "stones"),
      pondweed: part(c["pondweed-clump"], "pondweed"),
      stonewort: part(c["stonewort-mat"], "stonewort"),
    },
  };
  for (const x of Object.values(c)) drop(x);
  for (const t of [...Object.values(models.trees), ...Object.values(models.treesLod)]) soften(t);
  // the boathouse texture averages about 20 % brightness (near-black stained timber); lift it toward the piers' grey-brown
  const timber = (models.boathouse.material as StandardMaterial).diffuseTexture;
  if (timber) timber.level = 1.5;
  // the lake-bed models are dark by nature and sit next to the brightly lit, caustic-patterned bed: lift them the same way
  for (const [k, m] of Object.entries(models.bed)) {
    const t = (m.material as StandardMaterial).diffuseTexture;
    if (t) t.level = k === "boulder" || k === "stones" ? 1.15 : 1.6;
  }
  return models;
}

/**
 * Foliage normals: the low-poly crown blobs would light facet by facet, with every downward face in the dark sky bounce.
 * Bending each normal out from the crown centre and up lets a tree shade as one soft volume, closer to the smooth terrain.
 */
function soften(m: Mesh) {
  const p = m.getVerticesData("position")!, n = m.getVerticesData("normal")!;
  const { minimum: lo, maximum: hi } = m.getBoundingInfo().boundingBox;
  const cy = lo.y + (hi.y - lo.y) * 0.6, r = [(hi.x - lo.x) / 2 || 1, (hi.y - lo.y) / 2 || 1, (hi.z - lo.z) / 2 || 1];
  for (let i = 0; i < p.length; i += 3) {
    const sx = p[i] / r[0], sy = (p[i + 1] - cy) / r[1], sz = p[i + 2] / r[2], sl = Math.hypot(sx, sy, sz) || 1;
    const x = 0.3 * n[i] + (0.7 * sx) / sl, y = 0.3 * n[i + 1] + (0.7 * sy) / sl + 0.4, z = 0.3 * n[i + 2] + (0.7 * sz) / sl;
    const l = Math.hypot(x, y, z) || 1;
    n[i] = x / l; n[i + 1] = y / l; n[i + 2] = z / l;
  }
  m.setVerticesData("normal", n);
}

/** An enabled clone of a template, drawn once per matrix in buf (16 floats each). */
export function instances(t: Mesh, name: string, buf: Float32Array): Mesh {
  const m = t.clone(name, null, true)!;
  m.makeGeometryUnique(); // thin-instance buffers live on the geometry, so each user needs its own
  m.setEnabled(true);
  m.isPickable = false;
  m.thinInstanceSetBuffer("matrix", buf, 16, false);
  m.thinInstanceRefreshBoundingInfo(false);
  return m;
}
