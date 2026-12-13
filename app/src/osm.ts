import { Color3, Color4, type Camera, Matrix, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, TransformNode, Vector3, VertexData } from "@babylonjs/core";
import earcut from "earcut";
import type { OsmLayer } from "./data";
import type { Ground } from "./ground";
import { instances, type Models } from "./models";
import { QUALITY } from "./quality";

// tree cells in metres, measured on the map: full models within FULL of the camera, simplified ones out to NEAR,
// placeholders beyond (both radii from the quality level)
const CHUNK = 500, NEAR = QUALITY.near, FULL = QUALITY.full, FAR_BLOCK = 2000, NEAR_BLOCK = 1000;
// house models within HOUSE_NEAR; footprints filling at least FIT of their rectangle; building cells of HOUSE_CHUNK metres
// (two meshes each, so this sets the draw calls: 500 m gave Starnberg about 1000 building meshes, drawn twice with the mirror)
const HOUSE_NEAR = QUALITY.houses, FIT = 0.75, HOUSE_CHUNK = 1000;

const WALL = new Color4(0.86, 0.83, 0.76, 1), ROOF = new Color4(0.62, 0.3, 0.24, 1);

export interface OsmObjects {
  root: TransformNode;
  meshes: Mesh[];
  showBuildings(on: boolean): void;
  showTrees(on: boolean): void;
  /** Shows tree models in the cells near the camera and placeholders elsewhere. */
  update(cam: Camera): void;
  /** Re-seats everything on the land at this vertical exaggeration; the objects themselves keep their true size. */
  setExaggeration(k: number): void;
}

/**
 * What OpenStreetMap maps on the land: buildings as plain blocks on their footprints, trees as Sticks & Clay models
 * (cones far away, or everywhere when the models did not load).
 * Mapped single trees and the fill scattered inside OSM woodland are separate meshes; only the first are real positions.
 * Objects keep their true size and sit on the land at the current vertical exaggeration.
 */
