/** Land height in metres above the water level, null where there is no land (lake or outside the grid). */
export type Land = (x: number, n: number) => number | null;

export interface Viewpoint { x: number; n: number; y: number; yaw: number; pitch: number; seen: number }

const BACK = [400, 700, 1000], REACH = [150, 600, 1500], FAN = [-30, -15, 0, 15, 30];

/** True if no land rises within 5 m of the straight line from (x, n, y) to (tx, tn, ty); the lake surface never blocks it. */
function clear(land: Land, water: (x: number, n: number) => boolean, x: number, n: number, y: number, tx: number, tn: number, ty: number) {
  for (let s = 1 / 32; s < 1; s += 1 / 32) {
    const px = x + (tx - x) * s, pn = n + (tn - n) * s, h = land(px, pn);
    if (h !== null && h > y + (ty - y) * s - 5 && !water(px, pn)) return false;
  }
  return true;
}

/**
 * A start point for the free camera: above land behind a random shore point, high enough to clear the slopes around it,
 * looking across the lake. Each candidate casts a fan of sight lines to points on the water; the one that sees the most
 * open water over the terrain wins (lower first on a tie). Null if no candidate sees any water.
 */
export function pickViewpoint(shore: number[][], cx: number, cn: number, land: Land, water: (x: number, n: number) => boolean,
  rnd = Math.random, tries = 60): Viewpoint | null {
  let best: Viewpoint | null = null;
  for (let t = 0; t < tries; t++) {
    const p = shore[Math.floor(rnd() * shore.length)], L = Math.hypot(p[0] - cx, p[1] - cn) || 1, ux = (p[0] - cx) / L, un = (p[1] - cn) / L;
    for (const back of BACK) {
      const x = p[0] + ux * back, n = p[1] + un * back, h = land(x, n);
      if (h === null || h <= 0 || water(x, n)) continue;
      let top = h; // never inside or skimming a slope: clear the highest land within 150 m by 60 m
      for (let a = 0; a < 8; a++) top = Math.max(top, land(x + 150 * Math.cos(a * Math.PI / 4), n + 150 * Math.sin(a * Math.PI / 4)) ?? 0);
      const y = top + 60;
      let seen = 0;
      for (const deg of FAN) {
        const r = (deg * Math.PI) / 180, dx = -ux * Math.cos(r) + un * Math.sin(r), dn = -un * Math.cos(r) - ux * Math.sin(r);
        for (const d of REACH) {
          const tx = x + dx * (back + d), tn = n + dn * (back + d);
          if (water(tx, tn) && clear(land, water, x, n, y, tx, tn, 0)) seen++;
        }
      }
      if (seen && (!best || seen > best.seen || (seen === best.seen && y < best.y)))
        best = { x, n, y, seen, yaw: ((Math.atan2(-ux, -un) * 180) / Math.PI + 360) % 360, pitch: Math.atan2(y, back + 300) };
    }
  }
  return best;
}
