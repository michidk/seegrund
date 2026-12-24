// Raw data page: draws lake_mesh.json as published (triangles by data class, contours, shoreline) with a hover readout.
import "./pages.css";
import { DATA_ROOT, DEPTH_RAMP, json, type LakeInfo, type LakeMesh, type TerrainGrid, loadLakeList } from "./data";
import { Ground } from "./ground";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const BUCKETS = 24; // depth colour steps for sloped triangles
const FILES: [string, string][] = [
  ["lake_mesh.json", "bed vertices, triangles, contours, shoreline"],
  ["lake_mesh_meta.json", "the mesh header on its own"],
];

const rgb = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;
function ramp(t: number) {
  const k = Math.min(3, Math.floor(t * 4)), f = t * 4 - k;
  return DEPTH_RAMP[k].map((v, c) => v + (DEPTH_RAMP[k + 1][c] - v) * f);
}

async function start() {
  const lakes = await loadLakeList(), query = new URLSearchParams(location.search);
  const slug = lakes.some((l) => l.slug === query.get("lake")) ? query.get("lake")! : lakes[0].slug;
  const select = $<HTMLSelectElement>("lake");
  for (const l of lakes) select.add(new Option(l.name, l.slug, false, l.slug === slug));
  select.onchange = () => (location.search = "?lake=" + select.value);

  const base = `${DATA_ROOT}${slug}/`;
  const [info, mesh, land] = await Promise.all([json<LakeInfo>(base + "app.json"), json<LakeMesh>(base + "lake_mesh.json"), json<TerrainGrid>(base + "terrain.json")]);
  const bin = await fetch(base + land.z_file);
  if (!bin.ok) throw new Error(`${land.z_file}: HTTP ${bin.status}`);
  land.z = new Int16Array(await bin.arrayBuffer());
  const ground = new Ground(mesh, land, info.tile_m), W = mesh.meta.water_level_nhn, [ox, oy] = mesh.meta.origin;
  document.title = `${info.name} raw data – Seegrund`;

  // one path per colour, in local metres, so a redraw is a handful of fills
  const dMax = W - Math.min(...mesh.meta.contour_levels), V = mesh.v, F = mesh.f;
  const fills = Array.from({ length: BUCKETS + 2 }, () => new Path2D()), edges = new Path2D(), counts = [0, 0, 0];
  F.forEach((f, n) => {
    const c = ground.faceClass[n], d = (3 * W - V[f[0]][2] - V[f[1]][2] - V[f[2]][2]) / 3;
    counts[c]++;
    const p = c === 0 ? fills[Math.min(BUCKETS - 1, Math.floor((d / dMax) * BUCKETS))] : fills[BUCKETS + c - 1];
    for (const path of [p, edges]) {
      path.moveTo(V[f[0]][0], V[f[0]][1]); path.lineTo(V[f[1]][0], V[f[1]][1]); path.lineTo(V[f[2]][0], V[f[2]][1]); path.closePath();
    }
  });
  const css = getComputedStyle(document.body);
  const colours = [...Array.from({ length: BUCKETS }, (_, i) => rgb(ramp((i + 0.5) / BUCKETS))), css.getPropertyValue("--flat"), css.getPropertyValue("--inferred")];
  const contours = new Path2D(), shore = new Path2D();
  const ring = (p: Path2D, pts: number[][], close: boolean) => {
    pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])));
    if (close) p.closePath();
  };
  for (const c of mesh.contours) ring(contours, c.xy, false);
  for (const r of [mesh.shore, ...(mesh.islands ?? [])]) ring(shore, r, true);

  // view: local metres -> CSS pixels, north up
  const canvas = $<HTMLCanvasElement>("map"), g = canvas.getContext("2d")!;
  const [x0, n0] = ground.min, [x1, n1] = ground.max;
  let scale = 1, cx = (x0 + x1) / 2, cn = (n0 + n1) / 2, fitted = false;
  const fit = () => { fitted = true; scale = Math.min(canvas.clientWidth / (x1 - x0), canvas.clientHeight / (n1 - n0)) * 0.92; cx = (x0 + x1) / 2; cn = (n0 + n1) / 2; };
  const layer = (id: string) => $<HTMLInputElement>(id).checked;
  let queued = false;
  const draw = () => {
    queued = false;
    const dpr = devicePixelRatio, w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const k = scale * dpr;
    g.setTransform(k, 0, 0, -k, canvas.width / 2 - cx * k, canvas.height / 2 + cn * k);
    if (layer("l-tri")) fills.forEach((p, i) => { g.fillStyle = colours[i]; g.fill(p); });
    const line = (p: Path2D, style: string, px: number) => { g.strokeStyle = style; g.lineWidth = (px * dpr) / k; g.stroke(p); };
    if (layer("l-edge")) line(edges, "rgba(255,255,255,.22)", 0.5);
    if (layer("l-con")) line(contours, "rgba(255,255,255,.75)", 1);
    if (layer("l-shore")) line(shore, "#ffd166", 1.5);
  };
  const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  const local = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return [cx + (e.clientX - r.left - r.width / 2) / scale, cn - (e.clientY - r.top - r.height / 2) / scale];
  };
  new ResizeObserver(() => { if (!fitted) fit(); redraw(); }).observe(canvas);
  document.querySelectorAll<HTMLInputElement>(".side input").forEach((i) => (i.onchange = redraw));
  canvas.ondblclick = () => { fit(); redraw(); };
  canvas.onwheel = (e) => {
    e.preventDefault();
    const [x, n] = local(e), f = Math.exp(-e.deltaY * 0.0015);
    scale *= f; cx = x - (x - cx) / f; cn = n - (n - cn) / f;
    redraw();
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    let lx = e.clientX, ly = e.clientY;
    canvas.onpointermove = (m) => { cx -= (m.clientX - lx) / scale; cn += (m.clientY - ly) / scale; lx = m.clientX; ly = m.clientY; redraw(); };
    canvas.onpointerup = () => { canvas.onpointermove = hover; };
  };
  const grid = mesh.meta.measured, ref = mesh.meta.height_ref ?? "NHN";
  const read = $("read"), CLASS = [grid ? "measured (survey grid, simplified)" : "sloped between two contours", "flat (one contour level)", "inferred, not surveyed"];
  if (grid) {
    $("con-src").textContent = "isobaths drawn from the survey grid";
    $("shore-src").textContent = "Vector25 lake polygon and islands";
    $("lmid").textContent = "measured";
    $("k-inf").textContent = "Inferred: no survey value (shallow zone, holes)";
  }
  const hover = (e: PointerEvent) => {
    const [x, n] = local(e), h = ground.bed(x, n);
    const pos = `E ${(ox + x).toFixed(1)} · N ${(oy + n).toFixed(1)}`;
    read.innerHTML = h === null ? `${pos}<br>outside the lake bed` : `${pos}<br><b>${(-h).toFixed(1)} m deep</b> · ${(W + h).toFixed(1)} m ${ref}<br>${CLASS[ground.faceClass[ground.lastFace]]}`;
  };
  canvas.onpointermove = hover;

  $("lmax").textContent = `${Math.round(dMax)} m`;
  const pct = (c: number) => `${counts[c].toLocaleString("en")} (${((counts[c] / F.length) * 100).toFixed(1)} %)`;
  const m = mesh.meta as LakeMesh["meta"] & Record<string, unknown>;
  const rows: [string, string][] = [
    ["Water level", `${W} m ${ref}`],
    ["Contour levels", m.contour_levels.map((l) => `${Math.round(W - l)}`).reverse().join(", ") + " m deep"],
    ["Vertices", V.length.toLocaleString("en")],
    ["Triangles", F.length.toLocaleString("en")],
    [grid ? "Measured" : "Sloped", pct(0)],
    ["Flat", pct(1)],
    ["Inferred", pct(2)],
    ["Origin (EPSG:25832)", `${ox}, ${oy}`],
    ["Source", String(m.source ?? "")],
    ["Shoreline", String(m.shoreline_source ?? "")],
  ];
  $("meta").innerHTML = rows.map(([k, v]) => `<tr><th>${k}</th><td>${v.replace(/</g, "&lt;")}</td></tr>`).join("");
  $("files").innerHTML = FILES.map(([f, d]) => `<li><a href="${base}${f}" download>${f}</a><span>${d}</span></li>`).join("");
}

start().catch((e) => {
  $("read").textContent = `Could not load the data: ${e.message}`;
  throw e;
});