export function createOsm(scene: Scene, osm: OsmLayer, ground: Ground, models: Models | null): OsmObjects {
  const root = new TransformNode("osm", scene);
  const mat = new StandardMaterial("osm", scene);
  mat.specularColor = Color3.Black();

  // buildings: plain blocks, grouped per CHUNK cell so that near the camera a cell's roughly rectangular footprints can
  // switch to house models stretched over their rectangle. Walls start 1 m under the lowest footprint corner, the flat roof
  // is h above the highest; ys lists, per vertex, the ground height to scale and the true-size offset on top of it.
  interface Blocks { pos: number[]; col: number[]; wall: number[]; roof: number[]; ys: number[]; mesh: Mesh }
  interface HouseCell { cx: number; cn: number; fitted: Blocks; kept: Blocks; rows: Map<Mesh, number[][]> }
  const blocks = (): Blocks => ({ pos: [], col: [], wall: [], roof: [], ys: [], mesh: new Mesh("buildings", scene) });
  const houseCells = new Map<string, HouseCell>();
  const at = new Matrix();
  // churches and chapels: the kit's chapel stretched over the footprint rectangle, everywhere (there are only a few dozen);
  // its height follows the footprint size within limits so a large church keeps a tall tower but no absurd one
  const churchRows: number[][] = [];
  const chapelSize = models?.chapel.getBoundingInfo().boundingBox.extendSize.scale(2);
  for (const b of osm.buildings) {
    const gs = b.p.map((q) => ground.landHeight(q[0], q[1]));
    if (gs.some((g) => g === null)) continue;
    const g0 = Math.min(...(gs as number[])), g1 = Math.max(...(gs as number[])), lo = g0 - 1, top = g1 + b.h;
    if (models && chapelSize && b.c && b.r) {
      const [x, n, w, d, a] = b.r, sx = d / chapelSize.x, sz = w / chapelSize.z;
      const sy = Math.min(2, Math.max(0.7, Math.sqrt(sx * sz)));
      Matrix.ComposeToRef(new Vector3(sx, sy, sz), Quaternion.RotationYawPitchRoll(a, 0, 0), new Vector3(x, 0, n), at);
      churchRows.push([...at.asArray(), g0]);
      continue;
    }
    const [hx, hn] = b.r ?? b.p[0], i = Math.floor(hx / HOUSE_CHUNK), j = Math.floor(hn / HOUSE_CHUNK), key = `${i},${j}`;
    const cell = houseCells.get(key) ?? { cx: (i + 0.5) * HOUSE_CHUNK, cn: (j + 0.5) * HOUSE_CHUNK, fitted: blocks(), kept: blocks(), rows: new Map() };
    houseCells.set(key, cell);
    // shortcut: footprints filling less than FIT of their rectangle (L-shapes, courtyards) stay blocks; splitting them into
    // rectangles would let them use the kit too
    const fit = models && b.r && b.r[5] >= FIT;
    if (models && fit) {
      const [x, n, w, d, a] = b.r!, villa = b.h >= 8, t = villa ? models.villa : models.house;
      const s = villa ? new Vector3(w / 16, b.h / 9, d / 14) : new Vector3(d / 10, b.h / 6, w / 12);
      Matrix.ComposeToRef(s, Quaternion.RotationYawPitchRoll(villa ? a - Math.PI / 2 : a, 0, 0), new Vector3(x, 0, n), at);
      const rows = cell.rows.get(t) ?? [];
      cell.rows.set(t, rows);
      rows.push([...at.asArray(), g0]);
    }
    const { pos, col, wall, roof, ys } = fit ? cell.fitted : cell.kept;
    let ring = b.p;
    let area = 0;
    for (let i = 0; i < ring.length; i++) { const a = ring[i], c = ring[(i + 1) % ring.length]; area += a[0] * c[1] - c[0] * a[1]; }
    if (area < 0) ring = [...ring].reverse(); // counter-clockwise seen from above, so walls and roof face out
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length], v = pos.length / 3;
      pos.push(a[0], lo, a[1], c[0], lo, c[1], c[0], top, c[1], a[0], top, a[1]);
      ys.push(g0, -1, g0, -1, g1, b.h, g1, b.h);
      for (let k = 0; k < 4; k++) col.push(WALL.r, WALL.g, WALL.b, 1);
      wall.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    const v = pos.length / 3, tri = earcut(ring.flat());
    for (const q of ring) { pos.push(q[0], top, q[1]); col.push(ROOF.r, ROOF.g, ROOF.b, 1); ys.push(g1, b.h); }
    for (let t = 0; t < tri.length; t += 3) roof.push(v + tri[t], v + tri[t + 1], v + tri[t + 2]);
  }
  const allBlocks = [...houseCells.values()].flatMap((c) => [c.fitted, c.kept]);
  for (const b of allBlocks) {
    if (!b.pos.length) { b.mesh.dispose(); continue; }
    const vd = new VertexData();
    vd.positions = b.pos;
    vd.indices = [...b.wall, ...b.roof];
    vd.colors = b.col;
    const normals: number[] = [];
    VertexData.ComputeNormals(b.pos, vd.indices, normals);
    vd.normals = normals;
    vd.applyToMesh(b.mesh, true);
    b.mesh.material = mat;
    b.mesh.parent = root;
    b.mesh.isPickable = false;
  }
  const blockMeshes = allBlocks.filter((b) => b.pos.length).map((b) => b.mesh);

  // trees: Sticks & Clay models near the camera, a 1 m trunk-and-cone placeholder (scaled per instance) farther away.
  // Instances are grouped in CHUNK cells; update() swaps a cell between the two as the camera moves.
  // The placeholders have no end caps and a 3-sided trunk: hundreds of thousands of them are drawn.
  const cone = MeshBuilder.CreateCylinder("t", { height: 0.8, diameterTop: 0, diameterBottom: 0.45, tessellation: 6, cap: Mesh.NO_CAP }, scene);
  cone.position.y = 0.6;
  const trunk = MeshBuilder.CreateCylinder("t", { height: 0.25, diameter: 0.06, tessellation: 3, cap: Mesh.NO_CAP }, scene);
  trunk.position.y = 0.125;
  const paint = (m: Mesh, c: Color4) => m.setVerticesData("color", new Array(m.getTotalVertices()).fill(0).flatMap(() => [c.r, c.g, c.b, 1]));
  const placeholder = (green: Color4) => {
    const c = cone.clone(), t = trunk.clone();
    paint(c, green);
    paint(t, new Color4(0.35, 0.25, 0.17, 1));
    const m = Mesh.MergeMeshes([c, t], true)!;
    m.material = mat;
    m.setEnabled(false);
    return m;
  };
  type Species = keyof Models["trees"];
  const SPECIES: Species[] = ["beech", "spruce", "pine", "birch", "willow", "alder", "hazel", "reed"];
  // One mesh per placeholder set and one per species; a thin-instance buffer belongs to the geometry, so meshes never share
  // one. Trees are kept compactly, W numbers each, in CHUNK cells and turned into instance matrices only when the cells
  // within NEAR of the camera change (models there, placeholders elsewhere).
  const W = 7; // x, n, ground height, yaw, size factor r in [0, 1), placeholder set, species
  interface Cell { cx: number; cn: number; rows: number[] }
  const cells = new Map<string, Cell>();
  const wet = (x: number, n: number) => [[30, 0], [-30, 0], [0, 30], [0, -30]].some(([a, b]) => ground.inLake(x + a, n + b));
  const fars: Mesh[] = [], farHeights: number[] = [];
  // pick(r, x, n): species for a tree at x, n given a random number r in [0, 1)
  const tree = (green: Color4, points: number[][], height: number, pick: (r: number, x: number, n: number) => Species,
    base = (x: number, n: number) => ground.landHeight(x, n), keep = 1) => {
    const far = placeholder(green);
    fars.push(far); // a template: the drawn copies are the per-block meshes of farIn()
    farHeights.push(height);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const p of points) {
      if (keep < 1 && rnd() >= keep) continue; // thinned woodland fill at lower quality
      const g = base(p[0], p[1]);
      if (g === null) continue;
      const r = rnd(), yaw = rnd() * 6.28, sp = pick(rnd(), p[0], p[1]);
      const i = Math.floor(p[0] / CHUNK), j = Math.floor(p[1] / CHUNK), key = `${i},${j}`;
      const cell = cells.get(key) ?? { cx: (i + 0.5) * CHUNK, cn: (j + 0.5) * CHUNK, rows: [] };
      cells.set(key, cell);
      cell.rows.push(p[0], p[1], g, yaw, r, fars.length - 1, SPECIES.indexOf(sp));
    }
    return far;
  };
  // single mapped trees: parks and gardens, willows and alders along the water; woodland fill: mostly spruce
  tree(new Color4(0.2, 0.42, 0.16, 1), osm.trees, 12, (r, x, n) =>
    wet(x, n) ? (r < 0.4 ? "willow" : r < 0.8 ? "alder" : "birch")
      : r < 0.35 ? "beech" : r < 0.6 ? "birch" : r < 0.75 ? "alder" : r < 0.9 ? "pine" : "spruce");
  const FOREST = fars.length; // its set: hundreds of thousands of trees, mostly far inland, so not mirrored
  tree(new Color4(0.14, 0.3, 0.14, 1), osm.forest, 18, (r) => (r < 0.55 ? "spruce" : r < 0.85 ? "beech" : "pine"), undefined, QUALITY.forest);
  tree(new Color4(0.24, 0.4, 0.18, 1), osm.scrub ?? [], 4, () => "hazel");
  // reed beds reach into the water: they stand on the bed, but never deeper than 0.5 m so the plumes stay above the surface
  tree(new Color4(0.5, 0.52, 0.3, 1), osm.reeds ?? [], 2.5, () => "reed", (x, n) => {
    const h = ground.height(x, n);
    return h === null ? null : Math.max(h, -0.5);
  });
  cone.dispose();
  trunk.dispose();
  // tree models near the camera: one mesh per species and NEAR_BLOCK square, culled like the far blocks
  const nearBlocks = new Map<string, Mesh>();
  const nearIn = (c: Cell, sp: Species) => {
    const lod = !full.has(c), key = `${sp},${lod},${Math.floor(c.cx / NEAR_BLOCK)},${Math.floor(c.cn / NEAR_BLOCK)}`;
    let m = nearBlocks.get(key);
    if (!m) {
      m = instances((lod ? models!.treesLod : models!.trees)[sp], `trees-${sp}`, new Float32Array(0));
      m.parent = root;
      nearBlocks.set(key, m);
    }
    return m;
  };
  // Far placeholders: one mesh per set and FAR_BLOCK square, so the blocks outside the view are culled. In one mesh all
  // instances were drawn whatever the view (Starnberg: 480 000 forest cones, 17 M triangles a frame).
  const farBlocks = new Map<string, { m: Mesh; set: number }>();
  const farIn = (c: Cell, set: number) => {
    const key = `${set},${Math.floor(c.cx / FAR_BLOCK)},${Math.floor(c.cn / FAR_BLOCK)}`;
    let b = farBlocks.get(key);
    if (!b) {
      b = { m: instances(fars[set], "trees-far", new Float32Array(0)), set };
      b.m.parent = root;
      farBlocks.set(key, b);
    }
    return b.m;
  };

  const near = new Set<Cell>(), full = new Set<Cell>();
  let K = 1, treesOn = true;
  const show = (m: Mesh, buf: Float32Array, on: boolean) => {
    m.thinInstanceSetBuffer("matrix", buf, 16, true);
    m.thinInstanceRefreshBoundingInfo(false);
    m.setEnabled(on && buf.length > 0);
  };
  // rows: a 16-float matrix with the ground height under it (y is set from it at exaggeration k)
  const fill = (m: Mesh, rows: number[][], on: boolean) => {
    const buf = new Float32Array(rows.length * 16);
    rows.forEach((r, i) => { buf.set(r.slice(0, 16), 16 * i); buf[16 * i + 13] = r[16] * K - 0.2; });
    show(m, buf, on);
  };
  const q = new Quaternion(), sv = new Vector3(), tv = new Vector3();
  const rebuild = () => {
    // models are authored at full size; placeholders are 1 m tall and get the set's height
    const target = (c: Cell, i: number) => (near.has(c) ? nearIn(c, SPECIES[c.rows[i + 6]]) : farIn(c, c.rows[i + 5]));
    const count = new Map<Mesh, number>();
    for (const c of cells.values()) for (let i = 0; i < c.rows.length; i += W) { const m = target(c, i); count.set(m, (count.get(m) ?? 0) + 1); }
    const bufs = new Map([...count].map(([m, k]) => [m, { buf: new Float32Array(16 * k), k: 0 }]));
    for (const c of cells.values()) {
      const r = c.rows, isNear = near.has(c);
      for (let i = 0; i < r.length; i += W) {
        const o = bufs.get(target(c, i))!, s = isNear ? 0.6 + 0.4 * r[i + 4] : farHeights[r[i + 5]] * (0.75 + 0.5 * r[i + 4]);
        Quaternion.RotationYawPitchRollToRef(r[i + 3], 0, 0, q);
        Matrix.ComposeToRef(sv.setAll(s), q, tv.set(r[i], r[i + 2] * K - 0.2, r[i + 1]), at);
        at.copyToArray(o.buf, 16 * o.k++);
      }
    }
    for (const m of [...[...farBlocks.values()].map((b) => b.m), ...nearBlocks.values()]) show(m, bufs.get(m)?.buf ?? new Float32Array(0), treesOn);
  };
  rebuild();

  // houses: cells near the camera hide their fitted blocks and draw the house models instead
  const houseModels = models ? [models.house, models.villa].map((t) => instances(t, `houses-${t.name}`, new Float32Array(0))) : [];
  const churches = models ? instances(models.chapel, "churches", new Float32Array(0)) : null;
  for (const m of [...houseModels, ...(churches ? [churches] : [])]) m.parent = root;
  const nearHouses = new Set<HouseCell>();
  let buildingsOn = true;
  const rebuildHouses = () => {
    const rows = new Map<string, number[][]>();
    for (const c of houseCells.values()) {
      const n = nearHouses.has(c);
      if (c.fitted.pos.length) c.fitted.mesh.setEnabled(buildingsOn && !n);
      if (c.kept.pos.length) c.kept.mesh.setEnabled(buildingsOn);
      if (n) for (const [t, r] of c.rows) rows.set(t.name, [...(rows.get(t.name) ?? []), ...r]);
    }
    for (const m of houseModels) fill(m, rows.get(m.name.slice("houses-".length)) ?? [], buildingsOn);
    if (churches) fill(churches, churchRows, buildingsOn);
  };
  rebuildHouses();

  // blocks and far placeholders mirror in the water, except the forest fill: hundreds of thousands of trees, mostly far inland
  const meshes = [...blockMeshes, ...[...farBlocks.values()].filter((b) => b.set !== FOREST).map((b) => b.m)];
  const swap = <C extends { cx: number; cn: number }>(all: Iterable<C>, near: Set<C>, radius: number, cam: Camera) => {
    const p = cam.globalPosition;
    let changed = false;
    for (const c of all) {
      const on = Math.hypot(c.cx - p.x, c.cn - p.z) < radius;
      if (on === near.has(c)) continue;
      if (on) near.add(c); else near.delete(c);
      changed = true;
    }
    return changed;
  };
  return {
    root, meshes,
    showBuildings(on) { buildingsOn = on; rebuildHouses(); },
    showTrees(on) { treesOn = on; rebuild(); },
    update(cam) {
      if (!models) return;
      // both swaps run: || would skip the second one whenever the first changed something
      if (treesOn && +swap(cells.values(), near, NEAR, cam) + +swap(cells.values(), full, FULL, cam)) rebuild();
      if (buildingsOn && swap(houseCells.values(), nearHouses, HOUSE_NEAR, cam)) rebuildHouses();
    },
    setExaggeration(k) {
      for (const { pos, ys, mesh } of allBlocks) {
        if (!pos.length) continue;
        for (let i = 0; i < ys.length / 2; i++) pos[3 * i + 1] = ys[2 * i] * k + ys[2 * i + 1];
        mesh.updateVerticesData("position", pos);
      }
      K = k;
      rebuild();
      rebuildHouses();
    },
  };
}
