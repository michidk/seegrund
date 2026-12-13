import { Color3, Matrix, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, TransformNode, Vector3, VertexData } from "@babylonjs/core";
import earcut from "earcut";
import type { OsmLayer } from "./data";
import type { Ground } from "./ground";
import type { Models } from "./models";

const WOOD = [0.42, 0.3, 0.2], DARK_WOOD = [0.3, 0.21, 0.14], CONCRETE = [0.62, 0.62, 0.6];
const DECK = 0.6; // pier decks: metres above the water, or 0.3 above the land where that is higher

export interface ShoreObjects {
  /** Piers, boathouses, ramps, buoys, moorings, bathing spots and wrecks: shown above and below water. */
  root: TransformNode;
  /** Benches stand on land; they go with the land objects, which the caller hides under water. */
  benches: Mesh;
  meshes: Mesh[];
  show(on: boolean): void;
  setExaggeration(k: number): void;
}

/** One instance: position on the map, turn, size, and its height (and optionally its y size) at exaggeration k. */
interface Item { x: number; n: number; yaw?: number; roll?: number; s: number[]; y: (k: number) => number; sy?: (k: number) => number }

/**
 * Placeholder models for what OSM maps at the shore. Each kind is one mesh drawn once per object (thin instances); pier
 * decks and boat ramps follow their mapped lines. Objects keep their true size and are re-seated when the exaggeration changes.
 */
