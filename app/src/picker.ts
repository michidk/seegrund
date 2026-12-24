import type { LakeEntry } from "./data";

/** Start page: one card per lake with its real shoreline and depth contours, linking to ?lake=<slug> (other params kept). */
export function showPicker(lakes: LakeEntry[], query: URLSearchParams) {
  document.title = "Seegrund – pick a lake";
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const cards = [...lakes].sort((a, b) => a.name.localeCompare(b.name, "de")).map((l) => {
    const q = new URLSearchParams(query);
    q.set("lake", l.slug);
    const o = l.outline, paths = o ? [`<path class="shore" d="${o.shore}"/>`, ...o.depth.map((d, i) => `<path d="${d}" style="--i:${i}"/>`)].join("") : "";
    const facts = [l.deepest != null && `${l.deepest} m deep`, l.area_km2 != null && `${l.area_km2.toLocaleString("en")} km²`].filter(Boolean).join(" · ");
    return `<a class="pk-card" href="?${q}"><svg viewBox="-50 -50 100 100" aria-hidden="true">${paths}</svg><b>${esc(l.name)}</b><span>${facts}</span></a>`;
  });
  const el = document.getElementById("pick")!;
  el.innerHTML = `<header><h1>Seegrund</h1><p>Walk, fly and dive through the beds of ${lakes.length} lakes in Bavaria and Switzerland. Pick one to load it.</p></header><nav class="pk-grid" aria-label="Lakes">${cards.join("")}</nav><p class="pk-note">Bavarian lakes: depth is the water level minus the deepest contour line, so the real deepest point can be a few metres deeper. Swiss lakes show the measured deepest point.</p><footer class="pk-links"><a href="spec.html">Data spec</a><a href="data.html">Raw data</a><a href="https://github.com/michidk/seegrund">Source on GitHub</a></footer>`;
  el.hidden = false;
  document.getElementById("wrap")!.hidden = true;
}
