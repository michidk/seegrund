import {
  Color3, Material, MaterialPluginBase, Mesh, Scene, StandardMaterial, Texture, TransformNode, VertexData,
  type AbstractEngine, type MaterialDefines, type SubMesh, type UniformBuffer,
} from "@babylonjs/core";
import type { Lake } from "./data";
import type { Ground } from "./ground";

/**
 * Cuts a land tile at the vector shoreline with its mask image. The mask is sampled by world position and never
 * mip-mapped: at flat viewing angles a blurred mip would move the edge metres away from the shoreline.
 */
class LandMaskPlugin extends MaterialPluginBase {
  constructor(
    material: Material,
    private mask: Texture | null,
    private rect: number[],
  ) {
    super(material, "LandMask", 200, { LANDMASK: false });
    this._enable(true);
  }
  /** Until the mask has arrived, and if it never does, the tile shows uncut instead of vanishing. */
  setMask(mask: Texture | null) { this.mask = mask; this.markAllDefinesAsDirty(); }
  getClassName() { return "LandMaskPlugin"; }
  prepareDefines(defines: MaterialDefines) { defines.LANDMASK = !!this.mask; }
  isReadyForSubMesh() { return !this.mask || this.mask.isReady(); }
  getSamplers(samplers: string[]) { samplers.push("landMask"); }
  getUniforms() {
    return { ubo: [{ name: "landRect", size: 4, type: "vec4" }], fragment: "uniform vec4 landRect;" };
  }
  bindForSubMesh(ubo: UniformBuffer, _scene: Scene, _engine: AbstractEngine, _subMesh: SubMesh) {
    const r = this.rect;
    ubo.updateFloat4("landRect", r[0], r[1], r[2], r[3]);
    if (this.mask) ubo.setTexture("landMask", this.mask);
  }
  getCustomCode(shaderType: string) {
    // The mask stores the signed distance to the shoreline (128 + metres * 127/8). Land is kept to 0.5 m into the lake, so
    // the water's edge never shows a gap; the bilinear sample makes the cut a smooth line, not a pixel staircase.
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: "uniform sampler2D landMask;",
      CUSTOM_FRAGMENT_MAIN_BEGIN: "#ifdef LANDMASK\nif(texture2D(landMask,(vPositionW.xz-landRect.xy)*landRect.zw).r<(128.-.5*127./8.)/255.)discard;\n#endif",
      // The Bavarian orthophoto is plain white where it has no imagery (Austria); the land there keeps the plain green instead.
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: "#if defined(LANDMASK) && defined(DIFFUSE)\nif(min(baseColor.r,min(baseColor.g,baseColor.b))>.98)baseColor.rgb=vec3(.2,.3,.17);\n#endif",
    };
  }
}

/**
 * Downloads an image with a 30 s limit per attempt, retrying until it arrives, and waits until it has decoded. The server occasionally drops
 * or stalls one of the many tile requests; a plain texture would then stay unloaded for good. Null only if the file does not exist.
 */