export function createShore(scene: Scene, osm: OsmLayer, ground: Ground, landRoot: TransformNode, models: Models | null): ShoreObjects {
  const root = new TransformNode("shore", scene);
  const mat = new StandardMaterial("shore", scene);
  mat.specularColor = Color3.Black();
  mat.backFaceCulling = false; // pier decks are seen from below by divers
  const g = (x: number, n: number) => ground.height(x, n); // bed in the lake, else land; null off the grid
  const afloat = (x: number, n: number) => (k: number) => Math.max(0, (g(x, n) ?? 0) * k);
  const onBed = (x: number, n: number) => (k: number) => (ground.bed(x, n) ?? -3) * k;

  const paint = (m: Mesh, c: number[]) => {
    const n = m.getTotalVertices(), col = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) col.set([c[0], c[1], c[2], 1], 4 * i);
    m.setVerticesData("color", col);
    return m;
  };
  const at = (m: Mesh, x: number, y: number, z: number, rz = 0) => { m.position.set(x, y, z); m.rotation.z = rz; return m; };
  const seats: ((k: number) => void)[] = [];
  // parts: placeholder boxes merged into one mesh, or a Sticks & Clay template to clone
  const model = (name: string, parts: Mesh[] | Mesh, items: Item[], parent: TransformNode = root) => {
    let m: Mesh;
    if (Array.isArray(parts)) { m = Mesh.MergeMeshes(parts, true)!; m.material = mat; }
    else { m = parts.clone(name, null, true)!; m.makeGeometryUnique(); m.setEnabled(true); }
    m.name = name;
    m.isPickable = false;
    m.parent = parent;
    const buf = new Float32Array(Math.max(1, items.length) * 16);
    m.thinInstanceSetBuffer("matrix", buf.subarray(0, items.length * 16), 16, false);
    if (!items.length) m.setEnabled(false);
    const tm = new Matrix(), q = new Quaternion(), s = new Vector3(), t = new Vector3();
    seats.push((k) => {
      items.forEach((it, i) => {
        Quaternion.RotationYawPitchRollToRef(it.yaw ?? 0, 0, it.roll ?? 0, q);
        s.set(it.s[0], it.sy ? it.sy(k) : it.s[1], it.s[2]);
        t.set(it.x, it.y(k), it.n);
        Matrix.ComposeToRef(s, q, t, tm);
        tm.copyToArray(buf, 16 * i);
      });
      if (items.length) { m.thinInstanceBufferUpdated("matrix"); m.thinInstanceRefreshBoundingInfo(false); }
    });
    return m;
  };
  const box = (w: number, h: number, d: number, c: number[]) => paint(MeshBuilder.CreateBox("p", { width: w, height: h, depth: d }, scene), c);
  const cyl = (dia: number, h: number, c: number[], top = dia) =>
    paint(MeshBuilder.CreateCylinder("p", { height: h, diameterBottom: dia, diameterTop: top, tessellation: 8 }, scene), c);
  const ball = (dia: number, c: number[]) => paint(MeshBuilder.CreateSphere("p", { diameter: dia, segments: 6 }, scene), c);

  // pier decks and boat ramps: flat strips along the mapped lines (and outlines), heights kept per vertex for re-seating
  const pos: number[] = [], col: number[] = [], idx: number[] = [], base: number[] = [], kinds: number[] = [];
  const polygon = (ring: number[][], c: number[], kind: number) => {
    let area = 0;
    for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area < 0) ring = [...ring].reverse();
    const v = pos.length / 3, tri = earcut(ring.flat());
    for (const q of ring) { pos.push(q[0], 0, q[1]); col.push(c[0], c[1], c[2], 1); base.push(g(q[0], q[1]) ?? 0); kinds.push(kind); }
    for (let t = 0; t < tri.length; t += 3) idx.push(v + tri[t], v + tri[t + 1], v + tri[t + 2]);
  };
  const strip = (line: number[][], w: number, c: number[], kind: number) => {
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, an] = line[i], [bx, bn] = line[i + 1], len = Math.hypot(bx - ax, bn - an) || 1;
      const ox = ((bn - an) / len) * (w / 2), on = (-(bx - ax) / len) * (w / 2);
      polygon([[ax + ox, an + on], [bx + ox, bn + on], [bx - ox, bn - on], [ax - ox, an - on]], c, kind);
    }
  };
  const deckY = (gr: number, k: number) => Math.max(DECK, gr * k + 0.3);
  const posts: Item[] = [];
  const post = (x: number, n: number) => {
    const gr = g(x, n) ?? -3;
    posts.push({ x, n, s: [1, 1, 1], y: (k) => gr * k, sy: (k) => Math.max(0.3, deckY(gr, k) - gr * k) });
  };
  const along = (line: number[][], every: number, side: number) => {
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, an] = line[i], [bx, bn] = line[i + 1], len = Math.hypot(bx - ax, bn - an);
      const ox = len ? ((bn - an) / len) * side : 0, on = len ? (-(bx - ax) / len) * side : 0;
      for (let d = 0; d < len; d += every) post(ax + ((bx - ax) * d) / len + ox, an + ((bn - an) * d) / len + on);
    }
  };
  // line piers with models: one 1 m deck slice per metre, stretched to the width and to fit each mapped edge
  const slices: Item[] = [];
  const deckAlong = (line: number[][], w: number) => {
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, an] = line[i], [bx, bn] = line[i + 1], len = Math.hypot(bx - ax, bn - an);
      if (!len) continue;
      const cnt = Math.max(1, Math.round(len)), step = len / cnt, yaw = Math.atan2(bx - ax, bn - an);
      for (let j = 0; j < cnt; j++) {
        const t = (j + 0.5) / cnt, x = ax + (bx - ax) * t, n = an + (bn - an) * t, gr = g(x, n) ?? -3;
        slices.push({ x, n, yaw, s: [w, 1, step * 1.02], y: (k) => deckY(gr, k) });
      }
    }
  };
  // shortcut: outlined (area) piers stay flat wooden polygons; tile them with the kit's platform_tile if they look too plain
  for (const p of osm.piers ?? []) {
    if (p.area) { polygon(p.l, WOOD, 0); along([...p.l, p.l[0]], 4, 0); }
    else {
      if (models) deckAlong(p.l, p.w); else strip(p.l, p.w, WOOD, 0);
      along(p.l, 4, p.w / 2 - 0.2); along(p.l, 4, 0.2 - p.w / 2);
    }
  }
  for (const s of osm.slipways ?? []) strip(s, 4, CONCRETE, 1);
  const decks = new Mesh("piers", scene);
  if (pos.length) {
    const vd = new VertexData();
    vd.positions = pos;
    vd.indices = idx;
    vd.colors = col;
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, idx, normals);
    vd.normals = normals;
    vd.applyToMesh(decks, true);
  }
  decks.material = mat;
  decks.parent = root;
  decks.isPickable = false;
  seats.push((k) => {
    if (!pos.length) return;
    for (let i = 0; i < base.length; i++) pos[3 * i + 1] = kinds[i] ? base[i] * k + 0.08 : deckY(base[i], k); // ramps lie on the ground
    decks.updateVerticesData("position", pos);
  });

  // unit models (1 m), stretched per object
  const deckSlices = models ? [model("pier-decks", models.deck, slices)] : [];
  // the kit's post hangs 1 m down from y = 0, so it is seated at the deck and stretched down to the bed
  const pile = models
    ? model("pier-posts", models.post, posts.map((p) => ({ ...p, y: (k: number) => p.y(k) + p.sy!(k) })))
    : model("pier-posts", [at(cyl(0.22, 1, DARK_WOOD), 0, 0.5, 0)], posts);
  // boathouse: dark plank walls under a steep pitched roof; long side along z
  const boathouses = models
    // the kit's 6 m x 10 m example stretched to the footprint; height grows gently with the width so wide roofs keep a pitch
    ? model("boathouses", models.boathouse, (osm.boathouses ?? []).map((b) => ({
      x: b.c[0], n: b.c[1], yaw: b.a, s: [b.d / 6, Math.sqrt(b.d / 6), b.w / 10], y: afloat(b.c[0], b.c[1]) })))
    : model("boathouses", [at(box(1, 1, 1, DARK_WOOD), 0, 0.5, 0), at(box(Math.SQRT1_2, Math.SQRT1_2, 1.06, [0.28, 0.33, 0.3]), 0, 1, 0, Math.PI / 4)],
      (osm.boathouses ?? []).map((b) => ({ x: b.c[0], n: b.c[1], yaw: b.a, s: [b.d, 3, b.w], y: (k: number) => afloat(b.c[0], b.c[1])(k) - 0.3 })));
  const buoys = model("buoys", models ? models.buoy : [at(ball(0.7, [0.95, 0.45, 0.1]), 0, 0, 0), at(cyl(0.08, 0.9, [0.95, 0.45, 0.1]), 0, 0.6, 0)],
    (osm.buoys ?? []).map(([x, n]) => ({ x, n, s: [1, 1, 1], y: afloat(x, n) })));
  const moorings = (osm.moorings ?? []).map(([x, n]) => ({ x, n, wet: ground.inLake(x, n) }));
  const mooringBalls = model("moorings-water", [at(ball(0.45, [0.95, 0.95, 0.95]), 0, 0.05, 0)],
    moorings.filter((m) => m.wet).map(({ x, n }) => ({ x, n, s: [1, 1, 1], y: afloat(x, n) })));
  const bollards = model("moorings-land", models ? models.bollard : [at(cyl(0.25, 0.6, [0.2, 0.2, 0.22], 0.3), 0, 0.3, 0)],
    moorings.filter((m) => !m.wet).map(({ x, n }) => ({ x, n, s: [1, 1, 1], y: afloat(x, n) })));
  const flags = model("bathing", models ? models.flag : [at(cyl(0.08, 6, [0.95, 0.95, 0.95]), 0, 3, 0), at(box(0.03, 0.7, 1.1, [0.85, 0.15, 0.12]), 0, 5.6, 0.58)],
    (osm.bathing ?? []).map(([x, n]) => ({ x, n, s: [1, 1, 1], y: afloat(x, n) })));
  const wrecks = model("wrecks", models ? models.wreck : [at(box(2.6, 1.4, 9, [0.25, 0.22, 0.2]), 0, 0.7, 0), at(cyl(0.2, 4, [0.25, 0.22, 0.2]), 0, 2.6, 0)],
    (osm.wrecks ?? []).map(([x, n], i) => ({ x, n, yaw: i * 2.4, roll: models ? 0 : 0.25, s: [1, 1, 1], y: onBed(x, n) })));
  // bench: seat, back rest behind it (-z) and two legs; faces +z, turned to its heading
  const benches = model("benches", models ? models.bench :
    [at(box(1.6, 0.06, 0.45, WOOD), 0, 0.45, 0), at(box(1.6, 0.35, 0.05, WOOD), 0, 0.75, -0.22),
      at(box(0.06, 0.45, 0.45, DARK_WOOD), -0.7, 0.22, 0), at(box(0.06, 0.45, 0.45, DARK_WOOD), 0.7, 0.22, 0)],
    (osm.benches ?? []).map(([x, n, h]) => ({ x, n, yaw: (h * Math.PI) / 180, s: [1, 1, 1], y: (k: number) => (ground.landHeight(x, n) ?? 0) * k })),
    landRoot);

  for (const s of seats) s(1);
  const meshes = [decks, ...deckSlices, pile, boathouses, buoys, mooringBalls, bollards, flags, wrecks, benches];
  return {
    root, benches, meshes,
    show(on) { root.setEnabled(on); benches.setEnabled(on && (osm.benches ?? []).length > 0); },
    setExaggeration(k) { for (const s of seats) s(k); },
  };
}
