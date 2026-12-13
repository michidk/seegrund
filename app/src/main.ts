import "./style.css";
import { ArcRotateCamera, Engine, Matrix, Scene, Vector3, type AbstractMesh } from "@babylonjs/core";
import { createAtmosphere } from "./atmosphere";
import { bedFx, createBed } from "./bed";
import { loadLake, loadLakeList } from "./data";
import { createDiveEffects } from "./effects";
import { Ground } from "./ground";
import { Labels } from "./labels";
import { MiniMap } from "./minimap";
import { Player } from "./player";
import { loadModels } from "./models";
import { createOsm } from "./osm";
import { QUALITY, QUALITY_LEVEL, setQuality, type QualityLevel } from "./quality";
import { createShore } from "./shore";
import { createLakebed } from "./lakebed";
import { createBoats } from "./boats";
import { createTerrain } from "./terrain";
import { createWater } from "./water";
import { createDiverShadow } from "./shadow";

type View = "orbit" | "fp" | "dive";
const VIEWS: View[] = ["orbit", "fp", "dive"];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);

// ?lake= picks the lake, ?view=orbit|fp|dive the view, ?ve= the vertical exaggeration, ?vis= the underwater visibility
const query = new URLSearchParams(location.search);
const setQuery = (key: string, value: string) => {
  query.set(key, value);
  history.replaceState(null, "", "?" + query);
};

/** Loading screen: what is being fetched or built, and roughly how far along (0..1). */
function loading(step: string, done: number) {
  $("ld-step").textContent = step;
  $("load").style.setProperty("--p", `${Math.round(done * 100)}%`);
}

