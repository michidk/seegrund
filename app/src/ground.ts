import type { LakeMesh, TerrainGrid } from "./data";

const CELL = 40; // metres; bed triangles are binned into this grid so a height query tests a handful of them

/** Heights by lookup, without raycasting: the bed from its triangles, the land from the elevation grid. */
export class Ground {
  /** Bed vertices as x, height above water (negative), north. Shared with the render mesh. */
  readonly pos: Float32Array;
  readonly idx: Uint32Array;
  readonly min: [number, number];
  readonly max: [number, number];
  /** Data quality per face: 0 sloped (between two contours) or, for a measured grid, measured; 1 flat (one contour on all corners,
   *  no relief information); 2 inferred (touching the shoreline ring, spanning a missing contour line, or without survey value). */
  readonly faceClass: Uint8Array;
  /** Face found by the last successful bed() call. */
  lastFace = -1;
  private bins = new Map<number, number[]>();
  private gnx: number;
  private land: TerrainGrid;
  private tileCells: number;
  private tilesX: number;
  /** Cell step each land tile is drawn with (1 next to the lake, lod elsewhere), so walking matches what is drawn. */
  readonly tileStep: Uint8Array;

  constructor(
    private lake: LakeMesh,
    land: TerrainGrid,
    tileM: number,
  ) {
    const W = lake.meta.water_level_nhn, V = lake.v, F = lake.f;
    const pos = (this.pos = new Float32Array(V.length * 3));
    let x0 = Infinity, x1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (let i = 0; i < V.length; i++) {
      const v = V[i];
      pos[3 * i] = v[0];
      pos[3 * i + 1] = v[2] - W;
      pos[3 * i + 2] = v[1];
      x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]);
      n0 = Math.min(n0, v[1]); n1 = Math.max(n1, v[1]);
    }
    this.min = [x0, n0];
    this.max = [x1, n1];
    const idx = (this.idx = new Uint32Array(F.length * 3));
    const top = Math.max(...lake.meta.contour_levels), firstOverspan = F.length - (lake.meta.overspan_faces || 0);
    this.faceClass = new Uint8Array(F.length);
    for (let n = 0; n < F.length; n++) {
      idx.set(F[n], 3 * n);
      const za = V[F[n][0]][2], zb = V[F[n][1]][2], zc = V[F[n][2]][2];
      this.faceClass[n] = n >= firstOverspan ? 2 : lake.meta.measured ? 0 : za > top || zb > top || zc > top ? 2 : za === zb && zb === zc ? 1 : 0;
    }
    this.gnx = Math.ceil((x1 - x0) / CELL) + 1;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const i0 = Math.floor((Math.min(pos[a], pos[b], pos[c]) - x0) / CELL);
      const i1 = Math.floor((Math.max(pos[a], pos[b], pos[c]) - x0) / CELL);
      const j0 = Math.floor((Math.min(pos[a + 2], pos[b + 2], pos[c + 2]) - n0) / CELL);
      const j1 = Math.floor((Math.max(pos[a + 2], pos[b + 2], pos[c + 2]) - n0) / CELL);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const k = j * this.gnx + i;
          let l = this.bins.get(k);
          if (!l) this.bins.set(k, (l = []));
          l.push(t);
        }
    }

    this.land = land;
    const cells = (this.tileCells = Math.max(1, Math.round(tileM / land.dx)));
    this.tilesX = Math.ceil((land.nx - 1) / cells);
    const tilesY = Math.ceil((land.ny - 1) / cells);
    this.tileStep = new Uint8Array(this.tilesX * tilesY);
    for (let ty = 0; ty < tilesY; ty++)
      for (let tx = 0; tx < this.tilesX; tx++) {
        const i1 = Math.min(land.nx - 1, (tx + 1) * cells), j1 = Math.min(land.ny - 1, (ty + 1) * cells);
        let touch = false;
        for (let j = ty * cells; j <= j1 && !touch; j++)
          for (let i = tx * cells; i <= i1; i++)
            if (land.z[j * land.nx + i] === land.nodata || land.z[j * land.nx + i] === land.nodata_land) { touch = true; break; }
        this.tileStep[ty * this.tilesX + tx] = touch ? 1 : land.lod || 4;
      }
  }

  /** Bed height above water level (negative) at true scale, or null outside the bed mesh. */
  bed(x: number, n: number): number | null {
    const l = this.bins.get(Math.floor((n - this.min[1]) / CELL) * this.gnx + Math.floor((x - this.min[0]) / CELL));
    if (!l) return null;
    const p = this.pos, idx = this.idx;
    for (const t of l) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const d = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
      if (!d) continue;
      const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (n - p[c + 2])) / d;
      const v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (n - p[c + 2])) / d;
      const w = 1 - u - v;
      if (u >= -1e-6 && v >= -1e-6 && w >= -1e-6) {
        this.lastFace = t / 3;
        return u * p[a + 1] + v * p[b + 1] + w * p[c + 1];
      }
    }
    return null;
  }

  /** Point in the lake polygon (ray casting). */
  inLake(x: number, n: number): boolean {
    let c = false;
    const P = this.lake.shore;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if (a[1] > n !== b[1] > n && x < ((b[0] - a[0]) * (n - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }

  /** Land height above water level from the elevation grid, or null outside it. Lake cells count as water level. */
  landHeight(x: number, n: number): number | null {
    const T = this.land, fi = (x - T.x0) / T.dx, fj = (n - T.y0) / T.dx;
    if (fi < 0 || fj < 0 || fi > T.nx - 1 || fj > T.ny - 1) return null;
    const cells = this.tileCells;
    const tx = Math.min(this.tilesX - 1, Math.floor(fi / cells)), ty = Math.floor(Math.min(fj, T.ny - 2) / cells);
    const s = this.tileStep[ty * this.tilesX + tx];
    // the coarse cell this point falls in, clamped to the tile the way the mesh builder does
    const iMax = Math.min(T.nx - 1, (tx + 1) * cells), jMax = Math.min(T.ny - 1, (ty + 1) * cells);
    const ia = Math.min(tx * cells + Math.floor((fi - tx * cells) / s) * s, iMax - s);
    const ja = Math.min(ty * cells + Math.floor((fj - ty * cells) / s) * s, jMax - s);
    const u = Math.min(1, (fi - ia) / s), v = Math.min(1, (fj - ja) / s);
    const W = this.lake.meta.water_level_nhn, sc = T.z_scale || 1;
    const h = (i: number, j: number) => {
      const z = T.z[Math.max(0, j) * T.nx + Math.max(0, i)];
      return z === T.nodata ? 0 : z === T.nodata_land ? NaN : z * sc - W;
    };
    const r = (h(ia, ja) * (1 - u) + h(ia + s, ja) * u) * (1 - v) + (h(ia, ja + s) * (1 - u) + h(ia + s, ja + s) * u) * v;
    return Number.isNaN(r) ? null : r;
  }

  /** Ground height above water level at true scale: bed, else water level inside the lake, else land. */
  height(x: number, n: number): number | null {
    const b = this.bed(x, n);
    if (b !== null) return b;
    if (this.inLake(x, n)) return 0;
    return this.landHeight(x, n);
  }
}
