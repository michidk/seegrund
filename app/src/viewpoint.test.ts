import { expect, test } from "bun:test";
import { pickViewpoint } from "./viewpoint";

// A round lake of radius 1 km at the origin. Land rises gently, except a 300 m ridge 150-250 m inland on the west side
// that blocks the view from behind it; the east side is open.
const R = 1000, shore = Array.from({ length: 64 }, (_, i) => [R * Math.cos((i / 64) * 2 * Math.PI), R * Math.sin((i / 64) * 2 * Math.PI)]);
const water = (x: number, n: number) => Math.hypot(x, n) < R;
const land = (x: number, n: number) => {
  const r = Math.hypot(x, n);
  if (r < R) return null;
  return (r - R) * 0.05 + (x < 0 && r > R + 150 && r < R + 250 ? 300 : 0);
};

test("starts on the open side, above the land, looking at the lake", () => {
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const v = pickViewpoint(shore, 0, 0, land, water, rnd)!;
  expect(v).not.toBeNull();
  expect(v.x).toBeGreaterThan(0); // east, away from the ridge
  expect(v.y).toBeGreaterThan(land(v.x, v.n)! + 50);
  const toCentre = ((Math.atan2(-v.x, -v.n) * 180) / Math.PI + 360) % 360;
  expect(Math.abs(v.yaw - toCentre)).toBeLessThan(1);
});

test("no water in sight gives null", () => {
  expect(pickViewpoint(shore, 0, 0, () => 10, () => false)).toBeNull();
});

test("flat lowland: the lake surface itself does not block the view", () => {
  const flat = (x: number, n: number) => (Math.hypot(x, n) < R ? 0 : 2); // like the app: lake cells read as height 0
  const v = pickViewpoint(shore, 0, 0, flat, water)!;
  expect(v).not.toBeNull();
  expect(v.seen).toBe(15);
});
