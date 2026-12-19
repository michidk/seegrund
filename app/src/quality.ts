/**
 * Quality level: how many trees and houses are drawn as models and how far out, how dense the far woodland is, the
 * render resolution and the costliest effects. Chosen in the panel (kept in local storage) or overridden with ?q=low|medium|high;
 * a change reloads the page, so everything is built once at the chosen level.
 */
export type QualityLevel = "low" | "medium" | "high";

const PRESETS = {
  // plants: water-plant density in the 0.5 to 4 m shallows, as a multiple of deeper water
  // full: tree models within this many metres; near: simplified models out to here, placeholders beyond
  low: { plants: 2, full: 0, near: 400, houses: 400, forest: 0.3, pixelRatio: 1, msaa: 1, bloom: false, mirror: 256 },
  medium: { plants: 3, full: 400, near: 800, houses: 800, forest: 0.6, pixelRatio: 1.25, msaa: 2, bloom: true, mirror: 512 },
  high: { plants: 4, full: 650, near: 1200, houses: 1200, forest: 1, pixelRatio: 1.5, msaa: 4, bloom: true, mirror: 1024 },
};
export const QUALITY_LEVELS = Object.keys(PRESETS) as QualityLevel[];

const stored = () => { try { return localStorage.getItem("quality"); } catch { return null; } };
const pick = (v: string | null) => (QUALITY_LEVELS.includes(v as QualityLevel) ? (v as QualityLevel) : null);
export const QUALITY_LEVEL: QualityLevel = pick(new URLSearchParams(location.search).get("q")) ?? pick(stored()) ?? "medium";
export const QUALITY = PRESETS[QUALITY_LEVEL];

/** Keeps the level in local storage and reloads; ?q= is only used when storage is unavailable (or to override it). */
export function setQuality(level: QualityLevel) {
  const q = new URLSearchParams(location.search);
  q.delete("q");
  try { localStorage.setItem("quality", level); } catch { q.set("q", level); }
  location.search = q.toString();
}
