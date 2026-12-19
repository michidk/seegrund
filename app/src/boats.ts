import { Matrix, Quaternion, type Scene, TransformNode, Vector3 } from "@babylonjs/core";
import type { Ground } from "./ground";
import { instances, type Models } from "./models";

const PER_KM2 = 4, MIN_BOATS = 8, MAX_BOATS = 120; // fleet size follows the water area
const WIND = Math.PI / 4; // the direction the wind blows toward, as a map bearing: a south-westerly
const NO_GO = 0.8; // radians either side of straight upwind that no boat sails
const TURN = 0.25; // radians per second

/** Water at least 2 m deep and inside the lake polygon: no boat runs aground or crosses an island. */
const open = (g: Ground, x: number, n: number) => g.inLake(x, n) && (g.bed(x, n) ?? 0) < -2;

/**
 * Sailing dinghies cruising between random points on open water. Decoration only, not real traffic: one fixed wind,
 * no boat points closer than NO_GO to it, each heels to leeward and bobs a little. Boats pass through each other.
 */
export function createBoats(scene: Scene, ground: Ground, models: Models, areaKm2 = 8) {
  const count = Math.round(Math.min(MAX_BOATS, Math.max(MIN_BOATS, areaKm2 * PER_KM2)));
  const root = new TransformNode("boats", scene);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const clear = (x0: number, n0: number, x1: number, n1: number) => {
    const steps = Math.ceil(Math.hypot(x1 - x0, n1 - n0) / 40);
    for (let i = 1; i <= steps; i++) if (!open(ground, x0 + ((x1 - x0) * i) / steps, n0 + ((n1 - n0) * i) / steps)) return false;
    return true;
  };
  // start on random deep bed vertices
  const deep: number[] = [];
  for (let i = 0; i < ground.pos.length; i += 3) if (ground.pos[i + 1] < -8) deep.push(i);
  const boats = Array.from({ length: deep.length ? count : 0 }, () => {
    const i = deep[Math.floor(rnd() * deep.length)];
    return { x: ground.pos[i], n: ground.pos[i + 2], yaw: rnd() * 6.28, speed: 2 + 1.5 * rnd(), tx: NaN, tn: NaN, phase: rnd() * 6.28 };
  });
  // a new leg: any bearing outside the no-go zone, 200 m to 1.5 km long, over open water all the way
  const leg = (b: (typeof boats)[number]) => {
    for (let t = 0; t < 20; t++) {
      const a = WIND + Math.PI + NO_GO + rnd() * (2 * Math.PI - 2 * NO_GO), d = 200 + 1300 * rnd();
      const x = b.x + Math.sin(a) * d, n = b.n + Math.cos(a) * d;
      if (clear(b.x, b.n, x, n)) return void ((b.tx = x), (b.tn = n));
    }
  };

  const q = new Quaternion(), sv = new Vector3(1, 1, 1), tv = new Vector3(), m = new Matrix();
  const buf = new Float32Array(16 * boats.length);
  const mesh = instances(models.dinghy, "dinghies", buf);
  mesh.parent = root;
  mesh.alwaysSelectAsActiveMesh = true; // the boats move, so the bounds from the first matrices would cull them wrongly
  mesh.setEnabled(boats.length > 0);
  return {
    root,
    update(dt: number, time: number) {
      boats.forEach((b, i) => {
        if (!(Math.hypot(b.tx - b.x, b.tn - b.n) > 20)) leg(b);
        if (!Number.isNaN(b.tx)) {
          let turn = Math.atan2(b.tx - b.x, b.tn - b.n) - b.yaw;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn));
          b.yaw += Math.max(-TURN * dt, Math.min(TURN * dt, turn));
          b.x += Math.sin(b.yaw) * b.speed * dt;
          b.n += Math.cos(b.yaw) * b.speed * dt;
        }
        // heel to leeward, hardest with the wind across the boat; a positive roll would tip the mast to port
        const across = Math.sin(WIND - b.yaw);
        const roll = -across * 0.25 + 0.03 * Math.sin(time * 1.3 + b.phase);
        Quaternion.RotationYawPitchRollToRef(b.yaw, 0.02 * Math.sin(time * 0.9 + b.phase), roll, q);
        Matrix.ComposeToRef(sv, q, tv.set(b.x, 0.05 * Math.sin(time * 1.1 + b.phase), b.n), m);
        m.copyToArray(buf, 16 * i);
      });
      mesh.thinInstanceBufferUpdated("matrix");
    },
  };
}