async function start() {
  const lakes = await loadLakeList();
  const slug = lakes.some((l) => l.slug === query.get("lake")) ? query.get("lake")! : lakes[0].slug;
  const select = $<HTMLSelectElement>("lake");
  for (const l of lakes) select.add(new Option(l.name, l.slug, false, l.slug === slug));
  select.onchange = () => { query.set("lake", select.value); location.search = query.toString(); };
  const quality = $<HTMLSelectElement>("quality");
  quality.value = QUALITY_LEVEL;
  quality.onchange = () => setQuality(quality.value as QualityLevel);

  const entry = lakes.find((l) => l.slug === slug)!;
  $("ld-name").textContent = entry.name;
  // the real shoreline and depth contours replace the placeholder rings, sounded from the shore inwards
  if (entry.outline)
    document.querySelector("#load .rings")!.innerHTML = [entry.outline.shore, ...entry.outline.depth]
      .map((d, i) => `<path d="${d}" style="--i:${i}"${i ? "" : ' class="shore"'}/>`).join("");
  loading("Downloading lake bed and terrain…", 0.25);
  const lake = await loadLake(slug), D = lake.mesh, W = lake.info.water_level_nhn, origin = D.meta.origin;
  loading("Building the scene…", 0.6);
  await new Promise(requestAnimationFrame); // let the message paint before the long synchronous build
  document.title = `${lake.info.name} – Seegrund`;
  $("name").textContent = lake.info.name;
  const deepest = W - Math.min(...D.meta.contour_levels);
  $("ivl").textContent = `${D.meta.span_m || 10} m`;
  $("lmax").textContent = `${deepest.toFixed(0)} m`;
  $("stats").textContent = `${D.v.length.toLocaleString()} vertices, ${D.f.length.toLocaleString()} triangles, ${D.meta.flat_faces.toLocaleString()} flat, ${(D.meta.inferred_faces || 0).toLocaleString()} inferred (shallows). Deepest contour ${W - deepest} m NHN = ${deepest.toFixed(1)} m.`;

  const canvas = $<HTMLCanvasElement>("c"), wrap = $("wrap");
  const engine = new Engine(canvas, true, { stencil: false });
  engine.setHardwareScalingLevel(1 / Math.min(devicePixelRatio, QUALITY.pixelRatio));
  const scene = new Scene(engine);
  scene.skipPointerMovePicking = true;
  const ground = new Ground(D, lake.terrain, lake.info.tile_m);

  const ve = input("ve"), vis = input("vis"), lamp = input("lamp");
  if (+query.get("ve")! > 0) ve.value = query.get("ve")!;
  if (+query.get("vis")! > 0) vis.value = query.get("vis")!;

  // orbit camera framing the lake
  const { min, max } = ground, cx = (min[0] + max[0]) / 2, cn = (min[1] + max[1]) / 2, sx = max[0] - min[0], sn = max[1] - min[1];
  const orbit = new ArcRotateCamera("orbit", 0, 1, 1000, new Vector3(cx, -deepest / 2, cn), scene);
  orbit.setPosition(new Vector3(cx + sx * 1.6, sn * 0.45, cn - sn * 0.9));
  orbit.minZ = 10;
  orbit.maxZ = 200000;
  orbit.fov = (45 * Math.PI) / 180;
  orbit.upperBetaLimit = Math.PI / 2 - 0.02;
  orbit.lowerRadiusLimit = 30;
  orbit.upperRadiusLimit = 120000;
  orbit.wheelDeltaPercentage = 0.01;
  orbit.inertia = 0.85;

  const player = new Player(scene, canvas, ground, () => +ve.value, (code) => {
    if (code === "KeyF") lamp.checked = !lamp.checked;
  });
  const sky = createAtmosphere(scene, orbit, player.camera);
  const bed = createBed(scene, lake, ground);
  const terrain = createTerrain(scene, lake, ground, bed.root);
  const water = createWater(scene, lake, sky.sunDir);
  // models are decoration: without them the placeholders stay
  let modelError: unknown = null;
  const models = await loadModels(scene).catch((e) => (console.warn("models not loaded, using placeholders", e), (modelError = e), null));
  const osm = createOsm(scene, lake.osm, ground, models);
  const shore = createShore(scene, lake.osm, ground, osm.root, models);
  const lakebed = models && createLakebed(scene, ground, models);
  const boats = models && createBoats(scene, ground, models);
  water.reflect(sky.sky, ...(terrain.getChildMeshes() as AbstractMesh[]), ...osm.meshes, ...shore.meshes);
  sky.transparentToSun(water.mesh);
  const shadow = createDiverShadow(scene, sky.sun, sky.sunDir, [...bed.meshes, ...(terrain.getChildMeshes() as AbstractMesh[])]);
  shadow.meshes.forEach((m) => sky.transparentToSun(m));
  const fx = createDiveEffects(scene, player.camera);
  const labels = new Labels($("labels"), lake, ground);
  const map = new MiniMap($<HTMLCanvasElement>("map"), $("mapz"), D, ground);
  player.onJump = () => map.breakTrack();
  player.onExhale = () => fx.exhale(player.pos, player.camera.getDirection(Vector3.Forward()));

  // jump targets: the configured sites, the deepest point, and a random dive spot to start at
  const deepPoint = D.v.reduce((a, b) => (b[2] < a[2] ? b : a));
  const jump = (key: string) => {
    if (key === "deep") return player.place(deepPoint[0], deepPoint[1], 0);
    const s = lake.info.sites[key];
    player.place(s[0], s[1], s[2]);
  };
  const chips = document.querySelector("#tp .chips")!;
  for (const [key, s] of Object.entries(lake.info.sites)) {
    const b = document.createElement("button");
    b.className = "chip";
    b.dataset.p = key;
    b.textContent = s[3];
    chips.prepend(b);
  }
  chips.querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.onclick = () => jump(b.dataset.p!)));
  const spawn = () => {
    const spots = labels.diveSpots;
    if (!spots.length) return jump(Object.keys(lake.info.sites)[0] || "deep");
    const s = spots[Math.floor(Math.random() * spots.length)];
    player.place(s.x, s.y, ((Math.atan2(cx - s.x, cn - s.y) * 180) / Math.PI + 360) % 360); // facing the lake centre
  };
  // Free camera: hovering over land 500 m back from a random shore point, looking down at it. Of a few tries the lowest
  // land wins, so a mountain ridge is less likely to block the view.
  const spawnFly = () => {
    let best: [number, number, number, number[]] | null = null;
    for (let t = 0; t < 40; t++) {
      const p = D.shore[Math.floor(Math.random() * D.shore.length)], dx = p[0] - cx, dn = p[1] - cn, L = Math.hypot(dx, dn) || 1;
      const x = p[0] + (dx / L) * 500, n = p[1] + (dn / L) * 500, h = ground.landHeight(x, n);
      if (h !== null && h > 0 && ground.bed(x, n) === null && (!best || h < best[2])) best = [x, n, h, p];
    }
    if (!best) return spawn();
    const [x, n, , p] = best;
    player.place(x, n, ((Math.atan2(p[0] - x, p[1] - n) * 180) / Math.PI + 360) % 360);
    player.pos.y += 120;
    player.pitch = Math.atan2(player.pos.y, Math.hypot(p[0] - x, p[1] - n));
  };

  // settings shared by all views
  const applyExaggeration = () => {
    bed.root.scaling.y = bedFx.exaggeration = +ve.value;
    osm.setExaggeration(+ve.value);
    shore.setExaggeration(+ve.value);
    $("vev").textContent = `${ve.value}×`;
  };
  ve.oninput = () => { applyExaggeration(); setQuery("ve", ve.value); };
  (vis.oninput = () => ($("visv").textContent = `${vis.value}×`))();
  input("flat").onchange = (e) => bed.showFlat((e.target as HTMLInputElement).checked);
  input("inf").onchange = (e) => bed.showInferred((e.target as HTMLInputElement).checked);
  input("water").onchange = (e) => water.mesh.setEnabled((e.target as HTMLInputElement).checked);
  input("depths").onchange = (e) => labels.show("depth", (e.target as HTMLInputElement).checked);
  input("dives").onchange = (e) => labels.show("dive", (e.target as HTMLInputElement).checked);
  input("houses").onchange = (e) => osm.showBuildings((e.target as HTMLInputElement).checked);
  input("trees").onchange = (e) => osm.showTrees((e.target as HTMLInputElement).checked);
  input("shore").onchange = (e) => shore.show((e.target as HTMLInputElement).checked);
  input("pois").onchange = (e) => labels.show("place", (e.target as HTMLInputElement).checked);

  // One scene, three views: switching only swaps the camera, the controls and the cards; nothing is reloaded.
  const TEXT: Record<View, string[]> = {
    orbit: [`Lake-bed model · water level ${W} m NHN`, "", "", ""],
    fp: ["Free camera", "up, down", "fast", "Fly anywhere, above or below the water. You stay 1.5 m above the bed or ground."],
    dive: ["Dive simulator", "ascend, descend while swimming", "DPV scooter, much faster underwater", "You walk on land and swim once the water is deeper than eye height. Leave the water at the shore."],
  };
  let view: View = "orbit", spawned = false;
  const setView = (v: View) => {
    view = v;
    const isOrbit = v === "orbit";
    wrap.dataset.view = v;
    document.querySelectorAll<HTMLAnchorElement>("#views a").forEach((a) => a.classList.toggle("on", a.dataset.v === v));
    setQuery("view", v);
    ["h-sub", "h-ud", "h-fast", "h-note"].forEach((id, i) => ($(id).textContent = TEXT[v][i]));
    scene.activeCamera = isOrbit ? orbit : player.camera;
    if (isOrbit) orbit.attachControl(canvas, true);
    else orbit.detachControl();
    player.setActive(!isOrbit);
    player.fly = v === "fp";
    // free camera: the map stays on the whole lake and a click there moves the camera, keeping its height and view
    map.teleport = v === "fp" ? (x, n) => { player.pos.x = x; player.pos.z = n; map.breakTrack(); } : null;
    bedFx.caustics = isOrbit ? 0 : 1;
    if (isOrbit) wrap.classList.remove("under");
    else if (!spawned) { spawned = true; (v === "fp" ? spawnFly : spawn)(); }
  };
  document.querySelectorAll<HTMLAnchorElement>("#views a").forEach((a) => (a.onclick = (e) => { e.preventDefault(); setView(a.dataset.v as View); }));

  // Orbit hover readout: walk along the view ray over the height lookup until it meets the bed or the land.
  const read = $("read");
  let hover = 0;
  canvas.addEventListener("pointermove", (e) => {
    clearTimeout(hover);
    if (e.buttons || view !== "orbit") return;
    hover = window.setTimeout(() => {
      const r = canvas.getBoundingClientRect(), K = +ve.value;
      const ray = scene.createPickingRay(e.clientX - r.left, e.clientY - r.top, Matrix.Identity(), orbit);
      const above = (t: number) => {
        const h = ground.height(ray.origin.x + ray.direction.x * t, ray.origin.z + ray.direction.z * t);
        return h === null ? null : ray.origin.y + ray.direction.y * t - h * K;
      };
      let t0 = orbit.minZ, hit: number | null = null;
      for (let t = t0; t < 150000; t += Math.max(5, t * 0.004)) {
        const a = above(t);
        if (a !== null && a <= 0) {
          let lo = t0, hi = t;
          for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; ((above(m) ?? 1) <= 0 ? (hi = m) : (lo = m)); }
          hit = hi;
          break;
        }
        t0 = t;
      }
      if (hit === null) return void (read.textContent = "Hover the lake bed for depth");
      const x = ray.origin.x + ray.direction.x * hit, n = ray.origin.z + ray.direction.z * hit;
      const at = `E ${(x + origin[0]).toFixed(0)}  N ${(n + origin[1]).toFixed(0)} (EPSG:25832)   `;
      const b = ground.bed(x, n);
      if (b === null) return void (read.textContent = `${at}land ${(W + (ground.height(x, n) ?? 0)).toFixed(1)} m NHN (DGM5)`);
      const how = ground.faceClass[ground.lastFace] === 2 ? "(inferred: linear from shoreline 0 m to the shallowest contour, no survey data)" : "(TIN, linear between contour lines)";
      read.textContent = `${at}bed ${(W + b).toFixed(1)} m NHN   depth ${(-b).toFixed(1)} m ${how}`;
    }, 120);
  });

  let mapAt = 0, hudAt = 0;
  scene.onBeforeRenderObservable.add(() => {
    const now = performance.now(), K = +ve.value, isOrbit = view === "orbit";
    bedFx.time = now / 1000;
    if (isOrbit) orbit.panningSensibility = 1500 / Math.max(50, orbit.radius); // pan about as fast as the pointer moves
    const dt = Math.min(0.1, engine.getDeltaTime() / 1000);
    if (!isOrbit) player.update(dt);
    const eye = player.camera.position, under = !isOrbit && eye.y < 0;
    const density = sky.update(view, scene.activeCamera!, under ? -eye.y / K : 0, +vis.value);
    player.camera.maxZ = under ? Math.min(6000, 3 / density) : 6000;
    terrain.setEnabled(!under); // nothing of the land is visible from under water
    osm.root.setEnabled(!under);
    if (!under) osm.update(scene.activeCamera!);
    water.setMode(isOrbit ? "map" : under ? "below" : "above");
    bed.lines.setEnabled(input("lines").checked && (isOrbit || under)); // from above, the rippled surface hides them
    water.update(now / 1000, sky.fogColor, density);
    fx.setTorch(!isOrbit && lamp.checked, under);
    bedFx.torch = !isOrbit && lamp.checked ? 1 : 0;
    fx.update(eye, under ? -eye.y : 0);
    shadow.update(!isOrbit, player.pos, player.yaw, player.motion === "Walking", sky.daylight, dt);
    labels.update(scene, K);
    lakebed?.update(scene.activeCamera!, K);
    boats?.update(dt, now / 1000);
    if (isOrbit) return;
    wrap.classList.toggle("under", under);
    const hd = player.headingDeg;
    if (map.dirty || now - mapAt > 250) { mapAt = now; map.draw(player.pos.x, player.pos.z, hd); }
    if (now - hudAt > 100) {
      hudAt = now;
      const y = eye.y, g = player.groundY, land = g !== null && g > 0;
      $("h-mode").textContent = player.motion;
      $("h-spd").textContent = player.speed.toFixed(1);
      $("h-dk").textContent = y < 0 ? "Depth" : "Above water";
      $("h-depth").textContent = Math.abs(y / K).toFixed(1);
      $("h-bk").textContent = land ? "Ground" : "Bed here";
      $("h-bed").textContent = g === null ? "n/a" : land ? (g / K + W).toFixed(0) : (-g / K).toFixed(1);
      $("h-bu").textContent = land ? "m NHN" : "m";
      $("h-head").textContent = hd.toFixed(0);
      $("h-card").textContent = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(hd / 45) % 8];
      $("h-e").textContent = (eye.x + origin[0]).toFixed(0);
      $("h-n").textContent = (eye.z + origin[1]).toFixed(0);
    }
  });

  applyExaggeration();
  const wanted = query.get("view") as View;
  setView(VIEWS.includes(wanted) ? wanted : "orbit");
  if (innerWidth < 700) $<HTMLDetailsElement>("panel").open = false;
  addEventListener("resize", () => engine.resize());
  engine.runRenderLoop(() => scene.render());
  loading("Preparing shaders and textures…", 0.85);
  scene.executeWhenReady(() => {
    loading("Ready", 1);
    $("load").classList.add("done");
  });
  // for debugging from the console
  Object.assign(window, { viewer: { engine, scene, player, orbit, ground, setView, lake, modelError } });
}

start().catch((e) => {
  $("load").classList.add("err");
  $("ld-step").textContent = `Could not load the lake: ${e.message}`;
  throw e;
});
