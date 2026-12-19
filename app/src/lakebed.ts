import { type Camera, Matrix, type Mesh, Quaternion, type Scene, TransformNode, Vector3 } from "@babylonjs/core";
import type { Ground } from "./ground";
import { instances, type Models } from "./models";
import { QUALITY } from "./quality";

const CELL = 25, R = 175; // scatter cells in metres; drawn within R of the camera, measured on the map
const TRIES = 40; // candidate spots per cell

type Kind = keyof Models["bed"];
const KINDS: Kind[] = ["stonewort", "pondweed", "stones", "boulder"];

/**
 * Rocks and water plants scattered at random on the lake bed around the camera. Decoration only: no survey maps rocks
 * or plants here. Plants follow rough depth ranges (stoneworts 0.5 to 10 m, pondweed 1 to 6 m) in patchy meadows,
 * densest in the 0.5 to 4 m shallows (QUALITY.plants times);
 * rocks are commoner in the shallows. Each cell is seeded from its position, so a spot always gets the same objects.
 */
export function createLakebed(scene: Scene, ground: Ground, models: Models) {
  const root = new TransformNode("lakebed", scene);
  const meshes = KINDS.map((k) => {
    const m = instances(models.bed[k], `bed-${k}`, new Float32Array(0));
    m.parent = root;
    return m;
  });
  // per cell: x, n, bed height, yaw, sx, sy, sz, kind
  const cells = new Map<string, number[]>();
  const cell = (i: number, j: number) => {
    const key = `${i},${j}`;
    let rows = cells.get(key);
    if (rows) return rows;
    let seed = ((((i * 73856093) ^ (j * 19349663)) >>> 0) % 2147483646) + 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const meadow = rnd() ** 2; // most cells sparse, some dense
    rows = [];
    for (let t = 0; t < TRIES; t++) {
      const x = (i + rnd()) * CELL, n = (j + rnd()) * CELL, r = rnd(), yaw = rnd() * 6.28, a = rnd(), b = rnd(), c = rnd();
      const h = ground.bed(x, n);
      if (h === null || h > -0.3) continue;
      const d = -h;
      const odds = [d > 0.5 && d < 10 ? 0.6 * meadow : 0, d > 1 && d < 6 ? 0.3 * meadow : 0, d < 3 ? 0.12 : 0.03, d < 4 ? 0.05 : 0.015];
      let k = 0, sum = odds[0];
      while (k < KINDS.length && r >= sum) sum += odds[++k] ?? 0;
      if (k >= KINDS.length) continue;
      const s = 0.6 + 0.8 * a;
      // boulders stretch freely (0.5x to 2x per axis); the rest keep their proportions
      rows.push(x, n, h, yaw, ...(KINDS[k] === "boulder" ? [0.5 + 1.5 * a, 0.5 + 1.5 * b, 0.5 + 1.5 * c] : [s, s, s]), k);
    }
    // extra plants in the shallows, drawn after the rest so the objects above stay where they were
    for (let t = 0; t < TRIES * (QUALITY.plants - 1); t++) {
      const x = (i + rnd()) * CELL, n = (j + rnd()) * CELL, r = rnd(), yaw = rnd() * 6.28, s = 0.6 + 0.8 * rnd();
      const h = ground.bed(x, n);
      if (h === null || h > -0.5 || h < -4) continue;
      const k = r < 0.6 * meadow ? 0 : r < 0.6 * meadow + (h < -1 ? 0.3 * meadow : 0) ? 1 : -1;
      if (k >= 0) rows.push(x, n, h, yaw, s, s, s, k);
    }
    cells.set(key, rows);
    return rows;
  };

  let at = "", K = NaN;
  const q = new Quaternion(), sv = new Vector3(), tv = new Vector3(), m = new Matrix();
  return {
    root,
    /** Re-scatters when the camera moves to another cell or the vertical exaggeration k changes. */
    update(cam: Camera, k: number) {
      const p = cam.globalPosition, ci = Math.floor(p.x / CELL), cj = Math.floor(p.z / CELL);
      if (`${ci},${cj}` === at && k === K) return;
      at = `${ci},${cj}`;
      K = k;
      const out: number[][] = KINDS.map(() => []), span = Math.ceil(R / CELL);
      for (let i = ci - span; i <= ci + span; i++)
        for (let j = cj - span; j <= cj + span; j++) {
          if (Math.hypot(i - ci, j - cj) * CELL > R) continue;
          const rows = cell(i, j);
          for (let o = 0; o < rows.length; o += 8) {
            Quaternion.RotationYawPitchRollToRef(rows[o + 3], 0, 0, q);
            // sunk 5 cm into the silt so uneven bases do not float
            Matrix.ComposeToRef(sv.set(rows[o + 4], rows[o + 5], rows[o + 6]), q, tv.set(rows[o], rows[o + 2] * k - 0.05, rows[o + 1]), m);
            out[rows[o + 7]].push(...m.asArray());
          }
        }
      meshes.forEach((mesh: Mesh, i) => {
        mesh.thinInstanceSetBuffer("matrix", new Float32Array(out[i]), 16, false);
        mesh.thinInstanceRefreshBoundingInfo(false);
        mesh.setEnabled(out[i].length > 0);
      });
    },
  };
}