async function loadTexture(url: string, scene: Scene, noMipmap: boolean): Promise<Texture | null> {
  // keeps trying (slot released between rounds so one bad tile cannot block the rest); gives up only on a 404
  for (let round = 0; ; round++) {
    await slot();
    let t: Texture | null | "missing";
    try {
      t = await download(url, scene, noMipmap, round);
    } finally {
      free();
    }
    if (t !== null) return t === "missing" ? null : t;
    await new Promise((done) => setTimeout(done, Math.min(15000, 2000 * (round + 1))));
  }
}
// six downloads at a time, so the time limit covers a running request and not one waiting in the browser's queue
let running = 0;
const waiting: (() => void)[] = [];
const slot = () => (running < 6 ? void running++ : new Promise<void>((go) => waiting.push(go)));
const free = () => { const next = waiting.shift(); if (next) next(); else running--; };
async function download(url: string, scene: Scene, noMipmap: boolean, round: number): Promise<Texture | null | "missing"> {
  for (let n = 4 * round; n < 4 * round + 4; n++) {
    try {
      // raced against a plain timer: a stalled body read has been seen to outlive an abort signal
      const blob = await Promise.race<Blob | "missing">([
        fetch(n ? `${url}${url.includes("?") ? "&" : "?"}r=${n}` : url).then<Blob | "missing">((r) =>
          r.status === 404 ? "missing" as const
            : r.ok && r.headers.get("content-type")?.startsWith("image/") ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`)),
        ),
        new Promise<never>((_, fail) => setTimeout(() => fail(new Error("timeout")), 30000)),
      ]);
      if (blob === "missing") return "missing";
      const mode = noMipmap ? Texture.BILINEAR_SAMPLINGMODE : Texture.TRILINEAR_SAMPLINGMODE;
      // done only once the image has decoded: a cut-off or wrong body would otherwise leave a texture that is never ready,
      // and a tile waiting for its mask would stay invisible for good
      // a decode that never calls back has been seen too; without the timer it would hold the loading screen forever
      const t = await new Promise<Texture>((ok, fail) => {
        let timer = 0;
        const drop = (e: string) => { clearTimeout(timer); tex.dispose(); fail(new Error(e)); };
        const tex: Texture = new Texture(`data:${url}?${n}`, scene, noMipmap, true, mode, () => { clearTimeout(timer); ok(tex); }, () => drop("decode"), blob, true);
        if (!tex.isReady()) timer = setTimeout(() => drop("decode timeout"), 30000);
      });
      t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
      return t;
    } catch {
      await new Promise((done) => setTimeout(done, 800 * ((n % 4) + 1)));
    }
  }
  return null;
}

/** The land around the lake: the elevation grid cut into tiles, each with its orthophoto and shoreline mask. */
export function createTerrain(scene: Scene, lake: Lake, ground: Ground, parent: TransformNode): TransformNode {
  const T = lake.terrain, W = lake.info.water_level_nhn, sc = T.z_scale || 1;
  const cells = Math.max(1, Math.round(lake.info.tile_m / T.dx)), tilesX = Math.ceil((T.nx - 1) / cells), tilesY = Math.ceil((T.ny - 1) / cells);
  const root = new TransformNode("terrain", scene);
  root.parent = parent;
  for (let ty = 0, j0 = 0; j0 < T.ny - 1; ty++, j0 += cells)
    for (let tx = 0, i0 = 0; i0 < T.nx - 1; tx++, i0 += cells) {
      const i1 = Math.min(T.nx - 1, i0 + cells), j1 = Math.min(T.ny - 1, j0 + cells);
      // level of detail: tiles touching the lake keep every cell, tiles entirely on land every lod-th
      const s = ground.tileStep[ty * tilesX + tx];
      const w = Math.floor((i1 - i0) / s) + 1, h = Math.floor((j1 - j0) / s) + 1;
      if (w < 2 || h < 2) continue;
      const positions = new Float32Array(w * h * 3), uvs = new Float32Array(w * h * 2), wet = new Float32Array(w * h), gap = new Uint8Array(w * h), indices: number[] = [];
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const k = j * w + i, gi = i0 + i * s, gj = j0 + j * s, v = T.z[gj * T.nx + gi];
          positions[3 * k] = T.x0 + gi * T.dx;
          positions[3 * k + 2] = T.y0 + gj * T.dx;
          // Lake corners (no data) sit at water level: the land ramps to 0 at the shoreline, and a corner lowered under the bed
          // would tilt the whole 10 m shore cell down, sinking the land before the shoreline into a dark slope under the water.
          wet[k] = +(v === T.nodata);
          gap[k] = +(v === T.nodata_land);
          positions[3 * k + 1] = wet[k] || gap[k] ? 0 : v * sc - W;
          uvs[2 * k] = (gi - i0) / cells;
          uvs[2 * k + 1] = (gj - j0) / cells;
        }
      // Where a neighbour is drawn coarser, this tile's edge points between its points go onto its straight edge;
      // otherwise the two edges differ on slopes and cracks open between the tiles.
      const H = (gi: number, gj: number) => T.z[gj * T.nx + gi] * sc - W; // land: a coarse neighbour has no lake cells
      const stepAt = (x: number, y: number) => (x < 0 || y < 0 || x >= tilesX || y >= tilesY ? s : ground.tileStep[y * tilesX + x]);
      const seam = (sN: number, count: number, at: (m: number) => number, g: (r: number) => number[], len: number) => {
        if (sN <= s) return;
        for (let m = 0; m < count; m++) {
          const r = m * s, a = Math.floor(r / sN) * sN, b = Math.min(a + sN, len), t = b > a ? (r - a) / (b - a) : 0;
          positions[3 * at(m) + 1] = H(...(g(a) as [number, number])) * (1 - t) + H(...(g(b) as [number, number])) * t;
        }
      };
      seam(stepAt(tx - 1, ty), h, (m) => m * w, (r) => [i0, j0 + r], j1 - j0);
      seam(stepAt(tx + 1, ty), h, (m) => m * w + w - 1, (r) => [i0 + (w - 1) * s, j0 + r], j1 - j0);
      seam(stepAt(tx, ty - 1), w, (m) => m, (r) => [i0 + r, j0], i1 - i0);
      seam(stepAt(tx, ty + 1), w, (m) => (h - 1) * w + m, (r) => [i0 + r, j0 + (h - 1) * s], i1 - i0);
      for (let j = 0; j < h - 1; j++)
        for (let i = 0; i < w - 1; i++) {
          const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
          // cells wholly in the lake are never drawn: if the mask is late or missing they would show as slabs under the water
          if (wet[a] && wet[b] && wet[c] && wet[d]) continue;
          // no elevation data (outside Bavaria): left open rather than invented
          if (gap[a] || gap[b] || gap[c] || gap[d]) continue;
          indices.push(a, b, c, b, d, c);
        }
      let normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      // The land is drawn one-sided with its front up. Two-sided lighting would flip the normals in the water's mirror
      // pass and turn the reflected hills black.
      if (normals[1] < 0) {
        for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
        VertexData.ComputeNormals(positions, indices, (normals = []));
      }
      const vd = new VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.normals = normals;
      vd.uvs = uvs;
      const mesh = new Mesh(`land-${tx}-${ty}`, scene);
      vd.applyToMesh(mesh);

      const mat = new StandardMaterial(mesh.name, scene);
      mat.diffuseColor = new Color3(0.2, 0.3, 0.17); // plain green until the orthophoto has arrived
      const [ox, oy] = lake.mesh.meta.origin, tm = lake.info.tile_m, x0 = T.x0 + ox + tx * tm, y0 = T.y0 + oy + ty * tm;
      void loadTexture(lake.info.photo.replace("{bbox}", [x0, y0, x0 + tm, y0 + tm].join(",")), scene, false).then((photo) => {
        if (!photo) return;
        photo.anisotropicFilteringLevel = 8;
        mat.diffuseTexture = photo;
        mat.diffuseColor = Color3.White();
      });
      mat.specularColor = Color3.Black();
      // the land overlaps the lake by a mask pixel at water level; push it back so the water surface wins there
      mat.zOffset = 2;
      const tile = cells * T.dx;
      const plugin = new LandMaskPlugin(mat, null, [T.x0 + i0 * T.dx, T.y0 + j0 * T.dx, 1 / tile, 1 / tile]);
      void loadTexture(`${lake.base}tex/${tx}_${ty}m.png`, scene, true).then((mask) => plugin.setMask(mask));
      mesh.material = mat;
      mesh.parent = root;
      mesh.isPickable = false;
    }
  return root;
}
