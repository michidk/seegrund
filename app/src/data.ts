// The files the pipeline writes per lake (output/<slug>/). Horizontal coordinates are local metres:
// EPSG:25832 minus meta.origin, x = east, y = north. Elevations are metres NHN.

export interface LakeMesh {
  meta: {
    origin: [number, number];
    water_level_nhn: number;
    contour_levels: number[];
    span_m?: number;
    flat_faces: number;
    inferred_faces?: number;
    /** The last n faces are inferred: they span a missing contour line, or (measured grid) have no survey value. */
    overspan_faces?: number;
    /** Bed from a measured survey grid (swissBATHY3D) instead of contour lines: every face but the last overspan_faces is measured. */
    measured?: boolean;
    /** Height system of all elevations; absent means NHN (DHHN2016). */
    height_ref?: string;
  };
  /** Vertices: [east, north, elevation]. */
  v: number[][];
  f: number[][];
  shore: number[][];
  islands?: number[][][];
  contours: { h: number; xy: number[][] }[];
}

export interface TerrainGrid {
  x0: number;
  y0: number;
  dx: number;
  nx: number;
  ny: number;
  z_scale?: number;
  nodata?: number;
  /** land without elevation data (outside Bavaria): not drawn */
  nodata_land?: number;
  lod?: number;
  z_file: string;
  z: Int16Array;
}

export interface Poi {
  x: number;
  y: number;
  icon: string;
  name: string;
}

/** OSM objects on the land (osm.json, optional). forest: placeholder points scattered in OSM woodland, not mapped trees. */
export interface OsmLayer {
  /** r: smallest rotated rectangle [cx, cy, w (long side), d, heading of w, footprint area / rectangle area]; absent in older files. */
  /** c: 1 for churches and chapels. */
  buildings: { p: number[][]; h: number; r?: number[]; c?: number }[];
  trees: number[][];
  forest: number[][];
  /** Points scattered inside OSM scrub and reed beds, like forest; absent in older files. */
  scrub?: number[][];
  reeds?: number[][];
  // shore objects; absent in files built before they were added
  piers?: { l: number[][]; area: boolean; w: number }[];
  /** Smallest rotated rectangle: centre, long side w along heading a (radians from north), short side d. */
  boathouses?: { c: number[]; w: number; d: number; a: number }[];
  slipways?: number[][][];
  /** [east, north, heading in degrees the bench faces]. */
  benches?: number[][];
  buoys?: number[][];
  moorings?: number[][];
  bathing?: number[][];
  wrecks?: number[][];
}

export interface LakeInfo {
  name: string;
  slug: string;
  water_level_nhn: number;
  /** Named start points: [east, north, heading in degrees, label]. */
  sites: Record<string, [number, number, number, string]>;
  /** Edge length of one orthophoto tile in metres. */
  tile_m: number;
  /** Orthophoto WMS GetMap URL for one tile, with {bbox} to fill in as west,south,east,north in EPSG:25832. */
  photo: string;
  /** Orthophoto over the lake (WMS URL) and its extent [west, south, east, north] in local metres. */
  water: { url: string; ext: number[] };
}

export interface Lake {
  base: string;
  info: LakeInfo;
  mesh: LakeMesh;
  terrain: TerrainGrid;
  pois: Poi[];
  osm: OsmLayer;
}

/** Depth colours from the water surface to the deepest contour, as RGB 0..1 (the legend in the viewer). */
export const DEPTH_RAMP = [[0.97, 0.98, 1], [0.42, 0.68, 0.84], [0.13, 0.44, 0.71], [0.03, 0.19, 0.42], [0.01, 0.06, 0.16]];

/** Folder that holds the lake folders: served at / in dev, one level above the built app. */
export const DATA_ROOT = import.meta.env.DEV ? "/" : "../";

export async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

/** outline: SVG paths for the loading screen and lake picker (shoreline, then depth contours from shallow to deep), north up in -46..46.
 *  deepest: water level minus the deepest contour, in metres; area_km2: water area without islands. */
export type LakeEntry = { slug: string; name: string; outline?: { shore: string; depth: string[] }; deepest?: number | null; area_km2?: number };
export const loadLakeList = () => json<LakeEntry[]>(DATA_ROOT + "lakes.json");

export async function loadLake(slug: string): Promise<Lake> {
  const base = `${DATA_ROOT}${slug}/`;
  const [info, mesh, terrain, pois] = await Promise.all([
    json<LakeInfo>(base + "app.json"),
    json<LakeMesh>(base + "lake_mesh.json"),
    json<TerrainGrid>(base + "terrain.json"),
    json<Poi[]>(base + "pois.json"),
  ]);
  const bin = await fetch(base + terrain.z_file);
  if (!bin.ok) throw new Error(`${terrain.z_file}: HTTP ${bin.status}`);
  terrain.z = new Int16Array(await bin.arrayBuffer());
  // optional: lakes built before the OSM step have none
  const osm = await json<OsmLayer>(base + "osm.json").catch(() => ({ buildings: [], trees: [], forest: [] }));
  return { base, info, mesh, terrain, pois, osm };
}
